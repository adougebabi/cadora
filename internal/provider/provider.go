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
	"os"
	"strings"
	"time"

	"cadora/internal/brand"
)

type Message struct {
	Role       string     `json:"role"` // system, user, assistant, tool
	Content    string     `json:"content"`
	ToolCalls  []ToolCall `json:"tool_calls,omitempty"`
	ToolCallID string     `json:"tool_call_id,omitempty"`
	Name       string     `json:"name,omitempty"`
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
	Message Message
	Usage   Usage
}

type Usage struct {
	PromptTokens     int `json:"prompt_tokens"`
	CompletionTokens int `json:"completion_tokens"`
}

// Provider is one chat model.
type Provider interface {
	Name() string
	Chat(ctx context.Context, req Request) (Response, error)
}

// FromEnv returns the configured provider: an OpenAI-compatible API when <PREFIX>PROVIDER_URL, _KEY and
// _MODEL are set, otherwise the rule-based Mock (so the product works end to end without a key).
func FromEnv() Provider {
	url := os.Getenv(brand.EnvPrefix + "PROVIDER_URL")
	key := os.Getenv(brand.EnvPrefix + "PROVIDER_KEY")
	model := os.Getenv(brand.EnvPrefix + "PROVIDER_MODEL")
	if url != "" && key != "" && model != "" {
		o := &OpenAI{BaseURL: url, Key: key, Model: model}
		// <PREFIX>PROVIDER_PRICE="0.27,1.10" is the USD price per million input and output tokens.
		if in, out, ok := strings.Cut(os.Getenv(brand.EnvPrefix+"PROVIDER_PRICE"), ","); ok {
			fmt.Sscan(strings.TrimSpace(in), &o.PriceIn)
			fmt.Sscan(strings.TrimSpace(out), &o.PriceOut)
		}
		return o
	}
	return Mock{}
}

// ---------- OpenAI-compatible client ----------

type OpenAI struct {
	BaseURL string // e.g. https://api.deepseek.com/v1
	Key     string
	Model   string
	HTTP    *http.Client
	// PriceIn and PriceOut are USD per million tokens (0 when unknown: tokens are still counted).
	PriceIn, PriceOut float64
}

// Cost prices a call's usage for providers that know their price.
func Cost(p Provider, u Usage) float64 {
	if o, ok := p.(*OpenAI); ok {
		return (float64(u.PromptTokens)*o.PriceIn + float64(u.CompletionTokens)*o.PriceOut) / 1e6
	}
	return 0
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
	return Response{Message: parsed.Choices[0].Message, Usage: parsed.Usage}, nil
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
