package store_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

func code(err error) string {
	var e *store.Error
	if errors.As(err, &e) {
		return e.Code
	}
	return ""
}

// Deleting a bot: blocked while it has an unfinished task; afterwards it leaves the team but stays on record,
// so the task it did still names it; undo puts it back.
func TestDeleteBot(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	bot, err := s.AddBot("demo", "dev", "阿开", "script")
	if err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask("demo", store.NewTask{Title: "t", Brief: "true", Bot: bot.ID})
	if err != nil {
		t.Fatal(err)
	}
	err = s.DeleteBot(bot.ID)
	if code(err) != "BOT_BUSY" || !strings.Contains(err.Error(), task.ID) {
		t.Fatalf("delete with a task in progress: %v", err)
	}
	if _, err := s.TaskAction(task.ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteBot(bot.ID); err != nil {
		t.Fatalf("delete after the task ended: %v", err)
	}
	team, _ := s.Bots("demo")
	for _, b := range team {
		if b.ID == bot.ID {
			t.Fatal("a deleted bot is still on the team")
		}
	}
	all, _ := s.BotsOnRecord("demo")
	found := false
	for _, b := range all {
		found = found || (b.ID == bot.ID && b.Deleted && b.Name == "阿开")
	}
	if !found {
		t.Fatal("a deleted bot must stay on record for past tasks")
	}
	if got, _ := s.Task(task.ID); got.BotID != bot.ID {
		t.Fatalf("the past task lost its bot: %+v", got)
	}
	if _, err := s.CreateTask("demo", store.NewTask{Title: "t2", Brief: "true", Bot: bot.ID}); err == nil {
		t.Fatal("a task was given to a deleted bot")
	}
	if _, err := s.PostUserMessage("group:demo", "hi", bot.ID); err == nil {
		t.Fatal("a deleted bot can be @-mentioned")
	}
	if err := s.DeleteBot(bot.ID); code(err) != "NOT_FOUND" {
		t.Fatalf("deleted twice: %v", err)
	}
	if again, _ := s.AddBot("demo", "dev", "新的", "script"); again == nil || again.ID == bot.ID {
		t.Fatal("a new bot must not reuse a deleted bot's id")
	}
	if b, err := s.RestoreBot(bot.ID); err != nil || b.Deleted {
		t.Fatalf("restore: %v %+v", err, b)
	}
	if err := s.DeleteBot("demo-pm"); err == nil {
		t.Fatal("the PM was deleted")
	}
}

// Changing the target branch: new tasks start from and merge into the new branch; tasks opened before keep
// theirs. When spaces listed the repository's branches, the new branch must be one of them.
func TestSetTargetBranch(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	old, err := s.CreateTask("demo", store.NewTask{Title: "before", Brief: "true", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	if old.TargetBranch != "main" {
		t.Fatalf("task records its target: %+v", old)
	}
	for _, bad := range []string{"a b", "x..y", "-x", "a/", "x.lock", "a~1"} {
		if _, err := s.SetTargetBranch("demo", bad); code(err) != "INVALID" {
			t.Fatalf("%q accepted: %v", bad, err)
		}
	}
	if _, err := s.SetTargetBranch("demo", "main"); code(err) != "UNCHANGED" {
		t.Fatalf("same branch: %v", err)
	}
	if err := s.SaveCheck(sp, "demo", []store.CheckItem{{Key: "read", OK: true}}, []string{"main", "develop", "release/2.0"}, nil); err != nil {
		t.Fatal(err)
	}
	if b, _ := s.ProjectBranches("demo"); !b.Known || len(b.Branches) != 3 || b.Branches[0] != "main" {
		t.Fatalf("branches = %+v", b)
	}
	if _, err := s.SetTargetBranch("demo", "nope"); code(err) != "BRANCH_NOT_FOUND" {
		t.Fatalf("unknown branch: %v", err)
	}
	p, err := s.SetTargetBranch("demo", " release/2.0 ")
	if err != nil || p.TargetBranch != "release/2.0" || p.TargetPrev != "main" || p.TargetChanged == 0 {
		t.Fatalf("set: %v %+v", err, p)
	}
	// An older space reports no branch list: the last list is kept.
	s.SaveCheck(sp, "demo", []store.CheckItem{{Key: "read", OK: true}}, nil, nil)
	if b, _ := s.ProjectBranches("demo"); len(b.Branches) != 3 || b.Branches[0] != "release/2.0" {
		t.Fatalf("branches after an older space checked = %+v", b)
	}
	if got, _ := s.Task(old.ID); got.TargetBranch != "main" {
		t.Fatalf("an earlier task changed branch: %+v", got)
	}
	spec, err := s.NextRun(sp)
	if err != nil || spec == nil || spec.TaskID != old.ID || spec.Repo.Target != "main" {
		t.Fatalf("the earlier task must finish on its own branch: %v %+v", err, spec)
	}
	fresh, err := s.CreateTask("demo", store.NewTask{Title: "after", Brief: "true", Bot: "demo-dev-1"})
	if err != nil || fresh.TargetBranch != "release/2.0" {
		t.Fatalf("new task: %v %+v", err, fresh)
	}
	msgs, _ := s.Messages("group:demo")
	said := false
	for _, m := range msgs {
		if txt, _ := m.Body["text"].(string); strings.Contains(txt, "目标分支从 main 改成 release/2.0") && m.Author == "user" {
			said = true
		}
	}
	if !said {
		t.Fatal("the group was not told about the change")
	}
}

func TestTargetBranchAfterFirstPush(t *testing.T) {
	s, clock, sp, _ := spaceSetup(t)
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	read := []store.CheckItem{{Key: "read", OK: true}}
	if err := s.SaveCheck(sp, "demo", read, nil, nil); err != nil {
		t.Fatal(err)
	}
	if b, err := s.ProjectBranches("demo"); err != nil || b.Known {
		t.Fatalf("before the space reports branches: %+v, %v", b, err)
	}
	if err := s.SaveCheck(sp, "demo", read, []string{}, &store.RepoFacts{Empty: true}); err != nil {
		t.Fatal(err)
	}
	if b, err := s.ProjectBranches("demo"); err != nil || !b.Known || len(b.Branches) != 0 {
		t.Fatalf("empty repository: %+v, %v", b, err)
	}
	if _, err := s.SetTargetBranch("demo", "main"); code(err) != "BRANCH_NOT_FOUND" {
		t.Fatalf("the current branch is missing too: %v", err)
	}
	if p, err := s.SetTargetBranch("demo", " "); err != nil || p.TargetBranch != "" || p.TargetPrev != "main" {
		t.Fatalf("clear target branch: %+v, %v", p, err)
	}
	if p, err := s.SetTargetBranch("demo", ""); err != nil || p.TargetBranch != "" {
		t.Fatalf("save an already empty target branch: %+v, %v", p, err)
	}
	if _, err := s.SetTargetBranch("demo", "dev"); code(err) != "BRANCH_NOT_FOUND" {
		t.Fatalf("dev before the first push: %v", err)
	}

	invite, err := s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	otherSpace, _, err := s.JoinSpace(invite, "Second space", 1, nil, store.Detected{})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("demo", otherSpace); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveCheck(otherSpace, "demo", read, []string{"temporary"}, nil); err != nil {
		t.Fatal(err)
	}
	clock.add(time.Minute)
	if err := s.RecheckProject("demo", ""); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveCheck(sp, "demo", read, []string{"dev", "docs"}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetTargetBranch("demo", "temporary"); code(err) != "BRANCH_NOT_FOUND" {
		t.Fatalf("branch from an older report: %v", err)
	}
	if p, err := s.SetTargetBranch("demo", "dev"); err != nil || p.TargetBranch != "dev" {
		t.Fatalf("save dev after the first push: %+v, %v", p, err)
	}
	if p, err := s.Project("demo"); err != nil || p.TargetBranch != "dev" {
		t.Fatalf("read saved branch: %+v, %v", p, err)
	}
	if p, err := s.SetTargetBranch("demo", ""); err != nil || p.TargetBranch != "" || p.TargetPrev != "dev" {
		t.Fatalf("clear target with a populated branch list: %+v, %v", p, err)
	}
}
