package flow

import "sort"

// ProjectSlotDemand is the read-only input used to calculate one space's
// project shares. Demand is the total number of slots the project can use
// (running plus tasks that are ready to start).
//
// The First* fields describe the first ready task. They are only used to
// break ties, and do not affect the amount of the share.
type ProjectSlotDemand struct {
	ProjectID     string `json:"projectId"`
	Running       int    `json:"running"`
	Demand        int    `json:"demand"`
	FirstQueuedAt int64  `json:"firstQueuedAt"`
	FirstRunID    string `json:"firstRunId"`
	Priority      bool   `json:"priority"`
}

// ProjectSlotInput is kept as an alias so callers can use the more explicit
// input-oriented name without converting values.
type ProjectSlotInput = ProjectSlotDemand
type ProjectDemand = ProjectSlotDemand

// ProjectSlotShare is the calculated project allocation for one space.
type ProjectSlotShare struct {
	ProjectID string `json:"projectId"`
	Running   int    `json:"running"`
	Demand    int    `json:"demand"`
	Share     int    `json:"share"`
	Available int    `json:"available"`
	Reason    string `json:"reason"`
}

type ProjectShare = ProjectSlotShare

// PlanProjectSlots allocates slots fairly between projects. A priority group
// is filled before the regular group; unused slots then flow to the next
// group. Within a group every next slot goes to the project with the smallest
// share, followed by higher occupancy, earlier queue time, and lower run ID.
func PlanProjectSlots(slots int, demands []ProjectSlotDemand) []ProjectSlotShare {
	if slots < 0 {
		slots = 0
	}
	out := make([]ProjectSlotShare, len(demands))
	shares := make([]int, len(demands))
	for i, d := range demands {
		out[i] = ProjectSlotShare{ProjectID: d.ProjectID, Running: d.Running, Demand: d.Demand}
	}
	remaining := slots
	for _, priority := range []bool{true, false} {
		for remaining > 0 {
			best := -1
			for i, d := range demands {
				if d.Priority != priority || d.Demand <= shares[i] {
					continue
				}
				if best < 0 || projectShareLess(i, best, demands, shares) {
					best = i
				}
			}
			if best < 0 {
				break
			}
			shares[best]++
			remaining--
		}
	}
	for i := range out {
		out[i].Share = shares[i]
		others := 0
		for j, n := range shares {
			if i != j {
				others += n
			}
		}
		out[i].Available = max(0, slots-others)
		if demands[i].Demand <= 0 {
			out[i].Reason = "没有可开工的任务"
		} else if demands[i].Priority {
			out[i].Reason = "临时优先，优先满足需求"
		} else if out[i].Share < demands[i].Demand {
			out[i].Reason = "按项目公平分配，等待槽位"
		} else {
			out[i].Reason = "需求已满足"
		}
	}
	return out
}

// ProjectShares is a short alias for PlanProjectSlots.
func ProjectShares(slots int, demands []ProjectSlotDemand) []ProjectSlotShare {
	return PlanProjectSlots(slots, demands)
}

// PlanProjectShares is the descriptive spelling of ProjectShares.
func PlanProjectShares(slots int, demands []ProjectSlotDemand) []ProjectSlotShare {
	return PlanProjectSlots(slots, demands)
}

func projectShareLess(i, j int, d []ProjectSlotDemand, shares []int) bool {
	if shares[i] != shares[j] {
		return shares[i] < shares[j]
	}
	if d[i].Running != d[j].Running {
		return d[i].Running > d[j].Running
	}
	if d[i].FirstQueuedAt != d[j].FirstQueuedAt {
		// A zero timestamp means no known queue timestamp and sorts last.
		if d[i].FirstQueuedAt == 0 {
			return false
		}
		if d[j].FirstQueuedAt == 0 {
			return true
		}
		return d[i].FirstQueuedAt < d[j].FirstQueuedAt
	}
	return d[i].FirstRunID < d[j].FirstRunID
}

// ProjectSlotOrder returns the order in which a space should try projects.
// Projects without a ready task (Demand <= Running) are omitted.
func ProjectSlotOrder(demands []ProjectSlotDemand) []string {
	indexes := make([]int, 0, len(demands))
	for i, d := range demands {
		if d.Demand > d.Running {
			indexes = append(indexes, i)
		}
	}
	sort.SliceStable(indexes, func(a, b int) bool {
		i, j := indexes[a], indexes[b]
		if demands[i].Priority != demands[j].Priority {
			return demands[i].Priority
		}
		if demands[i].Running != demands[j].Running {
			return demands[i].Running < demands[j].Running
		}
		if demands[i].FirstQueuedAt != demands[j].FirstQueuedAt {
			if demands[i].FirstQueuedAt == 0 {
				return false
			}
			if demands[j].FirstQueuedAt == 0 {
				return true
			}
			return demands[i].FirstQueuedAt < demands[j].FirstQueuedAt
		}
		return demands[i].FirstRunID < demands[j].FirstRunID
	})
	order := make([]string, len(indexes))
	for i, n := range indexes {
		order[i] = demands[n].ProjectID
	}
	return order
}

// OrderProjects is an alias for ProjectSlotOrder.
func OrderProjects(demands []ProjectSlotDemand) []string { return ProjectSlotOrder(demands) }

// OrderProjectSlots is an alias for ProjectSlotOrder.
func OrderProjectSlots(demands []ProjectSlotDemand) []string { return ProjectSlotOrder(demands) }
