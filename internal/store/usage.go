package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
)

// Usage and budgets (design §10). Spend is recorded per run and per PM call; the project's daily budget and
// the per-task run cap are the "Stop" checks: they pause new agent work and ask the person.

// DefaultTaskMaxRuns is used for small and medium tasks when a project does not set taskMaxRuns
// (large tasks get more; see TaskMaxRunsBySize).
const DefaultTaskMaxRuns = 8

func (s *Store) day(ms int64) string {
	return time.UnixMilli(ms).In(s.Now().Location()).Format("2006-01-02")
}

func recordUsage(tx *sql.Tx, day string, now int64, projectID, botID, runID, kind, engineName string, tokens engine.TokenUsage, cost float64, seconds int64) error {
	// The first spending of a day marks which day bots' "cost today" belongs to, so Sweep can reset it later.
	tx.Exec("INSERT OR IGNORE INTO counters(name,value) VALUES('cost_day',?)", strings.ReplaceAll(day, "-", ""))
	_, err := tx.Exec("INSERT INTO usage_ledger(project_id,bot_id,run_id,kind,engine,model,tokens_in,tokens_out,tokens_cached,tokens_cache_write,cost,seconds,day,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
		projectID, botID, runID, kind, engineName, tokens.Model, tokens.InputTokens, tokens.OutputTokens, tokens.CachedTokens, tokens.CacheWriteTokens, cost, seconds, day, now)
	return err
}

// RecordPMUsage books one PM model call against the project and the PM bot.
func (s *Store) RecordPMUsage(projectID string, in, out, cached int64, cost float64) error {
	return s.write([]string{TopicBots}, func(tx *sql.Tx) error {
		now := s.now()
		tokens := engine.TokenUsage{InputTokens: in, OutputTokens: out, CachedTokens: cached}
		if err := recordUsage(tx, s.day(now), now, projectID, projectID+"-pm", "", "pm", "provider", tokens, cost, 0); err != nil {
			return err
		}
		_, err := tx.Exec("UPDATE bots SET cost_today=cost_today+? WHERE project_id=? AND role='pm'", cost, projectID)
		return err
	})
}

// RecordAssistUsage books one helper-model call (summary, failure explanation) against the project and the
// PM bot it works for. kind='assist' keeps it apart from PM's own calls (kind='pm'); engine is the model.
func (s *Store) RecordAssistUsage(projectID, model string, in, out, cached int64, cost float64) error {
	return s.write([]string{TopicBots}, func(tx *sql.Tx) error {
		now := s.now()
		tokens := engine.TokenUsage{InputTokens: in, OutputTokens: out, CachedTokens: cached, Model: model}
		if err := recordUsage(tx, s.day(now), now, projectID, projectID+"-pm", "", "assist", model, tokens, cost, 0); err != nil {
			return err
		}
		_, err := tx.Exec("UPDATE bots SET cost_today=cost_today+? WHERE project_id=? AND role='pm'", cost, projectID)
		return err
	})
}

// Spend is a project's usage over a day.
type Spend struct {
	Day      string  `json:"day"`
	Cost     float64 `json:"cost"`
	Runs     int     `json:"runs"`
	Minutes  int     `json:"minutes"`
	PMTokens int64   `json:"pmTokens"`
	// AssistTokens are the helper model's tokens (summaries, failure explanations), kept apart from PM's.
	AssistTokens int64 `json:"assistTokens"`
	// PMInput and PMCached are PM's prompt tokens and the part of them the model provider read from its
	// prompt cache (PMCached/PMInput is PM's cache hit rate).
	PMInput  int64   `json:"pmInput"`
	PMCached int64   `json:"pmCached"`
	Budget   float64 `json:"budget"`
}

func spendTx(tx *sql.Tx, projectID, day string) Spend {
	sp, _ := readSpend(tx, projectID, day)
	return sp
}

func readSpend(tx *sql.Tx, projectID, day string) (Spend, error) {
	sp := Spend{Day: day}
	var secs int64
	err := tx.QueryRow(`SELECT COALESCE(SUM(cost),0), COALESCE(SUM(CASE WHEN kind='run' THEN 1 ELSE 0 END),0), COALESCE(SUM(seconds),0),
		COALESCE(SUM(CASE WHEN kind='pm' THEN tokens_in+tokens_out ELSE 0 END),0),
		COALESCE(SUM(CASE WHEN kind='assist' THEN tokens_in+tokens_out ELSE 0 END),0),
		COALESCE(SUM(CASE WHEN kind='pm' THEN tokens_in ELSE 0 END),0),
		COALESCE(SUM(CASE WHEN kind='pm' THEN tokens_cached ELSE 0 END),0) FROM usage_ledger WHERE project_id=? AND day=?`, projectID, day).
		Scan(&sp.Cost, &sp.Runs, &secs, &sp.PMTokens, &sp.AssistTokens, &sp.PMInput, &sp.PMCached)
	sp.Minutes = int((secs + 59) / 60)
	return sp, err
}

// SpendToday returns today's usage for a project, with its budget.
func (s *Store) SpendToday(projectID string) (*Spend, error) {
	return s.ReadDB(context.Background(), "spend", projectID).SpendToday(projectID)
}

func (s DBReader) SpendToday(projectID string) (*Spend, error) {
	p, err := s.Project(projectID)
	if err != nil {
		return nil, err
	}
	tx, finish, err := s.begin()
	if err != nil {
		return nil, err
	}
	sp, err := readSpend(tx, projectID, s.day(s.now()))
	finish(err)
	if err != nil {
		return nil, err
	}
	sp.Budget = p.Settings.DailyBudget
	return &sp, nil
}

// overBudget reports whether a project used up today's budget.
func overBudget(tx *sql.Tx, projectID, day string, st model.ProjectSettings) (bool, Spend) {
	sp := spendTx(tx, projectID, day)
	return st.DailyBudget > 0 && sp.Cost >= st.DailyBudget, sp
}

// agentRunsUsed counts a task's finished or running agent runs (dev and design).
func agentRunsUsed(tx *sql.Tx, taskID string) int {
	var n int
	tx.QueryRow("SELECT COUNT(*) FROM runs WHERE task_id=? AND kind IN ('dev','design','investigate','plan') AND repair=0 AND state NOT IN ('queued','canceled','transient')", taskID).Scan(&n)
	return n
}

// resetDailyCost zeroes bots' "spent today" once per local day (called from Sweep).
func (s *Store) resetDailyCost(tx *sql.Tx, now int64) error {
	today := s.day(now)
	var last string
	tx.QueryRow("SELECT CAST(value AS TEXT) FROM counters WHERE name='cost_day'").Scan(&last)
	key := strings.ReplaceAll(today, "-", "")
	if last == key {
		return nil
	}
	if last != "" {
		if _, err := tx.Exec("UPDATE bots SET cost_today=0"); err != nil {
			return err
		}
	}
	_, err := tx.Exec("INSERT INTO counters(name,value) VALUES('cost_day',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", key)
	return err
}

func money(v float64) string { return fmt.Sprintf("$%.2f", v) }
