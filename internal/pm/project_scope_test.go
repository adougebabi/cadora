package pm

import (
	"context"
	"io"
	"log"
	"strings"
	"testing"

	"cadora/internal/provider"
	"cadora/internal/store"
)

// twoProjects puts a second project on demo's space, one task in each, the other project's task running.
func twoProjects(t *testing.T) (st *store.Store, mine, theirs string) {
	t.Helper()
	st, sp := opsSetup(t)
	if _, err := st.SetSlots(sp, 3); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	if err := st.AssignSpace("other", sp); err != nil {
		t.Fatal(err)
	}
	otherBot := ""
	bots, _ := st.Bots("other")
	for _, b := range bots {
		if b.Role == "dev" {
			otherBot = b.ID
		}
	}
	o, err := st.CreateTask("other", store.NewTask{Title: "改造另一个项目的结算页面", Bot: otherBot})
	if err != nil {
		t.Fatal(err)
	}
	if run, err := st.NextRun(sp); err != nil || run == nil || run.TaskID != o.ID {
		t.Fatalf("other run = %+v %v", run, err)
	}
	d, err := st.CreateTask("demo", store.NewTask{Title: "修通知开关的点击无响应", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	return st, d.ID, o.ID
}

// cadora: T-756 C1
// cadora: T-756 C2
// cadora: T-756 C3
// Two projects share a space, one task each, the other project's running: demo PM's context lists only
// demo's task, counts no run as demo's, and names the other project's slot apart.
func TestPMContextOnlyThisProject(t *testing.T) {
	st, mine, theirs := twoProjects(t)
	a := New(st, provider.Mock{})
	if _, err := st.PostUserMessage("pm:demo", "现在进度怎么样", ""); err != nil {
		t.Fatal(err)
	}
	msgs := buildContext(t, a)
	var all strings.Builder
	for _, m := range msgs {
		all.WriteString(m.Content + "\n")
	}
	text := all.String()
	if !strings.Contains(text, mine) || !strings.Contains(text, "修通知开关的点击无响应") {
		t.Fatalf("own task missing from context:\n%s", text)
	}
	if strings.Contains(text, theirs) || strings.Contains(text, "结算页面") || strings.Contains(text, "Other") {
		t.Fatalf("other project leaked into context:\n%s", text)
	}
	if !strings.Contains(text, "本项目运行中 0、排队 1（当前可用 2，槽位共 3）；另有槽位被其他项目占用 1") {
		t.Fatalf("slot line missing:\n%s", text)
	}

	// The status and diagnosis PM reads count the other project's run apart and do not name its task.
	stat := call(t, toolset(st, "demo", ""), "project_status", nil)
	raw := jsonText(stat)
	if strings.Contains(raw, theirs) || strings.Contains(raw, "结算页面") {
		t.Fatalf("project_status names the other project's task: %s", raw)
	}
	if stat["runningRuns"].(float64) != 0 || !strings.Contains(raw, "被其他项目占用 1") {
		t.Fatalf("project_status counts: %s", raw)
	}
	diag := jsonText(call(t, toolset(st, "demo", ""), "diagnose", nil))
	if strings.Contains(diag, theirs) || !strings.Contains(diag, "被其他项目占用 1") {
		t.Fatalf("diagnose: %s", diag)
	}
	// The other project sees its own run as its own.
	if st2, err := st.Status("other"); err != nil || st2.RunningRuns != 1 || len(st2.Spaces[0].Running) != 1 || st2.Spaces[0].Running[0].Task != theirs {
		t.Fatalf("other status = %+v %v", st2, err)
	}
}

// cadora: T-756 C4
// A reply naming the other project's task number or name reaches the chat without them.
func TestPMReplyDropsOtherProjectRefs(t *testing.T) {
	st, mine, theirs := twoProjects(t)
	reply := "现在 " + theirs + "「改造另一个项目的结算页面」在跑，" + mine + " 还在排队。"
	p := &stepModel{next: func(int, provider.Request) provider.Response {
		return provider.Response{Message: provider.Message{Content: reply}}
	}}
	a := New(st, p)
	a.Log = log.New(io.Discard, "", 0)
	m, err := st.PostUserMessage("pm:demo", "现在进度怎么样", "")
	if err != nil {
		t.Fatal(err)
	}
	a.Handle(m)
	a.Wait()
	texts := pmTexts(t, st)
	if len(texts) == 0 {
		t.Fatal("no PM reply")
	}
	got, _ := texts[len(texts)-1].Body["text"].(string)
	if strings.Contains(got, theirs) || strings.Contains(got, "结算页面") {
		t.Fatalf("reply still names the other project's task: %q", got)
	}
	if !strings.Contains(got, mine) || !strings.Contains(got, "其他项目的任务在跑") {
		t.Fatalf("reply = %q", got)
	}

	// A report-back goes through the same filter.
	rep := store.Report{TaskID: mine, ProjectID: "demo", Conversation: "pm:demo", Key: "done"}
	if err := a.reportTurn(context.Background(), "demo", &rep); err != nil {
		t.Fatal(err)
	}
	texts = pmTexts(t, st)
	if got, _ := texts[len(texts)-1].Body["text"].(string); strings.Contains(got, theirs) || strings.Contains(got, "结算页面") {
		t.Fatalf("report still names the other project's task: %q", got)
	}

	// The same reply in the other project keeps its own task and drops demo's.
	refs, err := st.ForeignRefs("other")
	if err != nil {
		t.Fatal(err)
	}
	if out := refs.Scrub(reply); !strings.Contains(out, theirs) || strings.Contains(out, mine) {
		t.Fatalf("other project's scrub = %q", out)
	}
}
