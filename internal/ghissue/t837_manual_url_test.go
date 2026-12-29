package ghissue

import (
	"net/url"
	"strings"
	"testing"
	"unicode/utf8"
)

func t837Body(t *testing.T, link string) string {
	t.Helper()
	u, err := url.Parse(link)
	if err != nil {
		t.Fatal(err)
	}
	return u.Query().Get("body")
}

func TestManualURLTruncatesChinese(t *testing.T) {
	const marker = "<!-- cadora-issue:CI-1 -->"
	// Every offset of the cut within a character is covered by shifting the text a byte at a time.
	for shift := range 10 {
		content := strings.Repeat("a", shift) + strings.Repeat("正文", 3000)
		link, truncated := ManualURL("acme/repo", "[缺陷] 标题", content+"\n\n反馈编号：CI-1\n"+marker, nil)
		if !truncated || len(link) > 8000 || len(link) < 7900 {
			t.Fatalf("shift %d: truncated=%v len=%d", shift, truncated, len(link))
		}
		body := t837Body(t, link)
		kept, ok := strings.CutSuffix(body, "\n\n（内容过长已截断，请从 Cadora 复制全文粘贴）\n"+marker)
		if !ok || !utf8.ValidString(body) || !strings.HasPrefix(content, kept) {
			t.Fatalf("shift %d: body ends with %q", shift, body[max(0, len(body)-200):])
		}
	}
}

func TestManualURLKeepsShortBody(t *testing.T) {
	const body = "正文\n<!-- cadora-issue:CI-1 -->"
	link, truncated := ManualURL("acme/repo", "标题", body, nil)
	if truncated || t837Body(t, link) != body || strings.Contains(link, "labels") {
		t.Fatalf("%v %s", truncated, link)
	}
}

func TestManualURLOversizedTitle(t *testing.T) {
	link, truncated := ManualURL("acme/repo", strings.Repeat("标题", 3000), "正文<!-- m -->", nil)
	if !truncated || len(link) > 8000 || !strings.HasSuffix(t837Body(t, link), "<!-- m -->") {
		t.Fatalf("%v len=%d", truncated, len(link))
	}
}
