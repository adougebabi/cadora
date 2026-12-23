package store

import (
	"strings"
	"testing"
)

// cadora: T-756 C4
// Another project's task names are taken out of a reply whatever their length, without a number next to
// them; this project's own titles and ordinary words that merely contain a short name are kept.
func TestForeignRefsScrubShortNames(t *testing.T) {
	s, _ := schedSetup(t)
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	var bot string
	bots, _ := s.Bots("other")
	for _, b := range bots {
		if b.Role == "dev" {
			bot = b.ID
		}
	}
	for _, title := range []string{"修页面", "UI", "登录"} {
		if _, err := s.CreateTask("other", NewTask{Title: title, Bot: bot}); err != nil {
			t.Fatal(err)
		}
	}
	own, err := s.CreateTask("demo", NewTask{Title: "修页面布局", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	refs, err := s.ForeignRefs("demo")
	if err != nil {
		t.Fatal(err)
	}
	cases := map[string]string{
		"修页面还在跑":                      "其他项目的任务还在跑",
		"UI 那个任务做完了":                  "其他项目的任务 那个任务做完了",
		"登录已经合并":                      "其他项目的任务已经合并",
		own.ID + " 修页面布局在排队，build 正常": own.ID + " 修页面布局在排队，build 正常",
	}
	for in, want := range cases {
		if got := refs.Scrub(in); got != want {
			t.Errorf("Scrub(%q) = %q, want %q", in, got, want)
		}
	}
	if got := refs.Scrub("修页面和修页面布局"); strings.Contains(got, "修页面和") || !strings.Contains(got, "修页面布局") {
		t.Errorf("mixed = %q", got)
	}
}
