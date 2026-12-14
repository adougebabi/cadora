package store

import (
	"errors"
	"strings"
	"testing"
)

// T-265: an instance an unfinished task or a bot still uses cannot be deleted, and the refusal says who.
func TestDeleteAPIInstanceRefusedWhileReferenced(t *testing.T) {
	s, _ := schedSetup(t, "small")
	name := func(n string) *string { return &n }
	inst, err := s.CreateAPIInstance(APIInstanceInput{Name: name("DeepSeek 编程"), BaseURL: name("https://api.example.org/v1"), Model: name("m"), Key: "sk-0123456789abcdefWXYZ"})
	if err != nil {
		t.Fatal(err)
	}
	if inst.KeyMasked != "••••WXYZ" {
		t.Fatalf("masked: %+v", inst)
	}
	var taskID, botName string
	if err := s.db.QueryRow("SELECT id FROM tasks ORDER BY rowid LIMIT 1").Scan(&taskID); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow("SELECT name FROM bots WHERE id='demo-dev-1'").Scan(&botName); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE tasks SET api_instance_id=? WHERE id=?", inst.ID, taskID)
	s.testExec(t, "UPDATE bots SET fallback_engine=? WHERE id='demo-dev-1'", inst.Key)

	refused := func(want ...string) {
		t.Helper()
		err := s.DeleteAPIInstance(inst.ID)
		var se *Error
		if !errors.As(err, &se) || se.Status != 409 || se.Code != "IN_USE" {
			t.Fatalf("want IN_USE, got %v", err)
		}
		for _, w := range want {
			if !strings.Contains(se.Message, w) {
				t.Fatalf("message %q lacks %q", se.Message, w)
			}
		}
		if _, err := s.APIInstance(inst.ID); err != nil {
			t.Fatalf("refused delete removed the row: %v", err)
		}
	}
	refused("「DeepSeek 编程」仍被引用，不能删除", "任务 "+taskID, "bot "+botName+"（备用引擎）")

	// A finished task no longer holds it; the bot still does.
	s.testExec(t, "UPDATE tasks SET state='done' WHERE id=?", taskID)
	refused("bot " + botName)
	if err := s.DeleteAPIInstance(inst.ID); strings.Contains(err.Error(), "任务 "+taskID) {
		t.Fatalf("done task still counted: %v", err)
	}

	// A deleted bot does not hold it either: now it really goes.
	s.testExec(t, "UPDATE bots SET deleted=1 WHERE id='demo-dev-1'")
	if err := s.DeleteAPIInstance(inst.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	s.db.QueryRow("SELECT count(*) FROM api_engine_instances WHERE id=?", inst.ID).Scan(&n)
	if n != 0 {
		t.Fatal("instance still in the table")
	}
	if err := s.DeleteAPIInstance(inst.ID); err == nil || !strings.Contains(err.Error(), "找不到") {
		t.Fatalf("second delete: %v", err)
	}
}

func TestAPIInstanceValidation(t *testing.T) {
	s, _ := schedSetup(t)
	name := func(n string) *string { return &n }
	zero := 0
	for _, in := range []APIInstanceInput{
		{},
		{Name: name("  ")},
		{Name: name("x"), Protocol: name("grpc")},
		{Name: name("x"), BaseURL: name("ftp://a")},
		{Name: name("x"), Concurrency: &zero},
		{Name: name(strings.Repeat("名", 41))},
	} {
		if _, err := s.CreateAPIInstance(in); err == nil {
			t.Fatalf("accepted %+v", in)
		}
	}
	v, err := s.CreateAPIInstance(APIInstanceInput{Name: name("short"), Key: "abc"})
	if err != nil || v.KeyMasked != "••••" || v.Ready {
		t.Fatalf("short key: %+v %v", v, err)
	}
}
