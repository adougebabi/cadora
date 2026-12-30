package provider

import (
	"slices"
	"strings"

	"cadora/internal/pricing"
)

// Thinking effort of an API engine instance (Config.Effort). Besides these, the value is one of the model's
// levels (pricing.Thinking.Efforts), sent as is.
const (
	// EffortOff (or "") keeps thinking off where the model allows it, else at its lowest level, and caps a
	// call's output at Request.MaxTokens. Only requests with DisableThinking ask for it.
	EffortOff = pricing.EffortOff
	// EffortAuto sends no thinking setting: the model's own default, output uncapped.
	EffortAuto = pricing.EffortAuto
)

// effortFor is the effort a request runs at: the instance's, or the request's own when the instance leaves
// thinking off and the model takes that level.
func effortFor(model, instance string, req Request) string {
	if req.Effort == "" || (instance != "" && instance != EffortOff) {
		return instance
	}
	if t := pricing.ThinkingOf(model); t != nil && slices.Contains(t.Efforts, req.Effort) {
		return req.Effort
	}
	return instance
}

// anthropicThinking is the request shape for an Anthropic Messages model at effort.
func anthropicThinking(model, effort string, req Request) requestOptions {
	effort = effortFor(model, effort, req)
	switch effort {
	case EffortAuto:
		return requestOptions{}
	case "", EffortOff:
		opts := requestOptions{MaxTokens: req.MaxTokens}
		if !req.DisableThinking {
			return opts
		}
		if t := pricing.ThinkingOf(model); t != nil && !t.Off && len(t.Efforts) > 0 {
			// Models that cannot turn thinking off (Opus 5.5, Fable, Sonnet 5.5) refuse "disabled": run them at
			// their lowest effort instead of their default.
			opts.Optional = []optionalParam{anthropicEffort(t.Efforts[0])}
			return opts
		}
		opts.Optional = []optionalParam{{Name: "thinking", Value: map[string]any{"type": "disabled"}}}
		return opts
	}
	// Adaptive thinking is on by default on Claude 5 models but has to be asked for on 4.6-4.8; a model that
	// does not know it refuses it and runs with the effort alone.
	return requestOptions{Optional: []optionalParam{
		{Name: "thinking", Value: map[string]any{"type": "adaptive"}},
		anthropicEffort(effort),
	}}
}

func anthropicEffort(level string) optionalParam {
	return optionalParam{Name: "output_config", Value: map[string]any{"effort": level}, Match: "effort"}
}

// openaiThinking is the request shape for an OpenAI-compatible model at effort.
func openaiThinking(url, model, effort string, req Request) requestOptions {
	effort = effortFor(model, effort, req)
	switch effort {
	case EffortAuto:
		return requestOptions{}
	case "", EffortOff:
		opts := requestOptions{MaxTokens: req.MaxTokens}
		if !req.DisableThinking {
			return opts
		}
		// The lowest level is "none" where the API turns thinking off that way, else the closest to off. Models
		// that turn it off another way (DeepSeek's thinking object) use that instead.
		if t := pricing.ThinkingOf(model); t != nil && len(t.Efforts) > 0 && (!t.Off || t.Efforts[0] == "none") {
			opts.Optional = []optionalParam{{Name: "reasoning_effort", Value: t.Efforts[0]}}
			return opts
		}
		if name, value := openaiDisableThinking(url, model); name != "" {
			opts.Optional = []optionalParam{{Name: name, Value: value}}
		}
		return opts
	}
	return requestOptions{Optional: []optionalParam{{Name: "reasoning_effort", Value: effort}}}
}

func openaiDisableThinking(url, model string) (string, any) {
	m := strings.ToLower(model)
	u := strings.ToLower(url)
	switch {
	case strings.Contains(m, "deepseek") || strings.Contains(u, "deepseek"), strings.HasPrefix(m, "minimax-m3"):
		return "thinking", map[string]any{"type": "disabled"}
	case strings.HasPrefix(m, "gpt-5"), strings.HasPrefix(m, "o1"), strings.HasPrefix(m, "o3"), strings.HasPrefix(m, "o4"):
		return "reasoning_effort", "low"
	}
	return "", nil
}
