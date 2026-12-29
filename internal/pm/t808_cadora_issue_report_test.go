package pm

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"cadora/internal/cadoraissue"
	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

const t808LookTools = "view_prototype、view_images、get_task、task_runs、project_status、list_tasks、recall、diagnose、engine_quota、task_log"
const t808TriageTools = t808LookTools + "、update_task_criteria、task_action、reassign_task、start_investigation、create_tasks"

// t808Setup is a project on repo with a space that takes investigations, and an issue service whose GitHub
// counts the issues created.
func t808Setup(t *testing.T, repo string) (*store.Store, string, *cadoraissue.Service, *atomic.Int32) {
	t.Helper()
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	st.DataDir = t.TempDir()
	st.PMTriagesStops = true
	if _, err := st.CreateProject("demo", "Demo", repo, "main"); err != nil {
		t.Fatal(err)
	}
	code, _ := st.CreateInvite()
	sp, _, err := st.JoinSpace(code, "box", 1, nil, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}, Features: []string{store.FeatureInvestigate}})
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", sp)
	if err := st.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "token"}); err != nil {
		t.Fatal(err)
	}
	var made atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method != "POST" {
			w.Write([]byte(`[]`))
			return
		}
		n := made.Add(1)
		w.WriteHeader(201)
		fmt.Fprintf(w, `{"number":%d,"html_url":"https://github.com/adougebabi/cadora/issues/%d","state":"open"}`, n, n)
	}))
	t.Cleanup(srv.Close)
	svc := &cadoraissue.Service{Store: st, BaseURL: srv.URL, Auth: &cadoraissue.Auth{Store: st}, Review: func(context.Context, string, string, string) ([]cadoraissue.Finding, error) { return nil, nil }}
	return st, sp, svc, &made
}

// t808Agent calls one tool per model step, then answers reply; note is the notice PM got and outs what the
// tools returned.
type t808Agent struct {
	*Agent
	note string
	outs []map[string]any
}

type t808Call struct {
	name string
	args map[string]any
}

func t808PM(t *testing.T, st *store.Store, svc *cadoraissue.Service, reply string, calls ...t808Call) *t808Agent {
	t.Helper()
	out := &t808Agent{}
	p := &triageModel{call: func(n int, req provider.Request) provider.Response {
		last := req.Messages[len(req.Messages)-1]
		if n == 1 {
			out.note = last.Content
		} else {
			var v map[string]any
			if err := json.Unmarshal([]byte(last.Content), &v); err != nil {
				t.Errorf("tool result %q: %v", last.Content, err)
			}
			out.outs = append(out.outs, v)
		}
		if n > len(calls) {
			return provider.Response{Message: provider.Message{Content: reply}}
		}
		raw, _ := json.Marshal(calls[n-1].args)
		return provider.Response{Message: provider.Message{ToolCalls: []provider.ToolCall{{ID: fmt.Sprint("c", n), Type: "function",
			Function: provider.FunctionCall{Name: calls[n-1].name, Arguments: string(raw)}}}}}
	}}
	out.Agent = New(st, p)
	out.Log = log.New(io.Discard, "", 0)
	out.Issues = svc
	return out
}

func t808Issue(title, symptom string) t808Call {
	return t808Call{"report_cadora_issue", map[string]any{"kind": "bug", "area": "任务与派工", "title": title, "scene": "一个网页项目",
		"symptom": symptom, "impact": "工作停滞", "steps": "提交任务后等待", "expected": "自动开始"}}
}

// t808Investigate runs an investigation that blames cadora; it returns the task and the brief the bot got.
func t808Investigate(t *testing.T, st *store.Store, sp string) (*model.Task, string) {
	t.Helper()
	task, err := st.StartInvestigation("demo", store.NewInvestigation{Question: "为什么一直没有动静"})
	if err != nil {
		t.Fatal(err)
	}
	run, err := st.NextRun(sp)
	if err != nil || run == nil || run.Kind != "investigate" {
		t.Fatalf("run = %+v %v", run, err)
	}
	if err := st.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Summary: "ok", Investigation: &model.Investigation{
		Conclusion: "派工在引擎恢复后没有重新排队。", Reproduction: "引擎限额恢复后任务仍不开始", EvidenceLevel: "machine",
		CadoraIssue: &model.InvestigationCadoraIssue{Kind: "bug", Reason: "恢复后平台没有再派工"}}}); err != nil {
		t.Fatal(err)
	}
	return task, run.Brief
}

// t808Triage fails a task's verification twice, so it waits for PM's triage; t808Stall fails its runs until
// the patrol finds it.
func t808Triage(t *testing.T, st *store.Store, sp string) *store.Report {
	t.Helper()
	if _, err := st.CreateTask("demo", store.NewTask{Title: "按钮", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开设置页时，应有保存按钮"}}}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		dev, _ := st.NextRun(sp)
		if dev == nil || dev.Kind != "dev" {
			t.Fatalf("dev = %+v", dev)
		}
		st.FinishRun(sp, dev.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, HeadSHA: "abc1234"})
		ver, _ := st.NextRun(sp)
		if ver == nil || ver.Kind != "verify" {
			t.Fatalf("verify = %+v", ver)
		}
		st.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{{ID: "ai-C1", Status: "fail", Summary: "找不到保存按钮", Criteria: []string{"C1"}, AI: true}}})
	}
	return t808Report(t, st, "triage:")
}

func t808Report(t *testing.T, st *store.Store, prefix string) *store.Report {
	t.Helper()
	reps, err := st.PendingReports()
	if err != nil {
		t.Fatal(err)
	}
	for i := range reps {
		if strings.HasPrefix(reps[i].Key, prefix) {
			return &reps[i]
		}
	}
	t.Fatalf("no %s report: %+v", prefix, reps)
	return nil
}

// t808Stall is the patrol's notice about a task (its key carries the finding; see store/stall_test.go).
func t808Stall(t *testing.T, st *store.Store) *store.Report {
	t.Helper()
	task, err := st.CreateTask("demo", store.NewTask{Title: "导出", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当点导出时，应下载 CSV"}}})
	if err != nil {
		t.Fatal(err)
	}
	return &store.Report{TaskID: task.ID, ProjectID: "demo", Conversation: "pm:demo", Key: "stall:fails:1:4:3"}
}

func t808Issues(t *testing.T, st *store.Store) []model.CadoraIssue {
	t.Helper()
	xs, err := st.ListCadoraIssues("demo")
	if err != nil {
		t.Fatal(err)
	}
	return xs
}

// C1: an investigation that blames cadora reaches PM once, with what it needs to file the defect.
func TestInvestigationLeadsToCadoraIssue(t *testing.T) {
	st, sp, svc, made := t808Setup(t, "acme/repo")
	task, brief := t808Investigate(t, st, sp)
	for _, want := range []string{`"cadora_issue": {"kind"`, "不要把改 cadora 的建议写进 proposals"} {
		if !strings.Contains(brief, want) {
			t.Fatalf("brief misses %q:\n%s", want, brief)
		}
	}
	report := t808Issue("引擎恢复后任务没有继续", "恢复后任务仍不开始")
	report.args["task_id"] = task.ID
	a := t808PM(t, st, svc, "已经给 cadora 提了一条派工的缺陷。", report)
	a.ReportPending()
	a.Wait()
	for _, want := range []string{"派工在引擎恢复后没有重新排队。", "引擎限额恢复后任务仍不开始", "恢复后平台没有再派工", "只回复 SKIP",
		"（可用的工具：" + t808LookTools + "、report_cadora_issue、list_cadora_issues。）"} {
		if !strings.Contains(a.note, want) {
			t.Errorf("note misses %q:\n%s", want, a.note)
		}
	}
	if len(a.outs) != 1 || a.outs[0]["result"] != "created" {
		t.Fatalf("tool results = %+v", a.outs)
	}
	xs := t808Issues(t, st)
	if len(xs) != 1 || made.Load() != 1 || xs[0].State != "submitted" || xs[0].Source != "investigation" || xs[0].TaskID != task.ID || !strings.HasPrefix(xs[0].Title, "[缺陷]") {
		t.Fatalf("issues = %+v", xs)
	}
	if got, _ := st.Task(task.ID); len(got.Flags) != 0 || got.State != "done" {
		t.Fatalf("after the turn: %s %v", got.State, got.Flags)
	}
	if reps, _ := st.PendingReports(); len(reps) != 0 {
		t.Fatalf("told again: %+v", reps)
	}
}

// PM may find it is not cadora's fault: nothing is filed, nothing is said, and the notice is over.
func TestCadoraIssueNoticeSkipped(t *testing.T) {
	st, sp, svc, made := t808Setup(t, "acme/repo")
	task, _ := t808Investigate(t, st, sp)
	before, _ := st.Messages("pm:demo")
	rep := t808Report(t, st, "cadora_issue:")
	if !isPrototypeReport(rep) {
		t.Fatal("the notice must have a turn of its own")
	}
	if err := t808PM(t, st, svc, "SKIP").reportTurn(context.Background(), "demo", rep); err != nil {
		t.Fatal(err)
	}
	after, _ := st.Messages("pm:demo")
	if got, _ := st.Task(task.ID); len(got.Flags) != 0 || made.Load() != 0 || len(after) != len(before) {
		t.Fatalf("flags %v, issues %d, messages %d -> %d", got.Flags, made.Load(), len(before), len(after))
	}
}

// C3: a triage or stall turn can file an issue and still handle the task as before.
func TestTriageAndStallCanReportCadoraIssue(t *testing.T) {
	for _, kind := range []string{"triage", "stall"} {
		t.Run(kind, func(t *testing.T) {
			st, sp, svc, _ := t808Setup(t, "acme/repo")
			var rep *store.Report
			if kind == "triage" {
				rep = t808Triage(t, st, sp)
			} else {
				rep = t808Stall(t, st)
			}
			task, _ := st.Task(rep.TaskID)
			steps, err := New(st, nil).reportNote(rep)
			if err != nil {
				t.Fatal(err)
			}
			handle := t808Call{"task_action", map[string]any{"id": task.ID, "action": "back_to_dev", "note": "保存按钮放在表单底部"}}
			if kind == "stall" {
				handle = t808Call{"create_tasks", map[string]any{"tasks": []map[string]any{{"title": "补导出数据", "brief": "补上空数据的场景", "criteria": []string{"当没有数据时，应提示为空"}}}}}
			}
			a := t808PM(t, st, svc, "SKIP", t808Issue("验收环境没有恢复", "环境没有恢复"), handle)
			if err := a.reportTurn(context.Background(), "demo", rep); err != nil {
				t.Fatal(err)
			}
			want := steps + "\n\n（可用的工具：" + t808TriageTools + "、report_cadora_issue、list_cadora_issues。）\n\n" +
				"确认是 cadora 自身的问题时，另外用 report_cadora_issue 提一条；这个任务怎么处理仍按上面的步骤"
			if a.note != want {
				t.Errorf("note = %q\nwant   %q", a.note, want)
			}
			if len(a.outs) != 2 || a.outs[0]["result"] != "created" || a.outs[1]["error"] != nil {
				t.Fatalf("tool results = %+v", a.outs)
			}
			if xs := t808Issues(t, st); len(xs) != 1 || xs[0].Source != kind {
				t.Fatalf("issues = %+v", xs)
			}
			if kind == "triage" {
				if got, _ := st.Task(task.ID); got.State == "parked" || st.InTriage(task.ID) {
					t.Fatalf("not handled: %s", got.State)
				}
			} else if tasks, _ := st.Tasks("demo"); len(tasks) != 2 {
				t.Fatalf("not handled: %d tasks", len(tasks))
			}
		})
	}
}

// C4: a turn started by a system notice makes one new issue; linking and retrying still work, and the next
// turn may file again.
func TestSystemTurnCreatesOneCadoraIssue(t *testing.T) {
	st, sp, svc, made := t808Setup(t, "acme/repo")
	rep := t808Triage(t, st, sp)
	first, other := t808Issue("引擎恢复后任务没有继续", "恢复后任务仍不开始"), t808Issue("界面看不到排队原因", "列表没有说明")
	a := t808PM(t, st, svc, "SKIP", first, other, first)
	if err := a.reportTurn(context.Background(), "demo", rep); err != nil {
		t.Fatal(err)
	}
	if len(a.outs) != 3 || a.outs[0]["result"] != "created" || a.outs[1]["result"] != "rejected" || a.outs[2]["result"] != "linked" {
		t.Fatalf("tool results = %+v", a.outs)
	}
	if why, _ := a.outs[1]["error"].(string); !strings.Contains(why, "最多新建 1 条") {
		t.Fatalf("reason = %q", why)
	}
	if xs := t808Issues(t, st); len(xs) != 1 || made.Load() != 1 {
		t.Fatalf("issues = %+v, created %d", xs, made.Load())
	}

	// Without a GitHub connection the new one is only saved: it counts too, and can be retried in the same turn.
	if err := st.DisconnectCadoraIssueAuth(); err != nil {
		t.Fatal(err)
	}
	tl := toolset(st, "demo", "", svc)
	tl.issueSource = "stall"
	saved := t807Call(t, tl, other.name, other.args)
	if saved["result"] != "manual" {
		t.Fatalf("disconnected: %+v", saved)
	}
	if err := st.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "token"}); err != nil {
		t.Fatal(err)
	}
	third := t808Issue("原型页面打不开", "预览一直空白")
	if got := t807Call(t, tl, third.name, third.args); got["result"] != "rejected" {
		t.Fatalf("second new one: %+v", got)
	}
	id := saved["issue"].(map[string]any)["id"]
	if got := t807Call(t, tl, "report_cadora_issue", map[string]any{"retry_id": id}); got["result"] != "created" {
		t.Fatalf("retry: %+v", got)
	}
	// A chat has no limit.
	chat := toolset(st, "demo", "", svc)
	for _, c := range []t808Call{third, t808Issue("额度提示不清楚", "没有说明何时恢复")} {
		if got := t807Call(t, chat, c.name, c.args); got["result"] != "created" {
			t.Fatalf("chat: %+v", got)
		}
	}
}

// With no model to review it the issue is only saved; the limit and the similar check hold there too.
func TestSystemTurnLimitWithoutReview(t *testing.T) {
	st, _, svc, _ := t808Setup(t, "acme/repo")
	svc.Review = nil
	tl := toolset(st, "demo", "", svc)
	tl.issueSource = "triage"
	for i, c := range []struct {
		call t808Call
		want string
	}{
		{t808Issue("引擎恢复后任务没有继续", "恢复后任务仍不开始"), "failed"},
		{t808Issue("引擎恢复后任务没有继续跑", "恢复后不动"), "similar"},
		{t808Issue("界面看不到排队原因", "列表没有说明"), "rejected"},
	} {
		if got := t807Call(t, tl, c.call.name, c.call.args); got["result"] != c.want {
			t.Fatalf("%d: %+v", i, got)
		}
	}
	if xs := t808Issues(t, st); len(xs) != 1 {
		t.Fatalf("issues = %+v", xs)
	}
}

// C5 (guard): cadora's own project keeps the investigation brief and the triage and stall notices as they
// were, and gets no notice of a cadora issue.
func TestCadoraProjectNotesUnchanged(t *testing.T) {
	for _, repo := range []string{"adougebabi/cadora", "https://github.com/adougebabi/cadora.git"} {
		st, sp, svc, _ := t808Setup(t, repo)
		reports := []*store.Report{t808Triage(t, st, sp), t808Stall(t, st)}
		for _, rep := range reports {
			steps, err := New(st, nil).reportNote(rep)
			if err != nil {
				t.Fatal(err)
			}
			a := t808PM(t, st, svc, "SKIP", t808Issue("引擎恢复后任务没有继续", "恢复后任务仍不开始"))
			if err := a.reportTurn(context.Background(), "demo", rep); err != nil {
				t.Fatal(err)
			}
			if want := steps + "\n\n（可用的工具：" + t808TriageTools + "。）"; a.note != want || strings.Contains(steps, "cadora_issue") {
				t.Errorf("%s note = %q\nwant %q", rep.Key, a.note, want)
			}
			if len(a.outs) != 1 || a.outs[0]["error"] != "这一轮只能用这些工具："+t808TriageTools {
				t.Errorf("%s tool results = %+v", rep.Key, a.outs)
			}
		}
	}

	st, sp, _, _ := t808Setup(t, "git@github.com:adougebabi/cadora.git")
	task, brief := t808Investigate(t, st, sp)
	if strings.Contains(brief, "cadora_issue") || !strings.HasSuffix(brief, "proposals 只写有证据支撑的改动；confidence=high 的会直接建成任务，拿不准的写 low，会先问他。没有就给空数组。\n") {
		t.Errorf("brief = %s", brief)
	}
	reps, err := st.PendingReports()
	if err != nil || slices.ContainsFunc(reps, func(r store.Report) bool { return r.TaskID == task.ID }) {
		t.Errorf("reports = %+v %v", reps, err)
	}
}
