package space

import (
	"context"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"time"

	"cadora/internal/processes"
	"cadora/internal/store"
)

// One loop owns the whole pass, including the snapshot and report. A slow
// process teardown cannot overlap another pass and double-count removals.
func (n *Node) patrolLoop(ctx context.Context) {
	interval := HelloEvery
	if seconds := n.Cfg.PatrolIntervalSeconds; seconds > 0 && int64(seconds) <= int64((1<<63-1)/time.Second) {
		interval = time.Duration(seconds) * time.Second
	}
	tick := time.NewTicker(interval)
	defer tick.Stop()
	for ctx.Err() == nil {
		if err := n.patrol(ctx); err != nil && ctx.Err() == nil {
			n.Log.Printf("cleanup patrol: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (n *Node) patrol(ctx context.Context) error {
	pending := processes.Pending(n.Dir)
	in := store.PatrolInventory{Work: n.workDirs(), Branches: n.branchTasks(ctx), Processes: slices.Collect(maps.Keys(pending))}
	root := n.dependencyRoot()
	if realDir(root) {
		entries, _ := os.ReadDir(root)
		for _, d := range entries {
			if d.IsDir() && dependencyKey.MatchString(d.Name()) {
				if task, _, err := dependencyOwner(filepath.Join(root, d.Name())); err == nil {
					in.Caches = append(in.Caches, task)
				}
			}
		}
	}
	var plan store.PatrolPlan
	if _, err := n.call(ctx, "POST", "/cleanup/plan", in, &plan); err != nil {
		return err
	}
	if plan.Caches == nil {
		plan.Caches = map[string]bool{}
	}
	for _, item := range plan.Skipped {
		n.Log.Printf("cleanup skip task=%s path=%q reason=%s", item.TaskID, item.Path, item.Reason)
	}
	for task := range pending {
		if plan.Processes[task] == "" {
			n.Log.Printf("cleanup skip task=%s reason=active-or-unverified processes", task)
		}
	}
	pass := cleanupPass{Node: n, eligibleCaches: plan.Caches}
	for task, count := range pending.Reap(plan.Processes) {
		pass.record(task, store.CleanupTotals{Processes: count})
	}
	pass.housekeep(ctx, plan.Cleanup)
	delete(pass.results, "") // verification caches belong to no task; they are only logged
	if len(pass.results) == 0 {
		return nil
	}
	_, err := n.call(ctx, "POST", "/cleanup/report", pass.results, nil)
	return err
}
