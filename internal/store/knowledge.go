package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path"
	"slices"
	"sort"
	"strings"
	"testing/fstest"
	"unicode/utf8"

	"cadora/internal/brand"
	"cadora/internal/flow"
	"cadora/internal/knowledge"
	"cadora/internal/model"
)

// Knowledge layer (design §2.4): direction, specs, design spec, decisions and correction rules live in the
// repository under .cadora/. Spaces upload a snapshot of the target branch's knowledge files; PM, briefs
// and the person read it from here. Changes are proposals the person approves; an approved proposal becomes
// a knowledge task that commits the files and goes through the normal merge queue.

const (
	maxKnowledgeFiles = 300
	maxKnowledgeBytes = 1 << 20
)

// KnowledgeWant asks a space to refresh a project's knowledge snapshot (sent with the hello answer).
type KnowledgeWant struct {
	ProjectID string `json:"projectId"`
	Repo      string `json:"repo"`
	Target    string `json:"target"`
	Have      string `json:"have"` // sha of the snapshot the control plane holds
}

// KnowledgeRefresh is how often a snapshot is reconfirmed when nothing marked it stale.
const KnowledgeRefresh = 10 * 60 * 1000

func knowledgeWants(tx *sql.Tx, spaceID string, now int64) []KnowledgeWant {
	rows, err := tx.Query(`SELECT p.id, p.repo, p.target_branch, p.settings, COALESCE(k.sha,''), COALESCE(k.at,0), COALESCE(k.stale,1)
		FROM projects p LEFT JOIN knowledge_snapshots k ON k.project_id=p.id`)
	if err != nil {
		return nil
	}
	type row struct {
		w        KnowledgeWant
		settings string
		at       int64
		stale    int
	}
	var all []row
	for rows.Next() {
		var r row
		rows.Scan(&r.w.ProjectID, &r.w.Repo, &r.w.Target, &r.settings, &r.w.Have, &r.at, &r.stale)
		all = append(all, r)
	}
	rows.Close()
	out := []KnowledgeWant{}
	for _, r := range all {
		var st model.ProjectSettings
		decodeJSON(r.settings, &st)
		if r.w.Repo == "" || !spaceAllowed(tx, r.w.ProjectID, spaceID, "dev", st) {
			continue
		}
		if r.stale == 1 || r.w.Have == "" || now-r.at > KnowledgeRefresh {
			out = append(out, r.w)
		}
	}
	return out
}

// markKnowledgeStale: the target branch moved, so the snapshot should be refreshed at the next hello.
func markKnowledgeStale(tx *sql.Tx, projectID string) {
	tx.Exec("UPDATE knowledge_snapshots SET stale=1 WHERE project_id=?", projectID)
}

// SaveKnowledge stores a space's snapshot of a project's knowledge at a target-branch commit. With
// unchanged, the space only confirms the snapshot the control plane already has.
func (s *Store) SaveKnowledge(spaceID, projectID, sha string, files map[string]string, unchanged bool) error {
	if len(files) > maxKnowledgeFiles {
		return fail(413, "TOO_LARGE", "too many knowledge files (%d, at most %d)", len(files), maxKnowledgeFiles)
	}
	total := 0
	for p, c := range files {
		if !knowledge.IsKnowledgePath(p) {
			return fail(400, "INVALID", "%s is not a knowledge file", p)
		}
		total += len(c)
	}
	if total > maxKnowledgeBytes {
		return fail(413, "TOO_LARGE", "knowledge files are larger than 1 MB")
	}
	return s.write([]string{TopicProjects}, func(tx *sql.Tx) error {
		var st model.ProjectSettings
		var raw string
		if err := tx.QueryRow("SELECT settings FROM projects WHERE id=?", projectID).Scan(&raw); err != nil {
			return notFound("project", projectID)
		}
		decodeJSON(raw, &st)
		if !spaceAllowed(tx, projectID, spaceID, "dev", st) && !spaceAllowed(tx, projectID, spaceID, "verify", st) {
			return fail(403, "FORBIDDEN", "this space does not work on project %s", projectID)
		}
		if unchanged {
			_, err := tx.Exec("UPDATE knowledge_snapshots SET at=?, stale=0 WHERE project_id=? AND sha=?", s.now(), projectID, sha)
			return err
		}
		if files == nil {
			files = map[string]string{}
		}
		_, err := tx.Exec(`INSERT INTO knowledge_snapshots(project_id,sha,files,at,stale) VALUES(?,?,?,?,0)
			ON CONFLICT(project_id) DO UPDATE SET sha=excluded.sha, files=excluded.files, at=excluded.at, stale=0`, projectID, sha, encodeJSON(files), s.now())
		return err
	})
}

// SaveRecipe keeps the verification recipe (flow.RecipePath) a space read on the target branch next to the
// knowledge snapshot, so PM knows what verification provides when it writes checks. "" means there is none.
// It is sent with every knowledge sync, after SaveKnowledge, so it follows the target branch.
func (s *Store) SaveRecipe(spaceID, projectID, raw string) error {
	if len(raw) > 64<<10 {
		raw = ""
	}
	return s.write(nil, func(tx *sql.Tx) error {
		var st model.ProjectSettings
		var settings, files string
		if err := tx.QueryRow("SELECT p.settings, COALESCE(k.files,'') FROM projects p LEFT JOIN knowledge_snapshots k ON k.project_id=p.id WHERE p.id=?", projectID).Scan(&settings, &files); err != nil {
			return notFound("project", projectID)
		}
		decodeJSON(settings, &st)
		if !spaceAllowed(tx, projectID, spaceID, "dev", st) && !spaceAllowed(tx, projectID, spaceID, "verify", st) {
			return fail(403, "FORBIDDEN", "this space does not work on project %s", projectID)
		}
		if files == "" {
			return nil // no snapshot yet: the next sync brings both
		}
		m := map[string]string{}
		decodeJSON(files, &m)
		if m[flow.RecipePath] == raw {
			return nil
		}
		if raw == "" {
			delete(m, flow.RecipePath)
		} else {
			m[flow.RecipePath] = raw
		}
		_, err := tx.Exec("UPDATE knowledge_snapshots SET files=? WHERE project_id=?", encodeJSON(m), projectID)
		return err
	})
}

// Knowledge is a project's parsed knowledge at the last snapshot (an empty base when none arrived yet).
type Knowledge struct {
	SHA  string          `json:"sha"`
	At   int64           `json:"at"`
	Base *knowledge.Base `json:"-"`
	// Recipe is the target branch's verification recipe as the last sync saw it ("" when there is none).
	Recipe string `json:"-"`
}

func (s *Store) Knowledge(projectID string) (*Knowledge, error) {
	var k Knowledge
	var raw string
	err := s.db.QueryRow("SELECT sha, files, at FROM knowledge_snapshots WHERE project_id=?", projectID).Scan(&k.SHA, &raw, &k.At)
	if errors.Is(err, sql.ErrNoRows) {
		k.Base = (&knowledge.Base{Docs: []knowledge.Doc{}, Issues: []knowledge.Issue{}}).WithPacks(projectPacks(s.db, projectID))
		return &k, nil
	}
	if err != nil {
		return nil, err
	}
	files := map[string]string{}
	decodeJSON(raw, &files)
	k.Recipe = files[flow.RecipePath]
	fsys := fstest.MapFS{}
	for p, c := range files {
		fsys[p] = &fstest.MapFile{Data: []byte(c), Mode: 0o644}
	}
	base, err := knowledge.LoadFS(fsys)
	if err != nil {
		return nil, err
	}
	// The stack packs the project uses come with its own rules (knowledge/packs.go).
	k.Base = base.WithPacks(projectPacks(s.db, projectID))
	return &k, nil
}

func knowledgeTx(tx *sql.Tx, projectID string) *knowledge.Base {
	return knowledgeFilesTx(tx, projectID).WithPacks(projectPacks(tx, projectID))
}

// knowledgeFilesTx is the project's own knowledge files at the last snapshot, without the stack packs.
func knowledgeFilesTx(tx *sql.Tx, projectID string) *knowledge.Base {
	var raw string
	if tx.QueryRow("SELECT files FROM knowledge_snapshots WHERE project_id=?", projectID).Scan(&raw) != nil {
		return &knowledge.Base{}
	}
	files := map[string]string{}
	decodeJSON(raw, &files)
	fsys := fstest.MapFS{}
	for p, c := range files {
		fsys[p] = &fstest.MapFile{Data: []byte(c), Mode: 0o644}
	}
	base, err := knowledge.LoadFS(fsys)
	if err != nil {
		return &knowledge.Base{}
	}
	return base
}

// KnowledgeUse records which knowledge files a run's brief carried in full and which by title only, so the
// weekly rule checkup can tell rules that never reach a bot from rules that do.
type KnowledgeUse struct {
	Full   []string `json:"full,omitempty"`
	Listed []string `json:"listed,omitempty"`
}

// KnowledgeBudget is how much knowledge text a brief may carry in full; the rest is listed by title.
const KnowledgeBudget = 6000

// knowledgeSection renders the knowledge that applies to one run (design §7.3) for a bot in role (dev,
// design, plan or verify). It has two parts:
//
//   - a map: every rule that applies, one line each (its assertion), always carried in full. A rule is a
//     single objective assertion (knowledge/rules.go), so the line is the rule; nothing that applies is
//     ever cut down to a bare title.
//   - full text, closest first, while KnowledgeBudget lasts: rules scoped to the task's change areas;
//     rules addressed to this role; the design spec on design runs; rules for everyone; specs matching the
//     change areas; specs for everywhere. What does not fit is listed by title.
//
// Left out: rules for other roles, rules scoped to other areas, rules the code already enforces unless
// the task changes that code, and per-task design notes (design/t-<n>.md: one task's record, not a spec).
// It used to be full text in file-name order up to the budget, which handed a frontend task the
// alphabetically first rules and cut the rest (ui-*) to titles.
func knowledgeSection(b *knowledge.Base, areas []string, role string) (string, KnowledgeUse) {
	var use KnowledgeUse
	if b == nil || len(b.Docs) == 0 {
		return "", use
	}
	type pick struct {
		doc  knowledge.Doc
		rank int
	}
	var picks, rules []pick
	var listOnly []knowledge.Doc
	design := role == knowledge.RoleDesign
	touches := func(d knowledge.Doc) bool {
		return len(d.Paths) > 0 && len(areas) > 0 && knowledge.Overlaps(d.Paths, areas)
	}
	for _, d := range b.Docs {
		if !d.Effective() || knowledge.IsTaskDesignNote(d.Path) {
			continue
		}
		isDesign := strings.HasPrefix(d.Path, knowledge.DesignDir+"/")
		if d.Kind == knowledge.KindCorrection {
			rank := -1
			switch {
			case !d.For(role):
			case touches(d):
				rank = 0
			case d.EnforcedBy != "" || len(d.Paths) > 0 && len(areas) > 0:
				// The system already does it, or the rule is about code this task does not change.
			case len(d.Paths) > 0:
				rank = 6 // no change areas to judge by
			case len(d.Roles) > 0:
				rank = 1
			default:
				rank = 3
			}
			if rank >= 0 {
				rules = append(rules, pick{d, rank})
				picks = append(picks, pick{d, rank})
			}
			continue
		}
		switch {
		case isDesign && design:
			picks = append(picks, pick{d, 2})
		case d.Kind == knowledge.KindSpec && !isDesign && touches(d):
			picks = append(picks, pick{d, 4})
		case d.Kind == knowledge.KindSpec && !isDesign && len(d.Paths) == 0:
			picks = append(picks, pick{d, 5})
		case isDesign && !design && touches(d):
			picks = append(picks, pick{d, 4})
		case isDesign && !design:
			listOnly = append(listOnly, d) // other runs: the design spec by title, to open when needed
		}
	}
	if len(picks) == 0 && len(listOnly) == 0 {
		return "", use
	}
	byRank := func(ps []pick) {
		sort.SliceStable(ps, func(i, j int) bool { return ps[i].rank < ps[j].rank })
	}
	byRank(rules)
	byRank(picks)
	var full, listed []string
	used := 0
	for _, p := range picks {
		body := fmt.Sprintf("### %s（%s）\n%s\n", p.doc.Title, p.doc.Path, p.doc.Body)
		switch {
		case used+utf8.RuneCountInString(body) <= KnowledgeBudget:
			full = append(full, body)
			used += utf8.RuneCountInString(body)
			use.Full = append(use.Full, p.doc.Path)
		case p.doc.Kind == knowledge.KindCorrection:
			use.Listed = append(use.Listed, p.doc.Path) // its line is in the map
		default:
			listed = append(listed, fmt.Sprintf("- %s（%s）：%s", p.doc.Title, p.doc.Path, knowledge.Describe(p.doc, 80)))
			use.Listed = append(use.Listed, p.doc.Path)
		}
	}
	for _, d := range listOnly {
		listed = append(listed, fmt.Sprintf("- %s（%s）：%s", d.Title, d.Path, knowledge.Describe(d, 80)))
		use.Listed = append(use.Listed, d.Path)
	}
	var out strings.Builder
	out.WriteString("## 项目规范（必须遵守）\n")
	if len(rules) > 0 {
		out.WriteString("### 适用的规则（每条一句断言，违反任何一条都算没做完；标了检查的，改动碰到它的范围时验收会自动跑，提交前自己先跑一遍）\n")
		for _, r := range rules {
			out.WriteString(r.doc.Line() + "\n")
		}
		out.WriteString("\n")
	}
	out.WriteString(strings.Join(full, "\n"))
	if len(listed) > 0 {
		out.WriteString("\n其他相关规范（需要时在仓库里打开读）：\n" + strings.Join(listed, "\n") + "\n")
	}
	return out.String() + "\n", use
}

// ---------- proposals ----------

type Proposal struct {
	ID        string `json:"id"`
	ProjectID string `json:"projectId"`
	Path      string `json:"path"`
	Title     string `json:"title"` // first heading of the content
	Kind      string `json:"kind"`  // 方向, 规则, 规范, 设计规范, 决策 (for people)
	Content   string `json:"content"`
	Reason    string `json:"reason"`
	Source    string `json:"source"` // pm, design, person
	State     string `json:"state"`  // open, approved, rejected, applied
	TaskID    string `json:"taskId,omitempty"`
	Created   int64  `json:"created"`
	// Reviewed and Reviewer are set when the proposal leaves "open"; 0/"" when not recorded (older rows).
	Reviewed int64  `json:"reviewed,omitempty"`
	Reviewer string `json:"reviewer,omitempty"`
	// OriginTaskID is the task the proposal came out of; "" when it was not raised from a task.
	OriginTaskID string `json:"originTaskId,omitempty"`
}

// ProposeKnowledge records a change to a knowledge file for the person to approve. rel is relative to the
// knowledge directory (e.g. "rules/no-inline-styles.md") or a full path under it.
func (s *Store) ProposeKnowledge(projectID, rel, content, reason, source string) (*Proposal, error) {
	return s.ProposeKnowledgeFrom(projectID, rel, content, reason, source, "")
}

// ProposeKnowledgeFrom is ProposeKnowledge recording the task the proposal came out of. An origin that is not
// a task of the project is dropped rather than failing the proposal.
func (s *Store) ProposeKnowledgeFrom(projectID, rel, content, reason, source, origin string) (*Proposal, error) {
	if strings.TrimSpace(reason) == "" && source == "person" {
		reason = "你在知识页里修改"
	}
	p := KnowledgePath(rel)
	if !knowledge.IsKnowledgePath(p) {
		return nil, fail(400, "INVALID", "%s is not a knowledge file (direction.md, specs/, design/, decisions/, rules/)", p)
	}
	content = strings.TrimSpace(content) + "\n"
	if utf8.RuneCountInString(content) > 20000 {
		return nil, fail(400, "INVALID", "knowledge file is too long")
	}
	if _, err := knowledge.Parse(p, []byte(content)); err != nil {
		return nil, fail(400, "INVALID", "the proposed file would not be valid: %v", err)
	}
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	var out *Proposal
	err := s.write([]string{TopicInbox, TopicProjects}, func(tx *sql.Tx) error {
		var err error
		origin := strings.ToUpper(strings.TrimSpace(origin))
		if origin != "" {
			var n int
			tx.QueryRow("SELECT COUNT(*) FROM tasks WHERE id=? AND project_id=?", origin, projectID).Scan(&n)
			if n == 0 {
				origin = ""
			}
		}
		out, err = insertProposal(tx, s.now(), projectID, p, content, reason, source, origin)
		return err
	})
	return out, err
}

func insertProposal(tx *sql.Tx, now int64, projectID, p, content, reason, source, origin string) (*Proposal, error) {
	// A newer proposal for the same file replaces an open one.
	tx.Exec("UPDATE knowledge_proposals SET state='rejected', reviewed=?, reviewer='新提案替换' WHERE project_id=? AND path=? AND state='open'", now, projectID, p)
	id, err := nextFreeID(tx, "proposal", "KP-", "knowledge_proposals")
	if err != nil {
		return nil, err
	}
	out := &Proposal{ID: id, ProjectID: projectID, Path: p, Content: content, Reason: truncate(reason, 300), Source: source, State: "open", Created: now, OriginTaskID: origin}
	out.describe()
	_, err = tx.Exec("INSERT INTO knowledge_proposals(id,project_id,path,content,reason,source,state,created,origin_task) VALUES(?,?,?,?,?,?,'open',?,?)", id, projectID, p, content, out.Reason, source, now, origin)
	return out, err
}

// KnowledgePath normalises a path given relative to the knowledge directory.
func KnowledgePath(rel string) string {
	p := path.Clean(strings.TrimPrefix(strings.TrimSpace(rel), "/"))
	if !strings.HasPrefix(p, brand.RepoDir+"/") {
		p = brand.RepoDir + "/" + p
	}
	if !strings.HasSuffix(p, ".md") {
		p += ".md"
	}
	return p
}

const proposalCols = "id,project_id,path,content,reason,source,state,task_id,created,reviewed,reviewer,origin_task"

func scanProposal(sc interface{ Scan(...any) error }) (Proposal, error) {
	var p Proposal
	err := sc.Scan(&p.ID, &p.ProjectID, &p.Path, &p.Content, &p.Reason, &p.Source, &p.State, &p.TaskID, &p.Created, &p.Reviewed, &p.Reviewer, &p.OriginTaskID)
	p.describe()
	return p, err
}

func (s *Store) Proposal(id string) (*Proposal, error) {
	p, err := scanProposal(s.db.QueryRow("SELECT "+proposalCols+" FROM knowledge_proposals WHERE id=?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("proposal", id)
	}
	return &p, err
}

func (s *Store) Proposals(state string) ([]Proposal, error) {
	return s.ReadDB(context.Background(), "proposals", "").Proposals(state)
}

func (s DBReader) Proposals(state string) ([]Proposal, error) { return s.ProposalsFor("", state) }

// ProposalsFor is Proposals of one project ("" for every project), filtered in SQL.
func (s *Store) ProposalsFor(projectID, state string) ([]Proposal, error) {
	return s.ReadDB(context.Background(), "proposals", projectID).ProposalsFor(projectID, state)
}

func (s DBReader) ProposalsFor(projectID, state string) ([]Proposal, error) {
	rows, err := s.query("SELECT "+proposalCols+" FROM knowledge_proposals WHERE (state=? OR ?='') AND (?='' OR project_id=?) ORDER BY created", state, state, projectID, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Proposal{}
	for rows.Next() {
		p, err := scanProposal(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// ReviewProposal approves (→ a knowledge task that commits the file and waits for merge) or rejects a proposal.
func (s *Store) ReviewProposal(id string, approve bool) (*Proposal, error) {
	return s.ReviewProposalAs(id, approve, "")
}

// ReviewProposalAs is ReviewProposal recording who handled it (the signed-in user; "" when unknown).
func (s *Store) ReviewProposalAs(id string, approve bool, reviewer string) (*Proposal, error) {
	p, err := s.Proposal(id)
	if err != nil {
		return nil, err
	}
	if p.State != "open" {
		return nil, fail(409, "STATE", "proposal %s is already %s", id, p.State)
	}
	err = s.write([]string{TopicInbox, TopicTasks, TopicMessages, TopicProjects}, func(tx *sql.Tx) error {
		now := s.now()
		if !approve {
			_, err := tx.Exec("UPDATE knowledge_proposals SET state='rejected', reviewed=?, reviewer=? WHERE id=?", now, reviewer, id)
			return err
		}
		taskID, err := nextFreeID(tx, "task", "T-", "tasks")
		if err != nil {
			return err
		}
		title := truncate("写入"+p.Kind+"："+p.Title, 120)
		if _, err := tx.Exec("INSERT INTO tasks("+taskCols+") VALUES(?,?,'knowledge',?,'ready','','','[]','[]',0,?,'','','','[]',?,?,'[]','','[]')",
			taskID, p.ProjectID, title, brand.BranchPrefix+taskID, now, p.Reason); err != nil {
			return err
		}
		if err := enqueue(tx, taskID, "medium", "small"); err != nil {
			return err
		}
		if err := queueRun(tx, now, taskID, "knowledge", "", 1); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE knowledge_proposals SET state='approved', task_id=?, reviewed=?, reviewer=? WHERE id=?", taskID, now, reviewer, id); err != nil {
			return err
		}
		if reviewer == "pm" {
			return say(tx, now, p.ProjectID, "pm", chatLine{Text: fmt.Sprintf("我整理了一条规则「%s」，%s 会写进仓库", p.Title, taskID), Detail: p.Reason + "\n写入路径：" + p.Path, TaskID: taskID})
		}
		if err := say(tx, now, p.ProjectID, "user", chatLine{Text: "知识提案 " + id + " 可以，写进仓库吧"}); err != nil {
			return err
		}
		return say(tx, now, p.ProjectID, "pm", chatLine{Text: fmt.Sprintf("好，我开了 %s 把它提交到仓库", taskID), Detail: "写入路径：" + p.Path, TaskID: taskID})
	})
	if err != nil {
		return nil, err
	}
	return s.Proposal(id)
}

// knowledgeWrites returns the approved proposals a knowledge task commits.
func knowledgeWrites(tx *sql.Tx, taskID string) map[string]string {
	rows, err := tx.Query("SELECT path, content FROM knowledge_proposals WHERE task_id=?", taskID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var p, c string
		rows.Scan(&p, &c)
		out[p] = c
	}
	return out
}

// designSpecUpdates is the "设计规范更新" part of a design bot's notes.
func designSpecUpdates(notes string) string {
	i := strings.Index(notes, "设计规范更新")
	if i < 0 {
		return ""
	}
	rest := notes[i:]
	if nl := strings.Index(rest, "\n"); nl >= 0 {
		rest = rest[nl+1:]
	} else {
		return ""
	}
	// Stop at the next heading of the same or a higher level.
	var keep []string
	for _, line := range strings.Split(rest, "\n") {
		if strings.HasPrefix(line, "# ") || strings.HasPrefix(line, "## ") {
			break
		}
		keep = append(keep, line)
	}
	return strings.TrimSpace(strings.Join(keep, "\n"))
}

// KnowledgeDoc is one knowledge file as the knowledge page shows it.
type KnowledgeDoc struct {
	ID      string   `json:"id"`
	Group   string   `json:"group"` // direction, spec, design, decision, rule
	Title   string   `json:"title"`
	Path    string   `json:"path"`
	Status  string   `json:"status"`
	Summary string   `json:"summary"`
	Paths   []string `json:"paths"`
	Body    string   `json:"body"`

	// Library view (T-120). Category is workflow, design or ops; Section is the repository folder under
	// .cadora/. TaskID, Updated, Commit and Author come from the approved proposal whose content is the
	// file as synced; they stay empty when the file was changed outside a knowledge task.
	Category string   `json:"category"`
	Section  string   `json:"section"`
	Tags     []string `json:"tags,omitempty"`
	// Roles and EnforcedBy (rules only): who the rule is for, and the code that already does what it says.
	Roles      []string `json:"roles,omitempty"`
	EnforcedBy string   `json:"enforcedBy,omitempty"`
	TaskID     string   `json:"taskId,omitempty"`
	Updated    int64    `json:"updated,omitempty"`
	Commit     string   `json:"commit,omitempty"`
	Author     string   `json:"author,omitempty"`
}

type KnowledgeView struct {
	SHA       string            `json:"sha"`
	At        int64             `json:"at"`
	Docs      []KnowledgeDoc    `json:"docs"`
	Issues    []knowledge.Issue `json:"issues"`
	Proposals []Proposal        `json:"proposals"`
}

func docGroup(d knowledge.Doc) string {
	switch {
	case d.Kind == knowledge.KindDirection:
		return "direction"
	case strings.HasPrefix(d.Path, knowledge.DesignDir+"/"):
		return "design"
	case d.Kind == knowledge.KindCorrection:
		return "rule"
	case d.Kind == knowledge.KindDecision:
		return "decision"
	}
	return "spec"
}

// KnowledgeView is a project's knowledge plus its proposals (open ones and the latest handled).
func (s *Store) KnowledgeView(projectID string) (*KnowledgeView, error) {
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	k, err := s.Knowledge(projectID)
	if err != nil {
		return nil, err
	}
	v := &KnowledgeView{SHA: k.SHA, At: k.At, Docs: []KnowledgeDoc{}, Issues: orEmpty(k.Base.Issues), Proposals: []Proposal{}}
	if d := k.Base.Direction; d != nil {
		v.Docs = append(v.Docs, KnowledgeDoc{ID: "direction", Group: "direction", Title: "方向", Path: knowledge.DirectionFile, Status: "current", Paths: []string{}, Body: d.Doc.Body, Summary: knowledge.Describe(d.Doc, 80)})
	}
	origins, err := s.knowledgeOrigins(projectID)
	if err != nil {
		return nil, err
	}
	for _, d := range k.Base.Docs {
		if d.Pack != "" {
			continue // a stack pack's rule is not a file of the project
		}
		doc := KnowledgeDoc{ID: d.ID, Group: docGroup(d), Title: d.Title, Path: d.Path, Status: d.Status, Summary: knowledge.Describe(d, 80), Paths: orEmpty(d.Paths), Body: d.Body,
			Category: docCategory(d.Path, d.Category), Section: docSection(d.Path), Tags: d.Tags, Roles: d.Roles, EnforcedBy: d.EnforcedBy}
		if len(d.Tasks) > 0 {
			doc.TaskID = d.Tasks[len(d.Tasks)-1]
		}
		if o, ok := origins[d.Path]; ok {
			doc.TaskID = o.task
			if o.written.hash == d.Hash {
				doc.TaskID, doc.Updated, doc.Commit, doc.Author = o.written.task, o.written.at, o.written.commit, o.written.author
			}
		}
		v.Docs = append(v.Docs, doc)
	}
	// A file that could not be parsed still shows up, with an empty body; the page explains the issue next to it.
	for _, issue := range k.Base.Issues {
		if !knowledge.IsKnowledgePath(issue.Path) || slices.ContainsFunc(v.Docs, func(d KnowledgeDoc) bool { return d.Path == issue.Path }) {
			continue
		}
		group := map[string]string{"design": "design", "ops": "spec"}[docCategory(issue.Path, "")]
		v.Docs = append(v.Docs, KnowledgeDoc{ID: "unreadable/" + issue.Path, Group: firstNonEmpty(group, "rule"), Title: strings.TrimSuffix(path.Base(issue.Path), ".md"), Path: issue.Path,
			Status: "unreadable", Paths: []string{}, Category: docCategory(issue.Path, ""), Section: docSection(issue.Path)})
	}
	// Every open proposal, then the 20 most recently handled (newest review first).
	rows, err := s.db.Query("SELECT "+proposalCols+" FROM knowledge_proposals WHERE project_id=? AND state='open' ORDER BY created DESC", projectID)
	if err != nil {
		return nil, err
	}
	if err := appendProposals(rows, &v.Proposals); err != nil {
		return nil, err
	}
	rows, err = s.db.Query("SELECT "+proposalCols+" FROM knowledge_proposals WHERE project_id=? AND state<>'open' ORDER BY reviewed DESC, created DESC LIMIT 20", projectID)
	if err != nil {
		return nil, err
	}
	if err := appendProposals(rows, &v.Proposals); err != nil {
		return nil, err
	}
	return v, nil
}

func appendProposals(rows *sql.Rows, out *[]Proposal) error {
	defer rows.Close()
	for rows.Next() {
		p, err := scanProposal(rows)
		if err != nil {
			return err
		}
		*out = append(*out, p)
	}
	return rows.Err()
}

// describe fills what people read instead of the file path: its kind and title.
func (p *Proposal) describe() {
	rel := strings.TrimPrefix(p.Path, brand.RepoDir+"/")
	switch {
	case rel == "direction.md":
		p.Kind = "方向"
	case strings.HasPrefix(rel, "rules/"):
		p.Kind = "规则"
	case strings.HasPrefix(rel, "design/"):
		p.Kind = "设计规范"
	case strings.HasPrefix(rel, "decisions/"):
		p.Kind = "决策"
	default:
		p.Kind = "规范"
	}
	p.Title = strings.TrimSuffix(path.Base(rel), ".md")
	if d, err := knowledge.Parse(p.Path, []byte(p.Content)); err == nil && d.Title != "" {
		p.Title = d.Title
	}
}

func docCategory(p, declared string) string {
	switch declared {
	case "workflow", "design", "ops":
		return declared
	}
	switch {
	case strings.HasPrefix(p, knowledge.DesignDir+"/"):
		return "design"
	case strings.HasPrefix(p, knowledge.SpecsDir+"/"):
		return "ops"
	}
	return "workflow"
}

// docSection is the folder a file sits in under .cadora/ (rules, design, specs/api, ...).
func docSection(p string) string {
	return strings.TrimPrefix(path.Dir(p), knowledge.Dir+"/")
}

type knowledgeOrigin struct {
	task    string         // latest approved proposal's task, done or not
	written knowledgeWrite // latest done one
}

type knowledgeWrite struct {
	task, commit, author, hash string
	at                         int64
}

var proposalAuthors = map[string]string{"pm": "PM", "design": "设计 bot", "person": "你"}

// knowledgeOrigins maps each knowledge path to the task of its latest approved proposal and to the latest one whose
// task is done: when it finished, the commit (merge commit when the integrate run reported one, else the knowledge
// commit) and the hash of the content it wrote, so callers only trust it while the file is still that content.
func (s *Store) knowledgeOrigins(projectID string) (map[string]knowledgeOrigin, error) {
	rows, err := s.db.Query(`SELECT p.path, p.content, p.source, p.task_id, t.state, t.updated,
		COALESCE((SELECT GROUP_CONCAT(result, char(30)) FROM (SELECT result FROM runs WHERE task_id=p.task_id AND state='succeeded' ORDER BY ended, id)), '')
		FROM knowledge_proposals p JOIN tasks t ON t.id=p.task_id
		WHERE p.project_id=? AND p.state IN ('approved','applied') AND p.task_id<>''
		ORDER BY p.created, p.id`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]knowledgeOrigin{}
	for rows.Next() {
		var p, content, source, task, state, results string
		var updated int64
		if err := rows.Scan(&p, &content, &source, &task, &state, &updated, &results); err != nil {
			return nil, err
		}
		o := out[p]
		o.task = task
		if state == "done" {
			var head, merge string
			for _, raw := range strings.Split(results, "\x1e") {
				var r RunResult
				decodeJSON(raw, &r)
				head = firstNonEmpty(r.HeadSHA, head)
				merge = firstNonEmpty(r.MergeSHA, merge)
			}
			o.written = knowledgeWrite{task: task, commit: firstNonEmpty(merge, head), author: proposalAuthors[source], hash: knowledge.Hash([]byte(content)), at: updated}
		}
		out[p] = o
	}
	return out, rows.Err()
}
