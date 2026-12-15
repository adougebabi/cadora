package store

import (
	"strings"
	"testing"
)

// C3: a failed investigation keeps one short reason, not the bot's whole write-up.
func TestShortReason(t *testing.T) {
	long := "没有写出 report.json\n\n" + strings.Repeat("结论很长。", 200)
	if got := shortReason(long, "x"); got != "没有写出 report.json" {
		t.Fatalf("got %q", got)
	}
	if got := shortReason("  \n", "没有交回 report.json"); got != "没有交回 report.json" {
		t.Fatalf("got %q", got)
	}
	if got := shortReason(strings.Repeat("长", 500), "x"); len([]rune(got)) > 121 {
		t.Fatalf("not cut: %d", len([]rune(got)))
	}
}
