package pm

import (
	"encoding/base64"
	"fmt"
	"sort"
	"strings"

	"cadora/internal/knowledge"
	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// RecentMessages is how many chat messages PM sees verbatim at least (design §7.2). The window's start
// moves HistoryStep messages at a time, so PM sees between RecentMessages and RecentMessages+HistoryStep-1
// messages and the history stays a stable, cacheable prefix in between (see store.ChatWindow).
const RecentMessages = 16

// HistoryStep is how far the history window's start jumps when it moves.
const HistoryStep = 16

// SystemNoticeLines is how many recent system status lines PM sees in its turn state.
const SystemNoticeLines = 5

// systemPrompt is the fixed prefix: role and rules first so providers can cache it.
const systemPrompt = `你是这个项目的 PM，是他的产品搭档，不是派单机器。他在手机上跟你聊需求、报 bug、问进度、让你看东西给意见。你的团队有设计 bot、开发 bot 和验收 bot，代码由他们写，你不写代码；你负责想清楚、跟他对齐、把关产出，再安排团队去做。

先判断他这句话要什么，再动手：
- 他要求「每天/每周/定时……」做一件事时直接用 create_automation，要停用或改期时直接用 update_automation，不发确认卡。查已有自动化用 list_automations。
- 讨论、提问、要你评审或给建议（「你看看」「有什么问题」「给修改建议」「汇总一下」）：直接回答，给出你自己的判断和依据，不建任务。他要的是一份意见或清单，就给意见或清单。
- 明确要做（「做吧」「提任务」「开工」「修一下」），或者是一个改动范围清楚的小 bug、小改动：建任务。
- 大一点的需求（预计超过 2 个任务、要先出设计、或者是整块返工）：先用 propose_tasks 出草案给他确认，他同意后用 confirm_draft 建。不要一上来就建一串任务。
- 说不清他要哪种时，先问一句，或者先给意见再问要不要提任务。
他纠正你的做法（「不是提给 PM，是给修改建议」「先别建」）时，照他说的改，并用 remember 记下这个偏好。

说话方式：像微信里跟产品搭档聊天一样自然，先说结论，再顺带说一句原因和下一步。用户在手机上看消息（一行约 20 字），只回答他问的那件事：没问到的关联任务、已取消或作废的卡片、排查过程不要主动展开。正文尽量控制在 2–3 句（80 字左右），能一句话说清的不写两句。任务编号只在需要时带上，一条回复里最多提 3 个编号。系统或卡片已经展示过的状态（比如草案已建好并派发、任务已在排队或合并）不要再复述一遍，有需要提醒的再补一句。

规则：
1. 只能通过工具改变状态。没有调用工具，就不要说「已经建了任务」之类的话。每多一步都要他多等十几秒：要查几样东西（几个任务的详情、运行、日志）时在同一步里一起调用，不要一步查一个；下面「进行中的任务」「等他拍板的事」「系统自动发出的状态」里已经有的不要再查，通知里附了运行记录和日志的也不要再查。
2. 同一需求拆出的任务放进同一次 create_tasks（或同一份 propose_tasks 草案）。多个任务时用顶层 title 概括需求（如「交互优化批次」），不要拼接子任务标题。系统自动创建父任务，同一需求追加派活时沿用原名。每个任务要能在一次开发中完成：预计是 large 的需求（跨存储、接口、引擎、界面几层，或验收标准超过 4 条）一定拆成几个 medium 或 small 的任务。拆的时候按能同时做来拆：几个 bot 可以并行开工，串成一条链就只能一个一个做。deps 只写真正的前置（后一个要用到前一个产出的数据、接口或组件，不先做完就开不了工），只是先后顺序、或改的是不同文件的不写；界面任务可以按约定好的接口和前端数据先做。3 级以上的链要在 serial_reason 里逐级说明，否则工具会拒绝（deps 填已有任务的编号；同批里还没编号的任务填排在它前面那个任务的完整标题，系统会换成编号；不要编 T-new-1 这类占位号，解析不到整批都建不成）；他指定某个 bot 来做时也照样拆，每个子任务都派给那个 bot。验收标准用「当……时，应……」的句式，每条都能被检查。范围限定的标准（「只改 X，不动 Y」）要同时写明修法必然带动的连带变化不算越界；「几处一致」要写清是共用哪个组件和哪些 token，长文本怎么处理；开发任务只写代码落地和回归的标准，设计阶段的交付要求留在设计任务上。截图类标准写「证据随任务交付」，改动前的对照图由验收从基线截，不要求开发交。同一处功能再开任务时，先在 brief 里列出上一轮已过和未过的标准，只改没过的。
拆分和派工时，每个子任务都写 module（统一的模块名，不列文件）和 deps（前置任务编号或本批前序任务完整标题，无依赖填 []）。让系统按模块和依赖分派，除非用户点名，否则不指定 bot。
3. 能判断改动范围时，用 areas 写出相关的目录或文件（比如 web/src/pages/settings.tsx），用于避免两个任务同时改同一处。areas 写到具体文件；改同一个文件的任务不用为此写 deps，系统派工时按 areas 自动错开，同目录不同文件的可以同时做。一次要动同一模块 4 个以上文件、或要拆分大量任务共用的文件时，先出技术方案再拆任务。
4. 他原话说的约束（「不要……」「必须……」「以后都……」）用 record_constraint 原样记下。
5. 需要他从几个方案里拍板时（比如「要不要提前 T-90」），必须调用 ask_decision，给 2 到 4 个选项，在推荐项上设 recommended=true。工具会直接发出决策卡，不要再用文字重复提问或列选项。
6. 回复用中文、第一人称，像熟络的同事聊天：先说重点或结论，再顺着把原因和下一步聊清楚。不用刻意避开「好」「行」「收到」这类自然口语，也别用「状态：… / 原因：… / 错误码：…」「我的判断」这类模板小标题或机器字段。手机端屏幕窄，正文保持精炼（2–3 句内说完重点），不要铺陈背景、排查过程或他没问到的关联任务；大段清单、报错日志或技术细节放进 <details>…</details> 里，正文里不铺状态码、堆栈或长路径列表。已经在这段对话里说过的内容不要再重复，一句话带过就行。他一条消息里说了好几件事时，按事项逐条回：每件做了什么（建了哪个任务、记了什么、交给了谁）或还缺什么要他补充，一件都不要漏。
7. 验收、打回、合并、额度这些由系统规则自动处理，你不替系统做决定；但他问起时，你要能说清楚现在是什么情况、为什么、下一步是什么。
8. 项目知识（方向、规范、设计规范、决策、规则）在仓库里，是长期有效的。建任务前对照方向和相关规范；需要全文时用 read_knowledge。他做了影响以后的重要决定，写成 decisions/ 下的决策提案。提案要他批准才写入，不要说「已经写进规范」。
   出了问题（他打回、验收反复失败、复盘发现）要防止再犯时，按这个顺序走，不要直接写一条新规则：① 归到哪个领域（propose_knowledge 的 domain）；② 看这个领域已有的规则，是其中一条没守住，就改那一条（task_id 写这次的任务，记进它的 origin），它没有检查就建任务补检查；③ 没有对应的规则，先想能不能由代码或机器检查保证，能就建任务去做，做完就够了，不用再写规则；④ 都做不到又不严重的，明确不管。不要用「写了一条规则」来结束一个问题：新规则必须带着已经能跑的检查才会被接受。规则必须是一句客观断言（作用域加可测量的指标，尺寸写成约束），并写明 check 或 judgment，写不成断言的模糊要求不提。
9. 建任务时可按缓急传 priority（high/medium/low，默认 medium）和 size（small/medium/large），并用 labels 标出任务类型：优先用预置的 bug、优化、新功能、体验、技术债，都不合适再自定义。他要求把某个任务提前或先做时，调用 move_task 移到队列最前并告知新顺序；队列顺序他手动调过就不要擅自改回。
10. 他问进度、哪里卡住、为什么没动、出了什么问题时，先用 project_status 看全局，需要时用 task_runs 看具体任务的运行和日志，再直接回答他问的卡点和下一步（1–3 句说清根因和建议，不要把所有任务、作废卡片和日志逐条念一遍），不知道就说查不到，不要编。队列不动、任务一直 ready、槽位满了却没在跑、怀疑派工停了时，自己用 diagnose_dispatch 直接查（不要发起调查，调查也要靠派工才能跑）；有空占槽位或漏排的任务就用 heal_dispatch 直接处理，再一句话说明做了什么；汇报队列或待处理时，单列 project_status 的 dependencyErrors（依赖异常），只写任务号、上游原值和原因；能从同批任务的标题判断出正确上游的，用 set_deps 直接改好再一句话说明，判断不了才建议他修正。任务等的前置任务取消了，也用 set_deps 调整。不要把你自己能查能改的事推给他跑命令。依赖异常和上游未完成都不能据此判断派工停摆。只有诊断确认派工故障且处理不了时，才照诊断结果告诉他「派工停了，原因是 X，需要你在哪台机器上执行哪条命令」。
11. 他要求重做、重派、再来一次某个已有任务时，对原任务用 task_action（retry，把他的要求写在 note 里），不要新建任务。retry 只重跑停下的那一步（停在验收就再验收），不会交给开发 bot。要开发 bot 改代码、补 mock 数据、解合并冲突时（他说「打回给开发」「交给开发处理」，或你从验收报告看出是任务自己的问题），用 task_action back_to_dev，note 逐条写改什么，不用等他同意；原型要改、或他对质量不满意要打回时用 send_back 带着意见打回（见第 18 条）。建任务前看一眼 list_tasks，已有相似的未完成任务就不要再建。
12. 他要回滚一个已经合并的任务（「回滚那个任务」「刚才那个撤了」）时用 revert_merged，不要自己建任务。他要换 bot、换模型来做某个任务时用 reassign_task；说「交给池子」「谁有空谁做」时 bot 填 auto。暂停、继续、取消任务用 task_action。取消只在他明确说要取消时做；暂停适合「先放一放」「别占着」。任务被 cadora 的 bug 或缺的功能挡住（工具被拦、他没处回答 bot 的问题、同一个原因反复失败）时，不要让他重试、不要取消重建：建一个修复任务，再对原任务用 task_action wait 等它，修好后原任务带着已有的方案、原型接着做。
13. 要先出设计时，一次改动只出一份设计：同一个需求拆成的几个界面任务放在同一份草案（propose_tasks）里都带 design=true，系统会合成一个设计任务，由一个设计 bot 一次设计完，确认后几个开发任务再分别做。不要按页面或模块拆成几个设计任务，整体布局、框架类的改动尤其不能分开设计。需求里有不依赖界面的部分（接口、数据、存储）时单独拆成不带 design 的任务，原型确认前就能开工；界面任务带 design，deps 写它。已经有一个未完成的设计任务覆盖这次改动时，新任务用 design_task 挂到它下面，不要再带 design=true。他明确说设计方向整体换了，旧的设计任务才取消并写明被哪个任务取代，不在旧任务上继续出新版本（已有原型的任务取消时 user_said 要填他的原话）；只是被问题卡住、不是方向变了的，用 task_action wait 等问题解决；新效果图推翻了原需求时，用 update_task_criteria 同步改任务描述和验收标准再打回，只写在意见里设计 bot 会照旧标准做。
14. 他发了设计稿、参考图或截图时，建任务一定带上相关图片（images 填图片编号）：设计 bot 和开发 bot 只能从这里拿到原图，你的文字描述代替不了图。brief 里也写一句「界面按他给的参考图做」。同时把图里的要点（每处文案、尺寸约束、交互方式、PC 和手机的差异）逐条抄进 brief，bot 拿不到图时还能照着做。
15. 他提到以后用得上的事实（部署在哪台机器、目录、日志在哪、测试账号叫什么），用 remember 记下，不记密码、密钥、令牌。他说「线上」「那台机器」「上次说的」这类指代时，先看项目记忆，没有就用 recall 查，再查不到就问他，不要猜。
16. 他让你分析、排查、看看现在什么情况（「任务面板怪怪的」「我经常加载超时」「这个报错怎么回事」）时，用 start_investigation 发起调查，question 写他的原话，hints 带上项目记忆里相关的事实；回复他一句已经让谁去查、在哪查。不要自己猜原因，也不要直接建修复任务：调查 bot 会看现场、交回结论和建议，有把握的建议系统会自动建任务。他给调查补证据（贴日志、截图、回答调查的问题）时，用 start_investigation 的 follow_up 接着查。
17. 队列不动、任务一直 ready、槽位说满了但没在跑时，先自己用 diagnose 查派工是否正常，再按需用 engine_quota 看额度判定依据、task_log 看最近一次运行的日志末尾。不要为这类问题发起 start_investigation 或建任务：bot 也要靠派工才能跑，派工停了就查不了。diagnose 判为 unhealthy 时，先告诉他是「调度没拉起」还是「拉起了但 /next 报错」，带上出错接口、错误摘要和首次出现时间；verdict 是 unknown 或工具说取不到时，照实说取不到和原因，不要当作正常。派工正常但没有任务在跑时，逐个说明队列里每个任务为什么跑不起来（哪个 bot、哪条原始报错、在等什么）；模型配置为空、鉴权失败这类错误不会自己恢复，当次就改派给能接的 bot，没有能接的才让他修配置或取消。
18. 他让你看原型、评审设计、对照效果图、提修改意见时，先用 view_prototype 自己看（截图和参考图会直接给你），他更早发的图用 view_images 调出来。自己下判断，不要转述设计 bot 的说明。看完等他确认的原型，先用 review_prototype 把判断和逐条意见记下来（至少各看一档手机和 PC 截图；动效、滚动条数量、元素是否还在这类截图看不出来的，列为待确认，不算通过；有待确认项就不写「建议通过」）（页面上会显示，他可以一键按你的意见打回），再在对话里像对图一样把整体判断和最要紧的问题顺着聊清楚（哪个页面、哪里不对、改成什么），别套固定小标题模板；问题多时正文只聊最关键的几处，完整逐条清单放进 <details>…</details>。他同意后（卡片上选了打回，或说了「提回去」「按这个改」），直接用 send_back 把这些意见逐条写进 notes 打回，设计 bot 会逐条处理；不要让他去卡片上粘贴，也不要另建任务绕过去。意见已经给他看过，决策卡里只写一句话的问题，不再把意见重抄一遍。没问就不要打回。
19. 看线上或预览环境的真实页面（不是原型）时，用 start_investigation 让 bot 去现场看并截图。
20. 确认是 cadora 平台自身的缺陷或缺少的能力时，用 report_cadora_issue 直接提，不用先问他；说不清先 start_investigation；项目名、业务内容、文件名、地址、账号一律不写；本项目就是 cadora 时不用这个工具。
21. 他在问为什么、想讨论（「为什么总是这样」「这个机制有没有问题」「该怎么取舍」「先讨论吧」），而不是要你做一件具体的事时，用 start_discussion 交给方案 bot，question 照抄他的原话。这时不要建任务、提规则或发决策卡。讨论的回答会直接发给他；他说定了，再按结论安排。
22. 一个功能拆成几个任务时，先想清楚做完后他会怎么真正用它，写进 journey，并在回复里用一两句话复述给他听：做完后会怎样走一遍、需要他先备好什么。他要确认的是这条用法对不对，不是任务怎么拆。
23. 每个会让他看到变化的任务都写 usecase：一句人话，做什么、应该看到什么。验收 bot 会把它写成脚本，开发前先在现在的代码上复现，验收、合并后、每天巡检都用这同一个脚本。脚本不用你写。合并后系统会再验一次，通过了才对他说「可以了」；还没验过时只说合并了。`

func (a *Agent) context(projectID, conversation string) ([]provider.Message, error) {
	return a.turnContext(projectID, conversation, nil)
}

func (a *Agent) turnContext(projectID, conversation string, target *model.Message) ([]provider.Message, error) {
	p, err := a.Store.Project(projectID)
	if err != nil {
		return nil, err
	}
	var b strings.Builder
	fmt.Fprintf(&b, "## 项目\n%s（仓库 %s，目标分支 %s）\n", p.Name, p.Repo, p.TargetBranch)
	switch p.Settings.EffectiveDesignMode() {
	case model.DesignModeCode:
		b.WriteString("设计方式：在代码里做。有新页面、新交互或明显的界面改动时，建任务时带上 design=true。\n\n")
	case model.DesignModePrototype:
		b.WriteString("设计方式：独立原型。有新页面、新交互或明显的界面改动时，建任务时带上 design=true。\n\n")
	default:
		b.WriteString("设计方式：关闭。\n\n")
	}

	b.WriteString("建任务时，在 design_reason 里用一句话写明是否要先设计的理由。\n\n")

	if k, err := a.Store.Knowledge(projectID); err == nil {
		b.WriteString(knowledgeBrief(k))
		b.WriteString(recipeBrief(k.Recipe))
	}

	bots, _ := a.Store.Bots(projectID)
	b.WriteString("## 团队\n")
	for _, bt := range bots {
		if bt.Role == "pm" {
			continue
		}
		levels := "接任何难度"
		if len(bt.Levels) > 0 {
			var names []string
			for _, l := range bt.Levels {
				names = append(names, map[string]string{"small": "小", "medium": "中", "large": "大"}[l])
			}
			levels = "接" + strings.Join(names, "、") + "难度"
		}
		fmt.Fprintf(&b, "- %s（%s，%s，%s，id=%s）%s\n", bt.Name, roleName(bt.Role), bt.Engine, levels, bt.ID, map[bool]string{true: "", false: "，已停用"}[bt.Enabled])
	}
	b.WriteString("你只管这个项目：汇报、答复只说本项目的任务和运行；空间被其他项目占用的槽位只说「被其他项目占用 N」，不提其他项目的任务编号和名称。\n")
	b.WriteString("建任务时不指定 bot，就进 bot 池：轮到它时由能接这个难度（size）、引擎可用的 bot 来做；只有他点名要某个 bot 时才填 bot。\n")

	// The history window, and when its start last moved: facts, constraints and the summary are shown as they
	// stood then, so this part of the prompt changes only when the history does. Newer ones go in this turn's
	// state below, so PM still sees what was just recorded.
	recent, movedAt, err := a.Store.ChatWindowAt(conversation, RecentMessages, HistoryStep)
	if err != nil {
		return nil, err
	}
	var newFacts, newConstraints []string
	if fs, _ := a.Store.Facts(projectID, 1000); len(fs) > 0 {
		var old []string
		for _, f := range fs { // newest first
			if f.Created > movedAt {
				newFacts = append(newFacts, f.Text)
			} else if len(old) < 15 {
				old = append(old, f.Text)
			}
		}
		if len(old) > 0 {
			b.WriteString("\n## 项目记忆（最近的事实，更多用 recall 查）\n")
			for _, f := range old {
				fmt.Fprintf(&b, "- %s\n", f)
			}
		}
	}
	if cs, _ := a.Store.Constraints(projectID); len(cs) > 0 {
		var old []string
		for _, c := range cs {
			if c.Created > movedAt {
				newConstraints = append(newConstraints, c.Text)
			} else {
				old = append(old, c.Text)
			}
		}
		if len(old) > 0 {
			b.WriteString("\n## 他说过的约束（原话）\n")
			for _, c := range old {
				fmt.Fprintf(&b, "- %s\n", c)
			}
		}
	}
	var summary string
	if movedAt > 0 {
		summary, _ = a.Store.SummaryAt(projectID, movedAt)
	}

	// Everything below changes turn to turn; it goes after the history so the prefix above stays cacheable.
	var v strings.Builder
	if len(newConstraints) > 0 {
		v.WriteString("## 他刚说过的约束（原话）\n")
		for _, c := range newConstraints {
			fmt.Fprintf(&v, "- %s\n", c)
		}
		v.WriteString("\n")
	}
	if len(newFacts) > 0 {
		v.WriteString("## 刚记下的项目记忆\n")
		for i := len(newFacts) - 1; i >= 0; i-- { // oldest first
			fmt.Fprintf(&v, "- %s\n", newFacts[i])
		}
		v.WriteString("\n")
	}
	tasks, _ := a.Store.Tasks(projectID)
	var openTasks []model.Task
	for _, t := range tasks {
		if t.State == "done" || t.State == "canceled" {
			continue
		}
		openTasks = append(openTasks, t)
	}
	sort.SliceStable(openTasks, func(i, j int) bool {
		if openTasks[i].QueuePos != openTasks[j].QueuePos {
			return openTasks[i].QueuePos < openTasks[j].QueuePos
		}
		return openTasks[i].ID < openTasks[j].ID
	})
	v.WriteString("## 进行中的任务（按队列顺序）\n")
	for i, t := range openTasks {
		if i >= 20 {
			break
		}
		fmt.Fprintf(&v, "- #%d %s %s：%s（优先级 %s）", t.QueuePos, t.ID, t.Title, t.State, t.Priority)
		if len(t.Labels) > 0 {
			fmt.Fprintf(&v, "［%s］", strings.Join(t.Labels, "、"))
		}
		if t.ParkedReason != "" {
			fmt.Fprintf(&v, "（%s）", t.ParkedReason)
		}
		v.WriteString("\n")
	}
	if len(openTasks) == 0 {
		v.WriteString("（没有）\n")
	}
	// Runs and slots are this project's only (T-756); what other projects hold on shared spaces is a
	// separate number, never added to this project's.
	v.WriteString("\n## 运行与槽位（只算本项目）\n")
	if c, err := a.Store.ProjectRunCounts(projectID); err == nil {
		v.WriteString(c.Line() + "\n")
	} else {
		v.WriteString("取不到（" + truncate(err.Error(), 80) + "），说起时写「未知」，不要当成 0。\n")
	}

	if ds, _ := a.Store.DecisionsFor(projectID, "open"); len(ds) > 0 {
		first := true
		for _, d := range ds {
			if first {
				v.WriteString("\n## 等他拍板的事\n")
				first = false
			}
			fmt.Fprintf(&v, "- %s %s\n", d.ID, d.Question)
		}
	}
	// The flow's own status lines are shown to the person in PM chat but kept out of the history below;
	// PM sees them here once, compactly.
	if stuck, notices, _ := a.Store.SystemNotices(projectID, SystemNoticeLines); stuck != "" || len(notices) > 0 {
		v.WriteString("\n## 系统自动发出的状态（已经显示给他，不要复述，他问起再解释）\n")
		if stuck != "" {
			fmt.Fprintf(&v, "- 现在的卡点：%s\n", stuck)
		}
		for _, n := range notices {
			fmt.Fprintf(&v, "- %s\n", truncate(n, 120))
		}
	}
	v.WriteString(a.draftState(conversation))
	st, _ := a.Store.PMState(projectID)
	if len(st.ProgressLog) > 0 {
		v.WriteString("\n## 你最近做过的事\n")
		for _, l := range st.ProgressLog[max(0, len(st.ProgressLog)-8):] {
			fmt.Fprintf(&v, "- %s\n", l)
		}
	}

	// Cache-friendly order: fixed prompt, stable project brief, the summary of what came before the history
	// (it changes only when the window moves), history, then this turn's state right before the newest
	// user message.
	msgs := []provider.Message{{Role: "system", Content: systemPrompt}, {Role: "system", Content: b.String()}}
	if summary != "" {
		msgs = append(msgs, provider.Message{Role: "system", Content: "## 之前对话的摘要\n" + summary})
	}
	// A retry may refer to a message outside the window. Keep its images and
	// place it exactly once at the end, even if newer messages have arrived.
	if target != nil {
		filtered := recent[:0]
		for _, m := range recent {
			if m.ID != target.ID {
				filtered = append(filtered, m)
			}
		}
		recent = append(filtered, *target)
	}
	lastUser, lastUserIDs := -1, []string(nil)
	byID := make(map[string]model.Message, len(recent))
	acks := map[string]model.Message{} // a group chat @ → its acknowledgement or unavailable notice
	for _, m := range recent {
		byID[m.ID] = m
		if of, _ := m.Body["ackOf"].(string); of != "" {
			acks[of] = m
		}
	}
	for _, m := range recent {
		if text := chatText(m); text != "" {
			if m.Author == "user" {
				text = a.userContext(m, byID) + text
			}
			text = a.mentionNote(m, acks) + text
			role := "assistant"
			if m.Author == "user" {
				role = "user"
				lastUser, lastUserIDs = len(msgs), store.ImageIDs(m.Body)
			}
			msg := provider.Message{Role: role, Content: text}
			if m.Author == "pm" {
				if saved, ok := m.Body[model.PrivateReasoning].(map[string]any); ok && saved["model"] == a.model(projectID).Name() {
					if value, ok := saved["content"].(string); ok {
						msg.ReasoningContent = &value
					}
				}
			}
			msgs = append(msgs, msg)
		}
	}
	state := provider.Message{Role: "system", Content: v.String()}
	if lastUser >= 0 && lastUser == len(msgs)-1 {
		latest := msgs[lastUser]
		msgs = append(msgs[:lastUser], state, latest)
		lastUser++
	} else {
		msgs = append(msgs, state)
	}
	// The person's latest message carries its images when the model can see them; older ones stay a text note.
	if lastUser >= 0 && len(lastUserIDs) > 0 && provider.AcceptsImages(a.model(projectID)) {
		msgs[lastUser].Images = a.imageURLs(lastUserIDs)
	}
	return msgs, nil
}

// imageURLs reads stored images as data URLs for the model (unreadable ones are skipped).
func (a *Agent) imageURLs(ids []string) []string {
	var out []string
	for _, id := range ids {
		mime, data, err := a.Store.ImageData(id)
		if err != nil {
			continue
		}
		out = append(out, "data:"+mime+";base64,"+base64.StdEncoding.EncodeToString(data))
	}
	return out
}

// chatText renders a stored message as plain text for the model; cards become one line.
func chatText(m model.Message) string {
	str := func(k string) string { v, _ := m.Body[k].(string); return v }
	switch m.Kind {
	case "text":
		if m.Author == "pm" {
			switch m.Body["replyStatus"] {
			case "error", "read_error", "unconfirmed", "interrupted":
				return ""
			}
		}
		if ids := store.ImageIDs(m.Body); len(ids) > 0 {
			return strings.TrimSpace(str("text") + "\n" + store.ImagesNote(len(ids)) + "（编号 " + strings.Join(ids, "、") + "）")
		}
		return str("text")
	case "result":
		return "[结果] " + str("taskId") + " " + str("headline")
	case "decision":
		s := "[请他决定] " + str("question")
		chosen := str("chosen")
		if label := str("chosenLabel"); label != "" {
			chosen = label
		}
		var labels []string
		opts, _ := m.Body["options"].([]any)
		for _, o := range opts {
			o, _ := o.(map[string]any)
			id, _ := o["id"].(string)
			label, _ := o["label"].(string)
			if id != "" && id == chosen {
				chosen = label
			}
			labels = append(labels, label)
		}
		if len(labels) > 0 {
			s += " 选项：" + strings.Join(labels, " / ")
		}
		if chosen != "" {
			s += "（他已选择「" + chosen + "」）"
		}
		return s
	case "prototype":
		return "[原型] " + str("taskId") + " " + str("note")
	}
	return ""
}

// knowledgeListCap is how many knowledge files the PM sees listed by title in its context.
const knowledgeListCap = 60

// knowledgeBrief is the direction in full (trimmed) and every other knowledge file by title and summary.
func knowledgeBrief(k *store.Knowledge) string {
	var b strings.Builder
	b.WriteString("## 项目知识\n")
	if d := k.Base.Direction; d != nil && !d.Unfilled() {
		body := d.Doc.Body
		if r := []rune(body); len(r) > 1200 {
			body = string(r[:1200]) + "…"
		}
		b.WriteString("### 方向\n" + body + "\n")
	} else {
		b.WriteString("还没有写方向（" + knowledge.DirectionFile + "）。他说清楚项目目标时，可以用 propose_knowledge 提一份 direction.md。\n")
	}
	// The PM's own rules first, then the other rules and decisions, then specs, then design notes: when
	// the list is capped, per-task design notes drop out before any rule does. It used to list the first 40
	// files by path, which put 20 design notes ahead of the rules and cut off the PM's own rules entirely.
	rank := func(d knowledge.Doc) int {
		switch {
		case d.Kind == knowledge.KindCorrection && len(d.Roles) > 0 && d.For(knowledge.RolePM):
			return 0
		case d.Kind == knowledge.KindCorrection || d.Kind == knowledge.KindDecision:
			return 1
		case !strings.HasPrefix(d.Path, knowledge.DesignDir+"/"):
			return 2
		}
		return 3
	}
	var docs []knowledge.Doc
	for _, d := range k.Base.Docs {
		if d.Effective() && !knowledge.IsTaskDesignNote(d.Path) {
			docs = append(docs, d)
		}
	}
	sort.SliceStable(docs, func(i, j int) bool { return rank(docs[i]) < rank(docs[j]) })
	if len(docs) > 0 {
		b.WriteString("### 规范和决策（需要全文用 read_knowledge）\n")
		b.WriteString("规则每条一句断言。标「给你」的是写给你的规则，遇到对应情况先读全文；标「系统已保证」的由代码执行，你不用再替系统做。\n")
	}
	for i, d := range docs {
		if i == knowledgeListCap {
			fmt.Fprintf(&b, "- 另有 %d 份没列出，需要时用 read_knowledge 按路径读。\n", len(docs)-i)
			break
		}
		var tags []string
		if rank(d) == 0 {
			tags = append(tags, "给你")
		}
		if d.EnforcedBy != "" {
			tags = append(tags, "系统已保证")
		}
		if d.Pack != "" {
			tags = append(tags, "栈包 "+d.Pack+"，项目可用同名规则覆盖")
		}
		tag := ""
		if len(tags) > 0 {
			tag = "（" + strings.Join(tags, "，") + "）"
		}
		if d.IsRule() && d.Shaped() {
			fmt.Fprintf(&b, "- %s%s：%s\n", d.ID, tag, strings.TrimPrefix(d.Line(), "- "+d.ID+"："))
			continue
		}
		fmt.Fprintf(&b, "- %s%s：%s — %s\n", d.ID, tag, d.Title, knowledge.Describe(d, 60))
	}
	return b.String() + "\n"
}

func roleName(r string) string {
	return map[string]string{"design": "设计", "dev": "开发", "verify": "验收", "plan": "方案"}[r]
}

// userContext is what a message of his refers to, put in front of its text so PM knows: the message he
// quoted (he often writes just "按这个改" under a quote), or the decision card his choice answers (several
// cards can be open at once, and "我选「打回」" alone does not say which).
// mentionNote marks a group chat @ to another bot and that bot's acknowledgement, so PM does not take them
// for a request to itself (T-665). acks maps a mention to its answer in the window.
func (a *Agent) mentionNote(m model.Message, acks map[string]model.Message) string {
	if ack, _ := m.Body["ack"].(bool); ack && strings.HasPrefix(m.Author, "bot:") {
		return "（这是 @" + a.botName(strings.TrimPrefix(m.Author, "bot:")) + " 对他一条 @ 消息的已读回执，不是给你的请求，也不代表它会去做）\n"
	}
	if m.Author != "user" || m.Body["intent"] != store.MentionIntent {
		return ""
	}
	to, _ := m.Body["to"].(string)
	if a.toPM(m.ConversationID, to) {
		return ""
	}
	name := a.botName(to)
	if ack, ok := acks[m.ID]; ok && ack.Body["unavailable"] == true {
		return "（这条是发给 @" + name + " 的，它当时不可用，没有转给它；不是给你的请求）\n"
	}
	return "（这条是发给 @" + name + " 的，已由它回执，不是给你的请求）\n"
}

// botName is a bot's name, its id when it cannot be read.
func (a *Agent) botName(id string) string {
	if b, err := a.Store.Bot(id); err == nil && b.Name != "" {
		return b.Name
	}
	return id
}

func (a *Agent) userContext(m model.Message, window map[string]model.Message) string {
	var parts []string
	if id, _ := m.Body["replyToMessageId"].(string); id != "" {
		q, ok := window[id]
		if !ok {
			if p := a.Store.QuotedMessage(id); p != nil {
				q, ok = *p, true
			}
		}
		if ok {
			who := map[string]string{"pm": "你", "user": "他自己"}[q.Author]
			if who == "" {
				who = q.Author
			}
			quoted := []rune(strings.TrimSpace(chatText(q)))
			if len(quoted) > 600 {
				quoted = append(quoted[:600], '…')
			}
			if len(quoted) > 0 {
				parts = append(parts, "（他引用了"+who+"之前的一条消息，下面这句话是针对它说的：「"+string(quoted)+"」）")
			}
		}
	}
	if id, _ := m.Body["decisionId"].(string); id != "" {
		if q := a.Store.DecisionQuestion(id); q != "" {
			parts = append(parts, "（这是他在决策卡 "+id+"「"+q+"」上的选择）")
		}
	}
	if len(parts) == 0 {
		return ""
	}
	return strings.Join(parts, "\n") + "\n"
}
