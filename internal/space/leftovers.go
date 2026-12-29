package space

import "cadora/internal/processes"

// Leftovers (2026-12-28): a check script or the dev bot can start a preview server or a headless browser in
// the background and exit; the process registry follows them, but the patrol only stops a task's processes
// once the task is done, failed or canceled. A task waiting for verification, rework or a merge kept its
// vite preview and headless_shell running for hours. Nothing a run starts is meant to outlive it (a code-mode
// design's preview is uploaded, the before-preview is served in-process), so when the last run of a task on
// this space ends, whatever it left behind is stopped.

// runStarted counts a run of the task and returns what to call when it ends.
func (n *Node) runStarted(task string) func() {
	if task == "" {
		return func() {}
	}
	n.mu.Lock()
	if n.taskRuns == nil {
		n.taskRuns = map[string]int{}
	}
	n.taskRuns[task]++
	n.mu.Unlock()
	return func() {
		n.mu.Lock()
		n.taskRuns[task]--
		last := n.taskRuns[task] == 0
		if last {
			delete(n.taskRuns, task)
		}
		n.mu.Unlock()
		if last {
			n.stopLeftovers(task)
		}
	}
}

// stopLeftovers stops the processes still registered for the task (its runs have all ended).
func (n *Node) stopLeftovers(task string) {
	for _, p := range processes.Pending(n.Dir)[task] {
		p.Stop("run-ended")
	}
}
