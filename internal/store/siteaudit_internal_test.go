package store

import (
	"database/sql"
	"strings"
	"testing"
	"time"
)

func header(border, height string) map[string]map[string]string {
	color := "rgb(221, 221, 221)"
	if border == "0px" {
		color = "rgb(0, 0, 0)"
	}
	return map[string]map[string]string{"页头": {"borderBottomWidth": border, "borderBottomColor": color, "height": height}}
}

func TestSiteAuditFindings(t *testing.T) {
	r := SiteAuditReport{Reference: "群聊", Pages: []SiteAuditPage{
		{Name: "群聊", Width: 1280, Checked: true, Styles: header("1px", "56px")},
		{Name: "PM", Width: 1280, Checked: true, Styles: header("1px", "57px")},   // 1px taller: same
		{Name: "项目设置", Width: 1280, Checked: true, Styles: header("0px", "56px")}, // no bottom border
		{Name: "空间", Width: 1280, Checked: true, Styles: map[string]map[string]string{"页头": nil}},
		{Name: "空间", Width: 375, Checked: true, Nested: []string{"div.overflow-y-auto 在 main 里也能滚"}, OverflowX: 30},
		{Name: "收件箱", Width: 1280, Checked: false},
	}}
	got := strings.Join(siteAuditFindings(r), "\n")
	for _, want := range []string{
		"项目设置 1280px 的「页头」和群聊页不一样：borderBottomWidth 0px（群聊页 1px）",
		"空间 1280px 没有找到「页头」",
		"空间 375px 双滚动条",
		"空间 375px 页面横向溢出 30px",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in:\n%s", want, got)
		}
	}
	if strings.Contains(got, "PM 1280px") || strings.Contains(got, "收件箱") || strings.Contains(got, "borderBottomColor") {
		t.Errorf("1px of height, or an unchecked page, is no finding:\n%s", got)
	}
}

// New findings are listed in PM chat with a card; the same findings the next day are not; "建任务修" makes
// a task listing them.
func TestSaveSiteAuditTellsWhatIsNew(t *testing.T) {
	s, now, sp, _ := patrolSetup(t, true, 0)
	if got := siteAuditWantsNow(t, s, sp); len(got) != 1 {
		t.Fatalf("first audit is due: %+v", got)
	}
	if got := siteAuditWantsNow(t, s, sp); len(got) != 0 {
		t.Fatalf("asked, not again within the hour: %+v", got)
	}
	r := SiteAuditReport{Head: "abc", Reference: "群聊", Pages: []SiteAuditPage{
		{Name: "群聊", Width: 1280, Checked: true, Styles: header("1px", "56px")},
		{Name: "项目设置", Width: 1280, Checked: true, Styles: header("0px", "56px")},
	}}
	if err := s.SaveSiteAudit(sp, "demo", r); err != nil {
		t.Fatal(err)
	}
	cards := func() []string {
		rows, _ := s.db.Query("SELECT id FROM decisions WHERE kind=? ORDER BY id", decisionSiteAudit)
		defer rows.Close()
		var ids []string
		for rows.Next() {
			var id string
			rows.Scan(&id)
			ids = append(ids, id)
		}
		return ids
	}
	if len(cards()) != 1 {
		t.Fatalf("one card: %v", cards())
	}
	*now = now.Add(SiteAuditEvery)
	if got := siteAuditWantsNow(t, s, sp); len(got) != 1 {
		t.Fatal("due again the next day")
	}
	if err := s.SaveSiteAudit(sp, "demo", r); err != nil {
		t.Fatal(err)
	}
	if len(cards()) != 1 {
		t.Fatalf("nothing new, no new card: %v", cards())
	}
	if _, err := s.Decide(cards()[0], SiteAuditOptCreate); err != nil {
		t.Fatal(err)
	}
	var title, brief string
	s.db.QueryRow("SELECT title, brief FROM tasks WHERE project_id='demo' ORDER BY rowid DESC LIMIT 1").Scan(&title, &brief)
	if title != "修复巡检发现的界面问题" || !strings.Contains(brief, "项目设置 1280px") {
		t.Fatalf("task: %q %q", title, brief)
	}
}

// The daily audit also ran the whole regression suite: new failures are listed for PM, and the task made
// from them carries each test's output and a criterion that they pass.
func TestSiteAuditRegressionFailures(t *testing.T) {
	s, _, sp, _ := patrolSetup(t, true, 0)
	r := SiteAuditReport{Head: "abc", Reference: "群聊",
		Pages:      []SiteAuditPage{{Name: "群聊", Width: 1280, Checked: true, Styles: header("1px", "56px")}},
		Regression: &SiteAuditRegression{Total: 81, Failed: []RegressionFailure{{File: "web/e2e/regression/t697-slots.mjs", Output: "AssertionError: 期望 3 个槽位"}}}}
	if err := s.SaveSiteAudit(sp, "demo", r); err != nil {
		t.Fatal(err)
	}
	var id, question string
	s.db.QueryRow("SELECT id, question FROM decisions WHERE kind=?", decisionSiteAudit).Scan(&id, &question)
	if !strings.Contains(question, "回归测试没过 1 处") {
		t.Fatalf("card: %q", question)
	}
	var said string
	s.db.QueryRow("SELECT body FROM messages WHERE body LIKE '%全部 81 个回归测试%'").Scan(&said)
	if said == "" {
		t.Fatal("PM did not say the suite ran")
	}
	if _, err := s.Decide(id, SiteAuditOptCreate); err != nil {
		t.Fatal(err)
	}
	var title, brief, criteria string
	s.db.QueryRow("SELECT title, brief, criteria FROM tasks WHERE project_id='demo' ORDER BY rowid DESC LIMIT 1").Scan(&title, &brief, &criteria)
	if title != "修复每日全量回归没过的测试" || !strings.Contains(brief, "期望 3 个槽位") || !strings.Contains(criteria, "t697-slots.mjs") || strings.Contains(criteria, "双滚动条") {
		t.Fatalf("task: %q\n%s\n%s", title, brief, criteria)
	}
}

// A suite that did not run, or not to its end, is told; what failed before and did not run now is not
// announced again; a flaky test is no finding.
func TestSiteAuditRegressionUnfinished(t *testing.T) {
	s, now, sp, _ := patrolSetup(t, true, 0)
	page := []SiteAuditPage{{Name: "群聊", Width: 1280, Checked: true, Styles: header("1px", "56px")}}
	save := func(g SiteAuditRegression) (cards int, findings string) {
		t.Helper()
		*now = now.Add(SiteAuditEvery)
		if err := s.SaveSiteAudit(sp, "demo", SiteAuditReport{Head: "abc", Reference: "群聊", Pages: page, Regression: &g}); err != nil {
			t.Fatal(err)
		}
		s.db.QueryRow("SELECT COUNT(*) FROM decisions WHERE kind=?", decisionSiteAudit).Scan(&cards)
		s.db.QueryRow("SELECT findings FROM site_audits WHERE project_id='demo'").Scan(&findings)
		return
	}
	a := []RegressionFailure{{File: "a.mjs"}}
	if n, _ := save(SiteAuditRegression{Total: 2, Flaky: []RegressionFailure{{File: "f.mjs"}}}); n != 0 {
		t.Fatalf("a flaky test made a card: %d", n)
	}
	if n, _ := save(SiteAuditRegression{Total: 2, Failed: a}); n != 1 {
		t.Fatalf("cards: %d", n)
	}
	if n, f := save(SiteAuditRegression{Total: 2, NotRun: []string{"a.mjs"}}); n != 2 || !strings.Contains(f, regressionUnfinished) || !strings.Contains(f, "a.mjs") {
		t.Fatalf("unfinished: %d %s", n, f)
	}
	if n, f := save(SiteAuditRegression{Error: "killed"}); n != 3 || !strings.Contains(f, regressionBroken) || !strings.Contains(f, "a.mjs") {
		t.Fatalf("broken: %d %s", n, f)
	}
	if n, _ := save(SiteAuditRegression{Total: 2, Failed: a}); n != 3 {
		t.Fatalf("an old failure was announced again: %d", n)
	}
	if n, f := save(SiteAuditRegression{Total: 2}); n != 3 || strings.Contains(f, "a.mjs") {
		t.Fatalf("fixed: %d %s", n, f)
	}
}

func siteAuditWantsNow(t *testing.T, s *Store, sp string) []SiteAuditWant {
	t.Helper()
	var out []SiteAuditWant
	if err := s.write(nil, func(tx *sql.Tx) error {
		out = siteAuditWants(tx, sp, s.now())
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return out
}

var _ = time.Hour
