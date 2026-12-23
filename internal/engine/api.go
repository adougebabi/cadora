package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"cadora/internal/modelhttp"
)

// APIConfig holds the standalone API engine settings supplied with a run.
type APIConfig struct {
	// Protocol is the interface format of the API engine: "anthropic" (Messages API) or "openai"
	// (OpenAI-compatible chat completions).
	Protocol string  `json:"protocol,omitempty"`
	Key      string  `json:"key,omitempty"`
	BaseURL  string  `json:"baseUrl,omitempty"`
	Model    string  `json:"model,omitempty"`
	PriceIn  float64 `json:"priceIn,omitempty"`
	PriceOut float64 `json:"priceOut,omitempty"`
}

// NormalizeProtocol maps the API engine's interface format to "anthropic" or "openai" ("" when unknown).
func NormalizeProtocol(p string) string {
	switch strings.ToLower(strings.TrimSpace(p)) {
	case "", "anthropic":
		return "anthropic"
	case "openai", "openai-compatible", "openai_compatible":
		return "openai"
	}
	return ""
}

// APIEngine is the API engine (T-216, T-217): an Engine of its own, next to the CLI engines, not a mode of
// one of them. Its settings (interface format, base URL, key, model) come with each run (RunSpec.Engine.API)
// and are all it uses: no defaults, no environment key, no mode switch. Registered with empty settings so
// every space declares it (Detect); the space runs it as APIEngine{Conf: …} with the run's settings.
type APIEngine struct {
	Conf APIConfig
}

func (APIEngine) Info() Info { return Info{Key: APIEngineKey, Label: APIEngineLabel} }

// Available: the API engine needs nothing installed, so the space can always declare it. Whether a run can
// start is Missing: settings that are not filled in stop the run before any request.
func (APIEngine) Available() bool { return true }

// Missing lists the settings the API engine still needs, in the words of the settings page (empty: ready).
func (e APIEngine) Missing() []string { return APIEngineMissing(e.Conf) }

// APIEngineMissing lists what the API engine's settings leave out, in the words of Settings → engines → API
// 引擎. An unknown interface format counts as missing: there is no protocol to send the request in.
func APIEngineMissing(c APIConfig) []string {
	var out []string
	if NormalizeProtocol(c.Protocol) == "" {
		out = append(out, "接口格式")
	}
	if strings.TrimSpace(c.BaseURL) == "" {
		out = append(out, "Base URL")
	}
	if strings.TrimSpace(c.Key) == "" {
		out = append(out, "API Key")
	}
	if strings.TrimSpace(c.Model) == "" {
		out = append(out, "模型")
	}
	return out
}

// APIEngineSetupHint is the stop line for an incomplete API engine: what is missing and where to fill it in.
func APIEngineSetupHint(missing []string) string {
	what := "接口格式、Base URL、API Key 和模型"
	if len(missing) > 0 {
		what = strings.Join(missing, "、")
	}
	return "API 引擎还没配置完整（缺 " + what + "）：到「设置 → 引擎 → API 引擎」补上后重试，这次没有发出请求"
}

func (e APIEngine) Run(ctx context.Context, inv Invocation, events chan<- Event) (Result, error) {
	if missing := e.Missing(); len(missing) > 0 {
		return Result{Summary: APIEngineSetupHint(missing), Failure: FailureConfig}, nil
	}
	return runAPI(ctx, apiTarget{
		protocol: NormalizeProtocol(e.Conf.Protocol),
		base:     strings.TrimRight(strings.TrimSpace(e.Conf.BaseURL), "/"),
		model:    strings.TrimSpace(e.Conf.Model),
		key:      strings.TrimSpace(e.Conf.Key),
	}, inv, events)
}

// APIError is a failed call to the model API, sorted into what the person has to do about it.
type APIError struct {
	Kind    string // auth (key invalid or not allowed), balance (no credit), rate_limit, transient, request
	Status  int
	Message string    // the API's own message, redacted
	RetryAt time.Time // rate_limit: when the API says to try again (zero if it did not say)
}

func (e *APIError) Error() string {
	return fmt.Sprintf("模型 API %s（HTTP %d）：%s", e.Reason(), e.Status, e.Message)
}

// Reason is the cause in a few words, in Chinese.
func (e *APIError) Reason() string {
	switch e.Kind {
	case "auth":
		return "API key 无效或没有权限"
	case "balance":
		return "API 账户余额不足"
	case "rate_limit":
		return "API 被限流"
	case "transient":
		return "API 暂时不可用"
	}
	return "API 拒绝了请求"
}

// QuotaSource is the source recorded with the limit (see the store's limit records).
func (e *APIError) QuotaSource() string { return "api_" + e.Kind }

// classifyAPIError sorts an HTTP error from Anthropic, OpenAI or Gemini's OpenAI-compatible endpoint.
func classifyAPIError(status int, body []byte, h http.Header, now time.Time) *APIError {
	var parsed struct {
		Error json.RawMessage `json:"error"`
	}
	msg := strings.TrimSpace(string(body))
	var typ, code string
	if json.Unmarshal(body, &parsed) == nil && len(parsed.Error) > 0 {
		var e struct {
			Type    string `json:"type"`
			Code    any    `json:"code"`
			Status  string `json:"status"`
			Message string `json:"message"`
		}
		if json.Unmarshal(parsed.Error, &e) == nil {
			typ, msg = e.Type, firstNonEmpty(e.Message, msg)
			code = strings.ToLower(fmt.Sprint(e.Code) + " " + e.Status)
		} else {
			var s string
			if json.Unmarshal(parsed.Error, &s) == nil {
				msg = s
			}
		}
	}
	low := strings.ToLower(msg + " " + typ + " " + code)
	e := &APIError{Status: status, Message: shorten(msg, 300)}
	switch {
	case strings.Contains(low, "credit balance") || strings.Contains(low, "insufficient_quota") || strings.Contains(low, "insufficient balance") ||
		strings.Contains(low, "billing") || strings.Contains(low, "exceeded your current quota") || status == 402:
		e.Kind = "balance"
	case status == 401 || status == 403 || typ == "authentication_error" || typ == "permission_error" ||
		strings.Contains(low, "invalid_api_key") || strings.Contains(low, "api_key_invalid") || strings.Contains(low, "api key not valid") || strings.Contains(low, "incorrect api key"):
		e.Kind = "auth"
	case status == 429 || typ == "rate_limit_error" || strings.Contains(low, "resource_exhausted"):
		e.Kind = "rate_limit"
		e.RetryAt = retryAt(h, now)
	case status >= 500 || status == 408 || typ == "overloaded_error" || typ == "api_error":
		e.Kind = "transient"
	default:
		e.Kind = "request"
	}
	return e
}

// retryAt reads when a rate-limited API says to try again: retry-after (seconds or a date), then the
// providers' reset headers. Zero when none is given.
func retryAt(h http.Header, now time.Time) time.Time {
	if v := strings.TrimSpace(h.Get("Retry-After")); v != "" {
		if s, err := strconv.ParseFloat(v, 64); err == nil && s >= 0 {
			return now.Add(time.Duration(s * float64(time.Second)))
		}
		if t, err := http.ParseTime(v); err == nil {
			return t
		}
	}
	var latest time.Time
	for _, name := range []string{"anthropic-ratelimit-requests-reset", "anthropic-ratelimit-tokens-reset", "anthropic-ratelimit-input-tokens-reset", "anthropic-ratelimit-output-tokens-reset"} {
		if t, err := time.Parse(time.RFC3339, strings.TrimSpace(h.Get(name))); err == nil && t.After(latest) {
			latest = t
		}
	}
	for _, name := range []string{"x-ratelimit-reset-requests", "x-ratelimit-reset-tokens"} {
		if d, err := time.ParseDuration(strings.TrimSpace(h.Get(name))); err == nil {
			if t := now.Add(d); t.After(latest) {
				latest = t
			}
		}
	}
	return latest
}

// redact removes the key from text that may be shown or stored.
func redact(s, key string) string {
	if key != "" {
		s = strings.ReplaceAll(s, key, "***")
	}
	return s
}

// apiCall is one tool call the model asked for.
type apiCall struct {
	ID, Name string
	Input    json.RawMessage
}

// apiConv is one conversation with the model in a given wire protocol.
type apiConv interface {
	// step sends the conversation and appends the model's reply to it.
	step(ctx context.Context) (text string, calls []apiCall, usage TokenUsage, err error)
	// results answers the calls of the last reply.
	results(calls []apiCall, outputs []string, failed []bool)
	// appendUser adds a mid-run user steer to the conversation.
	appendUser(text string)
}

type apiHTTP struct {
	client     *http.Client
	url        string
	key        string
	protocol   string
	maxRetries int
	sleep      func(context.Context, time.Duration) error
}

// post sends one request. Transient failures (5xx, overloaded, network) are tried again a few times with a
// growing pause; everything else comes back at once as an *APIError, never retried here.
func (h apiHTTP) post(ctx context.Context, body any) ([]byte, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	var last error
	for attempt := 0; attempt <= h.maxRetries; attempt++ {
		if attempt > 0 {
			if err := h.sleep(ctx, time.Duration(attempt*attempt)*apiRetryPause); err != nil {
				return nil, err
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, h.url, bytes.NewReader(raw))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		if h.protocol == "anthropic" {
			req.Header.Set("x-api-key", h.key)
			req.Header.Set("anthropic-version", "2023-06-01")
		} else {
			req.Header.Set("Authorization", "Bearer "+h.key)
		}
		start := time.Now()
		resp, err := h.client.Do(req)
		elapsed := time.Since(start)
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			log.Printf("engine: api POST %s attempt=%d bytes=%d elapsed=%s err=%v", h.url, attempt+1, len(raw), elapsed.Round(time.Millisecond), err)
			last = &APIError{Kind: "transient", Message: redact(err.Error(), h.key)}
			continue
		}
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
		resp.Body.Close()
		if resp.StatusCode/100 == 2 {
			if elapsed >= 5*time.Second || attempt > 0 {
				log.Printf("engine: api POST %s attempt=%d bytes=%d status=%d elapsed=%s respBytes=%d", h.url, attempt+1, len(raw), resp.StatusCode, elapsed.Round(time.Millisecond), len(data))
			}
			return data, nil
		}
		log.Printf("engine: api POST %s attempt=%d bytes=%d status=%d elapsed=%s", h.url, attempt+1, len(raw), resp.StatusCode, elapsed.Round(time.Millisecond))
		e := classifyAPIError(resp.StatusCode, data, resp.Header, time.Now())
		e.Message = redact(e.Message, h.key)
		if e.Kind != "transient" {
			return nil, e
		}
		last = e
	}
	return nil, last
}

// ---------- Anthropic Messages API ----------

type anthropicConv struct {
	http     apiHTTP
	model    string
	system   string
	tools    []map[string]any
	messages []map[string]any
}

func (c *anthropicConv) step(ctx context.Context) (string, []apiCall, TokenUsage, error) {
	body := map[string]any{
		"model": c.model, "max_tokens": 16000, "system": c.system, "tools": c.tools, "messages": c.messages,
		// Automatic prompt caching: the history up to the last block is read from cache on the next turn.
		"cache_control": map[string]string{"type": "ephemeral"},
	}
	data, err := c.http.post(ctx, body)
	if err != nil {
		return "", nil, TokenUsage{}, err
	}
	var resp struct {
		Model      string            `json:"model"`
		Content    []json.RawMessage `json:"content"`
		StopReason string            `json:"stop_reason"`
		Usage      struct {
			Input       int64 `json:"input_tokens"`
			Output      int64 `json:"output_tokens"`
			CacheRead   int64 `json:"cache_read_input_tokens"`
			CacheCreate int64 `json:"cache_creation_input_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(data, &resp); err != nil {
		return "", nil, TokenUsage{}, fmt.Errorf("模型 API 的回复读不懂：%v", err)
	}
	u := resp.Usage
	usage := TokenUsage{InputTokens: u.Input + u.CacheRead + u.CacheCreate, OutputTokens: u.Output, CachedTokens: u.CacheRead, CacheWriteTokens: u.CacheCreate, Model: resp.Model, Known: true}
	// The reply goes back unchanged (thinking blocks included), as the API requires.
	c.messages = append(c.messages, map[string]any{"role": "assistant", "content": resp.Content})
	var text []string
	var calls []apiCall
	for _, raw := range resp.Content {
		var b struct {
			Type  string          `json:"type"`
			Text  string          `json:"text"`
			ID    string          `json:"id"`
			Name  string          `json:"name"`
			Input json.RawMessage `json:"input"`
		}
		json.Unmarshal(raw, &b)
		switch b.Type {
		case "text":
			text = append(text, b.Text)
		case "tool_use":
			calls = append(calls, apiCall{ID: b.ID, Name: b.Name, Input: b.Input})
		}
	}
	if resp.StopReason == "refusal" {
		return strings.Join(text, "\n"), nil, usage, &APIError{Kind: "request", Status: 200, Message: "模型拒绝继续这个任务（refusal）"}
	}
	return strings.Join(text, "\n"), calls, usage, nil
}

func (c *anthropicConv) results(calls []apiCall, outputs []string, failed []bool) {
	blocks := make([]map[string]any, len(calls))
	for i, call := range calls {
		blocks[i] = map[string]any{"type": "tool_result", "tool_use_id": call.ID, "content": outputs[i], "is_error": failed[i]}
	}
	c.messages = append(c.messages, map[string]any{"role": "user", "content": blocks})
}

func (c *anthropicConv) appendUser(text string) {
	if n := len(c.messages); n > 0 && c.messages[n-1]["role"] == "user" {
		if blocks, ok := c.messages[n-1]["content"].([]map[string]any); ok {
			c.messages[n-1]["content"] = append(blocks, map[string]any{"type": "text", "text": text})
			return
		}
	}
	c.messages = append(c.messages, map[string]any{"role": "user", "content": text})
}

// ---------- OpenAI chat completions (OpenAI, Gemini's OpenAI-compatible endpoint, gateways) ----------

type openaiConv struct {
	http     apiHTTP
	model    string
	tools    []map[string]any
	messages []map[string]any
}

func (c *openaiConv) step(ctx context.Context) (string, []apiCall, TokenUsage, error) {
	data, err := c.http.post(ctx, map[string]any{"model": c.model, "messages": c.messages, "tools": c.tools})
	if err != nil {
		return "", nil, TokenUsage{}, err
	}
	var resp struct {
		Model   string `json:"model"`
		Choices []struct {
			Message json.RawMessage `json:"message"`
		} `json:"choices"`
		Usage struct {
			Prompt     int64 `json:"prompt_tokens"`
			Completion int64 `json:"completion_tokens"`
			Details    struct {
				Cached int64 `json:"cached_tokens"`
			} `json:"prompt_tokens_details"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(data, &resp); err != nil || len(resp.Choices) == 0 {
		return "", nil, TokenUsage{}, fmt.Errorf("模型 API 的回复读不懂：%s", shorten(string(data), 200))
	}
	usage := TokenUsage{InputTokens: resp.Usage.Prompt, OutputTokens: resp.Usage.Completion, CachedTokens: resp.Usage.Details.Cached, Model: resp.Model, Known: true}
	var m struct {
		Content   *string `json:"content"`
		ToolCalls []struct {
			ID       string `json:"id"`
			Function struct {
				Name      string `json:"name"`
				Arguments string `json:"arguments"`
			} `json:"function"`
		} `json:"tool_calls"`
	}
	json.Unmarshal(resp.Choices[0].Message, &m)
	var msg map[string]any
	json.Unmarshal(resp.Choices[0].Message, &msg)
	msg["role"] = "assistant"
	c.messages = append(c.messages, msg)
	var calls []apiCall
	for _, tc := range m.ToolCalls {
		args := json.RawMessage(tc.Function.Arguments)
		if !json.Valid(args) {
			args = json.RawMessage("{}")
		}
		calls = append(calls, apiCall{ID: tc.ID, Name: tc.Function.Name, Input: args})
	}
	text := ""
	if m.Content != nil {
		text = *m.Content
	}
	return text, calls, usage, nil
}

func (c *openaiConv) results(calls []apiCall, outputs []string, _ []bool) {
	for i, call := range calls {
		c.messages = append(c.messages, map[string]any{"role": "tool", "tool_call_id": call.ID, "content": outputs[i]})
	}
}

func (c *openaiConv) appendUser(text string) {
	c.messages = append(c.messages, map[string]any{"role": "user", "content": text})
}

// ---------- the agent loop ----------

type apiTool struct {
	Name, Description string
	Params            map[string]any
}

var apiTools = []apiTool{
	{"bash", "Run a shell command (sh -c) in the repository directory and return its combined output and exit code. Use it to look around (ls, grep, git), build, test and commit.",
		obj(map[string]any{"command": strParam("The command to run")}, "command")},
	{"read_file", "Read a text file. Paths are relative to the repository directory.",
		obj(map[string]any{"path": strParam("File path"), "offset": map[string]any{"type": "integer", "description": "First line to return (1-based, optional)"}, "limit": map[string]any{"type": "integer", "description": "How many lines (optional)"}}, "path")},
	{"write_file", "Create or overwrite a file with the given content.",
		obj(map[string]any{"path": strParam("File path"), "content": strParam("The whole new content")}, "path", "content")},
	{"edit_file", "Replace one exact, unique occurrence of old_string in a file with new_string.",
		obj(map[string]any{"path": strParam("File path"), "old_string": strParam("Text to replace, exactly as in the file, unique"), "new_string": strParam("Replacement text")}, "path", "old_string", "new_string")},
}

func obj(props map[string]any, required ...string) map[string]any {
	return map[string]any{"type": "object", "properties": props, "required": required}
}
func strParam(desc string) map[string]any {
	return map[string]any{"type": "string", "description": desc}
}

const apiSystem = `You are a coding agent working in a git repository on the user's behalf. The working directory is the repository root.
Use the tools to read code, make the changes the task asks for, run the project's checks, and commit your work with git (clear commit messages).
Do not push and do not switch branches: the system pushes the task branch after you finish.
Work on your own without asking questions. When you are done, reply with a short summary of what you changed and how you checked it, without calling a tool.`

// apiRetryPause is the first pause before trying a transient failure again (then 4×, 9×).
var apiRetryPause = 5 * time.Second

// DefaultAPIMaxTurns bounds a run when the bot sets no turn limit.
const DefaultAPIMaxTurns = 150

// apiClient sends the model API requests (tests point the base URL at a fake server).
var apiClient = modelhttp.Client(10 * time.Minute)

// apiTarget is one resolved model API endpoint: everything a run needs to send requests.
type apiTarget struct {
	protocol, base, model, key string
}

// The run's stop causes, as the control plane shows them (Result.Failure, task engineFailure).
const (
	FailureAuth    = "auth"          // the key is invalid or not allowed
	FailureBalance = "balance"       // no credit left
	FailureRate    = "rate"          // rate limited
	FailureNetwork = "network"       // unreachable, timed out or down, after a few tries
	FailureConfig  = "configuration" // settings incomplete: no request was sent
)

// failureOf maps an API error kind to the stop cause shown to people ("" for errors that are not one).
func failureOf(kind string) string {
	switch kind {
	case "auth":
		return FailureAuth
	case "balance":
		return FailureBalance
	case "rate_limit":
		return FailureRate
	case "transient":
		return FailureNetwork
	}
	return ""
}

// runAPI is the agent loop over the model API.
func runAPI(ctx context.Context, t apiTarget, inv Invocation, events chan<- Event) (Result, error) {
	protocol, base, model, key := t.protocol, t.base, t.model, t.key
	h := apiHTTP{client: apiClient, key: key, protocol: protocol, maxRetries: 3, sleep: sleepCtx}
	tools := make([]map[string]any, len(apiTools))
	var conv apiConv
	content, err := inv.userContent(protocol == "anthropic")
	if err != nil {
		return Result{}, err
	}
	if protocol == "anthropic" {
		h.url = base + "/v1/messages"
		for i, t := range apiTools {
			tools[i] = map[string]any{"name": t.Name, "description": t.Description, "input_schema": t.Params}
		}
		conv = &anthropicConv{http: h, model: model, system: apiSystem, tools: tools,
			messages: []map[string]any{{"role": "user", "content": content}}}
	} else {
		h.url = base + "/chat/completions"
		for i, t := range apiTools {
			tools[i] = map[string]any{"type": "function", "function": map[string]any{"name": t.Name, "description": t.Description, "parameters": t.Params}}
		}
		conv = &openaiConv{http: h, model: model, tools: tools,
			messages: []map[string]any{{"role": "system", "content": apiSystem}, {"role": "user", "content": content}}}
	}
	host := base
	if u, err := url.Parse(base); err == nil && u.Host != "" {
		host = u.Host
	}
	send(events, Event{Kind: "log", Text: fmt.Sprintf("API 引擎：%s · %s · %s 接口（不启动 CLI）", host, model, protocol)})

	maxTurns := inv.Limits.MaxTurns
	if maxTurns <= 0 {
		maxTurns = DefaultAPIMaxTurns
	}
	res := Result{Usage: Usage{TokenUsage: TokenUsage{Model: model, Known: true}}}
	tools2 := apiToolbox{dir: inv.Dir, readOnly: inv.ReadOnly, outDir: inv.OutDir, env: inv.Env}
	var lastText string
	for turn := 0; turn < maxTurns; turn++ {
		drainAPISteers(inv.Steer, events, conv)
		text, calls, usage, err := conv.step(ctx)
		res.Usage.InputTokens += usage.InputTokens
		res.Usage.OutputTokens += usage.OutputTokens
		res.Usage.CachedTokens += usage.CachedTokens
		res.Usage.CacheWriteTokens += usage.CacheWriteTokens
		if usage.Model != "" {
			res.Usage.Model = usage.Model
		}
		if err != nil {
			if ctx.Err() != nil {
				return res, ctx.Err()
			}
			var ae *APIError
			if !errors.As(err, &ae) {
				res.Summary = shorten(redact(err.Error(), key), 300)
				return res, nil
			}
			send(events, Event{Kind: "log", Text: "错误：" + ae.Error()})
			res.Failure = failureOf(ae.Kind)
			switch ae.Kind {
			case "auth", "balance", "rate_limit":
				// The run stops where it is; the space keeps the work (see the dev run's quota path) and the
				// control plane shows the reason with a way out instead of retrying.
				res.QuotaHit, res.ResetAt = true, ae.RetryAt
				res.Summary = fmt.Sprintf("%s：%s", ae.Reason(), ae.Message)
				res.Quota = &QuotaReport{Source: ae.QuotaSource(), Raw: fmt.Sprintf("HTTP %d：%s", ae.Status, ae.Message), Account: host, Window: "api"}
				if !ae.RetryAt.IsZero() {
					send(events, Event{Kind: "quota", ResetAt: ae.RetryAt, Text: res.Quota.Raw})
				}
			case "transient":
				// Unreachable or down even after a few tries: stop here with the cause, no more retries.
				res.Summary = shorten(fmt.Sprintf("连不上模型 API（%s），试了 %d 次都没成功：%s。请检查网络和 Base URL 后重试", host, h.maxRetries+1, ae.Message), 300)
			default:
				res.Summary = shorten(ae.Error(), 300)
			}
			return res, nil
		}
		if strings.TrimSpace(text) != "" {
			lastText = text
			send(events, Event{Kind: "log", Text: shorten(text, 2000)})
		}
		if len(calls) == 0 {
			if drainAPISteers(inv.Steer, events, conv) {
				continue
			}
			res.OK, res.Summary = true, shorten(lastText, 2000)
			return res, nil
		}
		outputs := make([]string, len(calls))
		failed := make([]bool, len(calls))
		for i, call := range calls {
			send(events, Event{Kind: "activity", Text: describeCall(call)})
			send(events, Event{Kind: "log", Text: "→ " + describeCall(call)})
			outputs[i], failed[i] = tools2.run(ctx, call)
			if ctx.Err() != nil {
				return res, ctx.Err()
			}
		}
		conv.results(calls, outputs, failed)
	}
	res.Summary = fmt.Sprintf("用完了 %d 轮工具调用还没做完。最后的说明：%s", maxTurns, shorten(lastText, 300))
	return res, nil
}

// drainAPISteers appends any queued mid-run steers to conv and reports whether any were read.
func drainAPISteers(ch <-chan string, events chan<- Event, conv apiConv) bool {
	if ch == nil {
		return false
	}
	got := false
	for {
		select {
		case text, ok := <-ch:
			if !ok {
				return got
			}
			conv.appendUser(steerPrefix + text)
			send(events, Event{Kind: "log", Text: "→ 收到插话：" + shorten(text, 80)})
			got = true
		default:
			return got
		}
	}
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func describeCall(c apiCall) string {
	var in map[string]any
	json.Unmarshal(c.Input, &in)
	switch c.Name {
	case "bash":
		return "bash " + shorten(fmt.Sprint(in["command"]), 120)
	default:
		return c.Name + " " + shorten(fmt.Sprint(in["path"]), 120)
	}
}

// apiToolbox carries out the model's tool calls inside the run's directory.
type apiToolbox struct {
	dir, outDir string
	readOnly    bool
	env         map[string]string
}

const toolOutputCap = 30 << 10

// APICommandTimeout bounds one bash call.
var APICommandTimeout = 15 * time.Minute

func (t apiToolbox) run(ctx context.Context, c apiCall) (string, bool) {
	var in struct {
		Command   string `json:"command"`
		Path      string `json:"path"`
		Offset    int    `json:"offset"`
		Limit     int    `json:"limit"`
		Content   string `json:"content"`
		OldString string `json:"old_string"`
		NewString string `json:"new_string"`
	}
	if err := json.Unmarshal(c.Input, &in); err != nil {
		return "invalid arguments: " + err.Error(), true
	}
	switch c.Name {
	case "bash":
		return t.bash(ctx, in.Command)
	case "read_file":
		p, err := t.path(in.Path, false)
		if err != nil {
			return err.Error(), true
		}
		data, err := os.ReadFile(p)
		if err != nil {
			return err.Error(), true
		}
		lines := strings.SplitAfter(string(data), "\n")
		from := max(in.Offset, 1) - 1
		if from > len(lines) {
			from = len(lines)
		}
		to := len(lines)
		if in.Limit > 0 && from+in.Limit < to {
			to = from + in.Limit
		}
		return capOutput(strings.Join(lines[from:to], "")), false
	case "write_file":
		p, err := t.path(in.Path, true)
		if err != nil {
			return err.Error(), true
		}
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return err.Error(), true
		}
		if err := os.WriteFile(p, []byte(in.Content), 0o644); err != nil {
			return err.Error(), true
		}
		return fmt.Sprintf("wrote %d bytes to %s", len(in.Content), in.Path), false
	case "edit_file":
		p, err := t.path(in.Path, true)
		if err != nil {
			return err.Error(), true
		}
		data, err := os.ReadFile(p)
		if err != nil {
			return err.Error(), true
		}
		switch n := strings.Count(string(data), in.OldString); {
		case in.OldString == "":
			return "old_string is empty", true
		case n == 0:
			return "old_string not found in " + in.Path, true
		case n > 1:
			return fmt.Sprintf("old_string occurs %d times in %s; include more context so it is unique", n, in.Path), true
		}
		info, _ := os.Stat(p)
		mode := os.FileMode(0o644)
		if info != nil {
			mode = info.Mode()
		}
		if err := os.WriteFile(p, []byte(strings.Replace(string(data), in.OldString, in.NewString, 1)), mode); err != nil {
			return err.Error(), true
		}
		return "edited " + in.Path, false
	}
	return "unknown tool " + c.Name, true
}

// path resolves a tool path inside the run's directory (or the output directory of an investigation,
// the only place a read-only run may write).
func (t apiToolbox) path(p string, write bool) (string, error) {
	if strings.TrimSpace(p) == "" {
		return "", errors.New("path is required")
	}
	abs := p
	if !filepath.IsAbs(abs) {
		abs = filepath.Join(t.dir, p)
	}
	abs = filepath.Clean(abs)
	inside := func(root string) bool {
		if root == "" {
			return false
		}
		rel, err := filepath.Rel(filepath.Clean(root), abs)
		return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
	}
	if write && t.readOnly {
		if !inside(t.outDir) {
			return "", fmt.Errorf("this run is read-only; write only under %s", t.outDir)
		}
		return abs, nil
	}
	if !inside(t.dir) && !inside(t.outDir) {
		return "", fmt.Errorf("%s is outside the repository directory", p)
	}
	return abs, nil
}

func (t apiToolbox) bash(ctx context.Context, command string) (string, bool) {
	if strings.TrimSpace(command) == "" {
		return "command is required", true
	}
	cctx, cancel := context.WithTimeout(ctx, APICommandTimeout)
	defer cancel()
	cmd := exec.Command("sh", "-c", "exec 2>&1\n"+command)
	cmd.Dir = t.dir
	cmd.Env = baseEnv(t.env)
	cmd.Stdin = strings.NewReader("")
	var out strings.Builder
	tail := &tailBuffer{}
	err := runProcess(cctx, cmd, func(line string) {
		if out.Len() < 4*toolOutputCap {
			out.WriteString(line)
			out.WriteByte('\n')
		}
	}, tail)
	text := capOutput(out.String())
	switch {
	case err == nil:
		return text + "\n[exit code 0]", false
	case ctx.Err() != nil:
		return text, true
	case cctx.Err() != nil:
		return text + fmt.Sprintf("\n[stopped after %s]", APICommandTimeout), true
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return text + fmt.Sprintf("\n[exit code %d]", ee.ExitCode()), true
	}
	return text + "\n" + err.Error(), true
}

// capOutput keeps the head and the tail of long output.
func capOutput(s string) string {
	if len(s) <= toolOutputCap {
		return s
	}
	half := toolOutputCap / 2
	return s[:half] + fmt.Sprintf("\n…[%d bytes omitted]…\n", len(s)-2*half) + s[len(s)-half:]
}
