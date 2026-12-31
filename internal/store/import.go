package store

import (
	"database/sql"
	"slices"

	"cadora/internal/model"
)

// ImportData is a complete set of records loaded in one transaction (the demo scenario, tests).
type ImportData struct {
	Projects  []model.Project
	Spaces    []model.Space
	Bots      []model.Bot
	Tasks     []model.Task
	Runs      []model.Run
	Messages  []model.Message
	Decisions []model.Decision
	Debts     []model.Debt
	Knowledge map[string]map[string]string // project → path → content
	Proposals []Proposal
}

// Empty reports whether the database has no projects yet.
func (s *Store) Empty() (bool, error) {
	var n int
	err := s.db.QueryRow("SELECT COUNT(*) FROM projects WHERE " + realProject).Scan(&n)
	return n == 0, err
}

// Import loads records into an empty database.
func (s *Store) Import(d ImportData) error {
	empty, err := s.Empty()
	if err != nil {
		return err
	}
	if !empty {
		return fail(409, "NOT_EMPTY", "the database already has projects; import only into a new data directory")
	}
	return s.write([]string{TopicProjects, TopicBots, TopicTasks, TopicMessages, TopicInbox, TopicSpaces}, func(tx *sql.Tx) error {
		now := s.now()
		for _, p := range d.Projects {
			p.Settings.DesignMode = p.Settings.EffectiveDesignMode()
			if _, err := tx.Exec("INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES(?,?,?,?,?,?)", p.ID, p.Name, p.Repo, p.TargetBranch, encodeJSON(p.Settings), now); err != nil {
				return err
			}
			now++
		}
		for _, sp := range d.Spaces {
			if _, err := tx.Exec("INSERT INTO spaces(id,name,state,last_seen,labels,slots,cpu,memory) VALUES(?,?,?,?,?,?,?,?)", sp.ID, sp.Name, sp.State, sp.LastSeen, encodeJSON(sp.Labels), sp.Slots, sp.CPU, sp.Memory); err != nil {
				return err
			}
			for _, e := range sp.Engines {
				if _, err := tx.Exec("INSERT INTO engine_accounts(space_id,engine,state,limited_until) VALUES(?,?,?,?)", sp.ID, e.Name, e.State, e.Until); err != nil {
					return err
				}
			}
			for _, pid := range sp.Projects {
				if _, err := tx.Exec("INSERT INTO space_assignments(project_id,space_id) VALUES(?,?)", pid, sp.ID); err != nil {
					return err
				}
			}
		}
		for i, b := range d.Bots {
			if b.EngineKey == "" {
				b.EngineKey = engineKeyOf(b.Engine)
			}
			if _, err := tx.Exec("INSERT INTO bots("+botCols+",position) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
				b.ID, b.ProjectID, b.Role, b.Name, b.Engine, b.Model, b.SpaceID, b.Status, b.CurrentTaskID, b.Activity, b.LastSeen, b.CostToday, b.Enabled, encodeJSON(b.Avatar), b.EngineKey, b.FallbackEngine, i); err != nil {
				return err
			}
		}
		// Imported tasks keep their queue place when they have one; the rest follow automatic ordering.
		for i, t := range d.Tasks {
			prio, err := normPriority(t.Priority)
			if err != nil {
				return err
			}
			size, err := normSize(t.Size)
			if err != nil {
				return err
			}
			labels, err := normLabels(t.Labels)
			if err != nil {
				return err
			}
			pos := t.QueuePos
			if pos == 0 {
				pos = len(d.Tasks) + i + 1
			}
			if _, err := tx.Exec("INSERT INTO tasks("+taskCols+",priority,size,labels,queue_pos,parent_id,queue_manual,module) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
				t.ID, t.ProjectID, t.Kind, t.Title, t.State, t.ParkedReason, t.BotID, encodeJSON(orEmpty(t.Criteria)), encodeJSON(orEmpty(t.Deps)), t.ReworkCount, t.Branch, t.Milestone, t.PrototypeID, t.Summary, encodeJSON(orEmpty(t.Flags)), t.UpdatedAt, t.Brief, encodeJSON(orEmpty(t.Areas)), t.LastReport, encodeJSON(orEmpty(t.Checks)), prio, size, encodeJSON(labels), pos, t.ParentID, t.QueuePos > 0, t.Module); err != nil {
				return err
			}
			if t.Plan != nil {
				for _, v := range slices.Concat(t.Plan.History, []model.PlanVersion{*t.Plan}) {
					if _, err := tx.Exec("INSERT INTO plans(task_id,version,run_id,content,model,effort,cost,feedback,tasks,created) VALUES(?,?,?,?,?,?,?,?,?,?)",
						t.ID, v.Version, v.RunID, encodeJSON(v.Plan), v.Model, v.Effort, v.CostUSD, v.Feedback, encodeJSON(orEmpty(v.Tasks)), v.Created); err != nil {
						return err
					}
				}
			}
			if t.Plan != nil {
				for _, v := range slices.Concat(t.Plan.History, []model.PlanVersion{*t.Plan}) {
					if _, err := tx.Exec("INSERT INTO plans(task_id,version,run_id,content,model,effort,cost,feedback,tasks,created) VALUES(?,?,?,?,?,?,?,?,?,?)",
						t.ID, v.Version, v.RunID, encodeJSON(v.Plan), v.Model, v.Effort, v.CostUSD, v.Feedback, encodeJSON(orEmpty(v.Tasks)), v.Created); err != nil {
						return err
					}
				}
				// The plans' answer_outcomes name answers by id, so the ids are kept.
				for _, a := range t.Plan.Answers {
					if _, err := tx.Exec("INSERT INTO plan_answers(id,task_id,version,question,text) VALUES(?,?,?,?,?)", a.ID, t.ID, a.Version, a.Question, a.Text); err != nil {
						return err
					}
				}
			}
		}
		if err := reorderProjects(tx); err != nil {
			return err
		}
		for _, r := range d.Runs {
			var cost any
			if r.Cost != nil {
				cost = *r.Cost
			}
			if _, err := tx.Exec("INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,ended,summary,minutes,cost) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
				r.ID, r.TaskID, r.Kind, r.BotID, r.SpaceID, r.Engine, r.State, r.StartedAt, r.EndedAt, r.Summary, r.Minutes, cost); err != nil {
				return err
			}
		}
		for _, b := range d.Bots {
			if b.EngineBinding == nil {
				continue
			}
			space, err := botBindingSpace(tx, b.ProjectID, b.EngineKey, &b.EngineBinding.SpaceID, sql.NullString{})
			if err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE bots SET engine_space_id=? WHERE id=?", space, b.ID); err != nil {
				return err
			}
		}
		if err := backfillImportedBindings(tx); err != nil {
			return err
		}
		for _, m := range d.Messages {
			if _, err := tx.Exec("INSERT INTO messages(id,conversation_id,author,kind,at,body) VALUES(?,?,?,?,?,?)", m.ID, m.ConversationID, m.Author, m.Kind, m.At, encodeJSON(m.Body)); err != nil {
				return err
			}
		}
		for _, dc := range d.Decisions {
			state := dc.State
			if state == "" {
				state = "open"
			}
			if _, err := tx.Exec("INSERT INTO decisions(id,project_id,task_id,question,options,recommendation,choice,state,created) VALUES(?,?,?,?,?,?,?,?,?)",
				dc.ID, dc.ProjectID, dc.TaskID, dc.Question, encodeJSON(dc.Options), dc.Recommendation, dc.Choice, state, dc.CreatedAt); err != nil {
				return err
			}
		}
		for _, db := range d.Debts {
			if _, err := tx.Exec("INSERT INTO debts(id,project_id,task_id,text,state,created) VALUES(?,?,?,?,'open',?)", db.ID, db.ProjectID, db.TaskID, db.Text, db.CreatedAt); err != nil {
				return err
			}
		}
		for pid, files := range d.Knowledge {
			if _, err := tx.Exec("INSERT INTO knowledge_snapshots(project_id,sha,files,at,stale) VALUES(?,?,?,?,0)", pid, "demo", encodeJSON(files), s.now()); err != nil {
				return err
			}
		}
		for _, p := range d.Proposals {
			if _, err := tx.Exec("INSERT INTO knowledge_proposals(id,project_id,path,content,reason,source,state,task_id,created) VALUES(?,?,?,?,?,?,?,?,?)",
				p.ID, p.ProjectID, p.Path, p.Content, p.Reason, p.Source, p.State, p.TaskID, p.Created); err != nil {
				return err
			}
		}
		// New messages created later must not collide with imported ids (m1, g1, …).
		_, err := tx.Exec("INSERT INTO counters(name,value) VALUES('message', 10000) ON CONFLICT(name) DO NOTHING")
		return err
	})
}

func orEmpty[T any](v []T) []T {
	if v == nil {
		return []T{}
	}
	return v
}

// engineKeyOf maps an engine's display name to its adapter key.
func engineKeyOf(label string) string {
	switch label {
	case "Claude Code":
		return "claude"
	case "Codex":
		return "codex"
	case "OpenCode":
		return "opencode"
	case "Antigravity":
		return "antigravity"
	}
	return ""
}
