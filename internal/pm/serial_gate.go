package pm

import (
	"fmt"
	"strings"
)

// Serial gate: a batch whose tasks are chained one after another runs on one bot at a time, however many
// slots are free. Replaying a week of dispatch (2026-12-21) showed this was the largest share of the time
// work sat queued with nothing running (7–14 hours on the worst days), more than quota or the person.
// So a batch with a chain of maxSerialChain or more tasks is refused unless serial_reason says why each
// step really needs the one before it; otherwise PM drops the deps that only express an order.

// maxSerialChain is the longest in-batch chain PM may create without saying why.
const maxSerialChain = 3

// longestChain returns the longest dependency chain inside one batch, as task titles in run order.
// deps name earlier tasks of the batch by title (or existing tasks by id, which do not count here).
func longestChain(titles []string, deps [][]string) []string {
	index := map[string]int{}
	for i, t := range titles {
		index[strings.TrimSpace(t)] = i
	}
	memo := make([][]int, len(titles))
	visiting := make([]bool, len(titles))
	var walk func(i int) []int
	walk = func(i int) []int {
		if memo[i] != nil {
			return memo[i]
		}
		if visiting[i] { // a cycle: create_tasks reports it elsewhere; do not loop here
			return []int{i}
		}
		visiting[i] = true
		best := []int{}
		for _, d := range deps[i] {
			j, ok := index[strings.TrimSpace(d)]
			if !ok || j == i {
				continue
			}
			if c := walk(j); len(c) > len(best) {
				best = c
			}
		}
		visiting[i] = false
		memo[i] = append(append([]int{}, best...), i)
		return memo[i]
	}
	var longest []int
	for i := range titles {
		if c := walk(i); len(c) > len(longest) {
			longest = c
		}
	}
	out := make([]string, len(longest))
	for k, i := range longest {
		out[k] = titles[i]
	}
	return out
}

// serialChainError refuses a batch that chains maxSerialChain or more of its tasks one after another,
// unless reason says why; nil when the batch can run in parallel enough.
func serialChainError(titles []string, deps [][]string, reason string) error {
	chain := longestChain(titles, deps)
	if len(chain) < maxSerialChain || strings.TrimSpace(reason) != "" {
		return nil
	}
	return fmt.Errorf("这批任务串成了 %d 级的链（%s），只能一个做完再做下一个，其他 bot 和槽位都会空着，没有建。"+
		"deps 只写真正的前置：后一个任务要用到前一个产出的数据、接口或组件，不先做完就没法开工。"+
		"只是「先做这个再做那个」的顺序、或者改的是不同文件，就去掉 deps 让它们同时做；界面任务可以按约定好的接口先做。"+
		"确实每一步都离不开上一步时，在顶层填 serial_reason 逐级说明依赖的是什么",
		len(chain), "「"+strings.Join(chain, "」→「")+"」")
}
