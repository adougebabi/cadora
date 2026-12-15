package api_test

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/seed"
	"cadora/internal/store"
)

// IDs from the demo seed loaded by setup.
const (
	demoProjectID   = "mist-tide"
	demoDeveloperID = "mist-tide-dev-2"
)

type client struct {
	t     *testing.T
	base  string
	http  *http.Client
	csrf  string
	store *store.Store
}

func setup(t *testing.T) *client {
	t.Helper()
	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	dir := t.TempDir()
	if err := seed.Demo(st, dir); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	hub := events.New()
	st.OnChange = hub.Publish
	srv := httptest.NewServer((&api.Server{Store: st, Events: hub, DataDir: dir}).Handler(nil))
	t.Cleanup(srv.Close)
	jar, _ := cookiejar.New(nil)
	return &client{t: t, base: srv.URL, http: &http.Client{Jar: jar}, store: st}
}

func (c *client) do(method, path, body string) (int, map[string]any, []any) {
	c.t.Helper()
	req, _ := http.NewRequest(method, c.base+path, strings.NewReader(body))
	if c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	var obj map[string]any
	var list []any
	if json.Unmarshal(raw, &obj) != nil {
		json.Unmarshal(raw, &list)
	}
	return res.StatusCode, obj, list
}

func (c *client) login() {
	code, body, _ := c.do("POST", "/api/v1/login", `{"user":"me","password":"correct horse battery"}`)
	if code != 200 {
		c.t.Fatalf("login: %d %v", code, body)
	}
	c.csrf = body["csrf"].(string)
}

func TestAuthAndCSRF(t *testing.T) {
	c := setup(t)
	if code, _, _ := c.do("GET", "/api/v1/projects", ""); code != 401 {
		t.Fatalf("unauthenticated = %d", code)
	}
	if code, _, _ := c.do("POST", "/api/v1/login", `{"user":"me","password":"nope nope nope"}`); code != 401 {
		t.Fatalf("bad password = %d", code)
	}
	c.login()
	if code, _, list := c.do("GET", "/api/v1/projects", ""); code != 200 || len(list) != 3 {
		t.Fatalf("projects = %d %v", code, list)
	}
	csrf := c.csrf
	c.csrf = ""
	if code, _, _ := c.do("POST", "/api/v1/conversations/pm:mist-tide/messages", `{"text":"hi"}`); code != 403 {
		t.Fatalf("missing CSRF = %d", code)
	}
	c.csrf = csrf
	if code, body, _ := c.do("POST", "/api/v1/conversations/pm:mist-tide/messages", `{"text":"hi","extra":1}`); code != 400 {
		t.Fatalf("unknown field = %d %v", code, body)
	}
	if code, _, _ := c.do("GET", "/api/v1/nothing", ""); code != 404 {
		t.Fatalf("unknown endpoint = %d", code)
	}
}

func TestReadAndWriteFlow(t *testing.T) {
	c := setup(t)
	c.login()
	code, _, convs := c.do("GET", "/api/v1/conversations", "")
	if code != 200 || len(convs) != 7 {
		t.Fatalf("conversations = %d %d", code, len(convs))
	}
	_, _, msgs := c.do("GET", "/api/v1/conversations/group:mist-tide/messages", "")
	first := msgs[0].(map[string]any)
	if first["kind"] != "dispatch" || first["to"] != "mist-tide-dev-1" || first["conversationId"] != "group:mist-tide" {
		t.Fatalf("first group message = %v", first)
	}
	if code, body, _ := c.do("POST", "/api/v1/tasks/T-91021/actions/merge", ""); code != 200 || body["state"] != "integrating" {
		t.Fatalf("merge = %d %v", code, body)
	}
	if code, _, _ := c.do("POST", "/api/v1/tasks/T-91021/actions/merge", ""); code != 409 {
		t.Fatalf("second merge = %d", code)
	}
	if code, body, _ := c.do("PATCH", "/api/v1/bots/mist-tide-pm", `{"name":"橙子"}`); code != 200 || body["name"] != "橙子" {
		t.Fatalf("rename = %d %v", code, body)
	}
	if code, body, _ := c.do("PATCH", "/api/v1/projects/mist-tide/settings", `{"mergeMode":"direct"}`); code != 200 {
		t.Fatalf("settings = %d %v", code, body)
	}
	if code, _, _ := c.do("POST", "/api/v1/decisions/D-7/choose", `{"option":"spike"}`); code != 200 {
		t.Fatalf("choose = %d", code)
	}
	_, _, inbox := c.do("GET", "/api/v1/inbox", "")
	for _, it := range inbox {
		if id := it.(map[string]any)["id"]; id == "merge:T-91021" || id == "decision:D-7" {
			t.Fatalf("handled item still in inbox: %v", id)
		}
	}
}

func TestEventsStream(t *testing.T) {
	c := setup(t)
	c.login()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", c.base+"/api/v1/events", nil)
	res, err := c.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if ct := res.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("content type %s", ct)
	}
	rd := bufio.NewReader(res.Body)
	rd.ReadString('\n') // retry line
	go c.do("POST", "/api/v1/conversations/pm:mist-tide/messages", `{"text":"ping"}`)
	for {
		line, err := rd.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(line, "data: ") {
			if !strings.Contains(line, "messages") {
				t.Fatalf("event = %s", line)
			}
			return
		}
	}
}

func TestPrototypeIsSandboxed(t *testing.T) {
	c := setup(t)
	c.login()
	res, err := c.http.Get(c.base + "/api/v1/prototypes/P-9/view")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(res.Header.Get("Content-Security-Policy"), "sandbox allow-scripts") {
		t.Fatalf("prototype: %d csp=%q", res.StatusCode, res.Header.Get("Content-Security-Policy"))
	}
	for _, bad := range []string{"../control.db", "P-9%2F..%2F..", "X-1"} {
		r, _ := c.http.Get(c.base + "/api/v1/prototypes/" + bad + "/view")
		r.Body.Close()
		if r.StatusCode == 200 {
			t.Fatalf("%s served", bad)
		}
	}
}

func TestProjectDesignModeSettingsAndDocsAPI(t *testing.T) {
	c := setup(t)
	c.login()

	// Seeded projects have prototype (mist-tide) and off (sand-bell).
	code, mist, _ := c.do("GET", "/api/v1/projects/mist-tide", "")
	if code != 200 || mist["settings"].(map[string]any)["designMode"] != "prototype" {
		t.Fatalf("mist-tide initial settings = %d %v", code, mist)
	}
	code, sand, _ := c.do("GET", "/api/v1/projects/sand-bell", "")
	if code != 200 || sand["settings"].(map[string]any)["designMode"] != "off" {
		t.Fatalf("sand-bell initial settings = %d %v", code, sand)
	}

	// Switch across all three modes and verify GET returns the saved mode (C2).
	for _, mode := range []string{"code", "off", "prototype"} {
		code, saved, _ := c.do("PATCH", "/api/v1/projects/mist-tide/settings", `{"designMode":"`+mode+`"}`)
		if code != 200 || saved["settings"].(map[string]any)["designMode"] != mode {
			t.Fatalf("PATCH designMode=%s: %d %v", mode, code, saved)
		}
		code, fetched, _ := c.do("GET", "/api/v1/projects/mist-tide", "")
		if code != 200 || fetched["settings"].(map[string]any)["designMode"] != mode {
			t.Fatalf("GET after designMode=%s: %d %v", mode, code, fetched)
		}
	}
	if code, _, _ := c.do("PATCH", "/api/v1/projects/mist-tide/settings", `{"designMode":"invalid"}`); code != 400 {
		t.Fatalf("invalid designMode status = %d, want 400", code)
	}

	// Docs endpoint includes recipePath and previewService (C4).
	code, docs, _ := c.do("GET", "/api/v1/projects/mist-tide/docs", "")
	if code != 200 || docs["recipePath"] != ".cadora/recipes/verify.yaml" || docs["previewService"] != false {
		t.Fatalf("docs = %d %v", code, docs)
	}
}

func TestCodeDesignPrototypeAPI(t *testing.T) {
	c := setup(t)
	c.login()

	if _, err := c.store.CreateProject("code-api", "CodeAPI", "https://github.com/you/companion-chat.git", "main"); err != nil {
		t.Fatal(err)
	}
	if code, _, _ := c.do("PATCH", "/api/v1/projects/code-api/settings", `{"designMode":"code"}`); code != 200 {
		t.Fatalf("enable code design mode: %d", code)
	}
	inv, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	sp, _, err := c.store.JoinSpace(inv, "mac", 2, nil, store.Detected{CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}, Features: []string{store.FeatureDesignCode}})
	if err != nil {
		t.Fatal(err)
	}
	c.store.AssignSpace("code-api", sp)
	devTask, err := c.store.CreateTask("code-api", store.NewTask{
		Title:  "代码设计测试",
		Brief:  "画一个新界面",
		Bot:    "code-api-dev-1",
		Design: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	designID := devTask.Deps[0]
	spec, err := c.store.NextRun(sp)
	if err != nil || spec == nil || spec.TaskID != designID {
		t.Fatalf("NextRun = %+v, err=%v", spec, err)
	}
	if err := c.store.FinishRun(sp, spec.RunID, store.RunResult{
		Outcome:     "succeeded",
		Summary:     "完成首版设计",
		Branch:      spec.Repo.Branch,
		HeadSHA:     "cafebabe123456",
		Commits:     1,
		Pushed:      true,
		Screenshots: []model.Screenshot{{Name: "home", Viewport: 375, ArtifactID: "A-1"}},
	}); err != nil {
		t.Fatal(err)
	}
	d, _ := c.store.Task(designID)
	code, proto, _ := c.do("GET", "/api/v1/prototypes/"+d.PrototypeID, "")
	if code != 200 {
		t.Fatalf("GET prototype = %d %v", code, proto)
	}
	if proto["branch"] != spec.Repo.Branch || proto["commitSha"] != "cafebabe123456" || proto["commitUrl"] != "https://github.com/you/companion-chat/commit/cafebabe123456" {
		t.Fatalf("code prototype payload = %v", proto)
	}
	if _, hasHTML := proto["htmlArtifact"]; hasHTML {
		t.Fatalf("code prototype must omit empty htmlArtifact: %v", proto)
	}
	// /view returns 404 because code-mode prototypes have no HTML artifact.
	res, err := c.http.Get(c.base + "/api/v1/prototypes/" + d.PrototypeID + "/view")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 404 {
		t.Fatalf("GET /prototypes/%s/view = %d, want 404", d.PrototypeID, res.StatusCode)
	}
	// Chat messages include the code-mode prototype card fields.
	code, _, msgs := c.do("GET", "/api/v1/conversations/pm:code-api/messages", "")
	if code != 200 || len(msgs) == 0 {
		t.Fatalf("GET pm messages = %d %v", code, msgs)
	}
	card, _ := msgs[len(msgs)-1].(map[string]any)
	if card["kind"] != "prototype" || card["branch"] != spec.Repo.Branch || card["commitSha"] != "cafebabe123456" || card["commitUrl"] != "https://github.com/you/companion-chat/commit/cafebabe123456" {
		t.Fatalf("pm prototype card = %v", card)
	}
	// Feedback endpoint queues a new run on the same branch.
	if code, body, _ := c.do("POST", "/api/v1/tasks/"+designID+"/feedback", `{"text":"字号再大一点"}`); code != 200 {
		t.Fatalf("POST feedback = %d %v", code, body)
	}
	spec2, err := c.store.NextRun(sp)
	if err != nil || spec2 == nil || spec2.TaskID != designID || spec2.Repo.Branch != spec.Repo.Branch || !strings.Contains(spec2.Brief, "字号再大一点") {
		t.Fatalf("spec2 after API feedback = %+v, err=%v", spec2, err)
	}
}

// T-143 C2/C3: finishing a merge immediately wakes another space long-polling /space/v1/next
// so the next mergeable task takes the lock right away.
func TestMergeFinishImmediatelyWakesNextMerge(t *testing.T) {
	c := setup(t)
	if _, err := c.store.CreateProject("mq", "MQ", "file:///tmp/mq.git", "dev"); err != nil {
		t.Fatal(err)
	}
	join := func(name string) (string, string) {
		t.Helper()
		code, err := c.store.CreateInvite()
		if err != nil {
			t.Fatal(err)
		}
		id, tok, err := c.store.JoinSpace(code, name, 1, []string{"linux"}, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}})
		if err != nil {
			t.Fatal(err)
		}
		if err := c.store.AssignSpace("mq", id); err != nil {
			t.Fatal(err)
		}
		return id, tok
	}
	sp1, tok1 := join("S1")
	_, tok2 := join("S2")

	verifyTask := func(title string) string {
		t.Helper()
		task, err := c.store.CreateTask("mq", store.NewTask{Title: title, Bot: "mq-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		dev, err := c.store.NextRun(sp1)
		if err != nil || dev == nil || dev.Kind != "dev" {
			t.Fatalf("dev: %v %+v", err, dev)
		}
		if err := c.store.FinishRun(sp1, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1}); err != nil {
			t.Fatal(err)
		}
		ver, err := c.store.NextRun(sp1)
		if err != nil || ver == nil || ver.Kind != "verify" {
			t.Fatalf("verify: %v %+v", err, ver)
		}
		if err := c.store.FinishRun(sp1, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
			t.Fatal(err)
		}
		return task.ID
	}
	t1 := verifyTask("First")
	t2 := verifyTask("Second")
	if _, err := c.store.TaskAction(t1, "merge"); err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.TaskAction(t2, "merge"); err != nil {
		t.Fatal(err)
	}
	c.store.MoveTask(t1, 1)
	c.store.MoveTask(t2, 2)

	// Space 1 takes the first merge and holds the project merge lock.
	in1, err := c.store.NextRun(sp1)
	if err != nil || in1 == nil || in1.Kind != "integrate" || in1.TaskID != t1 {
		t.Fatalf("in1 = %v %+v", err, in1)
	}

	// Space 2 starts long-polling /space/v1/next while Space 1 holds the lock.
	type nextRes struct {
		spec store.RunSpec
		code int
		err  error
	}
	gotCh := make(chan nextRes, 1)
	go func() {
		req, _ := http.NewRequest("POST", c.base+"/space/v1/next", nil)
		req.Header.Set("Authorization", "Bearer "+tok2)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			gotCh <- nextRes{err: err}
			return
		}
		defer res.Body.Close()
		var sp store.RunSpec
		json.NewDecoder(res.Body).Decode(&sp)
		gotCh <- nextRes{spec: sp, code: res.StatusCode}
	}()

	// Give Space 2 a moment to enter the wait select; it must NOT receive t2 while t1 is merging.
	select {
	case r := <-gotCh:
		t.Fatalf("second merge started while first still held lock: %+v", r)
	case <-time.After(80 * time.Millisecond):
	}

	// Space 1 finishes t1's merge via HTTP; Space 2 should wake up immediately (< 500ms, well below the 1s ticker).
	start := time.Now()
	req, _ := http.NewRequest("POST", c.base+"/space/v1/runs/"+in1.RunID+"/result", strings.NewReader(`{"outcome":"succeeded","merged":true,"mergeSha":"abc1234"}`))
	req.Header.Set("Authorization", "Bearer "+tok1)
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil || res.StatusCode != 200 {
		t.Fatalf("finish merge: %v %v", err, res)
	}
	res.Body.Close()

	select {
	case r := <-gotCh:
		if r.err != nil || r.code != 200 || r.spec.Kind != "integrate" || r.spec.TaskID != t2 {
			t.Fatalf("space 2 next = %+v, want integrate for %s", r, t2)
		}
		if elapsed := time.Since(start); elapsed > 500*time.Millisecond {
			t.Fatalf("space 2 took %v to wake after merge finished, want immediate wakeup", elapsed)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for space 2 to receive next merge")
	}
}
