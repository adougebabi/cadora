package store

import (
	"database/sql"
	"fmt"
	"regexp"
	"sort"
	"strings"

	"cadora/internal/model"
)

// ---------- deleting bots ----------

// BotWork lists the unfinished tasks a bot still has: the tasks it is assigned to that are neither done nor
// canceled, and the tasks it has a run queued or running for (a verify bot is not the task's assignee).
func botWork(q interface {
	Query(string, ...any) (*sql.Rows, error)
}, botID string) ([]string, error) {
	rows, err := q.Query(`SELECT id FROM tasks WHERE bot_id=? AND state NOT IN ('done','canceled')
		UNION SELECT task_id FROM runs WHERE bot_id=? AND state IN ('queued','running')
		ORDER BY 1`, botID, botID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

type BotDetail struct {
	*model.Bot
	ActiveTaskIDs []string `json:"activeTaskIds"`
}

func (s *Store) BotDetail(id string) (*BotDetail, error) {
	bot, err := s.Bot(id)
	if err != nil {
		return nil, err
	}
	active, err := botWork(s.db, id)
	if err != nil {
		return nil, err
	}
	return &BotDetail{Bot: bot, ActiveTaskIDs: active}, nil
}

// DeleteBot takes a bot off its project's team. The row stays (marked deleted) so tasks, runs and messages
// that name it still show who did the work. A bot with unfinished tasks cannot be deleted (409 BOT_BUSY), nor
// can the project's PM (every project has exactly one).
func (s *Store) DeleteBot(id string) error {
	return s.write([]string{TopicBots, TopicMessages}, func(tx *sql.Tx) error {
		var role, name string
		var deleted bool
		err := tx.QueryRow("SELECT role, name, deleted FROM bots WHERE id=?", id).Scan(&role, &name, &deleted)
		if err == sql.ErrNoRows || deleted {
			return notFound("bot", id)
		} else if err != nil {
			return err
		}
		if role == "pm" {
			return fail(400, "INVALID", "产品经理是项目自带的，不能删除")
		}
		busy, err := botWork(tx, id)
		if err != nil {
			return err
		}
		if len(busy) > 0 {
			return fail(409, "BOT_BUSY", "%s还有 %d 个进行中的任务（%s），任务结束后才能删除", name, len(busy), strings.Join(busy, "、"))
		}
		_, err = tx.Exec("UPDATE bots SET deleted=1, status='idle', current_task_id='', activity='' WHERE id=?", id)
		return err
	})
}

// RestoreBot puts a deleted bot back on its team, as it was (undo).
func (s *Store) RestoreBot(id string) (*model.Bot, error) {
	err := s.write([]string{TopicBots, TopicMessages}, func(tx *sql.Tx) error {
		res, err := tx.Exec("UPDATE bots SET deleted=0 WHERE id=? AND deleted=1", id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return notFound("deleted bot", id)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.Bot(id)
}

// ---------- target branch ----------

var badRef = regexp.MustCompile(`[\x00-\x20\x7f~^:?*\[\\]`)

// validBranch follows git's rules for branch names (git check-ref-format), in the person's words.
func validBranch(b string) error {
	if b == "" {
		return fail(400, "INVALID", "请填写分支名")
	}
	if len(b) > 200 {
		return fail(400, "INVALID", "分支名太长")
	}
	if badRef.MatchString(b) || strings.Contains(b, "..") || strings.Contains(b, "@{") || strings.Contains(b, "//") ||
		strings.HasPrefix(b, "/") || strings.HasSuffix(b, "/") || strings.HasPrefix(b, "-") || strings.HasSuffix(b, ".") ||
		strings.HasSuffix(b, ".lock") || b == "@" {
		return fail(400, "INVALID", "分支名不能有空格和 .. ，也不能用 ~ ^ : ? * [ \\ 这些字符")
	}
	for _, part := range strings.Split(b, "/") {
		if strings.HasPrefix(part, ".") {
			return fail(400, "INVALID", "分支名的每一段不能以 . 开头")
		}
	}
	return nil
}

// Branches is what the project's spaces last saw in its repository.
type Branches struct {
	Target   string   `json:"target"`
	Branches []string `json:"branches"`
	// Known: a space has listed the repository's branches, even if the list was empty.
	Known bool `json:"known"`
}

// ProjectBranches lists the repository branches the project's spaces reported when they last checked it.
func (s *Store) ProjectBranches(projectID string) (*Branches, error) {
	p, err := s.Project(projectID)
	if err != nil {
		return nil, err
	}
	return branchesOf(s.db, p), nil
}

func branchesOf(q interface {
	Query(string, ...any) (*sql.Rows, error)
}, p *model.Project) *Branches {
	out := &Branches{Target: p.TargetBranch, Branches: []string{}}
	seen := map[string]bool{}
	spaces := projectSpaces(q, p.ID, p.Settings)
	rows, err := q.Query(`SELECT space_id, branches, branches_at FROM project_checks
		WHERE project_id=? AND branches_at>0 ORDER BY branches_at DESC`, p.ID)
	if err != nil {
		return out
	}
	defer rows.Close()
	var latest int64
	for rows.Next() {
		var spaceID, raw string
		var at int64
		if err := rows.Scan(&spaceID, &raw, &at); err != nil || !contains(spaces, spaceID) {
			continue
		}
		if latest > at {
			break
		}
		latest = at
		out.Known = true
		var list []string
		decodeJSON(raw, &list)
		for _, b := range list {
			if !seen[b] {
				seen[b] = true
				out.Branches = append(out.Branches, b)
			}
		}
	}
	sort.Slice(out.Branches, func(i, j int) bool {
		// The target first, then the usual long-lived branches, then the rest by name.
		rank := func(b string) int {
			switch {
			case b == p.TargetBranch:
				return 0
			case b == "main" || b == "master":
				return 1
			case b == "develop" || b == "dev":
				return 2
			case strings.HasPrefix(b, "release"):
				return 3
			}
			return 4
		}
		if ri, rj := rank(out.Branches[i]), rank(out.Branches[j]); ri != rj {
			return ri < rj
		}
		return out.Branches[i] < out.Branches[j]
	})
	return out
}

// SetTargetBranch changes the branch a project's new tasks start from and merge into. Tasks already opened
// keep the branch they were opened against (tasks.target_branch), so finished tasks' records do not change and
// tasks in progress finish where they started. When the project's spaces have listed the repository's
// branches, the new one must be among them.
func (s *Store) SetTargetBranch(projectID, branch string) (*model.Project, error) {
	branch = strings.TrimSpace(branch)
	if branch != "" {
		if err := validBranch(branch); err != nil {
			return nil, err
		}
	}
	err := s.write([]string{TopicProjects, TopicMessages}, func(tx *sql.Tx) error {
		p, err := projectTx(tx, projectID)
		if err != nil {
			return err
		}
		if branch != "" {
			if b := branchesOf(tx, p); b.Known && !contains(b.Branches, branch) {
				return fail(400, "BRANCH_NOT_FOUND", "仓库里没有找到「%s」。请检查分支名，或创建分支后重新检查仓库", branch)
			}
		}
		if branch == p.TargetBranch {
			if branch == "" {
				return nil
			}
			return fail(400, "UNCHANGED", "这就是当前的目标分支，不需要保存")
		}
		now := s.now()
		if _, err := tx.Exec("UPDATE projects SET target_branch=?, target_prev=?, target_changed=? WHERE id=?", branch, p.TargetBranch, now, projectID); err != nil {
			return err
		}
		// The access checks look for the target branch, and the knowledge files are read from it.
		if err := requestChecks(tx, projectID, "", s.now()); err != nil {
			return err
		}
		markKnowledgeStale(tx, projectID)
		var request, response string
		if branch == "" {
			request = fmt.Sprintf("清除目标分支 %s 吧", p.TargetBranch)
			response = "好，目标分支已清除"
		} else {
			request = fmt.Sprintf("目标分支从 %s 改成 %s 吧", firstNonEmpty(p.TargetBranch, "未设置"), branch)
			response = fmt.Sprintf("好，之后的新任务从 %s 开出并合并回 %s，已有任务不变", branch, branch)
		}
		if err := say(tx, now, projectID, "user", chatLine{Text: request}); err != nil {
			return err
		}
		return say(tx, now, projectID, "pm", chatLine{Text: response})
	})
	if err != nil {
		return nil, err
	}
	return s.Project(projectID)
}
