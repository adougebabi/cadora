package store_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"cadora/internal/seed"
	"cadora/internal/store"
)

func open(t *testing.T) *store.Store {
	t.Helper()
	store.PasswordRounds = 1000
	s, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	s.Now = func() time.Time { return time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC) }
	t.Cleanup(func() { s.Close() })
	return s
}

func demo(t *testing.T) *store.Store {
	s := open(t)
	if err := seed.Demo(s, t.TempDir()); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestDemoImportAndInbox(t *testing.T) {
	s := demo(t)
	ps, _ := s.Projects()
	bots, _ := s.Bots("")
	tasks, _ := s.Tasks("cc")
	if len(ps) != 2 || len(bots) != 7 || len(tasks) != 8 {
		t.Fatalf("projects=%d bots=%d cc tasks=%d", len(ps), len(bots), len(tasks))
	}
	items, err := s.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	var kinds []string
	for _, it := range items {
		kinds = append(kinds, it.Kind)
	}
	if got := strings.Join(kinds, ","); got != "prototype,merge,decision,knowledge,quota,space,debt" {
		t.Fatalf("inbox kinds = %s", got)
	}
	if err := s.Import(store.ImportData{}); err == nil {
		t.Fatal("import into a non-empty database must fail")
	}
}

func TestConversationsPreviewAndUnread(t *testing.T) {
	s := demo(t)
	cs, err := s.Conversations()
	if err != nil {
		t.Fatal(err)
	}
	if len(cs) != 5 || cs[0].ID != "inbox" || cs[0].Pending != 7 {
		t.Fatalf("conversations = %+v", cs)
	}
	group := cs[2]
	if group.ID != "group:cc" || group.Unread == 0 || !strings.HasPrefix(group.Preview, "验验：") {
		t.Fatalf("group row = %+v", group)
	}
	if err := s.MarkRead("group:cc"); err != nil {
		t.Fatal(err)
	}
	cs, _ = s.Conversations()
	if cs[2].Unread != 0 {
		t.Fatalf("unread after read = %d", cs[2].Unread)
	}
}

func TestTaskActions(t *testing.T) {
	s := demo(t)
	if _, err := s.TaskAction("T-19", "merge"); err == nil {
		t.Fatal("merging a task that is still in development must fail")
	}
	task, err := s.TaskAction("T-21", "merge")
	if err != nil || task.State != "integrating" {
		t.Fatalf("merge: %v %+v", err, task)
	}
	task, err = s.TaskAction("T-22", "approve")
	if err != nil || task.State != "done" {
		t.Fatalf("approve: %v", err)
	}
	msgs, _ := s.Messages("pm:cc")
	for _, m := range msgs {
		if m.Kind == "prototype" && m.Body["state"] != "approved" {
			t.Fatalf("prototype card not marked approved: %v", m.Body)
		}
	}
	items, _ := s.Inbox()
	for _, it := range items {
		if it.Kind == "merge" || it.Kind == "prototype" {
			t.Fatalf("handled item still in inbox: %s", it.ID)
		}
	}
}

func TestDecide(t *testing.T) {
	s := demo(t)
	if _, err := s.Decide("D-7", "nope"); err == nil {
		t.Fatal("unknown option must fail")
	}
	d, err := s.Decide("D-7", "spike")
	if err != nil || d.State != "answered" {
		t.Fatalf("decide: %v %+v", err, d)
	}
	if _, err := s.Decide("D-7", "cancel"); err == nil {
		t.Fatal("a decision is answered once")
	}
	msgs, _ := s.Messages("pm:cc")
	found := false
	for _, m := range msgs {
		if m.Kind == "decision" {
			found = m.Body["chosen"] == "spike"
		}
	}
	if !found {
		t.Fatal("decision card not marked chosen")
	}
}

func TestSettingsAndBots(t *testing.T) {
	s := demo(t)
	p, err := s.SaveSettings("cc", json.RawMessage(`{"reworkCap":5,"autoMerge":true}`))
	if err != nil || p.Settings.ReworkCap != 5 || !p.Settings.AutoMerge || p.Settings.MergeMode != "pr" {
		t.Fatalf("save: %v %+v", err, p)
	}
	for _, bad := range []string{`{"reworkCap":0}`, `{"mergeMode":"rebase"}`, `{"nope":1}`} {
		if _, err := s.SaveSettings("cc", json.RawMessage(bad)); err == nil {
			t.Fatalf("settings %s must be rejected", bad)
		}
	}
	name := "  克克 "
	b, err := s.UpdateBot("cc-dev-2", store.BotPatch{Name: &name})
	if err != nil || b.Name != "克克" || b.Avatar.Shape != "round" {
		t.Fatalf("rename: %v %+v", err, b)
	}
	long := strings.Repeat("名", 17)
	if _, err := s.UpdateBot("cc-dev-2", store.BotPatch{Name: &long}); err == nil {
		t.Fatal("17-character name must be rejected")
	}
}

func TestMessagesAndDismiss(t *testing.T) {
	s := demo(t)
	if _, err := s.PostUserMessage("pm:cc", "   ", ""); err == nil {
		t.Fatal("blank message must be rejected")
	}
	if _, err := s.PostUserMessage("elsewhere", "hi", ""); err == nil {
		t.Fatal("unknown conversation must be rejected")
	}
	m, err := s.PostUserMessage("group:cc", "改一下颜色", "cc-dev-2")
	if err != nil || m.Body["to"] != "cc-dev-2" {
		t.Fatalf("post: %v %+v", err, m)
	}
	if err := s.DismissInbox("merge:T-21"); err == nil {
		t.Fatal("merge items cannot be dismissed")
	}
	if err := s.DismissInbox("space:vps-b"); err != nil {
		t.Fatal(err)
	}
	items, _ := s.Inbox()
	for _, it := range items {
		if it.ID == "space:vps-b" {
			t.Fatal("dismissed item still listed")
		}
	}
}

func TestLogin(t *testing.T) {
	s := open(t)
	if err := s.SetPassword("me", "short"); err == nil {
		t.Fatal("short password must be rejected")
	}
	if err := s.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Login("me", "wrong password here"); err == nil {
		t.Fatal("wrong password must fail")
	}
	if _, err := s.Login("ghost", "correct horse battery"); err == nil {
		t.Fatal("unknown user must fail")
	}
	ses, err := s.Login("ME", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if got, err := s.SessionUser(ses.Secret); err != nil || got.User != "me" || got.CSRF != ses.CSRF {
		t.Fatalf("session: %v %+v", err, got)
	}
	if err := s.SetPassword("me", "another long password"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SessionUser(ses.Secret); err == nil {
		t.Fatal("changing the password must end old sessions")
	}
}
