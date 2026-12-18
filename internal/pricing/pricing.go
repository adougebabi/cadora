// Package pricing maps model names to per-million-token USD prices (input, output, cache read/write).
//
// Rates were checked against official pricing pages on 2026-12-14. They are static defaults used when an
// engine or provider does not report a cost directly; users can still override PM prices in settings.
package pricing

import (
	"regexp"
	"sort"
	"strings"
)

// Price is USD per 1 million tokens.
type Price struct {
	Input      float64
	Output     float64
	CacheRead  float64
	CacheWrite float64
}

// builtin holds normalized model keys mapped to USD / 1M token prices.
// For models with time-of-day tiers (DeepSeek), the peak rate is stored as the conservative default.
// For models with context-length tiers (Claude Haiku 5.5), the <=100k rate is stored.
var builtin = map[string]Price{
	// ---------- Anthropic Claude ----------
	"claude-haiku-5-5":  {Input: 0.10, Output: 0.50, CacheRead: 0.01, CacheWrite: 0.125},
	"claude-sonnet-5-5": {Input: 2.00, Output: 10.00, CacheRead: 0.10, CacheWrite: 2.50},
	"claude-opus-5-5":   {Input: 4.00, Output: 20.00, CacheRead: 0.20, CacheWrite: 5.00},
	"claude-fable-5-2":  {Input: 8.00, Output: 40.00, CacheRead: 0.20, CacheWrite: 10.00},
	"claude-fable-5-1":  {Input: 10.00, Output: 50.00, CacheRead: 0.25, CacheWrite: 12.50},
	// Previous generation still commonly used by CLIs.
	"claude-sonnet-4-6": {Input: 3.00, Output: 15.00, CacheRead: 0.30, CacheWrite: 3.75},
	"claude-sonnet-4-5": {Input: 3.00, Output: 15.00, CacheRead: 0.30, CacheWrite: 3.75},
	"claude-opus-4-6":   {Input: 5.00, Output: 25.00, CacheRead: 0.50, CacheWrite: 6.25},
	"claude-opus-4-5":   {Input: 5.00, Output: 25.00, CacheRead: 0.50, CacheWrite: 6.25},
	"claude-haiku-4-5":  {Input: 1.00, Output: 5.00, CacheRead: 0.10, CacheWrite: 1.25},

	// ---------- Google Gemini ----------
	"gemini-4-carbon":       {Input: 4.00, Output: 20.00, CacheRead: 0.20, CacheWrite: 4.00},
	"gemini-4-argon":        {Input: 4.00, Output: 20.00, CacheRead: 0.20, CacheWrite: 4.00},
	"gemini-4-neon":         {Input: 3.00, Output: 15.00, CacheRead: 0.15, CacheWrite: 3.00},
	"gemini-4-hydrogen":     {Input: 1.50, Output: 7.50, CacheRead: 0.075, CacheWrite: 1.50},
	"gemini-3.8-flash":      {Input: 0.75, Output: 3.75, CacheRead: 0.075, CacheWrite: 0.75},
	"gemini-3.6-flash":      {Input: 0.75, Output: 3.75, CacheRead: 0.075, CacheWrite: 0.75},
	"gemini-3.5-flash-lite": {Input: 0.30, Output: 2.50, CacheRead: 0.03, CacheWrite: 0.30},
	"gemini-3.1-flash-lite": {Input: 0.25, Output: 1.50, CacheRead: 0.025, CacheWrite: 0.25},

	// ---------- OpenAI / Codex ----------
	"gpt-6.3-astra": {Input: 8.00, Output: 40.00, CacheRead: 0.40, CacheWrite: 10.00},
	"gpt-6.2-astra": {Input: 8.00, Output: 40.00, CacheRead: 0.40, CacheWrite: 10.00},
	"gpt-6.2-sol":   {Input: 2.00, Output: 10.00, CacheRead: 0.10, CacheWrite: 2.50},
	"gpt-6.1-terra": {Input: 1.00, Output: 5.00, CacheRead: 0.05, CacheWrite: 1.25},
	"gpt-6-astra":   {Input: 10.00, Output: 50.00, CacheRead: 1.00, CacheWrite: 12.50},
	"gpt-6-luna":    {Input: 0.10, Output: 0.50, CacheRead: 0.01, CacheWrite: 0.125},
	"gpt-5.3-codex": {Input: 1.75, Output: 14.00, CacheRead: 0.175, CacheWrite: 1.75},
	"gpt-5-codex":   {Input: 1.75, Output: 14.00, CacheRead: 0.175, CacheWrite: 1.75},
	"gpt-5.2":       {Input: 1.75, Output: 14.00, CacheRead: 0.175, CacheWrite: 1.75},
	"gpt-5.1":       {Input: 1.25, Output: 10.00, CacheRead: 0.125, CacheWrite: 1.25},
	"gpt-5":         {Input: 1.25, Output: 10.00, CacheRead: 0.125, CacheWrite: 1.25},
	"gpt-5-mini":    {Input: 0.25, Output: 2.00, CacheRead: 0.025, CacheWrite: 0.25},

	// ---------- DeepSeek (peak rates; off-peak is 0.5x) ----------
	"deepseek-v4.1-flash": {Input: 0.30, Output: 1.20, CacheRead: 0.006, CacheWrite: 0.30},
	"deepseek-flash":      {Input: 0.30, Output: 1.20, CacheRead: 0.006, CacheWrite: 0.30},
	"deepseek-v4-pro":     {Input: 1.32, Output: 3.96, CacheRead: 0.044, CacheWrite: 1.32},
	"deepseek-pro":        {Input: 1.32, Output: 3.96, CacheRead: 0.044, CacheWrite: 1.32},

	// ---------- MiniMax ----------
	"minimax-m3.1-flash": {Input: 0.15, Output: 0.60, CacheRead: 0.015, CacheWrite: 0.15},
	"minimax-3.1-flash":  {Input: 0.15, Output: 0.60, CacheRead: 0.015, CacheWrite: 0.15},
	"minimax-3.1flash":   {Input: 0.15, Output: 0.60, CacheRead: 0.015, CacheWrite: 0.15},
	"minimax-m2.5":       {Input: 0.30, Output: 1.20, CacheRead: 0.03, CacheWrite: 0.30},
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
