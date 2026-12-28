package flow

import (
	"fmt"
	"sort"
)

// SlotDemand describes one developer. Queued counts dependency-ready candidates.
type SlotDemand struct {
	BotID        string  `json:"botId"`
	Queued       int     `json:"queued"`
	Running      int     `json:"running"`
	HasQuota     bool    `json:"hasQuota"`
	Basis        string  `json:"basis"`
	ActiveParent string  `json:"activeParent,omitempty"`
	Utilization  float64 `json:"utilization"`
	LastStart    int64   `json:"lastStart"`
}

type BotShare struct {
	SlotDemand
	Guaranteed int    `json:"guaranteed"`
	Flexible   int    `json:"flexible"`
	Target     int    `json:"target"`
	Additional int    `json:"additional"`
	Reason     string `json:"reason"`
}

type SlotPlan struct {
	Total       int              `json:"total"`
	Occupied    int              `json:"occupied"`
	OfflineFree int              `json:"offlineFree"`
	Free        int              `json:"free"`
	Eligible    int              `json:"eligible"`
	Flexible    int              `json:"flexible"`
	Bots        []BotShare       `json:"bots"`
	Spaces      []SpaceSlotShare `json:"spaces"`
}

// SpaceSlotShare contains the per-space part of a project slot response.
// Bots uses the existing bot share representation.
type SpaceSlotShare struct {
	SpaceID   string     `json:"spaceId"`
	Slots     int        `json:"slots"`
	Running   int        `json:"running"`
	Share     int        `json:"share"`
	Available int        `json:"available"`
	Others    int        `json:"others"`
	Reason    string     `json:"reason"`
	Bots      []BotShare `json:"bots,omitempty"`
}

// PlanSlots computes entitlements, not dispatches. Occupied includes Running
// as well as shared-space occupants outside the developer pool.
func PlanSlots(total, occupied int, demands []SlotDemand) SlotPlan {
	return PlanAvailableSlots(total, occupied, 0, demands)
}

// PlanAvailableSlots keeps offline capacity in the configured target but
// excludes its vacant slots from currently available grants.
func PlanAvailableSlots(total, occupied, offlineFree int, demands []SlotDemand) SlotPlan {
	p := SlotPlan{Total: total, Occupied: occupied, OfflineFree: offlineFree, Free: max(0, total-occupied-offlineFree), Bots: make([]BotShare, len(demands))}
	var order []*BotShare
	for i, d := range demands {
		b := &p.Bots[i]
		b.SlotDemand = d
		switch {
		case d.Queued == 0:
			b.Reason = "没有可排队的任务"
		case !d.HasQuota:
			b.Reason = "当前没有可用额度或引擎，恢复后重算"
		case total == 0:
			b.Reason = "没有配置槽位"
		default:
			order = append(order, b)
		}
	}
	n := len(order)
	p.Eligible = n
	if n == 0 {
		explainSlotWaits(&p)
		return p
	}
	// Oldest actual start first. Stable team order breaks ties, including
	// developers who have never run. Polling cannot advance the rotation.
	sort.SliceStable(order, func(i, j int) bool { return order[i].LastStart < order[j].LastStart })
	base := max(1, total/n)
	p.Flexible = max(0, total-base*n)
	for i, b := range order {
		b.Guaranteed = base
		b.Target = base
		b.Reason = fmt.Sprintf("%d 个槽位、%d 个可用 bot，保底 %d", total, n, base)
		if n > total {
			b.Reason += fmt.Sprintf("，按最近开工时间从早到晚轮转，第 %d 位", i+1)
			if i >= total {
				b.Target = 0
			}
		}
	}
	free := p.Free
	// First fill missing guarantees one layer at a time. Existing runs
	// always stay, even when their owner is no longer eligible.
	for level := 0; level < base && free > 0; level++ {
		for _, b := range order {
			if free > 0 && b.Running <= level && b.Target > level {
				b.Additional++
				free--
			}
		}
	}
	sort.SliceStable(order, func(i, j int) bool {
		a, b := order[i], order[j]
		if (a.ActiveParent != "") != (b.ActiveParent != "") {
			return a.ActiveParent != ""
		}
		return a.Utilization < b.Utilization
	})
	for _, b := range order[:p.Flexible] {
		b.Flexible = 1
		b.Target++
		if b.ActiveParent != "" {
			b.Reason += "，优先推进父任务 " + b.ActiveParent + "，机动 1"
		} else {
			b.Reason += "，按剩余额度和轮转顺序分得机动 1"
		}
		if free > 0 && b.Running < b.Target {
			b.Additional++
			free--
		}
	}
	explainSlotWaits(&p)
	return p
}

func explainSlotWaits(p *SlotPlan) {
	for i := range p.Bots {
		b := &p.Bots[i]
		if b.Running > b.Target {
			b.Reason += "，保留已有运行，释放后重算"
		} else if b.Running+b.Additional < b.Target {
			b.Reason += "，等待槽位释放"
		}
	}
}
