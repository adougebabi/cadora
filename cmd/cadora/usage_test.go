package main

import (
	"strings"
	"testing"

	"cadora/internal/store"
)

func TestPrintUsage(t *testing.T) {
	var out strings.Builder
	report := store.UsageReport{PMTokens: 30, ProjectTokens: 300, Tasks: []store.TaskUsage{
		{ID: "T-1", Runs: 3, Reworks: 2, Input: 120, Output: 30, Cached: 60, Seconds: 45, Cost: 1.25, CostKnown: true, ReworkTokens: 100},
		{ID: "T-2", Runs: 1, Input: 80, Output: 20, Cached: 20, Cost: 0.75},
	}}
	if err := printUsage(&out, report); err != nil {
		t.Fatal(err)
	}
	got := strings.Join(strings.Fields(out.String()), " ")
	for _, want := range []string{"T-1 3 2 120 30 60 1.2500 45s", "T-2 1 0 80 20 20 — 0s", "完成任务 2", "平均每任务 token 125.0", "平均费用 $1.2500", "缓存命中率 40.0%", "PM 用量占比（期间全项目）10.0%", "打回重做用量占比 40.0%"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in %s", want, got)
		}
	}
}
