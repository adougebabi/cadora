package store

import (
	"encoding/json"
	"errors"
	"log"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// spaceBots fills each space's per-bot slot data (T-333) for the projects assigned to it or running on it.
// It never fails the spaces read: a project whose plan or team cannot be read is left out, so only its
// bots show as unknown.
func (s *Store) spaceBots(spaces []model.Space) {
	type projectData struct {
		ok   bool
		bots []model.Bot
		plan flow.SlotPlan
		// queued runs per bot for roles outside the developer plan (verify runs wait on the verify bot)
		queued map[string]int
	}
	cache := map[string]*projectData{}
	load := func(pid string) *projectData {
		if d, ok := cache[pid]; ok {
			return d
		}
		d := &projectData{}
		cache[pid] = d
		plan, err := s.SlotShares(pid)
		if err != nil {
			log.Printf("spaces: slot plan of %s unreadable, its bots show as unknown: %v", pid, err)
			return d
		}
		bots, err := s.Bots(pid)
		if err != nil {
			log.Printf("spaces: team of %s unreadable, its bots show as unknown: %v", pid, err)
			return d
		}
		queued, err := s.queuedByRunBot(pid)
		if err != nil {
			log.Printf("spaces: queue of %s unreadable, its bots show as unknown: %v", pid, err)
			return d
		}
		d.ok, d.bots, d.plan, d.queued = true, bots, plan, queued
		return d
	}
	for i := range spaces {
		sp := &spaces[i]
		sp.Bots, sp.QueuedByBot = []model.SpaceBot{}, map[string]int{}
		for _, pid := range spaceProjectIDs(sp) {
			d := load(pid)
			if !d.ok {
				continue
			}
			shares := map[string]flow.BotShare{}
			for _, b := range d.plan.Bots {
				shares[b.BotID] = b
			}
			for _, b := range d.bots {
				if b.Role == "pm" {
					continue
				}
				e := model.SpaceBot{ID: b.ID, ProjectID: pid, SlotLimit: d.plan.Total, Queued: d.queued[b.ID]}
				if share, ok := shares[b.ID]; ok {
					e.SlotLimit, e.Queued = share.Target, share.Queued
				}
				e.Engine, e.Until, e.Limited = s.botLimit(sp, b)
				sp.Bots = append(sp.Bots, e)
				sp.QueuedByBot[b.ID] = e.Queued
			}
		}
	}
}

// botLimit: the bot's engine account on this space is limited for it (the whole account, or this bot).
// An API engine with instances counts as limited only when none of its instances is usable here.
func (s *Store) botLimit(sp *model.Space, b model.Bot) (name string, until int64, limited bool) {
	if b.EngineKey == "" {
		return "", 0, false
	}
	for _, k := range apiAccountKeys(s.db, b.EngineKey) {
		label := engineLabel(k)
		for _, e := range sp.Engines {
			if e.Name != label {
				continue
			}
			if e.State != "limited" || (e.LimitBot != "" && e.LimitBot != b.ID) {
				return "", 0, false // one usable account is enough
			}
			if name == "" {
				name, until = e.Name, e.Until
			}
		}
	}
	return name, until, name != ""
}

// queuedByRunBot counts a project's queued runs (not waiting for a retry) per bot that will run them,
// else per task owner.
func (s *Store) queuedByRunBot(project string) (map[string]int, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	queue, err := queuedRuns(tx, project)
	if err != nil {
		return nil, err
	}
	out := map[string]int{}
	now := s.now()
	for _, q := range queue {
		if q.kind == "integrate" || q.retryAt > now {
			continue
		}
		if bot := firstNonEmpty(q.bot, q.owner); bot != "" {
			out[bot]++
		}
	}
	return out, nil
}

type mergeSlotReader struct {
	limit  func(*model.Space) (int, error)
	used   func(spaceID string) (int, error)
	queued func(projectID string) (int, error)
}

func spaceProjectIDs(sp *model.Space) []string {
	pids := append([]string{}, sp.Projects...)
	for _, r := range sp.Running {
		if r.ProjectKnown && !contains(pids, r.ProjectID) {
			pids = append(pids, r.ProjectID)
		}
	}
	return pids
}

// spaceMergeSlots fills each space's independent merge slot data (T-356), separate from per-bot slots.
// It never fails the spaces read: any value that cannot be read stays nil (unknown, never 0).
func (s *Store) spaceMergeSlots(spaces []model.Space) {
	s.fillMergeSlots(spaces, mergeSlotReader{
		limit:  s.mergeSlotLimit,
		used:   s.mergeSlotsUsed,
		queued: s.queuedMerges,
	})
}

func (s *Store) fillMergeSlots(spaces []model.Space, r mergeSlotReader) {
	type queueResult struct {
		count int
		ok    bool
	}
	qCache := map[string]queueResult{}
	readQueued := func(pid string) (int, bool) {
		if res, seen := qCache[pid]; seen {
			return res.count, res.ok
		}
		n, err := r.queued(pid)
		if err != nil {
			log.Printf("spaces: merge queue of %s unreadable, showing as unknown: %v", pid, err)
			qCache[pid] = queueResult{}
			return 0, false
		}
		qCache[pid] = queueResult{count: n, ok: true}
		return n, true
	}
	for i := range spaces {
		sp := &spaces[i]
		ms := &model.MergeSlots{}
		if r.limit != nil {
			if limit, err := r.limit(sp); err != nil {
				log.Printf("spaces: merge slot limit of %s unreadable, showing as unknown: %v", sp.ID, err)
			} else if limit > 0 {
				ms.Limit = &limit
			}
		}
		if r.used != nil {
			if used, err := r.used(sp.ID); err != nil {
				log.Printf("spaces: merge slot usage of %s unreadable, showing as unknown: %v", sp.ID, err)
			} else {
				ms.Used = &used
			}
		}
		if r.queued != nil {
			total := 0
			allOK := true
			var byProject map[string]int
			for _, pid := range spaceProjectIDs(sp) {
				n, ok := readQueued(pid)
				if !ok {
					allOK = false
					continue
				}
				if byProject == nil {
					byProject = map[string]int{}
				}
				byProject[pid] = n
				total += n
			}
			if allOK {
				ms.Queued = &total
			}
			if len(byProject) > 0 {
				ms.QueuedByProject = byProject
			}
		}
		sp.MergeSlots = ms
	}
}

func (s *Store) mergeSlotLimit(*model.Space) (int, error) {
	if MergeSlotsPerSpace <= 0 {
		return 0, errors.New("merge slot limit unavailable")
	}
	return MergeSlotsPerSpace, nil
}

func (s *Store) mergeSlotsUsed(spaceID string) (int, error) {
	var used int
	if err := s.db.QueryRow("SELECT "+mergesOnSpace("?"), spaceID).Scan(&used); err != nil {
		return 0, err
	}
	return used, nil
}

// queuedMerges counts a project's queued integrate runs (not waiting for a retry).
func (s *Store) queuedMerges(project string) (int, error) {
	rows, err := s.db.Query(`SELECT r.result FROM runs r JOIN tasks t ON t.id=r.task_id
		WHERE t.project_id=? AND r.state='queued' AND r.cancel=0 AND r.kind='integrate'
			AND (`+runnableTaskState+`)
			AND NOT EXISTS (SELECT 1 FROM runs r2 WHERE r2.task_id=r.task_id AND r2.state='running')`,
		project)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	now := s.now()
	queued := 0
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return 0, err
		}
		if raw != "" {
			var res struct {
				RetryAt int64 `json:"retryAt"`
			}
			if err := json.Unmarshal([]byte(raw), &res); err != nil {
				return 0, err
			}
			if res.RetryAt > now {
				continue
			}
		}
		queued++
	}
	return queued, rows.Err()
}
