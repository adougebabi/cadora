package pm

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"cadora/internal/model"
	"cadora/internal/store"
)

type draftDispatch struct {
	message  model.Message
	raw      string
	view     draftArgs
	tasks    []dispatchTaskArgs
	ids      []string
	matches  []int // index in the draft for each input task, or -1
	input    []dispatchTaskArgs
	confirm  bool
	inferred bool
}

func readDraftDispatch(m model.Message) (*draftDispatch, error) {
	d := &draftDispatch{message: m}
	d.raw, _ = m.Body[draftKey].(string)
	var in dispatchArgs
	if err := json.Unmarshal([]byte(d.raw), &in); err != nil || len(in.Tasks) == 0 {
		return nil, fmt.Errorf("无法读取任务草案 %s", m.ID)
	}
	if err := json.Unmarshal([]byte(d.raw), &d.view); err != nil {
		return nil, err
	}
	d.tasks = in.Tasks
	d.ids = make([]string, len(in.Tasks))
	if ids := m.Body["draftTaskIds"]; ids != nil {
		if err := json.Unmarshal([]byte(encodeArgs(ids)), &d.ids); err != nil || len(d.ids) != len(in.Tasks) {
			return nil, fmt.Errorf("无法读取草案 %s 的任务关联", m.ID)
		}
	}
	return d, nil
}

func (t *tools) matchDraftDispatch(in dispatchArgs, recentImages []string) (*draftDispatch, error) {
	in.Draft = strings.TrimSpace(in.Draft)
	if in.Draft == "" && t.sourceMsg == "" {
		return nil, nil
	}
	drafts, err := t.st.PendingPMDrafts(t.projectID)
	if err != nil {
		return nil, err
	}
	var candidate *model.Message
	if in.Draft != "" {
		for _, m := range drafts {
			if m.ID == in.Draft || m.Body["decisionId"] == in.Draft {
				candidate = &m
				break
			}
		}
		if candidate == nil {
			return nil, fmt.Errorf("草案 %s 当前没有待确认项", in.Draft)
		}
	} else if len(drafts) == 1 && drafts[0].ConversationID == t.conversation() && t.sourceMsg != "" {
		m := &drafts[0]
		source, _ := m.Body["draftSource"].(string)
		if source == t.sourceMsg {
			candidate = m
		} else if reply := t.st.QuotedMessage(t.sourceMsg); reply != nil && reply.Author == "user" && reply.ConversationID == m.ConversationID {
			if quoted, _ := reply.Body["replyToMessageId"].(string); quoted == m.ID || (source != "" && quoted == source) {
				candidate = m
			}
		}
	}
	if candidate == nil || candidate.Body["decisionId"] == nil {
		return nil, nil
	}
	d, err := readDraftDispatch(*candidate)
	if err != nil {
		return nil, err
	}

	d.input, d.inferred = in.Tasks, in.Draft == ""
	linkedDeps := d.linkedDependencies()
	requirements := make([]dispatchTaskArgs, len(d.tasks))
	for i, task := range d.tasks {
		requirements[i] = dispatchRequirements(task, nil, linkedDeps)
	}
	d.matches = make([]int, len(in.Tasks))
	counts := make([]int, len(d.tasks))
	for i, task := range in.Tasks {
		d.matches[i] = -1
		matches := 0
		want := dispatchRequirements(task, recentImages, linkedDeps)
		for j, proposed := range d.tasks {
			if in.Draft == "" && strings.TrimSpace(proposed.Brief) == "" && len(proposed.Criteria) == 0 {
				continue
			}
			if reflect.DeepEqual(want, requirements[j]) {
				d.matches[i] = j
				counts[j]++
				matches++
			}
		}
		if matches != 1 {
			d.matches[i] = -1
		}
	}
	for i, j := range d.matches {
		if j >= 0 && counts[j] != 1 {
			d.matches[i] = -1
		}
	}
	return d, nil
}

// Scheduling choices and explanatory notes may change without changing the work.
func dispatchRequirements(x dispatchTaskArgs, recent []string, linkedDeps map[string]string) dispatchTaskArgs {
	x.Title, x.Brief = strings.TrimSpace(x.Title), strings.TrimSpace(x.Brief)
	x.Bot, x.Priority, x.Size, x.NoSplitReason, x.DesignReason = "", "", "", "", ""
	x.Labels, x.DuplicateOK = nil, false
	x.Criteria = append([]string(nil), x.Criteria...)
	for i, text := range x.Criteria {
		x.Criteria[i] = strings.TrimSpace(text)
	}
	x.Areas, x.Deps = append([]string(nil), x.Areas...), append([]string(nil), x.Deps...)
	x.Creates = append([]string(nil), x.Creates...)
	useLinkedDependencies(x.Deps, linkedDeps)
	x.Keep, x.Guard = append([]int(nil), x.Keep...), append([]int(nil), x.Guard...)
	images := append([]string(nil), pickImages(x.Images, recent)...)
	x.Images = &images
	if len(x.Checks) == 0 {
		x.Checks = nil
	}
	x.DesignTask = strings.TrimSpace(x.DesignTask)
	if x.DesignTask != "" {
		x.Design = false
	}
	if !x.Design {
		x.DesignGroup, x.DesignTitle = "", ""
	}
	x.DesignGroup, x.DesignTitle = strings.TrimSpace(x.DesignGroup), strings.TrimSpace(x.DesignTitle)
	return x
}

// A remaining draft task can refer to a covered task by its original title.
func (d *draftDispatch) linkedDependencies() map[string]string {
	ids, counts := map[string]string{}, map[string]int{}
	for i, task := range d.tasks {
		title := strings.TrimSpace(task.Title)
		counts[title]++
		if d.ids[i] != "" {
			ids[title] = d.ids[i]
		}
	}
	for title := range ids {
		if counts[title] > 1 {
			delete(ids, title)
		}
	}
	return ids
}

func useLinkedDependencies(deps []string, linked map[string]string) {
	for i, dep := range deps {
		dep = strings.TrimSpace(dep)
		if id := linked[dep]; id != "" {
			dep = id
		}
		deps[i] = dep
	}
}

func (d *draftDispatch) linked(i int) bool {
	j := d.matches[i]
	return j >= 0 && d.ids[j] != ""
}

func newDesign(x dispatchTaskArgs) bool {
	return x.Design && strings.TrimSpace(x.DesignTask) == ""
}

// A shared design only covers the draft when the actual dispatch builds the same design scope.
func (d *draftDispatch) sameDesignScope(i int, batch, indexes []int) bool {
	x := d.input[i]
	if !newDesign(x) {
		return true
	}
	group := strings.TrimSpace(x.DesignGroup)
	var actual, expected []int
	for k, input := range batch {
		if task := d.input[input]; newDesign(task) && strings.TrimSpace(task.DesignGroup) == group {
			actual = append(actual, indexes[k])
		}
	}
	for j, task := range d.tasks {
		if newDesign(task) && strings.TrimSpace(task.DesignGroup) == group {
			expected = append(expected, j)
		}
	}
	return slices.Equal(actual, expected)
}

func (d *draftDispatch) sameDraftDependencies(j int, earlier []int) bool {
	for _, dep := range d.tasks[j].Deps {
		dep = strings.TrimSpace(dep)
		for k, task := range d.tasks {
			if strings.TrimSpace(task.Title) == dep && d.ids[k] == "" && !slices.Contains(earlier, k) {
				return false
			}
		}
	}
	return true
}

func (d *draftDispatch) update(batch []int) *store.PMDraftDispatch {
	indexes := make([]int, len(batch))
	for k, i := range batch {
		indexes[k] = d.matches[i]
	}
	if !d.confirm {
		// Dropping a match can invalidate another entry's design scope or prerequisite.
		for changed := true; changed; {
			changed = false
			for k, j := range indexes {
				if j >= 0 && (!d.sameDesignScope(batch[k], batch, indexes) || !d.sameDraftDependencies(j, indexes[:k])) {
					indexes[k], changed = -1, true
				}
			}
		}
	}
	covered := make([]bool, len(d.tasks))
	for i, id := range d.ids {
		covered[i] = id != ""
	}
	matched := 0
	for _, j := range indexes {
		if j >= 0 {
			covered[j] = true
			matched++
		}
	}
	if matched == 0 {
		return nil
	}
	remaining := d.view
	remaining.Tasks = nil
	for j, task := range d.view.Tasks {
		if !covered[j] {
			remaining.Tasks = append(remaining.Tasks, task)
		}
	}
	return &store.PMDraftDispatch{
		ID: d.message.ID, Raw: d.raw, TaskIDs: d.ids, Indexes: indexes,
		Confirm: d.confirm, Inferred: d.inferred,
		Question: draftQuestion(remaining.Title, len(remaining.Tasks)), Detail: draftDetail(remaining),
	}
}
