package store

import "cadora/internal/model"

// Per-task limits that depend on the task's size (small / medium / large, default medium; see
// model.Task.Size). The scheduler reads them when it hands a run to a space.

// RunMinutesBySize is how long one run of a task may take before the space stops it, in minutes.
// Small chores should be quick; large tasks need the room to read, build and test more.
var RunMinutesBySize = map[string]int{
	"small":  20,
	"medium": 60,
	"large":  120,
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

// Which queued run a space takes first: a merge (takes seconds and unblocks overlapping work), then a
// verification, then a rework (a dev/design run on a task that was sent back), then new dev/design work.
// Within one class the project queue order (tasks.queue_pos, set by T-18) decides. runClassCol is that
// class as a SQL expression over runs r JOIN tasks t; a task that was sent back carries its failure
// report in last_report.
const runClassCol = `CASE
		WHEN r.kind='integrate' THEN 0
		WHEN r.kind IN ('verify','sync') THEN 1
		WHEN r.kind='resolve' OR (r.kind IN ('dev','design','investigate') AND t.last_report<>'') THEN 2
		ELSE 3 END`

const dispatchOrder = runClassCol + `, t.queue_pos, r.created, r.id`
