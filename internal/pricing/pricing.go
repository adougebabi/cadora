// Package pricing maps model names to per-million-token USD prices (input, output, cache read/write).
//
// Rates were checked against official pricing pages on 2026-12-14; thinking settings against the providers'
// thinking/effort docs on 2026-12-23. They are static defaults used when an
// engine or provider does not report a cost directly; users can still override PM prices in settings.
package pricing

import (
	"regexp"
	"sort"
	"strings"
)

// Price is USD per 1 million tokens, plus what the model takes for thinking (nil: not known).
type Price struct {
	Input      float64
	Output     float64
	CacheRead  float64
	CacheWrite float64
	Thinking   *Thinking
}

// Thinking is how a model's thinking can be set through its API.
type Thinking struct {
	// Efforts are the effort levels the API accepts, lowest first, exactly as sent (Anthropic
	// output_config.effort, OpenAI-compatible reasoning_effort). Empty: no level setting, only on/off.
	Efforts []string
	// Off: thinking can be turned off. When false the lowest effort is the closest to off.
	Off bool
}

var (
	claude5     = &Thinking{Efforts: []string{"low", "medium", "high", "xhigh", "max"}}
	claude5Off  = &Thinking{Efforts: []string{"low", "medium", "high", "xhigh", "max"}, Off: true}
	claude46    = &Thinking{Efforts: []string{"low", "medium", "high", "max"}, Off: true}
	claude45    = &Thinking{Efforts: []string{"low", "medium", "high"}, Off: true}
	claudeOnOff = &Thinking{Off: true}

	// Gemini 3.x/4 cannot turn thinking off over the OpenAI-compatible API ("minimal" is the closest).
	geminiLMH   = &Thinking{Efforts: []string{"low", "medium", "high"}}
	geminiLMHX  = &Thinking{Efforts: []string{"low", "medium", "high", "xhigh"}}
	geminiMinLH = &Thinking{Efforts: []string{"minimal", "low", "medium", "high"}}
	geminiMinX  = &Thinking{Efforts: []string{"minimal", "low", "medium", "high", "xhigh"}}
	// Gemini 2.5 is the only generation that turns thinking off (reasoning_effort "none").
	gemini25 = &Thinking{Efforts: []string{"none", "low", "medium", "high"}, Off: true}

	gptLowMax  = &Thinking{Efforts: []string{"low", "medium", "high", "xhigh", "max"}}
	gptNoneMax = &Thinking{Efforts: []string{"none", "low", "medium", "high", "xhigh", "max"}, Off: true}
	gptLowX    = &Thinking{Efforts: []string{"low", "medium", "high", "xhigh"}}
	gptLowHigh = &Thinking{Efforts: []string{"low", "medium", "high"}}
	gpt52      = &Thinking{Efforts: []string{"none", "low", "medium", "high", "xhigh"}, Off: true}
	gpt51      = &Thinking{Efforts: []string{"none", "low", "medium", "high"}, Off: true}
	gpt5       = &Thinking{Efforts: []string{"minimal", "low", "medium", "high"}}

	// DeepSeek: off is thinking {type: disabled}; reasoning_effort takes low/high/max (default high).
	deepseek = &Thinking{Efforts: []string{"low", "high", "max"}, Off: true}
	// MiniMax M4 / M3.1 Flash think at max by default and refuse to turn it off; M3 turns it off with
	// thinking {type: disabled} and ignores reasoning_effort; M2.5 has no setting at all.
	minimax31 = &Thinking{Efforts: []string{"low", "medium", "high", "xhigh", "max"}}
	minimaxM3 = &Thinking{Off: true}
	minimax25 = &Thinking{}
)

// builtin holds normalized model keys mapped to USD / 1M token prices.
// For models with time-of-day tiers (DeepSeek), the peak rate is stored as the conservative default.
// For models with context-length tiers (Claude Haiku 5.5), the <=100k rate is stored.
var builtin = map[string]Price{
	// ---------- Anthropic Claude ----------
	"claude-haiku-5-5":  {Input: 0.10, Output: 0.50, CacheRead: 0.01, CacheWrite: 0.125, Thinking: claude5Off},
	"claude-sonnet-5-5": {Input: 2.00, Output: 10.00, CacheRead: 0.10, CacheWrite: 2.50, Thinking: claude5},
	"claude-opus-5-5":   {Input: 4.00, Output: 20.00, CacheRead: 0.20, CacheWrite: 5.00, Thinking: claude5},
	"claude-fable-5-2":  {Input: 8.00, Output: 40.00, CacheRead: 0.20, CacheWrite: 10.00, Thinking: claude5},
	"claude-fable-5-1":  {Input: 10.00, Output: 50.00, CacheRead: 0.25, CacheWrite: 12.50, Thinking: claude5},
	"claude-mythos-5-2": {Input: 8.00, Output: 40.00, CacheRead: 0.20, CacheWrite: 10.00, Thinking: claude5},
	"claude-mythos-5-1": {Input: 10.00, Output: 50.00, CacheRead: 0.25, CacheWrite: 12.50, Thinking: claude5},
	"claude-fable-5":    {Input: 10.00, Output: 50.00, CacheRead: 1.00, CacheWrite: 12.50, Thinking: claude5},
	"claude-mythos-5":   {Input: 10.00, Output: 50.00, CacheRead: 1.00, CacheWrite: 12.50, Thinking: claude5},
	"claude-opus-5-6":   {Input: 4.00, Output: 20.00, CacheRead: 0.20, CacheWrite: 5.00, Thinking: claude5},
	"claude-sonnet-5-6": {Input: 2.00, Output: 10.00, CacheRead: 0.10, CacheWrite: 2.50, Thinking: claude5},
	"claude-opus-5":     {Input: 5.00, Output: 25.00, CacheRead: 0.50, CacheWrite: 6.25, Thinking: claude5Off},
	"claude-sonnet-5":   {Input: 2.00, Output: 10.00, CacheRead: 0.20, CacheWrite: 2.50, Thinking: claude5Off},
	"claude-opus-4-8":   {Input: 5.00, Output: 25.00, CacheRead: 0.50, CacheWrite: 6.25, Thinking: claude5Off},
	"claude-opus-4-7":   {Input: 5.00, Output: 25.00, CacheRead: 0.50, CacheWrite: 6.25, Thinking: claude5Off},
	// Previous generation still commonly used by CLIs (Sonnet 4.5 is retired, kept for older usage records).
	"claude-sonnet-4-6": {Input: 3.00, Output: 15.00, CacheRead: 0.30, CacheWrite: 3.75, Thinking: claude46},
	"claude-sonnet-4-5": {Input: 3.00, Output: 15.00, CacheRead: 0.30, CacheWrite: 3.75, Thinking: claudeOnOff},
	"claude-opus-4-6":   {Input: 5.00, Output: 25.00, CacheRead: 0.50, CacheWrite: 6.25, Thinking: claude46},
	"claude-opus-4-5":   {Input: 5.00, Output: 25.00, CacheRead: 0.50, CacheWrite: 6.25, Thinking: claude45},
	"claude-haiku-4-5":  {Input: 1.00, Output: 5.00, CacheRead: 0.10, CacheWrite: 1.25, Thinking: claudeOnOff},

	// ---------- Google Gemini ----------
	"gemini-4-carbon":        {Input: 4.00, Output: 20.00, CacheRead: 0.20, CacheWrite: 4.00, Thinking: geminiLMH},
	"gemini-4-argon":         {Input: 4.00, Output: 20.00, CacheRead: 0.20, CacheWrite: 4.00, Thinking: geminiLMH},
	"gemini-helium":          {Input: 1.50, Output: 7.50, CacheRead: 0.075, CacheWrite: 1.50, Thinking: geminiMinX},
	"gemini-4-neon":          {Input: 3.00, Output: 15.00, CacheRead: 0.15, CacheWrite: 3.00, Thinking: geminiLMHX},
	"gemini-4-hydrogen":      {Input: 1.50, Output: 7.50, CacheRead: 0.075, CacheWrite: 1.50, Thinking: geminiLMHX},
	"gemini-3.8-flash":       {Input: 0.75, Output: 3.75, CacheRead: 0.075, CacheWrite: 0.75, Thinking: geminiLMH},
	"gemini-3.6-flash":       {Input: 0.75, Output: 3.75, CacheRead: 0.075, CacheWrite: 0.75, Thinking: geminiMinLH},
	"gemini-3.5-flash-lite":  {Input: 0.30, Output: 2.50, CacheRead: 0.03, CacheWrite: 0.30, Thinking: geminiMinLH},
	"gemini-3.1-flash-lite":  {Input: 0.25, Output: 1.50, CacheRead: 0.025, CacheWrite: 0.25, Thinking: geminiMinLH},
	"gemini-3.1-pro-preview": {Input: 2.00, Output: 12.00, CacheRead: 0.20, CacheWrite: 2.00, Thinking: geminiLMH}, // <=200k prompt rate
	"gemini-3-flash-preview": {Input: 0.50, Output: 3.00, CacheRead: 0.05, CacheWrite: 0.50, Thinking: geminiMinLH},
	"gemini-2.5-flash-lite":  {Input: 0.10, Output: 0.40, CacheRead: 0.01, CacheWrite: 0.10, Thinking: gemini25},

	// ---------- OpenAI / Codex ----------
	"gpt-6.3-astra": {Input: 8.00, Output: 40.00, CacheRead: 0.40, CacheWrite: 10.00, Thinking: gptLowX},
	"gpt-6.2-astra": {Input: 8.00, Output: 40.00, CacheRead: 0.40, CacheWrite: 10.00, Thinking: gptLowMax},
	"gpt-6.2-sol":   {Input: 2.00, Output: 10.00, CacheRead: 0.10, CacheWrite: 2.50, Thinking: gptLowMax},
	"gpt-6.1-terra": {Input: 1.00, Output: 5.00, CacheRead: 0.05, CacheWrite: 1.25, Thinking: gptNoneMax},
	"gpt-6-astra":   {Input: 10.00, Output: 50.00, CacheRead: 1.00, CacheWrite: 12.50, Thinking: gptLowMax},
	"gpt-6-luna":    {Input: 0.10, Output: 0.50, CacheRead: 0.01, CacheWrite: 0.125, Thinking: gptNoneMax},
	"gpt-5.3-codex": {Input: 1.75, Output: 14.00, CacheRead: 0.175, CacheWrite: 1.75, Thinking: gptLowX},
	"gpt-5-codex":   {Input: 1.75, Output: 14.00, CacheRead: 0.175, CacheWrite: 1.75, Thinking: gptLowHigh},
	"gpt-5.2":       {Input: 1.75, Output: 14.00, CacheRead: 0.175, CacheWrite: 1.75, Thinking: gpt52},
	"gpt-5.1":       {Input: 1.25, Output: 10.00, CacheRead: 0.125, CacheWrite: 1.25, Thinking: gpt51},
	"gpt-5":         {Input: 1.25, Output: 10.00, CacheRead: 0.125, CacheWrite: 1.25, Thinking: gpt5},
	"gpt-5-mini":    {Input: 0.25, Output: 2.00, CacheRead: 0.025, CacheWrite: 0.25, Thinking: gpt5},

	// ---------- DeepSeek (peak rates; off-peak is 0.5x) ----------
	"deepseek-v4.1-flash": {Input: 0.30, Output: 1.20, CacheRead: 0.006, CacheWrite: 0.30, Thinking: deepseek},
	"deepseek-flash":      {Input: 0.30, Output: 1.20, CacheRead: 0.006, CacheWrite: 0.30, Thinking: deepseek},
	"deepseek-v4-pro":     {Input: 1.32, Output: 3.96, CacheRead: 0.044, CacheWrite: 1.32, Thinking: deepseek},
	"deepseek-pro":        {Input: 1.32, Output: 3.96, CacheRead: 0.044, CacheWrite: 1.32, Thinking: deepseek},

	// ---------- MiniMax ----------
	"minimax-m4":           {Input: 0.80, Output: 3.10, CacheRead: 0.05, CacheWrite: 0.80, Thinking: minimax31},
	"minimax-m4-highspeed": {Input: 1.60, Output: 6.20, CacheRead: 0.10, CacheWrite: 1.60, Thinking: minimax31},
	"minimax-m3":           {Input: 0.30, Output: 1.20, CacheRead: 0.06, CacheWrite: 0.30, Thinking: minimaxM3}, // standard tier, <=512k input
	"minimax-m3.1-flash":   {Input: 0.15, Output: 0.60, CacheRead: 0.015, CacheWrite: 0.15, Thinking: minimax31},
	"minimax-3.1-flash":    {Input: 0.15, Output: 0.60, CacheRead: 0.015, CacheWrite: 0.15, Thinking: minimax31},
	"minimax-3.1flash":     {Input: 0.15, Output: 0.60, CacheRead: 0.015, CacheWrite: 0.15, Thinking: minimax31},
	"minimax-m2.5":         {Input: 0.30, Output: 1.20, CacheRead: 0.03, CacheWrite: 0.30, Thinking: minimax25},
}

// sortedKeys orders longest keys first so "gpt-5-mini" and "gpt-5-codex" match before "gpt-5".
var sortedKeys = func() []string {
	keys := make([]string, 0, len(builtin))
	for k := range builtin {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if len(keys[i]) != len(keys[j]) {
			return len(keys[i]) > len(keys[j])
		}
		return keys[i] < keys[j]
	})
	return keys
}()

var dateSuffix = regexp.MustCompile(`-(?:\d{4}-\d{2}-\d{2}|\d{8})$`)

// distinctVariantTokens are suffix segments that denote a separately priced model tier rather than
// a configuration or snapshot suffix of the base model.
var distinctVariantTokens = map[string]bool{
	"mini":  true,
	"nano":  true,
	"lite":  true,
	"micro": true,
}

func hasDistinctVariantToken(suffix string) bool {
	tokens := strings.FieldsFunc(suffix, func(r rune) bool {
		return r == '-' || r == '_' || r == ':' || r == '@'
	})
	for _, tok := range tokens {
		if distinctVariantTokens[tok] {
			return true
		}
	}
	return false
}

// Normalize lowercases a model name and removes provider prefixes (e.g. "anthropic/") and trailing date suffixes.
func Normalize(model string) string {
	m := strings.ToLower(strings.TrimSpace(model))
	if i := strings.LastIndex(m, "/"); i >= 0 {
		m = m[i+1:]
	}
	m = dateSuffix.ReplaceAllString(m, "")
	return m
}

// Lookup finds the price for model using exact match, normalized match, or longest prefix match.
func Lookup(model string) (Price, bool) {
	m := Normalize(model)
	if m == "" {
		return Price{}, false
	}
	if p, ok := builtin[m]; ok {
		return p, true
	}
	// Try replacing dots in version segments with dashes (e.g. claude-sonnet-4.5 -> claude-sonnet-4-5).
	dashed := strings.ReplaceAll(m, ".", "-")
	if p, ok := builtin[dashed]; ok {
		return p, true
	}
	for _, k := range sortedKeys {
		for _, cand := range []string{m, dashed} {
			if !strings.HasPrefix(cand, k) {
				continue
			}
			if len(cand) == len(k) {
				return builtin[k], true
			}
			// Inspect the boundary in the original normalized name so a version dot
			// (e.g. "gpt-5.4" vs "gpt-5") is never mistaken for a suffix separator.
			next := m[len(k)]
			if next != '-' && next != '_' && next != ':' && next != '@' {
				continue
			}
			if hasDistinctVariantToken(cand[len(k)+1:]) {
				continue
			}
			return builtin[k], true
		}
	}
	return Price{}, false
}

// Thinking effort settings besides a model's own levels (an API engine instance's effort).
const (
	EffortOff  = "off"  // thinking off, or the lowest level where the model cannot turn it off
	EffortAuto = "auto" // no thinking setting sent: the model's default
)

// knownEfforts are the levels offered for a model the table does not describe.
var knownEfforts = []string{"minimal", "low", "medium", "high", "xhigh", "max"}

// EffortChoices is what an instance running model can pick for thinking.
type EffortChoices struct {
	Efforts []string `json:"efforts"` // levels, lowest first
	Off     bool     `json:"off"`     // "off" really turns thinking off (otherwise it is the lowest level)
	Known   bool     `json:"known"`   // the built-in table describes the model
}

// ChoicesFor returns the thinking choices for model: the table's when it knows the model, else every level.
func ChoicesFor(model string) EffortChoices {
	t := ThinkingOf(model)
	if t == nil {
		return EffortChoices{Efforts: knownEfforts, Off: true}
	}
	var levels []string
	for _, e := range t.Efforts {
		if e != "none" { // "none" is how some APIs say off; it is the "off" choice, not a level
			levels = append(levels, e)
		}
	}
	return EffortChoices{Efforts: levels, Off: t.Off || (len(t.Efforts) > 0 && t.Efforts[0] == "none"), Known: true}
}

// ThinkingOf returns how model's thinking is set (nil when the table does not say).
func ThinkingOf(model string) *Thinking {
	p, ok := Lookup(model)
	if !ok {
		return nil
	}
	return p.Thinking
}

// Calculate computes USD cost for a call where cached and cacheWrite are subsets of totalIn.
// Returns (0, false) when the model is not in the built-in price table.
func Calculate(model string, totalIn, out, cacheRead, cacheWrite int64) (float64, bool) {
	p, ok := Lookup(model)
	if !ok {
		return 0, false
	}
	return Compute(p, totalIn, out, cacheRead, cacheWrite), true
}

// CalculateWithRates computes USD cost using explicit per-million-token rates when > 0, falling back
// to the built-in price table otherwise.
func CalculateWithRates(model string, totalIn, out, cacheRead, cacheWrite int64, priceIn, priceOut float64) (float64, bool) {
	if priceIn <= 0 && priceOut <= 0 {
		return Calculate(model, totalIn, out, cacheRead, cacheWrite)
	}
	p := Price{Input: priceIn, Output: priceOut, CacheRead: priceIn, CacheWrite: priceIn}
	if tp, ok := Lookup(model); ok {
		if tp.CacheRead > 0 {
			p.CacheRead = tp.CacheRead
		}
		if tp.CacheWrite > 0 {
			p.CacheWrite = tp.CacheWrite
		}
	}
	return Compute(p, totalIn, out, cacheRead, cacheWrite), true
}

// Compute computes USD cost from a Price where cacheRead and cacheWrite are subsets of totalIn.
func Compute(p Price, totalIn, out, cacheRead, cacheWrite int64) float64 {
	uncached := totalIn - cacheRead - cacheWrite
	if uncached < 0 {
		uncached = 0
	}
	return (float64(uncached)*p.Input +
		float64(cacheRead)*p.CacheRead +
		float64(cacheWrite)*p.CacheWrite +
		float64(out)*p.Output) / 1e6
}
