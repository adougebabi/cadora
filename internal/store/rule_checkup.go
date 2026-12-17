package store

import (
	"database/sql"
	"fmt"
	"slices"
	"unicode/utf8"

	"cadora/internal/knowledge"
)

// Rule checkup: which rules actually reach the bots they are written for, from what each run's brief
// carried (RunSpec.Knowledge). Rules only grow otherwise; this gives the weekly retrospective the numbers
// to retire, split or narrow them, and the PM proposes the change for the person to approve.
const (
	// RuleCheckupMinRuns is how many bot runs with a brief record the window needs before "never reached"
	// means anything; with fewer (right after an upgrade, a quiet week) only the size and code checks run.
	RuleCheckupMinRuns = 20
	// RuleCheckupMax caps how many rules one retrospective looks at.
	RuleCheckupMax = 6
	// ruleCheckupQuiet: a rule whose change the person turned down is not raised again for this long.
	ruleCheckupQuiet = 28 * 24 * 3600 * 1000
)

// Rule checkup findings, most actionable first.
const (
	RuleEnforced   = "enforced"    // the code does what the rule says: downgrade to a spec note or retire
	RuleTooBig     = "too_big"     // one rule takes over half a brief's budget: split or tighten it
	RuleCrowdedOut = "crowded_out" // briefs that should carry it only ever had room for its title
	RuleUnused     = "unused"      // no run of its roles touched its paths in the window
)

// RuleHealth is one rule the checkup has something to say about.
type RuleHealth struct {
	Path       string   `json:"path"`
	Title      string   `json:"title"`
	Roles      []string `json:"roles,omitempty"`
	Paths      []string `json:"paths,omitempty"`
	Runes      int      `json:"runes"`
	Full       int      `json:"full"`   // runs whose brief carried it in full
	Listed     int      `json:"listed"` // runs whose brief carried only its title
	EnforcedBy string   `json:"enforcedBy,omitempty"`
	Finding    string   `json:"finding"`
	Note       string   `json:"note"` // the finding in words, for the PM
}

// RuleCheckup looks at the project's rules against the briefs of bot runs started in [since, until). runs
// is how many runs had a brief record; below RuleCheckupMinRuns no rule is called crowded out or unused.
func (s *Store) RuleCheckup(projectID string, since, until int64) (out []RuleHealth, runs int, err error) {
	k, err := s.Knowledge(projectID)
	if err != nil || k.Base == nil {
		return nil, 0, err
	}
	full, listed := map[string]int{}, map[string]int{}
	rows, err := s.db.Query(`SELECT json_extract(r.spec,'$.knowledge') FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE t.project_id=? AND r.started>=? AND r.started<? AND json_extract(r.spec,'$.knowledge') IS NOT NULL`, projectID, since, until)
	if err != nil {
		return nil, 0, err
	}
	for rows.Next() {
		var raw sql.NullString
		if err := rows.Scan(&raw); err != nil {
			rows.Close()
			return nil, 0, err
		}
		var use KnowledgeUse
		decodeJSON(raw.String, &use)
		runs++
		for _, p := range use.Full {
			full[p]++
		}
		for _, p := range use.Listed {
			listed[p]++
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	quiet, err := s.recentRuleProposals(projectID, until)
	if err != nil {
		return nil, 0, err
	}
	for _, d := range k.Base.Docs {
		if d.Kind != knowledge.KindCorrection || !d.Effective() || quiet[d.Path] {
			continue
		}
		h := RuleHealth{Path: d.Path, Title: d.Title, Roles: d.Roles, Paths: d.Paths, EnforcedBy: d.EnforcedBy,
			Runes: utf8.RuneCountInString(d.Body), Full: full[d.Path], Listed: listed[d.Path]}
		forBots := len(d.Roles) == 0 || slices.ContainsFunc(d.Roles, func(r string) bool { return r != knowledge.RolePM })
		switch {
		case d.EnforcedBy != "":
			h.Finding, h.Note = RuleEnforced, fmt.Sprintf("代码已经在做（%s），bot 只在改这段代码时才需要它；可以退休，或改写成这段代码的说明", d.EnforcedBy)
		case h.Runes > KnowledgeBudget/2:
			h.Finding, h.Note = RuleTooBig, fmt.Sprintf("单条 %d 字，超过简报预算（%d 字）的一半，几乎总是只能送到标题；拆成几条按 paths 或 roles 分开的小规则，或精简", h.Runes, KnowledgeBudget)
		case !forBots || runs < RuleCheckupMinRuns:
			continue // written for the PM only, or not enough runs to judge reach
		case h.Full == 0 && h.Listed > 0:
			h.Finding, h.Note = RuleCrowdedOut, fmt.Sprintf("%d 次运行该带它，都只放下了标题，一次全文都没有；精简它，或把 roles、paths 收窄，让它在更少但更相关的任务里送全文", h.Listed)
		case h.Full == 0 && h.Listed == 0:
			h.Finding, h.Note = RuleUnused, fmt.Sprintf("%d 次 bot 运行里没有一次用到它（角色或改动范围都没对上）；如果它说的事已经不会再发生就退休，否则检查 roles 和 paths 写得对不对", runs)
		default:
			continue
		}
		out = append(out, h)
	}
	order := map[string]int{RuleEnforced: 0, RuleTooBig: 1, RuleCrowdedOut: 2, RuleUnused: 3}
	slices.SortStableFunc(out, func(a, b RuleHealth) int { return order[a.Finding] - order[b.Finding] })
	if len(out) > RuleCheckupMax {
		out = out[:RuleCheckupMax]
	}
	return out, runs, nil
}

// recentRuleProposals is the rules (repository paths) with a proposal still open,
// or turned down within ruleCheckupQuiet: the checkup leaves them alone instead of asking again.
func (s *Store) recentRuleProposals(projectID string, now int64) (map[string]bool, error) {
	rows, err := s.db.Query(`SELECT path FROM knowledge_proposals WHERE project_id=? AND path LIKE ?
		AND (state='open' OR state='rejected' AND reviewer<>'新提案替换' AND COALESCE(NULLIF(reviewed,0),created)>=?)`,
		projectID, knowledge.RulesDir+"/%", now-ruleCheckupQuiet)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		out[p] = true
	}
	return out, rows.Err()
}
