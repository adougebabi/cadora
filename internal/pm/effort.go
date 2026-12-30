package pm

import (
	"strings"

	"cadora/internal/store"
)

// How hard PM thinks depends on what the turn is for, and code decides it (2026-12-30): passing on a result
// needs no thinking, understanding him needs some, and finding out why something keeps failing needs the
// most. A thinking effort chosen on PM's API engine instance overrides all of this (provider.Request.Effort).
const (
	effortNone  = ""
	effortTalk  = "medium" // his own words, prototypes and merges to judge, scheduled turns
	effortThink = "high"   // triage of stuck work, retrospectives
)

// reportEffort is the thinking for a report-back turn, by the kind of notice it answers.
func reportEffort(reps []*store.Report) string {
	out := effortNone
	for _, r := range reps {
		switch kind, _, _ := strings.Cut(r.Key, ":"); kind {
		case "triage", "stall":
			return effortThink
		case "prototype", "merge_review", "gaps", "cadora_issue":
			out = effortTalk
		}
	}
	return out
}
