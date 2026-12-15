package store_test

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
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
	tasks, _ := s.Tasks("mist-tide")
	if len(ps) != 3 || len(bots) == 0 || len(tasks) == 0 {
		t.Fatalf("projects=%d bots=%d mist-tide tasks=%d", len(ps), len(bots), len(tasks))
	}
	items, err := s.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	var kinds []string
	for _, it := range items {
		kinds = append(kinds, it.Kind)
	}
	for _, kind := range []string{"prototype", "merge", "decision", "knowledge", "quota", "space", "debt"} {
		if !slices.Contains(kinds, kind) {
			t.Fatalf("inbox missing %q: %v", kind, kinds)
		}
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
	if len(cs) != 7 || cs[0].ID != "inbox" || cs[0].Pending == 0 {
		t.Fatalf("conversations = %+v", cs)
	}
	idx := slices.IndexFunc(cs, func(c model.Conversation) bool { return c.ID == "group:mist-tide" })
	if idx < 0 || cs[idx].Unread == 0 || !strings.Contains(cs[idx].Preview, "页帆 Bot") {
		t.Fatalf("group conversation missing, read, or preview out of date: %+v", cs)
	}
	if err := s.MarkRead("group:mist-tide"); err != nil {
		t.Fatal(err)
	}
	cs, _ = s.Conversations()
	for _, c := range cs {
		if c.ID == "group:mist-tide" && c.Unread != 0 {
			t.Fatalf("unread after read = %d", c.Unread)
		}
	}
}

func TestTaskActions(t *testing.T) {
	s := demo(t)
	if _, err := s.TaskAction("T-91019", "merge"); err == nil {
		t.Fatal("merging a task that is still in development must fail")
	}
	task, err := s.TaskAction("T-91021", "merge")
	if err != nil || task.State != "integrating" {
		t.Fatalf("merge: %v %+v", err, task)
	}
	task, err = s.TaskAction("T-91022", "approve")
	if err != nil || task.State != "done" {
		t.Fatalf("approve: %v", err)
	}
	msgs, _ := s.Messages("pm:mist-tide")
	for _, m := range msgs {
		if m.Kind == "prototype" && m.Body["state"] != "approved" {
			t.Fatalf("prototype card not marked approved: %v", m.Body)
		}
	}
	items, _ := s.Inbox()
	for _, it := range items {
		if it.TaskID == "T-91021" && it.Kind == "merge" || it.TaskID == "T-91022" && it.Kind == "prototype" {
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
	msgs, _ := s.Messages("pm:mist-tide")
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
	p, err := s.SaveSettings("mist-tide", json.RawMessage(`{"reworkCap":5,"autoMerge":true}`))
	if err != nil || p.Settings.ReworkCap != 5 || !p.Settings.AutoMerge || p.Settings.MergeMode != "pr" {
		t.Fatalf("save: %v %+v", err, p)
	}
	for _, bad := range []string{`{"reworkCap":0}`, `{"mergeMode":"rebase"}`, `{"nope":1}`} {
		if _, err := s.SaveSettings("mist-tide", json.RawMessage(bad)); err == nil {
			t.Fatalf("settings %s must be rejected", bad)
		}
	}
	name := "  克克 "
	b, err := s.UpdateBot("mist-tide-dev-2", store.BotPatch{Name: &name})
	if err != nil || b.Name != "克克" || b.Avatar.Shape != "round" {
		t.Fatalf("rename: %v %+v", err, b)
	}
	long := strings.Repeat("名", 17)
	if _, err := s.UpdateBot("mist-tide-dev-2", store.BotPatch{Name: &long}); err == nil {
		t.Fatal("17-character name must be rejected")
	}
}

func TestMessagesAndDismiss(t *testing.T) {
	s := demo(t)
	if _, err := s.PostUserMessage("pm:mist-tide", "   ", ""); err == nil {
		t.Fatal("blank message must be rejected")
	}
	if _, err := s.PostUserMessage("elsewhere", "hi", ""); err == nil {
		t.Fatal("unknown conversation must be rejected")
	}
	m, err := s.PostUserMessage("group:mist-tide", "改一下颜色", "mist-tide-dev-2")
	if err != nil || m.Body["to"] != "mist-tide-dev-2" {
		t.Fatalf("post: %v %+v", err, m)
	}
	if err := s.DismissInbox("merge:T-91021"); err == nil {
		t.Fatal("merge items cannot be dismissed")
	}
	if err := s.DismissInbox("space:demo-node-slate"); err != nil {
		t.Fatal(err)
	}
	items, _ := s.Inbox()
	for _, it := range items {
		if it.ID == "space:demo-node-slate" {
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
