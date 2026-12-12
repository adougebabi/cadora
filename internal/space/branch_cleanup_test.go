package space

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

type auditWriter func([]byte) (int, error)

func (w auditWriter) Write(b []byte) (int, error) { return w(b) }

func TestBranchCleanup(t *testing.T) {
	for _, tc := range []struct {
		reason string
		days   int
	}{{"done", 0}, {"failed", 2}, {"canceled", 3}, {"canceled", 0}} {
		t.Run(fmt.Sprintf("%s-%d", tc.reason, tc.days), func(t *testing.T) {
			ctx := context.Background()
			n := &Node{Dir: t.TempDir()}
			origin := filepath.Join(n.Dir, "origin")
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			run := func(dir string, args ...string) { t.Helper(); _, err := git(ctx, dir, args...); must(err) }
			run(n.Dir, "init", "-q", "-b", "main", origin)
			run(origin, "-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-qm", "initial", "--allow-empty")
			s, err := store.Open(":memory:")
			must(err)
			defer s.Close()
			now := time.Now().Truncate(time.Millisecond)
			s.Now = func() time.Time { return now }
			_, err = s.CreateProject("demo", "demo", origin, "main")
			must(err)
			if tc.days != 3 && tc.reason != "done" {
				_, err = s.SaveSettings("demo", []byte(fmt.Sprintf(`{"cleanup":{"retainFailedDays":%d}}`, tc.days)))
				must(err)
			}
			code, err := s.CreateInvite()
			must(err)
			sp, _, err := s.JoinSpace(code, "test", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude", "script"}})
			must(err)
			must(s.AssignSpace("demo", sp))
			task, err := s.CreateTask("demo", store.NewTask{Title: "test", Bot: "demo-dev-1"})
			must(err)
			next := func(kind string) string {
				t.Helper()
				spec, err := s.NextRun(sp)
				must(err)
				if spec == nil || spec.Kind != kind {
					t.Fatalf("expected %s, got %+v", kind, spec)
				}
				return spec.RunID
			}
			id := next("dev")
			cache, err := n.cache(ctx, origin, nil)
			must(err)
			path := filepath.Join(n.workRoot(), id)
			run(cache, "worktree", "add", "-qb", task.Branch, path, "main")
			old := now.Add(-30 * 24 * time.Hour)
			must(os.Chtimes(path, old, old))
			ref := "refs/heads/" + task.Branch
			branchExists := func() bool { _, err := git(ctx, cache, "show-ref", "--verify", "--quiet", ref); return err == nil }
			var audit bytes.Buffer
			n.Log = log.New(auditWriter(func(b []byte) (int, error) {
				if bytes.Contains(b, []byte("path="+fmt.Sprintf("%q", path))) {
					if _, err := os.Stat(path); err != nil {
						t.Fatal("late worktree log")
					}
				}
				if bytes.Contains(b, []byte(filepath.Join(cache, ref))) && !branchExists() {
					t.Fatal("late branch log")
				}
				return audit.Write(b)
			}), "", 0)
			pending := func() []store.CleanupItem {
				items, err := s.PendingCleanup(sp, n.workDirs(), nil)
				must(err)
				return items
			}
			checkProcesses := func(want string) {
				t.Helper()
				states, err := s.TerminalProcessTasks(sp, []string{task.ID})
				must(err)
				if states[task.ID] != want {
					t.Fatalf("process cleanup: got %v, want %q", states, want)
				}
			}
			keep := func() {
				t.Helper()
				items := pending()
				if len(items) != 0 {
					t.Fatalf("premature cleanup: %+v", items)
				}
				n.cleanWork(ctx, items)
				if _, err := os.Stat(path); err != nil || !branchExists() {
					t.Fatal("worktree or branch lost")
				}
			}
			keep()
			checkProcesses("")
			now = now.Add(time.Hour)
			if tc.reason == "canceled" {
				_, err = s.TaskAction(task.ID, "cancel")
				must(err)
			} else {
				must(s.FinishRun(sp, id, store.RunResult{Outcome: "succeeded", Commits: 1, HeadSHA: "abc"}))
				keep()
				verify := next("verify")
				keep()
				if tc.reason == "failed" {
					must(s.FinishRun(sp, verify, store.RunResult{Outcome: "failed", Summary: "setup failed"}))
				} else {
					must(s.FinishRun(sp, verify, store.RunResult{Outcome: "succeeded", NoRecipe: true}))
					keep()
					checkProcesses("")
					_, err = s.TaskAction(task.ID, "merge")
					must(err)
					integrate := next("integrate")
					keep()
					must(s.FinishRun(sp, integrate, store.RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "abc"}))
				}
			}
			checkProcesses(tc.reason)
			if tc.days > 0 {
				now = now.Add(time.Duration(tc.days)*24*time.Hour - time.Millisecond)
				keep()
				now = now.Add(time.Millisecond)
			}
			items := pending()
			if len(items) != 1 || items[0].TaskID != task.ID || items[0].DueAt != now.UnixMilli() || items[0].Path != id || items[0].Reason != tc.reason {
				t.Fatalf("pending: %+v", items)
			}
			if n.cleanWork(ctx, items) != 1 || branchExists() {
				t.Fatalf("cleanup failed: %s", audit.String())
			}
			if _, err := os.Stat(path); !os.IsNotExist(err) {
				t.Fatalf("worktree remains: %v", err)
			}
			run(cache, "show-ref", "--verify", "--quiet", "refs/heads/main")
			for _, p := range []string{path, filepath.Join(cache, ref)} {
				if !strings.Contains(audit.String(), fmt.Sprintf("task=%s path=%q reason=%s", task.ID, p, tc.reason)) {
					t.Fatalf("audit: %s", audit.String())
				}
			}
			// Recover a leftover branch even when the directory has already disappeared.
			run(cache, "branch", task.Branch, "main")
			items, err = s.PendingCleanup(sp, nil, n.branchTasks(ctx))
			must(err)
			n.cleanWork(ctx, items)
			if branchExists() {
				t.Fatal("orphan branch remains")
			}
		})
	}
}
