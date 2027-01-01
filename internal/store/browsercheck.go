package store

import (
	"database/sql"
	"fmt"
	"slices"
)

// What the space's own browser check (space/browsercheck.go) means for the work: runs that need a browser
// wait instead of failing one by one, and the person hears about it once.

// keepBrowserResult: a space that just restarted has not tried its browser yet; the last result stands.
func keepBrowserResult(before Detected, now *Detected) {
	if !now.BrowserTried && before.BrowserTried && now.HasFeature(FeatureUsecase) {
		now.BrowserTried, now.Browser, now.BrowserError = true, before.Browser, before.BrowserError
	}
}

// browserBroken says why this run cannot go to the space: it needs a browser and the space's does not open.
func browserBroken(tx *sql.Tx, spaceID, taskID, kind string) (string, error) {
	switch {
	case kind == "verify", kind == "design":
	case kind == "investigate" && (taskFlagged(tx, taskID, flagRepro) || taskFlagged(tx, taskID, flagJourney)):
	default:
		return "", nil
	}
	var problem string
	err := tx.QueryRow("SELECT COALESCE(json_extract(detected,'$.browserError'),'') FROM spaces WHERE id=?", spaceID).Scan(&problem)
	if err == sql.ErrNoRows || err == nil && problem == "" {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	// The project's own check lists the browser only when the project has something to look at.
	var raw string
	err = tx.QueryRow(`SELECT c.result FROM project_checks c JOIN tasks t ON t.project_id=c.project_id WHERE t.id=? AND c.space_id=?`, taskID, spaceID).Scan(&raw)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	var items []CheckItem
	decodeJSON(raw, &items)
	if browserIndex(items) < 0 {
		return "", nil
	}
	return "空间的浏览器打不开，修好后自动继续", nil
}

func browserIndex(items []CheckItem) int {
	return slices.IndexFunc(items, func(i CheckItem) bool { return i.Key == "browser" })
}

// browserNotice says, in the PM chat of each project that needs a browser, that the space's stopped or
// started working. It also corrects the project's check, so that one does not report the same again.
func browserNotice(tx *sql.Tx, now int64, spaceID string, before, after Detected) error {
	if !after.BrowserTried || before.BrowserTried && before.BrowserError == after.BrowserError {
		return nil
	}
	rows, err := tx.Query("SELECT project_id, result FROM project_checks WHERE space_id=?", spaceID)
	if err != nil {
		return err
	}
	checks := map[string][]CheckItem{}
	var ids []string
	for rows.Next() {
		var id, raw string
		if err := rows.Scan(&id, &raw); err != nil {
			rows.Close()
			return err
		}
		var items []CheckItem
		decodeJSON(raw, &items)
		checks[id], ids = items, append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	var space string
	tx.QueryRow("SELECT name FROM spaces WHERE id=?", spaceID).Scan(&space)
	space = firstNonEmpty(space, spaceID)
	ok := after.BrowserError == ""
	for _, id := range ids {
		items := checks[id]
		i := browserIndex(items)
		if i < 0 || items[i].OK == ok {
			continue
		}
		items[i].OK, items[i].Detail = ok, after.BrowserError
		if _, err := tx.Exec("UPDATE project_checks SET result=? WHERE project_id=? AND space_id=?", encodeJSON(items), id, spaceID); err != nil {
			return err
		}
		if ok && envFixed(items) {
			if err := resumeEnvStops(tx, now, id, spaceID); err != nil {
				return err
			}
		}
		line := chatLine{Text: fmt.Sprintf("%s 的浏览器好了，等着的验收和设计会自己接着跑。", space)}
		if !ok {
			line = chatLine{Text: fmt.Sprintf("%s 的浏览器打不开，我自动修不了。要用浏览器的验收和设计先停在这里等，不会一个个失败；你在那台机器上处理好后会自己接着跑。", space),
				Detail: after.BrowserError + "\n修复：" + envCheckFix["browser"]}
		}
		if err := mirrorPM(tx, now, id, line); err != nil {
			return err
		}
	}
	return nil
}
