package engine

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/pelletier/go-toml/v2"
)

// Codex drives the JSONL stream from `codex exec` and `codex exec resume`.
type Codex struct{}

func (Codex) Info() Info {
	return Info{Key: "codex", Label: "Codex", Binary: "codex", Efforts: []string{"minimal", "low", "medium", "high"}}
}
func (Codex) Available() bool { return installed("codex") }

func (Codex) Args(inv Invocation) []string {
	args := []string{"exec", "--json", "--skip-git-repo-check", "-c", `approval_policy="never"`}
	if inv.ReadOnly {
		// An investigation writes its report outside the repository and needs the network (curl, the
		// deployed site). Codex cannot keep the repository read-only here; the space discards changes to it.
		args = append(args, "-c", `sandbox_mode="workspace-write"`, "-c", "sandbox_workspace_write.network_access=true")
		for _, dir := range []string{inv.OutDir, inv.Env["PROTOTYPE_DIR"]} {
			if dir != "" {
				args = append(args, "--add-dir", dir)
			}
		}
		if inv.DependencyDir != "" {
			args = append(args, "--add-dir", inv.DependencyDir)
		}
	} else {
		// A run that changes the repository gets the space, as Claude Code (bypassPermissions) and
		// Antigravity do; the space is the boundary. workspace-write broke such runs in two ways: the
		// worktree's git directory (<repo>.git/worktrees/<run>) is outside the writable roots, so
		// `git commit` failed on a read-only index.lock; and with the network off Codex's seccomp filter
		// refuses socket calls (shutdown, connect…), so Chromium died at start (sandbox_host_linux
		// "shutdown: Operation not permitted", with or without --no-sandbox) and could not reach a
		// local preview either.
		args = append(args, "-c", `sandbox_mode="danger-full-access"`)
	}
	if inv.Model != "" {
		args = append(args, "--model", inv.Model)
	}
	if inv.Effort != "" {
		args = append(args, "-c", `model_reasoning_effort="`+inv.Effort+`"`)
	}
	if inv.SessionID != "" {
		args = append(args, "resume", inv.SessionID)
	}
	for _, path := range inv.Images {
		args = append(args, "--image", path)
	}
	return append(args, "-")
}

func (c Codex) Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	if inv.Steer != nil {
		return runSteerByResume(ctx, inv, events, func(tCtx context.Context, tInv Invocation, onSession func(string)) (Result, error) {
			return c.runTurn(tCtx, tInv, events, onSession)
		})
	}
	return c.runTurn(ctx, inv, events, nil)
}

func (c Codex) runTurn(ctx context.Context, inv Invocation, events chan<- Event, onSession func(string)) (Result, error) {
	inv.Model = strings.TrimSpace(inv.Model)
	cmd := exec.Command("codex", c.Args(inv)...)
	cmd.Dir = inv.Dir
	cmd.Env = baseEnv(inv.Env)
	cmd.Stdin = strings.NewReader(inv.Prompt)
	p := &codexParser{events: events, onSession: onSession}
	home := codexHome(inv.Env)
	fallback, reason := inv.Model, ""
	if fallback == "" {
		fallback, reason = codexConfigModel(home)
	}
	p.res.Usage.Model = fallback
	started := time.Now().Truncate(time.Millisecond)
	tail := &tailBuffer{}
	err := runProcess(ctx, cmd, p.line, tail)
	if !p.reportedModel {
		p.res.Usage.Model = firstNonEmpty(codexSessionModel(home, p.res.SessionID, started, time.Now()), fallback)
	}
	if p.res.Usage.Model == "" {
		p.res.Usage.Model = "codex-unknown"
		send(events, Event{Kind: "log", Text: "Codex 输出未报告模型，bot 未指定模型，" + reason + "，账本记为 codex-unknown"})
	}
	if err != nil {
		if ctx.Err() != nil {
			return p.res, ctx.Err()
		}
		if !p.failed && QuotaText(tail.String()) {
			if p.res.Quota == nil {
				p.res.Quota = &QuotaReport{Source: "text", Raw: tail.String()}
			}
			p.res.QuotaHit = true
		}
		if p.res.QuotaHit {
			return p.res, nil
		}
		return p.res, fmt.Errorf("codex: %v: %s", err, firstNonEmpty(p.res.Summary, shorten(tail.String(), 300)))
	}
	p.res.OK = !p.failed && !p.res.QuotaHit
	return p.res, nil
}

func codexHome(env map[string]string) string {
	lookup := func(key string) string {
		if v, ok := env[key]; ok {
			return v
		}
		return os.Getenv(key)
	}
	dir := lookup("CODEX_HOME")
	if dir == "" {
		home := lookup("HOME")
		if home == "" {
			return ""
		}
		dir = filepath.Join(home, ".codex")
	}
	return dir
}

func codexConfigModel(dir string) (string, string) {
	if dir == "" {
		return "", "缺少 CODEX_HOME 和 HOME"
	}
	data, err := os.ReadFile(filepath.Join(dir, "config.toml"))
	if err != nil {
		return "", "无法读取 config.toml：" + err.Error()
	}
	type profile struct {
		Model string `toml:"model"`
	}
	var cfg struct {
		Model    string             `toml:"model"`
		Profile  string             `toml:"profile"`
		Profiles map[string]profile `toml:"profiles"`
	}
	if toml.Unmarshal(data, &cfg) != nil {
		return "", "config.toml 解析失败"
	}
	model := firstNonEmpty(strings.TrimSpace(cfg.Profiles[cfg.Profile].Model), strings.TrimSpace(cfg.Model))
	if model == "" {
		return "", "config.toml 未设置模型"
	}
	return model, ""
}

// A resumed thread shares its rollout with earlier runs. Only accept a single
// turn started by this invocation, never the last model seen on disk.
func codexSessionModel(home, thread string, start, end time.Time) string {
	if home == "" || thread == "" || strings.ContainsAny(thread, "/\\*?[]") {
		return ""
	}
	root, err := os.OpenRoot(filepath.Join(home, "sessions"))
	if err != nil {
		return ""
	}
	defer root.Close()
	paths, err := fs.Glob(root.FS(), "????/??/??/rollout-*-"+thread+".jsonl")
	if err != nil || len(paths) != 1 {
		return ""
	}
	f, err := root.Open(paths[0])
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(nil, 16<<20)
	var turn, model string
	var matched bool
	for sc.Scan() {
		var row struct {
			Timestamp time.Time
			Type      string
			Payload   struct {
				ID, Type, Model string
				TurnID          string `json:"turn_id"`
			}
		}
		if json.Unmarshal(sc.Bytes(), &row) != nil {
			return ""
		}
		p := row.Payload
		if row.Type == "session_meta" {
			if p.ID != thread {
				return ""
			}
			matched = true
		}
		if row.Timestamp.Before(start) || row.Timestamp.After(end) {
			continue
		}
		switch {
		case row.Type == "event_msg" && p.Type == "task_started":
			if turn != "" || p.TurnID == "" {
				return ""
			}
			turn = p.TurnID
		case row.Type == "turn_context":
			m := strings.TrimSpace(p.Model)
			if turn == "" || p.TurnID != turn || m == "" || (model != "" && model != m) {
				return ""
			}
			model = m
		}
	}
	if !matched || sc.Err() != nil {
		return ""
	}
	return model
}

type codexParser struct {
	events        chan<- Event
	onSession     func(string)
	res           Result
	failed        bool
	reportedModel bool
}

// quotaPhrases are how coding CLIs and model APIs say the account is out of quota or rate limited:
// Codex ("You've hit your usage limit"), Gemini / Antigravity (RESOURCE_EXHAUSTED, "Quota exceeded"),
// OpenAI-style APIs (insufficient_quota, 429 Too Many Requests), Claude ("usage limit reached").
var quotaPhrases = []string{
	"usage limit", "rate limit", "rate_limit", "ratelimit", "quota exceeded", "quota exhausted", "quota reached", "quota has been exceeded", "quota has been exhausted", "out of quota", "额度用尽", "额度已用完", "额度耗尽", "额度已耗尽", "额度不足", "resource exhausted", "resource_exhausted",
	"too many requests", "http 429", "429 too many requests", "insufficient_quota", "hit your limit", "usage_limit_reached", "quota depleted",
	"credit balance is too low", "out of credits", "exceeded your current quota", "exceeded your quota",
}

// QuotaText reports whether the text of a failed run says the account is out of quota (or rate limited
// for now): either way the engine should rest and the work go elsewhere.
func QuotaText(s string) bool {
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
		Model    string `json:"model"`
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
			Model        string `json:"model"`
			InputTokens  int64  `json:"input_tokens"`
			CachedTokens int64  `json:"cached_input_tokens"`
			OutputTokens int64  `json:"output_tokens"`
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
	if model := firstNonEmpty(strings.TrimSpace(l.Usage.Model), strings.TrimSpace(l.Model)); model != "" {
		p.reportedModel = true
		p.res.Usage.Model = model
	}
	switch l.Type {
	case "thread.started":
		p.res.SessionID = l.ThreadID
		if p.onSession != nil && l.ThreadID != "" {
			p.onSession(l.ThreadID)
		}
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
		if QuotaText(msg) {
			p.res.QuotaHit = true
			p.res.Quota = &QuotaReport{Source: "text", Raw: msg}
			send(p.events, Event{Kind: "quota", Text: msg})
		}
		send(p.events, Event{Kind: "log", Text: "错误：" + msg})
		if msg != "" {
			p.res.Summary = shorten(msg, 300)
		}
	}
}
