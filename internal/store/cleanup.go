package store

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"strings"
	"time"

	"cadora/internal/brand"
	"cadora/internal/model"
)

// RepoCacheName identifies a space's bare clone without sending repository credentials.
func RepoCacheName(url string) string {
	sum := sha256.Sum256([]byte(url))
	return hex.EncodeToString(sum[:8]) + ".git"
}

type CleanupItem struct {
	TaskID string `json:"taskId"`
	Path   string `json:"path"`  // relative to space/work, or a Git ref for a leftover branch
	DueAt  int64  `json:"dueAt"` // Unix milliseconds
	Reason string `json:"reason"`
	Cache  string `json:"cache"`
	Branch string `json:"branch,omitempty"`
}

const terminalTask = `(t.state IN ('done','failed','canceled') OR
   (t.state='parked' AND EXISTS (SELECT 1 FROM decisions d WHERE d.task_id=t.id AND d.state='open'
     AND d.kind IN ('design_failed','verify_failed','verify_env','merge_failed','merge_network','knowledge_failed','rework_cap','merge_conflict_cap'))))
 AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.state IN ('running','queued','suspended'))`

// PendingCleanup lists due work on this space. A reused directory always stays
// with the same task. Branches can outlive their worktrees (including after a crash).
func (s *Store) PendingCleanup(space string, names, branchTasks []string) ([]CleanupItem, error) {
	return s.pendingCleanup(space, PatrolInventory{Work: names, Branches: branchTasks}, nil)
}

type PatrolInventory struct {
	Work      []string `json:"work"`
	Branches  []string `json:"branches"`
	Processes []string `json:"processes"`
	Caches    []string `json:"caches"`
}

type PatrolPlan struct {
	Cleanup   []CleanupItem     `json:"cleanup"`
	Processes map[string]string `json:"processes"`
	Caches    map[string]bool   `json:"caches"`
	Skipped   []CleanupItem     `json:"skipped"`
}

func (s *Store) PlanPatrol(space string, in PatrolInventory) (PatrolPlan, error) {
	s.cleanupPatrol.record(space, s.now())
	states, err := s.TerminalProcessTasks(space, in.Processes)
	plan := PatrolPlan{Processes: states, Caches: map[string]bool{}}
	if err == nil {
		plan.Cleanup, err = s.pendingCleanup(space, in, &plan)
	}
	return plan, err
}

func (s *Store) pendingCleanup(space string, in PatrolInventory, plan *PatrolPlan) ([]CleanupItem, error) {
	if len(in.Work)+len(in.Branches)+len(in.Caches) == 0 {
		return nil, nil
	}
	owners := map[string]string{}
	for _, name := range in.Work {
		// <run>-base is verify's baseline, <run>-investigation an investigation's fallback output directory.
		owners[name] = strings.TrimSuffix(strings.TrimSuffix(name, "-base"), "-investigation")
	}
	branches := map[string]bool{}
	for _, task := range in.Branches {
		branches[task] = true
	}
	rows, err := s.db.Query(`
 WITH directories(path,task) AS (
   SELECT j.key,r.task_id FROM json_each(?) j JOIN runs r ON r.id=j.value WHERE r.space_id=?
 ), candidates(path,task) AS (
   SELECT * FROM directories
   UNION ALL
   SELECT DISTINCT '',j.value FROM json_each(?) j WHERE NOT EXISTS (SELECT 1 FROM directories WHERE task=j.value) AND EXISTS
     (SELECT 1 FROM runs r WHERE r.task_id=j.value AND r.space_id=?)
 )
 SELECT c.path,t.id,t.state,t.cleanup_ended,p.settings,p.repo,t.branch,t.target_branch,p.target_branch, (`+terminalTask+`)
 FROM candidates c JOIN tasks t ON t.id=c.task JOIN projects p ON p.id=t.project_id
 ORDER BY c.path,t.id`, encodeJSON(owners), space, encodeJSON(orEmpty(append(in.Branches, in.Caches...))), space)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	now := s.now()
	var out []CleanupItem
	for rows.Next() {
		var item CleanupItem
		var terminal bool
		var settings, repo, target, current string
		if err := rows.Scan(&item.Path, &item.TaskID, &item.Reason, &item.DueAt, &settings, &repo, &item.Branch, &target, &current, &terminal); err != nil {
			return nil, err
		}
		delete(owners, item.Path)
		if !terminal || item.DueAt <= 0 {
			if plan != nil {
				if item.Path == "" {
					item.Path = item.Branch
				}
				plan.Skipped = append(plan.Skipped, item)
			}
			continue
		}
		if item.Reason != "done" {
			var st model.ProjectSettings
			if err := json.Unmarshal([]byte(settings), &st); err != nil {
				return nil, err
			}
			days := int64(3)
			if d := st.Cleanup.RetainFailedDays; d != nil {
				days = int64(*d)
			}
			day := (24 * time.Hour).Milliseconds()
			if days < 0 || days > (math.MaxInt64-item.DueAt)/day {
				continue
			}
			item.DueAt += days * day
			if item.Reason == "parked" {
				item.Reason = "failed"
			}
		}
		if item.DueAt > now {
			continue
		}
		if plan != nil {
			plan.Caches[item.TaskID] = true
		}
		item.Cache = RepoCacheName(repo)
		if item.Branch != brand.BranchPrefix+item.TaskID || item.Branch == target || item.Branch == current {
			item.Branch = ""
		}
		if item.Path == "" {
			if item.Branch == "" || !branches[item.TaskID] {
				continue
			}
			item.Path = "refs/heads/" + item.Branch
		}
		out = append(out, item)
	}
	if plan != nil {
		for path := range owners {
			plan.Skipped = append(plan.Skipped, CleanupItem{Path: path, TaskID: "未知", Reason: "no matching run on this space"})
		}
	}
	return out, rows.Err()
}

// TerminalProcessTasks is independent of worktree retention and shares its failure classification.
func (s *Store) TerminalProcessTasks(space string, tasks []string) (map[string]string, error) {
	if len(tasks) == 0 {
		return nil, nil
	}
	rows, err := s.db.Query(`SELECT t.id,t.state FROM json_each(?) j JOIN tasks t ON t.id=j.value
 WHERE `+terminalTask+` AND EXISTS (SELECT 1 FROM runs r WHERE r.space_id=? AND r.task_id=t.id)`, encodeJSON(tasks), space)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	states := map[string]string{}
	for rows.Next() {
		var task, state string
		if err := rows.Scan(&task, &state); err != nil {
			return nil, err
		}
		if state == "parked" {
			state = "failed"
		}
		states[task] = state
	}
	return states, rows.Err()
}
