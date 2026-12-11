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
	"cadora/internal/seed"
	"cadora/internal/store"
)

type client struct {
	t    *testing.T
	base string
	http *http.Client
	csrf string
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
	return &client{t: t, base: srv.URL, http: &http.Client{Jar: jar}}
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
	if code, _, list := c.do("GET", "/api/v1/projects", ""); code != 200 || len(list) != 2 {
		t.Fatalf("projects = %d %v", code, list)
	}
	csrf := c.csrf
	c.csrf = ""
	if code, _, _ := c.do("POST", "/api/v1/conversations/pm:cc/messages", `{"text":"hi"}`); code != 403 {
		t.Fatalf("missing CSRF = %d", code)
	}
	c.csrf = csrf
	if code, body, _ := c.do("POST", "/api/v1/conversations/pm:cc/messages", `{"text":"hi","extra":1}`); code != 400 {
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
	if code != 200 || len(convs) != 5 {
		t.Fatalf("conversations = %d %d", code, len(convs))
	}
	_, _, msgs := c.do("GET", "/api/v1/conversations/group:cc/messages", "")
	first := msgs[0].(map[string]any)
	if first["kind"] != "dispatch" || first["to"] != "cc-dev-1" || first["conversationId"] != "group:cc" {
		t.Fatalf("first group message = %v", first)
	}
	if code, body, _ := c.do("POST", "/api/v1/tasks/T-21/actions/merge", ""); code != 200 || body["state"] != "integrating" {
		t.Fatalf("merge = %d %v", code, body)
	}
	if code, _, _ := c.do("POST", "/api/v1/tasks/T-21/actions/merge", ""); code != 409 {
		t.Fatalf("second merge = %d", code)
	}
	if code, body, _ := c.do("PATCH", "/api/v1/bots/cc-pm", `{"name":"橙子"}`); code != 200 || body["name"] != "橙子" {
		t.Fatalf("rename = %d %v", code, body)
	}
	if code, body, _ := c.do("PATCH", "/api/v1/projects/cc/settings", `{"mergeMode":"direct"}`); code != 200 {
		t.Fatalf("settings = %d %v", code, body)
	}
	if code, _, _ := c.do("POST", "/api/v1/decisions/D-7/choose", `{"option":"spike"}`); code != 200 {
		t.Fatalf("choose = %d", code)
	}
	_, _, inbox := c.do("GET", "/api/v1/inbox", "")
	for _, it := range inbox {
		if id := it.(map[string]any)["id"]; id == "merge:T-21" || id == "decision:D-7" {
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
	go c.do("POST", "/api/v1/conversations/pm:cc/messages", `{"text":"ping"}`)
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

	// Seeded projects have prototype (cc) and off (ael).
	code, cc, _ := c.do("GET", "/api/v1/projects/cc", "")
	if code != 200 || cc["settings"].(map[string]any)["designMode"] != "prototype" {
		t.Fatalf("cc initial settings = %d %v", code, cc)
	}
	code, ael, _ := c.do("GET", "/api/v1/projects/ael", "")
	if code != 200 || ael["settings"].(map[string]any)["designMode"] != "off" {
		t.Fatalf("ael initial settings = %d %v", code, ael)
	}

	// Switch across all three modes and verify GET returns the saved mode (C2).
	for _, mode := range []string{"code", "off", "prototype"} {
		code, saved, _ := c.do("PATCH", "/api/v1/projects/cc/settings", `{"designMode":"`+mode+`"}`)
		if code != 200 || saved["settings"].(map[string]any)["designMode"] != mode {
			t.Fatalf("PATCH designMode=%s: %d %v", mode, code, saved)
		}
		code, fetched, _ := c.do("GET", "/api/v1/projects/cc", "")
		if code != 200 || fetched["settings"].(map[string]any)["designMode"] != mode {
			t.Fatalf("GET after designMode=%s: %d %v", mode, code, fetched)
		}
	}
	if code, _, _ := c.do("PATCH", "/api/v1/projects/cc/settings", `{"designMode":"invalid"}`); code != 400 {
		t.Fatalf("invalid designMode status = %d, want 400", code)
	}

	// Docs endpoint includes recipePath and previewService (C4).
	code, docs, _ := c.do("GET", "/api/v1/projects/cc/docs", "")
	if code != 200 || docs["recipePath"] != ".cadora/recipes/verify.yaml" || docs["previewService"] != false {
		t.Fatalf("docs = %d %v", code, docs)
	}
}
