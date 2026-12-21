package pm

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// With the gate on, a new prototype is held from him; PM reviews it, and a version PM sends back goes back
// to the design bot without a card, an inbox item or a line in his chat.
func TestPMSendsBackHeldPrototypeWithoutHim(t *testing.T) {
	st, sp := opsSetup(t)
	st.PMGatesPrototypes = true
	req, _ := st.PostUserMessage("pm:demo", "手机版返工，先出原型给我确认", "")
	tl := toolset(st, "demo", req.ID)
	tl.conv = "pm:demo"
	if out := call(t, tl, "propose_tasks", map[string]any{"summary": "先出原型再开发", "tasks": []map[string]any{
		{"title": "手机版返工", "criteria": []string{"当屏幕 390px 宽时，应和效果图一致"}, "design": true},
	}}); out["error"] != nil {
		t.Fatalf("propose: %v", out)
	}
	click, _ := st.PostUserMessage("pm:demo", "我选「按这个建」", "")
	tl2 := toolset(st, "demo", click.ID)
	tl2.conv = "pm:demo"
	if out, _ := tl2.run("confirm_draft", "{}"); strings.Contains(out, `"error"`) {
		t.Fatalf("confirm: %s", out)
	}
	spec, err := st.NextRun(sp)
	if err != nil || spec == nil || spec.Kind != "design" {
		t.Fatalf("design run: %+v %v", spec, err)
	}
	html, _ := st.AddArtifact(sp, spec.RunID, "index.html", []byte("<html></html>"))
	shot, _ := st.AddArtifact(sp, spec.RunID, "home-375.png", tinyPNG)
	if err := st.FinishRun(sp, spec.RunID, store.RunResult{Outcome: "succeeded", Summary: "第一版", PrototypeArtifact: html,
		Screenshots: []model.Screenshot{{Name: "home", Viewport: 375, ArtifactID: shot}}}); err != nil {
		t.Fatal(err)
	}
	design, err := st.Task(spec.TaskID)
	if err != nil || design.State != "awaiting_approval" {
		t.Fatalf("design task: %+v %v", design, err)
	}
	if st.PrototypeGate(design.PrototypeID) != "pending" || cards(t, st) != 0 {
		t.Fatalf("prototype not held: gate %q, cards %d", st.PrototypeGate(design.PrototypeID), cards(t, st))
	}
	reps, _ := st.PendingReports()
	var rep *store.Report
	for i := range reps {
		if strings.HasPrefix(reps[i].Key, "prototype:") {
			rep = &reps[i]
		}
	}
	if rep == nil {
		t.Fatalf("held prototype not reported to PM: %+v", reps)
	}
	before := pmChatTexts(t, st)

	round := 0
	a := New(st, gateModel{call: func(req provider.Request) provider.Response {
		round++
		if round == 1 {
			args, _ := json.Marshal(map[string]any{"id": design.ID, "verdict": "back", "summary": "建议打回：和效果图对不上",
				"notes": []map[string]any{{"category": "visual", "text": "卡片间距和效果图不一致，改成 12px 以上"}}})
			return provider.Response{Message: provider.Message{ToolCalls: []provider.ToolCall{{
				ID: "r1", Type: "function", Function: provider.FunctionCall{Name: "review_prototype", Arguments: string(args)}}}}}
		}
		return provider.Response{Message: provider.Message{Content: "SKIP"}}
	}})
	a.Log = log.New(io.Discard, "", 0)
	if err := a.reportTurn(context.Background(), "demo", rep); err != nil {
		t.Fatal(err)
	}
	got, _ := st.Task(design.ID)
	if got.State != "ready" || st.PrototypeGate(design.PrototypeID) != "auto_back" {
		t.Fatalf("not sent back: state %s gate %q", got.State, st.PrototypeGate(design.PrototypeID))
	}
	if cards(t, st) != 0 {
		t.Fatal("a card reached him for a version PM sent back")
	}
	if after := pmChatTexts(t, st); after != before {
		t.Fatalf("his chat changed:\n%s", strings.TrimPrefix(after, before))
	}
}

// gateModel answers each call with call(req).
type gateModel struct {
	provider.Mock
	call func(provider.Request) provider.Response
}

func (p gateModel) Chat(_ context.Context, req provider.Request) (provider.Response, error) {
	return p.call(req), nil
}

func cards(t *testing.T, st *store.Store) int {
	t.Helper()
	n := 0
	for _, conv := range []string{"pm:demo", "group:demo"} {
		msgs, err := st.Messages(conv)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range msgs {
			if m.Kind == "prototype" {
				n++
			}
		}
	}
	return n
}

func pmChatTexts(t *testing.T, st *store.Store) string {
	t.Helper()
	msgs, err := st.Messages("pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	var b strings.Builder
	for _, m := range msgs {
		if m.Author == "pm" {
			s, _ := m.Body["text"].(string)
			b.WriteString(m.Kind + ":" + s + "\n")
		}
	}
	return b.String()
}
