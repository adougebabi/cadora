package store

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"cadora/internal/model"
)

// CreateTasks creates one dispatch atomically. Only the requested dev tasks
// are returned, in input order. Explicit parents take precedence over grouping.
func (s *Store) CreateTasks(projectID, title string, inputs []NewTask) ([]model.Task, error) {
	if len(inputs) == 0 {
		return nil, fail(400, "INVALID", "tasks must not be empty")
	}
	batch := make([]*preparedTask, len(inputs))
	parent := ""
	for i, in := range inputs {
		if id := strings.TrimSpace(in.Parent); id != "" {
			if parent != "" && parent != id {
				return nil, fail(400, "INVALID", "a dispatch must have a single parent")
			}
			parent = id
		}
		task, err := s.prepareTask(projectID, in)
		if err != nil {
			return nil, err
		}
		batch[i] = task
	}
	err := s.write([]string{TopicTasks, TopicMessages}, func(tx *sql.Tx) error {
		if parent != "" {
			if err := validateParent(tx, projectID, parent); err != nil {
				return err
			}
		} else if len(batch) > 1 || strings.TrimSpace(title) != "" {
			var err error
			parent, err = s.ensureParent(tx, projectID, title, batch)
			if err != nil {
				return err
			}
		}
		var cards dispatchBatch
		designs := map[string]string{}
		siblings := make([]depSibling, 0, len(batch))
		for _, task := range batch {
			task.Parent = parent
			if err := s.insertTask(tx, projectID, task, designs, &cards); err != nil {
				return err
			}
			siblings = append(siblings, depSibling{id: task.id, title: task.Title})
		}
		if err := resolveBatchDeps(tx, projectID, siblings); err != nil {
			return err
		}
		if parent != "" {
			if _, err := adoptAsContainer(tx, s.now(), parent); err != nil {
				return err
			}
		}
		return cards.post(tx, s.now(), projectID)
	})
	if err != nil {
		return nil, err
	}
	s.signalQueueChange()
	out := make([]model.Task, len(batch))
	for i, task := range batch {
		t, err := s.Task(task.id)
		if err != nil {
			return nil, err
		}
		out[i] = *t
	}
	return out, nil
}

func validateParent(tx *sql.Tx, projectID, id string) error {
	p, err := taskTx(tx, id)
	if err != nil {
		return err
	}
	if p.ProjectID != projectID || p.ParentID != "" {
		return fail(400, "INVALID", "parent %s must be a top-level task in this project", id)
	}
	return nil
}

func (s *Store) ensureParent(tx *sql.Tx, projectID, title string, batch []*preparedTask) (string, error) {
	title = strings.Join(strings.Fields(title), " ")
	if title == "" {
		title = batchTopic(batch)
	}
	if utf8.RuneCountInString(title) > 120 {
		return "", fail(400, "INVALID", "parent title must be at most 120 characters")
	}
	return s.namedParent(tx, projectID, title, len(batch))
}

func (s *Store) namedParent(tx *sql.Tx, projectID, title string, batchSize int) (string, error) {
	var id string
	err := tx.QueryRow("SELECT id FROM tasks WHERE project_id=? AND kind='parent' AND title=?", projectID, title).Scan(&id)
	if !errors.Is(err, sql.ErrNoRows) {
		return id, err
	}
	// A retry may have just one new item left after duplicate filtering.
	if batchSize == 1 {
		return "", nil
	}
	id, err = nextFreeID(tx, "task", "T-", "tasks")
	if err != nil {
		return "", err
	}
	_, err = tx.Exec("INSERT INTO tasks(id,project_id,kind,title,state,updated) VALUES(?,?,'parent',?,'triage',?)", id, projectID, title, s.now())
	return id, err
}

// Prefer a shared topic anywhere in the titles, including after different verbs.
// Sort first so retrying the same batch in a different order gives the same name.
func batchTopic(batch []*preparedTask) string {
	titles := make([]string, len(batch))
	for i, t := range batch {
		titles[i] = t.Title
	}
	slices.Sort(titles)
	first := []rune(titles[0])
	for n := min(16, len(first)); n >= 2; n-- {
		for i := 0; i+n <= len(first); i++ {
			topic := strings.TrimFunc(string(first[i:i+n]), func(r rune) bool { return unicode.IsSpace(r) || unicode.IsPunct(r) })
			if utf8.RuneCountInString(topic) < 2 || slices.Contains([]string{"新增", "支持", "修复", "优化", "调整", "实现", "增加", "功能"}, topic) {
				continue
			}
			if !slices.ContainsFunc(titles[1:], func(title string) bool { return !strings.Contains(title, topic) }) {
				return topic + "改进"
			}
		}
	}
	// Different interactions can belong to one theme without sharing literal text.
	for _, theme := range []struct {
		name     string
		keywords []string
	}{
		{"交互优化批次", []string{"拖动", "拖拽", "排序", "粘贴", "点击", "快捷键", "按钮", "弹窗", "输入框", "折叠", "侧栏", "导航"}},
		{"界面改版", []string{"布局", "页面", "样式", "颜色", "背景", "字体", "图标", "头像", "暗色", "主题"}},
		{"账号与访问管理", []string{"登录", "注册", "权限", "密码", "账号", "账户"}},
		{"任务调度优化", []string{"队列", "调度", "槽位", "并发", "派活", "排队"}},
	} {
		matches := 0
		for _, title := range titles {
			if slices.ContainsFunc(theme.keywords, func(word string) bool { return strings.Contains(title, word) }) {
				matches++
			}
		}
		if matches == len(titles) {
			return theme.name
		}
	}
	// For unfamiliar vocabulary use one representative subject, never a title list.
	return string(first[:min(10, len(first))]) + "等功能改进"
}

// BackfillT97 attaches the two existing batches without dispatching any work.
// Reject conflicting assignments so a retry never moves a task between parents.
func (s *Store) BackfillT97(projectID string) error {
	return s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		for _, batch := range []struct {
			first, last int
			title       string
		}{
			{79, 89, "交互优化批次"},
			{90, 92, "加载失败与请求风暴修复"},
		} {
			parent, err := s.namedParent(tx, projectID, batch.title, batch.last-batch.first+1)
			if err != nil {
				return err
			}
			if err := validateParent(tx, projectID, parent); err != nil {
				return err
			}
			for n := batch.first; n <= batch.last; n++ {
				id := fmt.Sprintf("T-%d", n)
				var current string
				err := tx.QueryRow(`SELECT parent_id FROM tasks
					WHERE project_id=? AND id=? AND kind<>'parent'
					AND NOT EXISTS (SELECT 1 FROM tasks WHERE parent_id=?)`, projectID, id, id).Scan(&current)
				if errors.Is(err, sql.ErrNoRows) {
					return fmt.Errorf("%s missing or already a parent in project %s", id, projectID)
				}
				if err != nil {
					return err
				}
				if current == parent {
					continue
				}
				if current != "" {
					return fmt.Errorf("%s already belongs to %s", id, current)
				}
				if _, err := tx.Exec("UPDATE tasks SET parent_id=? WHERE id=?", parent, id); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

// adoptAsContainer turns a top-level dev task that has sub-tasks but no work of its own into a container
// (kind 'parent'). The PM can hang sub-tasks under an existing task; that task stayed an ordinary dev
// task, so it was dispatched, its bot found nothing to change (the work is in the sub-tasks), and it
// never finished on its own — only containers follow their sub-tasks (schema_v28 trigger). A task that
// already pushed work of its own is left alone. Reports whether it converted.
func adoptAsContainer(tx *sql.Tx, now int64, id string) (bool, error) {
	var kind, parent, state string
	if err := tx.QueryRow("SELECT kind, parent_id, state FROM tasks WHERE id=?", id).Scan(&kind, &parent, &state); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		return false, err
	}
	if kind != "dev" || parent != "" || state == "done" || state == "canceled" {
		return false, nil
	}
	var children, pushed int
	tx.QueryRow("SELECT COUNT(*) FROM tasks WHERE parent_id=?", id).Scan(&children)
	tx.QueryRow("SELECT COUNT(*) FROM runs WHERE task_id=? AND json_extract(result,'$.pushed')=1", id).Scan(&pushed)
	if children == 0 || pushed > 0 {
		return false, nil
	}
	next := containerState(tx, id)
	// Another container may already carry this title (unique per project): then leave the task as it is.
	if _, err := tx.Exec("UPDATE tasks SET kind='parent', state=?, parked_reason='', updated=? WHERE id=?", next, now, id); err != nil {
		return false, nil
	}
	if err := cancelActive(tx, now, id); err != nil {
		return false, err
	}
	closeDecisions(tx, id)
	return true, nil
}

// containerState is the state a container follows from its sub-tasks, the same rule as the
// task_parent_progress trigger (schema_v33): done once every sub-task is done (merged), otherwise in
// progress ('triage'). A canceled or stopped sub-task keeps it open for the person to decide.
func containerState(tx *sql.Tx, id string) string {
	next := "triage"
	tx.QueryRow(`SELECT CASE WHEN EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id=?)
		AND NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id=? AND c.state<>'done')
		THEN 'done' ELSE 'triage' END`, id, id).Scan(&next)
	return next
}

// adoptLine is what PM says when a task turns out to be a container (rule chat-message-voice).
func adoptLine(id string) chatLine {
	return chatLine{TaskID: id, Text: id + " 自己没有改动、只有子任务，我把它改成需求容器，不再开发和验收，子任务全部合并后它自动完成"}
}

// adoptContainers converts every open top-level dev task that has sub-tasks and never pushed work of its
// own (T-102, T-108 from before containers were adopted). It runs at start-up so such a task leaves
// development, verification and its open decision cards without waiting for someone to touch it.
func (s *Store) adoptContainers() error {
	rows, err := s.db.Query(`SELECT t.id FROM tasks t WHERE t.kind='dev' AND t.parent_id=''
		AND t.state NOT IN ('done','canceled') AND EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id=t.id)`)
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
	if err := rows.Err(); err != nil {
		return err
	}
	for _, id := range ids {
		err := s.write([]string{TopicTasks, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
			var project string
			tx.QueryRow("SELECT project_id FROM tasks WHERE id=?", id).Scan(&project)
			ok, err := adoptAsContainer(tx, s.now(), id)
			if err != nil || !ok {
				return err
			}
			return say(tx, s.now(), project, "pm", adoptLine(id))
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// containerAction is what the person (or PM) can do on a container card. A container has no runs of its
// own, so nothing here starts development, verification or a merge, and nothing touches its sub-tasks
// (they keep their own state and flow):
//
//	cancel — close the container itself; it stays closed whatever its sub-tasks do later
//	skip, retry, back, … (e.g. answering an old decision card) — put its cards away and let it follow
//	its sub-tasks again
func (f *flowTx) containerAction(action, by string) error {
	t := f.t
	if t.State == "done" || t.State == "canceled" {
		if action == "cancel" || action == "skip" {
			closeDecisions(f.tx, t.ID)
			return nil
		}
		return fail(409, "STATE", "%s is already finished", t.ID)
	}
	switch {
	case action == "cancel" || action == "skip":
	case by == "" && (action == "retry" || action == "back" || action == "continue" || action == "more"):
		// An old decision card answered after the task became a container: nothing to rerun.
	default:
		return fail(409, "STATE", "%s 是需求容器，请操作子任务", t.ID)
	}
	if err := cancelActive(f.tx, f.now, t.ID); err != nil {
		return err
	}
	closeDecisions(f.tx, t.ID)
	if by == "user" {
		text := t.ID + " 这张卡片先跳过"
		if action == "cancel" {
			text = t.ID + " 这个需求不做了，关掉吧"
		}
		if err := f.say("user", chatLine{Text: text}); err != nil {
			return err
		}
	}
	if action == "cancel" {
		if _, err := f.tx.Exec("UPDATE tasks SET state='canceled', parked_reason='', updated=? WHERE id=?", f.now, t.ID); err != nil {
			return err
		}
		return f.say("pm", chatLine{Text: "好，" + t.ID + " 这个需求容器我关了，子任务不动，各自照常进行"})
	}
	if _, err := f.tx.Exec("UPDATE tasks SET state=?, parked_reason='', updated=? WHERE id=?", containerState(f.tx, t.ID), f.now, t.ID); err != nil {
		return err
	}
	return f.say("pm", chatLine{Text: "好，" + t.ID + " 的卡片我收起了，它跟着子任务走，子任务不受影响"})
}
