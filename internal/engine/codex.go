package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
)

// Codex drives `codex exec --json`.
//
// NOT YET VERIFIED against a real Codex CLI (not installed where this was written). The event names below
// follow Codex's documented JSONL stream (thread.started, item.completed, turn.completed with usage,
// turn.failed / error). Check them on first use and adjust; unknown lines are logged as-is.
type Codex struct{}

func (Codex) Info() Info      { return Info{Key: "codex", Label: "Codex", Binary: "codex"} }
func (Codex) Available() bool { return installed("codex") }

func (Codex) Args(inv Invocation) []string {
	args := []string{"exec", "--json", "--full-auto", "--skip-git-repo-check"}
	if inv.Model != "" {
		args = append(args, "--model", inv.Model)
	}
	return append(args, inv.Prompt)
}

func (c Codex) Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	cmd := exec.Command("codex", c.Args(inv)...)
	cmd.Dir = inv.Dir
	cmd.Env = baseEnv(inv.Env)
	p := &codexParser{events: events}
	tail := &tailBuffer{}
	err := runProcess(ctx, cmd, p.line, tail)
	if err != nil {
		if ctx.Err() != nil {
			return p.res, ctx.Err()
		}
		if quotaText(tail.String()) {
			p.res.QuotaHit = true
		}
		if p.res.QuotaHit {
			return p.res, nil
		}
		return p.res, fmt.Errorf("codex: %v: %s", err, shorten(tail.String(), 300))
	}
	p.res.OK = !p.failed && !p.res.QuotaHit
	return p.res, nil
}

type codexParser struct {
	events chan<- Event
	res    Result
	failed bool
}

func quotaText(s string) bool {
	s = strings.ToLower(s)
	return strings.Contains(s, "usage limit") || strings.Contains(s, "rate limit") || strings.Contains(s, "quota") ||
		strings.Contains(s, "resource exhausted") || strings.Contains(s, "resource_exhausted")
}

func (p *codexParser) line(raw string) {
	var l struct {
		Type string `json:"type"`
		Item struct {
			Type    string `json:"type"`
			Text    string `json:"text"`
			Command string `json:"command"`
			Changes []struct {
				Path string `json:"path"`
			} `json:"changes"`
		} `json:"item"`
		Usage struct {
			InputTokens  int64 `json:"input_tokens"`
			OutputTokens int64 `json:"output_tokens"`
		} `json:"usage"`
		Message string `json:"message"`
		Error   struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal([]byte(raw), &l); err != nil {
		send(p.events, Event{Kind: "log", Text: raw})
		return
	}
	switch l.Type {
	case "item.started", "item.completed":
		switch l.Item.Type {
		case "agent_message":
			if l.Type == "item.completed" {
				p.res.Summary = shorten(l.Item.Text, 600)
				send(p.events, Event{Kind: "log", Text: l.Item.Text})
			}
		case "command_execution":
			act := "运行 " + shorten(l.Item.Command, 40)
			send(p.events, Event{Kind: "activity", Text: act})
			send(p.events, Event{Kind: "log", Text: "→ " + act})
		case "file_change":
			for _, c := range l.Item.Changes {
				send(p.events, Event{Kind: "activity", Text: "改 " + c.Path})
			}
		}
	case "turn.completed":
		p.res.Usage.InputTokens += l.Usage.InputTokens
		p.res.Usage.OutputTokens += l.Usage.OutputTokens
		u := p.res.Usage
		send(p.events, Event{Kind: "usage", Usage: &u})
	case "turn.failed", "error":
		msg := firstNonEmpty(l.Error.Message, l.Message)
		p.failed = true
		if quotaText(msg) {
			p.res.QuotaHit = true
			send(p.events, Event{Kind: "quota", Text: "额度用尽"})
		}
		send(p.events, Event{Kind: "log", Text: "错误：" + msg})
		if p.res.Summary == "" {
			p.res.Summary = shorten(msg, 300)
		}
	}
}
