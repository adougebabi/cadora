package store

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	"cadora/internal/model"
)

// PM gates prototypes (2026-12-21: "PM 自己都觉得不过的，就不需要等用户了"). With the gate on, a new
// prototype is held from the person (pm_gate='pending': no card, no inbox item, not counted as waiting on
// him) and PM reviews it first:
//   - PM sends it back (verdict back): it goes back to the design bot with PM's notes, and the person
//     never sees that version, up to PMGateRounds times in a row for the task;
//   - PM passes it, or the rounds are used up, or PM cannot look at pictures, or PM gives no verdict
//     within PMGateStale: the card goes to the person as before (pm_gate='shown'), PM's review attached.
//
// Prototypes recorded with the gate off have pm_gate='' and behave as before.

// PMGateRounds is how many versions of one design task PM may send back before the person sees one.
const PMGateRounds = 2

// PMGateStale is how long a prototype may wait for PM's verdict before it goes to the person anyway.
const PMGateStale = 30 * time.Minute

const (
	gatePending  = "pending"
	gateShown    = "shown"
	gateAutoBack = "auto_back"
)

// gateHeld is the SQL condition for a task whose current prototype is held for PM's review.
const gateHeld = "EXISTS(SELECT 1 FROM prototypes gp WHERE gp.id=tasks.prototype_id AND gp.pm_gate='" + gatePending + "')"

// PrototypeGate is the gate state of a prototype ("" when it was recorded without the gate).
func (s *Store) PrototypeGate(prototypeID string) string {
	var g string
	s.db.QueryRow("SELECT pm_gate FROM prototypes WHERE id=?", prototypeID).Scan(&g)
	return g
}

// pmAutoBacks counts the versions of a task PM sent back through the gate since the person last saw one.
func pmAutoBacks(tx *sql.Tx, taskID string) int {
	var n int
	tx.QueryRow(`SELECT COUNT(*) FROM prototypes WHERE task_id=? AND pm_gate=?
		AND version > COALESCE((SELECT MAX(version) FROM prototypes WHERE task_id=? AND pm_gate IN ('', ?)), 0)`,
		taskID, gateAutoBack, taskID, gateShown).Scan(&n)
	return n
}

// gateAfterReview carries out PM's verdict on a held prototype: send it back on PM's behalf, or show it.
// It reports whether the prototype went back to the design bot.
func (s *Store) gateAfterReview(t *model.Task, r *PrototypeReview) (bool, error) {
	if s.PrototypeGate(t.PrototypeID) != gatePending {
		return false, nil
	}
	if r.Verdict == "back" && len(r.Notes) > 0 {
		var rounds int
		err := s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
			rounds = pmAutoBacks(tx, t.ID)
			if rounds >= PMGateRounds {
				return nil
			}
			_, err := tx.Exec("UPDATE prototypes SET pm_gate=? WHERE id=? AND pm_gate=?", gateAutoBack, t.PrototypeID, gatePending)
			return err
		})
		if err != nil {
			return false, err
		}
		if rounds < PMGateRounds {
			if _, err := s.RejectTaskByPM(t.ID, r.Notes); err != nil {
				return false, err
			}
			return true, nil
		}
	}
	return false, s.ReleasePrototype(t.ID)
}

// ReleasePrototype shows the task's held prototype to the person (no-op when nothing is held).
func (s *Store) ReleasePrototype(taskID string) error {
	return s.write([]string{TopicTasks, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		return releasePrototypeTx(tx, s.now(), taskID)
	})
}

func releasePrototypeTx(tx *sql.Tx, now int64, taskID string) error {
	var protoID, projectID, state string
	err := tx.QueryRow("SELECT prototype_id, project_id, state FROM tasks WHERE id=?", taskID).Scan(&protoID, &projectID, &state)
	if errors.Is(err, sql.ErrNoRows) || state != "awaiting_approval" || protoID == "" {
		return nil
	}
	if err != nil {
		return err
	}
	res, err := tx.Exec("UPDATE prototypes SET pm_gate=? WHERE id=? AND pm_gate=?", gateShown, protoID, gatePending)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil
	}
	bot, card, err := prototypeCardTx(tx, protoID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE tasks SET updated=? WHERE id=?", now, taskID); err != nil {
		return err
	}
	return postPrototypeCard(tx, now, projectID, bot, card)
}

// ReleaseStalePrototypes shows held prototypes PM has not decided on within PMGateStale.
func (s *Store) ReleaseStalePrototypes() error {
	rows, err := s.db.Query(`SELECT t.id FROM tasks t JOIN prototypes p ON p.id=t.prototype_id
		WHERE t.state='awaiting_approval' AND p.pm_gate=? AND p.created<?`, gatePending, s.now()-PMGateStale.Milliseconds())
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if err := s.ReleasePrototype(id); err != nil {
			return err
		}
	}
	return rows.Err()
}

// postPrototypeCard posts the prototype card in the project group and PM chat.
func postPrototypeCard(tx *sql.Tx, now int64, projectID, botID string, card map[string]any) error {
	for _, conv := range []string{"group:" + projectID, "pm:" + projectID} {
		if _, err := insertMessage(tx, now, conv, "bot:"+botID, "prototype", card); err != nil {
			return err
		}
	}
	return nil
}

// prototypeCardTx rebuilds a prototype's chat card from its stored row, and the bot that made it.
func prototypeCardTx(tx *sql.Tx, protoID string) (string, map[string]any, error) {
	var taskID, note, shotsJSON, branch, commitSHA, html, site, repo, bot string
	var version int
	err := tx.QueryRow(`SELECT p.task_id, p.version, p.note, p.screenshots, p.branch, p.commit_sha, COALESCE(p.html_artifact,''), p.site_artifact,
		COALESCE(pr.repo,''), COALESCE(r.bot_id,'')
		FROM prototypes p JOIN tasks t ON t.id=p.task_id JOIN projects pr ON pr.id=t.project_id LEFT JOIN runs r ON r.id=p.run_id
		WHERE p.id=?`, protoID).Scan(&taskID, &version, &note, &shotsJSON, &branch, &commitSHA, &html, &site, &repo, &bot)
	if err != nil {
		return "", nil, fmt.Errorf("prototype %s: %w", protoID, err)
	}
	var shots []model.Screenshot
	decodeJSON(shotsJSON, &shots)
	isCode := html == "" && (branch != "" || commitSHA != "")
	return bot, prototypeCard(taskID, protoID, version, note, shots, isCode, branch, commitSHA, repo, site != ""), nil
}

// prototypeCard is the chat card for one prototype version.
func prototypeCard(taskID, protoID string, version int, note string, shots []model.Screenshot, isCode bool, branch, commitSHA, repo string, hasSite bool) map[string]any {
	var shot string
	for _, sh := range shots {
		if sh.Viewport <= 600 && sh.ArtifactID != "" {
			shot = sh.ArtifactID
			break
		}
	}
	if shot == "" {
		for _, sh := range shots {
			if sh.ArtifactID != "" {
				shot = sh.ArtifactID
				break
			}
		}
	}
	card := map[string]any{"taskId": taskID, "prototypeId": protoID, "version": version, "note": note, "state": "draft", "screenshot": shot}
	if isCode {
		if branch != "" {
			card["branch"] = branch
		}
		if commitSHA != "" {
			card["commitSha"] = commitSHA
			if u := CommitWebURL(repo, commitSHA); u != "" {
				card["commitUrl"] = u
			}
		}
		if len(shots) > 0 {
			card["screenshots"] = shots
		}
		if hasSite {
			card["site"] = true // a clickable preview on the prototype page
		}
	}
	return card
}
