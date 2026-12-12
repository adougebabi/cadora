package store_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

type clock struct{ t time.Time }

func (c *clock) now() time.Time      { return c.t }
func (c *clock) add(d time.Duration) { c.t = c.t.Add(d) }

// spaceSetup: a fresh store with one project (repo URL is not used here), one space that can run the
// script and claude engines, and the space assigned to the project.
func spaceSetup(t *testing.T) (*store.Store, *clock, string, string) {
	t.Helper()
	s := open(t)
	c := &clock{t: time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)}
	s.Now = c.now
	s.DataDir = t.TempDir()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	id, token, err := s.JoinSpace(code, "My VPS", 1, []string{"linux"}, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	if id != "my-vps" || !strings.HasPrefix(token, "spc_") {
		t.Fatalf("join: %s %s", id, token)
	}
	if _, _, err := s.JoinSpace(code, "again", 1, nil, store.Detected{}); err == nil {
		t.Fatal("an invite works once")
	}
	if got, err := s.SpaceByToken(token); err != nil || got != id {
		t.Fatalf("token auth: %v %s", err, got)
	}
	return s, c, id, token
}

func TestRunNeedsAssignmentAndSlot(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	task, err := s.CreateTask("demo", store.NewTask{Title: "Fix the header", Brief: "echo hi", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	if task.State != "ready" || task.Branch != "cadora/"+task.ID {
		t.Fatalf("task = %+v", task)
	}
	if spec, _ := s.NextRun(sp); spec != nil {
		t.Fatal("a space not assigned to the project must not get its work")
	}
	s.AssignSpace("demo", sp)
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil {
		t.Fatalf("next: %v %v", err, spec)
	}
	if spec.Repo.Branch != task.Branch || spec.Engine.Key != "claude" || !strings.Contains(spec.Brief, "Fix the header") {
		t.Fatalf("spec = %+v", spec)
	}
	s.CreateTask("demo", store.NewTask{Title: "Second", Brief: "", Bot: "demo-dev-1"})
	if more, _ := s.NextRun(sp); more != nil {
		t.Fatal("one slot: the second run must wait")
	}
	got, _ := s.Task(task.ID)
	if got.State != "developing" {
		t.Fatalf("task state = %s", got.State)
	}
}

func TestRunEventsResultAndCancel(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Fix", Brief: "", Bot: "demo-dev-1"})
	spec, _ := s.NextRun(sp)
	cancel, err := s.RunEvents(sp, spec.RunID, []store.RunEvent{{Kind: "activity", Text: "改 app.tsx"}, {Kind: "log", Text: "line 1"}, {Kind: "log", Text: "line 2"}})
	if err != nil || cancel {
		t.Fatalf("events: %v %v", err, cancel)
	}
	if b, _ := s.Bot("demo-dev-1"); b.Activity != "改 app.tsx" || b.Status != "working" {
		t.Fatalf("bot = %+v", b)
	}
	if lines, _ := s.RunLog(spec.RunID, 10); len(lines) != 2 || lines[1] != "line 2" {
		t.Fatalf("log = %v", lines)
	}
	if _, err := s.RunEvents("other-space", spec.RunID, nil); err == nil {
		t.Fatal("another space cannot report on this run")
	}
	if err := s.FinishRun(sp, spec.RunID, store.RunResult{Outcome: "succeeded", Summary: "改了头部", Commits: 1, FilesChanged: 2, HeadSHA: "abcdef123456"}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.State != "verifying" {
		t.Fatalf("after success: %s", got.State)
	}
	msgs, _ := s.Messages("group:demo")
	last := msgs[len(msgs)-2]
	if last.Kind != "result" || last.Body["headline"] != "已提交 2 个文件" {
		t.Fatalf("result card = %+v", last)
	}
	// The dev bot hands the task to the verify bot itself, with an @.
	if h := msgs[len(msgs)-1]; h.Author != "bot:demo-dev-1" || !strings.Contains(fmt.Sprint(h.Body["mentions"]), "demo-verify-1") {
		t.Fatalf("handoff to verify = %+v", h)
	}

	s.CreateTask("demo", store.NewTask{Title: "Another", Brief: "", Bot: "demo-dev-1"})
	spec2, _ := s.NextRun(sp)
	if err := s.CancelRun(spec2.RunID); err != nil {
		t.Fatal(err)
	}
	if cancel, _ := s.RunEvents(sp, spec2.RunID, nil); !cancel {
		t.Fatal("space must be told to cancel")
	}
	if err := s.FinishRun(sp, spec2.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(spec2.TaskID); got.State != "parked" {
		t.Fatalf("canceled run advanced task to %s", got.State)
	}
	if _, err := s.TaskAction(spec2.TaskID, "retry"); err != nil {
		t.Fatal(err)
	}
	if next, err := s.NextRun(sp); err != nil || next == nil || next.TaskID != spec2.TaskID || next.RunID == spec2.RunID {
		t.Fatalf("retry must get a fresh run: %+v %v", next, err)
	}
}

func TestQuotaSuspendsAndResumes(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Fix", Brief: "", Bot: "demo-dev-1"})
	spec, _ := s.NextRun(sp)
	reset := c.t.Add(2 * time.Hour).UnixMilli()
	if err := s.FinishRun(sp, spec.RunID, store.RunResult{Outcome: "quota", Summary: "usage limit", ResetAt: reset}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(task.ID)
	if got.State != "parked" || !strings.Contains(got.ParkedReason, "自动续跑") {
		t.Fatalf("after quota: %+v", got)
	}
	items, _ := s.Inbox()
	found := false
	for _, it := range items {
		found = found || it.Kind == "quota"
	}
	if !found {
		t.Fatal("quota item missing from inbox")
	}
	s.CreateTask("demo", store.NewTask{Title: "Other", Brief: "", Bot: "demo-dev-1"})
	if spec, _ := s.NextRun(sp); spec != nil {
		t.Fatal("no claude runs while the account is limited")
	}
	c.add(2*time.Hour + time.Minute)
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	got, _ = s.Task(task.ID)
	if got.State != "ready" {
		t.Fatalf("after reset: %s", got.State)
	}
	next, _ := s.NextRun(sp)
	if next == nil {
		t.Fatal("a run should be available after the reset")
	}
}

func TestLostRunsRequeueThenStop(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	task, _ := s.CreateTask("demo", store.NewTask{Title: "Fix", Brief: "", Bot: "demo-dev-1"})
	for attempt := 1; attempt <= store.MaxAttempts; attempt++ {
		spec, _ := s.NextRun(sp)
		if spec == nil || spec.Attempt != attempt {
			t.Fatalf("attempt %d: spec = %+v", attempt, spec)
		}
		c.add(store.RunLostAfter + time.Second)
		if err := s.Sweep(); err != nil {
			t.Fatal(err)
		}
	}
	got, _ := s.Task(task.ID)
	if got.State != "parked" {
		t.Fatalf("after %d losses: %s", store.MaxAttempts, got.State)
	}
	spaces, _ := s.Spaces()
	for _, x := range spaces {
		if x.ID == sp && x.State != "offline" {
			t.Fatalf("silent space should be offline, is %s", x.State)
		}
	}
	reply, err := s.Hello(sp, "dev", store.Detected{Engines: []string{"claude"}}, []string{"R-1"})
	if err != nil || len(reply.Kill) != 1 {
		t.Fatalf("hello must ask to kill a run it gave up on: %v %v", err, reply.Kill)
	}
}
