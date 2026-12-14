package store_test

import (
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/store"
)

func TestRepairTaskDeps(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	kids, err := s.CreateTasks("demo", "批次", []store.NewTask{
		{Title: "第一步", Bot: "demo-dev-1"},
		{Title: "第二步", Bot: "demo-dev-1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	root, err := s.CreateTask("demo", store.NewTask{Title: "根", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	a, b, p := kids[0].ID, kids[1].ID, kids[0].ParentID
	runSQL := func(q string, args ...any) {
		t.Helper()
		if err := store.ExecForTest(s, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	runSQL("UPDATE tasks SET state='done', deps='[\"missing\"]' WHERE id=?", root.ID)
	runSQL("UPDATE tasks SET parent_id=? WHERE id=?", root.ID, p)
	runSQL("UPDATE tasks SET deps=? WHERE id=?", fmt.Sprintf(`["%s","%s"]`, p, root.ID), a)
	runSQL("UPDATE tasks SET deps=? WHERE id=?", fmt.Sprintf(`["%s","%s","missing","第一步"]`, a, root.ID), b)
	dir := t.TempDir()
	path, backup := filepath.Join(dir, "live.db"), filepath.Join(dir, "backup.db")
	runSQL("VACUUM INTO ?", path)
	run := func(want string, args ...string) {
		t.Helper()
		out, err := exec.Command("python3", append([]string{"../../scripts/repair-task-deps.py", path}, args...)...).CombinedOutput()
		if err != nil || !strings.Contains(string(out), want) {
			t.Fatalf("%v %s", err, out)
		}
	}
	run("预计修改 2")
	run("已修改 2", "--apply-after-t351", backup)
	run("已修改 0", "--apply-after-t351", backup)
	openDB := func(file string) *store.Store {
		db, err := store.Open(file)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { db.Close() })
		return db
	}
	if got := repairDepsOf(t, openDB(backup), a); got != p+","+root.ID {
		t.Fatal(got)
	}
	db := openDB(path)
	for id, want := range map[string]string{a: "", b: a, root.ID: "missing"} {
		if got := repairDepsOf(t, db, id); got != want {
			t.Fatalf("%s: %q", id, got)
		}
	}
	if err := db.SetDeps(a, []string{root.ID}); err == nil {
		t.Fatal("ancestor accepted")
	}
	spec, err := db.NextRun(sp)
	if err != nil || spec == nil || spec.Repo.Branch != "cadora/"+a {
		t.Fatalf("%v %v", spec, err)
	}
}
