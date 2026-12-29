package pm_test

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/store"
)

// cadora: T-833 C1
//
// 「按我上面说的做法继续吗」 only makes sense with what PM said above: the inbox item of a retrospective's
// card carries that write-up along with the question and the options.
func TestInboxRetroDecisionCarriesWriteUp(t *testing.T) {
	st, a := setup(t, retroWriter{})
	task, err := st.CreateTask("demo", store.NewTask{Title: "头像动效", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < store.RetroReworkHot; i++ {
		if _, err := st.PostMessage("group:demo", "pm", "dispatch", map[string]any{"taskId": task.ID, "note": "被你打回（第 1 次），请重新检查", "rework": true}); err != nil {
			t.Fatal(err)
		}
	}
	a.RetroPending()
	a.Wait()
	// Later chat must not be taken for the write-up.
	if _, err := st.PostMessage("pm:demo", "pm", "text", map[string]any{"text": "另一件事"}); err != nil {
		t.Fatal(err)
	}
	items, err := st.InboxFor("demo")
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(items)
	var got []struct {
		Title    string
		Decision struct {
			Context string
			Options []struct{ Label, Detail string }
		}
	}
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	for _, it := range got {
		if !strings.Contains(it.Title, "按我上面说的做法继续") {
			continue
		}
		if !strings.Contains(it.Decision.Context, "超出了 bot 的能力") || strings.Contains(it.Decision.Context, "另一件事") {
			t.Fatalf("context = %q", it.Decision.Context)
		}
		if len(it.Decision.Options) != 2 || it.Decision.Options[0].Detail == "" {
			t.Fatalf("options = %+v", it.Decision.Options)
		}
		return
	}
	t.Fatalf("no retrospective card in the inbox: %s", raw)
}
