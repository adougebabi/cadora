// Package provider is the Provider slot (design §9): the chat model behind PM and the inbox bot.
// The wire format is OpenAI's chat completions with tool calls, which most model APIs speak.
package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"cadora/internal/pricing"
)

type Message struct {
	Role       string     `json:"role"` // system, user, assistant, tool
	Content    string     `json:"content"`
	ToolCalls  []ToolCall `json:"tool_calls,omitempty"`
	ToolCallID string     `json:"tool_call_id,omitempty"`
	Name       string     `json:"name,omitempty"`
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
	if sw, ok := p.(*Switch); ok {
		p = sw.Current()
	}
	if c, ok := p.(ImageCapable); ok {
		return c.AcceptsImages()
	}
	return false
}

// WithVision marks an OpenAI-compatible model as able to read images (the person says so in settings).
func WithVision(p Provider, on bool) Provider {
	if o, ok := p.(*OpenAI); ok {
		o.Vision = on
	}
	return p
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
}

type Response struct {
	Model   string
	Message Message
	Usage   Usage
}

type Usage struct {
	PromptTokens        int `json:"prompt_tokens"`
	CompletionTokens    int `json:"completion_tokens"`
	PromptTokensDetails struct {
		CachedTokens int `json:"cached_tokens"`
	} `json:"prompt_tokens_details"`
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
	return Mock{}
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
}

func (o *OpenAI) AcceptsImages() bool { return o.Vision }

// Cost prices a call's usage for providers that know their price or model.
func Cost(p Provider, u Usage) float64 {
	return CostForModel(p, "", u)
}

// CostForModel prices a call's usage. Explicit PriceIn/PriceOut on the provider take precedence;
// otherwise the built-in model price table is consulted (including cache-read discounts).
// CachedTokens is treated as a subset of PromptTokens so cached tokens are never double-charged.
func CostForModel(p Provider, model string, u Usage) float64 {
	if sw, ok := p.(*Switch); ok {
		p = sw.Current()
	}
	o, ok := p.(*OpenAI)
	if !ok {
		return 0
	}
	if model == "" {
		model = o.Model
	}
	totalIn := int64(u.PromptTokens)
	out := int64(u.CompletionTokens)
	cached := int64(u.PromptTokensDetails.CachedTokens)
	if cached > totalIn {
		cached = totalIn
	}
	if o.PriceIn > 0 || o.PriceOut > 0 {
		cacheReadRate := o.PriceIn
		if tp, found := pricing.Lookup(model); found && tp.CacheRead > 0 {
			cacheReadRate = tp.CacheRead
		}
		uncached := totalIn - cached
		return (float64(uncached)*o.PriceIn + float64(cached)*cacheReadRate + float64(out)*o.PriceOut) / 1e6
	}
	cost, _ := pricing.Calculate(model, totalIn, out, cached, 0)
	return cost
}

func (o *OpenAI) Name() string { return o.Model }

func (o *OpenAI) Chat(ctx context.Context, req Request) (Response, error) {
	body := map[string]any{"model": o.Model, "messages": req.Messages}
	if len(req.Tools) > 0 {
		body["tools"] = req.Tools
		body["tool_choice"] = "auto"
	}
	raw, _ := json.Marshal(body)
	hr, err := http.NewRequestWithContext(ctx, "POST", strings.TrimRight(o.BaseURL, "/")+"/chat/completions", bytes.NewReader(raw))
	if err != nil {
		return Response{}, err
	}
	hr.Header.Set("Authorization", "Bearer "+o.Key)
	hr.Header.Set("Content-Type", "application/json")
	client := o.HTTP
	if client == nil {
		client = &http.Client{Timeout: 120 * time.Second}
	}
	res, err := client.Do(hr)
	if err != nil {
		return Response{}, err
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if res.StatusCode != 200 {
		return Response{}, &HTTPError{Status: res.StatusCode, Body: strings.TrimSpace(string(out))}
	}
	var parsed struct {
		Model   string `json:"model"`
		Choices []struct {
			Message Message `json:"message"`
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
	return Response{Model: model, Message: parsed.Choices[0].Message, Usage: parsed.Usage}, nil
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
