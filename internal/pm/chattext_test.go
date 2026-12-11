package pm

import (
	"testing"

	"cadora/internal/model"
)

func TestDecisionChatTextNamesTheChoice(t *testing.T) {
	m := model.Message{Kind: "decision", Body: map[string]any{
		"question": "两个槽为什么只跑一个？",
		"options":  []any{map[string]any{"id": "o1", "label": "建任务"}, map[string]any{"id": "o2", "label": "只查询"}},
		"chosen":   "o2",
	}}
	want := "[请他决定] 两个槽为什么只跑一个？ 选项：建任务 / 只查询（他已选择「只查询」）"
	if got := chatText(m); got != want {
		t.Fatalf("got %q", got)
	}
}
