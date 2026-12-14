package store

import (
	"database/sql"
	"strings"
	"unicode/utf8"

	"cadora/internal/model"
)

// Task labels: model.PresetLabels plus anything the person or PM types.

const (
	maxLabels     = 10
	maxLabelRunes = 20
)

// normLabels trims the labels, drops empty ones and repeats (ignoring case), spells presets the
// preset way ("BUG" → "bug"), and rejects too many or too long labels. The result is never nil.
func normLabels(in []string) ([]string, error) {
	out := []string{}
	seen := map[string]bool{}
	for _, l := range in {
		l = strings.Join(strings.Fields(l), " ")
		if l == "" {
			continue
		}
		if strings.EqualFold(l, "PC") {
			l = "PC"
		}
		for _, p := range model.PresetLabels {
			if strings.EqualFold(l, p) {
				l = p
				break
			}
		}
		key := strings.ToLower(l)
		if seen[key] {
			continue
		}
		if utf8.RuneCountInString(l) > maxLabelRunes {
			return nil, fail(400, "INVALID", "label %q is longer than %d characters", l, maxLabelRunes)
		}
		seen[key] = true
		out = append(out, l)
	}
	if len(out) > maxLabels {
		return nil, fail(400, "INVALID", "a task has at most %d labels", maxLabels)
	}
	return out, nil
}

func setLabels(tx *sql.Tx, taskID string, labels []string) error {
	_, err := tx.Exec("UPDATE tasks SET labels=? WHERE id=?", encodeJSON(orEmpty(labels)), taskID)
	return err
}

// LabelChoices is what the label picker offers: the presets, then the custom labels the project's tasks
// already use (most used first).
type LabelChoices struct {
	Presets []string `json:"presets"`
	Custom  []string `json:"custom"`
}

func (s *Store) Labels(projectID string) (*LabelChoices, error) {
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	rows, err := s.db.Query("SELECT j.value, COUNT(*) n FROM tasks, json_each(tasks.labels) j WHERE tasks.project_id=? AND json_valid(tasks.labels) GROUP BY j.value ORDER BY n DESC, j.value", projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	preset := map[string]bool{}
	for _, p := range model.PresetLabels {
		preset[p] = true
	}
	out := &LabelChoices{Presets: append([]string{}, model.PresetLabels...), Custom: []string{}}
	for rows.Next() {
		var l string
		var n int
		if err := rows.Scan(&l, &n); err != nil {
			return nil, err
		}
		if !preset[l] {
			out.Custom = append(out.Custom, l)
		}
	}
	return out, rows.Err()
}
