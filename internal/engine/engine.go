// Package engine drives coding agents (the Engine slot, design §9). Each adapter turns one agent CLI
// into a stream of Events and a Result, and recognises when the account has run out of quota.
package engine

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"slices"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"

	"cadora/internal/processes"
)

// Invocation is one turn of a new or existing agent session.
type Invocation struct {
	Images        []string // original feedback files downloaded for this design revision
	DependencyDir string   // managed package cache writable by sandboxed engines
	SessionID     string   // resume this exact session when set
	// SessionCostUSD is what the resumed session had cost so far, as the engine reported it at the end of
	// the previous run (Result.SessionCostUSD). Claude reports a resumed session's cost cumulatively; this
	// is subtracted so Result.Usage.CostUSD is this run's own cost.
	SessionCostUSD float64
	Kind           string            // run kind, such as "dev", "plan" or "investigate"
	Dir            string            // working directory (the run's worktree)
	Prompt         string            // the rendered brief
	Model          string            // optional model override
	Effort         string            // optional thinking effort (one of Info.Efforts); "" = the engine's default
	Command        string            // script engine only: shell command to run
	Env            map[string]string // extra environment (secrets granted to this run)
	Limits         Limits
	// ReadOnly runs the engine for an investigation (design §7.8): it may look around but only write into
	// OutDir. Engines that can enforce it do (Claude: an allow-list; Codex: its sandbox); others only get
	// told in the brief. Changes to the working directory are thrown away by the space either way.
	ReadOnly bool
	OutDir   string
	// Steer, when set, carries what he says to the bot while it works. Engines that can take input mid-run
	// (Claude: stream-json input) write each into the session; others leave it, and what is left in the
	// channel when Run returns did not reach the run. SteerMissed gets a steer the engine read but could
	// not write any more (the session had stopped taking input).
	Steer       <-chan string
	SteerMissed func(text string)
}

// InvestigateCommands are the shell commands an investigation may run without asking (Claude's allow-list).
// They look at things; node is there for Playwright scripts the engine writes into its output directory.
var InvestigateCommands = []string{
	"cat", "head", "tail", "less", "grep", "rg", "ls", "find", "wc", "sort", "uniq", "cut", "awk", "sed -n", "jq", "file", "stat",
	"ps", "top -b", "uptime", "free", "df", "du", "lsof", "ss", "netstat", "ping", "dig", "nslookup", "date", "env", "which", "uname",
	"journalctl", "systemctl status", "docker ps", "docker logs", "docker inspect", "docker stats --no-stream", "docker compose ps", "docker compose logs",
	"curl", "wget -qO-", "git log", "git show", "git diff", "git blame", "git status", "git branch",
	"node", "npx playwright", "python3", "sqlite3 -readonly",
}

type Limits struct {
	MaxMinutes int
	MaxTurns   int
}

// Event is something worth showing while the agent works.
type Event struct {
	Kind string // "log" (a line of output), "activity" (what it is doing, a few words), "quota"
	Text string
	// Quota is set for Kind "quota": the account is out of quota until ResetAt (zero if unknown).
	ResetAt time.Time
	Usage   *Usage
}

// TokenUsage counts cache reads and writes as subsets of total input.
type TokenUsage struct {
	CostEstimated    bool  `json:"costEstimated,omitempty"` // CostUSD includes a local price-table estimate.
	InputTokens      int64 `json:"inputTokens"`
	OutputTokens     int64 `json:"outputTokens"`
	CachedTokens     int64 `json:"cachedTokens,omitempty"`
	CacheWriteTokens int64 `json:"cacheWriteTokens,omitempty"`
	// Model is the model name reported by the engine or provider, when known.
	Model string `json:"model,omitempty"`
	// Known: the engine reported token counts for this run. False means unknown, not zero.
	Known bool `json:"usageKnown,omitempty"`
}

// QuotaWindow is one subscription window as the engine reported it (Claude's unifiedWindows).
// A nil Utilization means the engine named the window without saying how much of it is used.
type QuotaWindow struct {
	Name        string   `json:"name"`
	Utilization *float64 `json:"utilization,omitempty"` // 0..1
	Status      string   `json:"status,omitempty"`
	ResetAt     int64    `json:"resetAt,omitempty"` // ms
}

type Usage struct {
	TokenUsage
	CostUSD float64 `json:"costUSD"`
	// Utilization of the subscription window (0..1) when the CLI reports it.
	Utilization float64 `json:"utilization,omitempty"`
	// Windows are the subscription windows from the engine's last report, when it gives them.
	Windows []QuotaWindow `json:"windows,omitempty"`
}

// QuotaReport preserves the evidence supplied by an adapter. Missing numbers are unknown.
type QuotaReport struct {
	Source    string   `json:"source"`
	RawEvent  string   `json:"rawEvent,omitempty"`
	Raw       string   `json:"raw"`
	Account   string   `json:"account"`
	Window    string   `json:"window"`
	Remaining *float64 `json:"remaining"`
	Limit     *float64 `json:"limit"`
	Unit      string   `json:"unit,omitempty"`
}

// Result is how the session ended.
type Result struct {
	Quota     *QuotaReport `json:"quota,omitempty"`
	OK        bool         `json:"ok"`
	Summary   string       `json:"summary"`  // the agent's final message, shortened
	QuotaHit  bool         `json:"quotaHit"` // stopped because the account ran out of quota
	ResetAt   time.Time    `json:"resetAt"`  // when quota comes back, if known
	Usage     Usage        `json:"usage"`
	SessionID string       `json:"sessionId,omitempty"`
	// ResumeFailed: the session in Invocation.SessionID could not be continued (gone, or another
	// directory) and nothing was done; the caller should start a fresh session instead.
	ResumeFailed bool `json:"resumeFailed,omitempty"`
	// SessionCostUSD is the whole session's cost so far, when the engine reports it cumulatively (Claude);
	// the next resume passes it back as Invocation.SessionCostUSD.
	SessionCostUSD float64 `json:"sessionCostUSD,omitempty"`
	// Failure is why a model API run stopped (FailureAuth, FailureBalance, FailureRate, FailureNetwork,
	// FailureConfig); empty for every other result. Such a stop is not retried on its own.
	Failure string `json:"failure,omitempty"`
	// Denied lists the tool calls the engine's permission mode refused ("Bash(pnpm test)"), distinct,
	// at most MaxDenied. A run that fails with refusals will fail the same way again.
	Denied []string `json:"denied,omitempty"`
}

// DeniedMark starts the line the space adds to a run's summary when the engine refused tool calls.
const DeniedMark = "被权限拦下的工具："

// MaxDenied caps Result.Denied.
const MaxDenied = 8

// appendDenied adds one refused call as "Tool(command or path)" unless it is already listed.
func appendDenied(out []string, tool string, input json.RawMessage) []string {
	var in map[string]any
	_ = json.Unmarshal(input, &in)
	arg := ""
	for _, k := range []string{"command", "file_path", "path", "pattern", "url"} {
		if v, ok := in[k].(string); ok && v != "" {
			arg = v
			break
		}
	}
	if r := []rune(arg); len(r) > 80 {
		arg = string(r[:80]) + "…"
	}
	item := tool
	if arg != "" {
		item += "(" + arg + ")"
	}
	if item == "" || len(out) >= MaxDenied || slices.Contains(out, item) {
		return out
	}
	return append(out, item)
}

// Info describes an engine for detection and the UI.
type Info struct {
	Key    string `json:"key"`    // claude, codex, opencode, antigravity, script
	Label  string `json:"label"`  // shown to people
	Binary string `json:"binary"` // executable it needs ("" for script)
	// Efforts are the thinking-effort levels the engine takes (Invocation.Effort), lowest first; empty: the
	// engine has no such setting.
	Efforts []string `json:"efforts,omitempty"`
	// Models are suggested model names (any other name the CLI knows works too); empty: no suggestions.
	Models []string `json:"models,omitempty"`
}

// EngineInfo describes a built-in engine by key (ok=false for plugins and engines defined in the app).
func EngineInfo(key string) (Info, bool) {
	if e, ok := Get(key); ok && Builtin(key) {
		return e.Info(), true
	}
	return Info{}, false
}

// BuiltinKeys are the engines that ship with cadora, in display order. Plugins and engines defined in the
// app cannot take these keys.
var BuiltinKeys = []string{"claude", "codex", "opencode", "antigravity", "script", APIEngineKey}

// APIEngineKey is the API engine (T-216): the fourth built-in engine next to Claude Code, Codex and
// Antigravity. It calls a model API directly (Anthropic or OpenAI-compatible) with the settings saved under
// Settings → engines, and has its own engine account, so its limits never mix with the CLI engines'.
const APIEngineKey = "api"

// APIEngineLabel is the API engine's name, shown to people and used as its engine account.
const APIEngineLabel = "API 引擎"

// ListedBuiltins are the built-in engines the app offers for bots, in display order: the three CLI engines
// and the API engine, on an equal footing. OpenCode and the script engine stay reserved and runnable but are
// only listed when a space reports them.
var ListedBuiltins = []string{"claude", "codex", "antigravity", APIEngineKey}

// Engine is the slot interface; built-ins and plugins both implement it.
type Engine interface {
	Info() Info
	// Available reports whether this machine can run the engine (installed; login is checked on first run).
	Available() bool
	Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error)
}

var registry = map[string]Engine{}

func Register(e Engine) { registry[e.Info().Key] = e }

func Get(key string) (Engine, bool) { e, ok := registry[key]; return e, ok }

// All lists registered engines: built-ins first, then plugin engines by key.
func All() []Engine {
	out := []Engine{}
	builtin := BuiltinKeys
	seen := map[string]bool{}
	for _, k := range builtin {
		if e, ok := registry[k]; ok {
			out = append(out, e)
			seen[k] = true
		}
	}
	var rest []string
	for k := range registry {
		if !seen[k] {
			rest = append(rest, k)
		}
	}
	sort.Strings(rest)
	for _, k := range rest {
		out = append(out, registry[k])
	}
	return out
}

func init() {
	Register(Claude{})
	Register(Codex{})
	Register(OpenCode{})
	Register(Antigravity{})
	Register(Script{})
	Register(APIEngine{})
}

func installed(bin string) bool {
	_, err := exec.LookPath(bin)
	return err == nil
}

// runProcess starts cmd in its own process group, feeds stdout lines to onLine, and kills the whole group
// when ctx ends (timeout or cancel) so no agent child processes outlive the run.
func runProcess(ctx context.Context, cmd *exec.Cmd, onLine func(string), stderrTail *tailBuffer) error {
	// Our own pipe rather than StdoutPipe: the run ends when the engine exits, even if something it started
	// in the background (a dev server, a watcher) still holds the other end.
	r, w, err := os.Pipe()
	if err != nil {
		return err
	}
	defer r.Close()
	cmd.Stdout = w
	cmd.Stderr = stderrTail
	cmd.WaitDelay = 2 * time.Second // do not wait on stderr for leftovers either
	process, err := processes.Start(ctx, cmd)
	if err != nil {
		w.Close()
		return err
	}
	w.Close()
	done := make(chan struct{})
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		select {
		case <-ctx.Done():
			process.Stop("engine-canceled")
		case <-done:
		}
	}()
	read := make(chan struct{})
	go func() {
		defer close(read)
		sc := bufio.NewScanner(r)
		sc.Buffer(make([]byte, 64<<10), 8<<20)
		for sc.Scan() {
			onLine(sc.Text())
		}
	}()
	err = process.Wait()
	if errors.Is(err, exec.ErrWaitDelay) {
		err = nil // the engine exited cleanly; a leftover child kept stderr open
	}
	close(done)
	<-stopped
	// Standalone engines have no task lifecycle to clean up background work.
	if !process.Tracked() {
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM)
	}
	select {
	case <-read:
	case <-time.After(2 * time.Second):
		r.SetReadDeadline(time.Now())
		<-read
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return err
}

func baseEnv(extra map[string]string) []string {
	env := os.Environ()
	for k, v := range extra {
		env = append(env, k+"="+v)
	}
	return env
}

// tailBuffer keeps the last bytes written (stderr), for error messages.
type tailBuffer struct {
	mu  sync.Mutex
	buf []byte
}

func (t *tailBuffer) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > 4096 {
		t.buf = t.buf[len(t.buf)-4096:]
	}
	return len(p), nil
}

func (t *tailBuffer) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimSpace(string(t.buf))
}

func shorten(s string, n int) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

func send(events chan<- Event, e Event) {
	if events != nil {
		events <- e
	}
}

// ---------- script: runs a shell command (tests, examples, deterministic checks) ----------

type Script struct{}

func (Script) Info() Info      { return Info{Key: "script", Label: "脚本"} }
func (Script) Available() bool { return true }

func (Script) Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	if strings.TrimSpace(inv.Command) == "" {
		return Result{}, errors.New("script engine needs a command")
	}
	cmd := exec.CommandContext(context.WithoutCancel(ctx), "sh", "-c", inv.Command)
	cmd.Dir = inv.Dir
	cmd.Env = append(baseEnv(inv.Env), "TASK_PROMPT="+inv.Prompt)
	cmd.Stdin = strings.NewReader(inv.Prompt)
	closeImages, openErr := inv.attachImageFiles(cmd)
	if openErr != nil {
		return Result{}, openErr
	}
	defer closeImages()
	var last string
	tail := &tailBuffer{}
	err := runProcess(ctx, cmd, func(line string) {
		last = line
		send(events, Event{Kind: "log", Text: line})
	}, tail)
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return Result{OK: false, Summary: shorten(firstNonEmpty(tail.String(), last), 300)}, nil
		}
		return Result{}, err
	}
	return Result{OK: true, Summary: shorten(last, 300)}, nil
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// Resumable reports whether an engine can continue an earlier session from its session ID with a new
// message (a rework then sends only the failure report instead of the whole brief):
//
//   - claude: `claude -p <message> --resume <session_id>`; session_id comes from the result line.
//     Verified against Claude Code 2.1.327. Claude keeps sessions per working directory, which is why a
//     rework resumes only in the directory it reuses.
//   - codex: `codex exec … resume <thread_id> -`; thread_id from thread.started. NOT verified against a
//     real Codex CLI (only fake-CLI tests); a failed resume falls back to a fresh session.
//   - opencode: `opencode run --session <sessionID>`; sessionID from the JSON events. NOT verified against
//     a real OpenCode CLI; same fallback.
//   - antigravity: `agy -p … --conversation <conversation_id>`, from the docs only, NOT verified.
//
// script and engines defined in the app (custom) have no session: every run is fresh.
func Resumable(key string) bool {
	switch key {
	case "claude", "codex", "opencode", "antigravity":
		return true
	}
	return false
}

// runSteerByResume drives a CLI engine that has no live stdin steer channel by interrupting the active
// turn when a steer arrives and immediately resuming its session with the steer text.
func runSteerByResume(
	ctx context.Context,
	inv Invocation,
	events chan<- Event,
	runTurn func(ctx context.Context, inv Invocation, onSession func(string)) (Result, error),
) (Result, error) {
	var acc Result
	if inv.SessionID != "" {
		acc.SessionID = inv.SessionID
	}
	cur := inv
	cur.Steer = nil
	cur.SteerMissed = nil
	for {
		turnCtx, cancelTurn := context.WithCancel(ctx)
		sessionReady := make(chan struct{})
		var sessionOnce sync.Once
		var sessionMu sync.Mutex
		sessionID := cur.SessionID
		onSession := func(id string) {
			if id == "" {
				return
			}
			sessionMu.Lock()
			sessionID = id
			sessionMu.Unlock()
			sessionOnce.Do(func() { close(sessionReady) })
		}
		if sessionID != "" {
			sessionOnce.Do(func() { close(sessionReady) })
		}

		turnDone := make(chan struct{})
		var steerMu sync.Mutex
		var pendingSteer string
		var watchWG sync.WaitGroup
		watchWG.Add(1)
		go func() {
			defer watchWG.Done()
			select {
			case <-turnDone:
				return
			case <-ctx.Done():
				return
			case text, ok := <-inv.Steer:
				if !ok {
					return
				}
				steerMu.Lock()
				pendingSteer = text
				steerMu.Unlock()
				// Wait for the session ID before interrupting so we can resume it.
				select {
				case <-sessionReady:
				case <-turnDone:
				case <-ctx.Done():
				}
				cancelTurn()
			}
		}()

		res, err := runTurn(turnCtx, cur, onSession)
		close(turnDone)
		watchWG.Wait()
		cancelTurn()

		if res.SessionID != "" {
			sessionID = res.SessionID
		}
		if sessionID != "" {
			acc.SessionID = sessionID
		}
		mergeUsage(&acc.Usage, res.Usage)
		acc.OK = res.OK
		acc.Summary = res.Summary
		acc.QuotaHit = res.QuotaHit
		acc.Quota = res.Quota
		acc.ResetAt = res.ResetAt
		acc.Failure = res.Failure
		acc.ResumeFailed = res.ResumeFailed
		acc.Denied = res.Denied

		if ctx.Err() != nil {
			return acc, ctx.Err()
		}

		steerMu.Lock()
		next := pendingSteer
		steerMu.Unlock()
		if next == "" && err == nil && res.OK {
			select {
			case text, ok := <-inv.Steer:
				if ok {
					next = text
				}
			default:
			}
		}
		if next == "" {
			return acc, err
		}
		if sessionID == "" {
			if inv.SteerMissed != nil {
				inv.SteerMissed(next)
			}
			return acc, err
		}
		steers := []string{next}
		for {
			select {
			case text, ok := <-inv.Steer:
				if !ok {
					goto startNext
				}
				steers = append(steers, text)
			default:
				goto startNext
			}
		}
	startNext:
		joined := strings.Join(steers, "\n")
		send(events, Event{Kind: "log", Text: "→ 收到插话：" + shorten(joined, 80)})
		cur.SessionID = sessionID
		cur.Prompt = steerPrefix + joined
		cur.Images = nil
	}
}

func mergeUsage(dst *Usage, src Usage) {
	dst.InputTokens += src.InputTokens
	dst.OutputTokens += src.OutputTokens
	dst.CachedTokens += src.CachedTokens
	dst.CacheWriteTokens += src.CacheWriteTokens
	dst.CostUSD += src.CostUSD
	dst.Known = dst.Known || src.Known
	if src.Model != "" {
		dst.Model = src.Model
	}
	if src.Utilization != 0 {
		dst.Utilization = src.Utilization
	}
	if len(src.Windows) > 0 {
		dst.Windows = src.Windows
	}
}
