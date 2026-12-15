package pm_test

import (
	"context"
	"fmt"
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

// A signal that got worse (three tasks the person sent back although no check failed) gets PM's short
// analysis in private chat and a PM card, once.
func TestRetroSignalProposesAndAsks(t *testing.T) {
	st, a := setup(t, retroWriter{})
	for i := 0; i < 3; i++ {
		task, err := st.CreateTask("demo", store.NewTask{Title: fmt.Sprintf("任务 %d", i), Bot: "demo-dev-1"})
		if err != nil {
			t.Fatal(err)
		}
		st.PostMessage("group:demo", "pm", "dispatch", map[string]any{"taskId": task.ID, "note": "被你打回（第 1 次），请重新检查", "rework": true})
	}
	a.RetroPending()
	a.Wait()
	count := func() int {
		ms, _ := st.Messages("pm:demo")
		n := 0
		for _, m := range ms {
			if m.Kind == "decision" && strings.Contains(fmt.Sprint(m.Body["question"]), "要按我上面说的改吗") {
				n++
			}
		}
		return n
	}
	if count() != 1 {
		ms, _ := st.Messages("pm:demo")
		t.Fatalf("one proposal card, got %d in %+v", count(), ms)
	}
	a.RetroPending()
	a.Wait()
	if count() != 1 {
		t.Fatal("asked again")
	}
}
