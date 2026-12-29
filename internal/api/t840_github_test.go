package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"cadora/internal/brand"
	"cadora/internal/cadoraissue"
	"cadora/internal/ghissue"
	"cadora/internal/store"
)

const (
	t840Settings = "/api/v1/settings/cadora-issues"
	t840GitHub   = t840Settings + "/github"
	t840Connect  = t840GitHub + "/connect"
	t840List     = "/api/v1/projects/p1/cadora-issues"
)

func t840Handler(t *testing.T, s *store.Store, auth *cadoraissue.Auth) (http.Handler, *store.Session) {
	t.Helper()
	const password = "feedback test password"
	if err := s.SetPassword("feedback", password); err != nil {
		t.Fatal(err)
	}
	session, err := s.Login("feedback", password)
	if err != nil {
		t.Fatal(err)
	}
	return (&Server{Store: s, CadoraIssues: &cadoraissue.Service{Store: s, Auth: auth, BaseURL: auth.APIBaseURL}}).Handler(nil), session
}

func t840Request(h http.Handler, method, path string, session *store.Session, csrf bool) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, nil)
	if session != nil {
		r.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
		if csrf {
			r.Header.Set(csrfHeader, session.CSRF)
		}
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

type t840Response struct {
	Mode       string                 `json:"mode"`
	Auth       cadoraissue.AuthStatus `json:"auth"`
	AuthState  string                 `json:"authState"`
	Configured bool                   `json:"configured"`
	HasToken   bool                   `json:"hasToken"`
	Items      []cadoraIssueView      `json:"items"`
	OK         bool                   `json:"ok"`
	Code       string                 `json:"code"`
	Summary    string                 `json:"summary"`
	Error      store.Error            `json:"error"`
}

func t840Read(t *testing.T, w *httptest.ResponseRecorder, status int) t840Response {
	t.Helper()
	raw := w.Body.String()
	if w.Code != status {
		t.Fatalf("HTTP %d, want %d: %s", w.Code, status, raw)
	}
	for _, secret := range []string{"private-device", "private-access", "private-refresh", "device_code", "access_token", "refresh_token"} {
		if strings.Contains(raw, secret) {
			t.Fatalf("response exposed %q", secret)
		}
	}
	var out t840Response
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestCadoraGitHubConnectHTTP(t *testing.T) {
	s := t806APIStore(t)
	var starts atomic.Int32
	var approve atomic.Bool
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/login/device/code":
			starts.Add(1)
			if r.Method != "POST" || r.FormValue("client_id") != "test-client" {
				t.Error("unexpected device start request")
			}
			fmt.Fprint(w, `{"device_code":"private-device","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","expires_in":900,"interval":1}`)
		case "/login/oauth/access_token":
			if r.Method != "POST" || r.FormValue("device_code") != "private-device" || r.FormValue("repository_id") != "1491056183" {
				t.Error("unexpected device exchange request")
			}
			if !approve.Load() || starts.Load() > 1 {
				fmt.Fprint(w, `{"error":"authorization_pending"}`)
				return
			}
			fmt.Fprint(w, `{"access_token":"private-access","refresh_token":"private-refresh","expires_in":28800,"refresh_token_expires_in":15897600}`)
		case "/user":
			if r.Header.Get("Authorization") != "Bearer private-access" {
				t.Error("missing device authorization")
			}
			fmt.Fprint(w, `{"login":"octocat"}`)
		case "/repos/adougebabi/cadora":
			if r.Header.Get("Authorization") != "Bearer private-access" {
				t.Error("missing device authorization")
			}
			fmt.Fprint(w, `{"has_issues":true}`)
		default:
			t.Errorf("unexpected GitHub path %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(gh.Close)
	auth := &cadoraissue.Auth{Store: s, Device: &ghissue.DeviceClient{BaseURL: gh.URL, ClientID: "test-client"}, APIBaseURL: gh.URL, RepoID: 1491056183}
	t.Cleanup(auth.Cancel)
	h, session := t840Handler(t, s, auth)
	call := func(method, path string) t840Response {
		return t840Read(t, t840Request(h, method, path, session, true), http.StatusOK)
	}

	pending := call("POST", t840Connect)
	device := pending.Auth.Device
	if pending.Mode != "manual" || !pending.Auth.Available || pending.Auth.State != "pending" || device == nil ||
		device.UserCode != "ABCD-1234" || device.VerificationURI != "https://github.com/login/device" || device.ExpiresAt <= time.Now().UnixMilli() {
		t.Fatalf("pending response: %+v, device: %+v", pending, device)
	}
	if settings := call("GET", t840Settings); settings.Auth.State != "pending" || settings.Auth.Device == nil || *settings.Auth.Device != *device {
		t.Fatalf("settings did not show the pending session: %+v", settings)
	}
	if again := call("POST", t840Connect); again.Auth.Device == nil || *again.Auth.Device != *device || starts.Load() != 1 {
		t.Fatalf("second connect did not reuse the session: %+v", again)
	}
	approve.Store(true)
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		connected := call("GET", t840Settings)
		if connected.Auth.State == "connected" {
			if connected.Auth.Login != "octocat" || connected.Mode != "github" || connected.Auth.Device != nil {
				t.Fatalf("connected response: %+v", connected)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("authorization did not complete: %+v", connected)
		}
	}
	stored, err := s.CadoraIssueAuth()
	if err != nil || stored == nil {
		t.Fatalf("expected stored authorization, got %v", err)
	}
	if err := s.SetCadoraIssueLogin(stored.ConnID, ""); err != nil {
		t.Fatal(err)
	}
	test := call("POST", t840Settings+"/test")
	if !test.OK || !strings.Contains(test.Summary, "octocat") {
		t.Fatalf("test response: %+v", test)
	}
	if got := call("GET", t840Settings); got.Auth.Login != "octocat" {
		t.Fatalf("test did not backfill the username: %+v", got)
	}
	if got := call("POST", t840Connect); got.Auth.State != "pending" {
		t.Fatalf("expected pending reconnect: %+v", got)
	}
	if got := call("DELETE", t840Connect); got.Auth.State != "connected" || got.Auth.Device != nil {
		t.Fatalf("cancel did not preserve the existing connection: %+v", got)
	}
}

func TestCadoraGitHubDisconnectHTTP(t *testing.T) {
	s := t806APIStore(t)
	if err := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "private-access", RefreshToken: "private-refresh", Login: "octocat"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveCadoraIssueToken("legacy-personal-token", false); err != nil {
		t.Fatal(err)
	}
	_, issue, _, err := s.BeginCadoraIssue("p1", store.CadoraIssueInput{Kind: "bug", Title: "标题", Body: "公开", Repo: cadoraissue.TargetRepo, Reviewed: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.FailCadoraIssue("p1", issue.ID, "NOT_CONFIGURED", "未连接", ""); err != nil {
		t.Fatal(err)
	}
	h, session := t840Handler(t, s, &cadoraissue.Auth{Store: s})
	call := func(method, path string) t840Response {
		return t840Read(t, t840Request(h, method, path, session, true), http.StatusOK)
	}
	if got := call("GET", t840List); got.Mode != "github" || !got.Configured || got.AuthState != "connected" {
		t.Fatalf("before disconnect: %+v", got)
	}
	stored, err := s.CadoraIssueAuth()
	if err != nil || stored == nil {
		t.Fatalf("expected stored authorization, got %v", err)
	}
	if err := s.MarkCadoraIssueReauth(stored.ConnID, stored.Rev, "请重新连接"); err != nil {
		t.Fatal(err)
	}
	if got := call("GET", t840List); got.Mode != "manual" || got.Configured || got.AuthState != "reauth" {
		t.Fatalf("after authorization expired: %+v", got)
	}
	if got := call("DELETE", t840GitHub); got.Mode != "manual" || got.Auth.State != "none" || got.HasToken {
		t.Fatalf("disconnect response: %+v", got)
	}
	if token, _, err := s.CadoraIssueToken(); err != nil || token != "" {
		t.Fatalf("legacy PAT was not cleared: %v", err)
	}
	for _, got := range []t840Response{call("GET", t840List), call("POST", t840List+"/sync")} {
		if got.Mode != "manual" || got.Configured || got.AuthState != "none" ||
			len(got.Items) != 1 || got.Items[0].State != "manual" || !strings.Contains(got.Items[0].ManualURL, issue.ID) {
			t.Fatalf("after disconnect: %+v", got)
		}
	}
}

func TestCadoraGitHubAppNotConfigured(t *testing.T) {
	s := t806APIStore(t)
	if _, err := s.SaveCadoraIssueToken("legacy-personal-token", false); err != nil {
		t.Fatal(err)
	}
	h, session := t840Handler(t, s, &cadoraissue.Auth{Store: s})
	if got := t840Read(t, t840Request(h, "POST", t840Connect, session, true), http.StatusConflict); got.Error.Code != "GITHUB_APP_NOT_CONFIGURED" {
		t.Fatalf("connect response: %+v", got)
	}
	if got := t840Read(t, t840Request(h, "GET", t840Settings, session, true), http.StatusOK); got.Mode != "manual" || got.Auth.Available || !got.HasToken {
		t.Fatalf("settings response: %+v", got)
	}
	if got := t840Read(t, t840Request(h, "POST", t840Settings+"/test", session, true), http.StatusOK); got.OK || got.Code != "NOT_CONFIGURED" || got.Summary != "未连接 GitHub，反馈将由你手动提交" {
		t.Fatalf("test response: %+v", got)
	}
}

func TestCadoraGitHubRoutesNeedSession(t *testing.T) {
	s := t806APIStore(t)
	h, session := t840Handler(t, s, &cadoraissue.Auth{Store: s})
	for _, route := range []struct{ method, path string }{
		{"POST", t840Connect}, {"DELETE", t840Connect}, {"DELETE", t840GitHub},
	} {
		t.Run(route.method+" "+route.path, func(t *testing.T) {
			if got := t840Read(t, t840Request(h, route.method, route.path, nil, false), http.StatusUnauthorized); got.Error.Code != "UNAUTHORIZED" {
				t.Fatalf("without session: %+v", got)
			}
			if got := t840Read(t, t840Request(h, route.method, route.path, session, false), http.StatusForbidden); got.Error.Code != "CSRF" {
				t.Fatalf("without CSRF: %+v", got)
			}
		})
	}
}
