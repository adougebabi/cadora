package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

// T-265: API engine instance management. Keys go in; responses and logs only ever carry the masked form.
func TestAPIEngineInstances(t *testing.T) {
	var logs bytes.Buffer
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })

	const key = "sk-test-1234567890-SECRET-abcd"
	// A fake model API: accepts the key above, rejects anything else and echoes the key back in its message.
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if got == "" {
			got = r.Header.Get("x-api-key")
		}
		if got != key {
			w.WriteHeader(401)
			fmt.Fprintf(w, `{"error":{"type":"authentication_error","message":"Incorrect API key provided: %s"}}`, got)
			return
		}
		fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"p"}}],"content":[{"type":"text","text":"p"}]}`)
	}))
	defer model.Close()

	c := setup(t)
	c.login()
	raw := func(method, path, body string) (int, string) {
		t.Helper()
		req, _ := http.NewRequest(method, c.base+path, strings.NewReader(body))
		req.Header.Set("X-CSRF-Token", c.csrf)
		res, err := c.http.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var b bytes.Buffer
		b.ReadFrom(res.Body)
		if strings.Contains(b.String(), key) || strings.Contains(b.String(), "SECRET") {
			t.Fatalf("%s %s: response carries the key: %s", method, path, b.String())
		}
		return res.StatusCode, b.String()
	}
	type view struct {
		ID        int64  `json:"id"`
		Key       string `json:"key"`
		Name      string `json:"name"`
		HasKey    bool   `json:"hasKey"`
		KeyMasked string `json:"keyMasked"`
		Enabled   bool   `json:"enabled"`
		Ready     bool   `json:"ready"`
	}
	parse := func(body string, v any) {
		t.Helper()
		if err := json.Unmarshal([]byte(body), v); err != nil {
			t.Fatalf("%v: %s", err, body)
		}
	}

	// C1: add returns the instance with the key masked.
	code, body := raw("POST", "/api/v1/api-engines", fmt.Sprintf(`{"name":"OpenAI 主力","protocol":"openai","baseUrl":%q,"model":"gpt-x","key":%q,"concurrency":2}`, model.URL+"/", key))
	if code != 200 {
		t.Fatalf("create: %d %s", code, body)
	}
	var a view
	parse(body, &a)
	if a.ID == 0 || a.Name != "OpenAI 主力" || !a.HasKey || a.KeyMasked != "••••abcd" || !a.Enabled || !a.Ready || a.Key != fmt.Sprintf("api:%d", a.ID) {
		t.Fatalf("created: %+v", a)
	}
	code, body = raw("POST", "/api/v1/api-engines", fmt.Sprintf(`{"name":"备用","protocol":"anthropic","baseUrl":%q,"model":"m","key":"wrong-key-0000000000"}`, model.URL))
	var b view
	parse(body, &b)
	if code != 200 || b.KeyMasked != "••••0000" {
		t.Fatalf("create second: %d %s", code, body)
	}

	// C2: duplicate names are refused in plain Chinese, on add and on rename (case and spaces ignored).
	for _, req := range [][2]string{
		{"POST", `{"name":" openai 主力 ","baseUrl":"https://x.org","model":"m"}`},
		{"PATCH", `{"name":"OpenAI 主力"}`},
	} {
		path := "/api/v1/api-engines"
		if req[0] == "PATCH" {
			path += fmt.Sprintf("/%d", b.ID)
		}
		code, body = raw(req[0], path, req[1])
		if code != 409 || !strings.Contains(body, "已有名为「OpenAI 主力」的 API 引擎实例，请换一个名称") {
			t.Fatalf("%s duplicate: %d %s", req[0], code, body)
		}
	}

	// Edit without a key keeps the saved key; the list never carries it.
	code, body = raw("PATCH", fmt.Sprintf("/api/v1/api-engines/%d", a.ID), `{"model":"gpt-y"}`)
	if code != 200 || !strings.Contains(body, `"model":"gpt-y"`) || !strings.Contains(body, "••••abcd") {
		t.Fatalf("edit: %d %s", code, body)
	}
	raw("GET", "/api/v1/api-engines", "")

	// C3: switching off takes effect at once and leaves the instance out of the choices.
	choices := func() []view {
		t.Helper()
		code, body := raw("GET", "/api/v1/api-engines/choices", "")
		if code != 200 {
			t.Fatalf("choices: %d %s", code, body)
		}
		var out []view
		parse(body, &out)
		return out
	}
	has := func(list []view, id int64) bool {
		for _, v := range list {
			if v.ID == id {
				return true
			}
		}
		return false
	}
	if l := choices(); !has(l, a.ID) || !has(l, b.ID) {
		t.Fatalf("choices before: %+v", l)
	}
	code, body = raw("POST", fmt.Sprintf("/api/v1/api-engines/%d/enabled", b.ID), `{"enabled":false}`)
	if code != 200 || !strings.Contains(body, `"enabled":false`) {
		t.Fatalf("disable: %d %s", code, body)
	}
	if l := choices(); !has(l, a.ID) || has(l, b.ID) {
		t.Fatalf("choices after disable: %+v", l)
	}
	code, body = raw("GET", "/api/v1/api-engines", "")
	if code != 200 || !strings.Contains(body, "备用") {
		t.Fatalf("full list keeps the switched-off one: %s", body)
	}
	raw("POST", fmt.Sprintf("/api/v1/api-engines/%d/enabled", b.ID), `{"enabled":true}`)
	if l := choices(); !has(l, b.ID) {
		t.Fatalf("choices after enable: %+v", l)
	}

	// C4: a test gives success, or a failure with the cause; the key shows up in neither answer nor log.
	type result struct {
		OK      bool   `json:"ok"`
		Summary string `json:"summary"`
	}
	var r result
	code, body = raw("POST", fmt.Sprintf("/api/v1/api-engines/%d/test", a.ID), "")
	parse(body, &r)
	if code != 200 || !r.OK {
		t.Fatalf("test ok: %d %s", code, body)
	}
	code, body = raw("POST", fmt.Sprintf("/api/v1/api-engines/%d/test", b.ID), "")
	parse(body, &r)
	if code != 200 || r.OK || !strings.Contains(r.Summary, "API key 无效或没有权限") || !strings.Contains(r.Summary, "HTTP 401") {
		t.Fatalf("test failure: %d %s", code, body)
	}
	if strings.Contains(r.Summary, "wrong-key-0000000000") {
		t.Fatalf("summary carries the key: %s", r.Summary)
	}
	code, body = raw("PATCH", fmt.Sprintf("/api/v1/api-engines/%d", b.ID), fmt.Sprintf(`{"baseUrl":%q}`, "http://127.0.0.1:1"))
	if code != 200 {
		t.Fatalf("edit url: %d %s", code, body)
	}
	_, body = raw("POST", fmt.Sprintf("/api/v1/api-engines/%d/test", b.ID), "")
	parse(body, &r)
	if r.OK || r.Summary == "" {
		t.Fatalf("unreachable: %s", body)
	}

	// C5 (unreferenced): delete removes the row.
	code, body = raw("DELETE", fmt.Sprintf("/api/v1/api-engines/%d", b.ID), "")
	if code != 200 {
		t.Fatalf("delete: %d %s", code, body)
	}
	if code, body = raw("GET", fmt.Sprintf("/api/v1/api-engines/%d", b.ID), ""); code != 404 {
		t.Fatalf("deleted still there: %d %s", code, body)
	}
	if list, err := c.store.APIInstances(false); err != nil || has(func() []view {
		var out []view
		for _, v := range list {
			out = append(out, view{ID: v.ID})
		}
		return out
	}(), b.ID) {
		t.Fatalf("store still has it: %v", err)
	}

	for _, secret := range []string{key, "SECRET", "wrong-key-0000000000"} {
		if strings.Contains(logs.String(), secret) {
			t.Fatalf("log carries the key (%s):\n%s", secret, logs.String())
		}
	}
	if !strings.Contains(logs.String(), "api engine instance") {
		t.Fatalf("expected instance log lines:\n%s", logs.String())
	}
}
