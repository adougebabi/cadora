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
		for _, task := range batch {
			task.Parent = parent
			if err := s.insertTask(tx, projectID, task, designs, &cards); err != nil {
				return err
			}
		}
		return cards.post(tx, s.now(), projectID)
	})
	if err != nil {
		return nil, err
	}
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
