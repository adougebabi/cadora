package store

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

type retroFix struct {
	t   *testing.T
	s   *Store
	now time.Time
	seq int
}

func newRetroFix(t *testing.T) *retroFix {
	s, now, _, _ := patrolSetup(t, true, 0)
	return &retroFix{t: t, s: s, now: *now}
}

func (f *retroFix) exec(q string, args ...any) {
	f.t.Helper()
	if _, err := f.s.db.Exec(q, args...); err != nil {
		f.t.Fatalf("%s: %v", q, err)
	}
}

func (f *retroFix) at(h int) int64 { return f.now.Add(time.Duration(h) * time.Hour).UnixMilli() }

// task creates a task whose work started h hours from now, labelled and with the files it changed.
func (f *retroFix) task(title string, labels, changed []string, h int) string {
	f.t.Helper()
	task, err := f.s.CreateTask("demo", NewTask{Title: title, Bot: "demo-dev-1"})
	if err != nil {
		f.t.Fatal(err)
	}
	l, _ := json.Marshal(labels)
	c, _ := json.Marshal(changed)
	f.exec("UPDATE tasks SET labels=?, changed_files=? WHERE id=?", string(l), string(c), task.ID)
	f.exec("DELETE FROM runs WHERE task_id=?", task.ID)
	f.run(task.ID, h, 1.0)
	return task.ID
}

func (f *retroFix) run(task string, h int, cost float64) string {
	f.seq++
	id := fmt.Sprintf("R-x%d", f.seq)
	f.exec(`INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,ended,cost,created)
		VALUES(?,?,'dev','demo-dev-1','s','claude','succeeded',?,?,?,?)`, id, task, f.at(h), f.at(h)+60000, cost, f.at(h))
	return id
}

func (f *retroFix) back(task, note string, h int) {
	f.seq++
	body, _ := json.Marshal(map[string]any{"taskId": task, "note": note, "rework": true})
	f.exec("INSERT INTO messages(id,conversation_id,author,kind,at,body) VALUES(?,?,?,?,?,?)",
		fmt.Sprintf("M-x%d", f.seq), "group:demo", "pm", "dispatch", f.at(h), string(body))
}

func (f *retroFix) digest() *RetroDigest {
	f.t.Helper()
	d, err := f.s.Retro("demo", f.at(-1), f.at(24*7))
	if err != nil {
		f.t.Fatal(err)
	}
	return d
}

func issuesOf(d *RetroDigest, kind string) []RetroIssue {
	var out []RetroIssue
	for _, i := range d.Issues {
		if i.Kind == kind {
			out = append(out, i)
		}
	}
	return out
}

// The avatar case: five tasks over two days touch avatar.tsx, two of them restore or fix what came before,
// and one was sent back by the person. They come out as one hotspot with the person's words.
func TestRetroHotspotGroupsTasksOnTheSameFile(t *testing.T) {
	f := newRetroFix(t)
	av := "web/src/components/bot/avatar.tsx"
	a := f.task("手机群聊头像改用动态头像", []string{"手机"}, []string{av, "web/src/components/chat/index.tsx"}, 0)
	b := f.task("分层 SVG 头像系统", nil, []string{av, "web/src/index.css"}, 3)
	c := f.task("分层头像补回状态动画", nil, []string{av}, 8)
	d := f.task("手机端群聊图标改成员头像集合", []string{"手机"}, []string{av, "web/src/pages/group.tsx"}, 14)
	f.task("看板卡片标题换行", nil, []string{"web/src/index.css"}, 2)
	f.back(b, "被你打回（第 1 次），请重新检查", 5)
	f.exec(`INSERT INTO prototypes(id,task_id,version,state,feedback,created) VALUES('P-x1',?,1,'rejected','动起来不像 GIF，眨眼太快',?)`, b, f.at(4))

	got := issuesOf(f.digest(), RetroHotspot)
	if len(got) != 1 {
		t.Fatalf("want one hotspot, got %+v", got)
	}
	h := got[0]
	if !slices.Equal(h.Tasks, []string{a, b, c, d}) || !strings.Contains(h.Subject, "avatar.tsx") {
		t.Fatalf("hotspot = %+v", h)
	}
	if h.Reworks != 1 || len(h.Feedback) != 1 || !strings.Contains(h.Feedback[0], "眨眼") {
		t.Fatalf("hotspot must carry the send-back and the person's words: %+v", h)
	}
}

// A shared file many tasks touch without any fix or send-back is not a hotspot.
func TestRetroBusyFileWithoutTroubleIsNoHotspot(t *testing.T) {
	f := newRetroFix(t)
	for i := 0; i < 4; i++ {
		f.task(fmt.Sprintf("新增页面 %d", i), nil, []string{"web/src/mock/data.ts"}, i)
	}
	if got := issuesOf(f.digest(), RetroHotspot); len(got) != 0 {
		t.Fatalf("no hotspot expected: %+v", got)
	}
}

// The T-386 case: a PC-only task changes a shared component, a phone task fixes the same file next day.
func TestRetroCrossPlatformRegression(t *testing.T) {
	f := newRetroFix(t)
	hdr := "web/src/components/task/header.tsx"
	pcTask := f.task("PC 页头统一成项目组样式", []string{"PC"}, []string{hdr, "web/src/pages/pm.tsx"}, 0)
	phone := f.task("手机端 PM 直连与群聊顶栏左侧统一", []string{"手机"}, []string{"web/src/pages/pm.tsx"}, 2)
	f.task("PC 详情页侧栏", []string{"PC"}, []string{"web/src/pages/pm.tsx"}, 3) // same device: not a regression
	late := f.task("手机端页头又被截断", []string{"手机"}, []string{hdr}, 24*4)        // too late to tie to the PC change

	got := issuesOf(f.digest(), RetroCrossPlatform)
	if len(got) != 1 || !slices.Equal(got[0].Tasks, []string{pcTask, phone}) || got[0].Subject != "web/src/pages/pm.tsx" {
		t.Fatalf("cross-platform = %+v (late task %s)", got, late)
	}
}

// One task conflicting again and again is a process problem; two tasks conflicting on the same files
// point at how the work was arranged.
func TestRetroConflictsSplitProcessFromArrangement(t *testing.T) {
	f := newRetroFix(t)
	a := f.task("A", nil, nil, 0)
	b := f.task("B", nil, nil, 1)
	f.exec(`UPDATE tasks SET conflict_count=3, conflict_files='["web/src/pages/space.tsx"]' WHERE id=?`, a)
	f.exec(`UPDATE tasks SET conflict_count=1, conflict_files='["web/src/pages/space.tsx"]' WHERE id=?`, b)

	d := f.digest()
	if p := issuesOf(d, RetroConflictProcess); len(p) != 1 || p[0].Subject != a {
		t.Fatalf("process = %+v", p)
	}
	if p := issuesOf(d, RetroConflictPlan); len(p) != 1 || !slices.Equal(p[0].Tasks, []string{a, b}) {
		t.Fatalf("arrangement = %+v", p)
	}
	if d.Totals.Conflicts != 4 {
		t.Fatalf("conflicts total = %d", d.Totals.Conflicts)
	}
}

// Rework: counts by cause, cost after the first send-back, heavy rework, and "checks passed but the
// person sent it back" only when no check failed.
func TestRetroReworkAndCost(t *testing.T) {
	f := newRetroFix(t)
	heavy := f.task("头像动效", nil, nil, 0)
	f.back(heavy, "验收没通过（第 1 次打回）：动画没循环", 1)
	f.run(heavy, 2, 2.0)
	f.back(heavy, "被你打回（第 2 次），请重新检查", 3)
	f.run(heavy, 4, 2.0)
	f.back(heavy, "被你打回（第 3 次），请重新检查", 5)
	failing := f.task("接口改名", nil, nil, 0)
	r := f.run(failing, 1, 0.5)
	f.exec("INSERT INTO check_results(run_id,check_id,status,summary) VALUES(?,'go-test','fail','TestX failed')", r)
	f.back(failing, "被你打回（第 1 次），请重新检查", 2)
	clean := f.task("改文案", nil, nil, 0)
	f.exec("UPDATE tasks SET state='done' WHERE id=?", clean)

	d := f.digest()
	if d.Totals.Reworks != 4 || d.Totals.ByPerson != 3 {
		t.Fatalf("totals = %+v", d.Totals)
	}
	if d.Totals.Cost != 1+2+2+1+0.5+1 || d.Totals.ReworkCost != 4 {
		t.Fatalf("cost = %v rework = %v", d.Totals.Cost, d.Totals.ReworkCost)
	}
	if h := issuesOf(d, RetroReworkHeavy); len(h) != 1 || h[0].Subject != heavy || h[0].Reworks != 3 {
		t.Fatalf("heavy = %+v", h)
	}
	p := issuesOf(d, RetroPassedRejected)
	if len(p) != 1 || p[0].Subject != heavy {
		t.Fatalf("passed-rejected must skip the task with a failing check: %+v", p)
	}
	if !slices.Equal(d.Clean, []string{clean}) {
		t.Fatalf("clean = %v", d.Clean)
	}
}

// PM said a prototype could pass and the person sent it back; PM recommended one option and the person
// chose another.
func TestRetroPMMisses(t *testing.T) {
	f := newRetroFix(t)
	a := f.task("头像规范 v2.0 原型", nil, nil, 0)
	b := f.task("空间页改版原型", nil, nil, 0)
	f.exec(`INSERT INTO prototypes(id,task_id,version,state,feedback,created) VALUES('P-x1',?,2,'rejected','眼睛位置不对',?)`, a, f.at(1))
	f.exec(`INSERT INTO prototypes(id,task_id,version,state,feedback,created) VALUES('P-x2',?,1,'rejected','颜色太灰',?)`, b, f.at(1))
	say := func(task, text string, h int) {
		f.seq++
		body, _ := json.Marshal(map[string]any{"taskId": task, "text": text})
		f.exec("INSERT INTO messages(id,conversation_id,author,kind,at,body) VALUES(?,?,?,?,?,?)", fmt.Sprintf("M-y%d", f.seq), "pm:demo", "pm", "text", f.at(h), string(body))
	}
	say(a, "建议通过，和效果图基本一致。\n细节……", 2)
	say(b, "建议打回，主色和参考图不一致。", 2)
	f.exec(`INSERT INTO decisions(id,project_id,task_id,question,options,recommendation,choice,state,created,kind)
		VALUES('D-x1','demo',?,'冲突怎么处理','[]','retry','cancel','answered',?, 'pm')`, b, f.at(3))
	f.exec(`INSERT INTO decisions(id,project_id,task_id,question,options,recommendation,choice,state,created,kind)
		VALUES('D-x2','demo',?,'要不要重试','[]','retry','retry','answered',?, 'pm')`, b, f.at(3))

	got := issuesOf(f.digest(), RetroPMMiss)
	if len(got) != 2 || got[0].Subject != a && got[1].Subject != a {
		t.Fatalf("misses = %+v", got)
	}
	for _, m := range got {
		if m.Subject == b {
			t.Fatalf("PM said send it back, which the person agreed with: %+v", m)
		}
	}
}

func TestRetroCheckRepeat(t *testing.T) {
	f := newRetroFix(t)
	for i := 0; i < 2; i++ {
		id := f.task(fmt.Sprintf("T%d", i), nil, nil, i)
		r := f.run(id, i+1, 0.1)
		f.exec("INSERT INTO check_results(run_id,check_id,status,summary) VALUES(?,'web-lint','fail','unused import')", r)
	}
	if got := issuesOf(f.digest(), RetroCheckRepeat); len(got) != 1 || got[0].Subject != "web-lint" || len(got[0].Tasks) != 2 {
		t.Fatalf("check repeat = %+v", got)
	}
}

func TestPMVerdict(t *testing.T) {
	for text, want := range map[string]string{
		"建议通过，和效果图一致。":     "pass",
		"可以通过。顺手发现一处小问题":   "pass",
		"建议打回，眼睛位置不对，通过不了": "back",
		"不建议通过：颜色不对":       "back",
		"我看了一下原型，有几处要说":    "",
	} {
		if got := pmVerdict(text); got != want {
			t.Errorf("pmVerdict(%q) = %q, want %q", text, got, want)
		}
	}
}
