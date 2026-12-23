package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
)

// Antigravity drives Google's Antigravity CLI headless: `agy -p <brief> --output-format stream-json`.
//
// Written from the CLI docs (antigravity.google/docs/cli/headless, /reference); NOT YET VERIFIED against a
// real `agy`. The stream is NDJSON: {"event":"init"}, {"event":"step_update", ...} per step transition or
// text delta, and a final {"event":"result","result":{conversation_id, status, response, error, usage}}.
// Runs are unattended, so every tool call is approved (--dangerously-skip-permissions), as with Claude Code.
// The docs do not say how running out of quota is reported: the error text is matched like other engines.
type Antigravity struct{}

func (Antigravity) Info() Info      { return Info{Key: "antigravity", Label: "Antigravity", Binary: "agy"} }
func (Antigravity) Available() bool { return installed("agy") }

func (Antigravity) Args(inv Invocation) []string {
	args := []string{"-p", inv.Prompt, "--output-format", "stream-json", "--dangerously-skip-permissions"}
	if inv.SessionID != "" {
		args = append(args, "--conversation", inv.SessionID)
	}
	if inv.Model != "" {
		args = append(args, "--model", inv.Model) // a slug from `agy models`
	}
	return args
}

func (a Antigravity) Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	if len(inv.Images) > 0 {
		return Result{}, fmt.Errorf("当前 Antigravity 适配器不支持原图输入，请换用支持图片的设计引擎")
	}
	if inv.Steer != nil {
		return runSteerByResume(ctx, inv, events, func(tCtx context.Context, tInv Invocation, onSession func(string)) (Result, error) {
			return a.runTurn(tCtx, tInv, events, onSession)
		})
	}
	return a.runTurn(ctx, inv, events, nil)
}

func (a Antigravity) runTurn(ctx context.Context, inv Invocation, events chan<- Event, onSession func(string)) (Result, error) {
	cmd := exec.Command("agy", a.Args(inv)...)
	cmd.Dir = inv.Dir
	cmd.Env = baseEnv(inv.Env)
	p := &agyParser{events: events, onSession: onSession, text: map[int]*strings.Builder{}}
	tail := &tailBuffer{}
	err := runProcess(ctx, cmd, p.line, tail)
	if p.res.Summary == "" {
		p.res.Summary = shorten(p.lastText, 600)
	}
	if ctx.Err() != nil {
		return p.res, ctx.Err()
	}
	if QuotaText(strings.ToLower(tail.String())) || p.res.QuotaHit {
		if p.res.Quota == nil {
			p.res.Quota = &QuotaReport{Source: "text", Raw: tail.String()}
		}
		p.res.QuotaHit = true
		p.res.OK = false
		return p.res, nil
	}
	if err != nil && !p.sawResult {
		if strings.Contains(strings.ToLower(tail.String()), "authentication required") {
			return p.res, fmt.Errorf("antigravity: not signed in on this machine; run `agy` once and sign in: %s", shorten(tail.String(), 200))
		}
		return p.res, fmt.Errorf("antigravity: %v: %s", err, shorten(tail.String(), 300))
	}
	p.res.OK = p.sawResult && !p.failed
	return p.res, nil
}

type agyUsage struct {
	InputTokens  int64 `json:"input_tokens"`
	OutputTokens int64 `json:"output_tokens"`
}

type agyResult struct {
	ConversationID string   `json:"conversation_id"`
	Status         string   `json:"status"`
	Response       string   `json:"response"`
	Error          any      `json:"error"`
	Usage          agyUsage `json:"usage"`
}

type agyParser struct {
	events    chan<- Event
	onSession func(string)
	res       Result
	sawResult bool
	failed    bool
	lastText  string
	text      map[int]*strings.Builder // streamed text per step
}

func (p *agyParser) line(raw string) {
	var l struct {
		Event          string `json:"event"`
		ConversationID string `json:"conversation_id"`
		StepIndex      int    `json:"step_index"`
		State          string `json:"state"`
		StepType       string `json:"step_type"`
		ToolName       string `json:"tool_name"`
		TextDelta      string `json:"text_delta"`
		ToolInfo       *struct {
			Name       string         `json:"name"`
			Parameters map[string]any `json:"parameters"`
			Error      *struct {
				Message string `json:"message"`
			} `json:"error"`
		} `json:"tool_info"`
		Result *agyResult `json:"result"`
	}
	if err := json.Unmarshal([]byte(raw), &l); err != nil || l.Event == "" {
		if strings.TrimSpace(raw) != "" {
			p.lastText = raw
			send(p.events, Event{Kind: "log", Text: raw})
		}
		return
	}
	if l.ConversationID != "" {
		p.res.SessionID = l.ConversationID
		if p.onSession != nil {
			p.onSession(l.ConversationID)
		}
	}
	switch l.Event {
	case "step_update":
		switch {
		case l.TextDelta != "":
			b := p.text[l.StepIndex]
			if b == nil {
				b = &strings.Builder{}
				p.text[l.StepIndex] = b
			}
			b.WriteString(l.TextDelta)
		case l.StepType == "tool" && l.State == "ACTIVE":
			name, params := l.ToolName, map[string]any(nil)
			if l.ToolInfo != nil {
				name, params = firstNonEmpty(l.ToolInfo.Name, name), l.ToolInfo.Parameters
			}
			act := agyActivity(name, params)
			send(p.events, Event{Kind: "activity", Text: act})
			send(p.events, Event{Kind: "log", Text: "→ " + act})
		case l.StepType == "tool" && l.State == "DONE" && l.ToolInfo != nil && l.ToolInfo.Error != nil:
			send(p.events, Event{Kind: "log", Text: "  失败：" + shorten(l.ToolInfo.Error.Message, 200)})
		}
		// A finished text step is logged as one message.
		if l.State == "DONE" {
			if b := p.text[l.StepIndex]; b != nil {
				if s := strings.TrimSpace(b.String()); s != "" {
					p.lastText = s
					send(p.events, Event{Kind: "log", Text: s})
				}
				delete(p.text, l.StepIndex)
			}
		}
	case "result":
		if l.Result == nil {
			return
		}
		r := l.Result
		p.sawResult = true
		if r.ConversationID != "" {
			p.res.SessionID = r.ConversationID
			if p.onSession != nil {
				p.onSession(r.ConversationID)
			}
		}
		p.res.Usage.InputTokens, p.res.Usage.OutputTokens = r.Usage.InputTokens, r.Usage.OutputTokens
		p.res.Usage.Known = true
		u := p.res.Usage
		send(p.events, Event{Kind: "usage", Usage: &u})
		if r.Status != "SUCCESS" {
			p.failed = true
			msg := firstNonEmpty(errText(r.Error), r.Response, "status "+r.Status)
			if QuotaText(strings.ToLower(msg)) {
				p.res.QuotaHit = true
				p.res.Quota = &QuotaReport{Source: "text", Raw: msg}
				send(p.events, Event{Kind: "quota", Text: msg})
			}
			send(p.events, Event{Kind: "log", Text: "错误：" + msg})
			p.res.Summary = shorten(msg, 300)
			return
		}
		if s := strings.TrimSpace(r.Response); s != "" {
			p.lastText = s
			p.res.Summary = shorten(s, 600)
		}
	}
}

func base(path string) string {
	if i := strings.LastIndex(path, "/"); i >= 0 {
		return path[i+1:]
	}
	return path
}

// errText reads the result's error, a string or an object with a message.
func errText(v any) string {
	switch e := v.(type) {
	case string:
		return e
	case map[string]any:
		return firstNonEmpty(str(e["message"]), str(e["type"]))
	}
	return ""
}

// agyActivity says in a few words what a tool call does. Tool and parameter names vary, so it looks for
// the usual ones.
func agyActivity(tool string, params map[string]any) string {
	cmd := firstNonEmpty(str(params["command"]), str(params["CommandLine"]), str(params["cmd"]))
	path := firstNonEmpty(str(params["file_path"]), str(params["path"]), str(params["TargetFile"]), str(params["AbsolutePath"]), str(params["file"]))
	low := strings.ToLower(tool)
	switch {
	case cmd != "":
		return "运行 " + shorten(cmd, 40)
	case path != "" && (strings.Contains(low, "write") || strings.Contains(low, "edit") || strings.Contains(low, "replace") || strings.Contains(low, "create")):
		return "改 " + base(path)
	case path != "":
		return "读 " + base(path)
	case tool != "":
		return tool
	}
	return "工具调用"
}
