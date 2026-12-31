package store

import (
	"database/sql"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"cadora/internal/model"
	"time"
)

// Daily site audit (docs/cadora-direction.md B4-2): a space opens the project's main pages (recipe audit:)
// on the target branch's preview and reports, per page and width, the DOM check and the computed style of
// the parts to compare across pages. This side finds double scrollbars, horizontal overflows and parts that
// differ from the reference page, and when something is new PM lists it and asks whether to make a task.

const (
	SiteAuditEvery     = 24 * time.Hour // one audit per project per day
	siteAuditRetry     = time.Hour      // a space that was asked and did not answer is asked again after this
	siteAuditSlack     = 2              // px of height difference that still counts as the same
	siteAuditMax       = 20             // findings listed in one notice
	SiteAuditOptCreate = "create"
	SiteAuditOptIgnore = "ignore"
	decisionSiteAudit  = "site_audit"
)

// SiteAuditWant asks a space to run a project's site audit now.
type SiteAuditWant struct {
	ProjectID string `json:"projectId"`
	Repo      string `json:"repo"`
	Target    string `json:"target"`
}

// SiteAuditReport is what the space found. Skipped: the project has no audit configuration.
type SiteAuditReport struct {
	Head      string          `json:"head"`
	Reference string          `json:"reference,omitempty"`
	Pages     []SiteAuditPage `json:"pages"`
	Skipped   string          `json:"skipped,omitempty"`
	Error     string          `json:"error,omitempty"`
	// Regression: the whole regression suite on the target branch (recipe audit.regression); nil when not set.
	Regression *SiteAuditRegression `json:"regression,omitempty"`
}

// SiteAuditRegression is the result of the whole regression suite. Error: it could not run (or reported nothing).
type SiteAuditRegression struct {
	Total  int                 `json:"total"`
	Ms     int64               `json:"ms"`
	Failed []RegressionFailure `json:"failed,omitempty"`
	// Flaky: failed, then passed when run once more on the same build. Kept for the record, no finding.
	Flaky []RegressionFailure `json:"flaky,omitempty"`
	// NotRun: the suite's time ran out before these finished.
	NotRun []string `json:"notRun,omitempty"`
	// Tests: how each test went (pass, fail, timeout, flaky, not_run) and how long it took.
	Tests []RegressionTest `json:"tests,omitempty"`
	Error string           `json:"error,omitempty"`
}

// RegressionTest is one test's result in a run of the whole suite.
type RegressionTest struct {
	File   string `json:"file"`
	Status string `json:"status"`
	Ms     int64  `json:"ms"`
}

// RegressionFailure is one regression test that failed, with the end of its output.
type RegressionFailure struct {
	File     string `json:"file"`
	TimedOut bool   `json:"timedOut,omitempty"`
	Output   string `json:"output,omitempty"`
}

// regressionFinding is how a failed regression test is listed among the findings.
const regressionFinding = "回归测试没过："

// The suite not running, or not to its end, is a finding too: nothing else runs every test, so without
// it a broken page would go unnoticed for as long as the suite does not finish.
const (
	regressionBroken     = "全量回归没有跑成"
	regressionUnfinished = "全量回归没在时限内跑完，有测试没跑到"
)

// SiteAuditPage is one page at one width. Styles: part name → computed style (nil when not found).
type SiteAuditPage struct {
	Name      string                       `json:"name"`
	Width     int                          `json:"width"`
	Checked   bool                         `json:"checked"`
	Nested    []string                     `json:"nested,omitempty"`
	OverflowX int                          `json:"overflowX,omitempty"`
	Styles    map[string]map[string]string `json:"styles,omitempty"`
}

// siteAuditWants lists the projects this space should audit now and notes that it was asked.
func siteAuditWants(tx *sql.Tx, spaceID string, now int64) []SiteAuditWant {
	rows, err := tx.Query("SELECT id, repo, target_branch, settings FROM projects WHERE repo<>''")
	if err != nil {
		return nil
	}
	type proj struct {
		w  SiteAuditWant
		st model.ProjectSettings
	}
	var all []proj
	for rows.Next() {
		var p proj
		var settings string
		rows.Scan(&p.w.ProjectID, &p.w.Repo, &p.w.Target, &settings)
		decodeJSON(settings, &p.st)
		all = append(all, p)
	}
	rows.Close()
	var out []SiteAuditWant
	for _, p := range all {
		if !contains(projectSpaces(tx, p.w.ProjectID, p.st), spaceID) {
			continue
		}
		var at, asked int64
		tx.QueryRow("SELECT at, asked FROM site_audits WHERE project_id=?", p.w.ProjectID).Scan(&at, &asked)
		if now-at < SiteAuditEvery.Milliseconds() || now-asked < siteAuditRetry.Milliseconds() {
			continue
		}
		tx.Exec(`INSERT INTO site_audits(project_id, space_id, asked) VALUES(?,?,?)
			ON CONFLICT(project_id) DO UPDATE SET space_id=excluded.space_id, asked=excluded.asked`, p.w.ProjectID, spaceID, now)
		out = append(out, p.w)
	}
	return out
}

// siteAuditFindings turns a report into findings, one line each, in a stable order.
func siteAuditFindings(r SiteAuditReport) []string {
	var out []string
	ref := map[int]map[string]map[string]string{}
	for _, p := range r.Pages {
		if p.Name == r.Reference && p.Styles != nil {
			ref[p.Width] = p.Styles
		}
	}
	for _, p := range r.Pages {
		if !p.Checked {
			continue
		}
		where := fmt.Sprintf("%s %dpx", p.Name, p.Width)
		if len(p.Nested) > 0 {
			out = append(out, where+" 双滚动条（"+strings.Join(p.Nested, "；")+"）")
		}
		if p.OverflowX > 4 {
			out = append(out, fmt.Sprintf("%s 页面横向溢出 %dpx", where, p.OverflowX))
		}
		base := ref[p.Width]
		if p.Name == r.Reference || base == nil {
			continue
		}
		parts := make([]string, 0, len(base))
		for part := range base {
			parts = append(parts, part)
		}
		sort.Strings(parts)
		for _, part := range parts {
			want := base[part]
			if want == nil {
				continue
			}
			got := p.Styles[part]
			if got == nil {
				out = append(out, fmt.Sprintf("%s 没有找到「%s」（%s页有）", where, part, r.Reference))
				continue
			}
			var diffs []string
			props := make([]string, 0, len(want))
			for k := range want {
				props = append(props, k)
			}
			sort.Strings(props)
			for _, k := range props {
				if sameStyle(k, got[k], want[k]) {
					continue
				}
				// A border's colour only matters when both sides draw the same border.
				if k == "borderBottomColor" && (got["borderBottomWidth"] != want["borderBottomWidth"] || got["borderBottomWidth"] == "0px") {
					continue
				}
				diffs = append(diffs, fmt.Sprintf("%s %s（%s页 %s）", k, got[k], r.Reference, want[k]))
			}
			if len(diffs) > 0 {
				out = append(out, fmt.Sprintf("%s 的「%s」和%s页不一样：%s", where, part, r.Reference, strings.Join(diffs, "、")))
			}
		}
	}
	if r.Regression != nil {
		for _, f := range r.Regression.Failed {
			out = append(out, regressionFinding+f.File)
		}
		switch {
		case r.Regression.Error != "":
			out = append(out, regressionBroken)
		case len(r.Regression.NotRun) > 0:
			out = append(out, regressionUnfinished)
		}
	}
	return out
}

// stillFailing are last time's failed tests this run says nothing about, because they did not run: they
// stay findings, so that they are not announced as new once they run again.
func stillFailing(prev []string, r *SiteAuditRegression) []string {
	if r == nil {
		return nil
	}
	var out []string
	for _, f := range prev {
		if file, ok := strings.CutPrefix(f, regressionFinding); ok && (r.Error != "" || contains(r.NotRun, file)) {
			out = append(out, f)
		}
	}
	return out
}

func sameStyle(prop, a, b string) bool {
	if a == b {
		return true
	}
	if prop == "height" {
		x, errx := strconv.Atoi(strings.TrimSuffix(a, "px"))
		y, erry := strconv.Atoi(strings.TrimSuffix(b, "px"))
		return errx == nil && erry == nil && x-y <= siteAuditSlack && y-x <= siteAuditSlack
	}
	return false
}

// SaveSiteAudit records a space's site audit. Findings that were not there last time are new: PM lists
// them in PM chat and asks whether to make a task to fix them.
func (s *Store) SaveSiteAudit(spaceID, projectID string, r SiteAuditReport) error {
	if len(r.Pages) > 200 {
		return fail(400, "INVALID", "too many pages")
	}
	return s.write([]string{TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		var prevRaw string
		tx.QueryRow("SELECT findings FROM site_audits WHERE project_id=?", projectID).Scan(&prevRaw)
		var prev []string
		decodeJSON(prevRaw, &prev)
		findings := prev
		var fresh []string
		if r.Error == "" && r.Skipped == "" {
			findings = append(siteAuditFindings(r), stillFailing(prev, r.Regression)...)
			for _, f := range findings {
				if !contains(prev, f) {
					fresh = append(fresh, f)
				}
			}
		}
		if _, err := tx.Exec(`INSERT INTO site_audits(project_id, space_id, at, head, result, findings, fresh) VALUES(?,?,?,?,?,?,?)
			ON CONFLICT(project_id) DO UPDATE SET space_id=excluded.space_id, at=excluded.at, head=excluded.head, result=excluded.result,
			findings=excluded.findings,
			fresh=CASE WHEN excluded.fresh='[]' THEN site_audits.fresh ELSE excluded.fresh END`, projectID, spaceID, now, r.Head, encodeJSON(r), encodeJSON(orEmpty(findings)), encodeJSON(orEmpty(fresh))); err != nil {
			return err
		}
		if len(fresh) == 0 {
			return nil
		}
		pages := map[string]bool{}
		var scroll, overflow, style, regress, unfinished int
		for _, p := range r.Pages {
			pages[p.Name] = true
		}
		for _, f := range fresh {
			switch {
			case strings.HasPrefix(f, regressionFinding):
				regress++
			case f == regressionBroken || f == regressionUnfinished:
				unfinished++
			case strings.Contains(f, "双滚动条"):
				scroll++
			case strings.Contains(f, "横向溢出"):
				overflow++
			default:
				style++
			}
		}
		var kinds []string
		for _, k := range []struct {
			n    int
			name string
		}{{regress, "回归测试没过"}, {unfinished, "全量回归没跑完"}, {scroll, "双滚动条"}, {overflow, "横向溢出"}, {style, "页面之间样式不一致"}} {
			if k.n > 0 {
				kinds = append(kinds, fmt.Sprintf("%s %d 处", k.name, k.n))
			}
		}
		listed := fresh
		if len(listed) > siteAuditMax {
			listed = append(append([]string{}, listed[:siteAuditMax]...), fmt.Sprintf("……还有 %d 处", len(fresh)-siteAuditMax))
		}
		what := fmt.Sprintf("%d 个页面", len(pages))
		if r.Regression != nil && r.Regression.Error == "" && len(r.Regression.NotRun) == 0 {
			what += fmt.Sprintf("，跑了全部 %d 个回归测试", r.Regression.Total)
		}
		if err := mirrorPM(tx, now, projectID, chatLine{
			Text:   fmt.Sprintf("今天巡检了 %s，新发现 %s。", what, strings.Join(kinds, "、")),
			Detail: strings.Join(listed, "\n"),
		}); err != nil {
			return err
		}
		d := &model.Decision{ProjectID: projectID, Kind: decisionSiteAudit, CreatedAt: now, Recommendation: SiteAuditOptCreate,
			Question: fmt.Sprintf("巡检新发现 %d 处问题（%s），要建一个任务修吗？", len(fresh), strings.Join(kinds, "、")),
			Options: []model.Option{
				{ID: SiteAuditOptCreate, Label: "建任务修", Detail: "我把这些问题写成一个任务派下去", Recommended: true},
				{ID: SiteAuditOptIgnore, Label: "先不管", Detail: "这批问题下次巡检不再提"},
			}}
		return insertDecision(tx, d, fmt.Sprintf("site-audit:%s:%d", projectID, now))
	})
}

// applySiteAudit makes the task the person asked for from the audit's new findings.
func (s *Store) applySiteAudit(d model.Decision) error {
	if d.Choice != SiteAuditOptCreate {
		return nil
	}
	var raw, result string
	s.db.QueryRow("SELECT fresh, result FROM site_audits WHERE project_id=?", d.ProjectID).Scan(&raw, &result)
	var fresh []string
	decodeJSON(raw, &fresh)
	var report SiteAuditReport
	decodeJSON(result, &report)
	if len(fresh) == 0 {
		return nil
	}
	var bot string
	s.db.QueryRow("SELECT id FROM bots WHERE project_id=? AND role='dev' AND enabled=1 AND deleted=0 ORDER BY position, id LIMIT 1", d.ProjectID).Scan(&bot)
	if bot == "" {
		return nil
	}
	var ui, regress []string
	unfinished := false
	for _, f := range fresh {
		if file, ok := strings.CutPrefix(f, regressionFinding); ok {
			regress = append(regress, file)
		} else if f == regressionBroken || f == regressionUnfinished {
			unfinished = true
		} else {
			ui = append(ui, f)
		}
	}
	brief := "每日巡检在目标分支上发现了下面这些问题，逐条修掉：\n\n- " + strings.Join(fresh, "\n- ")
	var criteria []model.Criterion
	if len(ui) > 0 {
		brief += "\n\n界面问题的要求：页面的纵向滚动交给布局最外层的滚动容器，区块不要各自 overflow-y-auto；内容不能比屏幕宽；和参考页不一样的部分改成和参考页一致（写的是实际生效的样式值）。改完在 375、768、1280 三个宽度下对比截图。"
		criteria = append(criteria, model.Criterion{Text: "当在 375、768、1280 宽度打开巡检列出的页面时，应不再出现列出的双滚动条、横向溢出和与参考页不一致的样式"})
	}
	if len(regress) > 0 {
		brief += regressionBrief(fresh, report.Regression)
		criteria = append(criteria, model.Criterion{Text: "当在 mock 预览上运行 " + strings.Join(regress, "、") + " 时，应全部通过"})
	}
	if unfinished && report.Regression != nil {
		if e := report.Regression.Error; e != "" {
			brief += "\n\n全量回归没有跑成：\n```\n" + truncate(e, 1500) + "\n```"
		} else {
			brief += fmt.Sprintf("\n\n全量回归跑了 %d 分钟还没跑完，%d 个测试没跑到：%s。先看哪些测试慢、为什么慢，不要只加时限。",
				minutes(report.Regression.Ms), len(report.Regression.NotRun), strings.Join(report.Regression.NotRun, "、"))
		}
		criteria = append(criteria, model.Criterion{Text: "当按验收配方 audit.regression 的命令运行全量回归时，应在时限内跑完全部测试并写出结果"})
	}
	title := "修复巡检发现的界面问题"
	if len(ui) == 0 {
		title = "修复每日全量回归没过的测试"
	}
	_, err := s.CreateTask(d.ProjectID, NewTask{Title: title, Brief: brief, Bot: bot, Pool: true, By: "pm", Criteria: criteria})
	return err
}

// minutes is milliseconds as whole minutes.
func minutes(ms int64) int64 { return ms / 60000 }

// regressionBrief is the part of the fix task about the regression tests the daily audit found failing on the
// target branch: which, with the end of their output, and how to decide between the code and the test.
func regressionBrief(fresh []string, r *SiteAuditRegression) string {
	if r == nil {
		return ""
	}
	var b strings.Builder
	for _, f := range r.Failed {
		if !contains(fresh, regressionFinding+f.File) {
			continue
		}
		if b.Len() == 0 {
			b.WriteString("\n\n回归测试（全量，在目标分支上）没过的：先判断是代码改坏了还是测试已经过时。代码坏了就修代码；测试过时就按现在的设计更新这个测试（这个任务允许改它们），在说明里写清楚理由。\n")
		}
		fmt.Fprintf(&b, "\n### %s\n", f.File)
		if f.TimedOut {
			b.WriteString("超时\n")
		}
		if out := strings.TrimSpace(f.Output); out != "" {
			b.WriteString("```\n" + truncate(out, 1500) + "\n```\n")
		}
	}
	return b.String()
}
