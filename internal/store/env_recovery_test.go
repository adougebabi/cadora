package store_test

import (
	"testing"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// A failed environment check is asked for again after minutes, not after the usual six hours.
func TestFailedCheckIsRepeatedSoon(t *testing.T) {
	s, c, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	wants := func() int {
		t.Helper()
		r, err := s.Hello(sp, "v1", store.Detected{OS: "linux"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		return len(r.Checks)
	}
	save := func(it store.CheckItem) {
		t.Helper()
		if err := s.SaveCheck(sp, "demo", []store.CheckItem{{Key: "read", OK: true}, it}, nil, nil); err != nil {
			t.Fatal(err)
		}
	}
	for name, tc := range map[string]struct {
		it   store.CheckItem
		want int
	}{
		"failed":   {store.CheckItem{Key: "pm", Detail: "signal: killed"}, 1},
		"fine":     {store.CheckItem{Key: "pm", OK: true}, 0},
		"advisory": {store.CheckItem{Key: "skeleton", Advisory: true}, 0},
	} {
		save(tc.it)
		if got := wants(); got != 0 {
			t.Errorf("%s: asked again at once", name)
		}
		c.t = c.t.Add(store.CheckFailedRefresh + time.Second)
		if got := wants(); got != tc.want {
			t.Errorf("%s: asked %d times after %v, want %d", name, got, store.CheckFailedRefresh, tc.want)
		}
	}
}

// Verifications that stopped on the environment go on when the space's check is fine again: once per task,
// not while something else is still broken, and not for a check that could not look at the machine.
func TestEnvRecoveryResumesVerification(t *testing.T) {
	for name, viaBrowser := range map[string]bool{"project check": false, "space's own browser check": true} {
		t.Run(name, func(t *testing.T) {
			s, _, sp, _ := spaceSetup(t)
			s.PMTriagesStops = true
			s.AssignSpace("demo", sp)
			task, _ := s.CreateTask("demo", store.NewTask{Title: "看板", Bot: "demo-dev-1", Criteria: []model.Criterion{{Text: "当打开看板时，应显示 todo 泳道"}}})
			check := func(browser, host bool) {
				t.Helper()
				if err := s.SaveCheck(sp, "demo", []store.CheckItem{{Key: "read", OK: true}, {Key: "browser", OK: browser}, {Key: "host", OK: host}}, nil, nil); err != nil {
					t.Fatal(err)
				}
			}
			state := func(want string) {
				t.Helper()
				if got, _ := s.Task(task.ID); got.State != want {
					t.Fatalf("state %s (%s), want %s", got.State, got.ParkedReason, want)
				}
			}
			det := store.Detected{OS: "linux", Engines: []string{"claude", "script"}, Features: []string{store.FeatureUsecase}, BrowserTried: true}
			hello := func(problem string) {
				t.Helper()
				det.BrowserError, det.Browser = problem, problem == ""
				if _, err := s.Hello(sp, "v1", det, nil); err != nil {
					t.Fatal(err)
				}
			}
			stop := func(run *store.RunSpec) {
				t.Helper()
				if err := s.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Checks: []flow.CheckResult{
					{ID: "setup-1", Status: "error", Cause: flow.CauseEnv, Summary: "准备步骤失败"}}}); err != nil {
					t.Fatal(err)
				}
				state("parked")
			}
			check(true, true)
			stop(devToVerify(t, s, sp, task.ID))
			if viaBrowser {
				hello("libnss3 missing")
				hello("")
			} else {
				check(false, false)
				check(true, false)
				state("parked")
				if err := s.SaveCheck(sp, "demo", []store.CheckItem{{Key: "read", Detail: "timeout"}}, nil, nil); err != nil {
					t.Fatal(err)
				}
				state("parked")
				check(true, false)
				check(true, true)
			}
			state("verifying")
			if s.InTriage(task.ID) {
				t.Fatal("PM is still asked about it")
			}
			run, err := s.NextRun(sp)
			if err != nil || run == nil || run.Kind != "verify" || run.TaskID != task.ID {
				t.Fatalf("next run: %+v %v", run, err)
			}
			stop(run)
			check(true, false)
			check(true, true)
			state("parked")
		})
	}
}
