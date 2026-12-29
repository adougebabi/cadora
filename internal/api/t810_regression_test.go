package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"cadora/internal/cadoraissue"
	"cadora/internal/store"
)

func t810Items(t *testing.T, out any) []cadoraIssueView {
	t.Helper()
	items, ok := out.(map[string]any)["items"].([]cadoraIssueView)
	if !ok {
		t.Fatalf("%+v", out)
	}
	return items
}

// The issues page needs the close reason, and a failed sync must keep the last good status and time.
func TestCadoraIssueSyncKeepsReasonAndLastGoodTime(t *testing.T) {
	s := t806APIStore(t)
	now := int64(1_000_000)
	s.Now = func() time.Time { return time.UnixMilli(now) }
	fail := false
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if fail {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"message":"Not Found"}`))
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"number": 7, "state": "open", "state_reason": "reopened", "html_url": "https://github.com/x/y/issues/7"})
	}))
	defer gh.Close()
	if e := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "secret-token"}); e != nil {
		t.Fatal(e)
	}
	_, issue, _, e := s.BeginCadoraIssue("p1", store.CadoraIssueInput{Kind: "bug", Area: "界面", Title: "标题", Body: "公开", Fields: "{}", Repo: cadoraissue.TargetRepo})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.FinishCadoraIssue("p1", issue.ID, 7, "https://github.com/x/y/issues/7", "open"); e != nil {
		t.Fatal(e)
	}
	sync := func() cadoraIssueView {
		t.Helper()
		// A fresh service skips the 60 second throttle.
		srv := &Server{Store: s, CadoraIssues: &cadoraissue.Service{Store: s, BaseURL: gh.URL, Auth: &cadoraissue.Auth{Store: s}}}
		r := httptest.NewRequest("POST", "/", nil)
		r.SetPathValue("p", "p1")
		out, e := srv.syncCadoraIssues(httptest.NewRecorder(), r, nil)
		if e != nil {
			t.Fatal(e)
		}
		return t810Items(t, out)[0]
	}
	got := sync()
	if got.StateReason != "reopened" || got.SyncedAt != 1_000_000 || got.SyncError != "" {
		t.Fatalf("after sync: %+v", got)
	}
	fail, now = true, 2_000_000
	got = sync()
	if got.IssueState != "open" || got.StateReason != "reopened" || got.SyncedAt != 1_000_000 || got.SyncError == "" {
		t.Fatalf("after failed sync: %+v", got)
	}
}

func TestCadoraIssueInterruptedReadsAsFailed(t *testing.T) {
	s := t806APIStore(t)
	now := int64(1_000_000)
	s.Now = func() time.Time { return time.UnixMilli(now) }
	_, issue, _, e := s.BeginCadoraIssue("p1", store.CadoraIssueInput{Kind: "bug", Area: "界面", Title: "标题", Body: "公开", Fields: "{}", Repo: cadoraissue.TargetRepo})
	if e != nil {
		t.Fatal(e)
	}
	srv := &Server{Store: s}
	r := httptest.NewRequest("GET", "/", nil)
	r.SetPathValue("p", "p1")
	list := func() cadoraIssueView {
		t.Helper()
		out, e := srv.listCadoraIssues(httptest.NewRecorder(), r, nil)
		if e != nil {
			t.Fatal(e)
		}
		return t810Items(t, out)[0]
	}
	if got := list(); got.State != "submitting" {
		t.Fatalf("fresh: %+v", got)
	}
	if e := s.DeleteFailedCadoraIssue("p1", issue.ID); e == nil {
		t.Fatal("a submission in progress must not be deletable")
	}
	now += 120_001
	if got := list(); got.State != "failed" || got.ErrorCode != "INTERRUPTED" || got.Error == "" {
		t.Fatalf("stale: %+v", got)
	}
	if e := s.DeleteFailedCadoraIssue("p1", issue.ID); e != nil {
		t.Fatal(e)
	}
}

func TestCadoraIssueRetryBlockedContentKeepsRecord(t *testing.T) {
	s := t806APIStore(t)
	_, issue, _, e := s.BeginCadoraIssue("p1", store.CadoraIssueInput{Kind: "bug", Area: "界面", Title: "打开 https://internal.example.com 失败", Body: "公开", Fields: "{}", Repo: cadoraissue.TargetRepo})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.FailCadoraIssue("p1", issue.ID, "UNREACHABLE", "连不上", ""); e != nil {
		t.Fatal(e)
	}
	r := httptest.NewRequest("POST", "/", nil)
	r.SetPathValue("p", "p1")
	r.SetPathValue("id", issue.ID)
	out, e := (&Server{Store: s}).retryCadoraIssue(httptest.NewRecorder(), r, nil)
	if e != nil {
		t.Fatal(e)
	}
	m, ok := out.(map[string]any)
	if !ok {
		t.Fatalf("%+v", out)
	}
	v := m["issue"].(cadoraIssueView)
	if m["result"] != "failed" || v.ErrorCode != "CONTENT_BLOCKED" || v.Body != "公开" || v.ManualURL != "" {
		t.Fatalf("%+v", m)
	}
}
