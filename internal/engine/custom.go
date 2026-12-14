package engine

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

// CustomDef is an engine the person defines in the app: any coding CLI driven by one shell command.
// The control plane hands the definitions to every space; a space offers the engine when Binary is installed.
type CustomDef struct {
	Key string `json:"key"` // what bots refer to, also shown to people
	// Command is run with `sh -c` in the run's working directory. Placeholders (each replaced by a
	// shell-quoted value): {prompt} the brief, {prompt_file} a file holding the brief, {model} the model,
	// {effort} the thinking effort (the bot's tier for this run; may be empty).
	// The brief is also on stdin and in $TASK_PROMPT / $TASK_PROMPT_FILE; $TASK_MODEL, $TASK_EFFORT.
	Command string `json:"command"`
	// Binary is the executable that must be installed (empty: the first word of Command).
	Binary string `json:"binary,omitempty"`
	// QuotaText, when it appears in the output of a failed run, means the account ran out of quota.
	// Case-insensitive; several alternatives separated by |. Empty: the usual phrases (rate limit, quota,
	// 429, RESOURCE_EXHAUSTED, usage limit…) at the end of the output.
	QuotaText string `json:"quotaText,omitempty"`
	// Format tells Custom how to parse stdout lines. Empty or "plain" logs lines as-is.
	// Setting "claude", "codex", "opencode", or "antigravity" reuses that built-in stream parser
	// (useful for wrapper commands such as `cage claude -p {prompt} --output-format stream-json --verbose`).
	Format string `json:"format,omitempty"`
}

var customKey = regexp.MustCompile(`^[a-z][a-z0-9-]{0,23}$`)

// Builtin reports whether key names a built-in engine (reserved).
func Builtin(key string) bool {
	for _, k := range BuiltinKeys {
		if k == key {
			return true
		}
	}
	return false
}

// Check validates a definition and fills in Binary.
func (d *CustomDef) Check() error {
	d.Key = strings.TrimSpace(d.Key)
	d.Command = strings.TrimSpace(d.Command)
	d.Binary = strings.TrimSpace(d.Binary)
	d.QuotaText = strings.TrimSpace(d.QuotaText)
	d.Format = strings.ToLower(strings.TrimSpace(d.Format))
	if !customKey.MatchString(d.Key) {
		return errors.New("engine name: lowercase letters, digits and dashes, starting with a letter (at most 24)")
	}
	switch d.Format {
	case "", "plain", "claude", "codex", "opencode", "antigravity":
	default:
		return fmt.Errorf("unknown output format %q (expected plain, claude, codex, opencode or antigravity)", d.Format)
	}
	if Builtin(d.Key) {
		return fmt.Errorf("%s is a built-in engine", d.Key)
	}
	if d.Command == "" {
		return errors.New("the command is required")
	}
	if len(d.Command) > 2000 {
		return errors.New("the command is too long")
	}
	if d.Binary == "" {
		d.Binary = firstWord(d.Command)
	}
	if d.Binary == "" || strings.ContainsAny(d.Binary, " \t'\"$;&|<>`") {
		return errors.New("cannot tell which program the command needs; fill in the program name")
	}
	return nil
}

// firstWord is the program a command starts with, skipping leading VAR=value assignments.
func firstWord(cmd string) string {
	for _, f := range strings.Fields(cmd) {
		if strings.Contains(f, "=") && !strings.HasPrefix(f, "=") && !strings.ContainsAny(f[:strings.Index(f, "=")], "/'\"$") {
			continue
		}
		return strings.Trim(f, `'"`)
	}
	return ""
}

// Custom runs a CustomDef.
type Custom struct{ Def CustomDef }

func (c Custom) Info() Info { return Info{Key: c.Def.Key, Label: c.Def.Key, Binary: c.Def.Binary} }

func (c Custom) Available() bool {
	bin := c.Def.Binary
	if bin == "" {
		bin = firstWord(c.Def.Command)
	}
	return bin != "" && installed(bin)
}

// shellQuote makes s one shell word.
func shellQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

// Expand fills the placeholders of the command.
func (c Custom) Expand(prompt, promptFile, model string) string {
	return c.ExpandEffort(prompt, promptFile, model, "")
}

// ExpandEffort is Expand plus {effort}, the bot's thinking effort for this run ("" when not set).
func (c Custom) ExpandEffort(prompt, promptFile, model, effort string) string {
	return strings.NewReplacer("{prompt}", shellQuote(prompt), "{prompt_file}", shellQuote(promptFile), "{model}", shellQuote(model), "{effort}", shellQuote(effort)).Replace(c.Def.Command)
}

func (c Custom) quota(out string) bool {
	if c.Def.QuotaText == "" {
		// Nothing configured: the phrases the known CLIs use (see quotaPhrases), in the last of the output
		// only — the error is at the end, and the agent's earlier work may mention anything.
		if len(out) > 2000 {
			out = out[len(out)-2000:]
		}
		return QuotaText(out)
	}
	low := strings.ToLower(out)
	for _, alt := range strings.Split(strings.ToLower(c.Def.QuotaText), "|") {
		if alt = strings.TrimSpace(alt); alt != "" && strings.Contains(low, alt) {
			return true
		}
	}
	return false
}

func (c Custom) Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	// The brief goes in a file next to the worktree, so it never shows up as a change in the repository.
	f, err := os.CreateTemp(filepath.Dir(inv.Dir), "prompt-*.md")
	if err != nil {
		return Result{}, err
	}
	defer os.Remove(f.Name())
	if _, err := f.WriteString(inv.Prompt); err != nil {
		f.Close()
		return Result{}, err
	}
	f.Close()
	cmd := exec.Command("sh", "-c", c.ExpandEffort(inv.Prompt, f.Name(), inv.Model, inv.Effort))
	cmd.Dir = inv.Dir
	cmd.Env = append(baseEnv(inv.Env), "TASK_PROMPT="+inv.Prompt, "TASK_PROMPT_FILE="+f.Name(), "TASK_MODEL="+inv.Model, "TASK_EFFORT="+inv.Effort)
	cmd.Stdin = strings.NewReader(inv.Prompt)
	closeImages, openErr := inv.attachImageFiles(cmd)
	if openErr != nil {
		return Result{}, openErr
	}
	defer closeImages()
	var last string
	var all strings.Builder
	tail := &tailBuffer{}
	var parseLine func(string)
	var finish func(err error) (Result, error)
	switch strings.ToLower(strings.TrimSpace(c.Def.Format)) {
	case "claude":
		p := &claudeParser{events: events, resuming: inv.SessionID != "", costBefore: inv.SessionCostUSD}
		parseLine = p.line
		finish = func(err error) (Result, error) {
			res := p.result()
			if err != nil && !p.sawResult {
				if res.QuotaHit {
					return res, nil
				}
				return c.handleError(err, all.String()+tail.String(), tail.String(), last, events)
			}
			return res, nil
		}
	case "codex":
		p := &codexParser{events: events}
		parseLine = p.line
		finish = func(err error) (Result, error) {
			if err != nil {
				if p.res.QuotaHit {
					return p.res, nil
				}
				return c.handleError(err, all.String()+tail.String(), tail.String(), firstNonEmpty(p.res.Summary, last), events)
			}
			p.res.OK = !p.failed && !p.res.QuotaHit
			return p.res, nil
		}
	case "opencode":
		p := &opencodeParser{events: events}
		parseLine = p.line
		finish = func(err error) (Result, error) {
			if p.res.Summary == "" {
				p.res.Summary = shorten(p.lastText, 600)
			}
			if err != nil {
				if p.res.QuotaHit {
					return p.res, nil
				}
				return c.handleError(err, all.String()+tail.String(), tail.String(), firstNonEmpty(p.res.Summary, last), events)
			}
			p.res.OK = !p.failed && !p.res.QuotaHit
			return p.res, nil
		}
	case "antigravity":
		p := &agyParser{events: events, text: map[int]*strings.Builder{}}
		parseLine = p.line
		finish = func(err error) (Result, error) {
			if p.res.Summary == "" {
				p.res.Summary = shorten(p.lastText, 600)
			}
			if p.res.QuotaHit {
				p.res.OK = false
				return p.res, nil
			}
			if err != nil && !p.sawResult {
				return c.handleError(err, all.String()+tail.String(), tail.String(), firstNonEmpty(p.res.Summary, last), events)
			}
			p.res.OK = p.sawResult && !p.failed
			return p.res, nil
		}
	}
	err = runProcess(ctx, cmd, func(line string) {
		if strings.TrimSpace(line) != "" {
			last = line
		}
		if all.Len() < 64<<10 {
			all.WriteString(line + "\n")
		}
		if parseLine != nil {
			parseLine(line)
			return
		}
		send(events, Event{Kind: "log", Text: line})
	}, tail)
	if ctx.Err() != nil {
		return Result{}, ctx.Err()
	}
	if finish != nil {
		return finish(err)
	}
	if err != nil {
		return c.handleError(err, all.String()+tail.String(), tail.String(), last, events)
	}
	return Result{OK: true, Summary: shorten(last, 300)}, nil
}

func (c Custom) handleError(err error, output, stderrText, last string, events chan<- Event) (Result, error) {
	var ee *exec.ExitError
	if !errors.As(err, &ee) {
		return Result{}, err
	}
	if c.quota(output) {
		source := "text"
		if c.Def.QuotaText != "" {
			source = "custom"
		}
		// Keep the matching error, not unrelated output from the worktree.
		raw := output
		for _, line := range strings.Split(output, "\n") {
			if c.quota(line) {
				raw = line
			}
		}
		send(events, Event{Kind: "quota", Text: raw})
		return Result{QuotaHit: true, Summary: shorten(raw, 300), Quota: &QuotaReport{Source: source, Raw: raw}}, nil
	}
	return Result{OK: false, Summary: shorten(firstNonEmpty(stderrText, last), 300)}, nil
}
