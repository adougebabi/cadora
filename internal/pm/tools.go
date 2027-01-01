package pm

import (
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"cadora/internal/cadoraissue"
	"cadora/internal/flow"
	"cadora/internal/knowledge"
	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// tools are PM's only way to change anything (design §7.2).
type tools struct {
	st     *store.Store
	issues *cadoraissue.Service
	// issueSource is the system notice this turn answers (investigation, triage, stall): such a turn makes at
	// most one new cadora issue (issueMade). Empty in a chat, which has no limit.
	issueSource string
	issueMade   bool
	projectID   string
	sourceMsg   string
	// conv is the conversation of sourceMsg: tasks PM creates remember it, so PM reports back there (§7.6).
	conv string
	// confirmed: create_tasks runs a draft the person agreed to (confirm_draft), so no draft gate.
	confirmed     bool
	draftID       string
	buildingDraft *draftDispatch
	// vision: the model can see pictures; pending are pictures a tool fetched for the next model call.
	vision  bool
	pending []lookImage
}

func toolset(st *store.Store, projectID, sourceMsg string, services ...*cadoraissue.Service) *tools {
	var issues *cadoraissue.Service
	if len(services) > 0 {
		issues = services[0]
	}
	return &tools{st: st, issues: issues, projectID: projectID, sourceMsg: sourceMsg}
}

func fn(name, desc string, params map[string]any) provider.Tool {
	if params == nil {
		params = map[string]any{"type": "object", "properties": map[string]any{}}
	}
	return provider.Tool{Type: "function", Function: provider.ToolFunction{Name: name, Description: desc, Parameters: params}}
}

func obj(props map[string]any, required ...string) map[string]any {
	o := map[string]any{"type": "object", "properties": props}
	if len(required) > 0 {
		o["required"] = required
	}
	return o
}

var strArr = map[string]any{"type": "array", "items": map[string]any{"type": "string"}}

// createTasksParams is the create_tasks schema (shared by propose_tasks) plus extra top-level fields.
func createTasksParams(extra map[string]any, required ...string) map[string]any {
	taskFields := map[string]any{
		"title":        map[string]any{"type": "string", "description": "短标题，20 字以内"},
		"duplicate_ok": map[string]any{"type": "boolean", "description": "仅当他明确要求独立另建一张相似任务时设为 true"},
		"brief":        map[string]any{"type": "string", "description": "给开发 bot 的说明：背景、要做什么、注意什么"},
		"criteria":     map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "验收标准，每条用「当……时，应……」"},
		"usecase": obj(map[string]any{
			"kind":  map[string]any{"type": "string", "enum": []string{"fix", "new"}, "description": "fix：现在有问题要修或要优化，会先在现在的代码上把问题复现出来再派开发；new：现在还没有这个功能"},
			"text":  map[string]any{"type": "string", "description": "用他听得懂的话写一件事：做什么，应该看到什么；有时间或次数要求就写上。例：「服务端升级后，2 分钟内空间应该变成新版本」。只写他原话里要的，不写实现、不写脚本，也不替他加要求"},
			"needs": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "照着做一遍时要用、只有他能给的东西（测试账号、授权、密钥）。涉及外部服务就必须有，建任务前先跟他要"},
		}, "kind", "text"),
		"no_usecase_reason": map[string]any{"type": "string", "description": "只有用户看不出任何变化的任务（重构、文案、配置、文档、只补测试）才不写 usecase，在这里一句话说明"},
		"keep":              map[string]any{"type": "array", "items": map[string]any{"type": "integer"}, "description": "哪几条验收标准（从 1 开始）以后要一直成立：开发 bot 要为它在仓库里留一个回归测试，以后的改动都会跑到。功能行为、修过的 bug、他打回过的回归标；一次性的（删旧接口、迁数据、改文案）不标。写了 usecase 就不用标：用例脚本会每天重放"},
		"guard":             map[string]any{"type": "array", "items": map[string]any{"type": "integer"}, "description": "keep 里属于守护型的几条（改动前也成立，比如「另一端不变」「其他页面不受影响」）：它们的测试不要求在改动前失败"},
		"module":            map[string]any{"type": "string", "description": "子任务涉及的模块名，同一模块统一命名，不列文件"},
		"platform":          map[string]any{"type": "string", "enum": []string{"pc", "mobile", "both", "none", "auto"}, "description": "改动端：PC、手机、两端、无界面或按 areas 推断。端标签自动生成，无需写进 labels。"},
		"creates":           map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "这项任务明确要新建、且检查会读取的仓库相对文件路径。逐个列文件，不填目录或通配。预检允许这些文件暂时缺失，交稿后照常执行检查。"},
		"areas":             map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "预计改动的目录或文件"},
		"deps":              map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "真正的前置任务：这个任务要用到它产出的数据、接口或组件，不先做完就没法开工才写；只是先后顺序、或改的是不同文件的不要写，让它们并行。已有任务写编号（如 T-12）；同一次调用里还没编号的任务，写排在它前面那个任务的完整标题。不能依赖自己、父任务或祖先任务，不要编 T-new-1 这类编号；没有前置填 []"},
		"parent":            map[string]any{"type": "string", "description": "把这个任务挂到已有任务下做子任务时填父任务编号（如 T-5）；子任务不能再有子任务"},
		"bot":               map[string]any{"type": "string", "description": "开发 bot 的 id；不填就派给第一个可用的开发 bot"},
		"design":            map[string]any{"type": "boolean", "description": "有新页面、新交互或明显的界面改动时为 true：先让设计 bot 出原型，他确认后再开发。同一次调用里 design=true 的任务共用一个设计任务（一个设计 bot 一次设计完），不会每个任务各设计一次"},
		"design_group":      map[string]any{"type": "string", "description": "很少用。同一次调用里确实是互不相关的几处界面、需要分开设计时，给每组起一个不同的名字；同名（或都不填）的共用一个设计任务"},
		"design_title":      map[string]any{"type": "string", "description": "共用的设计任务的标题（不含「设计：」），比如「改版：整体框架」；不填就用这些任务的标题拼起来"},
		"design_task":       map[string]any{"type": "string", "description": "已有一个还没完成的设计任务（如 T-57）覆盖这次改动时填它的编号：这个任务等它的原型确认后再开发，不另建设计任务，也不用再填 design"},
		"images":            map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "他发的图片里和这个任务有关的编号（如 I-3，见消息里的「图片 N 张（编号 …）」）。设计稿、截图都要带上，设计 bot 和开发 bot 会拿到原图。不填时带上他最近几条消息里的所有图片；任务和图无关时传空数组 []"},
		"no_design_reason":  map[string]any{"type": "string", "description": "设计环节开着、任务又改界面（新页面、交互、样式、布局）时默认要 design=true。只有他明确说不用出设计，或只是改文案这类不影响界面的小改动时，填这里说明原因（有他的原话就写原话）；修 bug 不用填"},
		"design_reason":     map[string]any{"type": "string", "description": "一句话说明为什么要（或不要）先出设计，比如「新增设置页，交互要先确认」「只改接口，没有界面改动」。会显示在任务详情里，每个任务都写"},
		"priority":          map[string]any{"type": "string", "enum": []string{"high", "medium", "low"}, "description": "优先级，同级按父任务分组并按创建顺序排队，手动位置优先，默认 medium"},
		"size":              map[string]any{"type": "string", "enum": []string{"small", "medium", "large"}, "description": "预计工作量；不填为 medium。large 会被拒绝：拆成几个 medium/small 的任务，确实拆不开时填 no_split_reason"},
		"no_split_reason":   map[string]any{"type": "string", "description": "size=large 又确实拆不开时，一句话说明为什么（比如「一次数据迁移，拆开会留下半迁移的库」）。能拆就不要填"},
		"labels":            map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "标签，0 到多个。优先用预置的 " + strings.Join(model.PresetLabels, "、") + "，都不合适时可以自定义（每个 20 字以内，最多 10 个）"},
		"checks": map[string]any{"type": "array", "description": "证明验收标准的检查：每条能用机器判断的标准都配一个，写法按上下文里的「验收环境」。命令（run）或 HTTP 请求（url + contains）。没有检查的标准由验收 bot 判断，判断不了就算未验证", "items": obj(map[string]any{
			"criterion": map[string]any{"type": "integer", "description": "对应第几条验收标准（从 1 开始）"},
			"run":       map[string]any{"type": "string", "description": "在仓库根目录运行、成功退出即通过的命令"},
			"url":       map[string]any{"type": "string", "description": "请求的路径（服务上的）或完整 URL"},
			"contains":  strArr,
		}, "criterion")},
	}
	taskRequired := []string{"title", "criteria", "module", "deps"}
	if _, draft := extra["summary"]; draft {
		taskFields["side"] = map[string]any{"type": "string", "enum": []string{"前端", "后端"}, "description": "草案每项填写主要所属端"}
		taskRequired = append(taskRequired, "side")
	}
	props := map[string]any{
		"title":             map[string]any{"type": "string", "description": "多个任务的父任务名，用短语概括共同需求，重复派活沿用原名"},
		"tasks":             map[string]any{"type": "array", "items": obj(taskFields, taskRequired...)},
		"journey":           journeyParam,
		"no_journey_reason": map[string]any{"type": "string", "description": "这几个任务互不相关、合起来不是一个功能时，一句话说明；否则两个以上任务必须写 journey"},
		"criteria_ok":       map[string]any{"type": "string", "description": "很少用。验收标准里确实要写死某个尺寸或一句精确文案（他明确要求的数值、他的原话）时，写明依据；否则尺寸写成约束（≥、≤、不溢出、一致），文案写成能判断的说法"},
		"serial_reason":     map[string]any{"type": "string", "description": "这批任务有 3 级以上前后依赖（A→B→C）时必填：逐级说明后一个依赖前一个产出的什么（数据、接口、组件）。只是先后顺序、或改的是不同文件的，不要串，去掉 deps 让它们并行"},
		"design_split_ok":   map[string]any{"type": "string", "description": "很少用。带 design 的任务 areas 里也有后端代码、但后端部分太小不值得单独拆出来时，写明原因"},
	}
	for k, v := range extra {
		props[k] = v
	}
	return obj(props, append([]string{"tasks"}, required...)...)
}

type dispatchArgs struct {
	Title        string
	DirectReason string `json:"direct_reason"`
	SplitOK      string `json:"design_split_ok"`
	SerialReason string `json:"serial_reason"`
	CriteriaOK   string `json:"criteria_ok"`
	HotspotOK    string `json:"hotspot_ok"`
	PrecheckOK   string `json:"precheck_ok"`
	Journey      *model.Journey
	NoJourney    string `json:"no_journey_reason"`
	Draft        string
	Tasks        []dispatchTaskArgs
}

type dispatchTaskArgs struct {
	Title         string
	Brief         string
	Criteria      []string
	Keep          []int
	Guard         []int
	Usecase       *store.UsecaseInput
	NoUsecase     string `json:"no_usecase_reason"`
	Module        string
	Areas         []string
	Creates       []string
	Platform      string
	Deps          []string
	Parent        string
	Bot           string
	Design        bool
	DesignReason  string `json:"design_reason"`
	Images        *[]string
	DesignGroup   string `json:"design_group"`
	DesignTitle   string `json:"design_title"`
	DesignTask    string `json:"design_task"`
	Priority      string
	Size          string
	Labels        []string
	NoSplitReason string `json:"no_split_reason"`
	// DuplicateOK: he explicitly wants another task like an open one.
	DuplicateOK bool `json:"duplicate_ok"`
	Checks      []struct {
		Criterion int
		Run       string
		URL       string
		Contains  []string
	}
}

func (t *tools) defs() []provider.Tool {
	automationFields := func() map[string]any {
		return map[string]any{
			"name": map[string]any{"type": "string", "minLength": 1, "maxLength": 20},
			"schedule": obj(map[string]any{
				"kind":     map[string]any{"type": "string", "enum": []string{"daily", "weekly", "interval"}},
				"at":       map[string]any{"type": "string", "description": "daily、weekly 必填，北京时间 HH:MM"},
				"weekdays": map[string]any{"type": "array", "minItems": 1, "items": map[string]any{"type": "integer", "minimum": 1, "maximum": 7}, "description": "weekly 必填，1 为周一，7 为周日"},
				"minutes":  map[string]any{"type": "integer", "minimum": 30, "maximum": 10080, "description": "interval 必填，间隔分钟数"},
			}, "kind"),
			"prompt":  map[string]any{"type": "string", "minLength": 1, "maxLength": 2000, "description": "原样写下他要求定时做的事"},
			"target":  map[string]any{"type": "string", "enum": []string{"pm", "group"}, "description": "pm 发私聊，group 发群聊"},
			"enabled": map[string]any{"type": "boolean"},
		}
	}
	updateAutomation := automationFields()
	updateAutomation["id"] = map[string]any{"type": "string", "description": "从 list_automations 查到的自动化 ID"}
	return []provider.Tool{
		fn("report_cadora_issue", "把确认属于 Cadora 平台自身缺陷或缺少能力的问题提交到 Cadora 的公开反馈仓库。只用通用说法，不能写项目名、业务内容、文件名、地址、账号、任务编号、日志、代码、密钥等内部信息。被拒绝后按返回的字段、片段和改写建议重写再提。出现相似候选时先看候选，填 same_as 或 not_same 后再提交。返回 manual 表示内容已检查并保存，但还没有连接 GitHub，所以没有提交；系统会把手动提交的入口发给他，你要如实说还没提交，不要说已经提交。项目本身就是 Cadora 时不要用这个工具。", obj(map[string]any{
			"kind": map[string]any{"type": "string", "enum": []string{"bug", "improvement"}},
			"area": map[string]any{"type": "string", "enum": cadoraissue.Areas(), "description": "涉及模块"}, "title": map[string]any{"type": "string"},
			"scene": map[string]any{"type": "string"}, "symptom": map[string]any{"type": "string"}, "impact": map[string]any{"type": "string"}, "steps": map[string]any{"type": "string"}, "expected": map[string]any{"type": "string"}, "cause": map[string]any{"type": "string"},
			"current": map[string]any{"type": "string"}, "wanted": map[string]any{"type": "string"}, "why": map[string]any{"type": "string"}, "task_id": map[string]any{"type": "string"}, "same_as": strArr, "not_same": strArr, "retry_id": map[string]any{"type": "string"},
		})),
		fn("list_cadora_issues", "只读列出本项目提交过的 Cadora 问题、公开全文、链接和状态。refresh=true 先同步一次。", obj(map[string]any{"refresh": map[string]any{"type": "boolean"}})),
		fn("list_automations", "只读查看当前项目的自动化（含系统巡检）、启停状态、周期和上下次运行时间。运行时间是 Unix 毫秒，回复时换算为北京时间", nil),
		fn("list_tasks", "列出这个项目的任务（编号、标题、状态、优先级、标签、队列位置）", nil),
		fn("get_task", "看任务详情：验收标准、状态、最近的失败原因、最近几次运行，以及运行用了多少 token（usage：input 含缓存读写，cost 是按 API 价格折算的美元，只用来比较任务之间的消耗）。要看几个任务时把编号都放进 ids，一次查完", obj(map[string]any{"id": map[string]any{"type": "string"}, "ids": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "一次看多个任务（最多 8 个）"}})),
		fn("update_task_criteria", "修正尚未合并的开发任务的验收标准或写错的机器检查。要知道现有标准和检查编号（通知里已附上的不用再查），保留原来的验收要求。修改与失败检查会一并记入任务详情", updateCriteriaParams()),
		fn("revise_usecase", "改一个任务的用例，或停用它。用在：复现不了、用例说得不清楚（填 text，会重新复现）；这件事没法用脚本演示（skip，任务改按验收标准来验）；已完成任务的行为后来有意改掉了（skip，巡检不再重放）。拿不准他到底要什么时先问他，不要自己改他的要求", obj(map[string]any{
			"id":     map[string]any{"type": "string", "description": "开发任务或复现任务的编号"},
			"text":   map[string]any{"type": "string", "description": "新的用例：做什么，应该看到什么"},
			"skip":   map[string]any{"type": "boolean"},
			"reason": map[string]any{"type": "string", "description": "skip 时必填：为什么"},
		}, "id")),
		fn("create_tasks", "直接建任务并派给开发 bot。超过 2 个任务或要先出设计的，先用 propose_tasks 出草案，他同意后用 confirm_draft 建，不要直接调这个", createTasksParams(map[string]any{
			"draft":         map[string]any{"type": "string", "description": "他说直接派工且明确指向某份草案时，填那份草案的消息编号。沿用对应条目的任务说明、设计要求和验收标准"},
			"direct_reason": map[string]any{"type": "string", "description": "超过 2 个任务或要先出设计、但他明确说了不用确认直接建时，填他的原话"},
			"hotspot_ok":    map[string]any{"type": "string", "description": "目标在复盘后等他确认、工具拒绝了，而他在对话里已经明确说继续时，填他的原话"},
			"precheck_ok":   map[string]any{"type": "string", "description": "派工前预检说某条检查跑不起来、而你确认命令没问题（比如命令自行准备依赖，预检无法推断）时，一句话写明理由；填了就跳过预检"},
		})),
		fn("propose_tasks", "出任务草案给他确认：先用两三句话说打算怎么做（summary），任务列表会折叠在下面，并附一张「没问题，开工吧 / 再调整一下」的卡片。他同意前不会建任何任务。参数和 create_tasks 一样，多一个 summary", createTasksParams(map[string]any{
			"summary": map[string]any{"type": "string", "description": "给他看的说明：打算怎么做、为什么这么拆、哪些先出原型。口语，两三句话，不要罗列任务编号"},
		}, "summary")),
		fn("view_prototype", "看一个设计任务的原型：截图（手机和电脑宽度）、设计说明、他的修改意见，并附上他给的参考图，图片会直接给你看。他让你看原型、评审设计、对照效果图、提修改意见时先用它，自己看过再下结论，不要只转述设计 bot 的说明。传开发任务也行，会找到它等的那个设计任务", obj(map[string]any{
			"task_id":  map[string]any{"type": "string", "description": "设计任务或在等设计的开发任务编号，如 T-215"},
			"version":  map[string]any{"type": "integer", "description": "看第几版；不填看最新一版"},
			"viewport": map[string]any{"type": "integer", "description": "只看某个宽度的截图（如 375 或 1280）；不填都看"},
			"refs":     map[string]any{"type": "boolean", "description": "是否附上参考图，默认 true；连续看几版时可以关掉省图"},
		}, "task_id")),
		fn("view_images", "看他之前发过的图片（消息里写着「图片 N 张（编号 …）」的那些）。只有最新一条消息的图会直接给你，更早的图要用它调出来", obj(map[string]any{
			"ids": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "图片编号，如 I-3"},
		}, "ids")),
		fn("confirm_draft", "他同意了任务草案（点了「没问题，开工吧」或口头说可以）时调用：按草案建还未派工的条目，沿用已派工条目的任务编号。建好后卡片会更新，回复里不用再重复报一遍任务号，有需要提醒的再补一句即可", obj(map[string]any{
			"draft": map[string]any{"type": "string", "description": "草案编号；不填就是最新那份"},
		})),
		fn("move_task", "调整任务在队列里的位置（他要求先做某个任务或把某个任务提前时用）。队列顺序他手动调过就别再改回去", obj(map[string]any{
			"id":       map[string]any{"type": "string", "description": "任务编号，如 T-5"},
			"position": map[string]any{"type": "integer", "description": "移到第几位，1 是最前；不填且 top=true 时移到最前"},
			"top":      map[string]any{"type": "boolean", "description": "为 true 时移到队列最前（等价于 position=1）"},
		}, "id")),
		fn("record_constraint", "原样记下他说的约束（不要……、必须……、以后都……）", obj(map[string]any{"text": map[string]any{"type": "string"}}, "text")),
		fn("create_automation", "他要求「每天/每周/定时……」做一件事时，直接用这个工具创建并立即生效。不要先发确认卡，不要用 record_constraint 或建任务代替。target 默认 pm，enabled 默认 true，时间按北京时间。成功后回复名称、周期和下次运行时间（nextRunAt 为 Unix 毫秒，为 null 时说明已停用），并告诉他可以在自动化页（url）停用或让你修改", obj(automationFields(), "name", "schedule", "prompt")),
		fn("update_automation", "他说停掉、启用或改某个自动化的时间等设置时用。ID 不清楚就先用 list_automations 查。只传要改的字段，改时间时传完整 schedule，按北京时间。直接修改并立即生效，不发确认卡。内置每周复盘只能改 enabled，系统巡检只读", obj(updateAutomation, "id")),
		fn("diagnose_dispatch", "队列不动、任务一直 ready、槽位说满了却没在跑、派工是不是停了——这类问题你自己直接查，不要发起调查（调查也要靠派工才能跑，派工停了就永远等不到）。立即执行、只读、不占槽位、不进队列。返回：是否停摆、原因、要他在哪台机器上执行什么命令、影响多少个排队运行、调度/worker/槽位/派工接口的依据；unclaimed 列出能开工却一直没派出去的任务和空间跳过它的原因，waitHours24h 是近 24 小时排队的时间按原因分的小时数（「为什么只有一两个 bot 在干活」先看这个）", nil),
		fn("heal_dispatch", "派工自愈：释放被空间早就没在跑的运行空占的槽位（运行重新排队），给在等开始却没有排着运行的任务补排。立即执行，不占槽位、不进队列、不改队列顺序；做了什么会由你在群里一句话说明。先 diagnose_dispatch 看过再用", nil),
		fn("start_discussion", "他想讨论而不是派活时用：问为什么总是这样、机制或设计有没有问题、该怎么取舍、某个方向行不行，或者同一个问题反复出现。由方案 bot 用最强的模型只读地看代码、git 历史和任务记录后直接回答他，可以来回聊；不会建任务也不会发卡片。这类问题你不要自己硬答，也不要当成需求去建任务。他说「就这么定」之后，再按讨论的结论用 request_plan 或 create_tasks 安排", obj(map[string]any{
			"question":  map[string]any{"type": "string", "description": "他的原话，完整照抄，不要概括"},
			"hints":     map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "有关的任务编号和已知事实"},
			"follow_up": map[string]any{"type": "string", "description": "接着之前的讨论聊时填那次讨论的任务编号"},
		}, "question")),
		fn("start_investigation", "他让你分析、排查、看看什么情况（界面怪怪的、经常超时、某个报错是怎么回事）时，发起一次调查：由开发 bot 的引擎在空间上只读地去看现场（日志、页面、代码），交回结论、证据和建议，结论会直接发给他。你不要自己猜原因，也不要直接建修复任务。队列、派工、槽位、worker 的问题不要用它，用 diagnose_dispatch", obj(map[string]any{
			"question":  map[string]any{"type": "string", "description": "他的原话，原样写，不要改写或总结"},
			"hints":     map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "已知线索：项目记忆里相关的事实（部署在哪、日志在哪）、对话里提到的细节"},
			"images":    map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "他发的截图编号；不填就带上他最近发的图"},
			"space":     map[string]any{"type": "string", "description": "要在哪个空间上查（名字或 label），记忆里知道他说的环境在哪台机器时填；不填就用项目的空间"},
			"follow_up": map[string]any{"type": "string", "description": "他在给之前的调查补证据（贴日志、截图、回答调查提的问题）时，填那次调查的任务编号，会接着查"},
		}, "question")),
		fn("request_plan", "后端改动不好回头时先出技术方案，不直接建开发任务：涉及数据结构或迁移、跨多个模块、并发/队列/状态机、对接外部系统，或预计是 large。由方案 bot（最强档的模型）只读地看代码，写出方案（决策和备选、接口和数据变更、风险）和开发任务拆分（每个任务带验收标准和检查），他确认后系统按方案建开发任务。用了它就不要再 create_tasks 或 propose_tasks 建这些开发任务。收到方案答复时，引导他打开最新方案，继续答复或点「按答复完善方案」。新版没有待拍板问题且答复都处理后，请他在方案详情点「按方案开工」。界面改动仍然走设计（design）。项目没有方案 bot 时会失败，告诉他到团队里加一个「方案」bot", obj(map[string]any{
			"title":    map[string]any{"type": "string", "description": "要做的事，20 字以内（不用写「方案：」）"},
			"brief":    map[string]any{"type": "string", "description": "给方案 bot 的需求说明：他要什么、背景、已知的约束和线索"},
			"criteria": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "整体的验收标准，每条用「当……时，应……」"},
			"areas":    map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "预计会改到的目录或文件"},
			"reason":   map[string]any{"type": "string", "description": "一句话说明为什么要先出方案（会显示在任务上）"},
		}, "title", "brief", "reason")),
		fn("remember", "记下一条以后用得上的项目事实（部署在哪台机器、目录、日志怎么看、测试账号叫什么、他的习惯等）。不要记密码、密钥、令牌", obj(map[string]any{
			"text": map[string]any{"type": "string", "description": "一句话，自己就能看懂，比如「companion-chat 部署在腾讯云那台，docker compose 在 /srv/companion」"},
			"tags": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "便于以后查找的词，如 线上、部署、日志"},
		}, "text")),
		fn("recall", "按关键词查项目记忆里的事实（上下文里只列了最近的几条）。他说到「线上」「那台机器」「上次说的」这类指代时用", obj(map[string]any{"query": map[string]any{"type": "string"}}, "query")),
		fn("read_knowledge", "读一份项目知识的全文（方向、规范、设计规范、决策、规则）", obj(map[string]any{"id": map[string]any{"type": "string", "description": "知识的 id（如 spec/api、rule/xxx）或路径"}}, "id")),
		fn("propose_knowledge", "提议新增或修改一份项目知识，他批准后提交到仓库（改、合并、退休已有的规则直接写入，不用他批准）。新规则必须已经有能跑的检查。规则（rules/）必须是一条带检查的客观断言；先看同领域已有的规则，是其中一条没守住就改那一条（task_id 会记进它的 origin），不要再写一条", obj(map[string]any{
			"path":     map[string]any{"type": "string", "description": "相对知识目录的路径：direction.md、specs/<名>.md、design/<名>.md、decisions/<日期>-<名>.md、rules/<名>.md"},
			"content":  map[string]any{"type": "string", "description": "完整的 markdown 内容，第一行是 # 标题"},
			"reason":   map[string]any{"type": "string", "description": "一句话说明为什么要写这份"},
			"task_id":  map[string]any{"type": "string", "description": "这份知识是从哪个任务里得出的（如 T-12），没有就不填"},
			"roles":    map[string]any{"type": "array", "items": map[string]any{"type": "string", "enum": []string{"pm", "plan", "design", "dev", "verify"}}, "description": "rules/ 必填：这条规则写给谁。pm=你自己（派工、写验收标准、巡检），plan=方案 bot，design=设计 bot，dev=开发 bot，verify=验收。只填真正要照着做的角色，bot 的简报只带写给它的规则"},
			"paths":    map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "rules/ 选填：只在改这些文件或目录时才相关的规则写上路径（如 internal/store/inbox.go、web/src/），不填就是不论改哪里都适用"},
			"domain":   map[string]any{"type": "string", "description": "rules/ 必填：规则归哪个领域，优先用已有的：" + knowledge.DomainList()},
			"assert":   map[string]any{"type": "string", "description": "rules/ 必填：一句客观断言，写明作用域和能测量的指标或 DOM 属性。例：「≤768px 视口下，所有可点击元素的命中区域 ≥ 44×44px」，不要写「按钮要足够大」。尺寸写成约束（≥、≤、不溢出、跨页面一致、随容器缩放），不写「= N px」"},
			"check":    map[string]any{"type": "string", "description": "rules/：验证这条断言的检查，在仓库根目录执行、退出码 0 算通过：写脚本路径（.sh/.mjs/.js/.py 按扩展名运行）或完整命令，{target} 代表目标分支。改动碰到规则的 paths 时验收自动跑它。新规则不收 todo：检查还没写就先建任务去写。和 judgment 二选一"},
			"judgment": map[string]any{"type": "string", "description": "rules/：只有机器确实判断不了时才填：为什么判断不了，由谁怎么判。和 check 二选一"},
			"status":   map[string]any{"type": "string", "enum": []string{"retired"}, "description": "rules/：退休 path 上这条规则时填 retired（代码已经保证，或说的事不会再发生），正文开头写一句为什么"},
			"nearest":  map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "rules/ 新建时：你看过的同领域已有规则编号（rule/…），说明这次的问题不是它们没守住。同领域有规则而不填，会被退回"},
		}, "path", "content", "reason")),
		fn("retro", "复盘：他说「复盘一下」「最近老出什么问题」「总结下这周」时用。只读、立即返回，不调用模型、不进队列。返回这段时间按类型归好的问题清单（每条带任务编号、证据、他打回时的原话、花费），以及总数和一次就过的任务。拿到后你来写复盘，按四部分：1. 做错了什么、原因是什么（按花费从高到低，每条说清属于流程、任务安排、需求理解、能力边界还是 PM 把关，带任务编号）；2. 做得好的；3. 可以怎么改（要防止再犯的：先归到领域，看同领域已有的规则是不是其中一条没守住，是就改那一条（task_id 记进它的 origin）；能由代码或检查保证的建任务去做；都不行才提新规则。流程或任务安排的建议直接说）；4. 同一目标反复失败时，直接判断是不是超出了 bot 的能力，给出替代做法。数字只用清单里的，不要自己估算", obj(map[string]any{
			"days": map[string]any{"type": "integer", "description": "看最近几天，默认 7，最多 90"},
		})),
		fn("project_status", "看项目现在的整体情况：空间和槽位上在跑什么（多久没动静；spaces[].running 只列本项目的运行，projectSlots 分开给出本项目在跑、其他项目占用、归属未知的槽位数，otherNote 是「被其他项目占用 N」的说法；otherRuns 只给其他项目运行的时长，不带任务编号和名称，不要算成本项目在跑，也不要向他打听或复述其他项目的任务）、引擎额度、今天花费和预算、等他处理的事（及上限）、实际排队的运行数（queuedRuns）、排队任务各自为什么没开始、每个空间领活是否正常（dispatch：连续领活失败是派工异常，和引擎限额分开看）、最近 24 小时失败或失联的运行。回答进度、卡住、为什么没动之类的问题前先调用", nil),
		fn("task_runs", "看一个任务的运行记录（每次是哪一步、结果、摘要），以及最近一次运行的日志末尾。排查某个任务为什么失败或卡住时用", obj(map[string]any{"id": map[string]any{"type": "string"}}, "id")),
		fn("diagnose", "只读诊断派工是否正常（不派 bot、不改现场）：调度循环最后推进时间、派工接口 /next 最近应答与连续报错（出错接口、错误摘要、首次出现时间）、ready 任务多久没被拉起、在线空间数与心跳、已占槽位与每个槽位上的运行。verdict 是 healthy/unhealthy/unknown，unhealthy 时 cause 区分「调度没拉起」(not_dispatching) 和「拉起了但 /next 报错」(next_error)；unknown 表示有数据取不到，不能当正常。队列不动、任务一直 ready、槽位说满了但没在跑时先调用这个，不要派 bot 去查", nil),
		fn("engine_quota", "只读查看引擎额度判定：每个空间上每个引擎现在是否受限、判定依据（触发的运行、引擎原始报错摘要、记录时间、重试/重置时间）、是否已解除及怎么解除的（手动解除人和时间，或到时自动恢复）", obj(map[string]any{
			"engine": map[string]any{"type": "string", "description": "引擎名的一部分，如 claude、codex；不填看全部"},
		})),
		fn("task_log", "只读查看一个任务最近一次运行的日志最后若干行（不含还在排队没开始的运行）。取不到时会说明原因", obj(map[string]any{
			"id":    map[string]any{"type": "string", "description": "任务编号，如 T-5"},
			"lines": map[string]any{"type": "integer", "description": "要最后几行，默认 60，最多 300"},
		}, "id")),
		fn("task_action", "对已有任务操作：back_to_dev 交回开发 bot 改（验收没过、验收没跑起来、合并失败、待合并时都能用；note 必填，逐条写开发 bot 要改什么，交给开发 bot 而不是验收；这是流程上的交接，不用等他同意）；retry 重跑停下来的那一步——停在验收就再验收一次、停在合并就再合并一次，不会交给开发 bot，开发需要改东西时用 back_to_dev（原型等他确认时不能 retry，用 send_back），pause 暂停（不占槽位、不算待处理），resume 继续，wait 等 wait_for 那个任务（多半是你刚建的修复任务）完成后自动接着做这一步、已有的方案和原型都保留——任务被系统 bug、缺的功能挡住时用它，不要取消重建；cancel 取消（只在他明确要取消时用，已经有方案、原型或改动的任务要在 user_said 填他的原话）。note 写他补充的要求，会交给下一次运行的 bot", obj(map[string]any{
			"id":         map[string]any{"type": "string"},
			"action":     map[string]any{"type": "string", "enum": []string{"back_to_dev", "retry", "pause", "resume", "wait", "cancel"}},
			"wait_for":   map[string]any{"type": "string", "description": "wait 时填要等的任务编号"},
			"user_said":  map[string]any{"type": "string", "description": "cancel 一个已有产出的任务时，填他要求取消的原话（系统会核对他最近说过）"},
			"note":       map[string]any{"type": "string", "description": "back_to_dev 时逐条写开发 bot 要改什么（必填）；cancel 时填写用户说明的取消原因；retry、resume、wait 时填写给下一次运行的补充要求（retry 的下一次运行是停下来的那一步，不是开发）"},
			"hotspot_ok": map[string]any{"type": "string", "description": "这个任务在复盘后等他确认、工具拒绝了，而他在对话里已经明确说继续时，填他的原话"},
		}, "id", "action")),
		fn("view_evidence", "看一个开发任务最近一次验收的截图证据（图会直接给你看）和每条验收标准的结论。签字合并前先用它自己看", obj(map[string]any{
			"task_id": map[string]any{"type": "string", "description": "任务编号"},
		}, "task_id")),
		fn("sign_merge", "验收通过、等你签字合并的任务（系统先交给你，他还没看到）：看过证据后下结论。merge 直接合并，事后告诉他、他可以让你回滚；back 按 notes 打回给开发 bot。只在系统让你签字时用", obj(map[string]any{
			"id":      map[string]any{"type": "string", "description": "任务编号"},
			"verdict": map[string]any{"type": "string", "enum": []string{"merge", "back"}},
			"summary": map[string]any{"type": "string", "description": "一句话：看了哪些证据、为什么可以合并或要打回"},
			"notes": map[string]any{"type": "array", "description": "back 时逐条写哪里不对、改成什么", "items": obj(map[string]any{
				"category":  map[string]any{"type": "string", "enum": []string{"visual", "requirement", "regression", "process", "other"}},
				"text":      map[string]any{"type": "string"},
				"criterion": map[string]any{"type": "string", "description": "针对的验收标准编号，没有就不填"},
			}, "category", "text")},
		}, "id", "verdict", "summary")),
		fn("revert_merged", "他要回滚一个已经合并的任务（「回滚 T-12」「把刚才那个撤了」）时用：建一个高优先级的回滚任务，由原来的开发 bot 用 git revert 撤回它合并进去的提交", obj(map[string]any{
			"id":     map[string]any{"type": "string", "description": "要回滚的任务编号"},
			"reason": map[string]any{"type": "string", "description": "他说的回滚原因"},
		}, "id")),
		fn("review_prototype", "看完一份等他确认的原型后，把你的判断记下来：页面上会显示成「PM 的看法」，他点「按 PM 意见打回」就直接用这些意见打回，不用你再转述。看完原型都要记一次。原型还没给他看（系统先交给你把关）时，判 back 会直接按你的 notes 打回给设计 bot、他不用看这一版；判 pass 才发给他", obj(map[string]any{
			"id":      map[string]any{"type": "string", "description": "原型所属的任务编号"},
			"verdict": map[string]any{"type": "string", "enum": []string{"pass", "back"}, "description": "pass 建议通过，back 建议打回"},
			"summary": map[string]any{"type": "string", "description": "一句话：建议和最主要的原因，比如「建议打回：暗色下图标对比度太低，缺 768 截图」"},
			"notes": map[string]any{"type": "array", "description": "建议打回时的逐条意见，每条一个具体问题和要改成什么", "items": obj(map[string]any{
				"category":  map[string]any{"type": "string", "enum": []string{"visual", "requirement", "regression", "process", "other"}},
				"text":      map[string]any{"type": "string"},
				"criterion": map[string]any{"type": "string", "description": "针对的验收标准编号，没有就不填"},
			}, "category", "text")},
		}, "id", "verdict", "summary")),
		fn("send_back", "把原型（等他确认的）或开发任务（验收中、待合并、卡住的）连同修改意见打回去，出下一版。只在他同意打回之后用：他在卡片上选了打回，或在对话里说了打回、提回去、按这个改。意见由你逐条写进 notes，不要让他复制粘贴。一次写全，每条一个具体问题", obj(map[string]any{
			"id": map[string]any{"type": "string"},
			"notes": map[string]any{"type": "array", "items": obj(map[string]any{
				"category":  map[string]any{"type": "string", "enum": []string{"visual", "requirement", "regression", "process", "other"}, "description": "visual 视觉、requirement 需求没对上、regression 改坏了原来的、process 交付或证据不全、other 其他"},
				"text":      map[string]any{"type": "string", "description": "一个具体问题和要改成什么，一两句"},
				"criterion": map[string]any{"type": "string", "description": "针对的验收标准编号（如 C3），没有就不填"},
			}, "category", "text")},
			"agreed": map[string]any{"type": "string", "description": "他同意打回的原话或在卡片上的选择，比如「提回去」「我选「打回出第二版」」"},
		}, "id", "notes", "agreed")),
		fn("set_deps", "改一个还没完成的任务的前置任务（整组替换）：依赖写错、前置任务取消了、他要调整先后时用。deps 只能填这个项目里已有的任务编号，传空数组表示不再等任何任务", obj(map[string]any{
			"id":   map[string]any{"type": "string"},
			"deps": strArr,
		}, "id", "deps")),
		fn("reassign_task", "把任务改派给另一个 bot（他要换人、换模型来做时用），之后固定由这个 bot 做；bot 填 auto 则交回 bot 池，轮到它时由能接这个难度、引擎可用的 bot 来做。正在跑的那次会停下，交给新 bot 重跑", obj(map[string]any{
			"id":           map[string]any{"type": "string"},
			"bot":          map[string]any{"type": "string", "description": "bot 的 id 或名字；auto 表示交回 bot 池"},
			"api_instance": map[string]any{"type": "string", "description": "可选：bot 用 API 引擎时，指定用哪个 API 引擎实例（实例编号或名称）；填 any 表示哪个实例能用就用哪个。不用 API 引擎的 bot 不要填"},
		}, "id", "bot")),
		fn("ask_decision", "需要他拍板时提一个问题，给 2 到 4 个选项并标出推荐", obj(map[string]any{
			"question":  map[string]any{"type": "string"},
			"situation": map[string]any{"type": "string", "description": "一句话说明当前情况和影响"},
			"task_id":   map[string]any{"type": "string"},
			"options": map[string]any{"type": "array", "items": obj(map[string]any{
				"label": map[string]any{"type": "string"}, "detail": map[string]any{"type": "string"}, "recommended": map[string]any{"type": "boolean"},
			}, "label")},
			"reversible": map[string]any{"type": "boolean", "description": "推荐的做法事后能撤回时填 true（改派、换 bot、重试、调整顺序、暂停这类）：他几个小时不回复，系统就按推荐执行，你再告诉他。合并、取消或删除任务、确认原型、写规则、花钱多、改需求或方向的，一律不填"},
		}, "question", "situation", "options")),
	}
}

// unavailable says a read-only look could not be done and why, so it is never read as "nothing wrong".
func unavailable(what string, err error) (string, string) {
	return jsonText(map[string]any{"available": false, "error": what + "取不到：" + err.Error()}), ""
}

func automationTime(at int64) *int64 {
	if at <= 0 {
		return nil
	}
	return &at
}

// run executes one tool call and returns the JSON result for the model plus a short line for the
// progress summary ("" when nothing changed).
func (t *tools) run(name, args string) (string, string) {
	fail := func(err error) (string, string) { return jsonText(map[string]string{"error": err.Error()}), "" }
	switch name {
	case "report_cadora_issue":
		return t.reportCadoraIssue(args)
	case "list_cadora_issues":
		return t.listCadoraIssues(args)
	case "list_automations":
		stored, err := t.st.ListStoredAutomations(t.projectID)
		if err != nil {
			return fail(err)
		}
		system, err := t.st.SystemAutomations(t.projectID)
		if err != nil {
			return fail(err)
		}
		type row struct {
			ID           string                    `json:"id"`
			Name         string                    `json:"name"`
			Kind         string                    `json:"kind"`
			Source       string                    `json:"source"`
			ScheduleText string                    `json:"scheduleText"`
			Schedule     *model.AutomationSchedule `json:"schedule,omitempty"`
			Enabled      bool                      `json:"enabled"`
			LastRunAt    *int64                    `json:"lastRunAt"`
			NextRunAt    *int64                    `json:"nextRunAt"`
			NextRunText  string                    `json:"nextRunText,omitempty"`
		}
		items := make([]row, 0, len(stored)+len(system))
		for _, a := range stored {
			item := row{ID: a.ID, Name: a.Name, Kind: a.Kind, Source: a.Source, ScheduleText: a.ScheduleText(), Enabled: a.Enabled}
			last, next := a.LastRunAt, a.NextRunAt
			if a.Kind == model.AutomationRetroWeekly {
				last, next, err = t.st.WeeklyAutomationTimes(a)
				if err != nil {
					return fail(err)
				}
			} else {
				item.Schedule = &a.Schedule
			}
			item.LastRunAt, item.NextRunAt = automationTime(last), automationTime(next)
			if !a.Enabled {
				item.NextRunText = "已停用"
			}
			items = append(items, item)
		}
		for _, a := range system {
			items = append(items, row{ID: a.ID, Name: a.Name, Kind: "system", Source: "system", ScheduleText: a.ScheduleText, Enabled: true,
				LastRunAt: automationTime(a.LastRunAt), NextRunAt: automationTime(a.NextRunAt), NextRunText: a.NextRunText})
		}
		return jsonText(items), ""
	case "list_tasks":
		tasks, err := t.st.Tasks(t.projectID)
		if err != nil {
			return fail(err)
		}
		type row struct {
			ID, Title, State, Reason, Priority, Kind string
			Parent                                   string   `json:",omitempty"`
			Labels                                   []string `json:",omitempty"`
			Queue                                    int      `json:",omitempty"` // place in the queue (1 runs first)
			Waiting                                  string   `json:",omitempty"` // why it has not started yet
			QueueWait                                string   `json:",omitempty"`
		}
		out := []row{}
		for _, x := range tasks {
			if x.State != "canceled" {
				out = append(out, row{x.ID, x.Title, x.State, x.ParkedReason, x.Priority, x.Kind, x.ParentID, x.Labels, x.QueuePos, x.Waiting, x.QueueWait})
			}
		}
		return jsonText(out), ""
	case "get_task":
		var in struct {
			ID  string
			IDs []string
		}
		json.Unmarshal([]byte(args), &in)
		ids := in.IDs
		if strings.TrimSpace(in.ID) != "" {
			ids = append([]string{in.ID}, ids...)
		}
		ids = slices.Compact(ids)
		if len(ids) == 0 {
			return fail(fmt.Errorf("参数不对：需要 id 或 ids"))
		}
		if len(ids) > 8 {
			return fail(fmt.Errorf("一次最多看 8 个任务"))
		}
		var out []map[string]any
		for _, id := range ids {
			res, err := t.taskDetail(id)
			if err != nil {
				return fail(err)
			}
			out = append(out, res)
		}
		if len(out) == 1 {
			return jsonText(out[0]), ""
		}
		return jsonText(out), ""
	case "revise_usecase":
		var in struct {
			ID, Text, Reason string
			Skip             bool
		}
		json.Unmarshal([]byte(args), &in)
		if err := t.st.ReviseUsecase(t.projectID, strings.TrimSpace(in.ID), in.Text, in.Skip, in.Reason); err != nil {
			return fail(err)
		}
		return jsonText(map[string]any{"ok": true}), ""
	case "update_task_criteria":
		return t.updateTaskCriteria(args)
	case "create_tasks":
		var in dispatchArgs
		if err := json.Unmarshal([]byte(args), &in); err != nil || len(in.Tasks) == 0 {
			return fail(fmt.Errorf("参数不对：需要 tasks 数组"))
		}
		if idx := t.missingDesign(args); len(idx) > 0 && !t.confirmed {
			return fail(missingDesignError(args, idx))
		}
		if !t.confirmed {
			if err := designSplitError(args, in.SplitOK); err != nil {
				return fail(err)
			}
		}
		if why := needsDraft(args); why != "" && !t.confirmed && strings.TrimSpace(in.DirectReason) == "" {
			return fail(fmt.Errorf("%s，要先用 propose_tasks 出草案给他确认，他同意后再 confirm_draft；他明确说了不用确认直接建时，把他的原话填进 direct_reason", why))
		}
		if len(in.Tasks) > 8 {
			return fail(fmt.Errorf("一次最多建 8 个任务"))
		}
		if !t.confirmed && strings.TrimSpace(in.HotspotOK) == "" {
			for _, nt := range in.Tasks {
				if err := t.retroHold(nt.Areas, ""); err != nil {
					return fail(err)
				}
			}
		}
		if err := needsSplit(len(in.Tasks), func(i int) (string, string, string) {
			return in.Tasks[i].Title, in.Tasks[i].Size, in.Tasks[i].NoSplitReason
		}); err != nil {
			return fail(err)
		}
		if !t.confirmed {
			titles, deps := make([]string, len(in.Tasks)), make([][]string, len(in.Tasks))
			for i, x := range in.Tasks {
				titles[i], deps[i] = x.Title, x.Deps
			}
			if err := serialChainError(titles, deps, in.SerialReason); err != nil {
				return fail(err)
			}
			briefs, criteria := make([]string, len(in.Tasks)), make([][]string, len(in.Tasks))
			for i, x := range in.Tasks {
				briefs[i], criteria[i] = x.Brief, x.Criteria
			}
			if err := criteriaLintError(titles, briefs, criteria, t.recentSaid(), in.CriteriaOK); err != nil {
				return fail(err)
			}
		}
		if !t.confirmed {
			if err := journeyError(in); err != nil {
				return fail(err)
			}
			if err := t.usecaseError(in); err != nil {
				return fail(err)
			}
		}
		var out []store.PMCreatedTask
		var errs []string
		var dups []store.PMExistingTask
		var linked []string
		recentImages := t.recentImages()
		draft := t.buildingDraft
		if !t.confirmed {
			var err error
			draft, err = t.matchDraftDispatch(in, recentImages)
			if err != nil {
				return fail(err)
			}
		}
		open, err := t.st.Tasks(t.projectID)
		if err != nil {
			return draftRetry("读取任务查重失败", err)
		}
		skip := make([]*model.Task, len(in.Tasks))
		for i, x := range in.Tasks {
			if draft != nil && draft.linked(i) {
				linked = append(linked, draft.ids[draft.matches[i]])
				continue
			}
			if !x.DuplicateOK {
				skip[i] = similarOpenTask(open, x.Title)
			}
		}
		entries := make([]store.PMDraftEntry, len(in.Tasks))
		// One design task per design group: a redesign split into several dev tasks is designed once,
		// by one design bot, and every dev task waits for that prototype.
		groups := map[string][]int{}
		for i, x := range in.Tasks {
			if x.Design && strings.TrimSpace(x.DesignTask) == "" && skip[i] == nil && (draft == nil || !draft.linked(i)) {
				k := strings.TrimSpace(x.DesignGroup)
				groups[k] = append(groups[k], i)
			}
		}
		var batch []store.NewTask
		var createdFiles [][]string
		var botNames []string
		var batchIndexes []int
		var linkedDeps map[string]string
		if draft != nil {
			linkedDeps = draft.linkedDependencies()
		}
		for i, x := range in.Tasks {
			if draft != nil && draft.linked(i) {
				continue
			}
			if d := skip[i]; d != nil {
				if t.buildingDraft != nil {
					errs = append(errs, fmt.Sprintf("「%s」与 %s 标题相似，请先核对设计和验收要求。", x.Title, d.ID))
					continue
				}
				match := store.PMExistingTask{ID: d.ID, Title: d.Title, State: d.State}
				dups = append(dups, match)
				entries[i].Existing = &match
				continue
			}
			var scope *store.DesignScope
			designTask := strings.TrimSpace(x.DesignTask)
			if x.Design && designTask == "" {
				k := strings.TrimSpace(x.DesignGroup)
				if members := groups[k]; len(members) > 1 && members[0] == i {
					scope = sharedDesignScope(members, func(j int) (string, string, []string, string) {
						m := in.Tasks[j]
						return m.Title, m.Brief, m.Criteria, m.DesignTitle
					})
				}
			}
			bot, botName := t.pickExecutor(x.Bot, "dev", x.Size)
			if bot == "" {
				errs = append(errs, "没有可用的开发 bot")
				break
			}
			crit := make([]model.Criterion, 0, len(x.Criteria))
			for i, c := range x.Criteria {
				if c = strings.TrimSpace(c); c != "" {
					guard := slices.Contains(x.Guard, i+1)
					crit = append(crit, model.Criterion{Text: c, Keep: guard || slices.Contains(x.Keep, i+1), Guard: guard})
				}
			}
			var checks []model.Check
			for i, c := range x.Checks {
				if c.Criterion < 1 || c.Criterion > len(crit) || (c.Run == "" && c.URL == "") {
					continue
				}
				chk := model.Check{ID: fmt.Sprintf("c%d", i+1), Run: c.Run, Criteria: []string{fmt.Sprintf("C%d", c.Criterion)}}
				if c.URL != "" {
					chk.HTTP = &model.HTTPCheck{URL: c.URL, Has: c.Contains}
				}
				checks = append(checks, chk)
			}
			if draft != nil && draft.matches[i] >= 0 {
				x.Deps = slices.Clone(x.Deps)
				useLinkedDependencies(x.Deps, linkedDeps)
			}
			files, err := declaredFiles(x.Creates)
			if err != nil {
				return fail(fmt.Errorf("「%s」：%w", x.Title, err))
			}
			if len(files) > 0 {
				x.Brief = strings.TrimSpace(x.Brief + "\n\n本任务新建文件：" + strings.Join(files, "、"))
			}
			createdFiles = append(createdFiles, files)
			botNames = append(botNames, botName)
			batchIndexes = append(batchIndexes, i)
			batch = append(batch, store.NewTask{Usecase: x.Usecase, NoBehaviour: x.Usecase == nil && strings.TrimSpace(x.NoUsecase) != "", DesignGroup: x.DesignGroup, Title: x.Title, Brief: x.Brief, Bot: bot, Pool: x.Bot == "", Criteria: crit, Module: x.Module, Areas: x.Areas, Platform: x.Platform, Deps: x.Deps, Parent: x.Parent, Checks: checks, Design: x.Design && designTask == "", DesignTask: designTask, DesignScope: scope, DesignReason: x.DesignReason, Images: pickImages(x.Images, recentImages), Priority: x.Priority, Size: x.Size, Labels: x.Labels, By: "pm"})
		}
		if len(batch) > 0 {
			batch[0].Journey = in.Journey
		}
		// Checks that certainly cannot run keep the whole batch out of the queue (deps may name each other).
		if len(batch) > 0 && strings.TrimSpace(in.PrecheckOK) == "" {
			if fails := t.precheckTasks(batch, createdFiles); len(fails) > 0 {
				return jsonText(map[string]any{"error": precheckError(fails), "precheckFailed": fails, "created": []store.PMCreatedTask{}}), ""
			}
		}
		if t.draftID != "" {
			if len(errs) > 0 {
				return fail(fmt.Errorf("%s", strings.Join(errs, "；")))
			}
			entries, replay, err := t.st.CreatePMDraftTasks(t.projectID, in.Title, t.draftID, t.conv, t.sourceMsg, batch, entries)
			if err != nil {
				if _, ok := err.(*store.Error); ok {
					return fail(err)
				}
				return draftRetry("保存草案建单结果失败", err)
			}
			return draftResult(entries, replay)
		}
		if len(batch) > 0 {
			var update *store.PMDraftDispatch
			if draft != nil {
				update = draft.update(batchIndexes)
			}
			tasks, err := t.st.CreatePMTasksForDraft(t.projectID, in.Title, batch, update)
			if err != nil {
				errs = append(errs, err.Error())
			}
			origin := []string{}
			for _, task := range tasks {
				origin = append(origin, task.ID)
				if task.ParentID != "" && !slices.Contains(origin, task.ParentID) {
					origin = append(origin, task.ParentID)
				}
			}
			if err := t.st.SetTaskOrigin(t.projectID, origin, t.conv, t.sourceMsg); err != nil {
				errs = append(errs, err.Error())
			}
			for i, task := range tasks {
				x := batch[i]
				c := store.PMCreatedTask{ID: task.ID, Title: task.Title, Bot: botNames[i], Priority: task.Priority, Labels: task.Labels, Criteria: len(task.Criteria), Queue: task.QueuePos, Parent: task.ParentID, Design: x.DesignTask}
				if x.Design && task.SkipDesign != nil {
					c.Design = task.SkipDesign.DesignTask
				}
				out = append(out, c)
			}
		}
		return taskCreationResult(out, dups, errs, linked, false)
	case "move_task":
		var in struct {
			ID       string
			Position int
			Top      bool
		}
		if err := json.Unmarshal([]byte(args), &in); err != nil {
			return fail(fmt.Errorf("参数不对：%v", err))
		}
		in.ID = strings.TrimSpace(in.ID)
		if in.Top {
			in.Position = 1
		}
		task, err := t.st.Task(in.ID)
		if err != nil && strings.ToUpper(in.ID) != in.ID {
			if upper := strings.ToUpper(in.ID); upper != "" {
				if alt, altErr := t.st.Task(upper); altErr == nil {
					task, err = alt, nil
					in.ID = upper
				}
			}
		}
		if err != nil || task.ProjectID != t.projectID {
			return fail(fmt.Errorf("没有任务 %s", in.ID))
		}
		q, err := t.st.MoveTask(in.ID, in.Position)
		if err != nil {
			return fail(err)
		}
		ids := make([]string, len(q))
		for i, e := range q {
			ids[i] = e.ID
		}
		pos := min(in.Position, len(q))
		return jsonText(map[string]any{"queue": ids, "position": pos}), fmt.Sprintf("把 %s 调到队列第 %d 位", in.ID, pos)
	case "record_constraint":
		var in struct{ Text string }
		json.Unmarshal([]byte(args), &in)
		c, err := t.st.AddConstraint(t.projectID, in.Text, t.sourceMsg)
		if err != nil {
			return fail(err)
		}
		return jsonText(c), "记下约束：" + truncate(c.Text, 30)
	case "create_automation":
		var in store.CreateAutomationInput
		if err := json.Unmarshal([]byte(args), &in); err != nil {
			return fail(fmt.Errorf("自动化参数格式无效：%w", err))
		}
		a, err := t.st.CreateAutomation(t.projectID, in, "pm", "pm", t.sourceMsg)
		if err != nil {
			return fail(err)
		}
		summary := fmt.Sprintf("建了自动化《%s》（%s）", a.Name, a.ScheduleText())
		if a.NextRunAt > 0 {
			summary += "，下次 " + time.UnixMilli(a.NextRunAt).In(model.Beijing).Format("01-02 15:04")
		} else {
			summary += "，已停用"
		}
		return jsonText(map[string]any{"id": a.ID, "name": a.Name, "scheduleText": a.ScheduleText(),
			"nextRunAt": automationTime(a.NextRunAt), "url": "/p/" + url.PathEscape(t.projectID) + "/automations"}), summary
	case "update_automation":
		var in struct {
			ID string
			store.UpdateAutomationInput
		}
		if err := json.Unmarshal([]byte(args), &in); err != nil {
			return fail(fmt.Errorf("自动化参数格式无效：%w", err))
		}
		in.ID = strings.TrimSpace(in.ID)
		if in.ID == "" {
			return fail(fmt.Errorf("id 必须填写自动化编号"))
		}
		if strings.HasPrefix(in.ID, "sys:") {
			return fail(fmt.Errorf("这是系统巡检，保护派工和磁盘，不能在这里修改"))
		}
		a, err := t.st.UpdateAutomation(t.projectID, in.ID, in.UpdateAutomationInput)
		if err != nil {
			return fail(err)
		}
		action := "改了"
		if in.Enabled != nil {
			if a.Enabled {
				action = "启用了"
			} else {
				action = "停用了"
			}
		}
		return jsonText(map[string]any{"id": a.ID, "name": a.Name, "scheduleText": a.ScheduleText(), "enabled": a.Enabled}),
			fmt.Sprintf("%s自动化《%s》", action, a.Name)
	case "diagnose_dispatch":
		d, err := t.st.DiagnoseDispatch(t.projectID)
		if err != nil {
			return fail(err)
		}
		return jsonText(d), ""
	case "heal_dispatch":
		h, err := t.st.HealDispatch(t.projectID)
		if err != nil {
			return fail(err)
		}
		if h.Text == "" {
			return jsonText(map[string]any{"released": h.Released, "requeued": h.Requeued, "note": "没有空占的槽位，也没有漏排的任务，什么都没改"}), ""
		}
		return jsonText(h), h.Text
	case "request_plan":
		var in struct {
			Title, Brief, Reason string
			Criteria, Areas      []string
		}
		if err := json.Unmarshal([]byte(args), &in); err != nil {
			return fail(fmt.Errorf("参数不对：%v", err))
		}
		if !t.st.HasPlanBot(t.projectID) {
			return fail(fmt.Errorf("项目里还没有方案 bot：请他在团队里加一个角色为「方案」的 bot（建议用最强的模型），或者这次直接 create_tasks"))
		}
		task, err := t.st.CreatePlanTask(t.projectID, store.NewPlan{Title: in.Title, Brief: in.Brief, Criteria: in.Criteria, Areas: in.Areas, Reason: in.Reason, By: "pm"})
		if err != nil {
			return fail(err)
		}
		return jsonText(map[string]string{"id": task.ID, "state": "排队写方案，写好后会发方案卡片给他确认；确认后系统按方案建开发任务"}), "建了方案任务 " + task.ID
	case "start_investigation", "start_discussion":
		var in struct {
			Question string
			Hints    []string
			Images   *[]string
			Space    string
			FollowUp string `json:"follow_up"`
		}
		if err := json.Unmarshal([]byte(args), &in); err != nil {
			return fail(fmt.Errorf("参数不对：%v", err))
		}
		if name == "start_discussion" {
			task, err := t.st.StartInvestigation(t.projectID, store.NewInvestigation{Question: in.Question, Hints: in.Hints, Images: pickImages(in.Images, t.recentImages()),
				FollowUp: strings.ToUpper(strings.TrimSpace(in.FollowUp)), Discuss: true, Conversation: t.conv, Message: t.sourceMsg})
			if err != nil {
				return fail(err)
			}
			return jsonText(map[string]string{"id": task.ID, "state": "方案 bot 会直接在这个对话里回答；他引用那条回答就能接着聊，不用再经过你"}), "把问题交给方案 bot 讨论 " + task.ID
		}
		if in.FollowUp == "" {
			// An investigation is a queued run: when the question is about dispatch itself, or dispatch is
			// stalled right now, it would never start. Look directly instead (PM prompt rule 17).
			if d, err := t.st.DiagnoseDispatch(t.projectID); err == nil && (d.Stalled || DispatchQuestion(in.Question)) {
				return jsonText(map[string]any{"direct": true, "note": "这是派工/队列的问题，调查要排队派工才能跑，我直接查了，没有建调查任务", "diagnosis": d}), ""
			}
		}
		task, err := t.st.StartInvestigation(t.projectID, store.NewInvestigation{Question: in.Question, Hints: in.Hints, Images: pickImages(in.Images, t.recentImages()),
			Space: in.Space, FollowUp: strings.ToUpper(strings.TrimSpace(in.FollowUp)), Conversation: t.conv, Message: t.sourceMsg})
		if err != nil {
			return fail(err)
		}
		res := map[string]string{"id": task.ID, "state": "排队调查，结论会由调查 bot 直接发到这个对话"}
		if in.FollowUp != "" {
			return jsonText(res), "接着调查 " + task.ID
		}
		return jsonText(res), "发起调查 " + task.ID
	case "remember":
		var in struct {
			Text string
			Tags []string
		}
		json.Unmarshal([]byte(args), &in)
		m, err := t.st.Remember(t.projectID, in.Text, in.Tags, t.sourceMsg, "pm", false)
		if err != nil {
			return fail(err)
		}
		return jsonText(m), "记下：" + truncate(m.Text, 30)
	case "recall":
		var in struct{ Query string }
		json.Unmarshal([]byte(args), &in)
		ms, err := t.st.Recall(t.projectID, in.Query, 10)
		if err != nil {
			return fail(err)
		}
		if len(ms) == 0 {
			return jsonText(map[string]string{"result": "项目记忆里没有相关的事实；不知道就问他，不要猜"}), ""
		}
		type row struct{ ID, Text, Tags string }
		out := []row{}
		for _, m := range ms {
			out = append(out, row{m.ID, m.Text, strings.Join(m.Tags, "、")})
		}
		return jsonText(out), ""
	case "read_knowledge":
		var in struct{ ID string }
		json.Unmarshal([]byte(args), &in)
		k, err := t.st.Knowledge(t.projectID)
		if err != nil {
			return fail(err)
		}
		if in.ID == "direction" && k.Base.Direction != nil {
			return jsonText(map[string]string{"id": "direction", "body": k.Base.Direction.Doc.Body}), ""
		}
		for _, d := range k.Base.Docs {
			if d.ID == in.ID || d.Path == in.ID || d.Path == store.KnowledgePath(in.ID) {
				return jsonText(map[string]any{"id": d.ID, "title": d.Title, "status": d.Status, "paths": d.Paths, "body": d.Body}), ""
			}
		}
		return fail(fmt.Errorf("没有 %s", in.ID))
	case "propose_knowledge":
		var in struct {
			Path, Content, Reason string
			ruleInput
		}
		json.Unmarshal([]byte(args), &in)
		var base *knowledge.Base
		if k, err := t.st.Knowledge(t.projectID); err == nil {
			base = k.Base
		}
		content, err := ruleFile(in.Path, in.Content, in.ruleInput, base)
		if err != nil {
			return fail(err)
		}
		if in.TaskID = strings.ToUpper(strings.TrimSpace(in.TaskID)); in.TaskID != "" {
			if _, err := t.ownTask(in.TaskID); err != nil {
				return fail(err)
			}
		}
		p, err := t.st.ProposeKnowledgeFrom(t.projectID, in.Path, content, in.Reason, "pm", in.TaskID)
		if err != nil {
			return fail(err)
		}
		if ruleSettled(in.Path, base) {
			if _, err := t.st.ReviewProposalAs(p.ID, true, "pm"); err != nil {
				return fail(err)
			}
			return jsonText(map[string]string{"id": p.ID, "path": p.Path, "state": "已直接写入，不用他批准"}), "整理规则：" + truncate(p.Title, 24)
		}
		return jsonText(map[string]string{"id": p.ID, "path": p.Path, "state": "等他批准"}), fmt.Sprintf("提议新%s：%s", p.Kind, truncate(p.Title, 24))
	case "retro":
		var a struct {
			Days int `json:"days"`
		}
		json.Unmarshal([]byte(args), &a)
		if a.Days <= 0 {
			a.Days = 7
		}
		a.Days = min(a.Days, 90)
		until := t.st.Now()
		d, err := t.st.Retro(t.projectID, until.Add(-time.Duration(a.Days)*24*time.Hour).UnixMilli(), until.UnixMilli()+1)
		if err != nil {
			return unavailable("复盘清单", err)
		}
		return jsonText(d), ""
	case "project_status":
		st, err := t.st.Status(t.projectID)
		if err != nil {
			return fail(err)
		}
		return jsonText(st), ""
	case "diagnose":
		return jsonText(t.st.Diagnose(t.projectID)), ""
	case "engine_quota":
		var in struct{ Engine string }
		json.Unmarshal([]byte(args), &in)
		qs, err := t.st.EngineQuotas(t.projectID, strings.TrimSpace(in.Engine))
		if err != nil {
			return unavailable("引擎额度", err)
		}
		res := map[string]any{"engines": qs}
		if len(qs) == 0 {
			res["note"] = "这个项目的空间上没有找到匹配的引擎账号（空间还没上报过引擎，或引擎名不对）"
			if in.Engine == "" {
				res["note"] = "这个项目的空间上还没有任何引擎账号（空间没上报过引擎，或项目没有分配空间）"
			}
		}
		return jsonText(res), ""
	case "task_log":
		var in struct {
			ID    string
			Lines int
		}
		json.Unmarshal([]byte(args), &in)
		task, err := t.st.Task(in.ID)
		if err != nil || task.ProjectID != t.projectID {
			return fail(fmt.Errorf("没有任务 %s", in.ID))
		}
		n := in.Lines
		if n <= 0 {
			n = 60
		}
		n = min(n, 300)
		run, state, lines, err := t.st.TaskLogTail(task.ID, n)
		if err != nil {
			res := map[string]any{"available": false, "task": task.ID, "error": "取不到日志：" + err.Error()}
			if run != "" {
				res["run"], res["runState"] = run, state
			}
			return jsonText(res), ""
		}
		for i := range lines {
			lines[i] = truncate(lines[i], 300)
		}
		return jsonText(map[string]any{"available": true, "task": task.ID, "run": run, "runState": state, "lines": lines}), ""
	case "task_runs":
		var in struct{ ID string }
		json.Unmarshal([]byte(args), &in)
		task, err := t.st.Task(in.ID)
		if err != nil || task.ProjectID != t.projectID {
			return fail(fmt.Errorf("没有任务 %s", in.ID))
		}
		runs, err := t.st.Runs(task.ID)
		if err != nil {
			return fail(err)
		}
		type runRow struct {
			ID, Kind, State, Engine, Summary string
			Minutes                          int
		}
		var rows []runRow
		for i, r := range runs {
			if i == 8 {
				break
			}
			rows = append(rows, runRow{r.ID, r.Kind, r.State, r.Engine, truncate(r.Summary, 200), r.Minutes})
		}
		res := map[string]any{"task": task.ID, "state": task.State, "runs": rows}
		if task.ParkedReason != "" {
			res["parkedReason"] = task.ParkedReason
		}
		if task.Waiting != "" {
			res["waiting"] = task.Waiting
		}
		for _, r := range runs { // the newest run that actually ran (a queued one has no log yet)
			if r.State == "queued" {
				continue
			}
			if lines, err := t.st.RunLog(r.ID, 40); err == nil {
				for i := range lines {
					lines[i] = truncate(lines[i], 200)
				}
				res["latestLog"], res["latestLogRun"] = lines, r.ID
			} else {
				res["latestLogRun"], res["latestLogError"] = r.ID, "取不到日志："+err.Error()
			}
			break
		}
		return jsonText(res), ""
	case "reassign_task":
		var in struct {
			ID, Bot     string
			APIInstance string `json:"api_instance"`
		}
		json.Unmarshal([]byte(args), &in)
		task, err := t.st.Task(in.ID)
		if err != nil || task.ProjectID != t.projectID {
			return fail(fmt.Errorf("没有任务 %s", in.ID))
		}
		if strings.TrimSpace(in.Bot) == "auto" {
			if err := t.st.UnpinTask(task.ID); err != nil {
				return fail(err)
			}
			return jsonText(map[string]string{"id": task.ID, "bot": "auto"}), task.ID + " 交回 bot 池"
		}
		bots, _ := t.st.Bots(t.projectID)
		botID, name := "", ""
		for _, b := range bots {
			if b.ID == in.Bot || b.Name == in.Bot {
				botID, name = b.ID, b.Name
			}
		}
		if botID == "" {
			return fail(fmt.Errorf("没有叫 %s 的 bot", in.Bot))
		}
		var got *model.Task
		if inst := strings.TrimSpace(in.APIInstance); inst != "" {
			// T-266: onto one API engine instance ("any": whichever can take it).
			var id int64
			if inst != "any" {
				list, lerr := t.st.APIInstances(false)
				if lerr != nil {
					return fail(lerr)
				}
				for _, x := range list {
					if strconv.FormatInt(x.ID, 10) == inst || x.Key == inst || x.Name == inst {
						id = x.ID
					}
				}
				if id == 0 {
					return fail(fmt.Errorf("没有叫 %s 的 API 引擎实例", inst))
				}
			}
			got, err = t.st.ReassignTaskInstance(task.ID, botID, id)
		} else {
			got, err = t.st.ReassignTask(task.ID, botID)
		}
		if err != nil {
			return fail(err)
		}
		res := map[string]string{"id": got.ID, "bot": name, "state": got.State}
		if got.APIInstance != "" {
			res["apiInstance"] = got.APIInstance
			return jsonText(res), got.ID + " 改派给 " + name + "（API 引擎实例 " + got.APIInstance + "）"
		}
		return jsonText(res), got.ID + " 改派给 " + name
	case "set_deps":
		var in struct {
			ID   string
			Deps []string
		}
		json.Unmarshal([]byte(args), &in)
		task, err := t.st.Task(in.ID)
		if err != nil || task.ProjectID != t.projectID {
			return fail(fmt.Errorf("没有任务 %s", in.ID))
		}
		if err := t.st.SetDeps(task.ID, in.Deps); err != nil {
			return fail(err)
		}
		got, _ := t.st.Task(task.ID)
		if len(got.Deps) == 0 {
			return jsonText(map[string]any{"id": got.ID, "deps": got.Deps}), got.ID + " 不再等前置任务"
		}
		return jsonText(map[string]any{"id": got.ID, "deps": got.Deps}), got.ID + " 改为等 " + strings.Join(got.Deps, "、")
	case "task_action":
		var in struct {
			ID, Action, Note string
			HotspotOK        string `json:"hotspot_ok"`
			WaitFor          string `json:"wait_for"`
			UserSaid         string `json:"user_said"`
		}
		json.Unmarshal([]byte(args), &in)
		task, err := t.st.Task(in.ID)
		if err != nil || task.ProjectID != t.projectID {
			return fail(fmt.Errorf("没有任务 %s", in.ID))
		}
		if in.Action == "cancel" {
			if out := t.st.TaskOutput(task.ID); len(out) > 0 && !t.st.UserSaid(t.projectID, in.UserSaid) {
				return fail(fmt.Errorf("%s 已经有%s，取消会丢掉这些。被 bug 或缺的功能挡住时用 action=wait 等修复任务；他明确要取消时，在 user_said 填他最近说的原话", task.ID, strings.Join(out, "、")))
			}
		}
		if in.Action == "wait" {
			return t.waitFor(task, strings.ToUpper(strings.TrimSpace(in.WaitFor)), in.Note)
		}
		if in.Action == "back_to_dev" {
			got, err := t.st.HandBackToDev(task.ID, in.Note)
			if err != nil {
				return fail(err)
			}
			return jsonText(map[string]string{"id": got.ID, "state": got.State}), "交回开发 " + got.ID
		}
		if (in.Action == "retry" || in.Action == "resume") && strings.TrimSpace(in.HotspotOK) == "" {
			if err := t.retroHold(nil, task.ID); err != nil {
				return fail(err)
			}
		}
		if !map[string]bool{"retry": true, "pause": true, "resume": true, "cancel": true}[in.Action] {
			return fail(fmt.Errorf("action 只能是 retry、pause、resume、cancel"))
		}
		if in.Note != "" && (in.Action == "retry" || in.Action == "resume") {
			if err := t.st.NoteForNextRun(task.ID, in.Note); err != nil {
				return fail(err)
			}
		}
		got, err := t.st.TaskActionWithReason(task.ID, in.Action, "pm", in.Note)
		if err != nil {
			return fail(err)
		}
		verb := map[string]string{"retry": "重新排队", "pause": "暂停", "resume": "继续", "cancel": "取消"}[in.Action]
		return jsonText(map[string]string{"id": got.ID, "state": got.State}), verb + " " + got.ID
	case "view_prototype":
		return t.viewPrototype(args)
	case "view_images":
		return t.viewImages(args)
	case "propose_tasks":
		return t.propose(args)
	case "confirm_draft":
		return t.confirm(args)
	case "view_evidence":
		return t.viewEvidence(args)
	case "sign_merge":
		var in struct {
			ID, Verdict, Summary string
			Notes                []struct{ Category, Text, Criterion string }
		}
		json.Unmarshal([]byte(args), &in)
		id := strings.ToUpper(strings.TrimSpace(in.ID))
		if task, err := t.st.Task(id); err != nil || task.ProjectID != t.projectID {
			return fail(fmt.Errorf("没有任务 %s", in.ID))
		}
		switch in.Verdict {
		case "merge":
			if err := t.st.SignMerge(id, in.Summary); err != nil {
				return fail(err)
			}
			return jsonText(map[string]any{"id": id, "merged": "已排进合并，合并后系统会告诉他是你签的字、可以回滚"}), "签字合并了 " + id
		case "back":
			notes := make([]store.RejectNote, 0, len(in.Notes))
			for _, n := range in.Notes {
				note := store.RejectNote{Category: n.Category, Text: n.Text}
				if c := strings.TrimSpace(n.Criterion); c != "" {
					note.Anchor = &store.RejectAnchor{Kind: store.AnchorCriterion, Ref: c}
				}
				notes = append(notes, note)
			}
			if len(notes) == 0 {
				return fail(fmt.Errorf("打回要在 notes 里逐条写哪里不对"))
			}
			if err := t.st.DeclineMerge(id, notes); err != nil {
				return fail(err)
			}
			return jsonText(map[string]any{"id": id, "back": "已按你的意见打回给开发 bot"}), "没签字，把 " + id + " 打回去改了"
		}
		return fail(fmt.Errorf("verdict 只能是 merge 或 back"))
	case "revert_merged":
		var in struct{ ID, Reason string }
		json.Unmarshal([]byte(args), &in)
		id := strings.ToUpper(strings.TrimSpace(in.ID))
		if task, err := t.st.Task(id); err != nil || task.ProjectID != t.projectID {
			return fail(fmt.Errorf("没有任务 %s", in.ID))
		}
		nt, err := t.st.RevertMerged(id, in.Reason)
		if err != nil {
			return fail(err)
		}
		return jsonText(map[string]any{"revertTask": nt.ID}), "建了 " + nt.ID + " 回滚 " + id
	case "review_prototype":
		var in struct {
			ID, Verdict, Summary string
			Notes                []struct{ Category, Text, Criterion string }
		}
		json.Unmarshal([]byte(args), &in)
		notes := make([]store.RejectNote, 0, len(in.Notes))
		for _, n := range in.Notes {
			note := store.RejectNote{Category: n.Category, Text: n.Text}
			if c := strings.TrimSpace(n.Criterion); c != "" {
				note.Anchor = &store.RejectAnchor{Kind: store.AnchorCriterion, Ref: c}
			}
			notes = append(notes, note)
		}
		id := strings.ToUpper(strings.TrimSpace(in.ID))
		if _, err := t.ownTask(id); err != nil {
			return fail(err)
		}
		r, err := t.st.ReviewPrototype(id, in.Verdict, in.Summary, notes)
		if err != nil {
			return fail(err)
		}
		out := map[string]any{"id": id, "verdict": r.Verdict, "notes": len(r.Notes)}
		if r.SentBack {
			out["sentBack"] = true
			out["note"] = "这版他还没看到，已按你的意见直接打回给设计 bot 出下一版"
			return jsonText(out), "按我的意见把 " + id + " 的原型打回去改了"
		}
		return jsonText(out), ""
	case "send_back":
		var in struct {
			ID     string
			Agreed string
			Notes  []struct {
				Category, Text, Criterion string
			}
		}
		json.Unmarshal([]byte(args), &in)
		if strings.TrimSpace(in.Agreed) == "" {
			return fail(fmt.Errorf("打回要等他同意：先简短列出问题、问他要不要打回（可以用 ask_decision），他同意后把他的原话填进 agreed 再调用"))
		}
		notes := make([]store.RejectNote, 0, len(in.Notes))
		for _, n := range in.Notes {
			note := store.RejectNote{Category: n.Category, Text: n.Text}
			if c := strings.TrimSpace(n.Criterion); c != "" {
				note.Anchor = &store.RejectAnchor{Kind: store.AnchorCriterion, Ref: c}
			}
			notes = append(notes, note)
		}
		task, err := t.ownTask(strings.ToUpper(strings.TrimSpace(in.ID)))
		if err != nil {
			return fail(err)
		}
		task, err = t.st.RejectTaskByPM(task.ID, notes)
		if err != nil {
			return fail(err)
		}
		return jsonText(map[string]any{"id": task.ID, "state": task.State, "notes": len(notes)}), fmt.Sprintf("把 %s 打回（%d 条意见）", task.ID, len(notes))
	case "ask_decision":
		var in struct {
			Question, Situation string
			TaskID              string `json:"task_id"`
			Options             []model.Option
			Reversible          bool
		}
		json.Unmarshal([]byte(args), &in)
		if in.TaskID = strings.TrimSpace(in.TaskID); in.TaskID != "" {
			if _, err := t.ownTask(in.TaskID); err != nil {
				return fail(err)
			}
		}
		// The card and its inbox item name no other project's task, by number or by title (T-801).
		refs, err := t.st.ForeignRefs(t.projectID)
		if err != nil {
			return fail(err)
		}
		in.Question, in.Situation = refs.Scrub(in.Question), refs.Scrub(in.Situation)
		for i := range in.Options {
			in.Options[i].Label, in.Options[i].Detail = refs.Scrub(in.Options[i].Label), refs.Scrub(in.Options[i].Detail)
		}
		if in.TaskID = strings.TrimSpace(in.TaskID); in.TaskID != "" {
			if _, err := t.ownTask(in.TaskID); err != nil {
				return fail(err)
			}
		}
		ask := t.st.AskPMDecision
		if in.Reversible {
			ask = func(p, task, q, sit string, opts []model.Option, _ *model.Message) (*model.Decision, error) {
				return t.st.AskPMDecisionReversible(p, task, q, sit, opts)
			}
		}
		d, err := ask(t.projectID, in.TaskID, in.Question, in.Situation, in.Options, nil)
		if err != nil {
			return fail(err)
		}
		return jsonText(map[string]string{"id": d.ID}), "提了一个决策"
	}
	return fail(fmt.Errorf("没有工具 %s", name))
}

// retroHold refuses work on a target that a hotspot retrospective is holding until the person answers.
func (t *tools) retroHold(areas []string, taskID string) error {
	h, err := t.st.RetroHoldFor(t.projectID, areas, taskID)
	if err != nil || h == nil {
		return err
	}
	if h.Stopped {
		return fmt.Errorf("「%s」复盘后他选了先别派了（%s），不要再给这个目标建任务或重跑；他之后在对话里明确说继续时，把原话填进 hotspot_ok", h.Subject, strings.Join(h.Tasks, "、"))
	}
	if h.DecisionID == "" {
		return fmt.Errorf("「%s」反复出问题，正在复盘，复盘后要等他确认才能继续（相关任务 %s）。先别建任务或重跑", h.Subject, strings.Join(h.Tasks, "、"))
	}
	return fmt.Errorf("「%s」反复出问题，已经复盘，正在等他在卡片 %s 上确认是否按新做法继续（相关任务 %s）。先别建任务或重跑；他在对话里明确说继续时，把原话填进 hotspot_ok", h.Subject, h.DecisionID, strings.Join(h.Tasks, "、"))
}

// pickExecutor chooses a named bot or the best enabled bot for a role and task size.
// Drafts and task creation share this choice; an unpinned task may still be reassigned by the pool.
func (t *tools) pickExecutor(want, role, size string) (string, string) {
	if size == "" {
		size = "medium"
	}
	bots, _ := t.st.Bots(t.projectID)
	// Unnamed: prefer an idle bot, then a busy one; a stuck bot (out of quota, failing) comes last.
	rank := map[string]int{"idle": 0, "working": 1, "waiting": 1, "offline": 2, "stuck": 3}
	best, bestRank := -1, 99
	for i, b := range bots {
		takesSize := role == "design" || len(b.Levels) == 0 || slices.Contains(b.Levels, size)
		if b.Role == role && b.Enabled && b.EngineKey != "" && takesSize && (want == "" || b.ID == want || b.Name == want) {
			if want != "" {
				return b.ID, b.Name
			}
			if r := rank[b.Status]; r < bestRank {
				best, bestRank = i, r
			}
		}
	}
	if best >= 0 {
		return bots[best].ID, bots[best].Name
	}
	if want != "" {
		return t.pickExecutor("", role, size)
	}
	return "", ""
}

func (t *tools) pickDev(want string) (string, string) {
	return t.pickExecutor(want, "dev", "medium")
}

// similarOpenTask finds an open task whose title is the same as title, or nearly (one contains the
// other, or most of their character pairs match): PM asked to "redo" something often re-creates it.
func similarOpenTask(tasks []model.Task, title string) *model.Task {
	want := normTitle(title)
	if want == "" {
		return nil
	}
	for i := range tasks {
		t := &tasks[i]
		if t.Kind == "parent" || t.State == "done" || t.State == "canceled" {
			continue
		}
		have := normTitle(t.Title)
		if have == "" {
			continue
		}
		if have == want {
			return t
		}
		short, long := have, want
		if len([]rune(short)) > len([]rune(long)) {
			short, long = long, short
		}
		if len([]rune(short)) >= 6 && strings.Contains(long, short) {
			return t
		}
		if dice(have, want) >= 0.8 {
			return t
		}
	}
	return nil
}

// normTitle keeps letters and digits, lowercased: punctuation and spacing do not make a task different.
func normTitle(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// dice is the Sørensen–Dice coefficient over character pairs.
func dice(a, b string) float64 {
	pairs := func(s string) map[string]int {
		r := []rune(s)
		m := map[string]int{}
		for i := 0; i+1 < len(r); i++ {
			m[string(r[i:i+2])]++
		}
		return m
	}
	pa, pb := pairs(a), pairs(b)
	na, nb, common := 0, 0, 0
	for k, v := range pa {
		na += v
		common += min(v, pb[k])
	}
	for _, v := range pb {
		nb += v
	}
	if na+nb == 0 {
		return 0
	}
	return 2 * float64(common) / float64(na+nb)
}

// sharedDesignScope is what one design task covers when several dev tasks share it: every task's title,
// brief and criteria, so the design bot designs them together, once.
func sharedDesignScope(members []int, get func(int) (title, brief string, criteria []string, designTitle string)) *store.DesignScope {
	var titles []string
	var name string
	var b strings.Builder
	b.WriteString("这一个设计任务覆盖下面几个开发任务。它们属于同一次改动，要一起设计、共用同一套布局和样式，一次交付；确认后这几个开发任务按这份设计分别实现。\n")
	seen := map[string]bool{}
	var crit []model.Criterion
	for n, j := range members {
		title, brief, criteria, dt := get(j)
		titles = append(titles, title)
		if name == "" {
			name = strings.TrimSpace(dt)
		}
		fmt.Fprintf(&b, "\n### %d. %s\n", n+1, title)
		if brief = strings.TrimSpace(brief); brief != "" {
			b.WriteString(brief + "\n")
		}
		for _, c := range criteria {
			c = strings.TrimSpace(c)
			if c == "" || seen[c] {
				continue
			}
			seen[c] = true
			crit = append(crit, model.Criterion{Text: c})
		}
	}
	if name == "" {
		name = strings.Join(titles, "、")
	}
	if r := []rune(name); len(r) > 60 {
		name = string(r[:60]) + "…"
	}
	if len(crit) > 30 {
		crit = crit[:30]
	}
	return &store.DesignScope{Title: name, Brief: b.String(), Criteria: crit}
}

// recentImages are the images in the person's recent messages of the conversation PM is answering
// (newest first), which PM sees as「图片 N 张（编号 …）」.
func (t *tools) recentImages() []string {
	if t.sourceMsg == "" {
		return nil
	}
	conv := t.st.MessageConversation(t.sourceMsg)
	if conv == "" {
		return nil
	}
	recent, _ := t.st.RecentMessages(conv, RecentMessages)
	var out []string
	for i := len(recent) - 1; i >= 0 && len(out) < store.MaxTaskImages; i-- {
		if m := recent[i]; m.Author == "user" {
			for _, id := range store.ImageIDs(m.Body) {
				if len(out) < store.MaxTaskImages && !slices.Contains(out, id) {
					out = append(out, id)
				}
			}
		}
	}
	return out
}

// pickImages: the images PM named for a task, or (when it named none) the recent ones.
func pickImages(named *[]string, recent []string) []string {
	if named != nil {
		return *named
	}
	return recent
}

// needsSplit refuses large tasks: one dev session that writes thousands of lines rereads its whole,
// ever-growing context on every turn, and is the most expensive thing a bot does (T-167: one 70-minute
// run, 17M input tokens). Large work goes in as several medium or small tasks with deps, unless PM
// says why it cannot be split.
func needsSplit(n int, get func(int) (title, size, reason string)) error {
	var large []string
	for i := range n {
		title, size, reason := get(i)
		if strings.TrimSpace(size) == "large" && strings.TrimSpace(reason) == "" {
			large = append(large, "「"+title+"」")
		}
	}
	if len(large) == 0 {
		return nil
	}
	return fmt.Errorf("%s 的工作量是 large，一次开发做不完，消耗也最大，没有建。把它拆成几个 medium 或 small 的任务，按层次分开（比如存储和接口、引擎、界面），只有后一个真要用前一个的产出时才写 deps，约定好接口的可以同时做，放进同一次 create_tasks；他指定了 bot 就给每个子任务都填上。确实拆不开时，在这个任务上填 no_split_reason 说明原因", strings.Join(large, "、"))
}

// DispatchQuestion: the question is about the queue or dispatch itself (nothing starts, slots, workers),
// which PM looks into directly instead of queueing an investigation that needs dispatch to run.
func DispatchQuestion(q string) bool {
	q = strings.ToLower(q)
	for _, k := range []string{"派工", "队列不动", "队列卡", "排队不动", "一直 ready", "一直ready", "一直在排队", "一直排队", "没派出去", "派不出去", "领不到任务",
		"槽位", "worker", "调度", "没在跑", "不开始", "不跑了", "没人干活", "/next"} {
		if strings.Contains(q, k) {
			return true
		}
	}
	return false
}

// ownTask is a task of PM's own project. Another project's task, or one of unknown owner, does not exist
// for this PM: it can neither read nor change it (T-800).
func (t *tools) ownTask(id string) (*model.Task, error) {
	task, err := t.st.Task(id)
	if err != nil || task.ProjectID != t.projectID {
		return nil, fmt.Errorf("没有任务 %s", id)
	}
	return task, nil
}

// taskDetail is one task as get_task shows it, with its latest runs so a second lookup is rarely needed.
func (t *tools) taskDetail(id string) (map[string]any, error) {
	task, err := t.st.Task(id)
	if err != nil || task.ProjectID != t.projectID {
		return nil, fmt.Errorf("没有任务 %s", id)
	}
	res := map[string]any{"id": task.ID, "title": task.Title, "state": task.State, "priority": task.Priority, "size": task.Size, "labels": task.Labels, "criteria": task.Criteria, "checks": task.Checks, "reworkCount": task.ReworkCount, "lastReport": truncate(task.LastReport, 600), "summary": task.Summary}
	if v, err := t.st.LatestVerification(task.ID); err == nil && v != nil {
		var failed []flow.CheckResult
		for _, check := range v.Checks {
			switch check.Status {
			case "fail", "error", "baseline_fail":
				failed = append(failed, check)
			}
		}
		if len(failed) > 0 {
			res["failedChecks"], res["verificationRunId"] = failed, v.RunID
		}
	}
	if task.QueuePos > 0 {
		res["queue"] = task.QueuePos
	}
	if task.Waiting != "" {
		res["waiting"] = task.Waiting
	}
	if task.ParkedReason != "" {
		res["parkedReason"] = task.ParkedReason
	}
	if u, err := t.st.TaskUsage(task.ID); err == nil && u.Runs > 0 {
		res["usage"] = u
	}
	if runs, err := t.st.Runs(task.ID); err == nil && len(runs) > 0 {
		var recent []string
		for i, r := range runs {
			if i == 4 {
				break
			}
			recent = append(recent, fmt.Sprintf("%s %s %s：%s", r.ID, r.Kind, r.State, truncate(r.Summary, 120)))
		}
		res["recentRuns"] = recent
	}
	return res, nil
}

// waitFor makes a task wait for another (a fix for the bug that blocks it) and carry on with its current
// step once that is done: the dependency holds the queued step back, nothing it made is lost.
func (t *tools) waitFor(task *model.Task, fix, note string) (string, string) {
	fail := func(err error) (string, string) { return jsonText(map[string]string{"error": err.Error()}), "" }
	if fix == "" || fix == task.ID {
		return fail(fmt.Errorf("wait 要在 wait_for 填另一个任务的编号"))
	}
	if other, err := t.st.Task(fix); err != nil || other.ProjectID != t.projectID {
		return fail(fmt.Errorf("没有任务 %s", fix))
	}
	if !slices.Contains(task.Deps, fix) {
		if err := t.st.SetDeps(task.ID, append(slices.Clone(task.Deps), fix)); err != nil {
			return fail(err)
		}
	}
	if note != "" {
		if err := t.st.NoteForNextRun(task.ID, note); err != nil {
			return fail(err)
		}
	}
	if task.State == "parked" || task.State == "paused" {
		action := map[string]string{"parked": "retry", "paused": "resume"}[task.State]
		if _, err := t.st.TaskActionWithReason(task.ID, action, "pm", note); err != nil {
			return fail(err)
		}
	}
	got, _ := t.st.Task(task.ID)
	state := task.State
	if got != nil {
		state = got.State
	}
	return jsonText(map[string]string{"id": task.ID, "waitFor": fix, "state": state}), task.ID + " 等 " + fix + " 完成后接着做"
}
