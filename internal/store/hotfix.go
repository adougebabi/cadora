package store

import (
	"database/sql"
	"fmt"
	"regexp"
	"time"

	"cadora/internal/model"
)

// An empty outcome requests the project merge lock. The space returns the lease
// with its result so a late report cannot finish another space's merge.
type Hotfix struct {
	ProjectID string `json:"projectId"`
	Repo      string `json:"repo"`
	Main      string `json:"main"`
	Lease     int64  `json:"lease,omitempty"`
	Outcome   string `json:"outcome,omitempty"`
	Detail    string `json:"detail,omitempty"`
}

var objectID = regexp.MustCompile("^[0-9a-f]{40}([0-9a-f]{24})?$")

func (s *Store) Hotfix(space string, h Hotfix) (int64, error) {
	var lease int64
	err := s.write([]string{TopicMessages, TopicTasks, TopicInbox}, func(tx *sql.Tx) error {
		p, err := projectTx(tx, h.ProjectID)
		if err != nil {
			return err
		}
		if p.TargetBranch != "dev" || p.Repo != h.Repo || !spaceAllowed(tx, p.ID, space, "integrate", p.Settings) || !objectID.MatchString(h.Main) {
			return fail(400, "INVALID", "无效的 main 同步请求")
		}
		now := s.now()
		if h.Outcome == "" {
			lease = now + (3 * time.Minute).Milliseconds()
			res, err := tx.Exec(`UPDATE projects SET hotfix_main=?,hotfix_space=?,hotfix_until=?,hotfix_decision='' WHERE id=? AND hotfix_until<=?
				AND (hotfix_until<>0 OR hotfix_main<>?)
				AND NOT EXISTS (SELECT 1 FROM runs r JOIN tasks t ON r.task_id=t.id
                    WHERE t.project_id=? AND t.state='integrating' AND r.kind='integrate' AND r.state='running' AND r.cancel=0)`, h.Main, space, lease, p.ID, now, h.Main, p.ID)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				lease = 0
			}
			return nil
		}
		res, err := tx.Exec(`UPDATE projects SET hotfix_until=0,hotfix_space='',hotfix_decision='' WHERE id=? AND hotfix_main=? AND hotfix_space=? AND hotfix_until=? AND hotfix_until>0`, p.ID, h.Main, space, h.Lease)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil
		}
		sha := shortSHA(h.Main)
		ref := map[string]any{"kind": "commit", "id": sha, "sha": h.Main, "url": CommitWebURL(p.Repo, h.Main)}
		line := chatLine{Detail: h.Detail, Refs: []map[string]any{ref}}
		switch h.Outcome {
		case "included", "release", "superseded":
			return nil
		case "merged":
			line.Text = fmt.Sprintf("我已把 main 上的紧急修复 %s 合回 dev", sha)
			if short(h.Detail) {
				line.Text = fmt.Sprintf("我已把 main 上的紧急修复「%s」（%s）合回 dev", h.Detail, sha)
				line.Detail = ""
			}
		case "conflict", "failed":
			line.Text = fmt.Sprintf("我没能把 main 上的紧急修复 %s 合回 dev，请选下一步", sha)
			if h.Outcome == "conflict" {
				line.Text = fmt.Sprintf("我把 main 上的紧急修复 %s 合回 dev 时遇到冲突，请选下一步", sha)
			}
			if err := say(tx, now, p.ID, "pm", line); err != nil {
				return err
			}
			question := "我该怎么继续把 main 上的紧急修复合回 dev？"
			id, err := nextFreeID(tx, "decision", "D-", "decisions")
			if err != nil {
				return err
			}
			opts := []model.Option{{ID: "manual", Label: "我来协调原改动者处理", Recommended: true}, {ID: "retry", Label: "下次巡检重试"}}
			if _, err := tx.Exec("INSERT INTO decisions(id,project_id,question,options,state,created,kind) VALUES(?,?,?,?,'open',?,'hotfix')", id, p.ID, question, encodeJSON(opts), now); err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE projects SET hotfix_decision=? WHERE id=?", id, p.ID); err != nil {
				return err
			}
			body := map[string]any{}
			body["decisionId"], body["question"], body["options"] = id, question, opts
			_, err = insertMessage(tx, now, "group:"+p.ID, "pm", "decision", body)
			return err
		default:
			return fail(400, "INVALID", "未知的同步结果")
		}
		return say(tx, now, p.ID, "pm", line)
	})
	return lease, err
}
