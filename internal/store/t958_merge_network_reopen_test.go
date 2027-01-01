package store_test

import (
	"database/sql"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"cadora/internal/store"
)

// T-958 C1 on a real database file, closed and opened again as a restart of the server does. Run alone:
//
//	go test ./internal/store -run TestMergeNetworkRetry

// mergeFile is a store on disk whose only task waits for a network retry of its merge.
type mergeFile struct {
	s               *store.Store
	c               *clock
	path, data      string
	space, task     string
	firstRun        string
	firstAttempt    int
	retryAt         int64
	integrateBefore int // integrate runs once the retry is scheduled: the cut one and the waiting one
}

func (f *mergeFile) open(t *testing.T) {
	t.Helper()
	s, err := store.Open(f.path)
	if err != nil {
		t.Fatal(err)
	}
	s.Now, s.DataDir = f.c.now, f.data
	f.s = s
	t.Cleanup(func() { s.Close() })
}

func (f *mergeFile) reopen(t *testing.T) {
	t.Helper()
	if err := f.s.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := f.s.Runs(f.task); err == nil {
		t.Fatal("the old store still answers after Close")
	}
	f.open(t)
}

// queuedRetry reads the waiting integrate run from the file itself, over its own connection.
func (f *mergeFile) queuedRetry(t *testing.T) (id string, retryAt int64, attempt int) {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+f.path+"?mode=ro&_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.QueryRow(`SELECT id, json_extract(result,'$.retryAt'), attempt FROM runs
		WHERE task_id=? AND kind='integrate' AND state='queued'`, f.task).Scan(&id, &retryAt, &attempt); err != nil {
		t.Fatalf("no waiting integrate run in the file: %v", err)
	}
	return id, retryAt, attempt
}

// integrates counts the task's integrate runs, by state.
func (f *mergeFile) integrates(t *testing.T) (total int, byState map[string]int) {
	t.Helper()
	runs, err := f.s.Runs(f.task)
	if err != nil {
		t.Fatal(err)
	}
	byState = map[string]int{}
	for _, r := range runs {
		if r.Kind == "integrate" {
			total++
			byState[r.State]++
		}
	}
	return total, byState
}

func mergeWaitingOnDisk(t *testing.T) *mergeFile {
	t.Helper()
	store.PasswordRounds = 1000
	dir := t.TempDir()
	f := &mergeFile{path: filepath.Join(dir, "cadora.db"), data: dir, c: &clock{t: time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)}}
	f.open(t)
	if _, err := f.s.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, err := f.s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	f.space, _, err = f.s.JoinSpace(code, "My VPS", 1, []string{"linux"}, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.s.AssignSpace("demo", f.space); err != nil {
		t.Fatal(err)
	}
	f.task = toMerge(t, f.s, f.space, "A").ID
	in := next(t, f.s, f.space, "integrate", f.task)
	f.firstRun, f.firstAttempt = in.RunID, in.Attempt
	finishMerge(t, f.s, f.space, in.RunID, store.RunResult{Outcome: "failed", Summary: mergeCut + "fatal: early EOF"})
	_, f.retryAt, _ = f.queuedRetry(t)
	if want := f.c.now().Add(30 * time.Second).UnixMilli(); f.retryAt != want {
		t.Fatalf("retryAt = %d, want %d", f.retryAt, want)
	}
	f.integrateBefore, _ = f.integrates(t)
	return f
}

// The scheduled retry survives closing the store and opening the same file: same retryAt, still waiting.
func TestMergeNetworkRetrySurvivesFileStoreReopen(t *testing.T) {
	f := mergeWaitingOnDisk(t)
	id, _, _ := f.queuedRetry(t)
	f.reopen(t)

	gotID, retryAt, attempt := f.queuedRetry(t)
	if gotID != id || retryAt != f.retryAt || attempt != f.firstAttempt {
		t.Fatalf("after reopen: run %s retryAt %d attempt %d, want %s %d %d", gotID, retryAt, attempt, id, f.retryAt, f.firstAttempt)
	}
	if got := runState(t, f.s, f.task, f.firstRun); got != "transient" {
		t.Fatalf("the cut run = %s, want transient", got)
	}
	got := state(t, f.s, f.task)
	if got.State != "integrating" || !strings.Contains(got.Waiting, "连不上 GitHub") {
		t.Fatalf("after reopen: state = %s, waiting = %q", got.State, got.Waiting)
	}
	// Still waiting for real: nothing is handed out up to the last millisecond.
	f.c.add(30*time.Second - time.Millisecond)
	if r, err := f.s.NextRun(f.space); err != nil || r != nil {
		t.Fatalf("dispatched before retryAt: %+v %v", r, err)
	}
}

// Once due, the reopened store hands the retry out once, however many polls ask.
func TestMergeNetworkRetryDispatchesOnceAfterReopen(t *testing.T) {
	f := mergeWaitingOnDisk(t)
	id, _, _ := f.queuedRetry(t)
	f.reopen(t)
	f.c.add(30 * time.Second)

	const polls = 4
	specs, errs := make([]*store.RunSpec, polls), make([]error, polls)
	var wg sync.WaitGroup
	for i := range polls {
		wg.Go(func() { specs[i], errs[i] = f.s.NextRun(f.space) })
	}
	wg.Wait()
	var claimed []*store.RunSpec
	for i := range polls {
		if errs[i] != nil {
			t.Fatal(errs[i])
		}
		if specs[i] != nil {
			claimed = append(claimed, specs[i])
		}
	}
	if len(claimed) != 1 {
		t.Fatalf("%d of %d polls got a run, want 1", len(claimed), polls)
	}
	if r := claimed[0]; r.RunID != id || r.Kind != "integrate" || r.TaskID != f.task || r.Attempt != f.firstAttempt {
		t.Fatalf("claimed %s %s %s attempt %d, want %s integrate %s attempt %d", r.RunID, r.Kind, r.TaskID, r.Attempt, id, f.task, f.firstAttempt)
	}
	// Later polls, also after another restart, hand out nothing more.
	for range 2 {
		f.c.add(time.Second)
		if r, err := f.s.NextRun(f.space); err != nil || r != nil {
			t.Fatalf("dispatched again: %+v %v", r, err)
		}
		f.reopen(t)
	}
	total, by := f.integrates(t)
	if total != f.integrateBefore || by["transient"] != 1 || by["running"] != 1 || by["queued"] != 0 {
		t.Fatalf("integrate runs = %d %v, want %d: one transient, one running", total, by, f.integrateBefore)
	}
	finishMerge(t, f.s, f.space, id, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "abc1234"})
	if got := state(t, f.s, f.task); got.State != "done" {
		t.Fatalf("state = %s", got.State)
	}
}
