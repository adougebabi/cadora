package store

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"
)

// What PM reports, answers and is given as context stays within its own project (T-756): counts of runs and
// slots are this project's, slots other projects hold are only counted apart, and a reply that names
// another project's task is rewritten before it is posted.

// ProjectRunCounts is one project's share of the spaces that serve it.
type ProjectRunCounts struct {
	Running       int // this project's runs on worker slots
	Queued        int // this project's queued runs
	OtherProjects int // worker slots other projects hold on the same spaces
	Unknown       int // worker slots whose run's project cannot be told
	Slots         int // the spaces' total slots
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
	}
	err = s.db.QueryRow(`SELECT COUNT(*) FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE t.project_id=? AND r.state='queued' AND r.cancel=0`, projectID).Scan(&out.Queued)
	return out, err
}

// Line is the counts as PM reads them: this project's numbers, other projects' share named apart.
func (c ProjectRunCounts) Line() string {
	line := fmt.Sprintf("本项目运行中 %d、排队 %d（槽位共 %d）", c.Running, c.Queued, c.Slots)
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

// foreignTitleMin is the shortest task title that is matched by name: shorter ones ("修 bug") are too
// likely to be ordinary words in a reply.
const foreignTitleMin = 6

var taskRef = regexp.MustCompile(`\bT-\d+\b`)

// ForeignRefs knows the task numbers and names of the projects other than one.
type ForeignRefs struct {
	ids    map[string]bool
	titles []string // longest first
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
		if utf8.RuneCountInString(title) >= foreignTitleMin {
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
	sort.Slice(out.titles, func(i, j int) bool {
		if len(out.titles[i]) != len(out.titles[j]) {
			return len(out.titles[i]) > len(out.titles[j])
		}
		return out.titles[i] < out.titles[j]
	})
	return out, nil
}

var repeatedMention = regexp.MustCompile(`(` + OtherProjectMention + `[\s「」“”"'（）()：:，,、]*){2,}`)

// Scrub replaces other projects' task numbers and names in text with OtherProjectMention; a number
// followed by its name becomes one mention.
func (f *ForeignRefs) Scrub(text string) string {
	if f == nil || text == "" {
		return text
	}
	changed := false
	for _, t := range f.titles {
		if strings.Contains(text, t) {
			text = strings.ReplaceAll(text, t, OtherProjectMention)
			changed = true
		}
	}
	text = taskRef.ReplaceAllStringFunc(text, func(id string) string {
		if f.ids[id] {
			changed = true
			return OtherProjectMention
		}
		return id
	})
	if !changed {
		return text
	}
	return repeatedMention.ReplaceAllString(text, OtherProjectMention)
}
