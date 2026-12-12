package store

import (
	"fmt"
	"strings"
	"testing"
)

// History written before speakers existed still reads: the speaker comes from the author (system lines
// are PM's), refs from the text, and nothing fails on bodies that lack the new fields.
func TestOldGroupMessagesStillRead(t *testing.T) {
	s, _ := schedSetup(t)
	for i, raw := range []struct{ author, kind, body string }{
		{"system", "event", `{"text":"T-49 已合并到 dev（b30fe2d）"}`},
		{"system", "event", `{"text":"你选择了「重试」：T-73 合并没有完成","handoff":"x"}`},
		{"bot:gone-bot", "result", `{"taskId":"T-5","headline":"已提交 1 个文件","commit":{"sha":"abcdef1234567","url":"https://github.com/o/r/commit/abcdef1234567"}}`},
		{"user", "text", `{"text":"看下 https://github.com/o/r/pull/12","to":"demo-dev-1"}`},
		{"pm", "dispatch", `{"to":"demo-dev-1","taskId":"T-6","title":"x","note":"","criteria":0}`},
		{"system", "event", `not json`},
	} {
		if _, err := s.db.Exec("INSERT INTO messages(id,conversation_id,author,kind,at,body) VALUES(?,?,?,?,?,?)", fmt.Sprintf("old%d", i), "group:demo", raw.author, raw.kind, int64(i), raw.body); err != nil {
			t.Fatal(err)
		}
	}
	msgs, err := s.Messages("group:demo")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, m := range msgs {
		sp, _ := m.Body["speaker"].(map[string]any)
		if sp == nil || sp["name"] == "" {
			t.Fatalf("%s has no speaker: %+v", m.ID, m.Body)
		}
		got[m.ID] = fmt.Sprint(sp["role"], " ", m.Body["refs"], " ", m.Body["mentions"])
	}
	for id, want := range map[string][]string{
		"old0": {"pm ", "T-49", "b30fe2d"},
		"old2": {"commit", "abcdef1", "T-5"},
		"old3": {"pr", "#12", "demo-dev-1"},
		"old4": {"T-6", "demo-dev-1"},
	} {
		for _, w := range want {
			if !strings.Contains(got[id], w) {
				t.Fatalf("%s = %q, want %q", id, got[id], w)
			}
		}
	}
}
