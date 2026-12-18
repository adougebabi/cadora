// Package provider is the Provider slot (design §9): the chat model behind PM and the inbox bot.
// The wire format is OpenAI's chat completions with tool calls, which most model APIs speak.
package provider

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"cadora/internal/pricing"
)

type Message struct {
	ReasoningContent *string    `json:"reasoning_content,omitempty"`
	Role             string     `json:"role"` // system, user, assistant, tool
	Content          string     `json:"content"`
	ToolCalls        []ToolCall `json:"tool_calls,omitempty"`
	ToolCallID       string     `json:"tool_call_id,omitempty"`
	Name             string     `json:"name,omitempty"`
	// Images are data URLs sent with a user message to a model that can see images (AcceptsImages). They go
	// out as OpenAI content parts; a message without images keeps the plain string content.
	Images []string `json:"-"`
}

func (m Message) MarshalJSON() ([]byte, error) {
	type plain Message
	if len(m.Images) == 0 {
		return json.Marshal(plain(m))
	}
	parts := []map[string]any{}
	if m.Content != "" {
		parts = append(parts, map[string]any{"type": "text", "text": m.Content})
	}
	for _, u := range m.Images {
		parts = append(parts, map[string]any{"type": "image_url", "image_url": map[string]string{"url": u}})
	}
	return json.Marshal(struct {
		plain
		Content []map[string]any `json:"content"`
	}{plain(m), parts})
}

// ImageCapable is a Provider that can say whether it reads images.
type ImageCapable interface {
	AcceptsImages() bool
}

// AcceptsImages reports whether messages with images may be sent to p.
func AcceptsImages(p Provider) bool {
	p = unwrap(p)
	if c, ok := p.(ImageCapable); ok {
		return c.AcceptsImages()
	}
	return false
}

// WithVision marks a model as able to read images (the person says so in settings).
func WithVision(p Provider, on bool) Provider {
	switch o := p.(type) {
	case *OpenAI:
		o.Vision = on
	case *Anthropic:
		o.Vision = on
	}
	return p
}

// unwrap returns the model a Switch or Fallback is using first.
func unwrap(p Provider) Provider {
	for {
		switch w := p.(type) {
		case *Switch:
			p = w.Current()
		case *Fallback:
			p = w.Primary
		default:
			return p
		}
	}
}

type ToolCall struct {
	ID       string       `json:"id"`
	Type     string       `json:"type"` // "function"
	Function FunctionCall `json:"function"`
}

type FunctionCall struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"` // JSON text
}

type Tool struct {
	Type     string       `json:"type"` // "function"
	Function ToolFunction `json:"function"`
}

type ToolFunction struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
}

type Request struct {
	Messages []Message
	Tools    []Tool
	// NoToolCalls asks for a plain answer while still sending Tools: the prompt prefix (tools included)
	// stays the same as the earlier rounds', so the provider's prefix cache still applies.
	NoToolCalls bool
	// MaxTokens, when > 0, caps the per-request output token limit sent to the provider.
	MaxTokens int
	// DisableThinking asks providers that default to extended thinking/reasoning to turn it off (or use
	// the lowest effort), falling back automatically if a provider rejects the parameter.
	DisableThinking bool
	// OnDelta, when set, asks for the answer as it is written: it receives each new piece of the reply text
	// in order. A round that ends in tool calls may have sent some text first; the caller decides what to keep.
	// The returned Response is the same complete message either way.
	OnDelta func(text string)
}

type Response struct {
	FinishReason string
	Unconfirmed  bool // SSE reached EOF without a finish reason or [DONE].
	Model        string
	Message      Message
	Usage        Usage
	by           Provider // set by Fallback when its backup answered (for pricing)
}

type Usage struct {
	PromptTokens        int `json:"prompt_tokens"`
	CompletionTokens    int `json:"completion_tokens"`
	PromptTokensDetails struct {
		CachedTokens int `json:"cached_tokens"`
	} `json:"prompt_tokens_details"`
	// DeepSeek reports cache reads as prompt_cache_hit_tokens (and the rest as prompt_cache_miss_tokens).
	PromptCacheHitTokens  int `json:"prompt_cache_hit_tokens,omitempty"`
	PromptCacheMissTokens int `json:"prompt_cache_miss_tokens,omitempty"`
}

// normalize folds provider-specific cache fields into PromptTokensDetails.CachedTokens, the one field the
// rest of the code reads.
func (u *Usage) normalize() {
	if u.PromptTokensDetails.CachedTokens == 0 && u.PromptCacheHitTokens > 0 {
		u.PromptTokensDetails.CachedTokens = u.PromptCacheHitTokens
	}
	if u.PromptTokens == 0 && u.PromptCacheHitTokens+u.PromptCacheMissTokens > 0 {
		u.PromptTokens = u.PromptCacheHitTokens + u.PromptCacheMissTokens
	}
}

// Provider is one chat model.
type Provider interface {
	Name() string
	Chat(ctx context.Context, req Request) (Response, error)
}

// New returns an OpenAI-compatible client when url, key and model are all set, otherwise the rule-based
// Mock (so the product works end to end without a key). Prices are USD per million input and output tokens.
func New(url, key, model string, priceIn, priceOut float64) Provider {
	if url != "" && key != "" && model != "" {
		return &OpenAI{BaseURL: url, Key: key, Model: model, PriceIn: priceIn, PriceOut: priceOut}
	}
	return Mock{Delay: 25 * time.Millisecond}
}

// Switch is a Provider whose model can be changed while the server runs (from the app's settings).
type Switch struct {
	mu  sync.RWMutex
	cur Provider
}

func NewSwitch(p Provider) *Switch { return &Switch{cur: p} }

// Set replaces the model; calls already in flight finish on the old one.
func (s *Switch) Set(p Provider) {
	s.mu.Lock()
	s.cur = p
	s.mu.Unlock()
}

// Current returns the model in use now.
func (s *Switch) Current() Provider {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.cur
}

func (s *Switch) Name() string { return s.Current().Name() }

func (s *Switch) Chat(ctx context.Context, req Request) (Response, error) {
	return s.Current().Chat(ctx, req)
}

// ---------- OpenAI-compatible client ----------

type OpenAI struct {
	BaseURL string // e.g. https://api.deepseek.com/v1
	Key     string
	Model   string
	HTTP    *http.Client
	// PriceIn and PriceOut are USD per million tokens (0 when unknown: tokens are still counted).
	PriceIn, PriceOut float64
	// Vision says the model reads images; without it, messages with images are refused before they are sent.
	Vision bool
	// Thinking allows extended thinking/reasoning when the API engine instance opts into it.
	Thinking bool
}

func (o *OpenAI) AcceptsImages() bool { return o.Vision }

// Cost prices a call's usage for providers that know their price or model.
func Cost(p Provider, u Usage) float64 {
	return CostForModel(p, "", u)
}

// priced is a provider that knows its model and, optionally, its price.
type priced interface {
	pricedModel() (model string, priceIn, priceOut float64)
}

func (o *OpenAI) pricedModel() (string, float64, float64) { return o.Model, o.PriceIn, o.PriceOut }

// CostForModel prices a call's usage. Explicit PriceIn/PriceOut on the provider take precedence;
// otherwise the built-in model price table is consulted (including cache-read discounts).
// CachedTokens is treated as a subset of PromptTokens so cached tokens are never double-charged.
func CostForModel(p Provider, model string, u Usage) float64 {
	p = unwrap(p)
	pp, ok := p.(priced)
	if !ok {
		return 0
	}
	own, priceIn, priceOut := pp.pricedModel()
	if model == "" {
		model = own
	}
	totalIn := int64(u.PromptTokens)
	out := int64(u.CompletionTokens)
	cached := int64(u.PromptTokensDetails.CachedTokens)
	if cached > totalIn {
		cached = totalIn
	}
	cost, _ := pricing.CalculateWithRates(model, totalIn, out, cached, 0, priceIn, priceOut)
	return cost
}

func (o *OpenAI) Name() string { return o.Model }

func (o *OpenAI) Chat(ctx context.Context, req Request) (Response, error) {
	start := time.Now()
	var res Response
	var err error
	if req.OnDelta != nil {
		res, err = o.chatStream(ctx, req)
		// Some OpenAI-compatible APIs refuse stream or stream_options: answer in one piece instead.
		var he *HTTPError
		if errors.As(err, &he) && (he.Status == 400 || he.Status == 422) {
			log.Printf("provider: openai stream refused (%d), falling back to non-streaming model=%s", he.Status, o.Model)
			res, err = o.chat(ctx, req)
		}
	} else {
		res, err = o.chat(ctx, req)
	}
	if elapsed := time.Since(start); elapsed >= 2*time.Second {
		thinkingLen := 0
		if res.Message.ReasoningContent != nil {
			thinkingLen = len(*res.Message.ReasoningContent)
		}
		model := res.Model
		if model == "" {
			model = o.Model
		}
		log.Printf("provider: openai chat model=%s total=%s in=%d out=%d cached=%d thinking=%d tools=%d reason=%s err=%v",
			model, elapsed.Round(time.Millisecond),
			res.Usage.PromptTokens, res.Usage.CompletionTokens, res.Usage.PromptTokensDetails.CachedTokens,
			thinkingLen, len(res.Message.ToolCalls), res.FinishReason, err)
	}
	return res, err
}

func (o *OpenAI) post(ctx context.Context, req Request, stream bool) (*http.Response, error) {
	body := map[string]any{"model": o.Model, "messages": req.Messages}
	if len(req.Tools) > 0 {
		body["tools"] = req.Tools
		body["tool_choice"] = "auto"
		if req.NoToolCalls {
			body["tool_choice"] = "none"
		}
	}
	if stream {
		body["stream"] = true
		body["stream_options"] = map[string]any{"include_usage": true}
	}
	url := strings.TrimRight(o.BaseURL, "/") + "/chat/completions"
	header := http.Header{}
	header.Set("Authorization", "Bearer "+o.Key)
	header.Set("Content-Type", "application/json")
	var opts requestOptions
	if !o.Thinking {
		opts.MaxTokens = req.MaxTokens
		if req.DisableThinking {
			opts.ThinkingParam, opts.ThinkingValue = openaiDisableThinking(url, o.Model)
		}
	}
	return postCapped(url, o.Model, "max_tokens", opts, func(c outputCap, sendThinking bool) (*http.Response, error) {
		delete(body, "max_tokens")
		delete(body, "max_completion_tokens")
		body[c.Field] = c.N
		if sendThinking {
			body[opts.ThinkingParam] = opts.ThinkingValue
		} else if opts.ThinkingParam != "" {
			delete(body, opts.ThinkingParam)
		}
		return sendJSON(ctx, o.HTTP, url, header, body, stream)
	})
}

func openaiDisableThinking(url, model string) (string, any) {
	m := strings.ToLower(model)
	u := strings.ToLower(url)
	switch {
	case strings.Contains(m, "deepseek") || strings.Contains(u, "deepseek"):
		return "thinking", map[string]any{"type": "disabled"}
	case strings.HasPrefix(m, "gpt-5"), strings.HasPrefix(m, "o1"), strings.HasPrefix(m, "o3"), strings.HasPrefix(m, "o4"):
		return "reasoning_effort", "low"
	}
	return "", nil
}

// chatStream reads a server-sent-events answer, passing reply text on as it arrives and assembling the same
// complete message (content, tool calls by index, usage) a one-piece answer would have.
func (o *OpenAI) chatStream(ctx context.Context, req Request) (Response, error) {
	res, err := o.post(ctx, req, true)
	if err != nil {
		return Response{}, err
	}
	defer res.Body.Close()
	if ct := res.Header.Get("Content-Type"); !strings.Contains(ct, "event-stream") {
		// The server ignored "stream" and answered in one piece.
		out, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
		if err != nil {
			return Response{}, err
		}
		r, err := o.parse(out)
		if err == nil && r.Message.Content != "" {
			req.OnDelta(r.Message.Content)
		}
		return r, err
	}
	var (
		model             string
		content, thinking strings.Builder
		hasThinking       bool
		calls             []ToolCall
		usage             Usage
		chunks            int
		reason            string
		done              bool
	)
	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 64<<10), 8<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		data, ok := strings.CutPrefix(line, "data:")
		if !ok {
			continue
		}
		data = strings.TrimSpace(data)
		if data == "[DONE]" {
			done = true
			break
		}
		var chunk struct {
			Model   string `json:"model"`
			Choices []struct {
				FinishReason string `json:"finish_reason"`
				Delta        struct {
					ReasoningContent *string `json:"reasoning_content"`
					Content          string  `json:"content"`
					ToolCalls        []struct {
						Index    int    `json:"index"`
						ID       string `json:"id"`
						Type     string `json:"type"`
						Function struct {
							Name      string `json:"name"`
							Arguments string `json:"arguments"`
						} `json:"function"`
					} `json:"tool_calls"`
				} `json:"delta"`
			} `json:"choices"`
			Usage *Usage `json:"usage"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			return Response{}, fmt.Errorf("unreadable model stream: %w", err)
		}
		chunks++
		if chunk.Model != "" {
			model = chunk.Model
		}
		if chunk.Usage != nil {
			usage = *chunk.Usage
		}
		if len(chunk.Choices) == 0 {
			continue
		}
		if r := chunk.Choices[0].FinishReason; r != "" && reason != "length" {
			reason = r
		}
		d := chunk.Choices[0].Delta
		if d.ReasoningContent != nil {
			hasThinking = true
			thinking.WriteString(*d.ReasoningContent)
		}
		if d.Content != "" {
			content.WriteString(d.Content)
			req.OnDelta(d.Content)
		}
		for _, tc := range d.ToolCalls {
			for len(calls) <= tc.Index {
				calls = append(calls, ToolCall{Type: "function"})
			}
			c := &calls[tc.Index]
			if tc.ID != "" {
				c.ID = tc.ID
			}
			if tc.Type != "" {
				c.Type = tc.Type
			}
			c.Function.Name += tc.Function.Name
			c.Function.Arguments += tc.Function.Arguments
		}
	}
	if err := sc.Err(); err != nil {
		return Response{}, err
	}
	if chunks == 0 {
		return Response{}, errors.New("model returned no choices")
	}
	if model == "" {
		model = o.Model
	}
	usage.normalize()
	var reasoning *string
	if hasThinking {
		value := thinking.String()
		reasoning = &value
	}
	return Response{
		FinishReason: reason,
		Unconfirmed:  !done && reason == "",
		Model:        model,
		Message:      Message{Role: "assistant", Content: content.String(), ToolCalls: calls, ReasoningContent: reasoning},
		Usage:        usage,
	}, nil
}

func (o *OpenAI) chat(ctx context.Context, req Request) (Response, error) {
	res, err := o.post(ctx, req, false)
	if err != nil {
		return Response{}, err
	}
	defer res.Body.Close()
	out, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return Response{}, err
	}
	return o.parse(out)
}

// parse reads a one-piece chat completions answer.
func (o *OpenAI) parse(out []byte) (Response, error) {
	var parsed struct {
		Model   string `json:"model"`
		Choices []struct {
			FinishReason string  `json:"finish_reason"`
			Message      Message `json:"message"`
		} `json:"choices"`
		Usage Usage `json:"usage"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return Response{}, fmt.Errorf("unreadable model response: %w", err)
	}
	if len(parsed.Choices) == 0 {
		return Response{}, errors.New("model returned no choices")
	}
	model := parsed.Model
	if model == "" {
		model = o.Model
	}
	parsed.Usage.normalize()
	return Response{FinishReason: parsed.Choices[0].FinishReason, Model: model, Message: parsed.Choices[0].Message, Usage: parsed.Usage}, nil
}

// HTTPError is a non-200 answer from the model API. 429 means rate limited or out of quota.
type HTTPError struct {
	Status int
	Body   string
}

func (e *HTTPError) Error() string {
	b := e.Body
	if len(b) > 300 {
		b = b[:300] + "…"
	}
	return fmt.Sprintf("model API returned %d: %s", e.Status, b)
}
