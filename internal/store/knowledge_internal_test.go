package store

import (
	"strings"
	"testing"
	"testing/fstest"

	"cadora/internal/knowledge"
)

func TestKnowledgeSection(t *testing.T) {
	fsys := fstest.MapFS{
		".cadora/rules/a.md":   {Data: []byte("# 规则甲\n\n不要用 alert。")},
		".cadora/specs/api.md": {Data: []byte("---\npaths: [server/]\n---\n# 接口\n\n返回 JSON。")},
		".cadora/specs/all.md": {Data: []byte("# 通用\n\n用中文提交信息。")},
		".cadora/design/ui.md": {Data: []byte("# 设计规范\n\n主色是靛蓝。")},
		".cadora/specs/old.md": {Data: []byte("---\nsuperseded_by: spec/all\n---\n# 旧\n\n作废。")},
	}
	b, err := knowledge.LoadFS(fsys)
	if err != nil {
		t.Fatal(err)
	}
	dev := knowledgeSection(b, []string{"web/"}, false)
	for _, want := range []string{"不要用 alert", "用中文提交信息", "主色是靛蓝"} {
		if !strings.Contains(dev, want) {
			t.Errorf("dev section misses %q:\n%s", want, dev)
		}
	}
	if strings.Contains(dev, "返回 JSON") || strings.Contains(dev, "作废") {
		t.Errorf("dev section has unrelated or superseded specs:\n%s", dev)
	}
	if server := knowledgeSection(b, []string{"server/main.go"}, false); !strings.Contains(server, "返回 JSON") {
		t.Errorf("matching spec missing:\n%s", server)
	}
	if strings.Index(dev, "不要用 alert") > strings.Index(dev, "用中文提交信息") {
		t.Error("rules come first")
	}
}

func TestDesignNotesProposal(t *testing.T) {
	notes := "按卡片列表做。\n\n## 设计规范更新\n- 卡片圆角 12px\n- 主按钮在右下\n\n## 其他\n无"
	got := designNotesProposal(notes)
	if got != "- 卡片圆角 12px\n- 主按钮在右下" {
		t.Fatalf("got %q", got)
	}
	if designNotesProposal("只有思路") != "" {
		t.Fatal("no section, no proposal")
	}
}
