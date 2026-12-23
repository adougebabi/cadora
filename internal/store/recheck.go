package store

import (
	"database/sql"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// Recheck only what failed (2026-12-23: a task sent back for one criterion had the AI verify bot judge every
// criterion again, a few minutes and up to two million tokens a round, while three verify runs held every
// slot). After a verification hands the task back to its dev bot — on its own, or by PM — the next
// verification has the AI verify bot judge only the criteria that did not pass; the ones it passed last
// round keep that verdict. Machine checks (recipe, the task's own, regression tests) all run again: they are
// what catches the fix breaking something that passed. When the person sends the task back or reopens it,
// he disagreed with a pass, so everything is judged again.

const flagRecheck = "recheck_failed"

// reusedAIPasses are the criteria the AI verify bot passed last round, which a recheck does not judge again.
func reusedAIPasses(criteria []model.Criterion) []model.Criterion {
	var out []model.Criterion
	for _, c := range criteria {
		if c.Status == "pass" && c.Proof == "ai" && !c.Keep {
			out = append(out, c)
		}
	}
	return out
}

// reusedResults stand in for the verdicts a recheck kept.
func reusedResults(criteria []model.Criterion) []flow.CheckResult {
	var out []flow.CheckResult
	for _, c := range reusedAIPasses(criteria) {
		out = append(out, flow.CheckResult{ID: "ai-" + c.ID, Status: "pass", Criteria: []string{c.ID}, AI: true,
			Summary: "上一轮验收已通过，这轮只复查没过的项，沿用上一轮的结论"})
	}
	return out
}

func rechecking(tx *sql.Tx, taskID string) bool {
	var yes bool
	tx.QueryRow("SELECT EXISTS(SELECT 1 FROM tasks, json_each(tasks.flags) f WHERE tasks.id=? AND f.value=?)", taskID, flagRecheck).Scan(&yes)
	return yes
}
