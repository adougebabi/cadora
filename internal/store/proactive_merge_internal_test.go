package store

import (
	"database/sql"
	"strings"
	"testing"
	"time"
)

func proactiveFix(t *testing.T) (*Store, *time.Time, func(text, detail string, alert bool)) {
	s, now, _, _ := patrolSetup(t, true, 0)
	post := func(text, detail string, alert bool) {
		t.Helper()
		err := s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
			if alert {
				return postPMAlert(tx, now.UnixMilli(), "demo", chatLine{Text: text, Detail: detail})
			}
			return postPMProactive(tx, now.UnixMilli(), "demo", text, detail, "")
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	return s, now, post
}

func convTexts(t *testing.T, s *Store, conv string) []string {
	t.Helper()
	ms, err := s.Messages(conv)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, m := range ms {
		text, _ := m.Body["text"].(string)
		out = append(out, text)
	}
	return out
}

// Two informational updates a few minutes apart share one message in both chats: the newest sentence on
// top, the earlier one (with its own detail) folded under it.
func TestProactiveUpdatesMergeWithinWindow(t *testing.T) {
	s, now, post := proactiveFix(t)
	post("手头这批 2 个任务我都合并完了。", "这批已合并的任务：\n- T-1 a\n- T-2 b", false)
	*now = now.Add(3 * time.Minute)
	post("我查到 1 个任务的依赖对不上，已经改好。", "- T-3：依赖改成 T-1", false)
	for _, conv := range []string{"group:demo", "pm:demo"} {
		ms, _ := s.Messages(conv)
		if len(ms) != 1 {
			t.Fatalf("%s: want one message, got %d", conv, len(ms))
		}
		text, _ := ms[0].Body["text"].(string)
		detail, _ := ms[0].Body["detail"].(string)
		if !strings.Contains(text, "依赖对不上") || !strings.Contains(detail, "合并完了") || !strings.Contains(detail, "T-2 b") || !strings.Contains(detail, "T-3：依赖改成 T-1") {
			t.Fatalf("%s merged = %q / %q", conv, text, detail)
		}
		if ms[0].At != now.UnixMilli() {
			t.Fatalf("%s: a merged update moves to the time of its newest part", conv)
		}
	}
	if ms, _ := s.Messages("pm:demo"); !IsSystemNotice(ms[0]) {
		t.Fatal("still a system notice in PM chat")
	}
}

func TestProactiveUpdatesStaySeparate(t *testing.T) {
	t.Run("after the window", func(t *testing.T) {
		s, now, post := proactiveFix(t)
		post("第一件。", "", false)
		*now = now.Add(ProactiveMergeWindow + time.Second)
		post("第二件。", "", false)
		if got := convTexts(t, s, "pm:demo"); len(got) != 2 {
			t.Fatalf("got %q", got)
		}
	})
	t.Run("alerts and their recovery", func(t *testing.T) {
		s, _, post := proactiveFix(t)
		post("合并完了。", "", false)
		post("派工停了。", "", true)
		post("派工恢复了。", "", false)
		if got := convTexts(t, s, "group:demo"); len(got) != 3 {
			t.Fatalf("an alert never merges, nor is merged into: %q", got)
		}
	})
	t.Run("someone spoke in between", func(t *testing.T) {
		s, _, post := proactiveFix(t)
		post("第一件。", "", false)
		if _, err := s.PostUserMessage("pm:demo", "好的", ""); err != nil {
			t.Fatal(err)
		}
		post("第二件。", "", false)
		if got := convTexts(t, s, "pm:demo"); len(got) != 3 {
			t.Fatalf("got %q", got)
		}
		if got := convTexts(t, s, "group:demo"); len(got) != 1 {
			t.Fatalf("the group chat had nothing in between: %q", got)
		}
	})
	t.Run("a busy stretch still shows progress", func(t *testing.T) {
		s, now, post := proactiveFix(t)
		for i := 0; i < proactiveMergeMax+1; i++ {
			post("又一件。", "", false)
			*now = now.Add(time.Minute)
		}
		if got := convTexts(t, s, "pm:demo"); len(got) != 2 {
			t.Fatalf("want a new message after %d merged, got %d", proactiveMergeMax, len(got))
		}
	})
}
