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
		{"gpt-5-mini", true, 0.25, 2.00},
		{"gpt-5-codex", true, 1.75, 14.00},
		{"openai/gpt-5.2-codex", true, 1.75, 14.00},
		{"deepseek-v4.1-flash", true, 0.30, 1.20},
		{"deepseek-pro", true, 1.32, 3.96},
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
