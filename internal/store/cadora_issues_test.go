package store

import (
	"database/sql"
	"strings"
	"testing"
	"time"
)

func issueTestStore(t *testing.T) *Store {
	t.Helper()
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	s.Now = func() time.Time { return time.UnixMilli(1_000_000) }
	s.OnChange = func(...string) {}
	t.Cleanup(func() { s.Close() })
	if _, err := s.db.Exec(`INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES
		('p1','项目一','https://github.com/acme/shop.git','main','{}',1),
		('p2','项目二','git@github.com:other/repo.git','main','{}',1)`); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestCadoraIssuesMigration(t *testing.T) {
	s := issueTestStore(t)
	var table, idx string
	if err := s.db.QueryRow(`SELECT name FROM sqlite_master WHERE type='table' AND name='cadora_issues'`).Scan(&table); err != nil || table != "cadora_issues" {
		t.Fatalf("table: %q %v", table, err)
	}
	for _, want := range []string{"cadora_issues_project_created", "cadora_issues_project_fingerprint"} {
		if err := s.db.QueryRow(`SELECT name FROM sqlite_master WHERE type='index' AND name=?`, want).Scan(&idx); err != nil || idx != want {
			t.Fatalf("index %s: %v", want, err)
		}
	}
	var version int
	if err := s.db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil || version != SchemaVersion() {
		t.Fatalf("version=%d err=%v", version, err)
	}
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
}

func testIssueInput(title string) CadoraIssueInput {
	return CadoraIssueInput{Kind: "bug", Area: "dispatch", Title: title, Body: "公开正文", Fields: `{"symptom":"页面失败"}`, Source: "chat", Repo: "acme/shop"}
}

func TestCadoraIssueDedupe(t *testing.T) {
	s := issueTestStore(t)
	result, first, _, err := s.BeginCadoraIssue("p1", testIssueInput("同一个问题"))
	if err != nil || result != "created" {
		t.Fatal(result, err)
	}
	result, second, _, err := s.BeginCadoraIssue("p1", testIssueInput("同一个问题"))
	if err != nil || result != "linked" || second.ID != first.ID {
		t.Fatalf("%s %+v %v", result, second, err)
	}
	if _, err := s.FailCadoraIssue("p1", first.ID, "UNREACHABLE", "失败", ""); err != nil {
		t.Fatal(err)
	}
	result, retried, _, err := s.BeginCadoraIssue("p1", testIssueInput("同一个问题"))
	if err != nil || result != "retry" || retried.ID != first.ID {
		t.Fatal(result, err)
	}
	if _, err := s.FinishCadoraIssue("p1", first.ID, 1, "https://github.com/acme/shop/issues/1", "closed"); err != nil {
		t.Fatal(err)
	}
	result, fresh, _, err := s.BeginCadoraIssue("p1", testIssueInput("同一个问题"))
	if err != nil || result != "created" || fresh.ID == first.ID {
		t.Fatal(result, err)
	}
}

func TestCadoraIssueSimilar(t *testing.T) {
	s := issueTestStore(t)
	_, _, _, err := s.BeginCadoraIssue("p1", testIssueInput("部署队列一直失败"))
	if err != nil {
		t.Fatal(err)
	}
	result, _, similar, err := s.BeginCadoraIssue("p1", testIssueInput("部署队列一直超时"))
	if err != nil || result != "similar" || len(similar) != 1 {
		t.Fatalf("%s %d %v", result, len(similar), err)
	}
	if _, _, _, err := s.BeginCadoraIssue("p2", testIssueInput("部署队列一直超时")); err != nil {
		t.Fatal(err)
	}
	if list, err := s.ListCadoraIssues("p1"); err != nil || len(list) != 1 {
		t.Fatalf("project scope: %d %v", len(list), err)
	}
}

func TestCadoraIssueProjectScope(t *testing.T) {
	s := issueTestStore(t)
	_, issue, _, err := s.BeginCadoraIssue("p1", testIssueInput("隔离测试"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetCadoraIssue("p2", issue.ID); err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatal(err)
	}
	if _, err := s.RetryCadoraIssue("p2", issue.ID); err == nil {
		t.Fatal(err)
	}
	if err := s.DeleteFailed("p2", issue.ID); err == nil {
		t.Fatal(err)
	}
	if got, err := s.GetCadoraIssue("p1", issue.ID); err != nil || got.ID != issue.ID {
		t.Fatal(got, err)
	}
}

func TestCadoraIssueTerms(t *testing.T) {
	s := issueTestStore(t)
	if _, err := s.db.Exec(`INSERT INTO spaces(id,name,labels) VALUES('space-1','研发空间','["内部标签"]')`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO engine_accounts(space_id,engine,state) VALUES('space-1','claude-login','ok')`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO users(name,salt,hash,rounds,created) VALUES('login@example.com',x'01',x'02',1,1)`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO tasks(id,project_id,kind,title,state,updated) VALUES('T-1','p1','dev','本项目任务标题','done',1)`); err != nil {
		t.Fatal(err)
	}
	terms, err := s.CadoraIssueTerms("p1")
	if err != nil {
		t.Fatal(err)
	}
	all := strings.Join(terms, "|")
	for _, want := range []string{"p1", "项目一", "acme", "shop", "space-1", "研发空间", "内部标签", "claude-login", "login@example.com", "本项目任务标题"} {
		if !strings.Contains(all, want) {
			t.Fatalf("missing %q in %v", want, terms)
		}
	}
}

func TestCadoraIssueToken(t *testing.T) {
	s := issueTestStore(t)
	view, err := s.SaveCadoraIssueToken("0123456789abcdefTOKEN", false)
	if err != nil || !view.HasToken || view.TokenMasked != "••••OKEN" {
		t.Fatalf("%+v %v", view, err)
	}
	raw, _, err := s.CadoraIssueToken()
	if err != nil || raw != "0123456789abcdefTOKEN" {
		t.Fatal(raw, err)
	}
	view, err = s.CadoraIssueTokenView()
	if err != nil || view.TokenMasked != "••••OKEN" {
		t.Fatal(view, err)
	}
	if _, err := s.SaveCadoraIssueToken("", true); err != nil {
		t.Fatal(err)
	}
	view, err = s.CadoraIssueTokenView()
	if err != nil || view.HasToken {
		t.Fatal(view, err)
	}
	if _, err := s.db.Exec(`SELECT value FROM config WHERE key=?`, cadoraIssuesConfigKey); err != nil && err != sql.ErrNoRows {
		t.Fatal(err)
	}
}
