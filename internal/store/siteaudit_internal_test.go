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
