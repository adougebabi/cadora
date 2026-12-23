# Cadora 项目 UI 规范

适用范围：`web/` 下全部界面。前端 UI 改动以本文和 `.cadora/rules/web-*.md` 为准。

- **两层**：`.cadora/rules/web-*.md` 是可检查的断言（每条一个，验收直接跑或对照）；本文是设计原则、控件选型和产品结构约定。两者冲突时以规则文件为准，并回写本文。
- **编号**：U 基础规范、A 去 AI 味（这两类是底线）；C 控件选型、P 细节打磨（默认做法，偏离要在 PR 里写理由和编号）。缺号是已删除或已并入规则文件的条目，不复用。验收标准引用编号或规则文件名。
- **视口**：标准视口只有 375、768、1024、1280、1440。手机 = <768，PC = ≥1024；768 走手机壳（`useIsDesktop` 以 1024 为界），按手机验收。
- **尺寸**：本文只写约束和 token 名，具体数值只在 `web/src/styles/tokens.css`。效果图定结构，不定像素（见 web-token-numeric-values）。
- 新增控件或交互前先在第 5 节找对应条目；找不到先补本文再写代码。

## 1. 技术栈与 token

React 19 + TypeScript（strict）+ Vite，TanStack Router（hash 路由）/ Query，Zustand；Tailwind v4 + CSS 变量 token（亮暗两套，`.dark` 切换）；shadcn/ui（底层 Base UI），生成组件在 `web/src/components/ui/`；项目公共组件在 `web/src/components/common/`；图标 lucide-react，提示 sonner。不为界面规范引入新依赖。

token（值见 tokens.css，只按名字引用）：

| 类别 | token | 用途 |
|---|---|---|
| 表面 | `--ui-surface-1..4`、`--ui-field-surface` | 画布 / 卡片 / 卡内嵌区 / 次深表面；暗色逐级变浅。字段在亮色用卡片表面，暗色用卡内嵌区表面。收件箱未选中的筛选胶囊在暗色下使用字段表面与控件边框。 |
| 文字 | `--ui-ink-1..3` | 主 / 次 / 辅助三级明度 |
| 边框 | `--ui-border-card`、`--ui-border-control`、`--ui-seam`、`--ui-focus`、`--ui-focus-width` | 静态卡片细描边、控件边框、页栏与内容接缝、焦点环 |
| 语义色 | `--ui-primary`、`--ui-running`、`--ui-success`、`--ui-warning`、`--ui-danger`（各带 `-ink` 文字色） | 每个语义一个色值；`--ui-running` 只表示运行中 / 在线 |
| 圆角 | `--ui-radius-card`、`--ui-radius-control`、`--ui-radius-pill` | 卡片、按钮与方角标签、胶囊 |
| 间距 | `--ui-space-4..24`、`--ui-space-card` | 4 / 8 / 12 / 16 / 20 / 24 六档，卡片内边距 |
| 控件高 | `--ui-control-h-compact`、`--ui-control-h`、`--ui-control-h-touch` | 桌面紧凑、桌面普通、触屏 |
| 字号 | `--ui-text-1..3`、`--ui-text-tab` | 标题 / 正文与按钮 / 元信息，页签 |
| 卡片宽 | `--ui-card-w-compact`、`-standard`、`-report`、`-wide` | 卡片最大宽度；小于它时随可用宽度流式缩放；`-wide` 也是阅读容器宽 |
| 动效时长 | `--ui-motion-enter`、`--ui-motion-exit`、`--ui-motion-press`、`--ui-motion-stagger`、`--ui-motion-sweep`、`--ui-motion-spin`、`--ui-motion-instant` | 展开（220ms，200–240 区间）、退场（150ms）、按压 / 微反馈、错峰步长、骨架扫光、加载旋转、零时长（减少动态效果、跟手拖动） |
| 动效缓动 | `--ui-motion-standard`、`--ui-motion-emphasis`、`--ui-motion-ease-out`、`--ui-motion-sweep-easing` | 普通过渡、浮层展开、退场、匀速扫光 |
| 按压 | `--ui-motion-press-scale` | 指针主键或触屏按住时的缩放 |

颜色规则见 web-token-color-only-tokens，对比度见 web-token-contrast。动效时长和缓动从动效 token 取值，CSS 使用 `var(--ui-motion-*)`，Tailwind 用 `duration-(--ui-motion-enter)`、`ease-(--ui-motion-standard)` 这类映射写法。需要在 JS 里读值时，使用 `web/src/lib/motion.ts` 的导出接口。新增或修改的代码不写毫秒 / 秒字面量、`cubic-bezier()`、`ease` / `linear` 关键字或 `duration-300` 这类数值类；检查：`node web/scripts/check-web-rules.mjs --rule=motion-tokens {target}`（tokens.css 与 mock 除外，命中时打印文件、行号与命中的写法）。减少动态效果只需关掉过渡：`motion-reduce:transition-none`，或时长取零。

| 接口 | 用法 |
|---|---|
| `readMotionDuration(tier)` | 传入 `enter`、`exit`、`press`、`stagger`、`sweep` 或 `spin`，返回毫秒；开启减少动态效果时返回零 |
| `readMotionEasing(tier)` | 传入 `standard`、`emphasis`、`exit` 或 `sweep`，返回对应 CSS 缓动 |
| `prefersReducedMotion()` | 读取系统偏好；交互时可直接调用，共用 CSS 同步响应偏好变化 |
| `presenceMotion(kind)`、`triggerDirection(trigger)` | 在 Base UI 浮层上展开传入 `anchor`、`dialog`、`sheet` 或 `fade` 的属性，使用起止状态控制进退场；弹窗用触发元素确定移动方向 |
| `installPressMotion(document)`、`readPressScale()` | 应用根节点注册指针反馈并在卸载时销毁；读取缩放，开启减少动态效果时返回 1 |
| `staggerItem(index)`、`motionStaggerLimit` | 按同批可见条目的顺序分配错峰，索引从零开始；一批合计至多六条 |
| `motionVar.duration(tier)`、`motionVar.easing(tier)` | 返回 `var(--ui-motion-*)` 引用字符串，给 inline style 或动态拼接用，不读计算值 |
| `motionTransition(properties, phase)` | 由 token 拼出 `transition` 值：`enter` 取展开时长 + 标准缓动，`exit` 取退场时长 + 退场缓动；减少动态效果时返回 `none` |
| `presenceKeyframes(phase, offset?)`、`playPresence(element, phase, offset?)` | 进入 / 退场的 Web Animations 关键帧与选项（淡入淡出 + 可选位移，位移用 `--ui-space-*`）；减少动态效果时只有一帧「不透明、无位移」、时长零，`playPresence` 不播放直接结束 |
| `pressStyle(pressed)` | 用 React 状态驱动按压时的 inline style，缩放取 `--ui-motion-press-scale`（0.97）；减少动态效果时返回空对象，不缩放 |
| `durationTokens`、`easingTokens`，类型 `MotionDuration`、`MotionEasing`、`MotionPhase` | 档位名到 token 名的映射，供检查脚本和类型约束使用 |

浮层、按压、页签、折叠、列表错峰已由共用组件和 `web/src/styles/motion.css` 接好，页面一般不直接调这些接口；只有自绘的动效才用上表的辅助函数。

## 2. 布局骨架

**PC（≥1024）**
- 外框固定不滚：左侧导航栏 + 右侧主区，主区画布统一 `--ui-surface-1`，页面不另加圆角外框。
- 页头全站共用 `DesktopPageHeader`：左标题 + 一行状态副文案，右侧视图切换或操作；底部一条分割线。可选子栏用 `SubHeaderBar`，紧贴页头，无独立外框，和滚动内容的接缝用 `--ui-seam`。见 web-layout-page-header-consistent。
- 内容区：看板、宽表流式铺满；PM 直连、群聊、收件箱、设置用阅读容器（最大宽 `--ui-card-w-wide`，居中）。聊天消息流、卡片右边缘和底部输入框共用同一宽度边界。
- 侧栏只放导航入口与「N 运行中 · M 排队」计数，不放队列位置。

**平板（769–1023）**
- 项目视图（群聊 / 看板 / 知识 / 自动化）用页头下方的 `SubHeaderBar` 切换，同层视图用下划线页签。

**手机（<768）**
- 一级页（工作台 / 收件箱 / 设置）：顶栏 + 内容 + 底部居中悬浮胶囊导航，固定 3 项：工作台、收件箱、设置。不放看板、知识库入口。
- 二级页（PM 直连 / 项目群聊 / 看板 / 空间 / 项目设置 / 任务详情）：共用 `MobilePageHeader`（返回 + 标题 + 至多 1~2 个图标操作），可选单行筛选条；隐藏底部导航。见 web-layout-mobile-tabbar-no-cover。
- 项目视图（群聊 / 看板 / 知识 / 自动化）共用顶栏标题下拉切换：当前项用勾号标记，选项聚焦用描边，待审状态用文字；筛选栏默认收起，点搜索 / 筛选时呼出。
- 按压反馈只做轻微透明度（`--ui-press-opacity`），不出现系统点击高亮。

滚动与溢出：web-layout-single-vertical-scroller、web-layout-no-horizontal-overflow、web-layout-scroll-rows-single-line。修复方式：web-layout-fix-on-component-constraints、web-layout-other-device-unchanged。

- 参与吸顶的页头与子栏按实际高度依次堆叠；主滚动区用整组实际高度预留定位空间，确保聚焦或跳转到的首行出现在栏组下方。群聊页头、筛选栏和输入区位于消息滚动区之外。

## 3. 设计语言

- **连续画布**：画布 `--ui-surface-1`，内容浮层 `--ui-surface-2`，靠留白和表面色差分层，不靠边框线。
- **单层容器**：卡片、设置分组、决策卡、验收卡都是单层圆角容器（`--ui-radius-card`），不出现外框套内框；卡内分区只用表面色差和间距。
- **不用通栏分隔**：内容区不出现全宽 `<hr>`、逐项 `border-b`；分组标题（项目名、设置分类、知识分组）是浮在留白上的小号次级文字，不套全宽灰底横幅。
- **内联引用**：消息、卡片、知识里提到任务号、bot、commit、PR 时渲染成可点的小胶囊或链接（任务号带状态点），不显示原始 `@` 文本或纯文本编号；悬停 / 聚焦显示最新状态。
- **思考状态**：bot 推理或排队时，在最新消息下显示一行无边框的动态状态（头像 + 当前步骤 + 第 n/N 步），点击才展开步骤；不生成带框的多行步骤卡。
- **没有解释性副标题**；输入框提示语用中文。
- 暗色主题：至少 4 档表面逐级变浅；浮层用低透明细边框，不靠黑阴影；`html` 声明 `color-scheme` 和根背景。

## 4. 基础规范（U）与去 AI 味（A）

已成为规则文件、不再在此重复：对比度（原 U-33）、状态不只靠颜色（原 U-34）、按钮层级（原 U-38）、触控热区（原 U-39）。

**布局**
- U-01 容器内边距 ≥ 1.25 × 子项间距；标签到输入用 `--ui-space-4`，字段组之间用 `--ui-space-20`~`24`。去掉所有边框后靠留白仍能分清层级。
- U-02 同级列表项靠间距和悬停底色区分，不逐项画线。
- U-05 嵌套圆角同心：内层 = max(0, 外层 − 内边距 − 边框)。
- U-06 卡片最多嵌套一层；外框低透明细描边；子区块不再加边框和阴影。
- U-07 键值详情用 `<dl>` 双列 Grid，标签不加冒号，窄容器退化为单列。
- U-09 页头和正文共用同一宽度容器，不各写一套 padding / max-width。
- U-10 滚动容器声明 `scrollbar-gutter: stable`，切换长短页无横向位移。
- U-11 长段正文行宽 45–75ch，用 `max-width` 不用固定宽。
- U-12 整屏高度：滚动页 `min-h-svh`，不滚的壳层用 `dvh`；铺满用 `w-full`，不用 `100vw`。
- U-13 图片、视频、可切换区域预留 `aspect-ratio` 或最小高度，加载前后下方元素位移为 0。

**排版**
- U-14 文字明度三级（`--ui-ink-1..3`），同一卡片字号不超过三级；≤14px 不用 700 及以上字重。
- U-15 动态数值、计数、时间、对齐的数字列用 `tabular-nums`。
- U-16 flex 行内截断：文本 `min-w-0`，单行 `truncate` / 多行 `line-clamp`，右侧元素 `shrink-0`，无空格长串 `[overflow-wrap:anywhere]`。
- U-18 文件名、哈希、分支名中间截断，保留尾缀，完整原文放 `title`。
- U-20 浏览器字号 200% 时文字不被裁切：不用固定高度加 `overflow-hidden`，用 `min-h-*`；按钮不写死宽度。

**颜色与层级**
- U-22 叠放头像用负间距 + 与容器底色同色的 ring，超出用 `+N`。
- U-23 吸顶区使用不透明表面，滚动定位按吸顶区的实际高度预留空间。看板标签、筛选和槽位摘要共用吸顶区，内容接缝位于摘要下方。群聊筛选与输入区在消息滚动区之外，接缝横贯内容区。吸顶区下的卡片容器加 `isolate`。
- U-25 只做布局的静态容器没有悬停态和手型光标；有手型的地方点了一定有动作。
- U-26 正常 / 通过项用中性低对比文字，只给异常项上语义色，并就近给修复入口。
- U-27 单视口高对比焦点 ≤ 3 处，`--ui-primary` 只给主焦点。

**交互**
- U-40 流式内容：贴底时跟随，用户一上滑立即脱离跟随，出现「回到底部」；列表 `role="log"`。
- U-43 聊天输入框只有一层外框，自增高到上限后内部滚动；按钮在底部独立栏，不压文字。
- U-44 不可用的菜单项写原因，不无声置灰。
- U-45 高频点击控件 `select-none`；正文、ID、代码、错误信息必须可选中复制。
- U-47 悬停和选中不改字重、字号、边框宽、横向 padding，邻项不位移。
- U-48 浮层、抽屉、聊天区内部滚动加 `overscroll-contain`。
- U-51 文案会切换的按钮（复制 / 已复制、保存中）宽度不变。
- U-55 渐进披露最多两层：主页面 → 一个 Sheet / Dialog，不在第二层再开模态。
- U-56 列表行最高频的 1–2 个操作外露，其余收进单层「更多」菜单。
- U-58 筛选、标签、分页状态写进 URL search，刷新和后退能还原。
- U-60 `prefers-reduced-motion` 下关闭浮层位移、按压缩放、页签滑动、折叠过渡、列表错峰和扫光，内容立即可见，继续显示加载与进度的文字反馈。

**表单与焦点**
- U-61 失焦或提交后才报错，改对立即清除；错误紧贴字段，`aria-invalid` + `aria-describedby`。
- U-63 编号类输入用 `type="text" inputMode="numeric"`，只有真数量用 `type="number"`。
- U-66 Enter 发送前判断 `isComposing`。
- U-67 每个输入框有可见 label；placeholder 只写格式示例。
- U-68 先整理格式（去空格、补 `https://`）再校验。
- U-70 提交失败保留全部输入，主按钮改「重试保存」。
- U-71 交互元素有 `focus-visible` 焦点环（`--ui-focus-width`），不裸写 `outline-none`。
- U-72 Tabs、单选组等复合控件整组一个 Tab 停靠点，方向键 + Home/End 切换。
- U-73 删除列表项后焦点落到相邻项，不掉回 body。
- U-74 模态弹窗锁焦点，Esc 关闭，关闭后焦点回到触发按钮。

**去 AI 味**
- A-01 按钮按对齐边由重到轻：右对齐左轻右重，左对齐左重右轻，竖排上重下轻，全站不混排。
- A-02 提示块、选中态和分区用全周细边和柔和底色。收件箱条目用单层卡片外框，直角色条从条目起始边内缩 `--ui-space-4`、从顶部内缩 `--ui-space-12`，高度统一取 `--ui-control-h-compact`，并配同一条目内的状态文字或可访问名称。已处理历史列表使用一个外框，列表项共享容器表面。
- A-03 删掉套话（「值得注意的是」「赋能」「无缝」）。
- A-04 界面文案客观克制，不卖萌、不连用感叹号。
- A-05 动词直说，不留内部黑话和未解释的字段名。
- A-06 不用装饰 emoji、`Sparkles` 类「AI」图标、凑数三段式。
- A-07 标题、按钮、标签、单句提示末尾不加句号。
- A-08 按钮用「动词 + 对象」，不用「确定」「提交」。
- A-09 错误提示写原因和下一步，不只写「出错了」。

## 5. 控件选型（C）

- C-01 按钮：统一 `Button`，变体 primary / secondary / ghost / danger，尺寸 md / sm；primary 每组至多一个（web-component-one-primary-button）；提交中按钮内原地转圈、`aria-busy`、宽度不塌；路由跳转用 `<Link>`。
- C-02 输入：`Label` + `Input` / `Textarea` / `Select`；字段错误用行内提示，不用 Toast。
- 候选项多且允许手输的字段：以标签和当前值组成摘要（未填显示「未设置」），手机与桌面共用右侧文字入口和触控尺寸，箭头随浮层展开翻转。浮层复用 Combobox 的搜索框和候选列表。输入框与候选列表同宽，候选列表高度上限取 `--ui-combobox-list-max-h`，支持方向键浏览和 Enter 选中。点选后回填字段并收起候选列表，保留字段和保存操作。错误贴近字段，保留输入并允许继续编辑。空仓库与搜索无匹配分别显示提示，有候选时每行达到触控尺寸。
- C-03 弹窗 / 抽屉：破坏性确认、短决策用 `Dialog`；详情、筛选、长表单手机用底部 `Sheet`、桌面用右侧 `Sheet`；Sheet 内的删除就地换成确认卡，不再弹 Dialog；不用 `window.confirm`；弹窗必须有标题。
- C-04 表格：用语义 `<table>`；少量属性用 `<dl>`；手机上逐条阅读的表转成键值卡片；横向滚动只在表格自己的容器里。
- C-05 空状态：数据列表经 `QueryView` 渲染四态。按容器三种规格：整页线框版、区块图标版（`--ui-empty-icon`）、侧栏迷你单行版。「还没有数据」（引导新建）与「筛选无结果」（重置筛选）文案不同。
- C-06 加载使用共用 `Skeleton`。同一占位线条等高，通过宽度与行数呼应内容结构。首屏条目按阅读顺序错峰，最多六条，其余立即显示。
- C-07 分页：管理列表、日志用分页；聊天历史可自动加载但保持阅读位置。
- C-08 提示：主动操作的回执用 Toast；外部异步事件进收件箱；自动刷新失败在内容顶部持续显示行内提示。
- C-09 Tooltip 只放只读短文字；有按钮或链接就用 Popover；手机上不靠 Tooltip 传达必要信息。
- Bot 槽位摘要行固定为 `--ui-control-h-touch` 高；详情在摘要行旁的 Popover 中查看，详情列表的数量变化只改变浮层内容。
- C-10 拨动即生效用 `Switch`（失败回滚并提示）；随表单保存的布尔项用 checkbox。
- C-11 切视图用下划线 Tabs，选中线沿页签行滑到下一项。筛数据用 Chip（web-component-tabs-and-chips）。
- C-12 标签四分：Badge 只读无悬停；Chip 可切换筛选（`aria-pressed`）；Pill 是高频胶囊动作；Tag 是可移除分类（带独立删除按钮）。
- C-13 详情：需连续切换多条记录时 PC 双栏、手机进详情页；偶尔看单条用 Sheet；需要可分享网址用整页路由。
- C-14 Markdown：聊天正文统一经 `components/chat/markdown.tsx`；只生成 React 元素，不用 `dangerouslySetInnerHTML`；代码块、表格在块内横向滚动。
- C-17 聊天图片：粘贴、拖入、按钮三条入口走同一校验；校验失败用输入框内行内提示；消息只存图片对象 ID；发送失败不清空文字和图片。
- C-18 看板排序：只在可排序列显示拖动手柄和「置顶」；触屏长按才提起，长按前的滑动交给页面；支持键盘拖动。
- 看板任务卡有具体排队原因时，在「置顶」同一行左侧显示宽度随内容变化的「排队原因」文字与箭头。使用原生文字折叠入口，悬停时文字切换到主文字色，保持无下划线和透明背景。与子任务共用 `MotionFold` 正文折叠和箭头反馈，原因在页脚下方沿卡片表面展开，卡内原有内容保持原位。入口命中区使用触屏与桌面控件尺寸 token。
- C-19 父子任务：子任务折叠在父卡下，不重复成卡；父卡显示「子任务 已完成/总数」进度和卡住提醒。
- C-20 聊天内卡片：共用 `ChatCard` 单层外框，宽度取 `--ui-card-w-*` 档位并跟随消息列；三级字阶；链接、证据、选项、按钮放进贴边区，只用表面色差；正文超过 3 行折叠。
- C-21 额度用量：占用条用 `role="meter"` 并写百分比；拿不到的值写「未知」并说原因（web-data-unknown-not-zero）；标注「引擎返回」或「本地估算」。
- C-22 错误页：只替换内容区，见 web-copy-error-fallback。
- C-23 PM 实时步骤：步骤用 `<ol>`，每步图标 + 文字；进行中默认展开、完成后收起，用户手动操作后以用户为准；流式正文整段替换，不按片段追加。

## 6. 细节打磨（P）

- P-01 短标题 `text-balance`，正文段落 `text-pretty`，正文行高约 1.5。
- P-02 带单侧图标的按钮用 `data-icon` 收窄图标侧内边距。
- P-03 浮层从触发元素方向短距离进入和退回，透明度一同过渡。贴边 Sheet 沿所在边移动，关联触发键时沿触发方向轻移。无触发元素的居中弹窗使用淡入淡出。
- P-04 低频高级选项收进折叠区；校验出错时自动展开。
- P-05 区块折叠共用 `MotionFold`，高度在零和内容自然高度之间过渡。原生 `details` 使用相同档位。折叠内容退出键盘顺序，展开后显示完整内容。
- P-06 时间显示相对时间，悬停 / 聚焦 / 点按显示带时区的绝对时间。
- P-07 收件箱已读、同列任务置顶和拖动排序即时反映操作结果。失败时回滚并提示，冲突时读取服务端结果。自动化启停可能影响实际执行，额度、权限和状态机操作也依赖服务端确认，这些操作等待确认后更新界面。
- P-08 Tooltip 冷启动有延时（不为 0），键盘聚焦立即显示。
- P-09 筛选请求进行时保留旧列表并设置 `aria-busy`，新结果到达后整批替换，失败时保留旧结果并提示。切项目时清空旧项目的数据。
- P-10 名单用 `Intl.ListFormat` 拼接，不手写 `join('、')`。
- P-11 新增颜色在 OKLCH 里固定亮度和色度只改色相，并加进 tokens.css。
- P-13 会放进不同宽度容器的卡片用 `@container` 判断自身宽度，不用视口断点。
- P-14 动画可随时打断，不用 `isAnimating` 拦截点击。
- P-15 空聊天可给 3–4 条与项目相关的建议，发出首条消息后收起。

## 7. 产品结构约定

- 看板：常驻 待办 / 进行中 / 验收中；合并中、已完成、已取消默认隐藏，由工具栏开关展开（来源 `lib/board-lanes.ts`）。隐藏列里有失败或阻塞任务时，开关上标数量提示，不能把问题藏起来。手机看板用标签页切列，不横向多列。
- 项目知识三个标签两端顺序一致：待审提案 / 生效知识库 / 变更历史；每个分组默认只显示最新几条，其余「查看全部 N 条」。
- 项目自动化桌面用表格，窄屏用键值卡片。启停用 `Switch`，同一行显示「启用」或「停用」；停用时下次运行显示「停用」，受保护的系统巡检显示「不可停用」。
- 决策卡选完后收成一行「已选择：xx」，点开才显示其他选项。
- 方案卡的问题区：候选项逐行排列，推荐项同时用勾选图标和文字标出；手机上问题区、回答框和操作之间的留白沿用现有间距档位压缩。提交回答后卡头显示「待重写」，完整的派发状态就近显示在回答原文下方。
- 自己发的消息不显示自己的名字，用户气泡统一一种主色调样式。
- 设置页：同一业务域收进一个单层容器，分组标题在容器上方，说明文字在容器下方；单个项目设置项多时按域拆成下钻入口；危险操作放在底部，就地二次确认。
- 已删除的实体（bot 等）：头像去色加虚线描边，名字后跟「（已删除）」；删除被拦截时写明原因并列出阻塞项。
- 前端功能先用 `web/src/mock/` 的数据跑通界面和加载、空、错误、超限各状态，再接真实接口；mock 数据不放在 `web/src/components/` 下。
- 效果图里的数字只是示例，以实际数据为准。
