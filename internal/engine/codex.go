package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
)

// Codex drives the JSONL stream from `codex exec` and `codex exec resume`.
type Codex struct{}

func (Codex) Info() Info      { return Info{Key: "codex", Label: "Codex", Binary: "codex"} }
func (Codex) Available() bool { return installed("codex") }

func (Codex) Args(inv Invocation) []string {
	args := []string{"exec", "--json", "--skip-git-repo-check",
		"-c", `approval_policy="never"`, "-c", `sandbox_mode="workspace-write"`}
	if dir := inv.Env["PROTOTYPE_DIR"]; dir != "" {
		args = append(args, "--add-dir", dir)
	}
	if inv.DependencyDir != "" {
		args = append(args, "--add-dir", inv.DependencyDir)
	}
	if inv.ReadOnly {
		// An investigation writes its report outside the repository and needs the network (curl, the
		// deployed site). Codex cannot keep the repository read-only here; the space discards changes to it.
		args = append(args, "-c", "sandbox_workspace_write.network_access=true")
		if inv.OutDir != "" {
			args = append(args, "--add-dir", inv.OutDir)
		}
	}
	if inv.Model != "" {
		args = append(args, "--model", inv.Model)
	}
	if inv.SessionID != "" {
		args = append(args, "resume", inv.SessionID)
	}
	return append(args, "-")
}

func (c Codex) Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	cmd := exec.Command("codex", c.Args(inv)...)
	cmd.Dir = inv.Dir
	cmd.Env = baseEnv(inv.Env)
	cmd.Stdin = strings.NewReader(inv.Prompt)
	p := &codexParser{events: events}
	tail := &tailBuffer{}
	err := runProcess(ctx, cmd, p.line, tail)
	if err != nil {
		if ctx.Err() != nil {
			return p.res, ctx.Err()
		}
		if quotaText(tail.String()) {
			if p.res.Quota == nil {
				p.res.Quota = &QuotaReport{Source: "text", Raw: tail.String()}
			}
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

// quotaPhrases are how coding CLIs and model APIs say the account is out of quota or rate limited:
// Codex ("You've hit your usage limit"), Gemini / Antigravity (RESOURCE_EXHAUSTED, "Quota exceeded"),
// OpenAI-style APIs (insufficient_quota, 429 Too Many Requests), Claude ("limit reached").
var quotaPhrases = []string{
	"usage limit", "rate limit", "rate_limit", "ratelimit", "quota", "resource exhausted", "resource_exhausted",
	"too many requests", "429", "insufficient_quota", "limit reached", "hit your limit", "limit exceeded",
	"credit balance", "out of credits", "exceeded your current", "try again later", "overloaded",
}

// quotaText reports whether the text of a failed run says the account is out of quota (or rate limited
// for now): either way the engine should rest and the work go elsewhere.
func quotaText(s string) bool {
	s = strings.ToLower(s)
	for _, p := range quotaPhrases {
		if strings.Contains(s, p) {
			return true
		}
	}
	return false
}

func (p *codexParser) line(raw string) {
	var l struct {
		Type     string `json:"type"`
		ThreadID string `json:"thread_id"`
		Item     struct {
			Type    string `json:"type"`
			Text    string `json:"text"`
			Command string `json:"command"`
			Changes []struct {
				Path string `json:"path"`
			} `json:"changes"`
		} `json:"item"`
		Usage struct {
			InputTokens  int64 `json:"input_tokens"`
			CachedTokens int64 `json:"cached_input_tokens"`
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
	case "thread.started":
		p.res.SessionID = l.ThreadID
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
		p.res.Usage.CachedTokens += l.Usage.CachedTokens
		p.res.Usage.OutputTokens += l.Usage.OutputTokens
		p.res.Usage.Known = true
		u := p.res.Usage
		send(p.events, Event{Kind: "usage", Usage: &u})
	case "turn.failed", "error":
		msg := firstNonEmpty(l.Error.Message, l.Message)
		p.failed = true
		if quotaText(msg) {
			p.res.QuotaHit = true
			p.res.Quota = &QuotaReport{Source: "text", Raw: msg}
			send(p.events, Event{Kind: "quota", Text: msg})
		}
		send(p.events, Event{Kind: "log", Text: "错误：" + msg})
		if p.res.Summary == "" {
			p.res.Summary = shorten(msg, 300)
		}
	}
}
