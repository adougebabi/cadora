package pm

import (
	"fmt"
	"regexp"
	"strings"
)

// Criteria lint (2026-12-21): verification kept failing on criteria nobody could meet — an exact pixel size
// the layout cannot hold on every width, copy the person never asked for — and at the rework cap he could
// only skip them. create_tasks and propose_tasks refuse such criteria unless criteria_ok says why they must
// be exact:
//   - a size in the expectation ("应……") written as an exact value (「宽 120px」「= 44px」), not a constraint
//     (≥, ≤, 不超过, 不溢出, 一致 …); the viewport in the condition (「当屏幕 390px 宽时」) is fine;
//   - exact copy in quotes that appears neither in his recent messages nor in the task's brief.

var pxValue = regexp.MustCompile(`\d+(\.\d+)?\s*(px|PX|像素)`)

// sizeConstraint words make a pixel value a bound instead of an exact size.
var sizeConstraint = []string{"≥", "≤", ">", "<", "不小于", "不大于", "不超过", "不低于", "不少于", "不多于", "至少", "最多", "最少", "最大", "最小",
	"以上", "以下", "以内", "之内", "之间", "范围", "~", "～", "不溢出", "不超出", "随", "自适应"}

var quoted = regexp.MustCompile(`「([^」]+)」|“([^”]+)”|"([^"]+)"`)

// copyWords mark a criterion that pins displayed text.
var copyWords = []string{"文案", "文字", "显示", "提示", "标题", "写着", "按钮", "标签", "占位", "内容为", "内容是"}

// expectation is the part of "当……时，应……" after 应 (the whole text when there is none).
func expectation(c string) string {
	if i := strings.Index(c, "应"); i >= 0 {
		return c[i:]
	}
	return c
}

// lintCriterion lists what makes one criterion unverifiable; sources is text the copy may come from.
func lintCriterion(c, sources string) []string {
	exp := expectation(c)
	var out []string
	if pxValue.MatchString(exp) && !containsAny(exp, sizeConstraint) {
		out = append(out, "把尺寸写死成了一个值（"+pxValue.FindString(exp)+"），换个宽度、字体或内容就过不了：写成约束，比如「≥ 44px」「不溢出容器」「和 X 页一致」")
	}
	if containsAny(c, copyWords) {
		for _, m := range quoted.FindAllStringSubmatch(exp, -1) {
			text := strings.TrimSpace(m[1] + m[2] + m[3])
			if len([]rune(text)) < 2 || strings.ContainsAny(text, "./#=_:$") || strings.Contains(sources, text) {
				continue
			}
			out = append(out, "要求精确文案「"+text+"」，但他的消息和 brief 里都没有这句：他说过的原话才写成精确文案，否则写成「有……的提示」这类能判断的说法")
		}
	}
	return out
}

func containsAny(s string, words []string) bool {
	for _, w := range words {
		if strings.Contains(s, w) {
			return true
		}
	}
	return false
}

// criteriaLintError refuses a batch with unverifiable criteria unless reason (criteria_ok) explains them.
// titles, briefs and criteria are per task; said is his recent messages.
func criteriaLintError(titles, briefs []string, criteria [][]string, said, reason string) error {
	if strings.TrimSpace(reason) != "" {
		return nil
	}
	var lines []string
	for i, cs := range criteria {
		for k, c := range cs {
			for _, p := range lintCriterion(c, said+"\n"+briefs[i]) {
				lines = append(lines, fmt.Sprintf("「%s」第 %d 条：%s", titles[i], k+1, p))
			}
		}
	}
	if len(lines) == 0 {
		return nil
	}
	return fmt.Errorf("有验收标准没法稳定通过，没有建：\n%s\n改好再建。确实必须精确（他明确要求的尺寸或原话）时，在顶层 criteria_ok 里写明依据", strings.Join(lines, "\n"))
}

// recentSaid is the text of his recent messages in this conversation, where exact copy may come from.
func (t *tools) recentSaid() string {
	conv := t.conversation()
	if conv == "" {
		return ""
	}
	msgs, err := t.st.RecentMessages(conv, 30)
	if err != nil {
		return ""
	}
	var b strings.Builder
	for _, m := range msgs {
		if m.Author == "user" {
			b.WriteString(chatText(m) + "\n")
		}
	}
	return b.String()
}
