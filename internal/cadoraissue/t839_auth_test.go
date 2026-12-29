package cadoraissue

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"cadora/internal/ghissue"
	"cadora/internal/store"
)

// t839GitHub is a local GitHub: token answers the device flow, api answers the REST API.
type t839GitHub struct {
	*httptest.Server
	mu    sync.Mutex
	calls []string // "METHOD path token"
	token func(r *http.Request) string
	api   func(w http.ResponseWriter, r *http.Request, token string)
}

func t839Server(t *testing.T) *t839GitHub {
	g := &t839GitHub{}
	g.Server = t806Server(t, func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		g.mu.Lock()
		g.calls = append(g.calls, strings.TrimSpace(r.Method+" "+r.URL.Path+" "+token))
		g.mu.Unlock()
		switch r.URL.Path {
		case "/login/device/code":
			fmt.Fprint(w, `{"device_code":"secret-device","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5}`)
		case "/login/oauth/access_token":
			fmt.Fprint(w, g.token(r))
		default:
			if g.api != nil {
				g.api(w, r, token)
				return
			}
			switch {
			case r.URL.Path == "/user":
				fmt.Fprint(w, `{"login":"octocat"}`)
			case r.Method == "GET" && strings.HasSuffix(r.URL.Path, "/issues"):
				fmt.Fprint(w, `[]`)
			default:
				fmt.Fprint(w, `{"number":3,"html_url":"https://github.com/adougebabi/cadora/issues/3","state":"open"}`)
			}
		}
	})
	return g
}

func (g *t839GitHub) count(prefix string) (n int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	for _, c := range g.calls {
		if strings.HasPrefix(c, prefix) {
			n++
		}
	}
	return n
}

const (
	t839Refresh = "POST /login/oauth/access_token"
	t839Tokens  = `{"access_token":"secret-access","refresh_token":"secret-refresh","expires_in":28800,"refresh_token_expires_in":15897600}`
	t839Rotated = `{"access_token":"secret-access-2","refresh_token":"secret-refresh-2","expires_in":28800,"refresh_token_expires_in":15897600}`
)

func t839Auth(s *store.Store, g *t839GitHub) *Auth {
	return &Auth{Store: s, Device: &ghissue.DeviceClient{BaseURL: g.URL, ClientID: "client"}, APIBaseURL: g.URL, RepoID: 7}
}

// t839Clock is a clock that polls advance instead of waiting.
type t839Clock struct {
	mu    sync.Mutex
	now   time.Time
	waits []time.Duration
}

func (c *t839Clock) install(a *Auth) {
	c.now = time.Now()
	a.Now = func() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.now }
	a.wait = func(ctx context.Context, d time.Duration) error {
		c.mu.Lock()
		defer c.mu.Unlock()
		c.waits, c.now = append(c.waits, d), c.now.Add(d)
		return ctx.Err()
	}
}

func t839Until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); !ok(); time.Sleep(time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("timed out: " + what)
		}
	}
}

func t839Status(t *testing.T, a *Auth) AuthStatus {
	t.Helper()
	st, err := a.Status()
	if err != nil {
		t.Fatal(err)
	}
	return st
}

// t839Connected stores an authorization whose access token has the given time left.
func t839Connected(t *testing.T, s *store.Store, left time.Duration) {
	t.Helper()
	if err := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "old", RefreshToken: "old-refresh",
		AccessExpires: time.Now().Add(left).UnixMilli(), RefreshExpires: time.Now().Add(1000 * time.Hour).UnixMilli()}); err != nil {
		t.Fatal(err)
	}
}

func t839Stored(t *testing.T, s *store.Store) *store.CadoraIssueAuth {
	t.Helper()
	auth, err := s.CadoraIssueAuth()
	if err != nil {
		t.Fatal(err)
	}
	return auth
}

func TestDeviceConnect(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	a, clock := t839Auth(s, g), &t839Clock{}
	clock.install(a)
	answers := []string{`{"error":"authorization_pending"}`, `{"error":"slow_down"}`, `<html>bad gateway`, t839Tokens}
	n, release := 0, make(chan struct{})
	g.token = func(r *http.Request) string {
		if n == 0 {
			<-release
		}
		if r.Form.Get("device_code") != "secret-device" || r.Form.Get("repository_id") != "7" {
			t.Errorf("poll form: %v", r.Form)
		}
		n++
		return answers[n-1]
	}
	// The request that started it ends at once; polling goes on.
	ctx, cancel := context.WithCancel(context.Background())
	first, err := a.Connect(ctx)
	cancel()
	if err != nil || first.State != "pending" || first.Device == nil || first.Device.UserCode != "ABCD-1234" || first.Device.VerificationURI == "" || first.Device.ExpiresAt == 0 {
		t.Fatalf("%+v %v", first, err)
	}
	again, err := a.Connect(context.Background())
	if err != nil || again.Device == nil || *again.Device != *first.Device || g.count("POST /login/device/code") != 1 {
		t.Fatalf("second connect: %+v %v", again, err)
	}
	close(release)
	t839Until(t, "login", func() bool { return t839Status(t, a).Login == "octocat" })
	st := t839Status(t, a)
	if st.State != "connected" || !st.Available || st.Error != "" || st.Device != nil || st.ConnectedAt == 0 || st.AccessExpiresAt == 0 || st.RefreshExpiresAt == 0 {
		t.Fatalf("%+v", st)
	}
	if auth := t839Stored(t, s); auth.AccessToken != "secret-access" || auth.RefreshToken != "secret-refresh" {
		t.Fatal("tokens were not stored")
	}
	for _, x := range []AuthStatus{first, st} {
		if raw, _ := json.Marshal(x); strings.Contains(string(raw), "secret") {
			t.Fatalf("status leaks a secret: %s", raw)
		}
	}
	if want := []time.Duration{5 * time.Second, 5 * time.Second, 10 * time.Second, 10 * time.Second}; !slices.Equal(clock.waits, want) {
		t.Fatalf("waits = %v, want %v", clock.waits, want)
	}
}

func TestDeviceConnectWithoutLogin(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	a := t839Auth(s, g)
	(&t839Clock{}).install(a)
	g.token = func(*http.Request) string { return t839Tokens }
	g.api = func(w http.ResponseWriter, _ *http.Request, _ string) { http.Error(w, "down", 500) }
	if _, err := a.Connect(context.Background()); err != nil {
		t.Fatal(err)
	}
	t839Until(t, "connected", func() bool { return t839Status(t, a).State == "connected" })
	if st := t839Status(t, a); st.State != "connected" || st.Login != "" || st.Error != "" || g.count("GET /user") != 1 {
		t.Fatalf("%+v", st)
	}
}

func TestDeviceConnectEnds(t *testing.T) {
	for _, c := range []struct{ answer, want string }{
		{`{"error":"access_denied"}`, "已被拒绝"},
		{`{"error":"expired_token"}`, "已过期"},
		{`{"error":"device_flow_disabled"}`, "未启用设备流"},
		{`not json`, "已过期"}, // unreachable until the code expires
	} {
		s, g := t806Store(t), t839Server(t)
		changed := make(chan string, 9)
		s.OnChange = func(topics ...string) { changed <- topics[0] }
		a := t839Auth(s, g)
		(&t839Clock{}).install(a)
		g.token = func(*http.Request) string { return c.answer }
		if _, err := a.Connect(context.Background()); err != nil {
			t.Fatal(err)
		}
		select {
		case topic := <-changed:
			if topic != store.TopicIssues {
				t.Fatal(topic)
			}
		case <-time.After(10 * time.Second):
			t.Fatal("no notification: " + c.answer)
		}
		if st := t839Status(t, a); st.State != "none" || !strings.Contains(st.Error, c.want) {
			t.Fatalf("%s: %+v", c.answer, st)
		}
	}
}

// t839Transport answers a poll with success even though its request was cancelled meanwhile.
type t839Transport struct{ entered, release chan struct{} }

func (tr *t839Transport) RoundTrip(r *http.Request) (*http.Response, error) {
	w := httptest.NewRecorder()
	if r.URL.Path == "/login/device/code" {
		fmt.Fprint(w, `{"device_code":"d","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5}`)
	} else {
		tr.entered <- struct{}{}
		<-tr.release
		fmt.Fprint(w, t839Tokens)
	}
	return w.Result(), nil
}

func TestDeviceConnectCancelled(t *testing.T) {
	for _, way := range []string{"cancel", "disconnect"} {
		t.Run(way, func(t *testing.T) {
			s, g := t806Store(t), t839Server(t)
			a, tr := t839Auth(s, g), &t839Transport{make(chan struct{}), make(chan struct{})}
			a.Device.HTTP = &http.Client{Transport: tr}
			a.wait = func(context.Context, time.Duration) error { return nil }
			code, err := a.Device.Start(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			sess := &deviceSession{code: code, expires: time.Now().Add(code.ExpiresIn), cancel: cancel}
			a.session = sess
			done := make(chan struct{})
			go func() { a.poll(ctx, sess); close(done) }()
			<-tr.entered
			if st := t839Status(t, a); st.State != "pending" {
				t.Fatalf("%+v", st)
			}
			if way == "cancel" {
				a.Cancel()
			} else if err := a.Disconnect(); err != nil {
				t.Fatal(err)
			}
			if ctx.Err() == nil {
				t.Error("polling was not stopped")
			}
			close(tr.release)
			<-done // the late success has been handled
			if st := t839Status(t, a); st.State != "none" || st.Error != "" || t839Stored(t, s) != nil {
				t.Fatalf("%+v", st)
			}
			// Tokens that arrive for a session that is no longer current are dropped as well.
			saved, err := a.storeSession(sess, &ghissue.DeviceTokens{AccessToken: "late"}, "")
			if err != nil || saved || t839Stored(t, s) != nil || g.count("") != 0 {
				t.Fatal("a cancelled session was stored")
			}
		})
	}
}

func TestDisconnectWithoutClientID(t *testing.T) {
	s := t806Store(t)
	t839Connected(t, s, time.Hour)
	a := &Auth{Store: s}
	if st := t839Status(t, a); st.Available || st.State != "connected" {
		t.Fatalf("%+v", st)
	}
	if err := a.Disconnect(); err != nil || t839Stored(t, s) != nil {
		t.Fatal("not disconnected", err)
	}
	if _, err := a.Connect(context.Background()); err == nil {
		t.Fatal("connected without a Client ID")
	}
}

func TestRefreshOnceForConcurrentCalls(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	t839Connected(t, s, 5*time.Minute)
	a := t839Auth(s, g)
	g.token = func(r *http.Request) string {
		if r.Form.Get("refresh_token") != "old-refresh" {
			t.Errorf("form: %v", r.Form)
		}
		time.Sleep(30 * time.Millisecond) // let the others queue
		return t839Rotated
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			c, err := a.credential(context.Background())
			if err != nil || c.token != "secret-access-2" {
				t.Errorf("token %q err %v", c.token, err)
				return
			}
			// Saved before anyone may use it.
			if auth, err := s.CadoraIssueAuth(); err != nil || auth.AccessToken != c.token || auth.RefreshToken != "secret-refresh-2" || auth.Rev != 2 {
				t.Errorf("used before it was saved: %v", err)
			}
		})
	}
	wg.Wait()
	if n := g.count(t839Refresh); n != 1 {
		t.Fatalf("refreshed %d times", n)
	}
}

func TestRefreshSurvivesCancelledRequest(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	t839Connected(t, s, 5*time.Minute)
	ctx, cancel := context.WithCancel(context.Background())
	g.token = func(*http.Request) string { cancel(); return t839Rotated }
	if _, err := t839Auth(s, g).credential(ctx); err != nil || t839Stored(t, s).AccessToken != "secret-access-2" {
		t.Fatal("the refreshed token was lost", err)
	}
}

func TestRefreshDroppedAfterDisconnect(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	t839Connected(t, s, 5*time.Minute)
	a := t839Auth(s, g)
	g.token = func(*http.Request) string {
		if err := a.Disconnect(); err != nil {
			t.Error(err)
		}
		return t839Rotated
	}
	if _, err := a.credential(context.Background()); errorCode(err) != "NOT_CONFIGURED" || t839Stored(t, s) != nil {
		t.Fatalf("the authorization came back: %v", err)
	}
}

func TestRefreshFailure(t *testing.T) {
	submit := func(t *testing.T, left time.Duration, answer string) (*store.Store, *t839GitHub, *Auth, *Result) {
		s, g := t806Store(t), t839Server(t)
		t839Connected(t, s, left)
		g.token = func(*http.Request) string { return answer }
		a := t839Auth(s, g)
		svc := &Service{Store: s, BaseURL: g.URL, Auth: a, Review: t837Pass}
		got, err := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
		if err != nil {
			t.Fatal(err)
		}
		return s, g, a, got
	}
	t.Run("rejected", func(t *testing.T) {
		s, g, a, got := submit(t, -time.Minute, `{"error":"bad_refresh_token"}`)
		if got.Result != "manual" || got.Issue.ErrorCode != "REAUTH_REQUIRED" || got.Issue.Error != "GitHub 授权已失效，请到设置里重新连接" || Present(*got.Issue).State != "manual" {
			t.Fatalf("%+v", got)
		}
		if st := t839Status(t, a); st.State != "reauth" || st.Error == "" || !t839Stored(t, s).Reauth {
			t.Fatalf("%+v", st)
		}
		// Known to be gone: GitHub is not asked again.
		svc := &Service{Store: s, BaseURL: g.URL, Auth: a}
		if again, err := svc.Retry(context.Background(), "p", got.Issue.ID); err != nil || again.Result != "manual" || len(g.calls) != 1 {
			t.Fatalf("%+v %v %v", again, err, g.calls)
		}
	})
	t.Run("network, token still valid", func(t *testing.T) {
		s, g, _, got := submit(t, 5*time.Minute, `bad gateway`)
		if got.Result != "created" || g.count("POST /repos/adougebabi/cadora/issues old") != 1 || t839Stored(t, s).Reauth {
			t.Fatalf("%+v %v", got, g.calls)
		}
	})
	t.Run("network, token expired", func(t *testing.T) {
		s, g, a, got := submit(t, -time.Minute, `bad gateway`)
		if got.Result != "failed" || got.Issue.ErrorCode != "UNREACHABLE" || t839Stored(t, s).Reauth || t839Status(t, a).State != "connected" || g.count("POST /repos") != 0 {
			t.Fatalf("%+v %v", got, g.calls)
		}
	})
	t.Run("no client ID", func(t *testing.T) {
		s := t806Store(t)
		t839Connected(t, s, 5*time.Minute)
		if _, err := (&Auth{Store: s}).credential(context.Background()); errorCode(err) != "NOT_CONFIGURED" || t839Stored(t, s).Reauth {
			t.Fatal(err)
		}
	})
}

func TestTokenInvalidRefreshesOnce(t *testing.T) {
	for _, c := range []struct {
		name, answer, accepted, result, code string
		reauth                               bool
		creates                              int
	}{
		{"replayed", t839Rotated, "secret-access-2", "created", "", false, 2},
		{"rejected again", t839Rotated, "", "manual", "REAUTH_REQUIRED", true, 2},
		{"refresh unreachable", `bad gateway`, "", "failed", "UNREACHABLE", false, 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			s, g := t806Store(t), t839Server(t)
			t839Connected(t, s, time.Hour)
			g.token = func(*http.Request) string { return c.answer }
			g.api = func(w http.ResponseWriter, _ *http.Request, token string) {
				if token != c.accepted {
					http.Error(w, "{}", 401)
					return
				}
				fmt.Fprint(w, `{"number":3,"html_url":"u","state":"open"}`)
			}
			svc := &Service{Store: s, BaseURL: g.URL, Auth: t839Auth(s, g), Review: t837Pass}
			got, err := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
			if err != nil || got.Result != c.result || got.Issue.ErrorCode != c.code {
				t.Fatalf("%+v %v", got, err)
			}
			if g.count(t839Refresh) != 1 || g.count("POST /repos") != c.creates || t839Stored(t, s).Reauth != c.reauth {
				t.Fatalf("calls %v", g.calls)
			}
		})
	}
}

func TestSavedPATIsIgnored(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	if _, err := s.SaveCadoraIssueToken("legacy-pat", false); err != nil {
		t.Fatal(err)
	}
	_, sent, _, err := s.BeginCadoraIssue("p", store.CadoraIssueInput{Kind: "bug", Area: "界面", Title: "已提交的另一条", Body: "x", Fields: "{}", Repo: TargetRepo, Reviewed: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.FinishCadoraIssue("p", sent.ID, 1, "u", "open"); err != nil {
		t.Fatal(err)
	}
	svc := &Service{Store: s, BaseURL: g.URL, Auth: t839Auth(s, g), Review: t837Pass}
	got, err := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
	if err != nil || got.Result != "manual" || got.Issue.ErrorCode != "NOT_CONFIGURED" {
		t.Fatalf("%+v %v", got, err)
	}
	if got, err = svc.Retry(context.Background(), "p", got.Issue.ID); err != nil || got.Result != "manual" {
		t.Fatalf("%+v %v", got, err)
	}
	if _, err := svc.Sync(context.Background(), "p"); err != nil {
		t.Fatal(err)
	}
	if len(g.calls) != 0 {
		t.Fatalf("GitHub was called: %v", g.calls)
	}
}

func TestAuthorizedCallsStayInTargetRepo(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	t839Connected(t, s, time.Hour)
	svc := &Service{Store: s, BaseURL: g.URL, Auth: t839Auth(s, g), Review: t837Pass}
	got, err := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
	if err != nil || got.Result != "created" {
		t.Fatalf("%+v %v", got, err)
	}
	_, x, _, err := s.BeginCadoraIssue("p", store.CadoraIssueInput{Kind: "bug", Area: "界面", Title: "另一条记录", Body: "x", Fields: "{}", Repo: "someone/else", Reviewed: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.FailCadoraIssue("p", x.ID, "UNREACHABLE", "x", ""); err != nil {
		t.Fatal(err)
	}
	if got, err = svc.Retry(context.Background(), "p", x.ID); err != nil || got.Result != "created" {
		t.Fatalf("%+v %v", got, err)
	}
	if _, err := svc.Sync(context.Background(), "p"); err != nil {
		t.Fatal(err)
	}
	const issues = "/repos/adougebabi/cadora/issues"
	slices.Sort(g.calls)
	want := []string{"GET " + issues + " old", "GET " + issues + "/3 old", "GET " + issues + "/3 old", "POST " + issues + " old", "POST " + issues + " old"}
	if !slices.Equal(g.calls, want) {
		t.Fatalf("calls %v, want %v", g.calls, want)
	}
}
