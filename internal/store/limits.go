package store

import "cadora/internal/model"

// Per-task limits that depend on the task's size (small / medium / large, default medium; see
// model.Task.Size). The scheduler reads them when it hands a run to a space.

// DefaultDevTimeoutMinutes is the default time limit for a single dev run, in minutes (T-241).
const DefaultDevTimeoutMinutes = model.DefaultDevTimeoutMinutes

// RunMinutesBySize is how long one non-dev run of a task may take before the space stops it, in minutes.
// Small chores should be quick; large tasks need the room to read, build and test more.
var RunMinutesBySize = map[string]int{
	"small":  20,
	"medium": 60,
	"large":  120,
}

// devTimeoutMinutes returns the single-run time limit for a dev run (project setting, default 60 minutes).
func devTimeoutMinutes(st model.ProjectSettings) int {
	return st.EffectiveDevTimeoutMinutes()
}

// TaskMaxRunsBySize is how many dev/design runs one task may use before it stops and asks the person,
// when the project does not set taskMaxRuns. Large tasks get more runs than medium and small ones:
// they are more likely to need several rounds of rework before they pass verification.
var TaskMaxRunsBySize = map[string]int{
	"small":  DefaultTaskMaxRuns,
	"medium": DefaultTaskMaxRuns,
	"large":  DefaultTaskMaxRuns + LargeTaskExtraRuns,
}

// LargeTaskExtraRuns is added on top of the project's own taskMaxRuns for a large task, so a project
// setting never makes large tasks' cap equal to (or lower than) the cap of medium and small ones.
const LargeTaskExtraRuns = 4

// runMinutes is the run time limit for a task of the given size (unknown or empty → medium).
func runMinutes(size string) int {
	if m, ok := RunMinutesBySize[size]; ok {
		return m
	}
	return RunMinutesBySize["medium"]
}

// taskMaxRunsFor is the dev/design run cap for a task of the given size under the project's settings
// (not counting runs the person granted on top with "continue").
func taskMaxRunsFor(st model.ProjectSettings, size string) int {
	if _, ok := TaskMaxRunsBySize[size]; !ok {
		size = "medium"
	}
	if st.TaskMaxRuns > 0 {
		if size == "large" {
			return st.TaskMaxRuns + LargeTaskExtraRuns
		}
		return st.TaskMaxRuns
	}
	return TaskMaxRunsBySize[size]
}

// The same project order drives the board, live ranks and actual dispatch.
// Drain the independent merge queue in arrival order, including same-ms arrivals.
const dispatchOrder = `CASE WHEN r.kind='integrate' THEN 0 ELSE 1 END,
 CASE WHEN r.kind='integrate' THEN r.created END,
 CASE WHEN r.kind='integrate' THEN r.rowid END, COALESCE((
 SELECT MIN(history.started) FROM tasks sibling JOIN runs history ON history.task_id=sibling.id
 WHERE t.parent_id<>'' AND sibling.parent_id=t.parent_id AND (history.started>0 OR history.state='running')
),9223372036854775807), t.queue_pos, r.created, r.id`
