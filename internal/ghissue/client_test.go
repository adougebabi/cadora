package ghissue

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func testClient(s *httptest.Server) *Client { return &Client{BaseURL: s.URL, Token: "secret-token"} }

func TestCreateIssue(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/repos/acme/repo/issues" {
			t.Fatalf("request %s %s", r.Method, r.URL)
		}
		if r.Header.Get("Accept") != "application/vnd.github+json" || r.Header.Get("X-GitHub-Api-Version") == "" || r.Header.Get("User-Agent") != "cadora" {
			t.Fatal("missing GitHub headers")
		}
		var in struct {
			Title, Body string
			Labels      []string
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			t.Fatal(err)
		}
		if in.Title != "title" || in.Body != "body" || len(in.Labels) != 1 || in.Labels[0] != "bug" {
			t.Fatalf("payload %#v", in)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"number":7,"html_url":"https://github.com/acme/repo/issues/7","state":"open"}`))
	}))
	defer s.Close()
	i, err := testClient(s).Create(context.Background(), "acme/repo", "title", "body", []string{"bug"})
	if err != nil || i.Number != 7 {
		t.Fatalf("issue=%#v err=%v", i, err)
	}
}

func TestErrorCodes(t *testing.T) {
	for _, tc := range []struct {
		status int
		code   string
	}{{401, "TOKEN_INVALID"}, {403, "NO_PERMISSION"}, {404, "REPO_UNAVAILABLE"}, {410, "ISSUES_DISABLED"}, {422, "REJECTED"}, {429, "RATE_LIMITED"}} {
		headers := make(http.Header)
		if tc.status == 429 {
			headers.Set("Retry-After", "30")
		}
		err := classifyResponse(tc.status, headers, []byte(`{"message":"secret-token"}`), "secret-token", false)
		if err.Code != tc.code || err.Message == "" || strings.Contains(err.Raw, "secret-token") {
			t.Fatalf("status %d: %#v", tc.status, err)
		}
	}
	dns := &net.DNSError{Err: "no such host", Name: "github.invalid"}
	if err := classifyTransport(dns, true, "secret-token"); err.Code != "UNREACHABLE" || strings.Contains(err.Raw, "secret-token") || !strings.Contains(err.Message, "连接") {
		t.Fatalf("dns: %#v", err)
	}
	if err := classifyTransport(context.DeadlineExceeded, true, "secret-token"); err.Code != "UNCERTAIN" || strings.Contains(err.Raw, "secret-token") || !strings.Contains(err.Message, "隐藏标记") {
		t.Fatalf("timeout: %#v", err)
	}
}

func TestFindMarker(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Link", `</repos/acme/repo/issues?page=2>; rel="next"`)
		_, _ = w.Write([]byte(`[{"number":1,"body":"x","pull_request":{}},{"number":2,"body":"marker"}]`))
	}))
	defer s.Close()
	i, err := testClient(s).FindMarker(context.Background(), "acme/repo", "marker", time.Time{})
	if err != nil || i.Number != 2 {
		t.Fatalf("%#v %v", i, err)
	}
}

func TestManualURL(t *testing.T) {
	body := strings.Repeat("正文", 5000) + "\n<!-- marker -->"
	u, truncated := ManualURL("acme/repo", "title", body, []string{"bug"})
	if !truncated || len(u) > 8000 || !strings.Contains(u, "marker") {
		t.Fatalf("len=%d", len([]byte(u)))
	}
}
