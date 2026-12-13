# Cadora 项目 UI 规范

版本：T-1 · 2026-12-10
适用范围：`web/` 下全部界面代码。之后所有 UI 任务都按本文验收，验收时直接引用规则编号（如「违反 U-18」）。

**编号前缀**：U 基础规范（底线）· A 去 AI 味（底线）· C 控件选型 · P 细节打磨（仅收录适用于本仓库的条目）。
**规则写法**：每条规则都写成「当……时，应……」，并在末尾标出参考库来源案例 ID（`来源：<id>`，对应参考库中的 `/cases/<id>.md`，本次通过所在轨道文件读取）。
**优先级**：U、A 两类是底线，任何页面不得违反；C、P 两类是默认做法，要偏离须在 PR 描述里写明理由和对应编号。
**检查方式**：见第 7 节「自检清单」，每条规则有且只有一种主检查方式：`[grep]`（给出命令和通过条件）、`[命令]`（可执行命令）、`[人工]`（给出具体核对动作和通过条件）。

---

## 1. 来源与技术栈

### 1.1 仓库技术栈（2026-12-10 核对）

| 项 | 现状 | 依据 |
|---|---|---|
| 形态 | 手机优先的聊天式 PWA（Go 控制面 `cmd/`、`internal/` + React 前端 `web/`），桌面端左侧列表 + 右侧内容双栏 | `web/README.md`、`web/public/manifest.webmanifest`、`web/src/components/layout/index.tsx` |
| 框架 | React 19 + TypeScript 7（strict）| `web/package.json`、`web/tsconfig.app.json` |
| 构建 | Vite 8（`@vitejs/plugin-react`），包管理 pnpm，lint 用 oxlint | `web/package.json`、`web/vite.config.ts` |
| 路由 / 数据 | TanStack Router（hash 路由）、TanStack Query、Zustand | `web/src/router.tsx`、`web/src/lib/queries.ts`、`web/src/store/ui.ts` |
| 样式方案 | Tailwind CSS v4（`@tailwindcss/vite`，无 `tailwind.config`）+ CSS 变量 tokens（OKLCH，亮/暗两套，`.dark` 类切换）+ `tw-animate-css` | `web/src/index.css` |
| 组件库 | shadcn/ui，style `base-nova`，底层是 **Base UI**（`@base-ui/react`），已生成的组件在 `web/src/components/ui/`：avatar、badge、button、card、dialog、drawer、dropdown-menu、input、label、progress、scroll-area、select、separator、sheet、skeleton、sonner、switch、tabs、textarea、toggle、toggle-group、tooltip | `web/components.json`、`web/src/components/ui/` |
| 项目公共组件 | `web/src/components/common/index.tsx`：`PageHeader`、`Section`、`Segmented`、`Pill`、`StatusDot`、`TimeAgo`、`ListSkeleton`、`EmptyState`、`ErrorState`、`QueryView`、`CopyCommand` | 同左 |
| 图标 / 提示 / 文案 | lucide-react、sonner（`<Toaster position="top-center" />`）、i18next（目前只有 `zh` 一套文案，在 `web/src/i18n.ts`）| `web/src/main.tsx`、`web/src/i18n.ts` |
| 没有的东西 | 没有表格组件、没有分页组件、没有 Checkbox 组件、没有表单库（未安装 react-hook-form / zod）、没有动效库、没有虚拟列表库 | `web/package.json`、`web/src/components/ui/` |

本规范不引入任何依赖。需要表格时用 shadcn 的 `table` 组件（只生成一个使用 `cn` 的组件文件，不新增 npm 依赖）或原生 `<table>`；其余缺的能力用已安装的 Base UI 原语或原生 HTML 实现。

**与旧文档的关系**：`docs/ui-spec.md`、`docs/frontend-spec.md` 是此前的规范草稿。之后 UI 任务的验收以本文编号为准；两者冲突时以本文为准。

### 1.2 参考来源

参考库：https://ui.im0o.top 。按其 `/llms.txt` 的阅读说明「按场景批量查阅整条轨道时，直接读取 `/tracks/<track>.md`」，本次只拉了 4 条相关轨道，没拉全量 `/llms-full.txt`，也没拉灵感集轨道。实际拉取的文档见文末「附：实际拉取的文档」。

- 基础规范轨道（77 条）→ 第 2 节 U-01 ~ U-77，一条不删。
- 去 AI 味轨道（3 条）→ 第 3 节 A-01 ~ A-10（「编写 UI 文案」一条按原文 8 个要点拆成 A-03 ~ A-10，内容不删）。
- 组件用法轨道 → 第 4 节 C-01 ~ C-13。
- 细节打磨轨道（56 条）→ 第 5 节：适用的 15 条写成 P-01 ~ P-15，其余 41 条逐条写明不适用原因。

---

## 2. 基础规范（底线，U）

> 共 77 条，与参考库「基础规范」轨道一一对应。Tailwind 写法是在本仓库里的落地方式，数值以规则正文为准。

### 2.1 布局与间距

**U-01 内边距大于组内间距**　当容器（卡片、Sheet 内容区、表单分组）里有多个子项时，应满足：容器 padding ≥ 1.25 × 子项 gap（如 `p-5` 配 `gap-4` 以内，`p-4` 配 `gap-3`）；标签与输入框间距 4–6px（`gap-1`/`gap-1.5`）；不同语义组之间 20–24px（`gap-5`/`gap-6`，约为组内间距 3–4 倍）。禁止 padding 小于 gap，禁止为补偿间距逐行加分割线。通过标准：关闭所有边框和分割线后，仅凭留白仍能分清容器、分组、单项。来源：`padding-gap-proximity`

**U-02 用留白替代分割线**　当渲染同级列表项（会话列表、设置项、知识条目）时，应用 4–8px 统一间距加圆角悬停底色或交替浅底区分，禁止逐项 1px `border-b` / `divide-y`；只在跨语义的大区块之间用一条低对比 1px 线（`border-border`），线上下各留 ≥16–24px；容器已有边框或底色面差时，最后一项不得残留底边框。来源：`divider-whitespace`

**U-03 同行卡片用 subgrid 对齐**　当同一排有多张结构相同的卡片（标题 / 描述 / 底部操作）时，应在父级 Grid 下让卡片 `grid-row: span 3; grid-template-rows: subgrid; row-gap: 12px`（span 数等于卡片直接子元素数），列定义用 `repeat(auto-fit, minmax(240px, 1fr))`；禁止给卡片写死 `height`/`min-height` 来凑齐；不支持 subgrid 时用 `@supports not (grid-template-rows: subgrid)` 回退为纵向 flex 并给底部操作区 `margin-top: auto`。来源：`css-subgrid-cards`

**U-04 侧栏分组标题与图标共轴**　当侧栏（桌面左侧会话/项目列表）有分组小标题和菜单项时，应让二者共用同一水平内边距变量，标题文字左缘与菜单图标左缘落在同一竖线上；侧栏折叠为仅图标时隐藏分组标题（或改为 1px 居中短横线），菜单项改为 `justify-center`。来源：`sidebar-header-alignment`

**U-05 嵌套圆角同心**　当圆角容器里嵌套圆角子元素时，内层圆角应为 `max(0px, 外层圆角 − 内边距 − 边框宽)`（例：外层 `rounded-2xl` 18px + `p-2` 8px → 内层 10px，即 `rounded-lg`）；外层圆角 ≤ 内边距时内层归零；内层为全圆胶囊（`rounded-full`）或极小按钮时可保持自身圆角。来源：`concentric-radius`

**U-06 卡片最多嵌套一层**　当在卡片里再分区时，应只用背景明度差（`bg-muted`）、同心圆角或间距区分，禁止在带边框/阴影的卡片里再放带边框/阴影的子卡片；外层边框用低透明度细描边（本仓库 `border` 即 `--border`，暗色为 `oklch(1 0 0 / 10%)`）。通过标准：页面中不存在连续两层可见重边框，亮暗主题下轮廓清晰无生硬黑线。来源：`nested-cards-hairline`

**U-07 键值双列对齐**　当展示详情属性或元数据（任务详情、bot 详情、设置摘要）时，应用 `<dl>` + Grid 双列：`grid-template-columns: minmax(88px,120px) minmax(0,1fr)`（按组内最长标签在 88–140px 取定值），列距 12px、行距 8px、`align-items: baseline`；`<dt>` 用 `text-muted-foreground` 且不加冒号；`<dd>` 用主文字色、`m-0 min-w-0`，数值加 `tabular-nums`，长哈希/域名加 `[overflow-wrap:anywhere]`；外层 `@container`，容器宽 < 280px 时退化为单列（标签与值间距 2px，组间 10px）。禁止「标签: 值」内联拼接。来源：`key-value-alignment`

**U-08 列表悬挂左槽**　当渲染多行有序列表、要点清单、更新日志时，应给每条 `<li>` 用 `grid grid-cols-[20px_minmax(0,1fr)] items-baseline`（序号两位以上加宽到 26–28px），左槽放等宽序号或图标并降一级文字对比（`text-muted-foreground`），折行后的正文对齐同一竖线；禁止序号与正文内联拼接或 `list-inside`。来源：`hanging-indent`

**U-09 导航与正文共用容器**　当页面有顶栏和居中正文时，应抽出单一共享容器（统一 `max-width` 与左右留白，`width: min(100% - gutter*2, max)` + `mx-auto`），顶栏外壳通栏、内部套同一容器，正文、卡片栅格、页脚同样使用它；禁止给导航单独硬编码另一套 padding 或 max-width。来源：`shared-navbar-container`

**U-10 预留滚动条槽位**　当文档根或局部列表会增删行、或打开弹窗锁滚动时，应在 `html` 和该滚动容器上声明 `scrollbar-gutter: stable`，不手写脚本补 `padding-right`；顶栏与正文容器共用同一宽度基准，切换长短页时横向零位移。来源：`scrollbar-gutter-stable`

**U-11 长文行宽 45–75ch**　当展示文档、公告、知识条目正文、长段说明时，应给正文容器 `max-w-[62ch]`（45–75ch 之间）+ `mx-auto`；宽表格、代码块、配图可超出；用 `max-width` 不用固定像素 `width`。来源：`prose-measure-ch`

**U-12 稳态视口单位**　当设置整屏高度时，应：可滚动页面首屏用 `min-h-svh`（不用 `100dvh`）；只有不滚动的 App Shell、Modal、Drawer 用 `dvh`；水平铺满用 `w-full`，禁止 `100vw`（`w-screen`）。来源：`stable-mobile-viewport-units`

**U-13 媒体与可切换画板预留高度（0 CLS）**　当页面有 `<img>`/`<video>`/`<iframe>` 或可切换的展示区时，应在元素或外框上声明 `aspect-ratio`/固定高度（或 HTML `width`、`height`），内部 `w-full h-full object-contain|cover` 加中性占位底色；可切换画板和说明区锁定 `min-height`（说明区按 2 行预留，如 36px）；视频加 `preload="metadata"`；禁止等资源加载后再撑开。通过标准：加载与切换前后，下方锚点元素 `getBoundingClientRect().top` 变化为 0。来源：`reserved-media-stage-cls`

### 2.2 排版与截断

**U-14 三级字阶、字重与字距**　当排定页面文字时，应：文字明度只用三档（主 `text-foreground`、次 `text-muted-foreground`、确需第三档时新增 token，不用 `text-foreground/70` 这类透明度）；同一卡片内字号不超过三级；≥20px 标题用 `font-medium`/`font-semibold` + `tracking-[-0.025em]`；11–12px 全大写微标用 `font-medium` + `tracking-[0.06em]`~`[0.07em]`；≤14px 正文禁止 `font-bold`（700）及以上；禁止纯黑配合四种以上灰度制造层级。来源：`hierarchy-weight-tracking`

**U-15 等宽数字**　当显示会动态刷新的数值（计时、进度百分比、速率、角标计数、`TimeAgo`、token/费用统计）或需要纵向对齐的数据列（价格、金额、指标）时，应加 `tabular-nums`；金额与多列数值同时右对齐（`text-right`）。字体不支持 tnum 时用 `font-feature-settings: 'tnum' 1`，不得回退到等宽代码字体。来源：`tabular-numbers`

**U-16 Flex 截断必须 min-w-0**　当在横向 flex 行里截断文本时，应：文本子项 `flex-1 min-w-0`；单行用 `truncate`，多行用 `line-clamp-2`；右侧按钮/徽章/时间戳 `shrink-0`；无空格长串（URL）多行时加 `[overflow-wrap:anywhere]`。通过标准：输入 120 个无空格字符，卡片不溢出、省略号出现、右侧操作保持完整宽度。来源：`line-clamp-flex`

**U-17 多字号基线对齐**　当不同字号文字同行（大数值 + 单位、标题 + 更新时间）时，应用 `flex items-baseline gap-1`~`gap-2`，不用 `items-center`；大号数值 `leading-none tabular-nums`；同行有固定高度的图标/徽章时，该元素单独 `self-center` 或微调 `translate-y`。来源：`baseline-alignment`

**U-18 文件名、哈希中间截断**　当单行展示长文件名、构建产物名、长哈希 ID、分支名时，应用双段 flex（容器 `flex min-w-0 max-w-full`；前段 `flex-[0_1_auto] min-w-[3ch] truncate`；后段放扩展名或末 6–8 字符 `flex-none whitespace-nowrap`），省略号落在交界处；总长 < 12 字符或识别不出尾缀时退回尾部省略；外层保留完整原文 `title` 且可复制。来源：`middle-truncation`

**U-19 字体指标匹配防重排**　当引入任何自定义 Web 字体时，应为其配对本地兜底 `@font-face`（`local()` + `size-adjust`/`ascent-override`/`descent-override`/`line-gap-override`），在 `font-family` 中紧跟主字体声明，优先用工具（Fontaine / Capsize）计算指标，主字体 `font-display: swap`。（本仓库当前只用系统字体栈，未引入 Web 字体时本条自动满足。）来源：`matched-font-fallback`

**U-20 200% 字号不截断**　当容器里装文字时，应：不用固定像素 `h-*` + 多余 `overflow-hidden`，改 `min-h-*` + rem 内边距；`line-height` 用无单位倍数（正文 1.5–1.6，标题 1.25–1.35）；按钮和标签不写死 `w-*`，用 `min-w-*` + `px-*`；工具栏与标签组 `flex-wrap`。通过标准：浏览器默认字号调到 200% 后无文字被切或重叠。来源：`text-scaling-200`

**U-21 多语言变长与 RTL**　当写含文案的按钮、标签、导航项样式时，应用 `min-w-*` + `px-*` 而不是固定宽度，按钮组 `flex-wrap`；方向相关样式用逻辑属性（Tailwind 的 `ms-*`/`me-*`/`ps-*`/`pe-*`/`start-*`/`end-*`/`text-start`）；只对表示阅读方向的箭头图标在 `rtl:` 下 `-scale-x-100`，时钟、对勾、Logo 不翻转。来源：`rtl-text-expansion`

### 2.3 颜色、层级与主题

**U-22 头像叠层与计数角标**　当叠放头像（项目成员、bot 列表）时，应用约直径 −25%~−30% 的负左外边距（30px 头像配 `-ml-2`），加 `ring-2` 且 ring 色等于所在容器底色变量（如 `ring-background`/`ring-card`，不写死白色），超出 4–5 个以 `+N` 同尺寸计数收尾。数字角标 `min-w-[18px] h-[18px] px-[5px] rounded-full tabular-nums`，超 99 显示 `99+`。来源：`avatar-stack-badge`

**U-23 粘性顶栏与 isolation**　当滚动列表上方有 sticky 顶栏时，应：顶栏 `sticky top-0 z-10` 并有不透明或毛玻璃背景；所有内部用绝对定位或 z-index 的卡片/列表项容器加 `isolate`；禁止把顶栏 z-index 堆到 `9999` 掩盖问题，禁止用 `translateZ(0)` 代替 `isolate`。通过标准：卡片滚到顶栏下方时，卡片内任何角标或浮层都在顶栏之下。来源：`sticky-header-isolation`

**U-24 transform 困住菜单**　当卡片列表里的下拉菜单被相邻卡片遮挡时，应先查父卡片是否有 transform/filter/opacity/isolation 造成层叠上下文，再给父卡片 `relative` 并在菜单打开时抬升（`has-[[data-open]]:z-10`）；外层有 `overflow-hidden` 时把菜单渲染到 Portal（Base UI 的 `Menu.Portal`，本仓库 `DropdownMenuContent` 已用 Portal）；禁止只调大菜单自身 z-index。来源：`transform-stacking-trap`

**U-25 静态容器不加悬停态**　当元素只承担布局、分组或展示（卡片外壳、分区面板、摘要块）时，应保持默认光标，禁止 `hover:` 抬升/缩放/阴影/边框/背景变化，禁止在未绑定动作的 `<div>` 上加 `cursor-pointer`；悬停、按下、`focus-visible` 反馈只能挂在真正触发动作的 `<button>`、`<a>` 或整卡交互根元素上；整卡可点时用单一交互元素（或 stretched-link），内部次级按钮用更高层级独立响应。通过标准：凡出现手型或高亮的区域，点击任意位置都有明确动作。来源：`static-hover-trap`

**U-26 状态标签只标异常项**　当渲染检查清单、配置校验、健康状态列表（如 setup 页环境检查）时，应让正常/已通过项用低对比中性文字（`text-muted-foreground`），只给需要介入的异常项（警告、失败、过期、缺失）用语义色徽标，且同时带图标和状态文字，并在同行右侧就近给修复操作；禁止给正常项大面积渲染绿色/蓝色胶囊。来源：`selective-status-signal`

**U-27 灰度明度与焦点预算**　当评审任意界面时，应把截图去色后检查：单视口至少有一处明确主重心（主操作或核心数据），高对比焦点总数 ≤ 2–3 处；主强调色（`primary`）只给主焦点，次级元素用低饱和灰阶；正负、异常用克制的语义色；先定排版与明暗秩序，再加动效。来源：`visual-density-skeleton-test`

**U-28 深浅主题同步切换**　当切换主题（`web/src/store/ui.ts` 切 `html.dark`）时，应保证全页同一帧变色：方案 A 切换前给根元素加 `.theme-switching`（其下所有元素 `transition: none !important`），切换后读一次 `getComputedStyle(document.body).opacity` 再移除；或方案 B 在支持 `document.startViewTransition` 且未开启减弱动效时整屏 220ms 交叉淡化，否则回退方案 A。禁止依赖各组件自己的颜色 transition，禁止给 `*` 长期加颜色过渡。通过标准：DevTools Animations 10% 慢放下无局部滞后帧。来源：`clean-theme-switch`

**U-29 毛玻璃不在父级淡入**　当使用 `backdrop-blur` 的面板需要进出场动画时，应把 `backdrop-filter` 和 opacity 过渡挂在同一元素上，所有祖先进出场全程 `opacity: 1`；提供 `@media (prefers-reduced-transparency: reduce)` 降级为高不透明实色并关闭模糊，`prefers-reduced-motion: reduce` 下关闭过渡。来源：`backdrop-fade-pitfall`

**U-30 深色声明 color-scheme**　当页面或局部面板为深色时，应在对应根上声明 `color-scheme: dark`（浅色为 `light`），并在 `index.html` 配 `<meta name="color-scheme" content="dark light">`；浅色页里的固定深色区（如代码块面板）单独加 `[color-scheme:dark]`。来源：`dark-color-scheme-scrollbar`

**U-31 根节点背景与回弹底色**　当设置页面底色时，应在 `html` 上声明 `background-color: var(--background)` 和对应 `color-scheme`，`body` 透明或同色且 `min-h-dvh`；主题切换时同步更新 `html` 主题类和 `<meta name="theme-color">`；禁止只在 `#root`/`main` 上设底色。来源：`root-canvas-background`

**U-32 暗色界面靠表面明度分层**　当为暗色模式定义层级时，应至少三档由暗到亮的表面色（本仓库 `background` 0.16 → `card` 0.21 → `popover` 0.23），分别给页面、卡片、浮层/弹窗；浮层加低透明度 1px 边框和顶边微亮线（`shadow-[inset_0_1px_0_rgb(255_255_255/0.07)]`）；阴影只作辅助，禁止靠浓重黑阴影撑层次。来源：`dark-mode-elevation`

**U-33 WCAG 对比度**　当定义或使用文字、控件颜色时，应满足：正文、辅助说明、状态标签文字对比度 ≥ 4.5:1（核心正文尽量 7:1）；输入框边框、开关轨道、图标按钮边界与相邻背景 ≥ 3:1；亮暗主题分别取值，禁止一个半透明灰同时应付两套底色。来源：`contrast-ratio-wcag`

**U-34 颜色不是唯一信号**　当表达状态或错误时，应同时给形状不同的图标（`CheckCircle2`/`AlertTriangle`/`XCircle`）和简短文字，不能只画红黄绿圆点；表单错误除红框外还要错误图标、原因文字，以及 `aria-invalid="true"` + `aria-describedby`；图表与趋势用线型/图案/箭头辅助区分。来源：`colorblind-redundant-signal`

### 2.4 交互与反馈

**U-35 浮层锚点生长与按压反馈**　当下拉菜单、弹出层进出场时，应按展开方向设 `transform-origin`（Base UI 已提供 `origin-(--transform-origin)`），以 `translateY(-6px) scale(0.96)` + `opacity:0` 起始，进场 200ms `cubic-bezier(0.32,0.72,0,1)`、退场 140ms `cubic-bezier(0.4,0,1,1)`；列表错峰 `min(i,5)*30ms`，总延迟 ≤150–160ms；按钮 `:active:not(:disabled)` 缩放 0.97、80ms ease-out；`prefers-reduced-motion: reduce` 下去掉缩放、位移、错峰，只留短淡入淡出。来源：`directional-origin-motion`

**U-36 悬停子菜单安全多边形**　当实现悬停展开的子菜单或宽触发器 Hover Card 时，应实现带弧线容差的 Safe Polygon：指针 8–10px 缓冲 + 浮层 4 角凸包、外侧切边外凸 12–18px；只在指针靠近浮层时推进锚点；安全区内 80–100ms 停顿释放（每次有效移动重置）；禁止改用 300–500ms 固定关闭延迟；保留 `focus-within` 打开与 Esc 关闭。（本仓库当前菜单不含悬停子菜单；新增时适用。）来源：`submenu-safe-triangle`

**U-37 控件状态连续滑动**　当 Tab 高亮、分段控件选中块、菜单悬停底块、手风琴切换状态时，应用单一共享的绝对定位指示器，通过 `translateX`/`width` 变量过渡 320–420ms `cubic-bezier(0.32,0.72,0,1)`；内容面板 6–8px 位移 + 淡入（240–320ms）；手风琴用 `grid-template-rows: 0fr→1fr`（320ms，内层 `overflow-hidden min-h-0`）；减弱动效下直接切换。来源：`snap-vs-slide`

**U-38 按钮视觉层级**　当同一卡片、工具栏、弹窗底栏、Sheet 底部有多个按钮时，应至多 1 个实心主按钮（`Button` 默认 variant），其余用 `outline`/`secondary`/`ghost`，删除等不可逆动作用 `destructive` 并与主按钮拉开间距（必要时二次确认）；全部用原生 `<button>`（`Button` 组件）并写明 `type`；文字对比度 ≥4.5:1；`focus-visible` 焦点环 ≥2px；加载态 `aria-busy="true"` 且宽度不塌；禁用用原生 `disabled` 并降低不透明度；禁止两个实心主按钮并排，禁止只靠红底而不写动词（写「删除项目」不写「确定」）。来源：`button-hierarchy`

**U-39 触控热区**　当放置紧凑图标按钮时，视觉图标可为 16–24px，但实际热区在触屏（`pointer: coarse`）≥ 44×44px、桌面（`pointer: fine`）≥ 32×32px：手机布局用 `Button size="icon-touch"`/`size="touch"`，或用透明 `::after` 扩展热区；纯图标按钮必须有 `aria-label` 和可见 `focus-visible`；相邻按钮扩展后热区不得重叠，中心距桌面 ≥32px、移动 ≥44px。来源：`touch-target`

**U-40 流式输出底部锚点**　当聊天/对话区流式追加内容（PM 对话、项目群聊、任务运行日志）时，应：消息节点 `overflow-anchor: none`，列表末尾放 1px `aria-hidden` 锚点 `overflow-anchor: auto`；同时用 24px 阈值状态机：距底 ≤24px 为 pinned，新内容到达用 `scrollTo({behavior:'instant'})` 跟随，上滑超过阈值解除并在底缘居中显示带 `aria-label` 的「回到底部」按钮（点击或 End 键平滑回底并重新锁定）；容器 `role="log"` + `aria-live="polite"`；减弱动效下回底改 instant；列表为空或未超出容器时隐藏回底按钮；异步图片/代码块撑高不得误判为用户上滑。来源：`streaming-scroll-anchor`

**U-41 原地编辑标题**　当标题/名称是高频阅读、低频修改（项目名、bot 名、任务标题）时，应：静止态与编辑态共享字号、字重、行高、内边距和 1.5px 透明占位边框，切换零位移，悬停显示浅边框和编辑图标；点击或 Enter/Space 进入编辑并全选；Enter 或失焦提交（先 trim），Esc 还原；静止态触发器为带 `aria-label` 的 `<button type="button">`，编辑态 `<input>` 有 `aria-label`，结果经 `aria-live="polite"` 播报；trim 后为空则回滚不提交；处理 `isComposing` 防止中文选词误提交；保存失败回退旧值并给行内错误。来源：`inline-edit`

**U-42 密钥掩码展示**　当展示 API Key、Token、Webhook Secret 时，应：单行等宽容器，左侧 `min-w-0 flex-1 font-mono` 只读值区，右侧紧贴「显示/隐藏」「复制」按钮（热区 ≥32×32px）；默认掩码，只露前缀（如前 8 位）+ 末 4 位，中间固定 12–16 个 `•`（不泄露长度）；复制始终复制完整值，1800ms 内显示「已复制」后复位；显隐按钮 `aria-pressed` + 动态 `aria-label`，复制结果经 sr-only `aria-live="polite"` 播报；总长 ≤12 位时全掩码；剪贴板被拒时给明确提示。来源：`secret-field`

**U-43 自增高输入框单层外框**　当实现多行聊天/评论输入框时，应只保留一层外框（外层容器 `focus-within:` 统一高亮），内部 `<textarea>` `border-0 outline-none resize-none bg-transparent w-full`；按内容自动增高（最少 1–2 行，最高 120–180px），未到上限 `overflow-y-hidden`，到上限转 `overflow-y-auto`；发送与附件按钮放在底部独立 flex 栏，禁止绝对定位压在文字上；Enter 发送（非 `isComposing`），Shift+Enter 换行；提交清空后高度立即回到初始值。通过标准：连续输入 10 行，任何一行不被按钮遮挡，没有右下角拖拽柄。来源：`unified-autogrow-composer`

**U-44 菜单按可用性分组**　当菜单/动作列表里有受前置条件限制的项（未连仓库、权限不足、未选中对象）时，应把可执行项集中在顶部分组，不可用项归入分隔线后的底部分组，分组头说明共同前置条件并给就近解锁入口（或每项下写简短原因）；不可用项用 `aria-disabled="true"` 并拦截点击，保持键盘可达与可读；禁止无解释地置灰，禁止可用与不可用混排。来源：`grouped-availability-menu`

**U-45 交互控件禁止选中文字**　当实现高频点击控件（按钮、步进器、`role="tab"`、折叠头、拖拽柄、可点菜单项）时，应加 `select-none`（本仓库 `Button` 已带）；禁止对 `html`/`body`/主容器/整张详情卡/表格单元格/日志与报错区加 `select-none`，正文、ID、邮箱、密钥明文、代码、错误堆栈必须可复制；可点击行里含需复制的编号时，该子节点显式 `select-text`。来源：`interactive-user-select`

**U-46 悬停浮卡的离开边界**　当给列表中单项绑定悬停预览浮卡时，应把 `onMouseEnter/Leave/Focus/Blur` 绑在单个子项上（不能只挂在整行父容器），离开用 80–100ms 延迟关闭，进入相邻项时 `clearTimeout`；滚动或路由切换时立即清理并关闭。通过标准：悬停末项后移入同行空白处，浮卡 120ms 内收起。来源：`hover-leave-scope`

**U-47 悬停不推挤邻项**　当导航、筛选条、按钮组有悬停或选中态时，禁止在 `hover:` 上改 `font-weight`/`font-size`/`letter-spacing`/`border-width`/横向 padding；悬停只用已预留盒内的背景、文字色或下划线透明度；选中需加粗时，用 `inline-grid` 叠放隐藏的粗体副本（`aria-hidden` + `invisible` + `h-0`）预留宽度。来源：`hover-layout-shift`

**U-48 切断弹层滚动链**　当浮层、侧栏、下拉菜单、聊天记录区、弹窗内容有内部滚动时，应加 `overscroll-contain`；模态弹窗同时隔离背景滚动。来源：`overscroll-contain`

**U-49 移动端触控与视口**　当面向手机浏览器/PWA 时，应：全局 `-webkit-tap-highlight-color: transparent`（`index.css` 已有）并给交互控件 `active:` 轻量反馈；所有 `:hover` 视觉高亮只在 `(hover: hover) and (pointer: fine)` 下生效（Tailwind v4 的 `hover:` 默认已包在 `@media (hover: hover)` 内，自写 CSS 的 `:hover` 需手动包裹）；长内容页底部 Tab 栏下滑收成紧凑胶囊、上滑或点击展开；打开深色遮罩或抽屉时同步更新 `<meta name="theme-color">` 与安全区底色。来源：`mobile-web-polish`

**U-50 步进器边界**　当实现数值步进器时，应：数值区 `tabular-nums` + 固定 `min-w-*`；到 min/max 禁用对应按钮（`disabled`、`opacity-[0.36]`、`cursor-not-allowed`）并提示边界；按钮 `select-none` + `touch-action: manipulation`；按住 360ms 后每 75ms 连续步进，松手/移出/触界时清理定时器；实现 `role="spinbutton"` 与 ↑/↓/Home/End。来源：`stepper-bounds`

**U-51 状态文案按钮防抖宽**　当按钮文案或图标会切换（复制/已复制、保存/保存中/已保存）时，应让内部 `inline-grid place-items-center`，所有状态都渲染为同级子节点 `[grid-area:1/1]`，非当前态 `invisible opacity-0 aria-hidden`（不可 `display:none` 或条件卸载），由最宽状态撑起宽度；不用固定 px `min-width`；切换只做短促 opacity/scale 过渡，相邻按钮位移为 0。来源：`fixed-width-stateful-button`

**U-52 弹层栈逐层关闭**　当可能同时存在多层浮层（Sheet 里再开下拉菜单、弹窗里开 Popover）时，应按 LIFO 栈处理：Esc 与外部点击只分发给栈顶层；点击落在当前层或其子浮层、或打开它的触发器内不算外部点击；Esc 关闭顶层后焦点回到其触发器；上层为模态时外部点击不穿透到底层。（Base UI 的 Dialog/Menu/Popover 已内置该行为，自写浮层必须遵守。）来源：`layered-dismiss-stack`

**U-53 筛选表格斑马纹**　当可筛选的表格/列表用斑马纹时，应用原生 `hidden` 属性（或 `.is-filtered`）隐藏行，选择器写 `tbody tr:nth-child(even of :not([hidden]))`，表头留在 `thead`，斑马纹只作用于 `tbody tr`；禁止只改行内 `style.display`。来源：`filtered-zebra-striping`

**U-54 宽面板展开不重排文字**　当横向展开侧栏、信息面板、折叠条时，禁止直接对文本容器过渡 `width`；应由外层裁切容器（`overflow-hidden`，width 0 → `--panel-w`，320ms `cubic-bezier(0.32,0.72,0,1)`）包住内层定宽盒（`width: var(--panel-w); flex-shrink: 0`）；移动端 `--panel-w: min(248px, 65vw)`；收起态加 `inert`/`aria-hidden`；减弱动效下缩短或关闭。来源：`width-reveal-no-reflow`

**U-55 渐进披露限两层**　当设计列表详情、编辑、设置流程时，应：第一层为主工作区，第二层为单个 Sheet/Drawer 或 Dialog，禁止在第二层里再开第三层模态；第二层里的子配置用行内分段控件、内嵌列表或折叠区就地选择；超出单层容量时改独立子页面并给清晰返回；第二层支持 Esc、点遮罩关闭且关闭后焦点回到触发按钮。来源：`max-two-level-disclosure`

**U-56 高频操作外露**　当列表行或卡片有多个操作时，应把最高频的 1–2 个主操作直接外露在行尾（一次点击完成并即时反馈），其余低频或破坏性操作放进单层溢出菜单（`DropdownMenu`），禁止全部藏进单个「…」或「管理/更多设置」等泛称菜单，禁止二级悬浮子菜单；菜单项用动宾短语（「导出 JSON」「归档记录」）；溢出菜单支持外部点击和 Esc 关闭。来源：`primary-action-scent`

**U-57 树形侧栏缩进与引导线**　当实现多级树形侧栏（如知识目录树）时，应只在树根声明 `--pad`、`--icon`（16px）、`--gap`（8px），派生 `--delta: calc(var(--icon)/2 + var(--gap))`；每层竖向引导线锁在父级图标中心（`parent_icon_x + icon/2 − 0.5px`）；带图标子项左缩进对齐父级文字起线，纯文本子项为父图标中心 + `--delta`；展开 200ms、收起 150ms（`cubic-bezier(0.32,0.72,0,1)`）；禁止逐层硬写像素偏移。来源：`tree-sidebar-thread-geometry`

**U-58 筛选状态同步地址栏**　当列表页有标签、筛选、排序、分页时，应把条件同步到 URL 查询参数（本仓库用 TanStack Router 的 `validateSearch` + `navigate({ search })`）：加载时从 search 读取，缺省用默认值；切换时写入（省略默认值），刷新和复制链接能还原同一结果；后退能回到上一次筛选；搜索框连续输入用 `replace: true` 防抖写入，不把每个字压进历史。来源：`url-state-back-behaviour`

**U-59 宽表首列冻结**　当横向滚动的宽表需要保留行身份时，应：外层 `overflow-x-auto overscroll-contain`，表格 `border-separate border-spacing-0`；首列 `th`/`td` `sticky left-0` + 不透明背景（`bg-card`），表头 z-3、表体 z-2；只在 `scrollLeft > 2` 布尔翻转时更新状态，把首列右侧 12px 渐变接缝阴影 opacity 0→1；数值列右对齐 + `tabular-nums`。来源：`sticky-column`

**U-60 响应减弱动效**　当界面有动效时，应在 `motion-reduce:`（`prefers-reduced-motion: reduce`）下去掉大幅 translate、scale、旋转、视差，面板切换改为约 140ms 纯 opacity；禁止 `* { animation: none !important }` 一刀切，加载转圈、进度条、状态脉冲等反馈保留（可降频）；JS 动画通过 `matchMedia('(prefers-reduced-motion: reduce)')` 走简化分支。来源：`reduced-motion-fallback`

### 2.5 表单

**U-61 失焦校验、即时消错**　当表单字段需要校验时，应为每个字段维护 touched：首次输入过程中不报错；字段首次 `onBlur` 或整表提交后，值不合法才就地显示具体修正建议；处于错误态时，`onChange` 中一旦重新合法就立即清除错误；输入框 `aria-invalid={showError}` + `aria-describedby` 指向固定 id 的错误容器，错误容器 `role="alert"` 或 `aria-live="polite"`；禁止只靠红框表达错误，禁止校验失败时清空输入；提交失败时焦点移到第一个无效字段。来源：`inline-validation`

**U-62 超限尾段高亮计数**　当输入有字数上限（任务描述、知识条目）且需展示计数时，应不用原生 `maxLength` 截断，允许超出并保留完整草稿、禁用提交；用镜像层（`aria-hidden`、`pointer-events-none`，与 textarea 排版和 padding 完全一致并同步 `scrollTop`）把 `slice(limit)` 部分以 `<mark>` 警示色标出；底部放 `tabular-nums` 剩余字数（临近上限换强调色、超限换警示色）和环形进度。（仅用于限制长文本输入；名称类短字段的硬上限见 C-02。）来源：`character-counter`

**U-63 编号类输入禁用 number**　当输入邮编、验证码、手机号、卡号等「字符编号」时，应用 `type="text" inputMode="numeric"` + `pattern` + 合适的 `autoComplete`（验证码 `one-time-code`），`onChange` 中按规则清洗非数字，按字符串保存（保留前导零，不 `Number()`），加 `tabular-nums`。`type="number"` 只允许用于真正的数量（价格、数量、阈值）。来源：`inputmode-numeric`

**U-64 输入框宽度按内容配比**　当表单里同时有长短字段时，应：长字段（邮箱、URL、命令、地址）占满整行；短定长字段按预期字符数估宽（MM/YY 约 8ch、CVC 约 6ch、邮编约 9ch），用 Grid 按语义同行配对；统一盒模型与 `tabular-nums`，窄容器用 `auto-fit` 或断点换行；保留完整 label 与左缘对齐，不靠缩小字号硬塞。来源：`proportional-inputs`

**U-65 长数字分段**　当展示或输入银行卡号、账号、手机号等长数字时，应：展示态 `tabular-nums` 并按 4 位（卡号）或 3-4-4（手机号）插空格分组，复制时写入去空格的纯数字；输入态 `type="text" inputMode="numeric"`，格式化后按光标左侧数字个数还原光标（`setSelectionRange`）；粘贴带空格或连字符的文本自动清洗重排。来源：`digit-grouping`

**U-66 输入法组合态防误触**　当输入框支持 Enter 发送或实时搜索时，应封装 `isComposing(e)`（`e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229`），在 keydown 处理 Enter 前先判断并 return；输入即搜在组合态跳过中间事件，`compositionend` 时用完整值补触发一次；组合态期间不截断或格式化输入内容。来源：`ime-composition-guard`

**U-67 标签不能用 placeholder 代替**　当放置任何输入框时，应有可见的 `<label htmlFor>`（或 `Label` 组件）绑定唯一 id；placeholder 只写格式示例（如「例：https://api.example.com/v1」），不写字段名或必填要求；位数、格式规则放在输入框下方提示文字并用 `aria-describedby` 关联；点击标签能聚焦输入框；亮暗主题下文字对比达标。来源：`label-vs-placeholder`

**U-68 自动整理输入格式**　当字段有格式要求时，应先整理再校验：URL 去首尾空格、缺协议头时补 `https://`；编号类字段去空格、短横线并统一大小写与半角；不在用户输入中途改写内容打断光标（可在下方预览将提交的值）；只有整理后仍不合法才报错。来源：`forgiving-input-formats`

**U-69 确认按钮写清动作**　当弹出确认弹窗时，应：标题直接写操作和对象（「永久删除 3 份草稿？」）；主次按钮写「动词 + 对象」（「保留草稿」「删除 3 份草稿」），不用「确定/取消/是/否」，避免双重否定；不可逆删除用警示色（`variant="destructive"`）并加 `whitespace-nowrap`（`Button` 已带）。来源：`action-led-button-copy`

**U-70 报错保留输入并可重试**　当表单提交失败时，应保留用户已填的所有值；把技术错误码（422 等）换成说明原因并告知「内容已保留」的直白文字；不在提示条放「重试」又在底栏放「保存」，而是把主按钮切成「重试保存」，用户改动任一字段后恢复为「保存」。来源：`recoverable-error-state`

### 2.6 键盘与焦点

**U-71 焦点环**　当为交互元素定义焦点样式时，应用 `focus-visible:`（本仓库约定 `focus-visible:ring-3 focus-visible:ring-ring/50`，或 `outline-2 outline-offset-2`），禁止无替代的 `outline-none`；在 `overflow-auto/hidden` 容器内且无横向内边距的列表行、侧栏菜单项用内嵌焦点环（`outline-offset:-2px` 或 `ring-inset`）防裁切；亮暗主题下都清晰可见。来源：`focus-ring-visible`

**U-72 Roving Tabindex**　当实现复合控件组（工具栏、标签栏、单选组、`Segmented`）时，应：容器有语义角色和 `aria-label`；只有当前项 `tabIndex=0`，其余 `-1`，整组只占一个 Tab 停靠点；←/→（或 ↑/↓）与 Home/End 循环移动并 `preventDefault()`、主动 `focus()`，忽略带 Ctrl/Meta/Alt 的按键；点击或聚焦任一项同步当前索引；项被移除或禁用时 `tabIndex=0` 回退到下一个可用项。（Base UI 的 Tabs、ToggleGroup、RadioGroup 已内置。）来源：`roving-tabindex`

**U-73 删除后焦点恢复**　当删除列表项、标签、可关闭标签页时，应：删除前判断焦点是否在该项内，是则记下索引；DOM 更新后（`useLayoutEffect`）若焦点掉回 `body`，按「顶替原位的项 → 新的末项 → 空态兜底控件」顺序选落点，`focus({ preventScroll: true })`，使键盘用户能连续删除。来源：`focus-recovery`

**U-74 弹窗锁焦点与返回焦点**　当打开模态弹窗时，应：用原生 `<dialog>.showModal()` 或 `role="dialog" aria-modal="true" aria-labelledby`（本仓库用 Base UI `Dialog`/`Sheet`/`Drawer`，均满足），背景 `inert`；打开后焦点进入第一个可操作控件；Tab/Shift+Tab 在弹窗内循环，Esc 关闭；关闭后焦点回到触发按钮，触发按钮已不存在时移到相邻项或区域容器。来源：`modal-focus-trap-return`

### 2.7 性能

**U-75 虚拟滚动边界钳制**　当实现自定义虚拟列表的滚入可视区逻辑时，应：最大滚动值取 `Math.max(0, el.scrollHeight - el.clientHeight)`，不用占位高度减视口；写 `scrollTop` 后把回读的 `el.scrollTop` 存入状态，不存未钳制的目标值；滚动监听用 `requestAnimationFrame` 合并。通过标准：程序选中末项后 `scrollHeight − clientHeight − scrollTop === 0` 且顶部无空白。来源：`virtual-scroll-clamp`

**U-76 高频交互性能四查**　当上线搜索弹窗、长列表、悬浮面板等高频交互时，应逐项核对：① 全屏遮罩用纯半透明暗色，禁止全屏 `backdrop-filter` 叠 opacity 动画，独立浮层加 `contain: layout style paint`；② 超过 30 条带图标/缩略图的列表用定高虚拟滚动，同时挂载 10–20 行（需引入虚拟列表库时另立任务）；③ 搜索索引在数据变更时一次性预建，不在 `onChange` 里重复拼接大段文案，高频局部状态下沉到独立组件或纯 CSS；④ 禁止在 `onMouseEnter` 链路调用 `scrollIntoView`，只在键盘导航时按行高计算滚动，滚动回调用 rAF 节流。来源：`ui-perf-bottlenecks`

**U-77 布局读写分批**　当计算瀑布流跨度、动态行高或批量定位元素时，禁止在同一循环里交替读几何属性和写样式；应先一轮只读（`offsetHeight`/`getBoundingClientRect()` 存数组），再一轮统一写，整组包在 `requestAnimationFrame` 内。来源：`layout-thrashing-batch`

### C-19 父子任务（看板折叠 / 进度 / 执行顺序）

- **推荐控件**：`web/src/components/task/index.tsx` 的 `SubtaskFold`（看板父卡内折叠区）与 `SubtaskProgressLine`（只读进度），详情页 `pages/task.tsx` 的 `SubtaskSection`；数据用任务的 `parentId`（只有一层），分组与计数走 `lib/queue.ts` 的 `subtasksByParent`、`subtaskProgress`。
- **场景 → 选择**
  - **看板不重复占卡**：父任务在同一列表里时，子任务不再单独成卡（三列与「已完成」都一样）；父任务不在列表里的子任务照常成卡。拖动排序的列内位置按折叠后可见的卡片计算（C-18）。
  - **进度**：父卡在说明下方显示 `ListTree` 图标 +「子任务 已完成/总数」（`tabular-nums`，U-15）+ 48px 细进度条（`aria-hidden`，读屏读 sr-only 完整句）；已取消的子任务不计入总数，详情里写明。全部完成时换 `CircleCheck` + `text-success`「已全部完成」，进度条换 success 色（U-34：图标 + 文字，不只靠颜色）。
  - **折叠展开**：进度行本身是折叠头——原生 `<button type="button" aria-expanded aria-controls>`（`board-btn` 热区，触屏 ≥ 44px、桌面 ≥ 32px，U-39；`select-none`，U-45），右侧「展开 / 收起」+ 旋转箭头；默认收起。面板用 `grid-template-rows: 0fr→1fr` 240ms（P-05、U-37，减弱动效下直接切换），收起时加 `inert` 不进 Tab 顺序（P-04）。
  - **父任务链接**：子任务行与独立子卡用「属于 T-xx」小标签链接到父任务详情，使用独立的 `Link`，与子任务链接并列，热区至少 44px（U-39、U-71）。按项目与父任务在当前标签页会话内记忆展开状态。
  - **折叠区行**：每行是一个 `<Link>` 跳子任务详情：编号（等宽）+ 标题（`flex-1 min-w-0 truncate` + `title`，U-16）+ `TaskStateBadge`（`shrink-0`）。行在父卡内不加边框和底色，只有悬停/按下底色，圆角与卡片同心（`radius − 6px`，U-05、U-06），行间 2px 间距不用分割线（U-02）。
  - **卡住提醒**：当子任务卡住时，父卡顶部显示警示图标、数量和逐项链接（编号、执行 bot、已有原因，U-34、U-39）。折叠区和详情行用警示色显示原因，保留原有悬停效果。没有卡住的子任务时隐藏提醒。
  - **执行顺序**：折叠区和父任务详情按依赖顺序列出子任务，设计先于依赖它的开发任务。详情标题行右侧放同一个进度组件，整块是一张卡，整行 `<Link>`（≥ 44px，带状态徽标和右箭头），不按状态分组。子任务详情顶部显示「父任务 T-x 标题」返回链接。
- **禁止**
  - 禁止子任务在看板上既折叠在父卡下又单独成卡。
  - 禁止把折叠区做成带边框的卡中卡（U-06），或把折叠头的按钮嵌进标题 `<Link>`（C-18）。
  - 禁止只用颜色表示「全部完成」。

---

## 3. 去 AI 味（底线，A）

> 与参考库「去 AI 味」轨道 3 条对应；第 3 条「编写 UI 文案」的 8 个要点拆成 A-03 ~ A-10，内容不删。

**A-01 按钮按对齐边由重到轻**　当排布同一操作组的多个按钮时，应让主按钮紧贴对齐边、向内由重到轻：① 右对齐组（Dialog 底栏、卡片右下角、提示条右侧）左轻右重：`ghost`/`link` → `outline` → 实心主按钮贴右缘，禁止实心主按钮在左、右侧拖一个弱文本链接；② 左对齐组（长表单底部、页面主 CTA）左重右轻：实心主按钮贴左缘并与输入框左对齐 → 次要按钮/文本链接在右；③ 纵向堆叠（手机底部 Sheet、窄弹窗）上重下轻：全宽主按钮置顶 → 弱文本次要按钮置底；④ 全产品统一，不混排。来源：`button-weight-order`

**A-02 不用左侧彩色竖条**　当做提示块（Callout/Banner）、卡片分区、侧栏或列表的 hover/active 态时，禁止用单侧彩色粗竖线（`border-l-2/3/4`、左侧绝对定位竖条）做装饰高亮；提示块改用全周 1px 低对比细边 + 柔和底色面差 + 克制的小图标/标题字重；导航项、列表项的 hover/active 改用圆角柔底填充（如 `rounded-lg bg-muted` 或 `color-mix(in oklab, var(--foreground) 7%, transparent)`）配合文字明度提升，保持零位移。来源：`left-accent-bar-slop`

**A-03 删除空转开场和模型套话**　当编写或审查任何界面文案（标题、按钮、表单提示、Toast、错误、空态、弹窗）时，应删掉空转开场和套话，如「此外」「值得注意的是」「赋能」「无缝衔接」「开启……之旅」。来源：`writing-ui-copy`

**A-04 客观克制，不卖萌不轰炸**　当编写界面文案时，应保持客观克制，禁止过度口语、感叹号轰炸、拟人卖萌（「搞定啦！」「哎呀，开小差了」「我再想想」）。（bot 在聊天消息里的人设语气不属界面文案，不受本条约束；但 bot 的状态标签、按钮、Toast 属于界面文案。）来源：`writing-ui-copy`

**A-05 动词直说，不名词化，不留黑话**　当文案描述动作时，应直接用动词（「执行删除操作」改为「删除」），不留模糊指代和内部黑话（如未解释的内部代号、字段名）。来源：`writing-ui-copy`

**A-06 不用装饰 emoji 和凑数三段式**　当编写标题和说明时，禁止装饰性 emoji，禁止强行凑数的三段式标题（如「重点掌握这三件事」）。来源：`writing-ui-copy`

**A-07 短文本不加句号**　当文本是标题、按钮、标签、表单辅助提示、单句 Toast、空态标题或任何单句文案时，末尾不加中文句号「。」；只有两句及以上的连续说明保留句号。来源：`writing-ui-copy`

**A-08 按钮用具体动词**　当编写按钮文案时，应用具体动词或「动词 + 对象」（「删除」「保存设置」「添加 bot」），避免空泛的「确定」「提交」「是/否」。来源：`writing-ui-copy`

**A-09 错误提示说清原因和下一步**　当编写错误提示（Toast、行内错误、`ErrorState`）时，应同时写清客观原因和下一步操作（如「请求超时，请检查网络后重试」），不能只写「出错了」「操作失败」。来源：`writing-ui-copy`

**A-10 占位符不重复标签**　当输入框已有标签时，placeholder 不得重复标签内容，直接给格式示例（标签是「工作邮箱」时，placeholder 写 `name@company.com`）。来源：`writing-ui-copy`

---

## 4. 控件选型（C）

> 依据参考库「组件用法」轨道，结合本仓库已有组件给出：推荐控件 → 什么场景用什么 → 禁止用法。「该用 A 不用 B」的表述都可以直接用于验收。

### C-01 按钮

- **推荐控件**：`@/components/ui/button` 的 `Button`。
- **场景 → 选择**
  - 操作组唯一的主动作（发送、创建任务、保存设置）→ `variant="default"`（实心），每组至多 1 个（U-38）。
  - 次要动作（取消、返回、导出）→ `variant="outline"` 或 `secondary`；更弱的第三级 → `ghost`。
  - 删除、撤销权限等不可逆动作 → `variant="destructive"`，与主按钮拉开间距，经 C-03 的确认 Dialog 执行。
  - 行内文字跳转 → `variant="link"`；真正的路由跳转用 TanStack Router 的 `<Link>`（渲染 `<a>`），不要用按钮 `onClick` 里 `navigate()` 冒充链接。
  - 手机布局 → `size="touch"`（44px 高）/ `size="icon-touch"`（44×44）；桌面紧凑区可用 `default`/`sm`/`icon`，但热区要满足 U-39。
  - 带图标 → 图标子元素加 `data-icon="inline-start"` / `"inline-end"`，让组件内置的非对称内边距生效（P-02）。
  - 提交中 → 按钮内原地换 `Loader2 animate-spin`，`aria-busy="true"`，宽度不塌（U-51、C-06）。
- **禁止**
  - 禁止同一组出现两个实心主按钮（用 `outline` 而不是第二个 `default`）。
  - 禁止用 `<div onClick>`/`<span onClick>` 做按钮（用 `Button` 或原生 `<button type="button">`）。
  - 禁止按钮文案写「确定」「提交」（用「动词 + 对象」，A-08）。
  - 禁止用颜色区分主次以外的语义（如用绿色按钮表示「安全」）。

### C-02 输入框与表单校验提示

- **推荐控件**：`Label` + `Input` / `Textarea` / `Select`（`@/components/ui/*`）；开关类见 C-10。需要表单级校验时，可用已安装的 `@base-ui/react` 自带的 `Field`/`Form` 原语，或手写 touched 状态；不引入 react-hook-form、zod 等新依赖（要引入须另立任务）。
- **场景 → 选择**
  - 单行文字 → `Input`；多行 → `Textarea`；聊天输入 → U-43 的单层外框自增高 textarea。
  - 固定选项 ≤5 且标签短 → `Segmented`/`ToggleGroup`（C-11）；选项多或长 → `Select`。
  - 编号类（验证码、手机号）→ `type="text" inputMode="numeric"`；数量（价格、阈值）→ `type="number"`（U-63）。
  - URL → `type="url" inputMode="url"`，提交前自动补协议头（U-68）。
  - 名称类短字段（项目名、bot 名）可以用 `maxLength` 硬限制；长文本有上限时按 U-62 显示计数，不截断。
  - 字段 3–8 个且互不依赖 → 单页表单分组排列；后续字段依赖前面选择或流程长 → 分步向导（顶部标进度、可回跳、保留已填、卡片高度不变）。
- **校验提示（U-61、U-34、U-67）**
  - 时机：失焦或提交后才报错，改对时在输入中立即清除。
  - 位置：错误文字紧贴字段下方（替换或位于辅助提示之后），`text-destructive` + 错误图标 + 原因 + 修正建议。
  - 属性：`aria-invalid`、`aria-describedby` 指向错误容器 id，错误容器 `role="alert"`；提交失败时焦点移到第一个无效字段。
  - 整表提交失败（接口错误）→ 保留输入，主按钮变「重试保存」（U-70），不用 Toast 代替字段错误。
- **禁止**
  - 禁止用 placeholder 代替 label（用 `Label` 而不是 placeholder）。
  - 禁止边输入边报错；禁止只用红框表示错误；禁止用 Toast 提示「某字段格式错误」（用行内错误而不是 Toast）。
  - 禁止校验失败清空输入；禁止「提交」按钮在字段未填时一直置灰而不说明原因（要么可点后定位到错误字段，要么在按钮旁说明缺什么）。

### C-03 弹窗 / 抽屉

- **推荐控件**：`Dialog`（居中模态）、`Sheet`（`side="bottom"` 手机底部抽屉 / `side="right"` 桌面侧抽屉）、`Drawer`（需要手势拖拽关闭的手机底部抽屉）。三者都基于 Base UI，自带焦点锁定、Esc 关闭、焦点归还（U-74）。
- **场景 → 选择**
  - 破坏性确认（删除、撤销权限）、2–3 个字段的关键短决策 → `Dialog`，桌面 `max-w-[420px]`~`[480px]`，按钮按 A-01 与 U-69。
  - 详情查看、筛选、长表单（添加 bot、模型提供方设置、写知识条目）→ 手机用底部 `Sheet`/`Drawer`（`max-h-[85dvh]` 左右，内容区 `overflow-y-auto overscroll-contain`，底部 `pb-safe`）；桌面用右侧 `Sheet`（宽 360–440px）。
  - 需要连续切换多条记录（收件箱、任务排查）→ 左右分栏（桌面）而不是每次开抽屉；详情含长表单、多标签页或需要可分享网址 → 独立页面（hash 路由），顶部带返回。
  - 浮层里只有只读短说明 → Tooltip（C-09），不是 Dialog。
- **禁止**
  - 禁止把只读详情塞进居中 `Dialog`（用 Sheet 或页面）。
  - 禁止在 Dialog/Sheet 内再开第三层模态或嵌套 Drawer（U-55）。
  - 禁止使用 `window.confirm`/`window.alert`（用 `Dialog`）。
  - 禁止不可逆流程靠点遮罩直接提交；不可逆流程必须显式点击按钮。
  - 禁止弹窗缺少标题（`DialogTitle`/`SheetTitle` 必填，作为 `aria-labelledby`）。

### C-04 表格

- **推荐控件**：仓库目前没有表格组件。需要表格时用 shadcn `table`（`pnpm dlx shadcn@latest add table` 生成 `src/components/ui/table.tsx`，只依赖 `cn`，不新增 npm 依赖）或语义化原生 `<table>/<thead>/<tbody>/<th scope>`。
- **场景 → 选择**
  - 少量属性、单条记录 → 不用表格，用 `<dl>` 键值双列（U-07）。
  - 手机宽度（375px）逐条阅读完整信息为主（运行记录、用量明细）→ 每行转成键值卡片，去掉横向滚动。
  - 需要跨行对比多列数字 → 首列冻结 + 其余列横向滚动（U-59），数值列右对齐 `tabular-nums`。
  - 主字段足以辨认条目 → 窄屏隐藏次要列，每行提供带 `aria-expanded` 的展开按钮。
  - 可筛选且有斑马纹 → U-53。条数多时配合 C-07 分页。
- **禁止**
  - 禁止用 `div` + Grid 拼出没有表格语义的数据表（用 `<table>` 而不是 div 表格）。
  - 禁止硬压列宽导致文字竖排或逐字折行；禁止页面级横向溢出（横向滚动只能在表格自己的滚动容器内）。
  - 禁止逐行 `border-b` 重线 + 外框 + 阴影三重叠加（U-02、U-06）。

### C-05 列表空状态

- **推荐控件**：`EmptyState`（`@/components/common`），并且数据列表一律经 `QueryView` 渲染，保证加载 / 错误 / 空 / 内容四态都处理。
- **场景 → 选择**
  - 整页主视图为空（首次进入、无项目）→ 线框版：低对比线框示意数据形态 + 标题 + 一句说明 + 唯一主操作。
  - 页面内常规区块为空 → 图标版：`EmptyState`（图标容器 + 标题 + 一句说明 + 可选 CTA），不画大插图。
  - 侧栏或紧凑小卡为空 → 迷你版：单行 16px 图标 + 简短标题 + 紧凑按钮，不写说明段落。
  - 筛选/搜索无结果 → 说明「没有匹配的结果」并给「清除筛选」操作，不能与「还没有数据」用同一文案。
  - 聊天空态 → 可放建议提示（P-15）。
  - 加载失败 → `ErrorState`（带重试），不得显示成空态。
- **禁止**
  - 禁止只写「暂无数据」而不说明下一步；空态标题不加句号（A-07）。
  - 禁止把加载中或加载失败渲染成空态（用 `QueryView` 而不是手写 `data?.length ? … : <Empty/>`）。
  - 禁止空态里放多个并列主按钮。

### C-06 加载态

- **推荐控件**：`Skeleton` / `ListSkeleton`（首次加载）、按钮内 `Loader2` + `animate-spin`（提交中）、`Progress`（可量化长任务）、TanStack Query 的 `placeholderData: keepPreviousData`（重新拉取）。
- **场景 → 选择**
  - 结构明确的列表/卡片首次加载 → 与真实内容等高的 Skeleton，数据到达原地替换（0 CLS）；传给 `QueryView` 的 `loading`。
  - 0.3–3s 的按钮提交 → 按钮内原地换 Spinner，宽度锁定（U-51）；<300ms 的响应延迟 250ms 再显示 Spinner。
  - >3s 且可量化（导入、上传、批量处理）→ `Progress` + `tabular-nums` 百分比。
  - 筛选、排序、翻页导致的二次拉取 → 保留旧列表（P-09），容器 `aria-busy`，顶部 2px 细进度条。
  - 后台长任务（bot 运行中）→ 状态标签 + 运行日志流（U-40），不阻塞页面。
- **禁止**
  - 禁止整页居中大 Spinner 代替结构明确的首屏（用 Skeleton 而不是 Spinner）。
  - 禁止二次拉取时卸载列表换成 Spinner（用 keepPreviousData 而不是清空重绘）。
  - 禁止 Skeleton 高度与真实内容明显不同导致跳动；禁止可量化任务只显示无限转圈。

### C-07 分页

- **推荐控件**：仓库目前没有分页组件。按场景选「分页 / 加载更多 / 无限滚动」之一，分页状态写进 URL search（U-58）。
- **场景 → 选择**
  - 管理类列表、日志、搜索结果（运行记录、知识条目检索、用量明细）→ 分页：`page` 同步到 URL，显示总条数和页码，页脚随时可点；手机端可简化为「上一页 / 第 N 页，共 M 页 / 下一页」，按钮用 `Button size="touch"`。
  - 需要连续往下看又要保留页脚的列表（任务列表、收件箱）→「加载更多」按钮，写明已加载与剩余条数（「再加载 20 条（剩 35 条）」），由用户决定是否继续，加载中按钮内 Spinner。
  - 没有固定终点的内容流（聊天历史向上翻更早的消息）→ 可自动加载，但必须保持当前阅读位置不跳动，从详情返回时恢复滚动位置；重要导航不能放在会被无限加载推走的底部。
- **禁止**
  - 禁止后台表格、日志用无限滚动（用分页而不是无限滚动）。
  - 禁止分页状态只存在组件 state 里，刷新即丢（用 URL search 而不是本地 state）。
  - 禁止翻页时清空列表显示整页 Spinner（C-06）。

### C-08 消息提示 / Toast

- **推荐控件**：`sonner` 的 `toast`（`<Toaster position="top-center" />` 已在 `main.tsx` 挂载）；外部异步事件用收件箱（`/inbox` 页）作为 Notification 通道。
- **场景 → 选择**
  - 用户主动操作后的即时结果回执（已保存、已复制、已归档带「撤销」）→ `toast.success` / `toast`，3–5s 自动消失（`aria-live="polite"`）；同一操作的进行中 → 完成用 `toast.promise` 或同一 `id` 原地更新，不连弹多条。
  - 操作失败且没有对应字段可定位（网络失败、权限不足）→ `toast.error`，文案写原因 + 下一步（A-09）。
  - 外部异步事件或他人推送（bot 需要你确认、任务完成、验收失败）→ 进收件箱并显示未读计数，持久驻留、可查看/关闭，不用会自动消失的 Toast。
  - 需要定位修改的字段错误 → 行内错误（C-02）；不可逆确认 → `Dialog`（C-03）。
  - 页面汇总自动刷新失败 → 在内容顶部持续显示行内 `role="status"` 提示，用浅警示底色、警示图标和文字说明连接状态、数据保留与自动重试（U-34、A-09）。刷新恢复后收起提示；已有内容继续显示，尚未取得数据的区块沿用 C-05、C-06。
- **禁止**
  - 禁止用 Toast 做不可逆确认或承载必须处理的事项（用 Dialog / 收件箱而不是 Toast）。
  - 禁止用 Toast 提示表单字段错误（用行内错误而不是 Toast）。
  - 禁止对外部事件设短倒计时自动清除；禁止一次操作连弹多条 Toast；禁止 Toast 文案带感叹号、emoji 或句号结尾的单句（A-04、A-06、A-07）。

### C-09 Tooltip / Popover

- Tooltip（`@/components/ui/tooltip`）只放只读短说明（图标按钮名称、快捷键），hover 和 focus 都能触发，不转移焦点，Esc 可关，指针移入提示时保持可见；冷启动延时见 P-08。
- 浮层里只要有按钮、链接、复制或表单控件 → 点击触发的 Popover（Base UI `Popover`，需要时用 shadcn 生成组件文件，不新增依赖），展开后焦点进入，Esc/外部点击关闭并还原焦点。
- 禁止在 Tooltip 里放可交互控件；禁止用 Tooltip 藏必填说明或校验错误；手机上不能依赖 Tooltip 传达必要信息（触屏没有 hover）。

### C-10 Switch / Checkbox

- 拨动即保存或立即改变系统行为的偏好（如开关某个 bot 能力）→ `Switch`，请求期间 `aria-busy`，失败回滚并提示错误（P-07）。
- 要随表单统一点「保存」才生效的布尔项、多选、协议勾选 → 原生 `<input type="checkbox">` + `<label htmlFor>`（仓库暂无 Checkbox 组件，需要时用 shadcn 生成，底层 Base UI，不新增依赖）。
- 禁止把 `Switch` 放进需要点底部保存才生效的表单；禁止 Switch 保存失败静默回退。

### C-11 Tabs / 分段控件

- 2–5 个短词互斥模式（列表/网格、全部/进行中）→ `Segmented`（`as="radio"`）或 `ToggleGroup`，单行不折行。
- 超过 5 项、标签较长、切换整块内容面板 → `Tabs`（WAI-ARIA Tabs 模式，Base UI 已实现）。
- 禁止把长标签或超过 5 项塞进分段控件；禁止用无键盘支持的 `div` 做选项卡；选中态不能只靠颜色区分（同时有底色/字重变化或指示器）。

### C-12 Badge / Pill / Tag

- 只读状态或未读计数 → `Badge` / `Pill` / `StatusDot`：`<span>`、无 hover、无 `cursor-pointer`、计数 `tabular-nums`（U-22）。
- 筛选条件 → 用 `<button aria-pressed>` 的 Chip，有明确选中态。
- 可移除的分类/已选属性 → Tag 内置独立删除按钮（带 `aria-label`），不要整块点击即删。
- 禁止给只读徽标加悬停态或点击行为；禁止正常状态也渲染高饱和徽标（U-26）。

### C-13 详情的展示方式

- 需要在多条记录间连续切换（收件箱、任务列表）→ 桌面双栏（`react-resizable-panels`，左列表右详情）；手机进入详情页。
- 浏览为主、偶尔看单条 → 底部/右侧 `Sheet`，关闭后保留列表滚动位置。
- 详情含长表单、多标签页、需要独立网址分享 → 整页路由，顶部 `PageHeader back`。

### C-14 消息正文的 Markdown 渲染

- **推荐控件**：`web/src/components/chat/markdown.tsx` 的 `Markdown`（解析在 `web/src/lib/markdown.ts`，零依赖）。聊天气泡（用户 `tone="primary"`、bot 默认 `card`）的正文一律经它渲染；会话列表预览用 `toPlainText` 去掉符号。
- **支持范围**：标题、段落（单个换行即换行）、有序/无序列表（可嵌套，悬挂左槽 U-08）、粗体/斜体/删除线、行内代码、代码块、GFM 表格、引用、分隔线、链接。
- **排版**：正文 15px、`leading-[1.6]`（P-01）；气泡内标题 17/16/15px `font-semibold leading-[1.3] text-balance`；行内代码 `font-mono bg-muted rounded-sm px-1`，字号 0.8125em；代码块 `font-mono text-[13px] leading-[1.5]`、`bg-muted rounded-sm`、`overflow-x-auto` 在块内横向滚动，不换行也不撑宽气泡；块间距 `gap-2`。
- **表格**：按 C-04「跨行对比」处理，在气泡内横向滚动 + 首列冻结（U-59），单元格最宽 22em 后折行，不逐字折行。
- **安全**：只生成 React 元素，原始 HTML（含 `<script>`）原样显示为文本；禁止 `dangerouslySetInnerHTML`；链接只接受 `http(s):`/`mailto:`，`target="_blank" rel="noopener noreferrer"`。
- **流式**：块按位置作 key 并 `memo`，流式时只重渲染最后一块；未闭合的代码块直接按代码块显示，最后一块未闭合的 `**` / `` ` `` 先按闭合渲染，避免符号闪现再跳变（U-40 的跟底由列表 ResizeObserver 负责）。
- **禁止**：引用块用左侧彩色竖条（A-02，改用 `bg-muted` 面差）；气泡内代码块/表格再加边框阴影（U-06）。

### C-15 带说明的单选组（Radio Group）

- **推荐控件**：`@/components/ui/radio-group` 的 `RadioGroup` + `RadioGroupItem`（基于已安装的 `@base-ui/react/radio-group` 与 `@base-ui/react/radio`，不新增依赖），自带 `role="radiogroup"` / `role="radio"` 与 Roving Tabindex（U-72）。
- **场景 → 选择**
  - 2–5 个互斥选项，且每项需要附一句适用说明（如项目设置里的「设计方式」三选一）→ 纵向单选列表，每项用 `<label>` 包裹单选圆点、标题与说明；最小高度 ≥ 44px（U-39），文字可随 200% 字号自由折行（U-20）。
  - 单选组位于已有边框的设置卡片（`rounded-xl border bg-card`）内 → 遵守 U-06（卡片最多嵌套一层）与 U-05（同心圆角），选项间用统一间距（`space-y-1`）与圆角柔底（`rounded-lg`，选中态 `bg-muted`）区分，不给单个选项加边框/阴影，不加逐项分割线（U-02），不用左侧彩色竖条（A-02）。
  - 选中某项后需要补充前置条件提醒（如缺预览服务）→ 在组内紧邻处用 `bg-muted rounded-md px-3 py-2.5` 提示块 + 16px 图标（警示用 `TriangleAlert` + `text-warning`，U-34），不另开带边框卡片、不加彩色边框；文件路径用行内 `font-mono text-xs rounded-sm px-1 select-text` 方便复制。
  - 即时生效的设置项 → 切换即保存并乐观更新（P-07），成功 Toast 回执（C-08），失败回滚并说明原因与下一步（A-09）。
- **禁止**
  - 禁止把带说明的多行选项塞进 `Segmented`（C-11 只用于短词单行）。
  - 禁止在卡片内再给单选项套带边框的子卡片（U-06），或用左侧彩色竖条标选中态（A-02）。
  - 禁止用 `<div onClick>` 冒充单选项（U-25），禁止缺失焦点环或方向键切换（U-71、U-72）。

### C-16 设计确认卡片（Prototype / Code 设计结果卡）

- **推荐控件**：共享卡片组件 `CodeDesignCard` + 反馈抽屉 `FeedbackSheet` + 截图预览 `Dialog`（基于 `@/components/ui/button`、`@/components/ui/sheet`、`@/components/ui/dialog`、`@/components/common` 的 `Pill`，不新增依赖），复用于聊天消息（PM / 群聊）与任务详情页。
- **场景 → 选择**
  - **独立原型模式（prototype）**：保持现有原型卡片行为——缩略图与「查看原型」入口跳 `/proto/$protoId`，待确认态带「通过」主按钮。
  - **代码模式（code，有分支与提交 SHA、无 HTML 原型）**：
    - 外壳遵循 U-01、U-06、U-25、P-13（`@container rounded-xl border bg-card`，内容区内边距 ≥ 1.25 × 组内间距，卡片外壳无 hover 态）。
    - 顶行展示任务编号（聊天内）与版本/状态徽标（`Pill`，`tabular-nums`，U-15、U-34、C-12：`draft` 用 `warning`「第 N 版」，`approved` 用 `success`「已通过」，`rejected` 用 `neutral`「第 N 版 · 已退回」）。
    - **截图区**：每张截图外框预设固定 `aspect-ratio`（`<=600px` 视口用 `aspect-[9/16]`，`>600px` 用 `aspect-video`）+ `bg-muted` 占位（U-13 零 CLS），同心圆角（U-05），每张缩略图为原生 `<button type="button">`（U-25、U-71），点击在模态 `Dialog` 查看大图（纯半透明暗色背景，无全屏 `backdrop-filter` 动画，支持 Esc、左右切换与关闭后焦点归还，U-48、U-55、U-74、U-76）。
    - **说明与提交信息**：说明文字 15px `leading-[1.6] text-pretty max-w-[65ch]`（U-11、P-01）。分支名与提交 SHA 放在卡内 `bg-muted rounded-lg px-3 py-2` 元数据条（无嵌套边框 U-06，无左侧竖条 A-02）；分支名按 U-18 中间截断、保留 `title` 与 `select-text`（U-45）；有仓库网页地址时提交 SHA 渲染为原生 `<a target="_blank" rel="noopener noreferrer">` 外链（显示短 SHA 与外链图标，热区与焦点环满足 U-39、U-71），本地仓库无网页地址时展示可复制的等宽短 SHA 文本。
    - **操作栏**：不显示「打开原型」/「查看原型」入口；待确认态（`draft`）底部显示「提修改意见」（`variant="outline" size="touch"`）与「通过」（`variant="default" size="touch"`），按 A-01 左轻右重、U-38 至多一个实心主按钮、A-08 具体动词排布。
    - **提修改意见抽屉（`FeedbackSheet`）**：点「提修改意见」打开底部 `Sheet`（C-03、U-48、U-74），配可见 `<Label htmlFor>`（U-67）与示例 placeholder（A-10），失焦/提交时行内校验（U-61、U-34、C-02），提交失败保留已填文本并切主按钮为「重试发送」（U-70、A-09），提交中按钮内显示 `Loader2` 且宽度不塌（U-51、C-06）。
- **禁止**
  - 禁止在 code 模式下显示「打开原型」「查看原型」或指向 `/proto/$protoId` 的空 iframe 链接。
  - 禁止在卡片内给截图区或提交条再套带重边框/阴影的子卡片（U-06），禁止用左侧彩色竖条强调（A-02）。
  - 禁止在未绑定动作的卡片外壳上加 `hover:` 或 `cursor-pointer`（U-25）；禁止用 `<div onClick>` 包裹截图缩略图。
  - 禁止在没有网页地址的本地仓库上渲染空 `href` 死链。

### C-17 聊天图片附件（预览条 / 拖拽层 / 气泡图片 / 大图查看器）

- **推荐控件**：`web/src/components/chat/images.tsx` 的 `AttachTray`（输入框内预览条）、`AttachNoticeBar`（行内提示条）、`ChatDropZone`（聊天区拖拽层）、`BubbleImages`（气泡图片区）、`ImageLightbox`（基于 Base UI `Dialog` 原语的全屏查看器）；校验与上传统一走 `web/src/lib/attach.ts` + `web/src/lib/images.ts`，不新增依赖。设计依据见 `.cadora/design/t-13.md`。
- **场景 → 选择**
  - 粘贴（`paste` 里有文件）、拖入聊天区（`drop`）、工具栏「添加图片」按钮（隐藏 `<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple>`）→ 同一个 `addImageFiles()`：先校验，再出 64×64 缩略图并立即作为独立对象上传；纯文本粘贴不拦截。
  - 待发送图片 → 放在 U-43 单层外框（`rounded-2xl p-2`）内、`<textarea>` 正上方；缩略图 `size-16 rounded-lg object-cover`（U-05：18 − 8 = 10px）；右上角常驻 20px 圆形移除按钮，`::after` 扩展热区（U-39）；删除后焦点按 U-73 落到相邻移除按钮或输入框。上传中缩略图上叠转圈，失败叠「重试」按钮并加 `destructive` 描边。
  - 校验失败（非 PNG/JPEG/WebP/GIF、单张 > 10 MB、超过每条 4 张）→ 输入框内 `role="alert"` 行内提示条：`bg-muted rounded-[10px]` + `AlertCircle` + 中间截断文件名（U-18）+ 原因与下一步（A-09），可关闭；不用 Toast（C-08），不用左侧竖条（A-02）。
  - 拖入文件 → 聊天容器内 `absolute inset-2` 虚线覆盖层（`border-2 border-dashed border-primary` + 背景混 12% primary），文案「松手添加到消息」；不用全屏重遮罩（U-76）。
  - 气泡内图片 → 图片区在气泡顶部 `p-1.5`、文字在下；内层圆角 10px；1 张按自然宽高比预留 `aspect-ratio`（宽 132–240px，手机 ≤ 220px，高 ≤ 240px，U-13），2/3/4 张为 2×1 / 3×1 / 2×2 方格（`gap-1`）；每张是原生 `<button aria-label="查看大图：文件名">`（U-25）。
  - 大图 → `ImageLightbox`：纯 `bg-black/85` 遮罩（无 `backdrop-filter`，U-76）、顶栏中间截断文件名 + 序号（`tabular-nums`）+ 格式/尺寸/体积，「原始尺寸 / 适应屏幕」「下载」「关闭」均为 44px 图标按钮（U-39）；多图左右按钮、底部缩略图条、`←`/`→` 切换；Esc 与点空白关闭，焦点归还原缩略图（U-74）。
  - 模型不支持图片（接口返回 `IMAGES_UNSUPPORTED`）→ 沿用失败气泡（`border` 混 35% `destructive` + `bg-card`），文字和缩略图都保留（U-70）；气泡下 `role="alert"` 写明原因与「文字已保留」，右对齐「退回编辑」（ghost）→「仅发文字」（outline）→「重试发送」（实心，A-01、A-08）。
- **禁止**
  - 禁止把图片数据（base64、data URL）写进消息正文；消息只存图片对象 ID（`images: [id]`）。
  - 禁止只靠 hover 显示移除按钮；禁止用 `<div onClick>` 做缩略图。
  - 禁止拦截纯文本粘贴；禁止超限或非图片文件进入预览条后才在发送时报错。
  - 禁止发送失败时清空输入框里的文字或图片。

### C-18 看板拖动排序与置顶

- **推荐控件**：`web/src/components/task/index.tsx` 的 `TaskBoard`（不新增第三方拖拽库），排序状态走后端 `POST /api/v1/tasks/{id}/move` 与乐观更新（P-07）。
- **场景 → 选择**
  - **看板列与版式**：按「待办 / 设计 / 进行中 / 合并 / 完成」五列呈现（分组沿用最初看板：待办 = triage/ready/parked/paused，设计 = designing/awaiting_approval，进行中 = contracting/developing/verifying，合并 = awaiting_merge/integrating，完成 = done）；外层用 `@container`（P-13），列放在自己的横向滚动容器里（`overflow-x-auto overscroll-x-contain` + `snap-x`），窄屏（含 375px、768px）每列固定宽 `min(19rem, 容器宽 − 3.5rem)` 并露出下一列边缘提示可横滑，宽容器（`>= 76rem`）五列等宽并排不滚动；横向滚动只发生在看板行内，无页面级横向溢出；每列底色 `bg-muted` 无边框、圆角按 U-05 同心计算（卡片 `rounded-[10px]` + 列内边距 `p-3` → 列圆角 `22px`），遵守 U-06 单层边框；列头含状态图标、标题、数量胶囊（`tabular-nums`，U-15）与交互提示（「可排序」/「不可拖动」）。
  - **操作提示条**：看板顶部展示简短操作说明（「调整待办和设计的顺序 · 在列内拖动卡片手柄……」），使用柔和底色 + 16px 图标，不加左侧彩色竖条（A-02）。
  - **卡片结构与标签**：卡片容器为静态 `<li>`（无 `hover:` 或 `cursor-pointer`，U-25；带 `isolate`，U-23），任务标题用 `<Link>` 跳任务详情，避免嵌套交互元素；底部左侧展示优先级（`高/中/低优先级`，高优先级用克制 `warning` 柔底，其余中性灰）与难度（`高/中/低难度`）两个只读胶囊（均带图标 + 文字，U-34、C-12），可排序列的卡片右侧常驻「置顶」原生 `<button type="button">`（U-39 热区：触屏 ≥ 44×44px，桌面 ≥ 32×32px；`select-none`，U-45）。
  - **拖动排序与防误触**：仅「待办」「设计」两列的卡片右上角渲染拖动手柄按钮（`aria-label` + 键盘说明 `aria-describedby`），只能在本列内调整顺序，越列放下取消；「进行中」「合并」「完成」列不渲染手柄与置顶、不可拖动，进行中与合并按项目队列顺序、完成按完成时间倒序显示。鼠标/指针按住手柄移动超过 4px 进入拖动；触屏在手柄上采用 `passive: true` 的 `touchstart`，需长按 350ms 且手指位移 ≤ 8px 才进入拖动，长按前滑动立即取消待定态并放行页面自然滚动；拖动中显示等高虚线占位槽（「放到第 N 位」/「移回本列可放下」）与紧凑跟随浮影，靠近滚动容器上下边缘自动滚动，支持键盘（`Space`/`Enter` 提起与放下、`↑`/`↓` 移动、`Esc` 取消）及 `role="status"` 播报。
  - **关键状态**：加载中在各列内渲染等高卡片骨架（C-06、U-13）；空状态在对应列内展示图标 + 标题 + 一句说明（C-05）；出错状态展示错误图标 + 原因与下一步 + 「重试」按钮（A-09）。
- **禁止**
  - 禁止给「进行中」「合并」「完成」列的卡片提供拖动手柄、置顶按钮或允许其被拖动。
  - 禁止在触屏上用 `touch-action: none` 阻断普通滑动滚动，或在未长按时抢占滑动手势。
  - 禁止把 `<button>` 嵌套在 `<Link>` 内部，禁止给静态卡片外壳加 `hover:` 抬升或 `cursor-pointer`（U-25）。
  - 禁止省略优先级或难度标签，或仅用颜色圆点表示优先级/难度（U-34）。

---

### C-20 聊天内卡片（派活 / 结果 / 待决策 / 原型与设计结果）

- **推荐控件**：`web/src/components/chat/card.tsx` 的 `ChatCard`（外框）+ `ChatCardHead`（编号行 + 标题）+ `ChatCardBody`（可折叠正文）+ `ChatCardInset`（贴边区：链接行、证据、选项、按钮）+ `CardRow`（贴边区里的整行链接/按钮）；`TaskRef`（任务编号小链接）。聊天里的 `DispatchCard`、`ResultCard`、`DecisionCard`、`PrototypeCard` 与 `CodeDesignCard` 都用这一套。
- **场景 → 选择**
  - **外框**：只有一层 `rounded-2xl border bg-card`（18px，与消息气泡同圆角），不加阴影，不用彩色边框表达状态（状态交给编号行里的 `Pill`：图标 + 文字，U-34、C-12）；外框无 `hover:`、无 `cursor-pointer`（U-25）；宽度跟随消息列（`min-w-0 w-full`），不另设固定宽度。
  - **文字区**：`px-4 pt-3.5 pb-3`，内部 `gap-1.5`（U-01：16 ≥ 1.25 × 6）。层级固定三级（U-14）：编号行 12–13px（`TaskRef` + 状态 `Pill` + 次要说明）→ 标题 15px `font-medium leading-snug` → 正文 13px `text-muted-foreground leading-relaxed`。文字区里不放带圆角的子元素（外圆角 18 − 内边距 16 − 边框 1 ≈ 0，U-05）。
  - **贴边区**：链接行、证据、选项和操作按钮统一放在文字区下方的 `px-1.5 pb-1.5`（6px）贴边区，子元素圆角 `rounded-lg`（10px ≈ 18 − 6 − 1，U-05）；贴边区内只用 `bg-muted` 面差区分，不加边框（U-06），不用左侧竖条（A-02）；子项间距 `gap-1.5`。
  - **可点击区域**：整行链接/按钮用原生 `<button>` / `<a>`，`min-h-11`（44px，U-39），`hover:bg-accent`、`active:bg-accent`、`focus-visible:ring-3 ring-ring/50`（U-71）；`TaskRef` 文字小，用透明 `::after` 把热区扩到 44×44。
  - **操作按钮**：`Button size="touch"` 放在贴边区最后一行，右对齐、左轻右重（A-01），至多一个实心主按钮（U-38），文案用具体动词（A-08）；窄于 20rem 的卡（`@container`）按钮等分整行。
  - **长内容**：正文超过 3 行时 `line-clamp-3` 折叠成摘要，下方给「展开 / 收起」文字按钮（`aria-expanded`，热区同上）；短于 3 行不显示按钮。所有文字 `[overflow-wrap:anywhere]`，无空格长串不撑破聊天区（U-16）；证据缩略图一行放不下时横向滚动，不撑宽卡片。
- **禁止**
  - 禁止卡片里再套带边框的选项卡、证据卡或缩略图描边（U-06）。
  - 禁止给卡片外框、编号行、只读 `Pill` 加悬停态（U-25、C-12）。
  - 禁止装饰性 `Sparkles` 等「AI」图标和带色外框表达推荐、待决策（A-06、U-27）。

### C-21 额度用量（窗口占用条 / 未知值 / 来源标签）

- **推荐控件**：`web/src/components/quota.tsx` 的 `BotQuotaCard`（bot 详情 Sheet 里、引擎设置下方）与 `ProjectQuotaSection`（项目设置「额度用量（按订阅账号）」）；时间窗切换用 `Segmented`（C-11），各 bot 的消耗用原生 `<table>`（C-04），属性用 `<dl>` 双列（U-07）。
- **场景 → 选择**
  - **窗口占用**：引擎返回的订阅窗口（如 5 小时、7 天）用 `role="meter"` 细条（`h-1.5 rounded-full bg-muted`），旁边写「已用 N%」与「预计 HH:MM 重置」，数字 `tabular-nums`（U-15）；≥80% 换 `warning`、≥95% 换 `destructive`，颜色之外始终有百分比文字（U-34）。只是量，不用 `Progress`（那是可量化长任务，C-06）。
  - **未知值**：引擎没返回的用量显示「未知」+ `CircleHelp` 图标，并在同一区域写出原因（为何未知）；禁止显示成 0 或「—」。真正没有运行时写「这段时间没有运行」，与未知区分。
  - **来源**：额度判定与受限记录用只读 `Pill` 标「引擎返回」（`info`）或「本地估算」（`neutral`），C-12；原始报错放在原生 `<details>` 里（「查看原始信息」，摘要行热区 ≥ 44px，U-39），`<pre>` 可选中复制、长串 `[overflow-wrap:anywhere]`。
  - **查询失败 / 超时**：区块内 `role="alert"` 行内提示（`bg-muted` + 警示图标 + 原因 + 「重试」outline 按钮，A-09），已有数据保留（`keepPreviousData`），不弹 Toast（C-08），不影响页面其他区块。
- **禁止**
  - 禁止把未知用量与 0 混用，或只给一条账号总数而不分 bot（同一账号下逐 bot 列出）。
  - 禁止在卡片里再套带边框的账号卡（U-06）；账号之间用一条低对比 `border-t` 分隔（U-02）。

### C-22 内容区错误页与消息占位

- **推荐控件**：`web/src/components/layout/content-error.tsx`。路由 `defaultErrorComponent: RouteError` 渲染在根路由 `Outlet` 里；壳层内容槽再包一层 `ContentErrorBoundary`（按路径重置）兜底。组件栈经 `defaultOnCatch` 记录后放进技术细节。
- **场景 → 选择**
  - **页面渲染抛错 / 分包刷新后仍失败**：只替换内容区，侧栏、手机项目导航、T-91 轻提示照常显示、可导航；内容区顶部保留 `PageHeader`（当前栏目名，手机带返回）。正文是单层外框卡 `rounded-2xl border bg-card`（U-06）。普通运行时错误显示「这页出错了」和「重试」，原地重试当前内容。只有分包加载失败才显示标题「页面已更新，刷新一下就好」、一句原因与下一步（A-09，第一人称不客套）、实心主按钮「刷新」（`size="touch"`，U-39；左对齐组主按钮贴左，A-01），点下后按钮内转圈、保存草稿再 `location.reload()`。
  - **单条消息缺少必填字段或渲染失败**：在原位置用次要文字显示「这条消息无法显示」，保留其余消息、滚动位置和输入区。
  - **技术细节**：贴边区 `px-1.5 pb-1.5` 内原生 `<details>`（`bg-muted rounded-lg`，18 − 6 − 1 ≈ 10px，U-05；摘要行 `min-h-11`，U-39；默认收起），内含错误信息、页面地址、时间、浏览器、调用栈与组件栈的 `<pre>`（可选中、`max-h-56` 内部滚动、`[overflow-wrap:anywhere]`），右下「复制错误信息」outline 按钮，成功原地换「已复制」，剪贴板不可用时回退 `execCommand`，再失败行内说明可手动选中（不弹 Toast，C-08）。
  - **断网 / 接口失败**：不显示本页。接口失败走 T-91 顶部轻提示（C-08）；离线时分包加载等待联网并提示「连接中断，正在重连…」；若请求错误被边界捕获，内容区只显示 `ErrorState` 重试。
- **禁止**
  - 禁止整屏替换（侧栏、导航跟着消失）；禁止显示英文默认错误页或直接把堆栈摊在正文。
  - 禁止卡内再套带边框的子卡（U-06）、左侧彩色竖条（A-02）、感叹号与卖萌文案（A-04）。

### C-22 PM 回复的实时步骤与任务号标签

- **推荐控件**：`web/src/components/chat/thinking.tsx` 的 `ThinkingSteps`（处理步骤卡）与 `TaskChip`（消息正文里的任务号标签）；外框沿用 C-20 `ChatCard`，悬停说明沿用 C-09 `Tooltip`。
- **场景 → 选择**
  - **处理步骤**：PM 一开始回复就出现一张 C-20 卡，贴边区首行是 `aria-expanded` 整行按钮（≥ 44px，U-39）：进行中写「正在处理 · 第 n/N 步」+ 当前步骤名，完成后换成一句话摘要。步骤列表用 `<ol>`：完成项为 `success` 色圆底对勾 + 普通文字，进行中为转圈图标 + 加粗文字，未开始为空心圆 + 弱化文字；图标之外始终有文字（U-34）。进行中默认展开，完成后自动收起；用户手动展开或收起后以用户为准，不再自动改变。
  - **流式正文**：PM 正文在同一个气泡里逐段长出来，末尾一根闪烁的插入符（`prefers-reduced-motion` 下不闪）；每次更新替换整段已生成文本而不是追加片段，断线重连后重新拉到的是同一段完整文本。正文块按位置做 key，前面已经写完的段落不重新渲染。
  - **任务号标签**：正文里匹配 `T-数字` 的文字渲染成原生 `<button>`：`bg-muted` 小胶囊 + 状态色圆点 + 等宽编号，`whitespace-nowrap`，透明 `::after` 把热区扩到 44×44（U-39）。点击进入该任务详情；悬停或键盘聚焦时 `Tooltip` 显示「状态 · 执行 bot」与任务标题，只放文字（C-09）。查不到的任务写「状态未知」，不写空白。手机上没有悬停，状态圆点让状态在标签上就能看到，点开详情有完整信息。
  - **其他正文引用（T-105）**：`web/src/components/chat/references.tsx`。`@bot` 渲染成 `text-primary` 的原生 `<button>`，点击打开该 bot 详情，悬停或聚焦用 `Tooltip` 显示「名字 · 当前状态」（只放文字，C-09），名字过长时在气泡内换行；commit 短号（7–40 位小写十六进制）与 PR 号（`#12`、`PR #12`）渲染成等宽下划线链接，新标签页打开仓库对应页面，仓库地址未知时保持等宽文字。三者都用透明 `::after` 把热区扩到 44×44（U-39），并带 `data-inline-ref` 跳过窄屏按钮的 44px 最小高度，不撑高行距。悬停提示打开时重新拉取 bot 与任务数据，显示的是最新状态，不用旧值。
  - **滚动跟随**：贴底时随正文增长自动跟到底；用户一上滑（滚轮、触摸拖动、键盘翻页）立即脱离跟随，不再把视图拉回，底部出现「回到底部」按钮。
- **禁止**
  - 禁止把步骤只做成一行会变化的小字；禁止在步骤卡外框上用彩色边框或左侧竖条表达进行中（A-02、C-20）。
  - 禁止流式时按收到的片段向已有文本追加（重连或重复推送会出现重复段落）。
  - 禁止在任务号 Tooltip 里放按钮或链接（C-09）。

## 5. 细节打磨（P）：适用规则与适用性判定

### 5.1 适用的规则

**P-01 行高与均衡折行**　当排版标题和正文时，应：≥32px 展示标题 `leading-[1.1]`~`[1.2]` + `tracking-[-0.025em]` + `text-balance`；20–28px 标题 `leading-[1.2]`~`[1.25]` + `text-balance`；14–16px 正文段落 `leading-[1.55]`~`[1.65]` + `max-w-[65ch]` + `text-pretty`；`text-balance` 只用于 6 行以内短标题，不用于长段落。适用原因：页面标题、Sheet 标题、空态标题都是中文短标题，换行常出现孤字；Tailwind v4 直接提供 `text-balance`/`text-pretty`。来源：`line-height-balance`

**P-02 按钮光学内边距**　当按钮只有文字时，水平内边距约为垂直的 2 倍；当按钮带单侧图标时，应给图标加 `data-icon="inline-start|inline-end"` 让 `Button` 内置的 `has-data-[icon=…]:pl-2/pr-2` 收窄图标侧 2–4px，图标与文字间距 6–8px；纯图标按钮四边等距。适用原因：仓库 `Button` 已按此实现，只差调用方加 `data-icon`。来源：`optical-button-padding`

**P-03 非对称进退场**　当面板、弹窗、浮层进出场时，应进场 200–240ms `cubic-bezier(0.32,0.72,0,1)`、退场约 150ms `cubic-bezier(0.4,0,1,1)`，只过渡 transform 和 opacity，用 Base UI 的 `data-open`/`data-closed`（或 `data-starting-style`/`data-ending-style`）分别声明时长和曲线，禁止 `linear`；减弱动效下取消位移，透明度过渡压到 80ms 或关闭。适用原因：Dialog、Sheet、DropdownMenu、Tooltip 都靠 `data-open/closed` + `tw-animate-css` 做进退场，改参数即可，无需新依赖。来源：`easing-asymmetric-exit`

**P-04 折叠低频高级选项**　当设置表单字段较多（如自定义 CLI 引擎的 binary、额度提示文本）时，首屏只放 80% 场景必填的核心字段，低频高级项收进折叠区：触发器 `<button type="button" aria-expanded aria-controls>` + 旋转箭头（展开 90°，200ms）；面板用 `grid-template-rows: 0fr→1fr`（240ms）、子容器 `min-h-0 overflow-hidden`；收起时子容器 `inert`；提交校验发现折叠区内有错误时自动展开并聚焦第一个错误；减弱动效下无过渡。适用原因：`settings.tsx` 的引擎与模型提供方表单已有低频字段。来源：`progressive-disclosure`

**P-05 高度过渡到 auto**　当折叠面板或手风琴需要高度动画时，禁止硬写 `max-height: 999px`；应在 `:root` 启用 `interpolate-size: allow-keywords` 对 `height → auto` 过渡（`overflow: clip`，320ms），或为兼容 Safari/Firefox 用 `grid-template-rows: 0fr→1fr`；减弱动效下缩短或关闭。适用原因：与 P-04、U-37 配套，纯 CSS 实现。来源：`interpolate-size-auto`

**P-06 相对时间与绝对时间**　当展示动态流、日志、消息列表的时间时，应用相对时间（「3 分钟前」「昨天」，超过 30 天显示简短绝对日期），包在 `<time dateTime>` 里，悬停、键盘聚焦或触屏点击时显示带时区的绝对时间（`tabular-nums`）；禁止直接显示 ISO 字符串。适用原因：仓库 `TimeAgo` 已用 `<time>` + `title`，后续需补聚焦可达与触屏查看。来源：`relative-time`

**P-07 乐观更新与失败回滚**　当用户执行高频、可逆的操作（开关、标记已读、重命名）时，应先保存快照并立即翻转界面状态（TanStack Query `onMutate`），失败时恢复原状态并在原位展开错误条（带「重试」）；支付、删除等不可逆或低容错操作禁止乐观更新，改用显式等待态和二次确认。适用原因：数据层是 TanStack Query，mutation 已是统一入口。来源：`optimistic-update`

**P-08 按意图设悬停延时**　当使用 Tooltip 或悬停预览时，应：文字提示冷启动 300–400ms，图文 HoverCard 450–600ms，禁止零延迟乱弹；同组触发器共享 warm 状态，热态下组内切换 0ms；移出后保留 200–250ms 缓冲；键盘 `focus-visible` 立即显示，Esc 立即收起。适用原因：Base UI `Tooltip.Provider` 原生支持 `delay`/`closeDelay` 与组内热态；仓库 `TooltipProvider` 目前默认 `delay = 0`，新加 Tooltip 时须显式传 300–400。来源：`hover-intent-delay`

**P-09 重新拉取保留旧列表**　当筛选、排序、翻页触发二次拉取时，应用 `placeholderData: keepPreviousData` 让旧行撑住高度，刷新期间容器 `aria-busy="true"`、`opacity-55`、`pointer-events-none`（或只禁用旧行操作），顶部放 2px 不占布局的绝对定位细进度条；切换项目或权限边界时必须清空旧数据。适用原因：仓库用 TanStack Query v5，原生支持。来源：`keep-previous-data-refetch`

**P-10 用 Intl.ListFormat 拼名单**　当把动态名单（bot 成员、协作者、多选摘要）拼成一句文字时，应用 `new Intl.ListFormat('zh-CN', { style: 'long', type: 'conjunction' })`（「或」语义用 `disjunction`），超出上限时把「另外 N 个」作为末项再 `format()`；需要局部加粗时用 `formatToParts()`；禁止 `join('、')`/`join(', ')` 直接拼接面向用户的名单。适用原因：群聊、成员面板会展示 bot 名单。来源：`intl-list-format`

**P-11 新增多色用 OKLCH 等亮**　当新增状态色、角色色或图表色时，应在 OKLCH 里固定亮度 L 与色度 C（C 约 0.11–0.14）只改色相 H，并在亮暗两套主题下分别检查文字与底色对比；禁止用 HSL 或 Tailwind 原始色板（`emerald-600` 等）直接取色。适用原因：`index.css` 的 tokens 已全部是 OKLCH（如 `--role-*` 亮色 L≈0.55、暗色 L≈0.68–0.74）。来源：`oklch-perceptual-uniformity`

**P-12 带色调的中性灰**　当新增或调整背景、卡片、边框、次要文字等中性色时，应沿用仓库现有色相 H=277、色度 C 在 0.004–0.025 内（如 `--background: oklch(0.16 0.006 277)`），禁止新增纯黑/纯灰（C=0）的中性色；同时确认亮暗主题对比度（U-33）。适用原因：仓库已在 `index.css` 采用 H=277 的带色调中性灰，本条用于保持一致。来源：`tinted-neutrals`

**P-13 容器查询自适应卡片**　当可复用卡片会被放进宽度可变的容器（桌面双栏的可拖拽面板、Sheet）时，应在外层加 `@container`（Tailwind v4 内置），用 `@max-[340px]:` 等容器断点把左右排版改为上下单列，外层宽度由父布局决定，不靠内容撑宽；禁止用视口 `@media` 断点判断卡片自身宽度。适用原因：桌面左栏是 280–400px 可拖拽 `Panel`，同一组件在不同栏宽下需要不同排版。来源：`container-queries-card`

**P-14 动效可打断**　当抽屉、弹窗、折叠面板正在动画时，禁止用 `isAnimating` 拦截点击，禁止用两段独立 `@keyframes` 做开合（中途反悔会跳回起点）；优先用 CSS transition（只改 transform、opacity），需要惯性时用 rAF 弹簧且点击只改 target；禁止按 60fps 更新 React state 驱动动画。适用原因：Sheet/Dialog 开合频繁，手机上常在动画中途再次点击。来源：`interruptible-motion`

**P-15 聊天空态的建议提示**　当 PM 对话或项目群聊的消息列表为空时，可在欢迎语下方、输入框上方放 3–4 条与当前项目相关的具体建议（`<section aria-label="建议">` + 原生 `<button type="button">` 列表）；发出首条消息或开始输入较长文本后收起；含占位符的模板回填到输入框并聚焦，完整提示可直接发送；单条最多 2 行截断；推荐请求失败或为空时整块不渲染、不留空白高度；窄屏横向滚动。适用原因：产品核心是与 PM bot 对话，首次进入的空聊天需要起步引导。来源：`suggested-prompts`

### 5.2 不适用的规则（逐条说明原因）

| 来源案例 | 结论 | 原因 |
|---|---|---|
| `optical-alignment` | 不适用 | 没有播放按钮、分享箭头这类圆形按钮内的非对称图标 |
| `layered-shadow-scrim` | 不适用 | 浮层阴影已由 shadcn base-nova 预设并受 U-32、C-03 约束；没有图片叠字场景 |
| `edge-fade-scroll` | 不适用 | 没有需要提示可滚的纵向窄列表；聊天区用 U-40 处理滚动 |
| `rubber-band-wheel-physics` | 不适用 | 没有拖拽滚轮、选择器类组件 |
| `icon-morph-parking` | 不适用 | 没有需要线条变形的菜单/关闭图标切换 |
| `easeful-zero-js` | 不适用 | 未使用 easeful 库；进退场由 Base UI 的 `data-open/closed` 驱动，规则见 P-03 |
| `fixed-sidebar-canvas` | 不适用 | 桌面侧栏是 `react-resizable-panels` 常驻分栏，手机用页面路由，没有滑出式侧栏 |
| `drag-lift` | 已纳入 C-18 | 看板「待办」「设计」列拖动排序使用独立浮影 + 虚线占位槽，规则见 C-18 |
| `hover-reveal` | 不适用 | 手机优先、以触屏为主，行内操作需常驻可见（U-56） |
| `number-ticker` | 不适用 | 没有需要翻牌动画的数字，属装饰动效 |
| `input-affix` | 不适用 | 目前没有固定前后缀（货币、单位、协议头）的输入框；URL 字段按 U-68 自动补协议头 |
| `split-button` | 不适用 | 没有同一动作多变体的主操作 |
| `ghost-text` | 不适用 | 输入框没有行内 AI 补全 |
| `proportional-bar-list` | 不适用 | 没有 Top N 排行分布 |
| `atomic-mention-tokens` | 不适用 | @提及由 PM bot 在消息中生成，用户输入框不支持结构化令牌 |
| `continuity-accordion-steps` | 不适用 | 高度过渡已由 U-37、P-05 覆盖；方向滑入与模糊渐清属装饰性增强，不作要求 |
| `file-upload-dropzone` | 不适用 | 没有文件上传 |
| `floating-bar` | 不适用 | 没有多选批量操作 |
| `text-box-trim` | 不适用 | 中文字体（PingFang SC / Noto Sans SC）的 cap/alphabetic 边界对汉字裁切不可靠，且浏览器支持有限 |
| `list-reorder-match-element` | 不适用 | 没有可排序列表 |
| `composer-focus-expand` | 不适用 | 输入框没有 `+`/麦克风等附加动作，单层自增高已由 U-43 规定 |
| `inline-add-input` | 不适用 | 没有侧栏行内新建；新建项目、任务走独立页面或 Sheet |
| `clamped-fill-slider` | 不适用 | 没有滑块 |
| `mpa-view-transition` | 不适用 | 是 SPA（hash 路由），不是多页应用 |
| `drag-ripple-reorder` | 不适用 | 没有拖拽排序 |
| `aspect-crop-morph` | 不适用 | 没有图片裁剪 |
| `breadcrumbs-collapse` | 不适用 | 层级浅（项目 → 任务），用 `PageHeader` 返回按钮，没有面包屑 |
| `context-menu-flip` | 不适用 | 没有右键菜单；下拉菜单的边界翻转由 Base UI 定位处理 |
| `tag-overflow` | 不适用 | 没有单行多标签组 |
| `thumbhash-blur-up` | 不适用 | 聊天图片缩略图（C-17）用预留 `aspect-ratio` + `bg-muted` 占位，不做模糊预览图 |
| `clip-path-tab-invert` | 不适用 | 装饰性反色动效，分段控件按 U-37 处理 |
| `group-aware-nav-pill` | 不适用 | 侧栏不是多分组目录导航 |
| `terminal-input-history` | 不适用 | 聊天输入框不是命令栏，↑ 键需保留给多行光标移动 |
| `drag-edge-autoscroll` | 已纳入 C-18 | 看板「待办」「设计」列拖动靠近滚动容器上下边缘自动滚动，规则见 C-18 |
| `tree-tri-state-check` | 不适用 | 没有树形勾选 |
| `canvas-pan-zoom-viewport` | 不适用 | 没有画布/节点图 |
| `scroll-driven-view-reveal` | 不适用 | 工具类界面，滚动入场属装饰动效 |
| `interestfor-popover-hint` | 不适用 | `interestfor` 仍是实验特性，Tooltip/Popover 已由 Base UI 提供，规则见 C-09、P-08 |
| `iframe-content-height-sizing` | 不适用 | 唯一的 iframe（`pages/proto.tsx` 原型预览）按设备尺寸固定视口，原型内部本就应自行滚动 |
| `stretch-spring-switch` | 不适用 | 装饰性回弹手感，`Switch` 用 Base UI 默认实现 |
| `draw-checkmark-checkbox` | 不适用 | 没有任务清单式复选框 |

---

## 6. 验收时怎么用

1. 先跑第 7 节所有 `[grep]`/`[命令]` 检查，贴出输出。
2. 再按改动涉及的界面，逐条做相关的 `[人工]` 核对（只核对改动涉及的规则，在 PR 里列出编号和结论）。
3. 所有命令都在**仓库根目录**执行；`--exclude-dir=ui` 排除 shadcn 生成的 `web/src/components/ui/`（它们按上游维护，改动时单独人工核对）。
4. 人工核对的默认环境：`cd web && pnpm install && pnpm build && pnpm preview --port 4917`，在 375×812 和 1280×820 两个尺寸、亮暗两种主题下看。仓库自带 `node web/e2e/screens.mjs http://localhost:4917 <输出目录>` 可一次截出这 4 组截图并报告横向溢出。

## 7. 自检清单

格式：`编号 · 方式 · 命令或核对动作 → 通过条件`。命令里的模式都用单引号或双引号包住，可直接复制到 bash/zsh 执行。

### 7.1 基础规范

- **U-01** · [人工] 在 DevTools 里给页面临时加 `* { border-color: transparent !important }`，看改动涉及的卡片/表单 → 仍能分清容器、分组、单项；核对 class：容器 `p-N` 的 N ≥ 子项 `gap-M` 的 1.25 倍。
- **U-02** · [grep] 命令：`grep -rnE 'divide-y|border-b last:' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出；有输出时每处须位于两个不同语义区块之间（人工确认）。
- **U-03** · [人工] 并排卡片（如项目列表 1280px 宽度）→ 标题、描述、按钮行各自齐平，且卡片 class 中没有固定 `h-[…]`/`min-h-[…]`。
- **U-04** · [人工] 1280px 下桌面侧栏 → 分组小标题文字左缘与下方图标左缘在同一竖线（DevTools 量左边距相等）。
- **U-05** · [人工] 对改动中每个「圆角容器 + 内边距 + 圆角子元素」组合 → 内层圆角 = max(0, 外层圆角 − 内边距 − 边框)，误差 ≤2px。
- **U-06** · [人工] 截图检查 → 不存在两层都带可见边框/阴影的卡片嵌套。
- **U-07** · [grep] 命令：`grep -rnP '>\s*\p{Han}{1,8}[:：]\s*(\{|<)' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出（无「中文标签：值」内联拼接）；经 i18n 取的标签无法被 grep 覆盖，另人工确认改动中的属性展示使用 `<dl>` 双列。
- **U-08** · [grep] 命令：`grep -rnE 'list-inside' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出（默认的 outside 列表标记本身是悬挂缩进，可以保留；自绘序号/图标的列表另人工确认用了 Grid 左槽）。
- **U-09** · [人工] 1280px 下对比顶栏内容左缘与正文左缘 → 相等；顶栏与正文用同一容器 class。
- **U-10** · [grep] 命令：`grep -rnE 'scrollbar-gutter' web/src/index.css` → 通过：有输出且作用于 `html`；并人工确认打开 Sheet 前后页面无横向跳动。
- **U-11** · [人工] 长文正文（知识条目、任务说明）在 1280px 下 → 单行不超过约 75 个汉字宽度，容器用 `max-w-[…ch]`。
- **U-12** · [grep] 命令：`grep -rnE '\b(w|min-w|max-w)-screen\b|100vw|\b(h|min-h)-screen\b|100vh' web/src --include='*.tsx' --include='*.css' --exclude-dir=ui` → 通过：无输出。
- **U-13** · [grep] 命令：`grep -rnE '<(img|video|iframe)\b' web/src --include='*.tsx' --exclude-dir=ui` → 通过：每个命中元素或其外框声明了 `aspect-*`、固定高度或 `width`/`height` 属性（逐条人工确认）。
- **U-14** · [grep] 命令：`grep -rnE 'font-(bold|extrabold|black)|text-(foreground|muted-foreground)/[0-9]+' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出（不用 700+ 字重，不用透明度造第三、四档文字色）。
- **U-15** · [人工] 逐个检查改动中的计数、时间、百分比、金额、token 数 → 元素或祖先带 `tabular-nums`。
- **U-16** · [grep] 命令：`grep -rnE '\b(truncate|line-clamp-[0-9])\b' web/src --include='*.tsx' --exclude-dir=ui` → 通过：每个命中元素自身或其 flex 子项祖先带 `min-w-0`（逐条人工确认）；并在该位置输入 120 个无空格字符验证不溢出。
- **U-17** · [人工] 同行不同字号的文字（数值+单位、标题+时间）→ 父级为 `items-baseline`。
- **U-18** · [人工] 展示文件名/哈希/分支名的位置，在 375px 下用超长值测试 → 省略号在中间，扩展名或末段完整可见，悬停有完整 `title`。
- **U-19** · [grep] 命令：`grep -rnE '@font-face|fonts\.googleapis|font-display' web/src web/index.html` → 通过：无输出；有输出时须同时存在带 `size-adjust` 的兜底 `@font-face`。
- **U-20** · [人工] 浏览器默认字号设为 200%（或 DevTools 将根字号设为 32px）后看改动页面 → 无文字被裁切或重叠。
- **U-21** · [grep] 命令：`grep -rnE '\b(ml|mr|pl|pr|left|right)-[0-9]|text-left\b|text-right\b' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出；有输出时逐条确认为数值列右对齐（U-15）或与阅读方向无关的定位，否则改为 `ms/me/ps/pe/start/end/text-start/text-end`。
- **U-22** · [人工] 头像叠层与计数角标 → ring 颜色随容器底色（亮暗都无白边），计数 >99 显示 `99+`，个位数为正圆。
- **U-23** · [grep] 命令：`grep -rnE 'z-\[?[0-9]{3,}|translate-z-0|translateZ\(0\)' web/src --include='*.tsx' --include='*.css' --exclude-dir=ui` → 通过：无输出。
- **U-24** · [人工] 卡片列表里打开下拉菜单 → 菜单不被相邻卡片遮挡，没有通过调大菜单 z-index 解决。
- **U-25** · [grep] 命令：`grep -rnE '<(div|span|li|section)[^>]*(cursor-pointer|onClick=)' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出（可点击元素必须是 `button`/`a`）。
- **U-26** · [人工] 状态清单页（如 setup 环境检查）→ 正常项为中性文字，只有异常项有彩色徽标，且徽标带图标 + 文字 + 就近修复操作。
- **U-27** · [人工] 改动页面截图去色（DevTools Rendering → Emulate vision deficiencies → Achromatopsia）→ 能指出唯一主焦点，高对比焦点 ≤3 处。
- **U-28** · [人工] DevTools Animations 设 10% 速度，切换主题 → 背景、卡片、边框、文字同一帧变色。
- **U-29** · [grep] 命令：`grep -rnE 'backdrop-blur|backdrop-filter' web/src --include='*.tsx' --include='*.css' --exclude-dir=ui` → 通过：无输出；有输出时人工确认祖先无 opacity 动画且有 `prefers-reduced-transparency` 降级。
- **U-30** · [grep] 命令：`grep -nE 'color-scheme' web/src/index.css web/index.html` → 通过：`index.css` 有 `color-scheme: light` 与 `html.dark` 的 `color-scheme: dark`，`index.html` 有 `<meta name="color-scheme"`；缺任一项即不通过。
- **U-31** · [grep] 命令：`grep -nE 'html \{ background-color' web/src/index.css` → 通过：有输出；并人工确认主题切换时 `meta[name=theme-color]` 同步更新（见 `web/src/store/ui.ts`）。
- **U-32** · [人工] 暗色主题下比较页面、卡片、弹窗底色 → 逐级变亮，浮层有 1px 细边框。
- **U-33** · [人工] 用 DevTools 颜色选择器的对比度提示，检查改动中的文字与控件边框，亮暗各一次 → 文字 ≥4.5:1，边框/轨道 ≥3:1。
- **U-34** · [人工] 改动中每个状态与错误表达 → 除颜色外还有不同形状的图标和文字；错误输入框有 `aria-invalid` 与 `aria-describedby`。
- **U-35** · [人工] DevTools 慢放打开下拉菜单与 Sheet → 从触发器方向生长，进场慢于退场；开启 `prefers-reduced-motion` 模拟后无缩放位移。
- **U-36** · [人工] 若新增悬停子菜单：斜向移动指针到子菜单途中划过其他菜单项 → 子菜单不切换；停顿约 100ms 后才释放。没有悬停子菜单则记「不涉及」。
- **U-37** · [人工] 切换 Tabs/Segmented、展开折叠区 → 指示器连续滑动、高度平滑过渡；减弱动效下直接切换。
- **U-38** · [人工] 逐个检查改动中的操作组（卡片、Sheet 底部、Dialog 底栏、工具栏）→ `variant="default"` 的 `Button` ≤1 个；删除类为 `destructive` 且文案是具体动词。
- **U-39** · [grep] 命令：`grep -rnE 'size="icon(-xs|-sm)?"' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出；有输出时逐条确认只出现在桌面布局（`md:` 以上可见），或有扩展热区达到 44px，并带 `aria-label`。
- **U-40** · [人工] PM 对话/群聊：在底部时追加消息 → 自动跟随；上滑后追加 → 不跳动且出现「回到底部」按钮；容器带 `role="log"`。
- **U-41** · [人工] 原地编辑标题：Enter 提交、Esc 还原、清空后回滚、中文输入法选词时按 Enter 不提交、切换前后周围布局不位移。
- **U-42** · [grep] 命令：`grep -rnE "type=['\"]password['\"]|apiKey|secret|token" web/src --include='*.tsx' --exclude-dir=ui` → 通过：每个展示密钥的位置默认掩码、只露前缀与末 4 位，复制复制完整值（逐条人工确认）。
- **U-43** · [人工] 聊天输入框连续输入 10 行 → 文字不被按钮遮挡，只有一层外框，无拖拽柄；发送后高度复原；Shift+Enter 换行。
- **U-44** · [人工] 打开改动涉及的菜单 → 顶部一组全是可执行项，不可用项在底部分组并写明原因。
- **U-45** · [grep] 命令：`grep -rnE 'select-none' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出，或命中都在按钮/标签页/折叠头/拖拽柄上，不在正文、日志、表格、详情卡上（逐条人工确认）。
- **U-46** · [人工] 若有悬停浮卡：悬停末项后移入同行空白 → 120ms 内收起。没有悬停浮卡则记「不涉及」。
- **U-47** · [grep] 命令：`grep -rnE 'hover:(font-|text-(xs|sm|base|lg|xl)|tracking-|border-[0-9]|px-|pl-|pr-)' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出。
- **U-48** · [grep] 命令：`grep -rnE 'overflow-(y-)?auto' web/src --include='*.tsx' --exclude-dir=ui` → 通过：每个位于 Sheet/Dialog/菜单/侧栏/聊天记录区的命中同一 className 内带 `overscroll-contain`（逐条人工确认，页面主滚动区除外）。
- **U-49** · [grep] 命令：`grep -nE 'tap-highlight-color' web/src/index.css` → 通过：有输出；并人工在手机上确认点击后无粘滞的悬停高亮。
- **U-50** · [人工] 若有步进器：到边界按钮禁用、按住连续步进、键盘 ↑/↓/Home/End 可用。没有则记「不涉及」。
- **U-51** · [人工] 点「复制」「保存」等会切换文案的按钮 → 切换前后按钮宽度与相邻元素位置不变（DevTools 量宽度）。
- **U-52** · [人工] 在 Sheet 内打开下拉菜单后按 Esc → 只关菜单、焦点回到菜单触发器；再按 Esc 才关 Sheet。
- **U-53** · [grep] 命令：`grep -rnE 'nth-child\(even\)|odd:|even:' web/src --include='*.tsx' --include='*.css' --exclude-dir=ui` → 通过：无输出，或命中写法为 `nth-child(even of :not([hidden]))`。
- **U-54** · [grep] 命令：`grep -rnE 'transition-\[width\]|transition: width' web/src --include='*.tsx' --include='*.css' --exclude-dir=ui` → 通过：无输出，或命中元素是外层裁切容器且内层有定宽盒（人工确认）。
- **U-55** · [人工] 改动涉及的 Sheet/Dialog 内 → 不再打开新的 Sheet/Dialog/Drawer。
- **U-56** · [人工] 列表行/卡片的操作 → 最常用 1–2 个直接可见，其余在单层菜单，菜单项为动宾短语。
- **U-57** · [人工] 若新增树形侧栏：调整 `--gap` 后引导线仍穿过父图标中心。没有则记「不涉及」。
- **U-58** · [人工] 改动涉及的列表筛选/分页：刷新页面和复制链接后条件保留，浏览器后退回到上一个条件。
- **U-59** · [人工] 若有宽表：横向滚动后首列固定，滚动后才出现接缝阴影。没有则记「不涉及」。
- **U-60** · [人工] DevTools Rendering 开启 `prefers-reduced-motion: reduce` → 无大幅位移和缩放，加载转圈仍在；同时 grep 命令：`grep -rnE 'animation: none !important' web/src/index.css` 的命中不得作用于 `*`。
- **U-61** · [人工] 改动中的每个带校验字段：输入 1 个非法字符不报错 → 失焦后报错且 `aria-invalid="true"` → 改为合法值时失焦前错误消失；提交失败焦点落在第一个错误字段；输入未被清空。
- **U-62** · [人工] 带字数上限的长文本：超出后草稿保留、超出部分高亮、提交禁用。没有则记「不涉及」。
- **U-63** · [grep] 命令：`grep -rnE 'type="number"' web/src --include='*.tsx' --exclude-dir=ui` → 通过：每个命中的字段都是数量（价格、数量、阈值），不是编号/验证码/手机号（逐条人工确认）。
- **U-64** · [人工] 表单中短字段（数量、端口、价格）不占满整行，长字段（URL、命令）占满整行。
- **U-65** · [人工] 若展示/输入卡号、手机号：分组显示、复制为纯数字、编辑时光标不跳。没有则记「不涉及」。
- **U-66** · [grep] 命令：`grep -rnE "key === 'Enter'|key === \"Enter\"" web/src --include='*.tsx' --exclude-dir=ui` → 通过：每个命中所在处理函数在提交前判断了 `isComposing`（逐条人工确认）。
- **U-67** · [人工] 改动中每个 `<input>`/`<textarea>`/`Select` → 有可见 label 且 `htmlFor` 与 `id` 对应（或包在 `<label>` 内）；placeholder 不是字段名。
- **U-68** · [人工] URL 字段输入 `api.example.com/v1 `（带空格、无协议）→ 被接受并提交为 `https://api.example.com/v1`。
- **U-69** · [人工] 每个确认 Dialog → 标题写明操作与对象，按钮是「动词 + 对象」，删除按钮为 `destructive`。
- **U-70** · [人工] 断网或让接口返回 4xx/5xx 后提交表单 → 输入保留，错误为人话，主按钮变为「重试保存」。
- **U-71** · [grep] 命令：`grep -rnE 'outline-none' web/src --include='*.tsx' --exclude-dir=ui | grep -vE 'focus-visible:|focus-within:'` → 通过：无输出。
- **U-72** · [人工] 用键盘 Tab 到 `Segmented`/Tabs/工具栏 → 整组只停一次，方向键切换，Home/End 到首尾。
- **U-73** · [人工] 若有可删除列表项：键盘聚焦某项后删除 → 焦点落到相邻项而不是回到页面顶部。没有则记「不涉及」。
- **U-74** · [人工] 键盘打开每个改动涉及的 Dialog/Sheet → Tab 不出浮层，Esc 关闭，焦点回到触发按钮，背景不随滚轮滚动。
- **U-75** · [人工] 若有自定义虚拟列表：程序滚到末项后 `scrollHeight − clientHeight − scrollTop === 0`。没有则记「不涉及」。
- **U-76** · [人工] 对改动中的高频交互界面按四项逐条打勾（全屏遮罩无 backdrop 动画、>30 条带图标列表已虚拟化或说明为何不需要、搜索索引预建、hover 链路无 `scrollIntoView`）。
- **U-77** · [grep] 命令：`grep -rnE 'offsetHeight|getBoundingClientRect' web/src --include='*.tsx' --include='*.ts' --exclude-dir=ui` → 通过：无输出，或每处所在循环内没有样式写入（逐条人工确认）。

### 7.2 去 AI 味

- **A-01** · [人工] 改动中每个操作组 → 右对齐组主按钮在最右，左对齐组主按钮在最左，纵向堆叠主按钮在最上。
- **A-02** · [grep] 命令：`grep -rnE 'border-(l|s)-(2|4|8|\[)|before:(w-0\.5|w-1)|absolute[^"]*(left|start)-0[^"]*w-(0\.5|1)\b' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出。
- **A-03** · [grep] 命令：`grep -rnE '此外|值得注意的是|赋能|无缝|之旅' web/src --include='*.ts' --include='*.tsx'` → 通过：无输出。
- **A-04** · [grep] 命令：`grep -rnP '\p{Han}[!！]|搞定啦|哎呀|开小差|我再想想' web/src --include='*.ts' --include='*.tsx'` → 通过：无输出。
- **A-05** · [grep] 命令：`grep -rnE '(执行|进行)[^，。]{0,4}操作' web/src --include='*.ts' --include='*.tsx'` → 通过：无输出。
- **A-06** · [grep] 命令：`grep -rnP '[\x{1F300}-\x{1FAFF}\x{2600}-\x{26FF}\x{2B50}]|这[三四五]件事|[三四五]个要点' web/src --include='*.ts' --include='*.tsx'` → 通过：无输出。
- **A-07** · [grep] 命令：`grep -nE ":\s*'[^'。]*。'" web/src/i18n.ts` → 通过：无输出（命中即只有一句却以句号结尾的文案）。
- **A-08** · [grep] 命令：`grep -rnE "['\">](确定|确认|提交|是|否|OK|Submit)['\"<]" web/src --include='*.ts' --include='*.tsx'` → 通过：无输出。
- **A-09** · [人工] 逐条查看改动中新增的错误文案（`toast.error`、行内错误、`ErrorState`）→ 每条都有原因和下一步。
- **A-10** · [人工] 改动中每个有 label 的输入框 → placeholder 与 label 文字不同，且是格式示例或为空。

### 7.3 控件选型

- **C-01** · [grep] 命令：`grep -rnE "window\.(confirm|alert)\(|<(div|span)[^>]*onClick=" web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出；并人工按 C-01 的场景表核对改动中按钮的 variant 与 size。
- **C-02** · [人工] 改动中的表单按 C-02 逐项核对：控件类型与场景匹配、错误为行内且失焦后出现、没有用 Toast 报字段错误、未新增表单依赖（`git diff web/package.json` 无新增依赖）。
- **C-03** · [人工] 改动中的浮层：确认/短决策用 `Dialog`，长表单与详情用 `Sheet`/`Drawer`，无三层模态；`grep -rnE 'window\.(confirm|alert)\(' web/src` 无输出。
- **C-04** · [人工] 若新增数据表：使用 `<table>` 语义，375px 下按 C-04 选定的窄屏策略无页面级横向溢出（`node web/e2e/screens.mjs` 报告 `no problems`）。没有表格则记「不涉及」。
- **C-05** · [grep] 命令：`grep -rnE '\.(isPending|isLoading|isError)\s*\?|data\?\.length\s*\?' web/src/pages web/src/components --include='*.tsx' --exclude-dir=ui` → 通过：无输出；有输出时，命中对象是 query（`useQuery` 结果）且在决定渲染加载/空/内容即不通过（应改用 `QueryView`），命中对象是 mutation（按钮忙碌态）则通过。
- **C-06** · [人工] 首次加载为等高 Skeleton，按钮提交为按钮内 Spinner 且宽度不变，筛选重拉不清空列表。
- **C-07** · [人工] 若新增分页/加载更多：场景与 C-07 对应；分页参数在 URL 中（刷新后保持）；「加载更多」写明剩余条数。没有则记「不涉及」。
- **C-08** · [grep] 命令：`grep -rnE 'toast(\.[a-z]+)?\(' web/src --include='*.tsx' --exclude-dir=ui` → 通过：每个命中都是用户主动操作后的结果回执或无字段可定位的失败（逐条人工确认），不是字段校验错误或外部事件通知。
- **C-09** · [人工] 改动中的 Tooltip 内容只有文字，无按钮/链接；含操作的浮层为点击触发。
- **C-10** · [人工] `Switch` 只出现在即时生效的设置项，不在带「保存」按钮的表单里。
- **C-11** · [人工] `Segmented`/`ToggleGroup` 选项 ≤5 且单行不折行；超过 5 项用 `Tabs`。
- **C-12** · [人工] 只读徽标（`Badge`/`Pill`/`StatusDot`）无悬停态和点击行为。
- **C-13** · [人工] 新增详情展示方式与 C-13 的场景对应（连续切换用分栏、偶尔查看用 Sheet、长表单用整页）。
- **C-14** · [命令] `VITE_DATA=mock pnpm --dir web build && pnpm --dir web preview --port 4917` 后运行 `node web/e2e/t12-markdown.mjs http://localhost:4917 <out-dir>` → 通过：输出 `all checks passed`；另 `grep -rn dangerouslySetInnerHTML web/src` 无输出。
- **C-19** · [命令] `VITE_DATA=mock pnpm --dir web build && pnpm --dir web preview --port 4947` 后运行 `node web/e2e/t47-subtasks.mjs http://localhost:4947 <out-dir>` → 通过：输出 `all checks passed`（375 与 768 两档）。
- **C-22** · [命令] `VITE_DATA=mock pnpm --dir web build && pnpm --dir web preview --port 4998` 后运行 `node web/e2e/t98-pm-stream.mjs http://localhost:4998 <out-dir>` → 通过：输出 `all checks passed`（375 与 1440、浅色与暗色）。
- **C-15** · [人工] 带说明的单选组使用 `RadioGroup` + `RadioGroupItem`，卡片内无子卡片边框和左侧竖条，键盘 Tab 只停一次、方向键切换并带可见焦点环，触控高度 ≥ 44px；条件提醒使用 `bg-muted rounded-md` 提示块 + 图标 + 可选复制的路径文本。

### 7.4 细节打磨

- **P-01** · [人工] 改动中的标题在 375px 下无单字孤行（标题带 `text-balance`），长段落带 `text-pretty`。
- **P-02** · [grep] 命令：`grep -rnE '<Button[^>]*>\s*<[A-Z][A-Za-z0-9]+ (className="[^"]*" )?/>\s*[^<\s]' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出（命中为「图标 + 文字」按钮的图标未加 `data-icon`）；多行 JSX 无法被单行 grep 覆盖，补充人工核对改动中的图标按钮。
- **P-03** · [人工] DevTools 慢放 Sheet/Dialog 开合 → 进场约 220ms 减速、退场约 150ms 加速。
- **P-04** · [人工] 改动中的设置表单首屏只有核心字段，高级项在折叠区，收起时 Tab 不会进入折叠区。
- **P-05** · [grep] 命令：`grep -rnE 'max-h-\[(9|99|999|9999)[0-9]*px\]|max-height: ?9{3,}' web/src --include='*.tsx' --include='*.css' --exclude-dir=ui` → 通过：无输出。
- **P-06** · [grep] 命令：`grep -rnE 'toISOString\(\)' web/src --include='*.tsx' --exclude-dir=ui | grep -v 'dateTime='` → 通过：无输出，或每个命中的值不作为可见文本渲染（如只用于生成文件名、请求参数；逐条人工确认）。
- **P-07** · [人工] 改动中的可逆操作：断网时点击后立即变化、失败后回滚并出现带「重试」的错误；删除类操作没有乐观更新。
- **P-08** · [人工] 改动中新增的 `TooltipProvider`/`Tooltip` 传入 `delay` 300–400；键盘聚焦时立即显示。
- **P-09** · [grep] 命令：`grep -rnE 'keepPreviousData' web/src --include='*.ts' --include='*.tsx'` → 通过：`web/src/lib/queries.ts` 中每个 queryKey 含筛选/排序/分页参数的 query 都出现在命中里；没有这类 query 时记「不涉及」。
- **P-10** · [grep] 命令：`grep -rnE "\.join\(\s*['\"](、|, |，)['\"]" web/src --include='*.ts' --include='*.tsx' --exclude-dir=ui` → 通过：无输出。
- **P-11** · [grep] 命令：`grep -rnE '\b(bg|text|border|ring|fill|stroke)-(red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-[0-9]{2,3}' web/src --include='*.tsx' --exclude-dir=ui` → 通过：无输出；并确认 `web/src/index.css` 新增颜色为 `oklch(…)`。
- **P-12** · [grep] 命令：`git diff main -- web/src/index.css | grep -E '^\+.*oklch\([0-9.]+ 0 0'` → 通过：无输出（本分支没有新增零色度的纯灰）。
- **P-13** · [人工] 1280px 下拖动左栏宽度 280→400px → 栏内卡片排版随栏宽切换，无溢出。
- **P-14** · [人工] Sheet 打开动画进行中再次点关闭/遮罩 → 立即反向，不跳回起点、不忽略点击。
- **P-15** · [人工] 新建一个空项目进入 PM 对话 → 若显示建议则 3–4 条、可键盘触发、发送首条后收起；推荐为空时无空白占位。

---

## 8. 自检记录（2026-12-10，本分支提交前）

第 7 节全部 45 条带命令的检查都在仓库根目录用 bash 和 zsh 各执行了一遍，均能正常运行（grep 退出码 0 表示有命中、1 表示无命中，没有报错）。每个 grep 模式也用一份故意违规的样例文件做过正向测试，确认能命中。

本任务按要求没有改业务代码，下表是当前代码的结果，作为后续 UI 任务的已知存量（改到相关文件时顺手修复）：

| 结果 | 条目 |
|---|---|
| 通过（无命中，或命中符合通过条件） | U-02、U-07、U-08、U-12、U-14、U-19、U-23、U-25、U-31、U-39、U-45、U-47、U-49、U-53、U-54、U-60、U-63（2 处 `type="number"` 是价格，属数量）、U-71、U-77、A-02、A-03、A-04、A-05、A-06、A-08、C-01、P-02、P-05、P-09（目前没有带筛选/分页参数的 query，记「不涉及」）、P-12 |
| 不通过（存量） | U-10：`index.css` 没有 `scrollbar-gutter`；U-30：`web/index.html` 缺 `<meta name="color-scheme">`；U-48：5 处底部 Sheet 内容区 `overflow-y-auto` 未加 `overscroll-contain`；U-66：`pages/project-settings.tsx:187` 的 Enter 未判断 `isComposing`；A-07：`web/src/i18n.ts` 有 7 条单句提示以句号结尾（第 40、60、69、74、75、79 行等）；C-05：`pages/setup.tsx:80`、`pages/task.tsx:243` 手写了 query 加载分支；P-10：4 处 `join('、')` 拼名单（setup、settings、spaces、add-bot）；P-11：`pages/setup.tsx`、`pages/settings.tsx` 共 5 处用了 `emerald-*` 原始色板 |
| 需逐条人工判定（命中数） | U-13（5）、U-16（20）、U-21（27）、U-29（5 处 `backdrop-blur`，均缺 `prefers-reduced-transparency` 降级）、U-42（3）、C-08（35）、P-06（1，`pages/knowledge.tsx:287` 用于生成日期字符串，待确认是否直接显示） |

降级说明：起草时 U-07（「标签: 值」）、U-08（列表）、C-05（加载分支）、P-06（ISO 时间）四条的 grep 误报太多或会把合规写法判为违规，已改成更窄的模式，并在条目里写明 grep 覆盖不到的部分转为人工核对。`[人工]` 条目都依赖运行中的界面或键盘/读屏操作，没有可靠的静态判定方式，所以保留为人工核对点，每条都写了具体动作和通过条件。构建与端到端截图（`pnpm build`、`node web/e2e/screens.mjs`）需要先 `pnpm install`，本次没有跑，列为人工核对环境（第 6 节）。

---

## 附：实际拉取的文档

- 目录与阅读说明：`/llms.txt`
- `/tracks/foundation.md`
- `/tracks/anti-slop.md`
- `/tracks/usage.md`
- `/tracks/craft.md`
