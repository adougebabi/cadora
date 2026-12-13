package pm

import (
	"strings"
	"testing"

	"cadora/internal/provider"
)

// The flow's own status lines in PM chat must not push the person's words out of PM's window: they are
// left out of the history and shown once, deduplicated, in the turn state.
func TestSystemNoticesStayOutOfHistory(t *testing.T) {
	st, _ := opsSetup(t)
	a := New(st, provider.Mock{})
	if _, err := st.PostUserMessage("pm:demo", "手机版返工，先出原型给我确认", ""); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20; i++ {
		text := "我这边派工停了，原因是T-208 还没开工"
		if i%2 == 1 {
			text = "我确认队列恢复了，T-207 已经跑起来了。"
		}
		if _, err := st.PostMessage("pm:demo", "pm", "text", map[string]any{"text": text, "system": true}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := st.PostUserMessage("pm:demo", "那 T-199 可以取消吗", ""); err != nil {
		t.Fatal(err)
	}
	msgs := buildContext(t, a)
	var history, state string
	for _, m := range msgs {
		switch {
		case m.Role == "system" && strings.HasPrefix(m.Content, "## 进行中的任务"):
			state = m.Content
		case m.Role != "system":
			history += m.Content + "\n"
		}
	}
	if !strings.Contains(history, "手机版返工") || !strings.Contains(history, "T-199") {
		t.Fatalf("the person's messages fell out of the window:\n%s", history)
	}
	if strings.Contains(history, "派工停了") || strings.Contains(history, "恢复了") {
		t.Fatalf("system notices leaked into the history:\n%s", history)
	}
	if strings.Count(state, "派工停了") != 1 || strings.Count(state, "恢复了") != 1 {
		t.Fatalf("state should list each distinct notice once:\n%s", state)
	}
	n, _, err := st.UnsummarizedCount("demo")
	if err != nil || n != 2 {
		t.Fatalf("unsummarized count = %d, %v; want only the 2 messages of the person", n, err)
	}
}
