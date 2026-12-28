package store

import (
	"database/sql"
	"errors"
	"fmt"
	"log"
	"regexp"
	"slices"
	"sort"
	"strings"
	"unicode/utf8"

	"cadora/internal/model"
)

// What PM reports, answers and is given as context stays within its own project (T-756): counts of runs and
// slots are this project's, slots other projects hold are only counted apart, and a reply that names
// another project's task is rewritten before it is posted.

// ProjectRunCounts is one project's share of the spaces that serve it.
type ProjectRunCounts struct {
	Running             int // this project's runs on worker slots
	Queued              int // this project's queued runs
	OtherProjects       int // worker slots other projects hold on the same spaces
	Unknown             int // worker slots whose run's project cannot be told
	Slots               int // the spaces' total slots
	Available           int // sum of the project's current slot allowances
	availabilityUnknown bool
}

// ProjectRunCounts counts the project's running and queued runs and, apart, the slots other projects
// occupy on the spaces serving it.
func (s *Store) ProjectRunCounts(projectID string) (ProjectRunCounts, error) {
	var out ProjectRunCounts
	p, err := s.Project(projectID)
	if err != nil {
		return out, err
	}
	spaces, err := s.Spaces()
	if err != nil {
		return out, err
	}
	for _, sp := range spaces {
		if !servesProject(sp, p, projectID) {
			continue
		}
		split := sp.SlotsFor(projectID)
		out.Running += split.Running
		out.OtherProjects += split.OtherProjects
		out.Unknown += split.Unknown
		out.Slots += sp.Slots
		if share := projectShareOnSpace(sp, projectID); share != nil {
			out.Available += share.Available
		} else {
			out.availabilityUnknown = true
		}
	}
	err = s.db.QueryRow(`SELECT COUNT(*) FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE t.project_id=? AND r.state='queued' AND r.cancel=0`, projectID).Scan(&out.Queued)
	return out, err
}

// Line is the counts as PM reads them: this project's numbers, other projects' share named apart.
func (c ProjectRunCounts) Line() string {
	available := fmt.Sprint(c.Available)
	if c.availabilityUnknown {
		available = "未知"
	}
	line := fmt.Sprintf("本项目运行中 %d、排队 %d（当前可用 %s，槽位共 %d）", c.Running, c.Queued, available, c.Slots)
	var apart []string
	if c.OtherProjects > 0 {
		apart = append(apart, fmt.Sprintf("被其他项目占用 %d", c.OtherProjects))
	}
	if c.Unknown > 0 {
		apart = append(apart, fmt.Sprintf("归属未知 %d", c.Unknown))
	}
	if len(apart) > 0 {
		line += "；另有槽位" + strings.Join(apart, "、") + "，不算本项目的运行"
	}
	return line
}

// OtherProjectMention is what a reference to another project's task becomes in PM's reply.
const OtherProjectMention = "其他项目的任务"

var taskRef = regexp.MustCompile(`\bT-\d+\b`)

// ForeignRefs knows the task numbers and names of the projects other than one.
type ForeignRefs struct {
	ids    map[string]bool
	titles []string // longest first
	own    []string // this project's titles, longest first: never rewritten, even when a foreign name is inside one
}

// ForeignRefs reads the other projects' task numbers and titles. Titles this project also uses are not
// foreign.
func (s *Store) ForeignRefs(projectID string) (*ForeignRefs, error) {
	rows, err := s.db.Query("SELECT id, title, project_id FROM tasks")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := &ForeignRefs{ids: map[string]bool{}}
	own, other := map[string]bool{}, map[string]bool{}
	for rows.Next() {
		var id, title, project string
		if err := rows.Scan(&id, &title, &project); err != nil {
			return nil, err
		}
		title = strings.TrimSpace(title)
		if project == projectID {
			own[title] = true
			continue
		}
		out.ids[id] = true
		if title != "" {
			other[title] = true
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for t := range other {
		if !own[t] {
			out.titles = append(out.titles, t)
		}
	}
	for t := range own {
		if t != "" {
			out.own = append(out.own, t)
		}
	}
	longestFirst(out.titles)
	longestFirst(out.own)
	return out, nil
}

var repeatedMention = regexp.MustCompile(`(` + OtherProjectMention + `[\s「」“”"'（）()：:，,、]*){2,}`)

// Scrub replaces other projects' task numbers and names in text with OtherProjectMention, whatever their
// length; a number followed by its name becomes one mention. This project's own titles are kept whole
// (a foreign "修页面" inside an own "修页面布局" stays), and an ASCII name only matches as a whole word
// ("ui" is not taken out of "build").
func (f *ForeignRefs) Scrub(text string) string {
	if f == nil || text == "" {
		return text
	}
	// Hold this project's titles aside while foreign names are replaced.
	var held []string
	for _, t := range f.own {
		if strings.Contains(text, t) && f.coversForeign(t) {
			text = strings.ReplaceAll(text, t, fmt.Sprintf("\x00%d\x00", len(held)))
			held = append(held, t)
		}
	}
	changed := false
	for _, t := range f.titles {
		if !strings.Contains(text, t) {
			continue
		}
		next := titlePattern(t).ReplaceAllString(text, OtherProjectMention)
		if next != text {
			text, changed = next, true
		}
	}
	text = taskRef.ReplaceAllStringFunc(text, func(id string) string {
		if f.ids[id] {
			changed = true
			return OtherProjectMention
		}
		return id
	})
	if changed {
		text = repeatedMention.ReplaceAllString(text, OtherProjectMention)
	}
	for i, t := range held {
		text = strings.ReplaceAll(text, fmt.Sprintf("\x00%d\x00", i), t)
	}
	return text
}

// coversForeign: an own title contains some foreign name, so it has to be held aside.
func (f *ForeignRefs) coversForeign(own string) bool {
	for _, t := range f.titles {
		if strings.Contains(own, t) {
			return true
		}
	}
	return false
}

// titlePattern matches a title literally; ends made of ASCII letters or digits must not run into more of them.
func titlePattern(t string) *regexp.Regexp {
	p := regexp.QuoteMeta(t)
	if r, _ := utf8.DecodeRuneInString(t); asciiWord(r) {
		p = `(?:^|\b)` + p
	}
	if r, _ := utf8.DecodeLastRuneInString(t); asciiWord(r) {
		p += `(?:\b|$)`
	}
	return regexp.MustCompile(p)
}

func asciiWord(r rune) bool {
	return r < utf8.RuneSelf && (r == '_' || r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z')
}

func longestFirst(list []string) {
	sort.Slice(list, func(i, j int) bool {
		if len(list[i]) != len(list[j]) {
			return len(list[i]) > len(list[j])
		}
		return list[i] < list[j]
	})
}

// scopeSpace narrows a space to what one project may see of it (T-801). Slot totals stay: they are the
// space's capacity, and ProjectSlots says how much of it is this project's.
func scopeSpace(sp *model.Space, projectID string) {
	for i := range sp.Running {
		switch r := &sp.Running[i]; {
		case !r.ProjectKnown:
			r.TaskID, r.Title = "", "归属未知的任务"
		case r.ProjectID != projectID:
			r.TaskID, r.Title = "", OtherProjectMention
		}
	}
	sp.ProjectShares = slices.DeleteFunc(sp.ProjectShares, func(share model.ProjectShare) bool { return share.ProjectID != projectID })
	sp.Bots = slices.DeleteFunc(sp.Bots, func(b model.SpaceBot) bool { return b.ProjectID != projectID })
	sp.QueuedByBot = map[string]int{}
	for _, b := range sp.Bots {
		sp.QueuedByBot[b.ID] = b.Queued
	}
	if ms := sp.MergeSlots; ms != nil {
		n, known := ms.QueuedByProject[projectID]
		ms.Queued, ms.QueuedByProject = nil, nil
		switch {
		case known:
			ms.Queued, ms.QueuedByProject = &n, map[string]int{projectID: n}
		case !slices.Contains(sp.Projects, projectID):
			ms.Queued = new(int) // not on this space: nothing of it queues here
		}
	}
}

// scopeAnomalies takes other projects' tasks out of patrol records shown in one project: a record about a
// shared space lists every task on it (T-801).
func (s *Store) scopeAnomalies(projectID string, list []model.Anomaly) ([]model.Anomaly, error) {
	for i := range list {
		a := &list[i]
		foreign, err := foreignIDs(s.db, projectID, strings.Join(append([]string{a.TaskID, a.Detail}, a.Tasks...), " "))
		if err != nil {
			return nil, err
		}
		if len(foreign) == 0 {
			continue
		}
		a.Tasks = slices.DeleteFunc(a.Tasks, func(id string) bool { return foreign[id] })
		if foreign[a.TaskID] {
			a.TaskID, a.RunID, a.ProjectID = "", "", ""
		}
		a.Detail = scrubIDs(a.Detail, foreign)
	}
	return list, nil
}

// foreignIDs are the task numbers in text that belong to a project other than projectID. Numbers no task
// has are not foreign.
func foreignIDs(q queryer, projectID, text string) (map[string]bool, error) {
	out, seen := map[string]bool{}, map[string]bool{}
	for _, id := range taskRef.FindAllString(text, -1) {
		if seen[id] {
			continue
		}
		seen[id] = true
		var owner string
		err := q.QueryRow("SELECT project_id FROM tasks WHERE id=?", id).Scan(&owner)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if owner != projectID {
			out[id] = true
		}
	}
	return out, nil
}

func scrubIDs(text string, foreign map[string]bool) string {
	return (&ForeignRefs{ids: foreign}).Scrub(text)
}

// shownFields are the message body fields people read. The others (ids, a draft's stored arguments) are
// data other code matches on and stay as they are.
var shownFields = map[string]bool{"text": true, "detail": true, "summary": true, "headline": true, "title": true, "note": true,
	"question": true, "situation": true, "label": true, "statusSummary": true, "replyNotice": true, "earlier": true}

// scopeBody is the last guard on what a project's chats show (T-801): whatever wrote the message, another
// project's task number in its shown text becomes OtherProjectMention, and a card does not link to such a
// task. What the person typed is theirs and stays. The inbox chat speaks for all projects.
func scopeBody(tx *sql.Tx, conv, author string, body map[string]any) {
	if author == "user" || conv == "inbox" {
		return
	}
	raw := encodeJSON(body)
	if !taskRef.MatchString(raw) {
		return
	}
	project := conversationProjectTx(tx, conv)
	if project == "" {
		return
	}
	foreign, err := foreignIDs(tx, project, raw)
	if err != nil {
		log.Printf("messages: owners of the tasks named in %s: %v", conv, err)
		return
	}
	if len(foreign) == 0 {
		return
	}
	var plain map[string]any
	decodeJSON(raw, &plain)
	for k, v := range plain {
		if next, changed := scopeValue(k, v, foreign); changed {
			body[k] = next
		}
	}
	if id, _ := body["taskId"].(string); foreign[id] {
		delete(body, "taskId")
	}
	if refs, ok := plain["refs"].([]any); ok {
		body["refs"] = slices.DeleteFunc(refs, func(v any) bool {
			ref, _ := v.(map[string]any)
			id, _ := ref["id"].(string)
			return foreign[id]
		})
	}
}

// scopeValue rewrites the shown text in a decoded JSON value held under key.
func scopeValue(key string, v any, foreign map[string]bool) (any, bool) {
	changed := false
	switch x := v.(type) {
	case string:
		if shownFields[key] {
			next := scrubIDs(x, foreign)
			return next, next != x
		}
	case []any:
		for i := range x {
			if next, ok := scopeValue(key, x[i], foreign); ok {
				x[i], changed = next, true
			}
		}
	case map[string]any:
		for k := range x {
			if next, ok := scopeValue(k, x[k], foreign); ok {
				x[k], changed = next, true
			}
		}
	}
	return v, changed
}

// conversationProjectTx is the project a chat belongs to, "" when it has none or cannot be told.
func conversationProjectTx(tx *sql.Tx, conv string) string {
	kind, id, _ := strings.Cut(conv, ":")
	project := ""
	switch kind {
	case "pm", "group":
		project = id
	case "task":
		tx.QueryRow("SELECT project_id FROM tasks WHERE id=?", id).Scan(&project)
	case "bot":
		tx.QueryRow("SELECT project_id FROM bots WHERE id=?", id).Scan(&project)
	}
	return project
}
