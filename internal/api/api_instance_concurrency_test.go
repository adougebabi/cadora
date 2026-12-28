package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// T-818 C3: omitting concurrency on edit preserves the stored value.
func TestAPIInstanceEditWithoutConcurrency(t *testing.T) {
	c := setup(t)
	c.login()
	raw := func(method, path, body string) (int, []byte) {
		t.Helper()
		req, err := http.NewRequest(method, c.base+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-CSRF-Token", c.csrf)
		res, err := c.http.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var out bytes.Buffer
		_, _ = out.ReadFrom(res.Body)
		return res.StatusCode, out.Bytes()
	}
	code, body := raw("POST", "/api/v1/api-engines", `{"name":"T818","protocol":"openai","baseUrl":"https://example.test","model":"model","concurrency":7}`)
	if code != http.StatusOK {
		t.Fatalf("create: %d %s", code, body)
	}
	var created struct {
		ID          int64 `json:"id"`
		Concurrency int   `json:"concurrency"`
	}
	if err := json.Unmarshal(body, &created); err != nil {
		t.Fatal(err)
	}
	if created.ID == 0 || created.Concurrency != 7 {
		t.Fatalf("created: %s", body)
	}
	code, body = raw("PATCH", fmt.Sprintf("/api/v1/api-engines/%d", created.ID), `{"model":"changed"}`)
	if code != http.StatusOK {
		t.Fatalf("edit: %d %s", code, body)
	}
	var edited struct {
		Concurrency int `json:"concurrency"`
	}
	if err := json.Unmarshal(body, &edited); err != nil {
		t.Fatal(err)
	}
	if edited.Concurrency != 7 {
		t.Fatalf("concurrency changed when omitted: %s", body)
	}
}
