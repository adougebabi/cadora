package pm

import (
	"strings"
	"testing"

	"cadora/internal/store"
)

// PM may send back only after he agreed; then the notes go through (the store side is tested in store).
func TestSendBackNeedsHisAgreement(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	task, err := st.CreateTask("demo", store.NewTask{Title: "看板标题", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	notes := []map[string]any{{"category": "visual", "text": "标题被挤成三个字"}}
	if res := call(t, tl, "send_back", map[string]any{"id": task.ID, "notes": notes}); !strings.Contains(res["error"].(string), "他同意") {
		t.Fatalf("send_back without his agreement: %v", res)
	}
	// Agreed, but the task is not waiting for review: the store refuses with the state.
	if res := call(t, tl, "send_back", map[string]any{"id": task.ID, "notes": notes, "agreed": "提回去"}); res["error"] == nil {
		t.Fatalf("a task not under review cannot be sent back: %v", res)
	}
}
