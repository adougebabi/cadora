package store_test

import (
	"strings"
	"testing"

	"cadora/internal/store"
)

// A task waiting for an upstream task that is still moving (being reworked, waiting for the person's
// merge) is normal queueing, not a stall: PM must not say "派工停了" for it, and rework rounds of the
// upstream task must not produce a stuck/recovered message pair each time.
func TestProactiveNormalDependencyWaitIsNotAStall(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	up, _ := s.CreateTask("demo", store.NewTask{Title: "上游", Bot: "demo-dev-1"})
	down, _ := s.CreateTask("demo", store.NewTask{Title: "下游", Bot: "demo-dev-1", Deps: []string{up.ID}})
	before := len(pmMessages(t, s, "pm:demo"))

	for round := 0; round < 3; round++ {
		ver := devToVerify(t, s, sp, up.ID)
		if err := s.ReportQueueProgress(); err != nil {
			t.Fatal(err)
		}
		if err := s.FinishRun(sp, ver.RunID, store.RunResult{Outcome: "succeeded", NoRecipe: true}); err != nil {
			t.Fatal(err)
		}
		// up now waits for the person's merge; down waits for up.
		if err := s.ReportQueueProgress(); err != nil {
			t.Fatal(err)
		}
		if round < 2 {
			if _, err := s.TaskAction(up.ID, "back"); err != nil {
				t.Fatalf("back: %v", err)
			}
		}
	}
	var got []string
	for _, m := range pmMessages(t, s, "pm:demo")[before:] {
		if strings.Contains(msgText(m), "派工停了") || strings.Contains(msgText(m), "恢复") || strings.Contains(msgText(m), down.ID+" 还没开工") {
			got = append(got, msgText(m))
		}
	}
	if len(got) > 0 {
		t.Fatalf("normal dependency wait produced %d stall/recovery messages:\n%s", len(got), strings.Join(got, "\n"))
	}
}

// An upstream task that stopped (paused) does need the person: that wait is still reported, once.
func TestProactiveStoppedDependencyIsReportedOnce(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	up, _ := s.CreateTask("demo", store.NewTask{Title: "上游", Bot: "demo-dev-1"})
	down, _ := s.CreateTask("demo", store.NewTask{Title: "下游", Bot: "demo-dev-1", Deps: []string{up.ID}})
	if _, err := s.TaskAction(up.ID, "pause"); err != nil {
		t.Fatalf("pause: %v", err)
	}
	before := len(pmMessages(t, s, "pm:demo"))
	for i := 0; i < 3; i++ {
		if err := s.ReportQueueProgress(); err != nil {
			t.Fatal(err)
		}
	}
	n := 0
	for _, m := range pmMessages(t, s, "pm:demo")[before:] {
		if strings.Contains(msgText(m), down.ID) && strings.Contains(msgText(m), up.ID) {
			n++
			if strings.Contains(msgText(m), "需要你运行") {
				t.Fatalf("a stopped upstream is handed over as a command: %s", msgText(m))
			}
		}
	}
	if n != 1 {
		t.Fatalf("stopped dependency should be reported exactly once, got %d", n)
	}
}
