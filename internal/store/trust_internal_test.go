package store

import (
	"database/sql"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
)

func TestTrustDial(t *testing.T) {
	s, now, _, _ := patrolSetup(t, true, 0)
	checked := []model.Criterion{{ID: "C1", Text: "a", Status: "pass", Proof: "check"}}
	done := func(label, size string, crit []model.Criterion, at int64) string {
		t.Helper()
		task, err := s.CreateTask("demo", NewTask{Title: "任务", Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.db.Exec("UPDATE tasks SET state='done', labels=?, size=?, criteria=?, updated=? WHERE id=?",
			encodeJSON([]string{label}), size, encodeJSON(crit), at, task.ID); err != nil {
			t.Fatal(err)
		}
		return task.ID
	}
	sweep := func() []model.Decision {
		t.Helper()
		if err := s.write(nil, func(tx *sql.Tx) error { return s.trustCheck(tx, now.UnixMilli()) }); err != nil {
			t.Fatal(err)
		}
		var out []model.Decision
		all, _ := s.Decisions("open")
		for _, d := range all {
			if d.Kind == decisionTrust {
				out = append(out, d)
			}
		}
		return out
	}
	base := now.UnixMilli() - 1000000
	for i := 0; i < TrustRecord-1; i++ {
		done("bug", "small", checked, base+int64(i))
	}
	// One AI-only pass among an otherwise clean record keeps "优化 · 小" from being proposed.
	for i := 0; i < TrustRecord; i++ {
		c := checked
		if i == 3 {
			c = []model.Criterion{{ID: "C1", Text: "a", Status: "pass", Proof: "ai"}}
		}
		done("优化", "small", c, base+int64(i))
	}
	if got := sweep(); len(got) != 0 {
		t.Fatalf("nothing has a full clean record yet: %+v", got)
	}
	done("bug", "small", checked, base+100)
	got := sweep()
	if len(got) != 1 || !strings.Contains(got[0].Question, "「bug · 小」最近 10 个") {
		t.Fatalf("trust proposal: %+v", got)
	}
	if again := sweep(); len(again) != 1 {
		t.Fatalf("asked twice: %+v", again)
	}

	if _, err := s.Decide(got[0].ID, TrustOptYes); err != nil {
		t.Fatal(err)
	}
	p, _ := s.Project("demo")
	if !slicesEqual(p.Settings.TrustedCategories, []string{"bug/small"}) {
		t.Fatalf("trusted: %+v", p.Settings.TrustedCategories)
	}

	task := &model.Task{Labels: []string{"bug"}, Size: "small"}
	full := flow.Verdict{Passed: true, Criteria: checked}
	aiOnly := flow.Verdict{Passed: true, Criteria: []model.Criterion{{ID: "C1", Status: "pass", Proof: "ai"}}}
	other := &model.Task{Labels: []string{"新功能"}, Size: "small"}
	if !trustedMerge(p.Settings, task, full) || trustedMerge(p.Settings, task, aiOnly) || trustedMerge(p.Settings, other, full) {
		t.Fatal("trusted merge: only a trusted category with every criterion machine-checked")
	}

	// He sends a bug · small task back: the category waits for him again and PM says so.
	live, _ := s.CreateTask("demo", NewTask{Title: "又一个 bug", Bot: "demo-dev-1", Labels: []string{"bug"}, Size: "small"})
	s.db.Exec("UPDATE tasks SET state='awaiting_merge' WHERE id=?", live.ID)
	if _, err := s.TaskAction(live.ID, "back"); err != nil {
		t.Fatal(err)
	}
	p, _ = s.Project("demo")
	if len(p.Settings.TrustedCategories) != 0 || p.Settings.TrustRevoked["bug/small"] == 0 {
		t.Fatalf("not revoked: %+v", p.Settings)
	}
	ms, _ := s.Messages("pm:demo")
	var said bool
	for _, m := range ms {
		said = said || strings.Contains(encodeJSON(m.Body), "「bug · 小」这类任务恢复成等你合并")
	}
	if !said {
		t.Fatal("PM does not say the category was revoked")
	}
	// The old clean record no longer counts.
	if got := sweep(); len(got) != 0 {
		t.Fatalf("proposed again from the record before the revoke: %+v", got)
	}
}

func slicesEqual(a, b []string) bool { return strings.Join(a, ",") == strings.Join(b, ",") }
