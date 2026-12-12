package pm

import (
	"context"
	"errors"
	"io"
	"log"
	"strings"
	"sync/atomic"
	"testing"

	"cadora/internal/provider"
	"cadora/internal/store"
)

// scripted is a model that answers every call with the same text and usage, or fails.
type scripted struct {
	name  string
	reply string
	fail  bool
	calls atomic.Int32
}

func (s *scripted) Name() string { return s.name }
func (s *scripted) Chat(context.Context, provider.Request) (provider.Response, error) {
	s.calls.Add(1)
	if s.fail {
		return provider.Response{}, errors.New("helper down")
	}
	return provider.Response{Message: provider.Message{Role: "assistant", Content: s.reply}, Usage: provider.Usage{PromptTokens: 7, CompletionTokens: 3}}, nil
}

func helperSetup(t *testing.T, pmModel provider.Provider, assist provider.Provider) (*store.Store, *Agent) {
	t.Helper()
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	st.DataDir = t.TempDir()
	if _, err := st.CreateProject("demo", "Demo", "file:///none.git", "main"); err != nil {
		t.Fatal(err)
	}
	a := New(st, pmModel)
	a.Log = log.New(io.Discard, "", 0)
	a.Assist = provider.NewSwitch(assist)
	return st, a
}

func fillChat(t *testing.T, st *store.Store) {
	t.Helper()
	for i := 0; i < SummarizeAfter; i++ {
		if _, err := st.PostUserMessage("pm:demo", "想把登录页改成深色 "+string(rune('a'+i%26)), ""); err != nil {
			t.Fatal(err)
		}
	}
}

const report = "验收结果\n- C1 通过\n- C2 未通过：按钮没出现\n- C3 未通过：颜色不对"

// C1 + C4: with a helper set, summaries and explanations go to it, and its usage is booked as 'assist'.
func TestHelperModelDoesSummaryAndExplanation(t *testing.T) {
	pmModel := &scripted{name: "pm-big", reply: "PM 写的"}
	helper := &scripted{name: "helper-small", reply: "他在意深色主题。"}
	st, a := helperSetup(t, pmModel, helper)
	fillChat(t, st)

	a.maybeSummarize(context.Background(), "demo")
	if s, _ := st.PMState("demo"); s.Summary != "他在意深色主题。" {
		t.Fatalf("summary = %q", s.Summary)
	}
	helper.reply = "按钮没出现，用户点不到入口。"
	if got := a.ExplainFailure("demo", report); got != helper.reply {
		t.Fatalf("explanation = %q", got)
	}
	if helper.calls.Load() != 2 || pmModel.calls.Load() != 0 {
		t.Fatalf("helper calls %d, PM calls %d", helper.calls.Load(), pmModel.calls.Load())
	}
	sp, _ := st.SpendToday("demo")
	if sp.AssistTokens != 2*10 || sp.PMTokens != 0 {
		t.Fatalf("helper usage must be booked apart from PM's: %+v", sp)
	}
}

// C2: without a helper, PM's model does the work as before (its usage stays 'pm').
func TestNoHelperFallsBackToPMModel(t *testing.T) {
	pmModel := &scripted{name: "pm-big", reply: "他在意深色主题。"}
	st, a := helperSetup(t, pmModel, nil)
	fillChat(t, st)

	a.maybeSummarize(context.Background(), "demo")
	if s, _ := st.PMState("demo"); s.Summary != "他在意深色主题。" {
		t.Fatalf("summary = %q", s.Summary)
	}
	if got := a.ExplainFailure("demo", report); got != "他在意深色主题。" {
		t.Fatalf("explanation = %q", got)
	}
	if pmModel.calls.Load() != 2 {
		t.Fatalf("PM calls = %d", pmModel.calls.Load())
	}
	if sp, _ := st.SpendToday("demo"); sp.AssistTokens != 0 || sp.PMTokens != 2*10 {
		t.Fatalf("usage = %+v", sp)
	}

	// Not wired at all (nil Switch) behaves the same.
	a.Assist = nil
	if got := a.ExplainFailure("demo", report); got != "他在意深色主题。" {
		t.Fatalf("explanation = %q", got)
	}
}

// C3: a failing helper is not retried on PM; the existing fallbacks take over.
func TestHelperDownUsesExistingFallbacks(t *testing.T) {
	pmModel := &scripted{name: "pm-big", reply: "PM 写的"}
	helper := &scripted{name: "helper-small", fail: true}
	st, a := helperSetup(t, pmModel, helper)
	fillChat(t, st)

	a.maybeSummarize(context.Background(), "demo")
	s, _ := st.PMState("demo")
	if !strings.HasPrefix(s.Summary, "他最近说过：\n- 想把登录页改成深色") {
		t.Fatalf("summary = %q", s.Summary)
	}
	if got := a.ExplainFailure("demo", report); got != "C2 未通过：按钮没出现" {
		t.Fatalf("explanation = %q", got)
	}
	if pmModel.calls.Load() != 0 {
		t.Fatal("a failed helper call must not fall through to PM's model")
	}
	if sp, _ := st.SpendToday("demo"); sp.AssistTokens != 0 || sp.PMTokens != 0 {
		t.Fatalf("failed calls book nothing: %+v", sp)
	}
}
