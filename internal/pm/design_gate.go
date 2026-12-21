package pm

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"cadora/internal/model"
)

// Design gate: whether a task goes through the design stage first used to be PM's call alone, and asking
// for a design also asks for a draft (needsDraft). For "improve this screen, it needs backend work too" PM
// kept taking the shortcut: split into a backend and a frontend task, leave design off, create directly.
// So with the design stage on, a task that changes the interface and is not a bug fix needs design=true
// (or an existing design_task), unless no_design_reason says why not. create_tasks refuses such a task;
// propose_tasks turns design on for it, since the person still sees the draft before anything is built.

// designFields are the create_tasks / propose_tasks task fields the gate reads.
type designFields struct {
	Title          string
	Side           string
	Platform       string
	Areas          []string
	Labels         []string
	Design         bool
	DesignTask     string `json:"design_task"`
	NoDesignReason string `json:"no_design_reason"`
}

var (
	// uiPathRe: directories and files that hold the interface.
	uiPathRe = regexp.MustCompile(`(?i)(^|/)(web|frontend|client|ui|pages|components|views|screens)(/|$)|\.(tsx|jsx|vue|svelte|css|scss|less|html)$`)
	// uiWordRe: words in a title that name something on screen (used only when a task lists no areas).
	uiWordRe = regexp.MustCompile(`(?i)页面|界面|按钮|弹窗|样式|布局|交互|视觉|图标|卡片|表单|侧边栏|导航|动效|\bUI\b|\bUX\b`)
)

// changesUI says whether a task changes what the person sees.
func changesUI(x designFields) bool {
	if x.Platform == "none" {
		return false
	}
	if x.Side == "前端" {
		return true
	}
	for _, a := range x.Areas {
		if uiPathRe.MatchString(strings.TrimSpace(a)) {
			return true
		}
	}
	if x.Side == "后端" {
		return false
	}
	switch x.Platform {
	case "pc", "mobile", "both":
		return true
	}
	return len(x.Areas) == 0 && uiWordRe.MatchString(x.Title)
}

// wantsDesign: the task changes the interface, is not a bug fix, and nothing covers its design yet.
func wantsDesign(x designFields) bool {
	if x.Design || strings.TrimSpace(x.DesignTask) != "" || strings.TrimSpace(x.NoDesignReason) != "" {
		return false
	}
	if slices.ContainsFunc(x.Labels, func(l string) bool { return strings.EqualFold(strings.TrimSpace(l), "bug") }) {
		return false
	}
	return changesUI(x)
}

// designStageOn: the project designs before developing and has a design bot to do it.
func (t *tools) designStageOn() bool {
	p, err := t.st.Project(t.projectID)
	if err != nil || p.Settings.EffectiveDesignMode() == model.DesignModeOff {
		return false
	}
	bots, _ := t.st.Bots(t.projectID)
	return slices.ContainsFunc(bots, func(b model.Bot) bool { return b.Role == "design" && b.Enabled })
}

// missingDesign lists the tasks in create_tasks / propose_tasks arguments that should be designed first
// (indexes into tasks), or nil when the design stage is off.
func (t *tools) missingDesign(args string) []int {
	var in struct{ Tasks []designFields }
	if json.Unmarshal([]byte(args), &in) != nil {
		return nil
	}
	var out []int
	for i, x := range in.Tasks {
		if wantsDesign(x) {
			out = append(out, i)
		}
	}
	if len(out) == 0 || !t.designStageOn() {
		return nil
	}
	return out
}

// missingDesignError is create_tasks' refusal: which tasks, and the two ways on.
func missingDesignError(args string, idx []int) error {
	var in struct{ Tasks []designFields }
	json.Unmarshal([]byte(args), &in)
	var names []string
	for _, i := range idx {
		names = append(names, "「"+in.Tasks[i].Title+"」")
	}
	return fmt.Errorf("%s 改的是界面，项目开着设计环节，要先出设计：给这些任务带上 design=true（同一批界面任务共用一个设计任务，后端任务不用带），再用 propose_tasks 出草案给他确认。只有他明确说不用出设计、或者只是改文案这类不影响界面的小改动时，才在 no_design_reason 里写明原因", strings.Join(names, "、"))
}

// Development before the prototype (his decision of 2026-12-21): a dev task that waits for a design waits
// whole, so its backend part (API, data, storage) sat idle until he approved the prototype — 7.9 hours on
// 12-21. A task with design that also lists non-interface areas is refused: split it into a backend task
// without design, which starts at once, and the interface task with design that depends on it. A reason
// in design_split_ok lets it through (the backend part is too small to stand alone).

// mixedDesignTasks lists the titles of designed tasks whose areas mix interface and other code.
func mixedDesignTasks(tasks []designFields) []string {
	var out []string
	for _, x := range tasks {
		if !x.Design && strings.TrimSpace(x.DesignTask) == "" {
			continue
		}
		ui, other := false, false
		for _, a := range x.Areas {
			if a = strings.TrimSpace(a); a == "" {
				continue
			}
			if uiPathRe.MatchString(a) {
				ui = true
			} else {
				other = true
			}
		}
		if ui && other {
			out = append(out, "「"+x.Title+"」")
		}
	}
	return out
}

// designSplitError refuses designed tasks that carry backend work too (see mixedDesignTasks).
func designSplitError(args, reason string) error {
	if strings.TrimSpace(reason) != "" {
		return nil
	}
	var in struct{ Tasks []designFields }
	if json.Unmarshal([]byte(args), &in) != nil {
		return nil
	}
	names := mixedDesignTasks(in.Tasks)
	if len(names) == 0 {
		return nil
	}
	return fmt.Errorf("%s 要等原型确认才能开发，但它的 areas 里还有不依赖界面的代码（接口、数据、存储），这部分会白等原型。拆成两个任务：不带 design 的后端任务（马上能开工），和带 design 的界面任务（deps 写后端任务的标题）。后端部分太小、拆开不划算时，在顶层 design_split_ok 写明原因", strings.Join(names, "、"))
}
