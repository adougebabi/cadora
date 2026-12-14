package store

import (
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
		pids := append([]string{}, sp.Projects...)
		for _, r := range sp.Running {
			if !contains(pids, r.ProjectID) {
				pids = append(pids, r.ProjectID)
			}
		}
		for _, pid := range pids {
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
