package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
)

// OpenCode drives `opencode run --format json`.
//
// NOT YET VERIFIED against a real OpenCode CLI (not installed where this was written). The event shapes
// follow OpenCode's JSON run output (text, tool_use, step_finish with tokens and cost, error). The parser
// is tolerant: unknown lines are logged as-is, and plain-text output still produces a summary.
type OpenCode struct{}

func (OpenCode) Info() Info      { return Info{Key: "opencode", Label: "OpenCode", Binary: "opencode"} }
func (OpenCode) Available() bool { return installed("opencode") }

func (OpenCode) Args(inv Invocation) []string {
	args := []string{"run", "--format", "json"}
	if inv.SessionID != "" {
		args = append(args, "--session", inv.SessionID)
	}
	if inv.Model != "" {
		args = append(args, "--model", inv.Model) // provider/model, e.g. deepseek/deepseek-chat
	}
	for _, path := range inv.Images {
		args = append(args, "--file", path)
	}
	return append(args, inv.Prompt)
}

func (o OpenCode) Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	cmd := exec.Command("opencode", o.Args(inv)...)
	cmd.Dir = inv.Dir
	cmd.Env = baseEnv(inv.Env)
	p := &opencodeParser{events: events}
	tail := &tailBuffer{}
	err := runProcess(ctx, cmd, p.line, tail)
	if p.res.Summary == "" {
		p.res.Summary = shorten(p.lastText, 600)
	}
	if err != nil {
		if ctx.Err() != nil {
			return p.res, ctx.Err()
		}
		if QuotaText(tail.String()) {
			if p.res.Quota == nil {
				p.res.Quota = &QuotaReport{Source: "text", Raw: tail.String()}
			}
			p.res.QuotaHit = true
			return p.res, nil
		}
		return p.res, fmt.Errorf("opencode: %v: %s", err, shorten(tail.String(), 300))
	}
	p.res.OK = !p.failed && !p.res.QuotaHit
	return p.res, nil
}

type opencodeParser struct {
	events   chan<- Event
	res      Result
	failed   bool
	lastText string
}

func (p *opencodeParser) line(raw string) {
	var l struct {
		Type      string `json:"type"`
		SessionID string `json:"sessionID"`
		Part      struct {
			Text  string `json:"text"`
			Tool  string `json:"tool"`
			State struct {
				Input map[string]any `json:"input"`
				Title string         `json:"title"`
			} `json:"state"`
			Cost   float64 `json:"cost"`
			Tokens struct {
				Input  int64 `json:"input"`
				Output int64 `json:"output"`
			} `json:"tokens"`
		} `json:"part"`
		Error struct {
			Name string `json:"name"`
			Data struct {
				Message string `json:"message"`
			} `json:"data"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal([]byte(raw), &l); err != nil || l.Type == "" {
		if raw != "" {
			p.lastText = raw
		}
		send(p.events, Event{Kind: "log", Text: raw})
		return
	}
	if l.SessionID != "" {
		p.res.SessionID = l.SessionID
	}
	switch l.Type {
	case "text":
		if l.Part.Text != "" {
			p.lastText = l.Part.Text
			send(p.events, Event{Kind: "log", Text: l.Part.Text})
		}
	case "tool_use":
		target := firstNonEmpty(str(l.Part.State.Input["filePath"]), str(l.Part.State.Input["path"]), str(l.Part.State.Input["command"]), l.Part.State.Title)
		act := l.Part.Tool
		switch l.Part.Tool {
		case "edit", "write", "patch":
			act = "改 " + target
		case "bash":
			act = "运行 " + shorten(target, 40)
		case "read":
			act = "看 " + target
		}
		send(p.events, Event{Kind: "activity", Text: act})
		send(p.events, Event{Kind: "log", Text: "→ " + act})
	case "step_finish":
		p.res.Usage.InputTokens += l.Part.Tokens.Input
		p.res.Usage.OutputTokens += l.Part.Tokens.Output
		p.res.Usage.Known = true
		p.res.Usage.CostUSD += l.Part.Cost
		u := p.res.Usage
		send(p.events, Event{Kind: "usage", Usage: &u})
	case "error":
		msg := firstNonEmpty(l.Error.Data.Message, l.Error.Message, l.Error.Name)
		p.failed = true
		if QuotaText(msg) {
			p.res.QuotaHit = true
			p.res.Quota = &QuotaReport{Source: "text", Raw: msg}
			send(p.events, Event{Kind: "quota", Text: msg})
		}
		send(p.events, Event{Kind: "log", Text: "错误：" + msg})
		p.res.Summary = shorten(msg, 300)
	}
}

func str(v any) string { s, _ := v.(string); return s }
