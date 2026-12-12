package api_test

import (
	"context"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/provider"
	"cadora/internal/store"
)

func TestProviderSettingsFromTheApp(t *testing.T) {
	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sk-1" {
			http.Error(w, `{"error":"bad key"}`, 401)
			return
		}
		w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"ok"}}]}`))
	}))
	defer model.Close()

	sw := provider.NewSwitch(provider.Mock{})
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: t.TempDir(), Provider: sw}).Handler(nil))
	defer srv.Close()
	jar, _ := cookiejar.New(nil)
	c := &client{t: t, base: srv.URL, http: &http.Client{Jar: jar}}
	c.login()

	if code, body, _ := c.do("GET", "/api/v1/provider", ""); code != 200 || body["hasKey"] != false || !strings.HasPrefix(body["active"].(string), "Mock") {
		t.Fatalf("initial: %d %v", code, body)
	}
	// A wrong key fails the test without saving anything.
	if _, body, _ := c.do("POST", "/api/v1/provider/test", `{"url":"`+model.URL+`","key":"sk-0","model":"m"}`); body["ok"] != false {
		t.Fatalf("bad key test: %v", body)
	}
	if _, body, _ := c.do("POST", "/api/v1/provider/test", `{"url":"`+model.URL+`","key":"sk-1","model":"m"}`); body["ok"] != true || body["reply"] != "ok" {
		t.Fatalf("good key test: %v", body)
	}
	code, body, _ := c.do("PUT", "/api/v1/provider", `{"url":" `+model.URL+`/ ","key":"sk-1","model":"m","priceIn":0.27,"priceOut":1.1}`)
	if code != 200 || body["hasKey"] != true || body["active"] != "m" || body["url"] != model.URL || body["key"] != nil {
		t.Fatalf("save: %d %v", code, body)
	}
	if sw.Name() != "m" {
		t.Fatalf("PM still on %s", sw.Name())
	}
	// Saving without a key keeps the stored one; testing without a key uses it too.
	if _, body, _ := c.do("PUT", "/api/v1/provider", `{"url":"`+model.URL+`","model":"m2"}`); body["hasKey"] != true || sw.Name() != "m2" {
		t.Fatalf("keep key: %v", body)
	}
	if _, body, _ := c.do("POST", "/api/v1/provider/test", `{"url":"`+model.URL+`","model":"m2"}`); body["ok"] != true {
		t.Fatalf("test with stored key: %v", body)
	}
	if code, _, _ := c.do("PUT", "/api/v1/provider", `{"url":"ftp://x","model":"m"}`); code != 400 {
		t.Fatalf("bad url accepted: %d", code)
	}
	// Clearing the address and model goes back to the mock and forgets the key.
	if _, body, _ := c.do("PUT", "/api/v1/provider", `{"url":"","model":""}`); body["hasKey"] != false || !strings.HasPrefix(sw.Name(), "Mock") {
		t.Fatalf("clear: %v", body)
	}

}

// The helper model (辅助模型) is saved with the same form, borrows PM's address and key when its own is empty,
// and is rebuilt whenever PM's settings change.
func TestAssistSettingsFromTheApp(t *testing.T) {
	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	var seen []string
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.Header.Get("Authorization"))
		if a := r.Header.Get("Authorization"); a != "Bearer sk-1" && a != "Bearer sk-cheap" {
			http.Error(w, `{"error":"bad key"}`, 401)
			return
		}
		w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"ok"}}]}`))
	}))
	defer model.Close()

	sw := provider.NewSwitch(provider.Mock{})
	assist := provider.NewSwitch(nil)
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: t.TempDir(), Provider: sw, Assist: assist}).Handler(nil))
	defer srv.Close()
	jar, _ := cookiejar.New(nil)
	c := &client{t: t, base: srv.URL, http: &http.Client{Jar: jar}}
	c.login()

	if _, body, _ := c.do("GET", "/api/v1/provider", ""); body["assist"].(map[string]any)["active"] != "" {
		t.Fatalf("no helper at first: %v", body)
	}
	// Saving PM without the assist field leaves the helper alone (older clients, e2e).
	c.do("PUT", "/api/v1/provider", `{"url":"`+model.URL+`","key":"sk-1","model":"big"}`)
	if assist.Current() != nil {
		t.Fatal("helper appeared without being set")
	}
	// Only a model name: borrows PM's address and key.
	if _, body, _ := c.do("POST", "/api/v1/provider/test?target=assist", `{"url":"`+model.URL+`","model":"big","assist":{"model":"small"}}`); body["ok"] != true {
		t.Fatalf("helper test: %v", body)
	}
	code, body, _ := c.do("PUT", "/api/v1/provider", `{"url":"`+model.URL+`","model":"big","assist":{"model":" small ","priceIn":0.1,"priceOut":0.2}}`)
	av := body["assist"].(map[string]any)
	if code != 200 || av["model"] != "small" || av["active"] != "small" || av["hasKey"] != false || assist.Current() == nil || assist.Current().Name() != "small" {
		t.Fatalf("save helper: %d %v", code, body)
	}
	if sw.Name() != "big" {
		t.Fatalf("PM moved to %s", sw.Name())
	}
	// Its own address and key.
	if _, body, _ := c.do("PUT", "/api/v1/provider", `{"url":"`+model.URL+`","model":"big","assist":{"url":"`+model.URL+`/v2","key":"sk-cheap","model":"small"}}`); body["assist"].(map[string]any)["hasKey"] != true {
		t.Fatalf("own key: %v", body)
	}
	seen = nil
	assist.Current().Chat(context.Background(), provider.Request{Messages: []provider.Message{{Role: "user", Content: "hi"}}})
	if len(seen) != 1 || seen[0] != "Bearer sk-cheap" {
		t.Fatalf("helper used key %v", seen)
	}
	// A bad helper address saves nothing.
	if code, _, _ := c.do("PUT", "/api/v1/provider", `{"url":"`+model.URL+`","model":"other","assist":{"url":"ftp://x","model":"small"}}`); code != 400 || sw.Name() != "big" {
		t.Fatalf("bad helper url: %d, PM %s", code, sw.Name())
	}
	// An empty model clears the helper: PM's model does the work again.
	if _, body, _ := c.do("PUT", "/api/v1/provider", `{"url":"`+model.URL+`","model":"big","assist":{"model":""}}`); body["assist"].(map[string]any)["active"] != "" || assist.Current() != nil {
		t.Fatalf("clear helper: %v", body)
	}
}
