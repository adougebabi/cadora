# Cadora 界面规范（视觉与交互）

日期：2026-12-10
适用范围：`web/` 下全部界面代码。设计 bot、开发 bot、验收 bot 和人做界面工作时都按本文检查。
来源：UI 参考库 https://ui.im0o.top 的「基础规范」「去 AI 味」「组件用法」「细节打磨」四条轨道，按 Cadora 的产品形态（手机优先的聊天式 PWA）和技术栈筛选、改写。每条规则末尾的 `来源` 是参考库的案例 ID，原文在 `https://ui.im0o.top/cases/<id>.md`。

## 0. 怎么用这份文件

**优先级**（从高到低）：

1. 本文中来自「基础规范」和「去 AI 味」的规则是底线，任何页面都不能违反。
2. [frontend-spec.md](frontend-spec.md) 管技术栈、tokens、目录、三种状态、体积预算。两份文件冲突时，以本文末尾「与 frontend-spec.md 的差异」一节为准，其余情况以 frontend-spec.md 为准。
3. 本文其余规则（组件选用、细节打磨）是默认做法；要偏离，在 PR 里写明理由。

**规则格式**：编号 + 一句可以判定「过 / 不过」的规则；`参数` 是参考库给出的具体数值；`做法` 是在我们栈里怎么落地；`来源` 是案例 ID。
**编号前缀**：L 布局与间距 · T 排版 · C 颜色与层级 · I 交互与反馈 · F 表单 · M 动效 · A 可访问性 · P 性能 · S 去 AI 味 · W 文案 · K 细节打磨。

**常用 token 速查**（定义在 `web/src/index.css`，`.dark` 类切暗色）：

| 用途 | Tailwind 类 / 变量 |
|---|---|
| 文字明度（最多三档） | `text-foreground`（主）· `text-muted-foreground`（次、辅助）；确需第三档时新增 token，不用 `text-foreground/70` 这类透明度 |
| 表面层级（暗色由暗到亮） | `bg-background`（0.16）→ `bg-card`（0.21）→ `bg-popover`（0.23）；次级区块 `bg-muted` |
| 细边 | `border`（亮色 `--border`，暗色 `oklch(1 0 0 / 10%)`），输入框 `border-input` |
| 焦点 | `ring-ring`，按钮现有写法 `focus-visible:ring-3 focus-visible:ring-ring/50` |
| 状态 | `success` / `warning` / `destructive` / `info`，经 `lib/status.ts` 的 `toneClass`、`toneDot` 取用 |
| 角色 | `role-pm` / `role-design` / `role-dev` / `role-verify` / `role-inbox`，只用于头像底色和角色标签 |
| 圆角（`--radius` = 10px） | `rounded-sm` 6 · `rounded-md` 8 · `rounded-lg` 10 · `rounded-xl` 14 · `rounded-2xl` 18 · `rounded-full` |
| 触控尺寸 | `Button size="touch"`（44px 高）、`size="icon-touch"`（44×44） |
| 安全区 | `.pt-safe` / `.pb-safe` |

---

## 1. 布局与间距（L）

**L-01 容器内边距 ≥ 1.25 × 内部间距。** 关掉所有边框和分割线后，仍能凭留白分清「容器 / 分组 / 单项」。
参数：外层 padding 20 时组内 gap ≤ 16；不同语义组之间约为组内间距的 3–4 倍。
做法：卡片 `p-4 gap-3` 或 `p-3 gap-2`；页面分区之间 `gap-6`。不能出现 `p-2 gap-3` 这类倒置。
来源：`padding-gap-proximity`

**L-02 消息流用间距表达「谁说的」。** 同一作者连续消息间距 4px，换作者或间隔 >10 分钟时 12px，不靠分割线。
做法：沿用 `MessageList` 现有的 `space-y-1` + 首条 `pt-3`；同一 bot 连续消息只在第一条显示头像（frontend-spec §4.3）。
来源：`padding-gap-proximity`、`divider-whitespace`

**L-03 同级列表不逐行画线。** 对话列表、任务列表、检查结果列表、空间列表不使用 `divide-y` 或每行 `border-b`。
参数：行间距 4–8px，配圆角按下 / 悬停底色区分行；跨语义大区块之间最多一条 1px 低对比分割线，上下各留 16–24px；留白阶梯 8 / 16 / 24 / 40（`gap-2/4/6/10`）。
做法：行用 `rounded-lg active:bg-accent hover:bg-accent`；区块之间用 `Separator` 加 `my-4`。设置页的分组卡片也不例外：卡片 `rounded-xl border bg-card p-1`，行 `rounded-lg min-h-14`，靠留白和按下底色区分（2026-12-10 定）。卡片里的操作行（按钮条、派工说明入口）同样不加 `border-t`，用间距或 `bg-muted` 面差。
来源：`divider-whitespace`

**L-04 卡片最多嵌套一层，内部不再叠边框和阴影。** 结果卡、决策卡、原型卡内部的证据区、选项区只用 `bg-muted` 面差和间距区分。
做法：外层 `rounded-xl border bg-card`；内层 `rounded-md bg-muted p-2`，不加 `border`、不加 `shadow`。
来源：`nested-cards-hairline`、`border-shadow-surface`

**L-05 嵌套圆角同心：内圆角 = 外圆角 − 内边距。** 结果为 0 或负数时内层直角；全圆胶囊和小按钮可保留自身圆角。
参数：`--r-inner = max(0px, r-outer − pad)`。
做法：`rounded-xl`(14) 卡片 + `p-1.5`(6) → 内层缩略图 `rounded-md`(8)；`rounded-2xl`(18) 气泡 + `p-1`(4) → 内图 `rounded-xl`(14)。
来源：`concentric-radius`

**L-06 Flex 行里承载文字的子项必须 `min-w-0`，右侧时间、徽标、按钮必须 `shrink-0`。** 验收：塞 120 个无空格字符，行不撑破、省略号出现、右侧元素完整。
做法：`<div className="min-w-0 flex-1"><p className="truncate">…</p></div>` + `<time className="shrink-0">`；长 URL、哈希在多行区用 `break-all` 或 `[overflow-wrap:anywhere]`。
来源：`line-clamp-flex`

**L-07 截断位置按信息位置选。** 标题、会话名、任务名尾部截断；带扩展名的文件名、截图名、分支名、提交哈希中部截断（保住末尾 8–12 个字符）；长路径头部截断。三种都给出完整原文（`title` 或可展开）。
做法：尾部 `truncate` / `line-clamp-2`；中部用两段 flex（前段 `min-w-[3ch] truncate`，后段 `shrink-0`）；头部 `[direction:rtl] text-left truncate` 内包 `<bdi dir="ltr">`。
来源：`truncation-strategy-choice`、`middle-truncation`

**L-08 不同字号同行时按基线对齐。** bot 名字（15px）+ 时间（12px）、任务编号 + 标题、花费数值 + 币种。
做法：父级 `flex items-baseline gap-1.5`；同行里的图标、头像单独 `self-center`。
来源：`baseline-alignment`

**L-09 键值信息用双列网格，不用「标签：值」拼接。** 任务详情的负责 bot、空间、分支、耗时、花费等元信息。
参数：`grid-cols-[minmax(88px,120px)_minmax(0,1fr)]`，列距 12px，行距 8px；容器宽 <280px 时退为上下堆叠。
做法：`<dl className="grid grid-cols-[minmax(88px,120px)_minmax(0,1fr)] gap-x-3 gap-y-2 items-baseline">`，`dt` 用 `text-muted-foreground` 且不带冒号，`dd` 用 `min-w-0 tabular-nums`。
来源：`key-value-alignment`

**L-10 带角标的列表行声明 `isolate`；粘性顶栏用低层级 z-index。** 列表滚过 sticky 顶栏下方时，行内角标、头像在线点不能浮到顶栏上面。
做法：对话列表行、任务卡、bot 卡加 `isolate`；页头 `sticky top-0 z-10` + 不透明或 `bg-background/95 backdrop-blur`；禁止 `z-[9999]`，禁止用 `translate-z-0` 代替 `isolate`。
来源：`sticky-header-isolation`、`transform-stacking-trap`

**L-11 有序列表、验收标准条目用悬挂左槽。** 折行后的第二行与第一行正文左缘对齐。
参数：左槽 20px（两位数序号 26–28px），`align-items: baseline`。
做法：`<li className="grid grid-cols-[20px_minmax(0,1fr)] items-baseline">`，左槽是序号或检查图标，颜色降一档。
来源：`hanging-indent`

**L-12 横向可滑区域要露出下一项，并且不把纵向滚动带走。** 只有 bot 卡片条、标签页这类区域允许横滑（frontend-spec §3.2）。
做法：`flex gap-2 overflow-x-auto overscroll-x-contain snap-x`，最后可见卡片露出 16–24px；滑动提示见 K-05。
来源：`overscroll-contain`、`edge-fade-scroll`

---

## 2. 排版（T）

**T-01 同一张卡片内字号不超过三档，文字明度只有三档。** 字号只在 12 / 13 / 15 / 17 / 20 中取（frontend-spec §2.2）。
做法：卡片标题 15 + `font-medium`，正文 15 / 13，元信息 12 `text-muted-foreground`。不用第四种灰。
来源：`hierarchy-weight-tracking`

**T-02 小字不加粗。** 13px 及以下不用 `font-semibold` / `font-bold`，最多 `font-medium`；17、20px 标题用 `font-semibold`（600），全站不用 `font-bold`（700）。
来源：`hierarchy-weight-tracking`

**T-03 20px 页面标题用 `tracking-tight`（−0.025em），其余字号不改字距。** 参考库的「小号全大写 + 正字距」只对英文标签有效，中文界面不使用全大写微标。
来源：`hierarchy-weight-tracking`

**T-04 会变化或需要纵向对齐的数字一律 `tabular-nums`。** 未读数、任务数、耗时计时器、花费、进度百分比、运行日志时间戳、检查通过数。
来源：`tabular-numbers`

**T-05 多行标题均衡折行，段落避免孤字。** 标题（≤6 行）`text-balance`；任务描述、验收说明段落 `text-pretty`。不对长段落用 `text-balance`。
来源：`line-height-balance`

**T-06 长文本限制行宽。** 任务描述、验收说明、原型说明这类连续正文在桌面宽屏下 `max-w-[62ch]`；代码块、日志、截图不受限。
参数：45–75ch，取 62ch。
来源：`prose-measure-ch`

**T-07 字号和行高能跟随系统字号放大。** 不写像素行高（`leading-[20px]`）；放文字的容器不用固定像素高度配 `overflow-hidden`，改用 `min-h-*`；新代码的字号用 rem（15px = `0.9375rem`），见差异表第 4 条。
参数：行高用无单位倍数，正文 1.5（frontend-spec），标题 1.3；浏览器默认字号调到 200% 时无截断、无重叠。
来源：`text-scaling-200`

---

## 3. 颜色与层级（C）

**C-01 只用 token 类。** 不写 `#hex`、`rgb()`、`oklch()` 字面量，不用 `bg-blue-500` 这类原始色板（frontend-spec §2）。shadcn 生成组件里自带的 `bg-black/10` 遮罩是唯一例外。
来源：`tinted-neutrals`

**C-02 底色、细边、阴影各管一件事。** 大块区域靠底色深浅分开；并排的卡片和控件用 1px 细边；阴影只给浮在内容上方的菜单、Popover、Dialog、Drawer、Toast。普通卡片不加 `shadow-*`。
来源：`border-shadow-surface`

**C-03 暗色模式靠底色逐级变亮表达层级，不靠更黑的阴影。** 每高一层亮度 +4–6%：`background` 0.16 → `card` 0.21 → `popover` 0.23。浮层加 1px 细边和顶部 1px 内高光。卡片里不再嵌回比卡片更暗的底色。
参数：边框 `rgb(255 255 255 / 0.09)` 量级（我们的 `--border` 为 10%）；顶边高光 `inset 0 1px 0 rgb(255 255 255 / 0.07)`。
做法：`dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.07)]` 加在 `PopoverContent` / `DialogContent` / `DrawerContent` 上（写进 `components/ui`，业务代码不写）。
来源：`dark-mode-elevation`

**C-04 每屏只有一个视觉重心，高对比焦点不超过 2–3 处。** 截图去色后能一眼看出主操作或核心结论；侧栏图标、筛选器、角标、主按钮不能同时高亮。
做法：每屏最多一个 `variant="default"` 实心按钮（frontend-spec §2.1）；`primary` 色只给主操作、选中态、自己的气泡。
来源：`visual-density-skeleton-test`

**C-05 状态标签只标异常。** 检查结果、空间健康、任务清单里，通过 / 正常的条目用中性色（`text-muted-foreground` + 图标），只有失败、警告、过期、缺失才用 `warning` / `destructive` 徽标，并在同一行给出修复入口（「重新验收」「查看日志」）。
验收：80% 条目正常时，视线直接落在异常行上，页面里没有成片的绿色胶囊。
来源：`selective-status-signal`

**C-06 颜色不是唯一信号。** 每个状态 = 外轮廓不同的图标 + 文字 + 颜色。不能用三个同形圆点只换颜色表示正常 / 延迟 / 失败。
做法：图标与文案统一取自 `lib/status.ts`（`CheckCircle2` / `AlertTriangle` / `XCircle` 这类形状不同的图标）；运行中的脉冲点旁边必须有「运行中」文字。
来源：`colorblind-redundant-signal`

**C-07 对比度：所有要读的文字 ≥ 4.5:1，控件边界 ≥ 3:1，两套主题分别检查。** 不用 `opacity` 调浅文字（底色一变就失准）。
已知风险（按 OKLCH 亮度估算，需用工具实测）：亮色主题下 `text-warning` 与 `text-destructive` 的 12–13px 小字、`bg-muted` 上的 `text-muted-foreground`（即 `toneClass.neutral`）可能低于 4.5:1。不达标时给状态文字加深色变体 token（例如 `--warning-text`），或文字用 `text-foreground`、只让图标着色。
来源：`contrast-ratio-wcag`

**C-08 状态色和角色色在 OKLCH 里等亮等饱和。** 同一主题下各角色色的 L 相同，C 控制在 0.11–0.14，只换色相。现有 `role-pm`（C 0.19）、`role-design`（C 0.19）超出范围，调整时一并收敛。
来源：`oklch-perceptual-uniformity`

**C-09 中性色带轻微色相。** 背景、卡片、边框、次要文字共用色相 277，C 在 0.004–0.025 之间；不用纯 `oklch(x 0 0)` 做大面积底色。现有暗色表面已符合，亮色 `--card` / `--border` 仍是纯灰，可顺手统一。
来源：`tinted-neutrals`

**C-10 主题要整页同步切换，根节点和系统控件跟着变。** 
- `html` 上声明 `background-color: var(--background)` 和 `color-scheme: light | dark`（暗色时），iOS 回弹或短页不能露白。
- `<meta name="theme-color">` 随主题更新，与顶栏底色一致；打开深色遮罩或抽屉时同步更新。现有 `index.html` 写死 `#5b4fd6`，不符合。
- 切换时先给 `html` 加一个禁用所有 transition 的类，切完读一次 `getComputedStyle` 再移除；不给 `*` 长期挂颜色过渡。
来源：`root-canvas-background`、`dark-color-scheme-scrollbar`、`clean-theme-switch`、`mobile-web-polish`

---

## 4. 交互与反馈（I）

**I-01 可点击区域 ≥ 44×44px（触屏），相邻热区不重叠。** 视觉图标可以是 16–20px。
做法：手机上用 `size="touch"` / `size="icon-touch"`；必须更小的视觉尺寸时，用 `relative after:absolute after:-inset-2 after:content-['']` 扩热区，在 `@media (pointer: coarse)` 下达到 44px，桌面 `pointer: fine` 下 ≥ 32px。相邻图标中心距手机 ≥ 44px。
来源：`touch-target`

**I-02 去掉系统点击高亮后必须有自己的按下反馈。** `html` 已设 `-webkit-tap-highlight-color: transparent`，所以每个可点元素都要有 `:active` 态。
参数：按钮 `scale(0.97)`，80ms ease-out；列表行用 `active:bg-accent`。
做法：Button 现有 `active:translate-y-px` 可保留，或改为 `active:not-disabled:scale-[0.97] duration-75`；自写的可点行补 `active:bg-accent`。
来源：`mobile-web-polish`、`directional-origin-motion`

**I-03 只有真正可点的东西才有悬停 / 指针 / 按下样式。** 静态卡片外壳、分区、摘要块不加 `hover:*`、`cursor-pointer`、阴影变化。整张卡可点（看板任务卡、对话列表行）时只有一个交互根元素（`<button>` 或 `<Link>`），卡内次级按钮独立响应、不嵌套在根按钮里。
做法：悬停写 Tailwind `hover:`（v4 已自动包在 `@media (hover: hover)` 里，触屏不会粘住）；不要手写裸 `:hover` CSS。
来源：`static-hover-trap`、`mobile-web-polish`

**I-04 触屏上没有「悬停才出现」的操作。** 消息的复制、引用、更多操作：手机端长按或行尾常驻 `…` 菜单；桌面端可以悬停显现（K-08），但隐藏态仍在 Tab 序列里。
来源：`hover-reveal`

**I-05 每个操作组最多一个实心主按钮，按对齐边排轻重。** 
- 右对齐组（卡片右下、Dialog 底栏）：左轻右重，实心主按钮贴右缘。
- 左对齐组（长表单底部）：左重右轻。
- 纵向堆叠（手机 Drawer、窄 Dialog）：主按钮全宽置顶，次要在下。
- 危险操作用 `variant="destructive"`，与主按钮拉开（`justify-between` 推到另一侧），必要时二次确认。
全产品只用这一套顺序。
来源：`button-hierarchy`、`button-weight-order`

**I-06 高频动作外露，低频收进菜单。** 结果卡、原型卡、任务行最多外露 1–2 个动作（如「通过」「查看原型」），其余放进单层 `DropdownMenu`；菜单项写动宾短语；归档、删除放菜单底部并用分隔线隔开。不用二级子菜单，不用「更多设置」这类泛称。
来源：`primary-action-scent`

**I-07 不可用的动作要说明原因。** 菜单里可执行项在上，不可用项归到分隔线下方并注明原因（如「合并 · 验收未通过」）；用 `aria-disabled` 而不是只置灰；按钮因前置条件禁用时，在按钮旁或下方写一行原因。
来源：`grouped-availability-menu`

**I-08 渐进披露不超过两层。** 主界面（对话、看板）→ 一层 Drawer / Sheet / Dialog。第二层里不再打开第三层遮罩弹窗；子配置用行内展开、分段控件就地选。内容装不下就跳独立路由（手机上的任务详情就是独立页面）。
来源：`max-two-level-disclosure`、`modal-vs-drawer`

**I-09 浮层：焦点锁定、Esc 只关最上层、关闭后焦点回到触发器。** Base UI 的 Dialog / Drawer / Menu 已提供；自己组合浮层时不能破坏。触发器已被删除（例如删掉了一条记录）时，焦点落到相邻项或区块标题（`tabIndex={-1}`）。
来源：`modal-focus-trap-return`、`layered-dismiss-stack`、`focus-recovery`

**I-10 聊天流的底部跟随只在「人在底部」时生效。** 
参数：离底部 ≤ 24px 视为跟随态，新消息到达用 `behavior: 'instant'` 滚到底；上滑超过 24px 解除跟随，底部居中出现「回到底部」按钮（带新消息数），点击用 `smooth` 滚回并恢复跟随；减弱动效时改 `instant`；内容不足一屏时不显示该按钮。图片、代码块撑高不能被误判为用户上滑。
做法：现有 `MessageList` 在 `messages.length` 变化时无条件 `scrollIntoView`，需要加跟随判断；列表容器 `role="log" aria-live="polite"`；消息节点 `[overflow-anchor:none]`，末尾 1px 锚点 `[overflow-anchor:auto]`。
来源：`streaming-scroll-anchor`

**I-11 等待指示按时长选。** 见 §11 组件选用「等待」一行。要点：按钮内 Spinner 时按钮宽度不变；骨架屏与真实内容等高；已有数据时刷新不清空列表（I-12）。
来源：`loading-state-selection`

**I-12 刷新、筛选、翻页时保留旧数据。** 看板切筛选、日志翻页期间旧内容继续占位，容器 `aria-busy="true"`、`opacity-55`、禁用行内操作，顶部一条 2px 绝对定位细进度条；切换到另一个项目、另一个账号时必须清空，不能短暂露出上一个项目的数据。
做法：TanStack Query `placeholderData: keepPreviousData`；以项目 ID 为 key 的查询不用它。
来源：`keep-previous-data-refetch`

**I-13 乐观更新只用于高频、可逆、低风险的操作。** 适用：标记已读、置顶对话、收起卡片。不适用：合并、通过验收、选择决策选项、删除。失败时立即回滚并在原位展开原因条和「重试」。
来源：`optimistic-update`

**I-14 出错不清空输入，主按钮承接重试。** 表单提交失败保留所有值；用一句人话说原因并说明「内容已保留」；把主按钮切成「重试保存」，用户改任意字段后恢复为「保存」。不在提示条和底栏各放一个抢职责的按钮。
来源：`recoverable-error-state`

**I-15 Toast 只做操作回执，bot 的异步事件不弹 Toast。** 见 §11「反馈」行。
来源：`toast-vs-notification`

**I-16 悬停、选中、状态切换不推挤邻居。** `:hover` 不改字重、字号、边框宽度、横向内边距；选中态需要加粗时，用 `inline-grid` 叠一份隐藏的粗体副本预占宽度。会变文案的按钮（「复制命令 / 已复制」「合并 / 合并中…」）用 `inline-grid` 叠放所有状态、非当前态 `invisible` + `aria-hidden`，不用 `display:none`，不写死 `min-w-[px]`。
来源：`hover-layout-shift`、`fixed-width-stateful-button`

**I-17 控件禁选文字，内容保持可复制。** 按钮、Tab、分段控件、可点列表行 `select-none`（Button 已有）；消息正文、任务编号、分支名、日志、错误信息、接入命令必须能选中复制，复合可点行里的编号单独 `select-text`。不对 `body` 或整张卡片设 `select-none`。
来源：`interactive-user-select`

**I-18 值得分享和刷新保留的视图状态写进 URL。** 群聊里的「聊天 / 看板」标签、看板筛选、任务详情的子标签用 TanStack Router 的 search params（`validateSearch`）；搜索框连续输入用 `replace: true`，不把每个字压进后退历史；悬停、临时弹窗不进 URL。
来源：`url-state-back-behaviour`

**I-19 空状态分三级，并区分「还没有」与「筛完没有」。** 「还没有」给新建主操作，「筛完没有」给「清除筛选」。三级规格见 §11「空状态」行。
来源：`empty-state-tiers`

---

## 5. 表单（F）

**F-01 每个输入框都有可见的 `<Label htmlFor>`。** placeholder 只写格式示例（「例：feat/login-page」），不写字段名、不写必填规则；格式规则写在输入框下方的说明里并用 `aria-describedby` 关联。唯一例外：顶部搜索框可用 `sr-only` 标签 + 搜索图标。
来源：`label-vs-placeholder`

**F-02 先输入后报错，改对立刻消错。** 首次输入时不报错；失焦或提交后才显示具体修正建议；已处于错误态的字段在输入中一旦合法就立即清除错误。错误态 = `aria-invalid` + 图标 + 文字（不只是红框）；提交失败把焦点移到第一个错误字段；不清空用户输入。
做法：react-hook-form `mode: 'onTouched'`、`reValidateMode: 'onChange'`；错误文案容器固定 id，`aria-live="polite"`。
来源：`inline-validation`、`colorblind-redundant-signal`

**F-03 表单间距三级。** 标签与输入框 4px（`gap-1`），同组字段之间 12px（`gap-3`），不同语义组之间 20–24px（`gap-5` / `gap-6`）。
来源：`padding-gap-proximity`

**F-04 立即生效用 Switch，提交才生效用 Checkbox。** 设置页里改完就保存的偏好（通知、自动合并）用 `Switch`，请求中 `aria-busy`，失败回滚并提示；需要点底部「保存」的表单里的布尔项用 Checkbox。不把 Switch 放进要点保存才生效的表单。
来源：`switch-vs-checkbox`

**F-05 Enter 发送前检查输入法组合态。** 条件：`e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229` 时直接返回。组合态期间不改写受控值；输入即搜的场景在 `compositionend` 补触发一次。现有 Composer 只判断了 `isComposing`，需补 `keyCode === 229`（部分 Safari 版本）。
来源：`ime-composition-guard`

**F-06 聊天输入框：一层外框、自动增高、按钮不压字。** 
参数：最小 1 行，最大 120–180px（约 5–7 行；现有 `max-h-32` = 128px 合格），未到上限 `overflow-y-hidden`，到上限转内部滚动；发送后立即收回初始高度；无右下角拖拽柄；发送、附件按钮不能 `absolute` 压在文字区上。Enter 发送、Shift+Enter 换行（桌面）；手机软键盘的回车默认换行，发送靠按钮。
做法：`field-sizing: content`（`[field-sizing:content]`）或按 `scrollHeight` 设高度；输入框字号 16px（frontend-spec §3.2）。
来源：`unified-autogrow-composer`

**F-07 宽容输入格式。** 仓库地址没写协议时自动补 `https://` 并去首尾空格；接入令牌、ID 去空格和换行后再校验；不在打字中途改写输入框内容（光标会跳）。验证码、端口这类编号用 `type="text" inputMode="numeric"`，不用 `type="number"`。
来源：`forgiving-input-formats`、`inputmode-numeric`

**F-08 低频高级项折叠。** 项目设置、空间设置首屏只放 80% 场景要填的字段；高级项收进折叠区，触发器 `aria-expanded`，收起时内容 `inert`；提交校验发现折叠区有错误时自动展开并聚焦。
来源：`progressive-disclosure`

**F-09 密钥类字段用掩码条。** API Key、接入令牌：单行等宽，默认只显示前 8 位 + 末 4 位、中间固定 12–16 个 `•`（不暴露长度）；右侧「显示 / 隐藏」（`aria-pressed`）和「复制」按钮；复制永远复制完整值，按钮 1800ms 内显示「已复制」后复位；剪贴板被拒时给出明确提示。
来源：`secret-field`

**F-10 表单形态按依赖关系选。** 3–8 个互不依赖的字段用单页表单；后面字段取决于前面选择（例如接入空间：选系统 → 生成命令 → 等待连接）用多步向导，顶部写清「第 2 步，共 3 步」，可回跳且不清空。
来源：`single-form-vs-stepper`

---

## 6. 动效（M）

**M-01 只动 `transform` 和 `opacity`，进场减速、退场加速，不用 `linear`。**
参数：进场 200ms `cubic-bezier(0.32, 0.72, 0, 1)`；退场 150ms `cubic-bezier(0.4, 0, 1, 1)`；底部 Drawer、页面推入等大位移表面进场可到 240ms。手势驱动的 Drawer 跟手，不受此限。
做法：在 `index.css` 的 `@theme` 里定义 `--ease-out-spring` / `--ease-in-exit` 两个 token，用 `ease-(--ease-out-spring)`；`data-starting-style:` / `data-ending-style:` 分别写进退场时长。见差异表第 1 条。
来源：`easing-asymmetric-exit`

**M-02 浮层从触发器方向长出来。** 下拉菜单、Popover 以 `translateY(±6px) scale(0.96) opacity(0)` 起始，`transform-origin` 指向触发器。
做法：Base UI 提供 `--transform-origin`，shadcn 组件里用 `origin-(--transform-origin)`，不要改成 `origin-center`。
来源：`directional-origin-motion`

**M-03 列表错峰最多 5 项、总延迟 ≤ 150ms。** 一般不做错峰；确实需要时 `delay = min(i, 5) × 30ms`。聊天新消息不做错峰。
来源：`directional-origin-motion`

**M-04 高度变化不硬跳。** 卡片「通过后收起」、折叠区、错误原因条展开用 `grid-rows-[0fr]` → `grid-rows-[1fr]`（内层 `min-h-0 overflow-hidden`）或 `interpolate-size: allow-keywords` + `height: auto`。不用 `max-height: 999px`。
来源：`interpolate-size-auto`、`continuity-accordion-steps`

**M-05 动画可打断。** 抽屉、折叠区连点时从当前位置掉头：用 CSS transition，不用两段 `@keyframes`；不在动画期间用 `isAnimating` 拦截点击；不按帧更新 React state。
来源：`interruptible-motion`

**M-06 减弱动效 = 去位移和缩放，不是全部停掉。** `prefers-reduced-motion: reduce` 下：去掉 translate / scale / 弹跳，面板切换改成约 140ms 纯淡入；Spinner、进度条、运行中脉冲点照常（可放慢）。依赖 `transitionend` 的逻辑用 0.01ms 而不是 `none`。现有 `index.css` 把所有动画和过渡压成 0.01ms，会停掉进度反馈，需要改。
做法：Tailwind `motion-reduce:translate-none motion-reduce:scale-100`；JS 动画读 `matchMedia('(prefers-reduced-motion: reduce)')`。
来源：`reduced-motion-fallback`

**M-07 毛玻璃元素的祖先在动画中保持 `opacity: 1`。** `backdrop-blur` 和淡入写在同一个元素上；不对包着毛玻璃的父容器做淡入。
来源：`backdrop-fade-pitfall`

**M-08 不做装饰动画。** 无粒子、流光、渐变背景动画、打字机光标装饰、无意义的入场弹跳（frontend-spec §7）。
来源：`visual-density-skeleton-test`

---

## 7. 可访问性（A）

**A-01 焦点环用 `:focus-visible`，滚动容器里改成内嵌。** 不写无替代的 `outline-none`；鼠标点击后不残留焦点框（输入框除外）；贴边的列表行、侧栏项在 `overflow-auto` 容器里用 `focus-visible:ring-inset` 或 `outline-offset-[-2px]`，避免被裁掉一边。两套主题下焦点环都清晰。
参数：2px，偏移 2px。
来源：`focus-ring-visible`

**A-02 只有图标的按钮必须有 `aria-label`。** 「发送」「更多操作」「返回」「复制命令」。
来源：`touch-target`

**A-03 复合控件用方向键，整组只占一个 Tab 停靠点。** Tabs、分段控件、工具栏：`←/→`（或 `↑/↓`）、`Home/End` 切换，记住上次停靠项。
做法：用 Base UI 的 `Tabs`、`ToggleGroup`、`RadioGroup`（已内置 roving tabindex）；自写的 `Segmented` 需补方向键。
来源：`roving-tabindex`、`tabs-vs-segmented`

**A-04 Tooltip 只放只读补充说明，不能是唯一的信息来源。** 手机没有悬停，图标按钮的含义必须靠 `aria-label` + 图标本身表达。Tooltip 里不放按钮、链接、复制；不藏必填说明或错误。
来源：`popover-vs-tooltip`

**A-05 动态内容有正确的播报。** 消息列表 `role="log" aria-live="polite"`（现有 `<ol>` 有 `aria-live`，补 `role="log"`）；Toast `polite`；复制成功、保存结果通过 `aria-live` 节点播报；数字滚动类视觉效果 `aria-hidden`，旁边放完整数值。
来源：`streaming-scroll-anchor`、`secret-field`

**A-06 为英文版和 RTL 留余地。** 含文案的按钮、标签不写固定宽度，用 `min-w-*` + `px-*`，按钮组可 `flex-wrap`；方向相关样式用逻辑属性（`ps-* pe-* ms-* me-* start-* end-* text-start`）；只有返回、前进类箭头在 RTL 下镜像。
来源：`rtl-text-expansion`

**A-07 删除、关闭后焦点不掉回 `body`。** 顺序：顶替原位的下一项 → 上一项 → 空态里的主控件。在 `useLayoutEffect` 里处理，且只在焦点确实丢失时接管。
来源：`focus-recovery`

---

## 8. 性能（P）

**P-01 长列表虚拟化。** 超过 100 条的时间线、运行日志（frontend-spec §9），以及超过 30 条且带缩略图或头像的列表，用 TanStack Virtual，同时挂载 10–20 行可视行。
来源：`ui-perf-bottlenecks`

**P-02 媒体先占位，0 布局偏移。** 截图缩略图、原型缩略图、头像图片必须有 `aspect-ratio` 或 `width`/`height`，`object-cover`，中性占位底色，`loading="lazy"`；原型查看器的 iframe 放在固定尺寸的舞台里，加载前后下方元素的 `top` 变化为 0。
来源：`reserved-media-stage-cls`

**P-03 视口单位按页面是否滚动选。** 不滚动的应用壳（聊天页、原型查看器、桌面双栏布局）用 `h-dvh`；会滚动的普通页面（设置、空间、任务详情）用 `min-h-svh`，不用 `min-h-dvh`；横向铺满用 `w-full`，不用 `w-screen`。
来源：`stable-mobile-viewport-units`

**P-04 浮层和内部滚动区切断滚动链。** 聊天记录区、Drawer / Sheet 内容、下拉菜单、横滑卡片条加 `overscroll-contain`。
来源：`overscroll-contain`

**P-05 桌面滚动容器预留滚动条槽位。** `html` 和桌面端的对话列表、主内容区加 `[scrollbar-gutter:stable]`，内容增减或打开弹窗时不左右跳。
来源：`scrollbar-gutter-stable`

**P-06 不在交互热路径上触发同步布局。** 不在 `onMouseEnter` 里调 `scrollIntoView`；批量测量先全部读、再统一写，放在一个 `requestAnimationFrame` 里；滚动监听 rAF 节流。高频变化的状态（流式文本、计时器、在线状态）下沉到叶子组件，不让整条消息列表重渲染。
来源：`layout-thrashing-batch`、`ui-perf-bottlenecks`

**P-07 全屏遮罩不叠毛玻璃动画。** 满屏截图或原型上方的遮罩用纯半透明色；`backdrop-blur` 只用于顶栏、输入栏这类小面积条带。
来源：`ui-perf-bottlenecks`

---

## 9. 去 AI 味（S）

典型的 AI 生成 shadcn 聊天界面最容易出现的问题集中在这一节。

**S-01 不用左侧彩色竖条做强调。** 提示块、结果卡、决策卡、选中的对话行、激活的导航项都不加 `border-l-2/3/4` 彩色竖线或左侧绝对定位色条。改用全周 1px 细边 + 柔和底色 + 标题字重；选中行用 `rounded-lg bg-accent`。例外：bot 消息里渲染出的 Markdown 引用块和代码 diff。
来源：`left-accent-bar-slop`

**S-02 按钮按锚边排轻重，同组只有一个实心按钮。** 见 I-05。典型错误：决策卡里三个选项都是实心按钮；Dialog 底栏实心主按钮在左、文本链接拖在右。
来源：`button-weight-order`、`button-hierarchy`

**S-03 不给每张卡片都加阴影、边框再套边框。** 见 C-02、L-04。典型错误：`Card` 套 `Card`、`shadow-md` 出现在静态卡片上。
来源：`nested-cards-hairline`

**S-04 不用分割线补救间距。** 见 L-01、L-03。典型错误：列表 `divide-y` + 卡片 `border` + 分区 `Separator` 三层线叠在一起。
来源：`divider-whitespace`

**S-05 不把正常状态涂满颜色。** 见 C-05。典型错误：每条检查都挂绿色「通过」胶囊，每个 bot 都有彩色状态徽章。
来源：`selective-status-signal`

**S-06 没有装饰噪音。** 不用装饰性 emoji、渐变文字、发光描边、闪光图标暗示「AI」；不用占满首屏的插画空态；不给头像、卡片加无意义的渐变底。
来源：`writing-ui-copy`、`visual-density-skeleton-test`

**S-07 去色后有且只有一个重心。** 见 C-04。
来源：`visual-density-skeleton-test`

---

## 10. 文案（W）

以下规则针对界面文案（`t()` 里的字符串）；bot 发出的消息内容不在此列。

**W-01 标题、按钮、标签、表单说明、单句 Toast、空态标题末尾不加「。」。** 两句及以上的连续说明正常用句号。
来源：`writing-ui-copy`

**W-02 按钮写「动词」或「动词 + 对象」，4–7 个字，不折行。** 用「合并」「通过验收」「复制接入命令」「删除 3 个任务」，不用「确定」「提交」「是 / 否」。低风险关闭可以用「取消」「关闭」。按钮加 `whitespace-nowrap`（Button 已有）。
来源：`action-led-button-copy`、`writing-ui-copy`

**W-03 确认弹窗标题直接写动作和对象。** 「永久删除空间 mac-mini？」，按钮「保留空间 / 删除空间」，不写「你确定吗？」。避免双重否定。
来源：`action-led-button-copy`

**W-04 报错 = 原因 + 下一步。** 「连接中断，正在重连」「请求超时，请检查网络后重试」「验收未通过：2 项检查失败」。不显示错误码和内部状态名（`verifying`、`422`）；涉及不可逆后果时多写半句影响范围。
来源：`writing-ui-copy`、`recoverable-error-state`

**W-05 不写模型腔、不卖萌。** 删掉「此外」「值得注意的是」「赋能」「无缝」「开启……之旅」；不用感叹号、不用「搞定啦！」「哎呀，出错了」「我再想想」；动词直接说动作（「执行删除操作」→「删除」）；不凑三段式标题。
来源：`writing-ui-copy`

**W-06 placeholder 不重复标签。** 标签是「仓库地址」时，placeholder 写「例：github.com/acme/app」。
来源：`writing-ui-copy`、`label-vs-placeholder`

**W-07 名单用 `Intl.ListFormat` 拼接。** 「开发 bot、设计 bot 和验收 bot」；超过上限时末项是「另外 N 个」。按 locale 缓存实例，不用 `join('，')`。
来源：`intl-list-format`

**W-08 时间默认相对，超过 30 天给日期。** 用 `Intl.RelativeTimeFormat`（「3 分钟前」「昨天」）；>30 天显示「11月2日」；完整时间不能只放在原生 `title` 里（见 K-07）。
来源：`relative-time`

---

## 11. 组件选用

「我们的组件」一列指 `web/src/components/ui` 下的 shadcn（Base UI）组件；标注「需添加」的用 shadcn CLI 加入，不手写。

| 场景 | 用什么 | 不要用在 |
|---|---|---|
| 图标按钮的只读短说明、快捷键提示（桌面） | `Tooltip`（延时 300–400ms，见 K-09） | 内容里有按钮、链接、复制；手机上作为唯一说明；必填说明和错误 |
| 浮层里有按钮、链接、复制（如 bot 卡片的快捷操作、时间详情） | `Popover`（需添加），点击触发，`aria-expanded` | 只读一句话说明（用 Tooltip）；动作列表（用 DropdownMenu） |
| 一组动作（消息、任务的「更多」） | `DropdownMenu`，单层，动宾短语 | 二级子菜单；只有 1 个动作时（直接外露） |
| 破坏性确认、2–3 个字段的短决策 | `Dialog`，桌面 `max-w-[420px]`–`480px` | 只读详情；长表单；在 Drawer 里再弹一层 |
| 手机上的详情查看、筛选、较长表单 | `Drawer`（底部，`max-h-[85dvh]`） | 破坏性确认（用 Dialog）；需要独立链接的内容（用整页路由） |
| 桌面上看板点开任务详情 | `Sheet`（右侧 360–440px），关闭后保留看板滚动位置 | 手机（任务详情是独立路由页面） |
| 详情复杂或需要分享链接（任务详情、原型查看器） | 整页路由，顶部返回按钮 | — |
| 2–5 个短词的互斥值（如「全部 / 我的 / 失败」） | `ToggleGroup`（单选）或 `Segmented`（`role="radiogroup"`） | 切换整块内容面板；超过 5 项；标签会折行 |
| 切换内容面板（群聊「聊天 / 看板」、任务详情「验收标准 / 检查 / 截图 / 日志」） | `Tabs`（`role="tablist"`，面板 `tabpanel`），当前标签写进 URL | 值筛选（用 ToggleGroup） |
| 改了立即生效的偏好 | `Switch`，失败回滚并提示 | 需要点「保存」才生效的表单 |
| 随表单提交的布尔项、多选 | `Checkbox`（需添加）+ `Label` | 立即生效的开关 |
| 只读状态、未读数 | `Badge`（`<span>`，无 hover，`tabular-nums`；未读数 18px 高、>99 显示 99+） | 可点击的筛选 |
| 可切换的筛选条件 | `Toggle`（`aria-pressed`）做成 Chip | 只读状态 |
| 可移除的已选属性（如已选的 bot） | Tag：`Badge` + 独立删除按钮（`aria-label="移除 开发 bot"`） | 整块点击即删 |
| 反馈：用户刚做完的操作（已合并、已复制、已保存） | `sonner` Toast，`polite`，3–5s 自动消失，可原地更新，可带「撤销」 | bot 异步事件；需要确认的风险；表单字段错误 |
| 反馈：bot 或系统主动推送（验收失败、需要你拍板、空间离线） | 收件箱条目 + 对话未读角标 + 群聊里的系统事件行；不自动消失 | Toast |
| 反馈：表单错误、权限不足 | 字段下方或区块内的行内提示 | Toast |
| 反馈：连接断开 | 顶部常驻提示条「连接中断，正在重连」，内容保留（frontend-spec §5） | Toast；清空页面 |
| 等待 < 300ms | 不显示指示（延迟 250ms 再显示 Spinner） | — |
| 等待 0.3–3s 的按钮操作 | 按钮内 Spinner，按钮宽度锁定，`aria-busy` | 整页转圈 |
| 首次加载结构已知的区块 | `Skeleton`，与真实内容等高 | 已有数据的刷新（用 I-12） |
| > 3s 且可量化（上传、导入） | `Progress` + `tabular-nums` 百分比 | 时长未知的 bot 运行（用状态点 + 「运行中」文字 + 已用时） |
| 空状态：整页（无项目、无空间） | 低对比线框示意 + 标题 + 一句说明 + 唯一主操作 | 大插画 |
| 空状态：页内区块（看板无任务、无检查结果） | 40px 图标容器 + 标题 + 一句说明 + 操作（现有 `EmptyState`） | — |
| 空状态：侧栏、小卡 | 单行：16px 图标 + 短标题 + 紧凑按钮，无说明段 | — |
| 只在所属区块内吸顶（日期分组、页头、群聊标签栏、输入栏） | `sticky` + 明确 `top`；祖先不能有 `overflow-hidden`（改 `overflow-clip`） | 全局常驻元素 |
| 全局常驻（手机底部标签栏、回到底部按钮） | `fixed`，并给内容预留底部留白和安全区 | 区块内元素 |
| 聊天历史 | 向上滚动加载更早消息，保持当前阅读位置；虚拟化 | 分页按钮 |
| 运行日志、时间线 | 虚拟列表 +「加载更早的 N 条」 | 无限滚动后丢失位置 |
| 检查结果等多列数据在手机上 | 转键值卡片（每条一张）；需跨行比数字时冻结首列横滑 | 压缩列宽导致竖排 |
| 主导航 | 手机：底部标签栏 3–5 项（消息、收件箱、空间、设置），图标 + 短字；桌面：左侧对话列表 | 超过 5 个底栏项 |
| 列表与详情 | 桌面：对话列表 + 右侧内容（左右分栏）；手机：两步切换 | 手机上硬做分栏 |
| 同一动作有多个变体（如「合并 / 合并并关闭任务」） | Split Button（主按钮 + 右侧箭头菜单，箭头 ≥ 32px 宽，`aria-haspopup="menu"`） | 变体之间无主次 |
| 页面切换转场 | 同级切换（底栏标签）：原位交叉淡化 180ms；列表进详情（手机）：推入 240ms，见 K-11 | 自创方向；减弱动效下的位移 |

来源：`popover-vs-tooltip`、`modal-vs-drawer`、`master-detail-drawer-page`、`tabs-vs-segmented`、`switch-vs-checkbox`、`badge-chip-pill-tag`、`toast-vs-notification`、`loading-state-selection`、`empty-state-tiers`、`sticky-vs-fixed`、`pagination-loadmore-infinite`、`responsive-table-strategies`、`nav-structure-choice`、`split-button`、`three-ai-transitions`、`avatar-stack-badge`

---

## 12. 细节打磨（K）

只收录对聊天式手机应用有用的条目。不做不算违规，做就按这里的参数做。

**K-01 浮层双层阴影。** 接触影 `0 1px 2px rgb(0 0 0 / 0.06)` + 漫反射影 `0 10px 26px -6px rgb(0 0 0 / 0.12)`；暗色分别提到 0.28 / 0.42，并配 C-03 的顶边内高光。写进 `components/ui` 的浮层组件。
来源：`layered-shadow-scrim`

**K-02 按钮光学内边距。** 纯文字按钮水平内边距约为垂直的 2 倍（`py-2 px-4`）；单侧带图标时图标侧收窄 2–4px，图标与文字间距 6–8px。现有 Button 的 `has-data-[icon=inline-start]:pl-2` 已体现，新增尺寸照此办理；纯图标按钮四边相等。
来源：`optical-button-padding`

**K-03 非对称图标光学补偿。** 圆形按钮里的播放三角形右移约按钮尺寸的 3–4%（44px 按钮约 `translate-x-[1.5px]`）；发送箭头这类对称图标不偏移。
来源：`optical-alignment`

**K-04 头像叠层与未读角标。** 叠放头像（群聊成员、看板卡上的参与 bot）负外边距约直径的 25–30%（28px 头像 `-ml-2`），2px 外环用所在容器底色 `ring-2 ring-background`（卡片里用 `ring-card`），超过 4 个显示 `+N`。未读角标 `min-w-[18px] h-[18px] px-[5px] rounded-full tabular-nums`，个位数正圆，>99 显示 `99+`。
来源：`avatar-stack-badge`

**K-05 横滑卡片条的边缘渐隐。** bot 卡片条只在还有未滚到的内容那一侧显示 40px 渐隐；滚到头取消该侧遮罩。`mask-image` 写在滚动元素上时，焦点环和边框放到外层包裹元素。用 `@supports (animation-timeline: scroll())` 渐进增强，不支持时不加遮罩。
来源：`edge-fade-scroll`

**K-06 PM 对话空态给建议提示词。** 新的 PM 对话没有消息时，在输入框上方列 3–4 条与当前项目相关的具体建议（「把登录页改成手机号登录」），点击直接填入输入框并聚焦；发出首条消息后消失；推荐为空或请求失败时整块不渲染、不留空白。每条是 `<button type="button">`，最多 2 行截断；窄屏横滑。
来源：`suggested-prompts`

**K-07 相对时间可查看完整时间。** `<time dateTime>` 可聚焦（`tabIndex={0}`）；桌面悬停或聚焦、手机点按时显示完整本地时间（含时区、`tabular-nums`）；快速扫过相邻行时复用同一个提示泡。现有 `Time` 组件只用了原生 `title`，手机上看不到。
来源：`relative-time`

**K-08 桌面悬停显现行内操作。** 对话列表行、消息行的次级操作与时间戳共用右侧位置交叉切换：静止 `opacity-0 translate-x-1.5 pointer-events-none`，行 `:hover` / `:focus-within` 时显示（opacity 160ms ease，transform 180ms `cubic-bezier(0.22, 1, 0.36, 1)`）；隐藏时仍在 Tab 序列里；`@media (hover: none)` 下常驻 `…` 按钮。
来源：`hover-reveal`

**K-09 Tooltip 按意图延时。** 冷启动 300–400ms；同组图标间横移已显示时 0ms 切换；移出后 200–250ms 内进入同组另一按钮保持热态；键盘聚焦 0ms 显示，Esc 立即关闭。现有 `TooltipProvider` 默认 `delay = 0`，应改为 350 左右。
来源：`hover-intent-delay`

**K-10 回执按钮锁宽。** 「复制命令 → 已复制」「合并 → 合并中… → 已合并」按 I-16 的 `inline-grid` 叠放，切换时只对可见态做 opacity / scale 短过渡，相邻按钮位移 0px。
来源：`fixed-width-stateful-button`

**K-11 手机端列表进详情的推入转场。** 对话列表 → 对话、看板 → 任务详情：新页 `translateX(100%) → 0`，旧页 `→ translateX(-24%)` 并微暗，240ms `cubic-bezier(0.32, 0.72, 0, 1)`，返回反向；底栏标签之间原位淡化 180ms ease-out、位移 0；减弱动效下统一 120ms 纯淡化。用 View Transitions API 渐进增强，不支持时直接切换。
来源：`three-ai-transitions`

**K-12 分段控件高亮块滑动。** 「聊天 / 看板」这类分段或标签高亮用一个共享的绝对定位块，通过 `--pill-x` / `--pill-w` 过渡位置和宽度（200–240ms `cubic-bezier(0.32, 0.72, 0, 1)`），不在两个按钮上各自显隐背景。减弱动效下直接切换。
来源：`snap-vs-slide`

**K-13 卡片收起与原因条用连续高度。** 「通过后卡片收起」、乐观更新失败后展开的原因条：`grid-rows` 0fr↔1fr，200–240ms 减速曲线，新出现的内容附带 6–8px 自上而下位移淡入；外层不跳动。
来源：`continuity-accordion-steps`、`optimistic-update`

**K-14 输入框里的 @ 引用是原子标签。** 如果在 PM 对话里支持 @bot 或 @任务：选中的引用渲染成带前缀的胶囊，光标在开头时第一次 Backspace 高亮最后一个胶囊，第二次整块删除；非组合态才处理；移除按钮带含实体名的 `aria-label`。
来源：`atomic-mention-tokens`

**K-15 桌面输入框 ↑ 回溯上一条消息。** 只在无修饰键、无选区、非组合态、光标在第一条视觉行时拦截 ↑；进入历史前暂存草稿，↓ 越过最新一条时还原。手机端不做。
来源：`terminal-input-history`

**K-16 看板卡上的标签按宽度折叠成 +N。** 用 `ResizeObserver` 量出一行能放下几个标签，其余收成 `+N` 胶囊（可聚焦，点击展开）；不按固定条数截。
来源：`tag-overflow`

---

## 13. 自查清单

验收 bot 和人在 375px（手机）与 1280px（桌面）、亮色与暗色下逐条检查。括号内是规则编号。

- [ ] 1. 关掉边框后仍能凭留白分清容器、分组、单项；容器 padding ≥ 1.25 × gap（L-01、F-03）
- [ ] 2. 同级列表没有逐行分割线，没有「卡片边框 + divide-y + Separator」叠线（L-03、S-04）
- [ ] 3. 没有卡片套卡片，内部区块只用 `bg-muted`；普通卡片无阴影（L-04、C-02、S-03）
- [ ] 4. 没有左侧彩色竖条（引用块、diff 除外）（S-01）
- [ ] 5. 每个操作组最多一个实心主按钮，顺序符合锚边规则，危险操作隔开（I-05、S-02）
- [ ] 6. 卡片、行最多外露 1–2 个动作，其余在单层菜单里，菜单项是动宾短语（I-06）
- [ ] 7. 塞 120 个无空格字符：行不撑破，右侧时间和按钮完整；截断位置对（L-06、L-07）
- [ ] 8. 同一卡片 ≤ 3 档字号，13px 以下不加粗，全站无 `font-bold`（T-01、T-02）
- [ ] 9. 所有变化的数字是 `tabular-nums`（T-04）
- [ ] 10. 没有写死颜色和原始色板；状态的图标、文案、颜色都来自 `lib/status.ts`（C-01、C-06）
- [ ] 11. 正常 / 通过的条目是中性色，只有异常项有彩色徽标和修复入口（C-05、S-05）
- [ ] 12. 两套主题下文字 ≥ 4.5:1、控件边界 ≥ 3:1，重点查 `text-warning`、`text-destructive` 小字和 `bg-muted` 上的次要文字（C-07）
- [ ] 13. 暗色下浮层比卡片亮一档、有细边；iOS 回弹不露白；`theme-color` 随主题变化（C-03、C-10）
- [ ] 14. 截图去色后只有一个视觉重心（C-04、S-07）
- [ ] 15. 触屏可点区域 ≥ 44×44px，每个可点元素有按下反馈，静态容器无悬停效果（I-01、I-02、I-03）
- [ ] 16. 手机上没有只能悬停才看到的操作；Tooltip 不是唯一说明（I-04、A-04）
- [ ] 17. 聊天：在底部时新消息自动跟随，上滑后不被拽回，并出现「回到底部」（I-10）
- [ ] 18. 输入框：中文输入法选词按 Enter 不会发送；一层外框，自动增高到上限后内部滚动，按钮不压字（F-05、F-06）
- [ ] 19. 刷新、筛选时旧列表保留不塌陷；切换项目时清空（I-12）
- [ ] 20. Toast 只用于自己刚做的操作；bot 事件进收件箱和未读角标；表单错误在行内（I-15、§11）
- [ ] 21. 表单字段都有可见标签，placeholder 是示例；失焦后报错、改对即消；失败不清空输入（F-01、F-02、I-14）
- [ ] 22. 浮层最多两层；Esc 只关最上层，焦点回到触发器（I-08、I-09）
- [ ] 23. 动画只动 transform / opacity，进场 ≤ 200ms（大表面 240ms）减速、退场 150ms 加速，可打断（M-01、M-05）
- [ ] 24. 开启减弱动效：无位移和缩放，但 Spinner、进度条、运行中脉冲仍可见（M-06）
- [ ] 25. 键盘：焦点环可见且不被裁切；Tabs / 分段控件可用方向键（A-01、A-03）
- [ ] 26. 浏览器字号 200% 时无截断重叠（T-07）
- [ ] 27. 截图、缩略图、原型舞台有固定比例，加载前后无跳动；长列表虚拟化（P-02、P-01）
- [ ] 28. 聊天和原型查看器用 `h-dvh`，可滚动页面用 `min-h-svh`；滚动区 `overscroll-contain`（P-03、P-04）
- [ ] 29. 文案：按钮是动词，无「确定 / 提交」；标题和按钮无句号；无 emoji、感叹号、模型腔；报错有原因和下一步（W-01～W-05）

---

## 14. 与 frontend-spec.md 的差异

| # | frontend-spec.md 原文 | 本文做法 | 理由 |
|---|---|---|---|
| 1 | 动效「时长不超过 200ms，使用 ease-out」 | 进场 200ms `cubic-bezier(0.32, 0.72, 0, 1)`；退场 150ms 加速曲线 `cubic-bezier(0.4, 0, 1, 1)`；Drawer、页面推入等大位移表面进场可到 240ms；手势驱动的 Drawer 不受限（M-01、K-11） | 退场沿用 ease-out 会拖沓；大位移 200ms 显得急。参考库 `easing-asymmetric-exit`、`three-ai-transitions` |
| 2 | 「用户开了减少动效，就关掉位移动画」（一致）；但现有 `index.css` 把所有动画和过渡压成 0.01ms | 只去掉位移、缩放；淡入、Spinner、进度条、脉冲点保留（M-06） | 全部停掉会让加载和运行状态失去反馈。`reduced-motion-fallback` |
| 3 | tokens「统一放在 `web/src/styles/tokens.css`」 | 实际在 `web/src/index.css`；本文以实际位置为准 | 与代码对齐，frontend-spec 应同步修正 |
| 4 | 字号写成像素档位 12 / 13 / 15 / 17 / 20 | 档位不变，新代码在 `@theme` 中以 rem 定义（如 `--text-body: 0.9375rem`），不再写 `text-[15px]`（T-07） | 像素字号不跟随系统字号放大。`text-scaling-200` |
| 5 | 「超过 100 条的列表要用虚拟滚动」 | 另加：超过 30 条且带图片、头像的列表也虚拟化（P-01） | `ui-perf-bottlenecks` |
| 6 | 状态「配上图标或文字」 | 另加：正常 / 通过的条目不用彩色徽标，只标异常（C-05） | 满屏绿色胶囊会淹没真正的失败项。`selective-status-signal` |
| 7 | 未规定分割线 | 列表和卡片内部一律不用分割线，设置页分组卡片也不例外（L-03）；只有固定在屏幕边缘的条带（底部标签栏、输入栏、底部操作栏）保留顶部细边 | 2026-12-10 设计确认：全站去掉分割线 |
| 8 | 时间「鼠标悬停或长按时显示完整时间」 | 不能只靠原生 `title`；`<time>` 可聚焦，手机点按可见（K-07） | 原生 `title` 在手机上不可见、键盘无法触发。`relative-time` |
| 9 | 未规定 Tooltip 延时 | 冷启动 300–400ms，同组 0ms 切换（K-09）；现有 `TooltipProvider` 默认 0 需改 | `hover-intent-delay` |
| 10 | 群聊「看板 / 时间线」用分段控件（现有 `Segmented`，`role="radiogroup"`） | 切换内容面板用 `Tabs` 语义（`tablist` / `tabpanel`），外观可保留胶囊样式（§11） | `tabs-vs-segmented`：切换整块内容属于 Tabs |
| 11 | 「页面不能横向滚动」 | 一致；另规定会滚动的页面用 `min-h-svh`，现有页面的 `min-h-dvh` 需改（P-03） | `stable-mobile-viewport-units`：`dvh` 在地址栏伸缩时引发整屏重排 |
| 12 | 行高「正文 1.5，标题 1.3」 | 保留，未采用参考库的正文 1.55–1.65 | 差别小，15px 中文正文 1.5 已合适，不值得改动 |
