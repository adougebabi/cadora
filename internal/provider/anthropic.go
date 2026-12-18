package provider

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

// Anthropic is a chat model behind the Anthropic Messages API (an API engine instance with protocol
// "anthropic"). It takes the same Request as the OpenAI-compatible client and gives the same Response, so PM
// does not care which protocol the instance speaks.
type Anthropic struct {
	BaseURL string // without /v1, e.g. https://api.anthropic.com (the same value the API engine uses)
	Key     string
	Model   string
	HTTP    *http.Client
	// PriceIn and PriceOut are USD per million tokens (0: the built-in price table by model name).
	PriceIn, PriceOut float64
	Vision            bool
	Thinking          bool
}

func (a *Anthropic) Name() string                            { return a.Model }
func (a *Anthropic) AcceptsImages() bool                     { return a.Vision }
func (a *Anthropic) pricedModel() (string, float64, float64) { return a.Model, a.PriceIn, a.PriceOut }

func (a *Anthropic) Chat(ctx context.Context, req Request) (Response, error) {
	start := time.Now()
	r, err := a.chat(ctx, req)
	if elapsed := time.Since(start); elapsed >= 2*time.Second {
		thinkingLen := 0
		if r.Message.ReasoningContent != nil {
			thinkingLen = len(*r.Message.ReasoningContent)
		}
		log.Printf("provider: anthropic chat model=%s total=%s in=%d out=%d cached=%d thinking=%d tools=%d reason=%s err=%v",
			firstNonBlank(r.Model, a.Model), elapsed.Round(time.Millisecond),
			r.Usage.PromptTokens, r.Usage.CompletionTokens, r.Usage.PromptTokensDetails.CachedTokens,
			thinkingLen, len(r.Message.ToolCalls), r.FinishReason, err)
	}
	return r, err
}

func (a *Anthropic) chat(ctx context.Context, req Request) (Response, error) {
	res, err := a.post(ctx, req, req.OnDelta != nil)
	if err != nil {
		return Response{}, err
	}
	defer res.Body.Close()
	if req.OnDelta != nil && strings.Contains(res.Header.Get("Content-Type"), "event-stream") {
		return a.readStream(res.Body, req.OnDelta)
	}
	out, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return Response{}, err
	}
	r, err := a.parse(out)
	if err == nil && req.OnDelta != nil && r.Message.Content != "" {
		req.OnDelta(r.Message.Content) // the server ignored "stream" and answered in one piece
	}
	return r, err
}

func (a *Anthropic) post(ctx context.Context, req Request, stream bool) (*http.Response, error) {
	system, messages := anthropicMessages(req.Messages)
	body := map[string]any{
		"model": a.Model, "messages": messages,
		// Automatic prompt caching (as the API engine does): the prefix up to the last block is cached, so the
		// next round of the same turn reads the long project context from cache.
		"cache_control": map[string]string{"type": "ephemeral"},
	}
	if system != "" {
		body["system"] = system
	}
	if len(req.Tools) > 0 {
		tools := make([]map[string]any, 0, len(req.Tools))
		for _, t := range req.Tools {
			schema := t.Function.Parameters
			if schema == nil {
				schema = map[string]any{"type": "object", "properties": map[string]any{}}
			}
			tools = append(tools, map[string]any{"name": t.Function.Name, "description": t.Function.Description, "input_schema": schema})
		}
		body["tools"] = tools
		if req.NoToolCalls {
			body["tool_choice"] = map[string]string{"type": "none"}
		}
	}
	if stream {
		body["stream"] = true
	}
	url := strings.TrimRight(a.BaseURL, "/") + "/v1/messages"
	header := http.Header{}
	header.Set("x-api-key", a.Key)
	header.Set("anthropic-version", "2023-06-01")
	header.Set("Content-Type", "application/json")
	var opts requestOptions
	if !a.Thinking {
		opts.MaxTokens = req.MaxTokens
		if req.DisableThinking {
			opts.ThinkingParam = "thinking"
			opts.ThinkingValue = map[string]any{"type": "disabled"}
		}
	}
	return postCapped(url, a.Model, "max_tokens", opts, func(c outputCap, sendThinking bool) (*http.Response, error) {
		body[c.Field] = c.N
		if sendThinking {
			body["thinking"] = opts.ThinkingValue
		} else {
			delete(body, "thinking")
		}
		return sendJSON(ctx, a.HTTP, url, header, body, stream)
	})
}

// anthropicMessages turns the OpenAI-shaped history PM keeps into the Messages API's: leading system messages
// become the system prompt, later ones a note in the user's turn; tool calls and results become tool_use and
// tool_result blocks; turns of the same role are merged (the API wants them alternating, user first).
func anthropicMessages(in []Message) (string, []map[string]any) {
	var system []string
	type turn struct {
		role   string
		blocks []map[string]any
	}
	var turns []turn
	add := func(role string, blocks ...map[string]any) {
		if len(blocks) == 0 {
			return
		}
		if n := len(turns); n > 0 && turns[n-1].role == role {
			turns[n-1].blocks = append(turns[n-1].blocks, blocks...)
			return
		}
		turns = append(turns, turn{role: role, blocks: blocks})
	}
	text := func(s string) map[string]any { return map[string]any{"type": "text", "text": s} }
	for _, m := range in {
		switch m.Role {
		case "system":
			if len(turns) == 0 {
				system = append(system, m.Content)
			} else if strings.TrimSpace(m.Content) != "" {
				add("user", text("[系统] "+m.Content))
			}
		case "assistant":
			var blocks []map[string]any
			if strings.TrimSpace(m.Content) != "" {
				blocks = append(blocks, text(m.Content))
			}
			for _, tc := range m.ToolCalls {
				input := json.RawMessage(tc.Function.Arguments)
				if !json.Valid(input) || !bytes.HasPrefix(bytes.TrimSpace(input), []byte("{")) {
					input = json.RawMessage("{}")
				}
				blocks = append(blocks, map[string]any{"type": "tool_use", "id": tc.ID, "name": tc.Function.Name, "input": input})
			}
			add("assistant", blocks...)
		case "tool":
			content := m.Content
			if content == "" {
				content = "(空)"
			}
			add("user", map[string]any{"type": "tool_result", "tool_use_id": m.ToolCallID, "content": content})
		default: // user
			var blocks []map[string]any
			for _, u := range m.Images {
				if img := anthropicImage(u); img != nil {
					blocks = append(blocks, img)
				}
			}
			if strings.TrimSpace(m.Content) != "" || len(blocks) == 0 {
				blocks = append(blocks, text(firstNonBlank(m.Content, "(空)")))
			}
			add("user", blocks...)
		}
	}
	if len(turns) == 0 || turns[0].role != "user" {
		turns = append([]turn{{role: "user", blocks: []map[string]any{text("(继续)")}}}, turns...)
	}
	out := make([]map[string]any, len(turns))
	for i, t := range turns {
		out[i] = map[string]any{"role": t.role, "content": t.blocks}
	}
	return strings.Join(system, "\n\n"), out
}

// anthropicImage turns a data URL into an image block (nil for anything else).
func anthropicImage(u string) map[string]any {
	rest, ok := strings.CutPrefix(u, "data:")
	if !ok {
		return nil
	}
	meta, data, ok := strings.Cut(rest, ",")
	media, b64 := strings.CutSuffix(meta, ";base64")
	if !ok || !b64 || media == "" {
		return nil
	}
	return map[string]any{"type": "image", "source": map[string]string{"type": "base64", "media_type": media, "data": data}}
}

func firstNonBlank(v, def string) string {
	if strings.TrimSpace(v) == "" {
		return def
	}
	return v
}

// anthropicReason maps stop_reason onto the finish reasons PM reads (OpenAI's words).
func anthropicReason(r string) string {
	switch r {
	case "end_turn", "stop_sequence":
		return "stop"
	case "tool_use":
		return "tool_calls"
	case "max_tokens":
		return "length"
	}
	return r
}

type anthropicUsage struct {
	Input       int `json:"input_tokens"`
	Output      int `json:"output_tokens"`
	CacheRead   int `json:"cache_read_input_tokens"`
	CacheCreate int `json:"cache_creation_input_tokens"`
}

// usage counts every prompt token (fresh, cache read, cache written) as prompt tokens, cache reads as cached:
// the same meaning the OpenAI-compatible client gives them.
func (u anthropicUsage) usage() Usage {
	var out Usage
	out.PromptTokens = u.Input + u.CacheRead + u.CacheCreate
	out.CompletionTokens = u.Output
	out.PromptTokensDetails.CachedTokens = u.CacheRead
	return out
}

type anthropicBlock struct {
	Type     string          `json:"type"`
	Text     string          `json:"text"`
	Thinking string          `json:"thinking"`
	ID       string          `json:"id"`
	Name     string          `json:"name"`
	Input    json.RawMessage `json:"input"`
}

func (a *Anthropic) parse(out []byte) (Response, error) {
	var parsed struct {
		Model      string           `json:"model"`
		StopReason string           `json:"stop_reason"`
		Content    []anthropicBlock `json:"content"`
		Usage      anthropicUsage   `json:"usage"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return Response{}, fmt.Errorf("unreadable model response: %w", err)
	}
	if parsed.Content == nil && parsed.StopReason == "" {
		return Response{}, errors.New("model returned no content")
	}
	msg := Message{Role: "assistant"}
	var content, thinking strings.Builder
	hasThinking := false
	for _, b := range parsed.Content {
		switch b.Type {
		case "text":
			content.WriteString(b.Text)
		case "thinking":
			hasThinking = true
			thinking.WriteString(b.Thinking)
		case "tool_use":
			args := string(b.Input)
			if args == "" || args == "null" {
				args = "{}"
			}
			msg.ToolCalls = append(msg.ToolCalls, ToolCall{ID: b.ID, Type: "function", Function: FunctionCall{Name: b.Name, Arguments: args}})
		}
	}
	msg.Content = content.String()
	if hasThinking {
		v := thinking.String()
		msg.ReasoningContent = &v
	}
	model := firstNonBlank(parsed.Model, a.Model)
	return Response{FinishReason: anthropicReason(parsed.StopReason), Model: model, Message: msg, Usage: parsed.Usage.usage()}, nil
}

// readStream reads the Messages API's server-sent events, passing text on as it arrives and assembling the same
// complete message a one-piece answer would have.
func (a *Anthropic) readStream(body io.Reader, onDelta func(string)) (Response, error) {
	type block struct {
		typ, id, name string
		text, args    strings.Builder
	}
	var (
		model       string
		blocks      = map[int]*block{}
		order       []int
		usage       anthropicUsage
		reason      string
		done, began bool
	)
	sc := bufio.NewScanner(body)
	sc.Buffer(make([]byte, 64<<10), 8<<20)
	for sc.Scan() {
		data, ok := strings.CutPrefix(strings.TrimSpace(sc.Text()), "data:")
		if !ok {
			continue
		}
		var ev struct {
			Type    string `json:"type"`
			Index   int    `json:"index"`
			Message struct {
				Model string         `json:"model"`
				Usage anthropicUsage `json:"usage"`
			} `json:"message"`
			ContentBlock anthropicBlock `json:"content_block"`
			Delta        struct {
				Type        string `json:"type"`
				Text        string `json:"text"`
				Thinking    string `json:"thinking"`
				PartialJSON string `json:"partial_json"`
				StopReason  string `json:"stop_reason"`
			} `json:"delta"`
			Usage *anthropicUsage `json:"usage"`
			Error struct {
				Type    string `json:"type"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal([]byte(strings.TrimSpace(data)), &ev); err != nil {
			return Response{}, fmt.Errorf("unreadable model stream: %w", err)
		}
		switch ev.Type {
		case "message_start":
			began = true
			model = ev.Message.Model
			usage = ev.Message.Usage
		case "content_block_start":
			b := &block{typ: ev.ContentBlock.Type, id: ev.ContentBlock.ID, name: ev.ContentBlock.Name}
			if b.typ == "text" && ev.ContentBlock.Text != "" {
				b.text.WriteString(ev.ContentBlock.Text)
				onDelta(ev.ContentBlock.Text)
			}
			if _, seen := blocks[ev.Index]; !seen {
				order = append(order, ev.Index)
			}
			blocks[ev.Index] = b
		case "content_block_delta":
			b := blocks[ev.Index]
			if b == nil {
				continue
			}
			switch ev.Delta.Type {
			case "text_delta":
				b.text.WriteString(ev.Delta.Text)
				onDelta(ev.Delta.Text)
			case "thinking_delta":
				b.text.WriteString(ev.Delta.Thinking)
			case "input_json_delta":
				b.args.WriteString(ev.Delta.PartialJSON)
			}
		case "message_delta":
			if ev.Delta.StopReason != "" {
				reason = ev.Delta.StopReason
			}
			if ev.Usage != nil {
				// Counts here are cumulative; the input side is only repeated by some servers.
				usage.Output = ev.Usage.Output
				if ev.Usage.Input > 0 {
					usage.Input = ev.Usage.Input
				}
				if ev.Usage.CacheRead > 0 {
					usage.CacheRead = ev.Usage.CacheRead
				}
				if ev.Usage.CacheCreate > 0 {
					usage.CacheCreate = ev.Usage.CacheCreate
				}
			}
		case "message_stop":
			done = true
		case "error":
			status := 500
			if ev.Error.Type == "overloaded_error" {
				status = 529
			} else if ev.Error.Type == "rate_limit_error" {
				status = 429
			}
			return Response{}, &HTTPError{Status: status, Body: ev.Error.Type + ": " + ev.Error.Message}
		}
		if done {
			break
		}
	}
	if err := sc.Err(); err != nil {
		return Response{}, err
	}
	if !began {
		return Response{}, errors.New("model returned no content")
	}
	msg := Message{Role: "assistant"}
	var content, thinking strings.Builder
	hasThinking := false
	for _, i := range order {
		b := blocks[i]
		switch b.typ {
		case "text":
			content.WriteString(b.text.String())
		case "thinking":
			hasThinking = true
			thinking.WriteString(b.text.String())
		case "tool_use":
			args := strings.TrimSpace(b.args.String())
			if args == "" {
				args = "{}"
			}
			msg.ToolCalls = append(msg.ToolCalls, ToolCall{ID: b.id, Type: "function", Function: FunctionCall{Name: b.name, Arguments: args}})
		}
	}
	msg.Content = content.String()
	if hasThinking {
		v := thinking.String()
		msg.ReasoningContent = &v
	}
	return Response{
		FinishReason: anthropicReason(reason),
		Unconfirmed:  !done && reason == "",
		Model:        firstNonBlank(model, a.Model),
		Message:      msg,
		Usage:        usage.usage(),
	}, nil
}
