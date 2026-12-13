package store

import (
	"strings"
	"testing"
)

func TestMergedTaskCommit(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err = s.CreateProject("demo", "Demo", "file:///repo.git", "dev"); err != nil {
		t.Fatal(err)
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO tasks(id,project_id,kind,title,state,updated) VALUES('T-193','demo','dev','test','done',999)")
	const sha = "39ef058def3d6bf77ad38948cd3328e7b45b45dc"
	other := strings.Repeat("a", 40)
	add := func(id, state string, ended int, r RunResult) {
		t.Helper()
		exec("INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,ended,result) VALUES(?,'T-193','integrate','','','git',?,1,?,?)", id, state, ended, encodeJSON(r))
	}
	check := func(want string, at int64) {
		t.Helper()
		task, err := s.Task("T-193")
		if err != nil {
			t.Fatal(err)
		}
		list, err := s.Tasks("demo")
		if err != nil || len(list) != 1 {
			t.Fatalf("tasks: %v %v", list, err)
		}
		for _, got := range append(list, *task) {
			if got.CommitSHA != want || got.Pushed != (want != "") || got.PushedAt != at {
				t.Fatalf("commit=%q pushed=%v at=%d", got.CommitSHA, got.Pushed, got.PushedAt)
			}
		}
	}
	r := RunResult{Outcome: "succeeded", Merged: true, Summary: "已压缩合并到 dev", MergeSHA: sha, HeadSHA: sha}
	add("R-2", "succeeded", 20, r)
	newer := r
	newer.MergeSHA, newer.HeadSHA = other, other
	add("R-1", "succeeded", 10, newer)
	add("R-3", "failed", 30, newer)
	newer.Merged = false
	add("R-4", "succeeded", 40, newer)
	check(sha, 0)
	r.PushedAt = 1765537212000
	add("R-5", "succeeded", 50, r)
	check(sha, r.PushedAt)
	r.HeadSHA = other
	add("R-6", "succeeded", 60, r)
	check("", 0)
	r.MergeSHA = other
	r.Summary = "目标分支 dev 已包含此任务的全部改动"
	add("R-7", "succeeded", 70, r)
	check("", 0)
}
