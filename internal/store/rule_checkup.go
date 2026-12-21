package store

import (
	"database/sql"
	"fmt"
	"slices"
	"strings"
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
	RuleCrowdedOut = "crowded_out" // an old-style rule briefs only ever had room to title
	RuleUnused     = "unused"      // no run of its roles touched its paths in the window
	RuleRepeat     = "repeat"      // hit by two or more tasks and still no check: write the check
	RuleOverlap    = "overlap"     // its domain holds more than ruleDomainMax rules: look for ones to merge
	RuleUnshaped   = "unshaped"    // written before rules had a domain and an assertion: rewrite or retire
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
	Domain     string   `json:"domain,omitempty"`
	Origin     []string `json:"origin,omitempty"`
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
	crowded := crowdedDomains(k.Base)
	for _, d := range k.Base.Docs {
		if d.Kind != knowledge.KindCorrection || !d.Effective() || quiet[d.Path] || d.Pack != "" {
			continue
		}
		h := RuleHealth{Path: d.Path, Title: d.Title, Roles: d.Roles, Paths: d.Paths, EnforcedBy: d.EnforcedBy, Domain: d.Domain, Origin: d.Origin,
			Runes: utf8.RuneCountInString(d.Body), Full: full[d.Path], Listed: listed[d.Path]}
		forBots := len(d.Roles) == 0 || slices.ContainsFunc(d.Roles, func(r string) bool { return r != knowledge.RolePM })
		checked := d.Check != "" && d.Check != knowledge.CheckTodo
		reach := forBots && runs >= RuleCheckupMinRuns // enough runs to judge whether briefs carried it
		switch {
		case d.EnforcedBy != "":
			h.Finding, h.Note = RuleEnforced, fmt.Sprintf("代码已经在做（%s），bot 只在改这段代码时才需要它；可以退休，或改写成这段代码的说明", d.EnforcedBy)
		case len(d.Origin) >= 2 && !checked:
			h.Finding, h.Note = RuleRepeat, fmt.Sprintf("已经有 %d 个任务（%s）撞上这条，它还没有机器检查；建任务把断言写成检查，写好后把 check 改成检查的路径", len(d.Origin), strings.Join(d.Origin, "、"))
		case crowded[d.Path] != "":
			h.Finding, h.Note = RuleOverlap, crowded[d.Path]
		case h.Runes > KnowledgeBudget/2:
			h.Finding, h.Note = RuleTooBig, fmt.Sprintf("单条 %d 字，超过简报预算（%d 字）的一半；拆成几条，或删掉背景只留做法", h.Runes, KnowledgeBudget)
		case reach && !d.Shaped() && h.Full == 0 && h.Listed > 0:
			// A rule with an assertion travels as that line; an old one only had its title and a summary.
			h.Finding, h.Note = RuleCrowdedOut, fmt.Sprintf("%d 次运行该带它，都只放下了标题和摘要；改写成一句断言（简报一定会带上这一句），或收窄 roles、paths", h.Listed)
		case reach && h.Full == 0 && h.Listed == 0:
			h.Finding, h.Note = RuleUnused, fmt.Sprintf("%d 次 bot 运行里没有一次用到它（角色或改动范围都没对上）；如果它说的事已经不会再发生就退休，否则检查 roles 和 paths 写得对不对", runs)
		case !d.Shaped():
			h.Finding, h.Note = RuleUnshaped, "还是旧写法（没有 domain 和 assert）：改写成一句客观断言并配检查，说的事已经由代码保证或不再发生就退休"
		default:
			continue
		}
		out = append(out, h)
	}
	order := map[string]int{RuleEnforced: 0, RuleRepeat: 1, RuleOverlap: 2, RuleTooBig: 3, RuleCrowdedOut: 4, RuleUnused: 5, RuleUnshaped: 6}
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

// ruleDomainMax is how many rules one domain may hold before the checkup asks whether some can merge.
const ruleDomainMax = 6

// crowdedDomains maps the first rule of every domain holding more than ruleDomainMax effective rules to a
// note listing them: a domain that keeps growing is where patches pile up on the same problem.
func crowdedDomains(b *knowledge.Base) map[string]string {
	out := map[string]string{}
	seen := map[string]bool{}
	for _, d := range b.Docs {
		if !d.IsRule() || !d.Effective() || d.Domain == "" || d.Pack != "" || seen[d.Domain] {
			continue
		}
		seen[d.Domain] = true
		in := slices.DeleteFunc(b.RulesIn(d.Domain), func(r knowledge.Doc) bool { return r.Pack != "" })
		if len(in) <= ruleDomainMax {
			continue
		}
		ids := make([]string, len(in))
		for i, r := range in {
			ids[i] = r.ID
		}
		out[in[0].Path] = fmt.Sprintf("领域 %s 已有 %d 条规则（%s）：看看哪些说的是同一件事，合并成一条（origin 并到留下的那条），或者能由一个检查一起覆盖", d.Domain, len(in), strings.Join(ids, "、"))
	}
	return out
}
