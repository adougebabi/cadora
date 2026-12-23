package pricing

import (
	"math"
	"testing"
)

func TestLookupAndNormalize(t *testing.T) {
	cases := []struct {
		model   string
		wantOK  bool
		wantIn  float64
		wantOut float64
	}{
		{"claude-sonnet-5-5", true, 2.00, 10.00},
		{"anthropic/claude-sonnet-4.5-20250929", true, 3.00, 15.00},
		{"claude-opus-5-5-20261101", true, 4.00, 20.00},
		{"gemini-4-hydrogen", true, 1.50, 7.50},
		{"google/gemini-3.8-flash", true, 0.75, 3.75},
		{"gpt-5.3-codex", true, 1.75, 14.00},
		{"gpt-5-mini", true, 0.25, 2.00},
		{"gpt-5-codex", true, 1.75, 14.00},
		{"openai/gpt-5.2-codex", true, 1.75, 14.00},
		{"deepseek-v4.1-flash", true, 0.30, 1.20},
		{"deepseek-pro", true, 1.32, 3.96},
		{"minimax-3.1flash", true, 0.15, 0.60},
		{"MiniMax-M3.1-Flash", true, 0.15, 0.60},
		{"minimax-m2.5", true, 0.30, 1.20},
		{"unknown-local-model", false, 0, 0},
		{"", false, 0, 0},
	}
	for _, tc := range cases {
		p, ok := Lookup(tc.model)
		if ok != tc.wantOK {
			t.Errorf("Lookup(%q) ok = %v, want %v", tc.model, ok, tc.wantOK)
			continue
		}
		if ok && (p.Input != tc.wantIn || p.Output != tc.wantOut) {
			t.Errorf("Lookup(%q) = %+v, want in=%v out=%v", tc.model, p, tc.wantIn, tc.wantOut)
		}
	}
}

func TestLookupGPT6AndSuffixMatching(t *testing.T) {
	cases := []struct {
		model         string
		wantOK        bool
		wantIn        float64
		wantOut       float64
		wantCacheRead float64
	}{
		// Base GPT-6.x models
		{"gpt-6.3-astra", true, 8.00, 40.00, 0.40},
		{"gpt-6.2-astra", true, 8.00, 40.00, 0.40},
		{"gpt-6.2-sol", true, 2.00, 10.00, 0.10},
		{"gpt-6.1-terra", true, 1.00, 5.00, 0.05},
		{"gpt-6-astra", true, 10.00, 50.00, 1.00},
		{"gpt-6-luna", true, 0.10, 0.50, 0.01},

		// Date suffixes (YYYY-MM-DD and YYYYMMDD, with or without provider prefix)
		{"gpt-6.3-astra-2026-01-15", true, 8.00, 40.00, 0.40},
		{"openai/gpt-6.3-astra-2026-01-15", true, 8.00, 40.00, 0.40},
		{"gpt-6.3-astra-20260115", true, 8.00, 40.00, 0.40},
		{"gpt-6.2-sol-2026-01-15", true, 2.00, 10.00, 0.10},

		// Config and custom suffixes
		{"gpt-6.2-sol-high", true, 2.00, 10.00, 0.10},
		{"GPT-6.2-SOL-HIGH", true, 2.00, 10.00, 0.10},
		{"gpt-6.3-astra-high", true, 8.00, 40.00, 0.40},
		{"gpt-6.3-astra-xhigh", true, 8.00, 40.00, 0.40},
		{"gpt-6.3-astra-minimal", true, 8.00, 40.00, 0.40},
		{"gpt-6.3-astra-custom", true, 8.00, 40.00, 0.40},
		{"gpt-6.3-astra:high", true, 8.00, 40.00, 0.40},
		{"gpt-6.3-astra-2026-01-15-high", true, 8.00, 40.00, 0.40},
		{"gpt-6.3-astra-high-2026-01-15", true, 8.00, 40.00, 0.40},

		// Existing -mini model still matches itself and its suffixes
		{"gpt-5-mini-2026-01-15", true, 0.25, 2.00, 0.025},
		{"gpt-5-mini-high", true, 0.25, 2.00, 0.025},

		// Unlisted smaller tier variants and unknown models must fall back to unbilled
		{"gpt-6.3-astra-mini", false, 0, 0, 0},
		{"gpt-6.2-sol-mini", false, 0, 0, 0},
		{"gpt-6.2-sol-nano", false, 0, 0, 0},
		{"gpt-5.2-mini", false, 0, 0, 0},
		{"gpt-5-nano", false, 0, 0, 0},
		{"gemini-3.8-flash-lite", false, 0, 0, 0},
		{"gpt-5.4", false, 0, 0, 0},
		{"gpt-6.9-astra", false, 0, 0, 0},
		{"gpt-7-unknown", false, 0, 0, 0},
	}
	for _, tc := range cases {
		p, ok := Lookup(tc.model)
		if ok != tc.wantOK {
			t.Errorf("Lookup(%q) ok = %v, want %v (price=%+v)", tc.model, ok, tc.wantOK, p)
			continue
		}
		if ok && (p.Input != tc.wantIn || p.Output != tc.wantOut || p.CacheRead != tc.wantCacheRead) {
			t.Errorf("Lookup(%q) = %+v, want in=%v out=%v cacheRead=%v", tc.model, p, tc.wantIn, tc.wantOut, tc.wantCacheRead)
		}
	}
}

func TestNormalizeDateSuffix(t *testing.T) {
	if got := Normalize("openai/gpt-6.3-astra-2026-01-15"); got != "gpt-6.3-astra" {
		t.Fatalf("Normalize(hyphenated date) = %q, want %q", got, "gpt-6.3-astra")
	}
	if got := Normalize("anthropic/claude-sonnet-4.5-20250929"); got != "claude-sonnet-4.5" {
		t.Fatalf("Normalize(compact date) = %q, want %q", got, "claude-sonnet-4.5")
	}
}

func TestExistingGPT5RatesUnchanged(t *testing.T) {
	want := map[string]Price{
		"gpt-5.3-codex": {Input: 1.75, Output: 14.00, CacheRead: 0.175, CacheWrite: 1.75},
		"gpt-5-codex":   {Input: 1.75, Output: 14.00, CacheRead: 0.175, CacheWrite: 1.75},
		"gpt-5.2":       {Input: 1.75, Output: 14.00, CacheRead: 0.175, CacheWrite: 1.75},
		"gpt-5.1":       {Input: 1.25, Output: 10.00, CacheRead: 0.125, CacheWrite: 1.25},
		"gpt-5":         {Input: 1.25, Output: 10.00, CacheRead: 0.125, CacheWrite: 1.25},
		"gpt-5-mini":    {Input: 0.25, Output: 2.00, CacheRead: 0.025, CacheWrite: 0.25},
	}
	for model, w := range want {
		got, ok := Lookup(model)
		got.Thinking = nil // rates only
		if !ok || got != w {
			t.Errorf("Lookup(%q) = (%+v, %v), want (%+v, true)", model, got, ok, w)
		}
	}
}

func TestCalculateGPT6WithCache(t *testing.T) {
	// gpt-6.3-astra: in=8.00, out=40.00, cacheRead=0.40
	// totalIn=1_000_000, cacheRead=800_000 -> uncached=200_000, out=50_000
	// cost = 0.2*8.00 + 0.8*0.40 + 0.05*40.00 = 1.60 + 0.32 + 2.00 = 3.92
	got, ok := Calculate("gpt-6.3-astra", 1_000_000, 50_000, 800_000, 0)
	if !ok {
		t.Fatal("expected gpt-6.3-astra to match")
	}
	if math.Abs(got-3.92) > 1e-9 {
		t.Fatalf("got %v, want 3.92", got)
	}

	// gpt-6.2-sol-high: in=2.00, out=10.00, cacheRead=0.10
	// totalIn=1_000_000, cacheRead=900_000 -> uncached=100_000, out=100_000
	// cost = 0.1*2.00 + 0.9*0.10 + 0.1*10.00 = 0.20 + 0.09 + 1.00 = 1.29
	gotSol, ok := Calculate("gpt-6.2-sol-high", 1_000_000, 100_000, 900_000, 0)
	if !ok {
		t.Fatal("expected gpt-6.2-sol-high to match")
	}
	if math.Abs(gotSol-1.29) > 1e-9 {
		t.Fatalf("got %v, want 1.29", gotSol)
	}
}

func TestCalculateWithCache(t *testing.T) {
	// claude-sonnet-5-5: in=2.00, out=10.00, cacheRead=0.10, cacheWrite=2.50
	// totalIn=1_000_000, cacheRead=600_000, cacheWrite=200_000 -> uncached=200_000
	// cost = (0.2*2.00 + 0.6*0.10 + 0.2*2.50 + 0.1*10.00) = 0.40 + 0.06 + 0.50 + 1.00 = 1.96
	got, ok := Calculate("claude-sonnet-5-5", 1_000_000, 100_000, 600_000, 200_000)
	if !ok {
		t.Fatal("expected model to match")
	}
	if math.Abs(got-1.96) > 1e-9 {
		t.Fatalf("got %v, want 1.96", got)
	}
}

func TestCalculateDeepSeekCacheHit(t *testing.T) {
	// deepseek-v4.1-flash: in=0.30, out=1.20, cacheRead=0.006
	// totalIn=1_000_000, cached=900_000 -> uncached=100_000
	// cost = 0.1*0.30 + 0.9*0.006 + 0.5*1.20 = 0.03 + 0.0054 + 0.60 = 0.6354
	got, ok := Calculate("deepseek-v4.1-flash", 1_000_000, 500_000, 900_000, 0)
	if !ok {
		t.Fatal("expected deepseek model to match")
	}
	if math.Abs(got-0.6354) > 1e-9 {
		t.Fatalf("got %v, want 0.6354", got)
	}
}

func TestChoicesFor(t *testing.T) {
	c := ChoicesFor("anthropic/claude-opus-5-5")
	if !c.Known || c.Off || len(c.Efforts) != 5 || c.Efforts[0] != "low" {
		t.Fatalf("opus 5.5: %+v", c)
	}
	if c := ChoicesFor("gpt-5.2"); !c.Off || c.Efforts[0] != "low" {
		t.Fatalf("gpt-5.2: none is the off choice, not a level: %+v", c)
	}
	if c := ChoicesFor("claude-haiku-4-5"); !c.Off || len(c.Efforts) != 0 {
		t.Fatalf("haiku 4.5: %+v", c)
	}
	if c := ChoicesFor("some-local-model"); c.Known || len(c.Efforts) == 0 {
		t.Fatalf("unknown model offers every level: %+v", c)
	}
}
