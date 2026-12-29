package pm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cadora/internal/cadoraissue"
	"cadora/internal/store"
)

func t807Store(t *testing.T, repo string) *store.Store {
	t.Helper()
	s, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.CreateProject("demo", "Demo", repo, "main"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.CreateProject("other", "Other", "other/repo", "main"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}
func t807Report() cadoraissue.Report {
	return cadoraissue.Report{Kind: cadoraissue.KindBug, Area: cadoraissue.AreaTask, Title: "派工失败", Scene: "一个网页项目", Symptom: "任务没有开始", Impact: "工作停滞", Steps: "提交任务后等待", Expected: "任务开始"}
}
func t807Server(t *testing.T, status int) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == "GET" {
			_, _ = w.Write([]byte(`[]`))
			return
		}
		if r.Method == "POST" {
			w.WriteHeader(status)
			if status == 201 {
				_, _ = w.Write([]byte(`{"number":7,"html_url":"https://github.com/adougebabi/cadora/issues/7","state":"open"}`))
			}
		}
	}))
}
func t807Call(t *testing.T, tl *tools, name string, args any) map[string]any {
	t.Helper()
	b, _ := json.Marshal(args)
	out, _ := tl.run(name, string(b))
	var v map[string]any
	if err := json.Unmarshal([]byte(out), &v); err != nil {
		t.Fatal(out)
	}
	return v
}

func TestReportCadoraIssue(t *testing.T) {
	s := t807Store(t, "acme/repo")
	if err := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "token"}); err != nil {
		t.Fatal(err)
	}
	srv := t807Server(t, 201)
	defer srv.Close()
	svc := &cadoraissue.Service{Store: s, BaseURL: srv.URL, Auth: &cadoraissue.Auth{Store: s}, Review: func(context.Context, string, string, string) ([]cadoraissue.Finding, error) { return nil, nil }}
	got := t807Call(t, toolset(s, "demo", "", svc), "report_cadora_issue", map[string]any{"kind": "bug", "area": string(cadoraissue.AreaTask), "title": "派工失败", "scene": "一个网页项目", "symptom": "任务没有开始", "impact": "工作停滞", "steps": "提交任务后等待", "expected": "任务开始"})
	if got["result"] != "created" {
		t.Fatal(got)
	}
	ms, _ := s.Messages("pm:demo")
	if len(ms) != 1 || !strings.Contains(ms[0].Body["detail"].(string), "使用场景") {
		t.Fatal(ms)
	}
}
func TestReportCadoraIssueRejectsProjectInfo(t *testing.T) {
	s := t807Store(t, "acme/repo")
	svc := &cadoraissue.Service{Store: s, Review: func(context.Context, string, string, string) ([]cadoraissue.Finding, error) {
		t.Fatal("review must not run")
		return nil, nil
	}}
	got := t807Call(t, toolset(s, "demo", "", svc), "report_cadora_issue", map[string]any{"kind": "bug", "area": string(cadoraissue.AreaTask), "title": "派工失败", "scene": "访问 https://secret.example/path", "symptom": "任务没有开始", "steps": "等待", "expected": "开始"})
	if got["result"] != "rejected" || !strings.Contains(string(t807JSON(got["findings"])), "网址") {
		t.Fatal(got)
	}
}
func t807JSON(v any) []byte { b, _ := json.Marshal(v); return b }
func TestCadoraIssueReviewFailsClosed(t *testing.T) {
	s := t807Store(t, "acme/repo")
	called := false
	srv := t807Server(t, 201)
	defer srv.Close()
	svc := &cadoraissue.Service{Store: s, BaseURL: srv.URL, Review: func(context.Context, string, string, string) ([]cadoraissue.Finding, error) {
		called = true
		return []cadoraissue.Finding{{Field: "模型复核", Text: "业务信息", Hint: "改成通用说法"}}, nil
	}}
	got, _ := svc.Submit(context.Background(), "demo", cadoraissue.Input{Report: t807Report()})
	if got.Result != "rejected" || !called {
		t.Fatal(got, called)
	}
	xs, _ := s.ListCadoraIssues("demo")
	if len(xs) != 0 {
		t.Fatal(xs)
	}
}
func TestReportCadoraIssueFailureAndRetry(t *testing.T) {
	s := t807Store(t, "acme/repo")
	svc := &cadoraissue.Service{Store: s, Review: func(context.Context, string, string, string) ([]cadoraissue.Finding, error) { return nil, nil }}
	got := t807Call(t, toolset(s, "demo", "", svc), "report_cadora_issue", map[string]any{"kind": "bug", "area": string(cadoraissue.AreaTask), "title": "派工失败", "scene": "一个网页项目", "symptom": "任务没有开始", "steps": "等待", "expected": "开始"})
	if got["result"] != "manual" {
		t.Fatal(got)
	}
	xs, _ := s.ListCadoraIssues("demo")
	if len(xs) != 1 {
		t.Fatal(xs)
	}
	if err := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "token"}); err != nil {
		t.Fatal(err)
	}
	srv := t807Server(t, 201)
	defer srv.Close()
	svc.BaseURL = srv.URL
	svc.Auth = &cadoraissue.Auth{Store: s}
	id := xs[0].ID
	retry := t807Call(t, toolset(s, "demo", "", svc), "report_cadora_issue", map[string]any{"retry_id": id})
	if retry["result"] != "created" {
		t.Fatal(retry)
	}
}
func TestCadoraIssueStaysInProject(t *testing.T) {
	s := t807Store(t, "acme/repo")
	_, x, _, _ := s.BeginCadoraIssue("demo", store.CadoraIssueInput{Kind: "bug", Area: "任务与派工", Title: "私有问题", Body: "公开", Fields: "{}", Repo: cadoraissue.TargetRepo, Reviewed: true})
	if _, err := s.GetCadoraIssue("other", x.ID); err == nil {
		t.Fatal("cross-project issue visible")
	}
	got := t807Call(t, toolset(s, "other", "", &cadoraissue.Service{Store: s}), "list_cadora_issues", nil)
	if strings.Contains(string(t807JSON(got)), x.ID) {
		t.Fatal(got)
	}
}
func TestCadoraIssueClaimsAndOwnProject(t *testing.T) {
	if got := unbackedClaims("已经提了 issue", map[string]bool{}); len(got) != 1 {
		t.Fatal(got)
	}
	s := t807Store(t, cadoraissue.TargetRepo)
	svc := &cadoraissue.Service{Store: s}
	got := t807Call(t, toolset(s, "demo", "", svc), "report_cadora_issue", map[string]any{"kind": "bug", "area": string(cadoraissue.AreaTask), "title": "平台问题", "scene": "一个网页项目", "symptom": "失败", "steps": "等待", "expected": "成功"})
	if got["result"] != "failed" || !strings.Contains(string(t807JSON(got)), "cadora") {
		t.Fatal(got)
	}
}
