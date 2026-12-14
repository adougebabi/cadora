package store_test

import (
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/store"
)

// T-266: dispatch and limits per API engine instance.

func addInstance(t *testing.T, s *store.Store, name, base string) *store.APIInstanceView {
	t.Helper()
	model := "m-" + name
	v, err := s.CreateAPIInstance(store.APIInstanceInput{Name: &name, BaseURL: &base, Model: &model, Key: "sk-" + name + "-0123456789abcdef"})
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// instanceSetup: one project, one space that runs claude, codex and the API engine, the default (CLI)
// dev bot switched off and one dev bot on the plain API engine.
func instanceSetup(t *testing.T, names ...string) (*store.Store, *clock, string, *model.Bot, []*store.APIInstanceView) {
	t.Helper()
	s, c, sp := apiEngineProject(t)
	var list []*store.APIInstanceView
	for i, n := range names {
		list = append(list, addInstance(t, s, n, "https://llm"+strconv.Itoa(i)+".example.com/v1"))
	}
	b, err := s.AddBot("demo", "dev", "API bot", engine.APIEngineKey)
	if err != nil {
		t.Fatal(err)
	}
	off := false
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Enabled: &off}); err != nil {
		t.Fatal(err)
	}
	return s, c, sp, b, list
}

func runEngineName(t *testing.T, s *store.Store, runID string) string {
	t.Helper()
	var name string
	if err := store.QueryRowForTest(s, "SELECT engine FROM runs WHERE id=?", runID).Scan(&name); err != nil {
		t.Fatal(err)
	}
	return name
}

func finishOK(t *testing.T, s *store.Store, sp string, run *store.RunSpec) {
	t.Helper()
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, Pushed: true}); err != nil {
		t.Fatal(err)
	}
}

// nextFor hands out runs until taskID's agent run comes up, finishing the others (verifications, other
// tasks) as they come; nil when it does not come up.
func nextFor(t *testing.T, s *store.Store, sp, taskID string) *store.RunSpec {
	t.Helper()
	for range 6 {
		run, err := s.NextRun(sp)
		if err != nil {
			t.Fatal(err)
		}
		if run == nil {
			return nil
		}
		if run.TaskID == taskID && run.Kind == "dev" {
			return run
		}
		finishOK(t, s, sp, run)
	}
	return nil
}

// C1 + C4: with a single healthy instance the plain API engine dispatches as before (same bot, same task,
// adapter key "api" with that instance's settings), and the run record says which instance it used.
func TestSingleInstanceDispatchesAsBefore(t *testing.T) {
	s, _, sp, b, inst := instanceSetup(t, "主力")
	task, err := s.CreateTask("demo", store.NewTask{Title: "one", Bot: b.ID})
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != task.ID {
		t.Fatalf("dispatch %+v %v", run, err)
	}
	if run.Engine.Key != "api" || run.Engine.API == nil || run.Engine.API.BaseURL != inst[0].BaseURL || run.Engine.API.Key == "" {
		t.Fatalf("engine spec %+v %+v", run.Engine, run.Engine.API)
	}
	if run.Engine.APIInstance == nil || run.Engine.APIInstance.ID != inst[0].ID || run.Engine.APIInstance.Name != "主力" {
		t.Fatalf("instance %+v", run.Engine.APIInstance)
	}
	if got := runEngineName(t, s, run.RunID); got != "API 引擎#"+strconv.FormatInt(inst[0].ID, 10) {
		t.Fatalf("run engine %q", got)
	}
	var kept string
	store.QueryRowForTest(s, "SELECT spec FROM runs WHERE id=?", run.RunID).Scan(&kept)
	if !strings.Contains(kept, `"apiInstance":{"id":`+strconv.FormatInt(inst[0].ID, 10)) || !strings.Contains(kept, "主力") || strings.Contains(kept, "sk-主力") {
		t.Fatalf("kept spec %s", kept)
	}
	msgs, _ := s.Messages("group:demo")
	var said bool
	for _, m := range msgs {
		if txt, _ := m.Body["text"].(string); m.Author == "bot:"+b.ID && strings.Contains(txt, "开始开发 "+task.ID) && strings.Contains(txt, "主力") {
			said = true
		}
	}
	if !said {
		t.Fatal("the start line does not name the instance")
	}
}

// C1: a task can be dispatched onto an instance and reassigned to another; each run records its instance.
func TestDispatchAndReassignByInstance(t *testing.T) {
	s, _, sp, b, inst := instanceSetup(t, "A", "B")
	choices := engineChoices(t, s)
	for _, x := range inst {
		c, ok := choices[x.Key]
		if !ok || c.Instance == nil || c.Instance.ID != x.ID || !strings.Contains(c.Label, x.Name) || len(c.Spaces) != 1 || c.Spaces[0].State != "ok" {
			t.Fatalf("instance %s not listed: %+v", x.Key, c)
		}
		raw, _ := json.Marshal(c)
		if strings.Contains(string(raw), "0123456789abcdef") {
			t.Fatalf("key in engine list: %s", raw)
		}
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "on B", Bot: b.ID, APIInstance: inst[1].ID})
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(task.ID); got.APIInstanceID != inst[1].ID || got.APIInstance != "B" {
		t.Fatalf("pinned %+v", got)
	}
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.Engine.APIInstance == nil || run.Engine.APIInstance.ID != inst[1].ID || run.Engine.API.BaseURL != inst[1].BaseURL {
		t.Fatalf("dispatch on B %+v %v", run, err)
	}
	// Reassigned onto A while it runs: the run stops and the step runs again on A.
	a := inst[0].ID
	if _, err := s.UpdateTask(task.ID, store.TaskPatch{APIInstanceID: &a}); err != nil {
		t.Fatal(err)
	}
	next, err := s.NextRun(sp)
	if err != nil || next == nil || next.TaskID != task.ID || next.Engine.APIInstance == nil || next.Engine.APIInstance.ID != a {
		t.Fatalf("after reassign %+v %v", next, err)
	}
	if got := runEngineName(t, s, next.RunID); got != "API 引擎#"+strconv.FormatInt(a, 10) {
		t.Fatalf("run engine %q", got)
	}
	msgs, _ := s.Messages("group:demo")
	var said bool
	for _, m := range msgs {
		if txt, _ := m.Body["text"].(string); m.Author == "user" && strings.Contains(txt, task.ID+" 改派给你来做吧") && strings.Contains(txt, "「A」") {
			said = true
		}
	}
	if !said {
		t.Fatal("the reassignment was not said in the person's words")
	}
	// A bot on one instance directly ("api:<id>"), and a CLI bot cannot be pinned to an instance.
	bb, err := s.AddBot("demo", "dev", "B bot", inst[1].Key)
	if err != nil || bb.EngineKey != inst[1].Key {
		t.Fatalf("bot on instance %+v %v", bb, err)
	}
	if _, err := s.CreateTask("demo", store.NewTask{Title: "cli", Bot: "demo-dev-1", APIInstance: a}); err == nil || !strings.Contains(err.Error(), "不是 API 引擎") {
		t.Fatalf("pinned a CLI bot: %v", err)
	}
	if _, err := s.AddBot("demo", "dev", "ghost", "api:999"); err == nil {
		t.Fatal("bot on an unknown instance")
	}
}

// C2: a limited instance stops only itself: the next API task goes to the other instance, a CLI task still
// runs, and the limit (with its evidence) is on that instance's account, where it can be lifted.
func TestInstanceLimitStaysOnItsInstance(t *testing.T) {
	s, c, sp, b, inst := instanceSetup(t, "A", "B")
	labelA := "API 引擎#" + strconv.FormatInt(inst[0].ID, 10)
	labelB := "API 引擎#" + strconv.FormatInt(inst[1].ID, 10)
	first, _ := s.CreateTask("demo", store.NewTask{Title: "hits limit", Bot: b.ID})
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.Engine.APIInstance.ID != inst[0].ID {
		t.Fatalf("first goes to A: %+v %v", run, err)
	}
	q := &engine.QuotaReport{Source: "api_rate_limit", Raw: "HTTP 429：rate limited", Account: "llm0.example.com", Window: "api"}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "API 被限流", Quota: q, ResetAt: c.t.Add(time.Hour).UnixMilli()}); err != nil {
		t.Fatal(err)
	}
	if st := accountState(t, s, sp, labelA); st.State != "limited" || st.LimitReason == "" {
		t.Fatalf("A account %+v", st)
	}
	for _, other := range []string{labelB, "Claude Code", "Codex"} {
		if st := accountState(t, s, sp, other); st.State != "ok" {
			t.Fatalf("%s touched by A's limit: %+v", other, st)
		}
	}
	// The stopped task keeps its progress and waits for A, liftable there; new work on the plain API
	// engine carries on with B.
	if got, _ := s.Task(first.ID); got.State != "parked" || got.QuotaTarget == nil || got.QuotaTarget.Name != labelA {
		t.Fatalf("stopped task %s %+v", got.State, got.QuotaTarget)
	}
	fresh, _ := s.CreateTask("demo", store.NewTask{Title: "fresh", Bot: b.ID})
	run, err = s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != fresh.ID || run.Engine.APIInstance == nil || run.Engine.APIInstance.ID != inst[1].ID {
		t.Fatalf("plain API engine onto B: %+v %v", run, err)
	}
	finishOK(t, s, sp, run)

	// A task pinned to A waits for A (lift target is A's account), while the CLI bot still gets work.
	pinned, err := s.CreateTask("demo", store.NewTask{Title: "on A", Bot: b.ID, APIInstance: inst[0].ID})
	if err != nil {
		t.Fatal(err)
	}
	on := true
	if _, err := s.UpdateBot("demo-dev-1", store.BotPatch{Enabled: &on}); err != nil {
		t.Fatal(err)
	}
	cli, _ := s.CreateTask("demo", store.NewTask{Title: "cli", Bot: "demo-dev-1"})
	run, err = s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != cli.ID || run.Engine.Key != "claude" || run.Engine.APIInstance != nil || run.Engine.API != nil {
		t.Fatalf("CLI task: %+v %v", run, err)
	}
	if got := runEngineName(t, s, run.RunID); got != "Claude Code" {
		t.Fatalf("CLI run engine %q", got)
	}
	tasks, _ := s.Tasks("demo")
	for _, x := range tasks {
		if x.ID != pinned.ID {
			continue
		}
		if x.QuotaTarget == nil || x.QuotaTarget.Name != labelA || x.QueueWait != "quota" || !strings.Contains(x.Waiting, labelA) {
			t.Fatalf("pinned task waits %+v %q %q", x.QuotaTarget, x.QueueWait, x.Waiting)
		}
	}
	finishOK(t, s, sp, run)
	if err := s.ResetQuota(sp, labelA, "me", 0); err != nil {
		t.Fatal(err)
	}
	if st := accountState(t, s, sp, labelA); st.State != "ok" || len(st.Resets) == 0 || st.Resets[0].User != "me" {
		t.Fatalf("after lift %+v", st)
	}
	run = nextFor(t, s, sp, pinned.ID)
	if run == nil || run.Engine.APIInstance == nil || run.Engine.APIInstance.ID != inst[0].ID {
		t.Fatalf("after lifting A: %+v", run)
	}
}

// C3: a switched-off instance takes no more work: the task queued on it waits in 等待中 without a slot
// (another task takes the slot), and starts by itself once the instance is switched on again.
func TestDisabledInstanceTasksWaitWithoutSlot(t *testing.T) {
	s, _, sp, b, inst := instanceSetup(t, "A", "B")
	pinned, err := s.CreateTask("demo", store.NewTask{Title: "on A", Bot: b.ID, APIInstance: inst[0].ID})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetAPIInstanceEnabled(inst[0].ID, false); err != nil {
		t.Fatal(err)
	}
	if st := accountState(t, s, sp, "API 引擎#"+strconv.FormatInt(inst[0].ID, 10)); st.State == "ok" {
		t.Fatalf("switched-off instance still ok: %+v", st)
	}
	if run, err := s.NextRun(sp); err != nil || run != nil {
		t.Fatalf("dispatched onto a switched-off instance: %+v %v", run, err)
	}
	got, _ := s.Task(pinned.ID)
	tasks, _ := s.Tasks("demo")
	for _, x := range tasks {
		if x.ID == pinned.ID {
			got = &x
		}
	}
	if got.QueueWait != "quota" || got.QueueRank != 0 || !strings.Contains(got.Waiting, "「A」已停用") {
		t.Fatalf("waiting %q rank %d %q", got.QueueWait, got.QueueRank, got.Waiting)
	}
	// The single slot is free for other work: a plain API task runs on B.
	other, _ := s.CreateTask("demo", store.NewTask{Title: "plain", Bot: b.ID})
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != other.ID || run.Engine.APIInstance.ID != inst[1].ID {
		t.Fatalf("slot not freed for other work: %+v %v", run, err)
	}
	finishOK(t, s, sp, run)
	if _, err := s.SetAPIInstanceEnabled(inst[0].ID, true); err != nil {
		t.Fatal(err)
	}
	run, err = s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != pinned.ID || run.Engine.APIInstance.ID != inst[0].ID {
		t.Fatalf("after switching A on: %+v %v", run, err)
	}
}

// C3: a bot whose own instance is limited lets go of its not-started work at once (T-158/T-240 hand-over):
// the queued task goes to a bot that can run now instead of holding on.
func TestLimitedInstanceHandsOverUnstartedWork(t *testing.T) {
	s, c, sp, _, inst := instanceSetup(t, "A", "B")
	botA, err := s.AddBot("demo", "dev", "A bot", inst[0].Key)
	if err != nil {
		t.Fatal(err)
	}
	botB, err := s.AddBot("demo", "dev", "B bot", inst[1].Key)
	if err != nil {
		t.Fatal(err)
	}
	busy, _ := s.CreateTask("demo", store.NewTask{Title: "busy", Bot: botA.ID})
	run, err := s.NextRun(sp)
	if err != nil || run == nil || run.TaskID != busy.ID {
		t.Fatalf("first %+v %v", run, err)
	}
	waiting, _ := s.CreateTask("demo", store.NewTask{Title: "not started", Bot: botA.ID, Pool: true})
	q := &engine.QuotaReport{Source: "api_rate_limit", Raw: "HTTP 429", Account: "llm0.example.com", Window: "api"}
	if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "quota", Summary: "API 被限流", Quota: q, ResetAt: c.t.Add(time.Hour).UnixMilli()}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Task(waiting.ID)
	if got.BotID == botA.ID {
		t.Fatalf("not-started task stayed with the limited instance's bot: %s", got.BotID)
	}
	_ = botB
	run = nextFor(t, s, sp, waiting.ID)
	if run == nil || run.Engine.APIInstance == nil || run.Engine.APIInstance.ID != inst[1].ID {
		t.Fatalf("handed-over task %+v", run)
	}
}
