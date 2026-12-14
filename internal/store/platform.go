package store

import (
	"database/sql"
	"encoding/json"
	"slices"
	"strings"

	"cadora/internal/model"
)

const manualPlatform = "internal:manual-platform-labels"

type platform int

const (
	pc     platform = 1
	mobile platform = 2
	both            = pc | mobile
)

func labelPlatform(labels []string) platform {
	var p platform
	for _, l := range labels {
		switch {
		case strings.EqualFold(l, "PC"):
			p |= pc
		case l == "手机":
			p |= mobile
		}
	}
	return p
}

// Only use path components, never the task title or brief. A device-specific
// component narrows a shared responsive page to that device.
func areaPlatform(area string) platform {
	path := strings.TrimPrefix(strings.ToLower(strings.ReplaceAll(strings.TrimSpace(area), "\\", "/")), "./")
	root, _, _ := strings.Cut(path, "/")
	switch root {
	case "internal", "server", "backend", "api", "cmd", "docs", "scripts":
		return 0
	}
	var p platform
	for _, part := range strings.FieldsFunc(path, func(r rune) bool { return strings.ContainsRune("/._-", r) }) {
		switch part {
		case "pc", "desktop", "电脑端", "pc端":
			p |= pc
		case "mobile", "phone", "ios", "android", "h5", "手机", "手机端", "移动端":
			p |= mobile
		case "两端", "双端":
			p |= both
		}
	}
	if p == 0 {
		for _, shared := range []string{"web/src/pages", "web/src/components", "web/src/index.css"} {
			if path == shared || strings.HasPrefix(path, shared+"/") {
				return both
			}
		}
	}
	return p
}

func scopePlatform(areas []string, explicit string) (platform, error) {
	switch strings.ToLower(strings.TrimSpace(explicit)) {
	case "", "auto":
		var p platform
		for _, area := range areas {
			p |= areaPlatform(area)
		}
		return p, nil
	case "pc":
		return pc, nil
	case "mobile", "手机":
		return mobile, nil
	case "both", "两端":
		return both, nil
	case "none", "无界面":
		return 0, nil
	default:
		return 0, fail(400, "INVALID", "invalid platform %q", explicit)
	}
}

func withPlatform(labels []string, p platform) []string {
	out := []string{}
	for _, l := range labels {
		if !strings.EqualFold(l, "PC") && l != "手机" {
			out = append(out, l)
		}
	}
	if p&pc != 0 {
		out = append(out, "PC")
	}
	if p&mobile != 0 {
		out = append(out, "手机")
	}
	return out
}

func markManual(tx *sql.Tx, id string) error {
	_, err := tx.Exec("UPDATE tasks SET flags=json_insert(flags,'$[#]',?) WHERE id=?", manualPlatform, id)
	return err
}

func updateScope(tx *sql.Tx, t *model.Task, patch TaskPatch) error {
	var manual bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM tasks,json_each(tasks.flags) f WHERE tasks.id=? AND f.value=?)", t.ID, manualPlatform).Scan(&manual); err != nil {
		return err
	}
	labels := t.Labels
	if patch.Labels != nil {
		var err error
		labels, err = normLabels(*patch.Labels)
		if err != nil {
			return err
		}
		if !manual && labelPlatform(labels) != labelPlatform(t.Labels) {
			if err := markManual(tx, t.ID); err != nil {
				return err
			}
			manual = true
		}
	}
	if patch.Platform != nil || (patch.Areas != nil && !slices.Equal(t.Areas, *patch.Areas)) {
		explicit := ""
		if patch.Platform != nil {
			explicit = *patch.Platform
		}
		if patch.Areas != nil {
			t.Areas = *patch.Areas
		}
		p, err := scopePlatform(t.Areas, explicit)
		if err != nil {
			return err
		}
		if !manual {
			labels, err = normLabels(withPlatform(labels, p))
			if err != nil {
				return err
			}
		}
		if _, err := tx.Exec("UPDATE tasks SET areas=? WHERE id=?", encodeJSON(orEmpty(t.Areas)), t.ID); err != nil {
			return err
		}
	}
	return setLabels(tx, t.ID, labels)
}

func backfillPlatforms(tx *sql.Tx) error {
	rows, err := tx.Query("SELECT id,areas,labels,flags FROM tasks WHERE areas <> '[]'")
	if err != nil {
		return err
	}
	defer rows.Close()
	pending := map[string][]string{}
	for rows.Next() {
		var id string
		var a, l, f []byte
		if err := rows.Scan(&id, &a, &l, &f); err != nil {
			return err
		}
		var areas, labels, flags []string
		if json.Unmarshal(a, &areas) != nil || json.Unmarshal(l, &labels) != nil || json.Unmarshal(f, &flags) != nil || slices.Contains(flags, manualPlatform) || labelPlatform(labels) != 0 {
			continue
		}
		p, _ := scopePlatform(areas, "")
		if p != 0 {
			next := withPlatform(labels, p)
			if len(next) <= maxLabels {
				pending[id] = next
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for id, labels := range pending {
		if err := setLabels(tx, id, labels); err != nil {
			return err
		}
	}
	return nil
}
