package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Claude drives `claude -p` with stream-json output (verified against Claude Code 2.1.327).
//
// The stream is JSON lines: {"type":"system","subtype":"init"}, {"type":"assistant","message":{content:[…]}},
// {"type":"rate_limit_event","rate_limit_info":{status,resetsAt,unifiedWindows}}, and a final
// {"type":"result","is_error","result","total_cost_usd","usage","api_error_status"}.
type Claude struct{}

func (Claude) Info() Info {
	return Info{Key: "claude", Label: "Claude Code", Binary: "claude",
		Efforts: []string{"low", "medium", "high", "xhigh", "max"}, Models: []string{"haiku", "sonnet", "opus"}}
}
func (Claude) Available() bool { return installed("claude") }

func (Claude) Args(inv Invocation) []string {
	args := []string{"-p", inv.Prompt, "--output-format", "stream-json", "--verbose"}
	if len(inv.Images) > 0 || inv.Steer != nil {
		args = []string{"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"}
	}
	if inv.ReadOnly {
		// dontAsk requires explicit tool rules. Plans need Bash for self-checks.
		allow := []string{"Read", "Grep", "Glob", "WebFetch", "WebSearch", "TodoWrite"}
		if inv.Kind == "plan" {
			allow = append(allow, "Bash")
		} else {
			for _, c := range InvestigateCommands {
				allow = append(allow, "Bash("+c+" *)", "Bash("+c+")")
			}
		}
		if inv.OutDir != "" {
			// Edit rules cover every file-writing tool (Write(path) rules are not matched; checked on 2.1.327).
			allow = append(allow, "Edit(/"+inv.OutDir+"/**)")
		}
		args = append(args, "--permission-mode", "dontAsk", "--allowedTools", strings.Join(allow, ","))
	} else {
		args = append(args, "--permission-mode", "bypassPermissions", "--allowedTools", "Bash")
	}
	if inv.SessionID != "" {
		args = append(args, "--resume", inv.SessionID)
	}
	if inv.Model != "" {
		args = append(args, "--model", inv.Model)
	}
	if inv.Effort != "" {
		args = append(args, "--effort", inv.Effort)
	}
	if inv.Limits.MaxTurns > 0 {
		args = append(args, "--max-turns", strconv.Itoa(inv.Limits.MaxTurns))
	}
	return args
}

func (c Claude) Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	if inv.Steer != nil {
		return c.runSteerable(ctx, inv, events)
	}
	cmd := exec.Command("claude", c.Args(inv)...)
	if len(inv.Images) > 0 {
		content, err := inv.userContent(true)
		if err != nil {
			return Result{}, err
		}
		input, err := json.Marshal(map[string]any{"type": "user", "message": map[string]any{"role": "user", "content": content}})
		if err != nil {
			return Result{}, err
		}
		cmd.Stdin = bytes.NewReader(append(input, '\n'))
	}
	cmd.Dir = inv.Dir
	cmd.Env = baseEnv(inv.Env)
	p := &claudeParser{events: events, resuming: inv.SessionID != "", costBefore: inv.SessionCostUSD}
	tail := &tailBuffer{}
	err := runProcess(ctx, cmd, p.line, tail)
	res := p.result()
	if err != nil && !p.sawResult {
		if ctx.Err() != nil {
			return res, ctx.Err()
		}
		if res.QuotaHit {
			return res, nil
		}
		return res, fmt.Errorf("claude: %v: %s", err, shorten(tail.String(), 300))
	}
	return res, nil
}

type claudeParser struct {
	events     chan<- Event
	resuming   bool
	costBefore float64 // the resumed session's cost before this run
	res        Result
	sawResult  bool
}

type claudeLine struct {
	Type    string `json:"type"`
	Subtype string `json:"subtype"`
	Model   string `json:"model"`
	Message struct {
		Model   string `json:"model"`
		Content []struct {
			Type  string          `json:"type"`
			Text  string          `json:"text"`
			Name  string          `json:"name"`
			Input json.RawMessage `json:"input"`
		} `json:"content"`
	} `json:"message"`
	RateLimit *struct {
		Window         string `json:"rateLimitType"`
		Status         string `json:"status"`
		ResetsAt       int64  `json:"resetsAt"`
		UnifiedWindows map[string]struct {
			Utilization *float64 `json:"utilization"`
			Status      string   `json:"status"`
			ResetsAt    int64    `json:"resetsAt"`
		} `json:"unifiedWindows"`
	} `json:"rate_limit_info"`
	IsError        bool     `json:"is_error"`
	Result         string   `json:"result"`
	TotalCostUSD   float64  `json:"total_cost_usd"`
	APIErrorStatus *int     `json:"api_error_status"`
	SessionID      string   `json:"session_id"`
	NumTurns       int      `json:"num_turns"`
	Errors         []string `json:"errors"`
	// PermissionDenials are the tool calls the permission mode refused during the run.
	PermissionDenials []struct {
		ToolName  string          `json:"tool_name"`
		ToolInput json.RawMessage `json:"tool_input"`
	} `json:"permission_denials"`
	Usage struct {
		InputTokens  int64 `json:"input_tokens"`
		OutputTokens int64 `json:"output_tokens"`
		CacheRead    int64 `json:"cache_read_input_tokens"`
		CacheCreate  int64 `json:"cache_creation_input_tokens"`
	} `json:"usage"`
}

func (p *claudeParser) line(raw string) {
	var l claudeLine
	if err := json.Unmarshal([]byte(raw), &l); err != nil {
		send(p.events, Event{Kind: "log", Text: raw})
		return
	}
	switch l.Type {
	case "system":
		if l.Model != "" {
			p.res.Usage.Model = l.Model
		}
	case "assistant":
		if l.Message.Model != "" {
			p.res.Usage.Model = l.Message.Model
		}
		for _, c := range l.Message.Content {
			switch c.Type {
			case "text":
				if t := strings.TrimSpace(c.Text); t != "" {
					send(p.events, Event{Kind: "log", Text: t})
				}
			case "tool_use":
				act := toolActivity(c.Name, c.Input)
				send(p.events, Event{Kind: "activity", Text: act})
				send(p.events, Event{Kind: "log", Text: "→ " + act})
			}
		}
	case "rate_limit_event":
		if l.RateLimit == nil {
			return
		}
		util := 0.0
		for _, w := range l.RateLimit.UnifiedWindows {
			if w.Utilization != nil {
				util = max(util, *w.Utilization)
			}
		}
		p.res.Usage.Utilization = util
		p.res.Usage.Windows = claudeWindows(l.RateLimit.Window, l.RateLimit.Status, l.RateLimit.ResetsAt, l.RateLimit.UnifiedWindows)
		if l.RateLimit.Status != "" && l.RateLimit.Status != "allowed" && l.RateLimit.Status != "allowed_warning" {
			p.res.QuotaHit = true
			info := l.RateLimit
			q := &QuotaReport{Source: "rate_limit_event", Window: info.Window, RawEvent: raw}
			if q.Window == "" {
				for name, w := range info.UnifiedWindows {
					if w.Status == "rejected" {
						if q.Window != "" {
							q.Window = ""
							break
						}
						q.Window = name
					}
				}
			}
			w := info.UnifiedWindows[q.Window]
			if w.Utilization != nil {
				left, limit := max(0, 1-*w.Utilization)*100, 100.0
				q.Remaining, q.Limit, q.Unit = &left, &limit, "%"
			}
			reset := info.ResetsAt
			if reset == 0 {
				reset = w.ResetsAt
			}
			p.res.ResetAt = time.Time{}
			if reset > 0 {
				p.res.ResetAt = time.Unix(reset, 0)
			}
			p.res.Quota = q
			send(p.events, Event{Kind: "quota", ResetAt: p.res.ResetAt, Text: raw})
		}
	case "result":
		p.sawResult = true
		p.res.SessionID = l.SessionID
		p.res.Summary = shorten(l.Result, 600)
		p.res.Usage.CachedTokens = l.Usage.CacheRead
		p.res.Usage.CacheWriteTokens = l.Usage.CacheCreate
		p.res.Usage.InputTokens = l.Usage.InputTokens + l.Usage.CacheRead + l.Usage.CacheCreate
		p.res.Usage.OutputTokens = l.Usage.OutputTokens
		p.res.Usage.Known = true
		// total_cost_usd covers the whole session, earlier `--resume` runs included (verified on 2.1.327:
		// resuming with "ok" reported more than the previous run); usage is this run's own.
		p.res.SessionCostUSD = l.TotalCostUSD
		p.res.Usage.CostUSD = l.TotalCostUSD
		if p.resuming && p.costBefore > 0 && l.TotalCostUSD >= p.costBefore {
			p.res.Usage.CostUSD = l.TotalCostUSD - p.costBefore
		}
		if l.APIErrorStatus != nil && *l.APIErrorStatus == 429 {
			p.res.QuotaHit = true
		}
		lower := strings.ToLower(l.Result)
		if l.IsError && (strings.Contains(lower, "usage limit") || strings.Contains(lower, "rate limit")) {
			p.res.QuotaHit = true
		}
		if p.res.QuotaHit {
			if p.res.Quota == nil {
				source := "text"
				if l.APIErrorStatus != nil && *l.APIErrorStatus == 429 {
					source = "429"
				}
				p.res.Quota = &QuotaReport{Source: source}
			}
			if l.IsError || l.APIErrorStatus != nil && *l.APIErrorStatus == 429 {
				p.res.Quota.Raw = strings.Join(append([]string{l.Result}, l.Errors...), "\n")
			}
		}
		p.res.OK = !l.IsError && !p.res.QuotaHit
		for _, d := range l.PermissionDenials {
			p.res.Denied = appendDenied(p.res.Denied, d.ToolName, d.ToolInput)
		}
		// `--resume` with a session Claude cannot find (another directory, or cleaned up) ends at once:
		// "No conversation found with session ID: …", is_error, no turns.
		if p.resuming && l.IsError && l.NumTurns == 0 && !p.res.QuotaHit {
			p.res.ResumeFailed = true
			if p.res.Summary == "" && len(l.Errors) > 0 {
				p.res.Summary = shorten(strings.Join(l.Errors, "; "), 600)
			}
		}
		u := p.res.Usage
		send(p.events, Event{Kind: "usage", Usage: &u})
	}
}

func (p *claudeParser) result() Result { return p.res }

func claudeWindows(name, status string, resetsAt int64, unified map[string]struct {
	Utilization *float64 `json:"utilization"`
	Status      string   `json:"status"`
	ResetsAt    int64    `json:"resetsAt"`
}) []QuotaWindow {
	out := []QuotaWindow{}
	for n, w := range unified {
		q := QuotaWindow{Name: n, Utilization: w.Utilization, Status: w.Status}
		if w.ResetsAt > 0 {
			q.ResetAt = w.ResetsAt * 1000
		}
		out = append(out, q)
	}
	if len(out) == 0 && name != "" {
		q := QuotaWindow{Name: name, Status: status}
		if resetsAt > 0 {
			q.ResetAt = resetsAt * 1000
		}
		out = append(out, q)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// toolActivity turns a tool call into a few words for the activity bar.
func toolActivity(name string, input json.RawMessage) string {
	var in map[string]any
	_ = json.Unmarshal(input, &in)
	str := func(k string) string { v, _ := in[k].(string); return v }
	base := func(path string) string {
		if i := strings.LastIndex(path, "/"); i >= 0 {
			return path[i+1:]
		}
		return path
	}
	switch name {
	case "Read":
		return "读 " + base(str("file_path"))
	case "Edit", "MultiEdit", "Write":
		return "改 " + base(str("file_path"))
	case "Bash":
		return "运行 " + shorten(str("command"), 40)
	case "Grep", "Glob":
		return "搜索 " + shorten(str("pattern"), 30)
	default:
		return name
	}
}

// SteerSettle is how long, after a result that followed a steer, the session may take to start another
// turn for it before its input is closed. Claude usually folds a steer into the turn it arrived in (one
// result); when it arrived as the turn ended, Claude starts a new turn for it.
var SteerSettle = 5 * time.Second

// SteerStartTimeout: an engine that prints nothing this long after starting may be waiting for its input
// to end (not how Claude Code 2.1.327 behaves, but a CLI could). The input is closed then, so the run goes
// on without steering instead of hanging.
var SteerStartTimeout = 30 * time.Second

// steerPrefix marks a steer in the session, so the bot knows it is an addition from the person.
const steerPrefix = "（他在你干活时补充的，接着做，把这条也做到）\n"

// runSteerable runs Claude with its input kept open: the brief first, then each steer as it comes. The
// input is closed when a turn ends with nothing more to say, so the process exits as usual.
func (c Claude) runSteerable(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	cmd := exec.Command("claude", c.Args(inv)...)
	content, err := inv.userContent(true)
	if err != nil {
		return Result{}, err
	}
	if text, ok := content.(string); ok {
		content = []map[string]any{{"type": "text", "text": text}}
	}
	stdinR, stdinW, err := os.Pipe()
	if err != nil {
		return Result{}, err
	}
	defer stdinR.Close()
	cmd.Stdin = stdinR
	cmd.Dir = inv.Dir
	cmd.Env = baseEnv(inv.Env)

	var mu sync.Mutex
	closed := false
	steered := 0 // steers written since the last result
	var settle *time.Timer
	closeInput := func() {
		mu.Lock()
		was := closed
		closed = true
		mu.Unlock()
		if !was {
			stdinW.Close() // also wakes a write blocked on a full pipe
		}
	}
	isClosed := func() bool {
		mu.Lock()
		defer mu.Unlock()
		return closed
	}
	write := func(content any) bool {
		line, err := json.Marshal(map[string]any{"type": "user", "message": map[string]any{"role": "user", "content": content}})
		if err != nil || isClosed() {
			return false
		}
		_, err = stdinW.Write(append(line, '\n'))
		return err == nil
	}
	missed := func(text string) {
		if inv.SteerMissed != nil {
			inv.SteerMissed(text)
		}
	}

	stop := make(chan struct{})
	var feeding sync.WaitGroup
	feeding.Add(1)
	go func() {
		defer feeding.Done()
		if !write(content) {
			return
		}
		for {
			select {
			case <-stop:
				return
			case text, ok := <-inv.Steer:
				if !ok {
					return
				}
				if !write([]map[string]any{{"type": "text", "text": steerPrefix + text}}) {
					missed(text)
					return
				}
				mu.Lock()
				steered++
				mu.Unlock()
				select {
				case events <- Event{Kind: "log", Text: "→ 收到插话：" + shorten(text, 80)}:
				case <-stop:
					return
				}
			}
		}
	}()

	p := &claudeParser{events: events, resuming: inv.SessionID != "", costBefore: inv.SessionCostUSD}
	tail := &tailBuffer{}
	onLine := func(line string) {
		p.line(line)
		var head struct {
			Type string `json:"type"`
		}
		if json.Unmarshal([]byte(line), &head) != nil {
			return
		}
		mu.Lock()
		if settle != nil && head.Type != "result" {
			settle.Stop() // a new turn started for the steer: wait for its result
			settle = nil
			steered = 0
		}
		n := steered
		if head.Type == "result" && n > 0 {
			steered = 0
			settle = time.AfterFunc(SteerSettle, closeInput)
		}
		mu.Unlock()
		if head.Type == "result" && n == 0 {
			closeInput()
		}
	}
	started := make(chan struct{})
	var once sync.Once
	lineFn := func(line string) {
		once.Do(func() { close(started) })
		onLine(line)
	}
	go func() {
		select {
		case <-started:
		case <-stop:
		case <-time.After(SteerStartTimeout):
			closeInput()
		}
	}()
	err = runProcess(ctx, cmd, lineFn, tail)
	closeInput()
	close(stop)
	feeding.Wait()
	mu.Lock()
	if settle != nil {
		settle.Stop()
	}
	mu.Unlock()
	res := p.result()
	if err != nil && !p.sawResult {
		if ctx.Err() != nil {
			return res, ctx.Err()
		}
		if res.QuotaHit {
			return res, nil
		}
		return res, fmt.Errorf("claude: %v: %s", err, shorten(tail.String(), 300))
	}
	return res, nil
}
