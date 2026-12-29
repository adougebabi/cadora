package cadoraissue

import (
	"cadora/internal/store"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func t806Store(t *testing.T) *store.Store {
	t.Helper()
	return t806StoreAt(t, ":memory:")
}

func t806StoreAt(t *testing.T, path string) *store.Store {
	t.Helper()
	s, e := store.Open(path)
	if e != nil {
		t.Fatal(e)
	}
	s.Now = func() time.Time { return time.UnixMilli(1000000) }
	s.OnChange = func(...string) {}
	if _, e = s.CreateProject("p", "项目", "acme/repo", "main"); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { s.Close() })
	return s
}
func t806Report() Report {
	return Report{Kind: KindBug, Area: AreaUI, Title: "页面失败", Scene: "一个网页表单", Symptom: "无法打开", Impact: "工作停滞", Steps: "点击按钮", Expected: "页面打开"}
}
func t806Server(t *testing.T, fn http.HandlerFunc) *httptest.Server {
	srv := httptest.NewServer(fn)
	t.Cleanup(srv.Close)
	return srv
}
func TestSubmitCreatesIssue(t *testing.T) {
	s := t806Store(t)
	if err := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "token"}); err != nil {
		t.Fatal(err)
	}
	srv := t806Server(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			t.Fatalf("method %s", r.Method)
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"number":3,"html_url":"https://github.com/acme/repo/issues/3","state":"open"}`))
	})
	svc := &Service{Store: s, BaseURL: srv.URL, Auth: &Auth{Store: s}, Version: "1.0", Review: func(context.Context, string, string, string) ([]Finding, error) { return nil, nil }}
	got, e := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
	if e != nil || got.Result != "created" || got.Issue.IssueNumber != 3 {
		t.Fatalf("%+v %v", got, e)
	}
}
func TestSubmitBlockedSendsNothing(t *testing.T) {
	s := t806Store(t)
	called := false
	svc := &Service{Store: s, Review: func(context.Context, string, string, string) ([]Finding, error) { called = true; return nil, nil }}
	got, e := svc.Submit(context.Background(), "p", Input{Report: Report{Kind: KindBug, Area: AreaUI, Title: "坏", Scene: "访问 https://secret.example", Symptom: "x", Steps: "x", Expected: "x"}})
	if e != nil || got.Result != "rejected" || called {
		t.Fatalf("%+v review=%v err=%v", got, called, e)
	}
}
func TestSubmitFailuresKeepContent(t *testing.T) {
	s := t806Store(t)
	svc := &Service{Store: s, Review: func(context.Context, string, string, string) ([]Finding, error) { return nil, nil }}
	got, e := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
	if e != nil || got.Result != "manual" || got.Issue.ErrorCode != "NOT_CONFIGURED" {
		t.Fatalf("%+v %v", got, e)
	}
	xs, _ := s.ListCadoraIssues("p")
	if len(xs) != 1 || !strings.Contains(xs[0].Title, "页面失败") {
		t.Fatal(xs)
	}
}
func TestRetryReconciles(t *testing.T) {
	s := t806Store(t)
	if err := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "token"}); err != nil {
		t.Fatal(err)
	}
	in := store.CadoraIssueInput{Kind: "bug", Area: string(AreaUI), Title: "[缺陷] 页面失败", Body: "正文", Fields: "{}", Repo: TargetRepo, Reviewed: true}
	_, x, _, _ := s.BeginCadoraIssue("p", in)
	_, _ = s.FailCadoraIssue("p", x.ID, "UNREACHABLE", "x", "")
	srv := t806Server(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			w.Write([]byte(`[{"number":9,"body":"<!-- cadora-issue:` + x.ID + ` -->","html_url":"https://github.com/adougebabi/cadora/issues/9","state":"open"}]`))
		}
	})
	svc := &Service{Store: s, BaseURL: srv.URL, Auth: &Auth{Store: s}}
	got, e := svc.Retry(context.Background(), "p", x.ID)
	if e != nil || got.Result != "created" && got.Result != "linked" {
		t.Fatalf("%+v %v", got, e)
	}
}
func TestSubmitDoesNotBlockStore(t *testing.T) {
	s := t806Store(t)
	release := make(chan struct{})
	svc := &Service{Store: s, Review: func(context.Context, string, string, string) ([]Finding, error) { <-release; return nil, nil }}
	done := make(chan struct{})
	go func() { _, _ = svc.Submit(context.Background(), "p", Input{Report: t806Report()}); close(done) }()
	time.Sleep(20 * time.Millisecond)
	if _, e := s.ListCadoraIssues("p"); e != nil {
		t.Fatal(e)
	}
	close(release)
	<-done
}
func TestSyncKeepsLastState(t *testing.T) {
	s := t806Store(t)
	_, x, _, _ := s.BeginCadoraIssue("p", store.CadoraIssueInput{Kind: "bug", Area: "界面", Title: "x", Body: "x", Fields: "{}", Repo: TargetRepo, Reviewed: true})
	_, _ = s.FinishCadoraIssue("p", x.ID, 1, "u", "open")
	srv := t806Server(t, func(w http.ResponseWriter, r *http.Request) { http.Error(w, "down", 500) })
	if err := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "token"}); err != nil {
		t.Fatal(err)
	}
	svc := &Service{Store: s, BaseURL: srv.URL, Auth: &Auth{Store: s}}
	xs, e := svc.Sync(context.Background(), "p")
	if e != nil || len(xs) != 1 || xs[0].IssueState != "open" || xs[0].SyncError == "" {
		t.Fatalf("%+v %v", xs, e)
	}
}

var _ = json.Valid
