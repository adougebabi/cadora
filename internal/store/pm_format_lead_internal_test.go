package store

import (
	"strings"
	"testing"
	"unicode/utf8"
)

// A long reply keeps its opening and folds the list into the detail.
func TestFormatPMTextFoldsLongReply(t *testing.T) {
	text := "T-532 的原型有 10 处问题，建议打回出第二版，你点头我就交回去。\n" +
		"1. 手机看板标题被状态 chip 挤成三个字，标题要能换行，不能被被动状态挤掉。\n" +
		"2. 手机看板顶部状态行错位，「验收中 1」掉到第二行。\n" +
		"3. 暗色四层表面一张截图都没有，OKLCH 17/22/27/32% 需要给画面。\n" +
		"4. 只截了 375 和 1280，缺 768。\n" + strings.Repeat("5. 补充说明很长很长。", 10)
	body, detail := FormatPMText(text, "")
	if body != "T-532 的原型有 10 处问题，建议打回出第二版，你点头我就交回去。" {
		t.Fatalf("body: %q", body)
	}
	if !strings.HasPrefix(detail, "1. 手机看板标题") || !strings.Contains(detail, "4. 只截了 375 和 1280") {
		t.Fatalf("detail: %q", detail)
	}
	short := "好，已经交回去了。"
	if b, d := FormatPMText(short, ""); b != short || d != "" {
		t.Fatalf("short reply changed: %q %q", b, d)
	}
	long := strings.Repeat("这是一段没有换行的很长的说明。", 30)
	if b, _ := FormatPMText(long, ""); utf8.RuneCountInString(b) > PMBodyMax {
		t.Fatalf("one long paragraph not cut: %d runes", utf8.RuneCountInString(b))
	}
}

func TestSummarizeVerificationReport(t *testing.T) {
	raw := "验收没有通过，失败的检查：\n" +
		"- c1 未通过：（超过 10m0s 没跑完，已停止）\n```\nInterrupted while running:\n⚠ web/e2e/layout-invariants.test.mjs\n```\n" +
		"- c2 未通过：（超过 10m0s 没跑完，已停止）\n```\nInterrupted while running\n```\n" +
		"- c3 未通过：web/src/pages/task.tsx:47 [web-layout-fix-on-component-constraints] Avoid arbitrary breakpoint utility\n" +
		"web/src/components/knowledge/library.tsx:46 [web-layout-fix-on-component-constraints] Avoid arbitrary breakpoint utility\n" +
		"web/src/components/knowledge/library.tsx:49 [web-layout-fix-on-component-constraints] Avoid arbitrary breakpoint utility\n" +
		"- regress-C1 未通过：C1 的回归测试在改动前的代码上也能通过"

	got := summarizeVerificationReport(raw)
	for _, want := range []string{
		"- c1 未通过：（超过 10m0s 没跑完，已停止）",
		"- c2 未通过：（超过 10m0s 没跑完，已停止）",
		"- c3 未通过：web/src/pages/task.tsx:47",
		"（共 3 处）",
		"- regress-C1 未通过：",
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in:\n%s", want, got)
		}
	}
	if strings.Contains(got, "Interrupted while running") || strings.Contains(got, "library.tsx:49") {
		t.Fatalf("raw logs leaked into summary:\n%s", got)
	}
}
