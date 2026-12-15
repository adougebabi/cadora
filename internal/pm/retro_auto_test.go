package pm_test

import (
	"context"
	"strings"
	"testing"

	"cadora/internal/provider"
	"cadora/internal/store"
)

type retroWriter struct{}

func (retroWriter) Name() string { return "retro-writer" }
func (retroWriter) Chat(context.Context, provider.Request) (provider.Response, error) {
	return provider.Response{Message: provider.Message{Role: "assistant", Content: "头像这件事返工了三次，问题在于照着 GIF 手写 SVG 超出了 bot 的能力。"}}, nil
}

// A due hotspot gets PM's write-up in private chat followed by the continue/stop card; a quiet week gets
// one template line. Neither repeats on the next check.
func TestRetroPendingWritesHotspotAndQuietWeek(t *testing.T) {
	st, a := setup(t, retroWriter{})
	task, err := st.CreateTask("demo", store.NewTask{Title: "头像动效", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < store.RetroReworkHot; i++ {
		st.PostMessage("group:demo", "pm", "dispatch", map[string]any{"taskId": task.ID, "note": "被你打回（第 1 次），请重新检查", "rework": true})
	}
	a.RetroPending()
	a.Wait()
	ms, _ := st.Messages("pm:demo")
	var quiet, writeUp, card bool
	for _, m := range ms {
		text, _ := m.Body["text"].(string)
		switch {
		case m.Kind == "decision" && strings.Contains(m.Body["question"].(string), "按我上面说的做法继续"):
			card = true
		case strings.Contains(text, "超出了 bot 的能力"):
			writeUp = true
		case strings.Contains(text, "上周") && store.IsSystemNotice(m):
			quiet = true
		}
	}
	if !quiet || !writeUp || !card {
		t.Fatalf("quiet=%v writeUp=%v card=%v in %+v", quiet, writeUp, card, ms)
	}
	a.RetroPending()
	a.Wait()
	if again, _ := st.Messages("pm:demo"); len(again) != len(ms) {
		t.Fatalf("repeated: %d → %d messages", len(ms), len(again))
	}
}
