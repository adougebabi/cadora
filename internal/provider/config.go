package provider

import (
	"context"
	"errors"
	"strings"
)

// Config is a chat model as an API engine instance describes it.
type Config struct {
	Protocol string // "anthropic" or "openai" (OpenAI-compatible chat completions)
	BaseURL  string // as the API engine takes it: openai up to /v1, anthropic without /v1
	Key      string
	Model    string
	// PriceIn and PriceOut are USD per million tokens (0: the built-in price table by model name).
	PriceIn, PriceOut float64
	Vision            bool
	// Effort is the thinking effort chosen on the instance (EffortOff, EffortAuto or a model level).
	Effort string
}

// FromConfig returns the client for the instance's protocol. The caller checks the config is complete.
func FromConfig(c Config) Provider {
	base := strings.TrimRight(strings.TrimSpace(c.BaseURL), "/")
	if strings.ToLower(strings.TrimSpace(c.Protocol)) == "anthropic" {
		return &Anthropic{BaseURL: base, Key: c.Key, Model: c.Model, PriceIn: c.PriceIn, PriceOut: c.PriceOut, Vision: c.Vision, Effort: c.Effort}
	}
	return &OpenAI{BaseURL: base, Key: c.Key, Model: c.Model, PriceIn: c.PriceIn, PriceOut: c.PriceOut, Vision: c.Vision, Effort: c.Effort}
}

// SetupError is a model that cannot be called as set up (none chosen, switched off, settings missing). Its
// message is for the person: what is wrong and where to fix it.
type SetupError struct{ Message string }

func (e *SetupError) Error() string { return e.Message }

// Unavailable is a Provider standing in for a model that cannot be called; every call fails with Reason.
type Unavailable struct {
	Label  string
	Reason string
}

func (u Unavailable) Name() string { return u.Label }

func (u Unavailable) Chat(context.Context, Request) (Response, error) {
	return Response{}, &SetupError{Message: u.Reason}
}

// Fallback calls Backup when Primary cannot answer: out of quota or rate limited, refused credentials, the
// service down, or unreachable. A call that already streamed text is not repeated.
type Fallback struct {
	Primary, Backup Provider
}

func (f *Fallback) Name() string { return f.Primary.Name() }

func (f *Fallback) AcceptsImages() bool { return AcceptsImages(f.Primary) }

func (f *Fallback) Chat(ctx context.Context, req Request) (Response, error) {
	streamed := false
	first := req
	if req.OnDelta != nil {
		first.OnDelta = func(s string) { streamed = true; req.OnDelta(s) }
	}
	res, err := f.Primary.Chat(ctx, first)
	if err == nil || streamed || ctx.Err() != nil || !switchable(err) {
		return res, err
	}
	second := req
	if !AcceptsImages(f.Backup) {
		second.Messages = withoutImages(req.Messages)
	}
	res, berr := f.Backup.Chat(ctx, second)
	if berr != nil {
		return res, err // the primary's failure is the one to explain
	}
	res.by = f.Backup
	return res, nil
}

// switchable reports whether another model could do what this one failed to.
func switchable(err error) bool {
	var se *SetupError
	if errors.As(err, &se) {
		return true
	}
	var he *HTTPError
	if errors.As(err, &he) {
		switch {
		case he.Status == 401, he.Status == 402, he.Status == 403, he.Status == 429, he.Status >= 500:
			return true
		}
		return false
	}
	return !errors.Is(err, context.Canceled) // network errors
}

func withoutImages(in []Message) []Message {
	out := make([]Message, len(in))
	for i, m := range in {
		m.Images = nil
		out[i] = m
	}
	return out
}

// CostOf prices a response from p, using the backup's price when a Fallback answered with its backup.
func CostOf(p Provider, res Response) float64 {
	if res.by != nil {
		p = res.by
	}
	return CostForModel(p, res.Model, res.Usage)
}
