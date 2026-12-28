package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"slices"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// fillSpaceShares fills project and bot shares from one read snapshot. Failed reads leave
// the corresponding entries absent so callers can display their values as unknown.
func (s DBReader) fillSpaceShares(spaces []model.Space) {
	for i := range spaces {
		spaces[i].Bots = []model.SpaceBot{}
		spaces[i].QueuedByBot = map[string]int{}
	}
	if len(spaces) == 0 {
		return
	}
	tx, finish, err := s.begin()
	if err != nil {
		log.Printf("spaces: reading slot shares: %v", err)
		return
	}
	defer func() { finish(err) }()
	if err = s.spaceBotsTx(tx, spaces); err != nil {
		log.Printf("spaces: reading slot shares: %v", err)
	}
}

func (s *Store) spaceBotsTx(tx *sql.Tx, spaces []model.Space) error {
	now := s.now()
	candidates, err := dispatchCandidates(tx, now, false, true)
	if err != nil {
		return err
	}
	overrides, err := activeOverridesTx(tx, now)
	if err != nil {
		return err
	}
	priorityUntil := map[string]int64{}
	for _, o := range overrides {
		priorityUntil[o.ProjectID] = o.Until
	}

	rows, err := tx.Query("SELECT id,settings FROM projects WHERE " + realProject + " ORDER BY id")
	if err != nil {
		return err
	}
	type projectData struct {
		id       string
		settings model.ProjectSettings
	}
	var projects []projectData
	for rows.Next() {
		var p projectData
		var raw string
		if err := rows.Scan(&p.id, &raw); err != nil {
			rows.Close()
			return err
		}
		decodeJSON(raw, &p.settings)
		projects = append(projects, p)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	situations := map[string]*flow.Situation{}
	for i := range spaces {
		sp := &spaces[i]
		checks := newDispatchChecks(sp.ID, now, s.day(now), situations)
		plan, err := s.spaceSharesTx(tx, sp.ID, now, checks, candidates)
		if err != nil {
			log.Printf("spaces: slot shares of %s unreadable: %v", sp.ID, err)
			continue
		}
		for _, p := range projects {
			share := plan.project(p.id)
			if share.Demand == 0 && !contains(sp.Projects, p.id) &&
				!contains(p.settings.DevSpaces, sp.ID) && !contains(p.settings.VerifySpaces, sp.ID) {
				continue
			}
			if err := s.fillSpaceProjectShare(tx, sp, p.id, p.settings, plan, candidates, situations[p.id], priorityUntil[p.id], now); err != nil {
				log.Printf("spaces: slot shares of %s on %s unreadable: %v", p.id, sp.ID, err)
			}
		}
	}
	return nil
}

func (s *Store) fillSpaceProjectShare(tx *sql.Tx, sp *model.Space, pid string, st model.ProjectSettings, plan *spaceSharePlan, candidates []dispatchCandidate, sit *flow.Situation, priorityUntil, now int64) error {
	project := plan.project(pid)
	if project.Demand == 0 {
		dev, err := spaceAllowedErr(tx, pid, sp.ID, "dev", st)
		if err != nil {
			return err
		}
		verify, err := spaceAllowedErr(tx, pid, sp.ID, "verify", st)
		if err != nil || !dev && !verify {
			return err
		}
	}
	bots, err := s.slotSharesTx(tx, pid, sp.ID, project.Available, project.Running, max(0, sp.Slots-plan.occupied),
		sp.State == "online", st, sit, candidates, plan.ready)
	if err != nil {
		return err
	}
	shares := map[string]flow.BotShare{}
	for _, b := range bots.Bots {
		shares[b.BotID] = b
	}
	queued, err := queuedByRunBotTx(tx, pid, now)
	if err != nil {
		return err
	}
	rows, err := tx.Query(`SELECT id,role,engine_key FROM bots
		WHERE project_id=? AND engine_space_id=? AND NOT deleted AND role<>'pm' ORDER BY position,id`, pid, sp.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	var entries []model.SpaceBot
	for rows.Next() {
		var id, role, engine string
		if err := rows.Scan(&id, &role, &engine); err != nil {
			return err
		}
		e := model.SpaceBot{ID: id, ProjectID: pid, SlotLimit: project.Available, Queued: queued[id]}
		if role == "dev" {
			e.SlotLimit = shares[id].Target
			if b, ok := shares[id]; ok {
				e.Queued = b.Queued
			}
		}
		e.Engine, e.Until, e.Limited = botLimit(tx, sp, id, engine)
		entries = append(entries, e)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	sp.ProjectShares = append(sp.ProjectShares, model.ProjectShare{ProjectID: pid, Running: project.Running,
		Queued: project.Demand - project.Running, Share: project.Share, Available: project.Available,
		Others: plan.occupied - project.Running, Reason: project.Reason, PriorityUntil: priorityUntil})
	sp.Bots = append(sp.Bots, entries...)
	for _, b := range entries {
		sp.QueuedByBot[b.ID] = b.Queued
	}
	return nil
}

func projectShareOnSpace(sp model.Space, projectID string) *model.ProjectShare {
	i := slices.IndexFunc(sp.ProjectShares, func(share model.ProjectShare) bool { return share.ProjectID == projectID })
	if i < 0 {
		return nil
	}
	return &sp.ProjectShares[i]
}

// botLimit: the bot's engine account on this space is limited for it (the whole account, or this bot).
// An API engine with instances counts as limited only when none of its instances is usable here.
func botLimit(tx *sql.Tx, sp *model.Space, botID, engine string) (name string, until int64, limited bool) {
	if engine == "" {
		return "", 0, false
	}
	for _, k := range apiAccountKeys(tx, engine) {
		label := engineLabel(k)
		for _, e := range sp.Engines {
			if e.Name != label {
				continue
			}
			if e.State != "limited" || (e.LimitBot != "" && e.LimitBot != botID) {
				return "", 0, false // one usable account is enough
			}
			if name == "" {
				name, until = e.Name, e.Until
			}
		}
	}
	return name, until, name != ""
}

// queuedByRunBotTx counts queued runs per bot that will run them, else per task owner.
func queuedByRunBotTx(tx *sql.Tx, project string, now int64) (map[string]int, error) {
	queue, err := queuedRuns(tx, project)
	if err != nil {
		return nil, err
	}
	out := map[string]int{}
	for _, q := range queue {
		if q.kind != "integrate" && q.retryAt <= now {
			if bot := firstNonEmpty(q.bot, q.owner); bot != "" {
				out[bot]++
			}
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
