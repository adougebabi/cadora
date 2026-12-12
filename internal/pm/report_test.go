package pm_test

import (
	"context"
	"strings"
	"testing"

	"cadora/internal/provider"
	"cadora/internal/store"
)

// A task PM built from the person's message reports back in that chat when it ends, exactly once.
func TestReportBackWhenTaskEnds(t *testing.T) {
	st, a := setup(t, provider.Mock{})
	say(t, st, a, "pm:demo", "设置页的通知开关点了没反应", "")
	tasks, _ := st.Tasks("demo")
	if len(tasks) != 1 {
		t.Fatalf("tasks = %+v", tasks)
	}
	id := tasks[0].ID
	// A task the person made on the board has no origin and is never reported.
	if _, err := st.CreateTask("demo", store.NewTask{Title: "看板上建的", Bot: "demo-dev-1"}); err != nil {
		t.Fatal(err)
	}

	a.ReportPending()
	a.Wait()
	before, _ := st.Messages("pm:demo")

	if _, err := st.TaskAction(id, "cancel"); err != nil {
		t.Fatal(err)
	}
	a.ReportPending()
	a.Wait()
	ms, _ := st.Messages("pm:demo")
	if len(ms) != len(before)+1 {
		t.Fatalf("want one report, got %d new messages", len(ms)-len(before))
	}
	got := ms[len(ms)-1]
	if got.Author != "pm" || !strings.Contains(got.Body["text"].(string), id) || !strings.Contains(got.Body["text"].(string), "取消") {
		t.Fatalf("report = %+v", got)
	}

	a.ReportPending()
	a.Wait()
	if again, _ := st.Messages("pm:demo"); len(again) != len(ms) {
		t.Fatalf("reported twice")
	}
	if other, _ := st.Messages("group:demo"); len(other) > 0 && strings.Contains(other[len(other)-1].Body["text"].(string), "看板上建的」已取消") {
		t.Fatalf("reported a task without origin")
	}
}

// PM may decide there is nothing worth saying.
func TestReportSkip(t *testing.T) {
	st, a := setup(t, skipper{})
	m, _ := st.PostUserMessage("pm:demo", "随便", "")
	task, err := st.CreateTask("demo", store.NewTask{Title: "小事", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	st.SetTaskOrigin("demo", []string{task.ID}, "pm:demo", m.ID)
	st.TaskAction(task.ID, "cancel")
	before, _ := st.Messages("pm:demo")
	a.ReportPending()
	a.Wait()
	if after, _ := st.Messages("pm:demo"); len(after) != len(before) {
		t.Fatalf("SKIP still posted: %+v", after[len(after)-1])
	}
}

type skipper struct{}

func (skipper) Name() string { return "skipper" }
func (skipper) Chat(context.Context, provider.Request) (provider.Response, error) {
	return provider.Response{Message: provider.Message{Role: "assistant", Content: "SKIP"}}, nil
}

func TestRememberThenInContext(t *testing.T) {
	st, a := setup(t, provider.Mock{})
	say(t, st, a, "pm:demo", "记住：线上部署在腾讯云那台，compose 在 /srv/app", "")
	fs, _ := st.Facts("demo", 5)
	if len(fs) != 1 || !strings.Contains(fs[0].Text, "/srv/app") {
		t.Fatalf("facts = %+v", fs)
	}
}

// T-138 C4: a canceled sub-task is summed up to PM on its container, which stays in progress.
func TestReportStuckChildrenOnContainer(t *testing.T) {
	rec := &noteRecorder{}
	st, a := setup(t, rec)
	kids, err := st.CreateTasks("demo", "批次", []store.NewTask{{Title: "子任务一", Bot: "demo-dev-1"}, {Title: "子任务二", Bot: "demo-dev-1"}})
	if err != nil {
		t.Fatal(err)
	}
	parent := kids[0].ParentID
	if _, err := st.TaskAction(kids[0].ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	a.ReportPending()
	a.Wait()
	if !strings.Contains(rec.note, parent) || !strings.Contains(rec.note, kids[0].ID+"「子任务一」已取消") || !strings.Contains(rec.note, "保持进行中") {
		t.Fatalf("note = %s", rec.note)
	}
	if got, _ := st.Task(parent); got.State != "triage" {
		t.Fatalf("container state %s", got.State)
	}
	ms, _ := st.Messages("pm:demo")
	if len(ms) == 0 || ms[len(ms)-1].Body["taskId"] != parent {
		t.Fatalf("PM must tell the person: %+v", ms)
	}
}

type noteRecorder struct{ note string }

func (*noteRecorder) Name() string { return "recorder" }
func (r *noteRecorder) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	r.note = req.Messages[len(req.Messages)-1].Content
	return provider.Response{Message: provider.Message{Role: "assistant", Content: "子任务一被取消了，你看要不要补一个"}}, nil
}
