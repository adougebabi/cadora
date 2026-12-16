package api_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"

	"cadora/internal/api"
	"cadora/internal/chatmodel"
	"cadora/internal/events"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// PM picks its model as an API engine instance on its bot card, like any bot, and only API instances; the
// helper model is an instance too. Both protocols work.
func TestPMUsesAPIEngineInstances(t *testing.T) {
	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	openai := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer sk-o" {
			http.Error(w, `{"error":"bad"}`, 401)
			return
		}
		w.Write([]byte(`{"model":"deepseek-chat","choices":[{"finish_reason":"stop","message":{"role":"assistant","content":"来自 openai"}}]}`))
	}))
	defer openai.Close()
	anthropic := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != "sk-a" {
			http.Error(w, `{"error":"bad"}`, 401)
			return
		}
		w.Write([]byte(`{"model":"claude-x","stop_reason":"end_turn","content":[{"type":"text","text":"来自 anthropic"}],"usage":{"input_tokens":3,"output_tokens":2}}`))
	}))
	defer anthropic.Close()

	models := &chatmodel.Resolver{Store: st}
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: t.TempDir(), Models: models}).Handler(nil))
	defer srv.Close()
	jar, _ := cookiejar.New(nil)
	c := &client{t: t, base: srv.URL, http: &http.Client{Jar: jar}}
	c.login()

	// No instance at all: PM is the rule-based mock, so the product still works without a key.
	if _, err := st.CreateProject("p1", "P1", "https://example.com/p1.git", "main"); err != nil {
		t.Fatal(err)
	}
	if _, ok := models.PM("p1").(provider.Mock); !ok {
		t.Fatalf("no instances: PM = %T", models.PM("p1"))
	}

	code, o, _ := c.do("POST", "/api/v1/api-engines", fmt.Sprintf(`{"name":"DeepSeek","protocol":"openai","baseUrl":"%s/v1","key":"sk-o","model":"deepseek-chat"}`, openai.URL))
	if code != 200 {
		t.Fatalf("add openai instance: %d %v", code, o)
	}
	code, a, _ := c.do("POST", "/api/v1/api-engines", fmt.Sprintf(`{"name":"Claude","protocol":"anthropic","baseUrl":"%s","key":"sk-a","model":"claude-x","vision":true,"priceIn":3,"priceOut":15}`, anthropic.URL))
	if code != 200 || a["vision"] != true || a["priceIn"] != float64(3) {
		t.Fatalf("add anthropic instance: %d %v", code, a)
	}
	oKey, aKey := o["key"].(string), a["key"].(string)

	// Instances exist but p1's PM has none chosen: calls fail saying where to choose.
	if _, err := models.PM("p1").Chat(context.Background(), provider.Request{}); err == nil {
		t.Fatal("PM without a model answered")
	}
	// A new project's PM starts on an instance that can run.
	if _, err := st.CreateProject("p2", "P2", "https://example.com/p2.git", "main"); err != nil {
		t.Fatal(err)
	}
	if got, _, _ := st.PMEngines("p2"); got != oKey {
		t.Fatalf("new PM engine = %q, want %s", got, oKey)
	}
	chat := func(project string) string {
		res, err := models.PM(project).Chat(context.Background(), provider.Request{Messages: []provider.Message{{Role: "user", Content: "hi"}}})
		if err != nil {
			t.Fatalf("%s: %v", project, err)
		}
		return res.Message.Content
	}
	if got := chat("p2"); got != "来自 openai" {
		t.Fatalf("p2 = %q", got)
	}

	// PM can only pick API engine instances.
	if code, body, _ := c.do("PATCH", "/api/v1/bots/p1-pm", `{"engineKey":"claude"}`); code != 400 {
		t.Fatalf("PM on a CLI engine: %d %v", code, body)
	}
	if code, body, _ := c.do("PATCH", "/api/v1/bots/p1-pm", `{"engineKey":"`+aKey+`","fallbackEngine":"codex"}`); code != 400 {
		t.Fatalf("PM fallback on a CLI engine: %d %v", code, body)
	}
	if code, body, _ := c.do("PATCH", "/api/v1/bots/p1-pm", `{"engineKey":"`+aKey+`"}`); code != 200 {
		t.Fatalf("PM on an API instance: %d %v", code, body)
	}
	if got := chat("p1"); got != "来自 anthropic" {
		t.Fatalf("p1 = %q", got)
	}
	if !provider.AcceptsImages(models.PM("p1")) || provider.AcceptsImages(models.PM("p2")) {
		t.Fatal("vision follows the instance")
	}
	// Two projects, two models: p2 is unchanged.
	if got := chat("p2"); got != "来自 openai" {
		t.Fatalf("p2 after p1 switched = %q", got)
	}

	// Switching the instance off takes effect on the next call, with a reason for the person.
	if _, err := st.SetAPIInstanceEnabled(int64(a["id"].(float64)), false); err != nil {
		t.Fatal(err)
	}
	_, err = models.PM("p1").Chat(context.Background(), provider.Request{})
	var se *provider.SetupError
	if err == nil || !errors.As(err, &se) {
		t.Fatalf("switched-off instance: %v", err)
	}
	// With a fallback instance, PM carries on there.
	if code, body, _ := c.do("PATCH", "/api/v1/bots/p1-pm", `{"fallbackEngine":"`+oKey+`"}`); code != 200 {
		t.Fatalf("set fallback: %d %v", code, body)
	}
	if got := chat("p1"); got != "来自 openai" {
		t.Fatalf("p1 with fallback = %q", got)
	}

	// The helper model is an instance, or none.
	if code, body, _ := c.do("GET", "/api/v1/provider", ""); code != 200 || body["assist"].(map[string]any)["engine"] != "" {
		t.Fatalf("initial helper: %d %v", code, body)
	}
	if code, body, _ := c.do("PUT", "/api/v1/provider/assist", `{"engine":"claude"}`); code != 400 {
		t.Fatalf("helper on a CLI engine: %d %v", code, body)
	}
	code, body, _ := c.do("PUT", "/api/v1/provider/assist", `{"engine":"`+oKey+`"}`)
	if as := body["assist"].(map[string]any); code != 200 || as["engine"] != oKey || as["active"] != "DeepSeek" {
		t.Fatalf("set helper: %d %v", code, body)
	}
	if models.Assist() == nil {
		t.Fatal("helper not in use")
	}
	if _, body, _ := c.do("PUT", "/api/v1/provider/assist", `{"engine":""}`); body["assist"].(map[string]any)["engine"] != "" || models.Assist() != nil {
		t.Fatalf("clear helper: %v", body)
	}
}
