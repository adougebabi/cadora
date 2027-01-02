# 验收预览 Mock 状态覆盖清单

适用于 `VITE_DATA=mock` 构建。每个登记项按九个状态维度逐行记录。共用控件按相同状态实现归组，业务组件另列其实际分支。这里的「加载」包括请求等待和运行中的业务状态，「错误」包括读写失败和明确失败的业务结果，「数值极值」包括零值、达到限额或大值，「无数据（未知）」指字段未上报，对应由组件实际选择的未知或降级呈现。某个状态存在多个分支时，场景列指明已盘点的分支。

- **已覆盖**须给出可从 mock 预览复现的场景。引用格式为 `文件.ts#导出名`，对象导出可跟方法名。文件相对于 `web/src/mock`。场景在加载数据时或通过页面交互触发。
- **未覆盖**记录现有场景的缺口。引用中的 `scenarios.ts#…` 是待补导出名，用于定位缺口。
- **不适用**记录该组件没有对应维度的状态分支。独立组件随承载组件取数时，请查承载组件的加载或错误条目。

## 预览入口

使用 Node 24 和项目依赖，在仓库根目录执行 `cd web && VITE_DATA=mock pnpm build && pnpm preview`。以下路由相对于预览站点根路径。每次切换场景时从地址栏完整打开 URL，涉及持久化的操作用新浏览器上下文复现。

- 看板排序路由为 `/#/p/cadora/group?tab=board&mock-scenario=board`，方案答复路由为 `/#/p/cadora/group?mock-scenario=plan-card-reply`。录入方案答复时，输入文本用 `scenarios.ts#planCardReply`。
- `scenarios.ts#injectScenario` 与 `inbox.ts#inboxMode` 解析 hash 查询或页面查询。引擎列表、分支和候选按其条目给出的地址打开。形如 `/?motion-order=error#/…` 的参数位于页面查询，`mock/api.ts` 的对应方法读该参数。调查、历史方案、草案结果与空间项目归属使用各 mock 模块给出的入口。T-769 回归把 mock-scenario 与 tab 等路由参数放在同一段 hash 查询中，避免路由历史拼接两个查询。验收直接走这些入口和页面交互。
- 项目份额场景 `mock-slot-shares=shared|full|unknown` 写在 `#` 路由的查询串里，由 `slot-share-fixture.ts` 在页面加载时读取一次，站内跳转后仍有效。份额由 `slot-shares.ts` 按场景的运行和排队算出。
- 通用组件（空态、步进器、通知、确认弹窗）的入口：空态 `/#/inbox?inbox=empty`（待处理、已处理、全部都为空）；步进器和通知 `/#/spaces?mock-scenario=spacesSingle`，点「并发设置」、改数、「保存设置」；确认弹窗同一地址，点空间行，再点「删除空间」。不带场景参数时有多个空间，「并发设置」先列出各空间，再点一次「调整」才是步进器。场景只在页面加载时读取：同一页面里只换 `#` 后的地址不会重新加载，脚本要用新页面打开，或在跳转后 reload。完整走法见 `web/e2e/regression/t1004-component-styles.mjs`。
- 群聊页的搜索入口：`/#/p/cadora/group?mock-scenario=groupSearch`，消息就绪后按 Ctrl+K（或 ⌘K）打开 `#project-search`。768px 及以下是导航抽屉里的紧凑搜索，更宽时是「搜索」弹窗里的普通输入框。桌面群聊页头的「搜索消息」和看板（同一地址加 `tab=board`）的 `#board-search` 也是紧凑搜索。关键词用 `scenarios.ts#groupSearchTerm`，能搜到多条多行消息和两个项目。

`node web/scripts/check-mock-coverage.mjs` 校验所有已覆盖项的运行时导出。`--strict` 逐项报告未覆盖的组件、状态和待补导出名，并在存在缺口时返回非零。导出校验与页面观测分别进行。

## 群聊和共用聊天控件

渲染分支见 `pages/group.tsx`、`components/chat/index.tsx` 的 `MessageRow`、同目录卡片模块及 `components/design/chat-card.tsx`。群聊与 PM 共用的消息操作和输入控件在本节登记一次。

| 组件 | 状态 | 对应 mock 场景文件与导出名 | 是否覆盖 |
| --- | --- | --- | --- |
| 群聊消息列表和搜索（MessageList） | 默认 | `data.ts#messages` · #/p/cadora/group，读取 cadora 群消息。 | 已覆盖 |
| 群聊消息列表和搜索（MessageList） | 加载 | `api.ts#api.messages` · #/p/cadora/group，首次进入等待 mock 消息返回。 | 已覆盖 |
| 群聊消息列表和搜索（MessageList） | 空 | `api.ts#api.messages` · #/p/empty-repository/group 没有历史消息；#/p/cadora/group 搜索不存在的词可触发筛选空态。 | 已覆盖 |
| 群聊消息列表和搜索（MessageList） | 错误 | `coverage-requests.ts#coverageErrors.groupTimelineError` · #/p/cadora/group?mock-scenario=groupTimelineError，群聊记录读取失败后显示加载失败和重试入口。 | 已覆盖 |
| 群聊消息列表和搜索（MessageList） | 成功 | `scenarios.ts#groupSearch` · #/p/cadora/group?mock-scenario=groupSearch，搜索「批次索引」后只留下匹配的多行消息。 | 已覆盖 |
| 群聊消息列表和搜索（MessageList） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊消息列表和搜索（MessageList） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-team 的段落及成员引用。 | 已覆盖 |
| 群聊消息列表和搜索（MessageList） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 群聊消息列表和搜索（MessageList） | 无数据（未知） | — · MessageList 由 QueryView 承载，消息数组缺失或为空时显示空态，不渲染未知状态。 | 不适用 |
| 群聊派工卡（DispatchCard 单条） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-dispatch；展开并打开 T-91048。 | 已覆盖 |
| 群聊派工卡（DispatchCard 单条） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 群聊派工卡（DispatchCard 单条） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 群聊派工卡（DispatchCard 单条） | 错误 | `data.ts#messages` · #/p/cadora/group，cad-g3 返工失败原因和改派。 | 已覆盖 |
| 群聊派工卡（DispatchCard 单条） | 成功 | — · 没有独立成功结果。 | 不适用 |
| 群聊派工卡（DispatchCard 单条） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊派工卡（DispatchCard 单条） | 长文本/多行内容 | `data.ts#messages` · #/p/mist-tide/group，g8 长派工说明。 | 已覆盖 |
| 群聊派工卡（DispatchCard 单条） | 数值极值 | `coverage-chat.ts#dispatchCardNumericLimits` · #/p/cadora/group?mock-scenario=dispatchCardNumericLimits，对比两条单笔派工的 1 分钟和 12000 分钟预估。 | 已覆盖 |
| 群聊派工卡（DispatchCard 单条） | 无数据（未知） | `data.ts#messages` · #/p/cadora/group，cad-dispatch 未提供预估耗时。 | 已覆盖 |
| 群聊批量派工卡（DispatchCard 批量） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-batch 两笔派工并含改派；cad-queue 可展开。 | 已覆盖 |
| 群聊批量派工卡（DispatchCard 批量） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 群聊批量派工卡（DispatchCard 批量） | 空 | `coverage-chat.ts#dispatchBatchEmpty` · #/p/cadora/group?mock-scenario=dispatchBatchEmpty，查看本批派工显示 0 个任务且任务列表无条目。 | 已覆盖 |
| 群聊批量派工卡（DispatchCard 批量） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 群聊批量派工卡（DispatchCard 批量） | 成功 | — · 没有独立成功结果。 | 不适用 |
| 群聊批量派工卡（DispatchCard 批量） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊批量派工卡（DispatchCard 批量） | 长文本/多行内容 | `coverage-chat.ts#dispatchBatchLongText` · #/p/cadora/group?mock-scenario=dispatchBatchLongText，展开派工及依赖链，查看两条长标题和各自的两行派工说明。 | 已覆盖 |
| 群聊批量派工卡（DispatchCard 批量） | 数值极值 | `coverage-chat.ts#dispatchBatchNumericLimits` · #/p/cadora/group?mock-scenario=dispatchBatchNumericLimits，对比两批派工的预计总耗时 2 分钟和 24000 分钟。 | 已覆盖 |
| 群聊批量派工卡（DispatchCard 批量） | 无数据（未知） | `data.ts#messages` · #/p/cadora/group，cad-batch 未提供预计总耗时。 | 已覆盖 |
| 群聊验收进度卡（AcceptanceProgress） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-check 的进行中试跑。 | 已覆盖 |
| 群聊验收进度卡（AcceptanceProgress） | 加载 | `data.ts#messages` · #/p/cadora/group，cad-check 正在跑第 2/4 项。 | 已覆盖 |
| 群聊验收进度卡（AcceptanceProgress） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 群聊验收进度卡（AcceptanceProgress） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 群聊验收进度卡（AcceptanceProgress） | 成功 | — · 没有独立成功结果。 | 不适用 |
| 群聊验收进度卡（AcceptanceProgress） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊验收进度卡（AcceptanceProgress） | 长文本/多行内容 | `coverage-chat.ts#acceptanceProgressLongText` · #/p/cadora/group?mock-scenario=acceptanceProgressLongText，查看进行中的交付指引验收卡及两行检查说明。 | 已覆盖 |
| 群聊验收进度卡（AcceptanceProgress） | 数值极值 | `coverage-chat.ts#acceptanceProgressNumericLimits` · #/p/cadora/group?mock-scenario=acceptanceProgressNumericLimits，对比正在运行的第 1/2 项和第 9999/12000 项。 | 已覆盖 |
| 群聊验收进度卡（AcceptanceProgress） | 无数据（未知） | — · AcceptanceProgress 隐藏缺失的 current/total，startedAt 缺失时使用消息时间。 | 不适用 |
| 群聊验收结果卡（ResultCard → StructuredAcceptanceCard） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-acc-pass；展开验收结果和证据。 | 已覆盖 |
| 群聊验收结果卡（ResultCard → StructuredAcceptanceCard） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 群聊验收结果卡（ResultCard → StructuredAcceptanceCard） | 空 | — · ResultCard 只有在 items.length 大于零时才选择 StructuredAcceptanceCard，空数组切换成通用卡。 | 不适用 |
| 群聊验收结果卡（ResultCard → StructuredAcceptanceCard） | 错误 | `data.ts#messages` · #/p/cadora/group，cad-acc-fail；查看 C2 和预期/实际截图。 | 已覆盖 |
| 群聊验收结果卡（ResultCard → StructuredAcceptanceCard） | 成功 | `data.ts#messages` · #/p/cadora/group，cad-acc-pass 通过并自动合并。 | 已覆盖 |
| 群聊验收结果卡（ResultCard → StructuredAcceptanceCard） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊验收结果卡（ResultCard → StructuredAcceptanceCard） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-acc-fail 的验收标准和失败详情。 | 已覆盖 |
| 群聊验收结果卡（ResultCard → StructuredAcceptanceCard） | 数值极值 | `coverage-chat.ts#acceptanceReportNumericLimits` · #/p/cadora/group?mock-scenario=acceptanceReportNumericLimits，打开 T-91193 两条报告，对比 1 秒和 3 小时 20 分。 | 已覆盖 |
| 群聊验收结果卡（ResultCard → StructuredAcceptanceCard） | 无数据（未知） | — · StructuredAcceptanceCard 隐藏未上报的 elapsedSec，缺失 targetBranch 时使用「目标分支」文案。 | 不适用 |
| 群聊验收确认卡（StructuredAcceptanceCard） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-guide-acceptance 展示确认并合并和对比图。 | 已覆盖 |
| 群聊验收确认卡（StructuredAcceptanceCard） | 加载 | `api.ts#api.act` · #/p/cadora/group，对 T-91324 点击确认并合并。 | 已覆盖 |
| 群聊验收确认卡（StructuredAcceptanceCard） | 空 | `coverage-chat.ts#acceptanceDecisionEmpty` · #/p/cadora/group?mock-scenario=acceptanceDecisionEmpty，查看 T-91324 显示本次验收未提供前后对比截图。 | 已覆盖 |
| 群聊验收确认卡（StructuredAcceptanceCard） | 错误 | `coverage-requests.ts#coverageErrors.acceptanceDecisionError` · #/p/cadora/group?mock-scenario=acceptanceDecisionError，对 T-91324 点确认并合并，显示验收结果已更新。 | 已覆盖 |
| 群聊验收确认卡（StructuredAcceptanceCard） | 成功 | `api.ts#api.act` · #/p/cadora/group，确认后查看 T-91324 的合并结果。 | 已覆盖 |
| 群聊验收确认卡（StructuredAcceptanceCard） | 禁用 | `api.ts#api.task` · #/p/cadora/group，首次读取 T-91324 当前验收结果前主操作禁用。 | 已覆盖 |
| 群聊验收确认卡（StructuredAcceptanceCard） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-guide-acceptance 的六项检查列表及截图说明。 | 已覆盖 |
| 群聊验收确认卡（StructuredAcceptanceCard） | 数值极值 | `data.ts#messages` · #/p/cadora/group，T-91324 的 unverified 为 0。 | 已覆盖 |
| 群聊验收确认卡（StructuredAcceptanceCard） | 无数据（未知） | — · StructuredAcceptanceCard 缺少检查计数时用 result.summary，未读取到任务时展示读取提示。 | 不适用 |
| 群聊待确认合并卡（MergeConfirmationCard） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-merge-confirmation 展示合并、打回及未验证项。 | 已覆盖 |
| 群聊待确认合并卡（MergeConfirmationCard） | 加载 | `api.ts#api.act` · #/p/cadora/group，点合并或打回后等待 mock 更新。 | 已覆盖 |
| 群聊待确认合并卡（MergeConfirmationCard） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 群聊待确认合并卡（MergeConfirmationCard） | 错误 | `coverage-requests.ts#coverageErrors.mergeConfirmationError` · #/p/cadora/group?mock-scenario=mergeConfirmationError，对 T-91417 点还是合并，显示操作未完成提示。 | 已覆盖 |
| 群聊待确认合并卡（MergeConfirmationCard） | 成功 | `api.ts#api.act` · #/p/cadora/group，合并/打回后显示已处理结果。 | 已覆盖 |
| 群聊待确认合并卡（MergeConfirmationCard） | 禁用 | `api.ts#api.act` · #/p/cadora/group，一个操作提交中另一个操作禁用。 | 已覆盖 |
| 群聊待确认合并卡（MergeConfirmationCard） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，展开 T-91417 的未验证验收标准，包含多条完整说明。 | 已覆盖 |
| 群聊待确认合并卡（MergeConfirmationCard） | 数值极值 | `coverage-chat.ts#mergeConfirmationNumericLimits` · #/p/cadora/group?mock-scenario=mergeConfirmationNumericLimits，对比待确认合并卡的 0/1 与 9999/12000 项已通过。 | 已覆盖 |
| 群聊待确认合并卡（MergeConfirmationCard） | 无数据（未知） | `coverage-chat.ts#mergeConfirmationUnknown` · #/p/cadora/group?mock-scenario=mergeConfirmationUnknown，查看旧交付任务缺少检查计数和分支，显示未知。 | 已覆盖 |
| 群聊运行卡（DevelopmentCard 运行和中止） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-running；查看运行环境和尝试次数。 | 已覆盖 |
| 群聊运行卡（DevelopmentCard 运行和中止） | 加载 | `data.ts#messages` · #/p/cadora/group，cad-running 业务状态为开发中。 | 已覆盖 |
| 群聊运行卡（DevelopmentCard 运行和中止） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 群聊运行卡（DevelopmentCard 运行和中止） | 错误 | `data.ts#messages` · #/p/cadora/group，cad-stopped 类型检查失败。 | 已覆盖 |
| 群聊运行卡（DevelopmentCard 运行和中止） | 成功 | `coverage-requests.ts#coverageDelays.developmentRunDisabled` · #/p/cadora/group?mock-scenario=developmentRunDisabled，点重试这一步，等待 T-91049 显示已重新排队。 | 已覆盖 |
| 群聊运行卡（DevelopmentCard 运行和中止） | 禁用 | `coverage-requests.ts#coverageDelays.developmentRunDisabled` · #/p/cadora/group?mock-scenario=developmentRunDisabled，点 T-91049 的重试这一步，观察强制交验在等待期间禁用。 | 已覆盖 |
| 群聊运行卡（DevelopmentCard 运行和中止） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-stopped 多行 TypeScript 错误详情。 | 已覆盖 |
| 群聊运行卡（DevelopmentCard 运行和中止） | 数值极值 | `coverage-chat.ts#developmentRunNumericLimits` · #/p/cadora/group?mock-scenario=developmentRunNumericLimits，对比开发卡的第 1 次与第 1000 次运行。 | 已覆盖 |
| 群聊运行卡（DevelopmentCard 运行和中止） | 无数据（未知） | — · DevelopmentCard 直接插值 runtime 和 attempt，缺字段没有未知分支。 | 不适用 |
| 群聊提交交付卡（CommitCard） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-submitted；展开文件列表和提交引用。 | 已覆盖 |
| 群聊提交交付卡（CommitCard） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 群聊提交交付卡（CommitCard） | 空 | `coverage-chat.ts#developmentCommitEmpty` · #/p/cadora/group?mock-scenario=developmentCommitEmpty，查看交付卡显示 0 个文件变更，文件列表无条目。 | 已覆盖 |
| 群聊提交交付卡（CommitCard） | 错误 | — · ResultCard 的 fail 按通用结果渲染，CommitCard 只有提交成功分支。 | 不适用 |
| 群聊提交交付卡（CommitCard） | 成功 | `data.ts#messages` · #/p/cadora/group，cad-submitted 显示提交完成；可查看后续验收消息。 | 已覆盖 |
| 群聊提交交付卡（CommitCard） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊提交交付卡（CommitCard） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-submitted 的四个文件路径与变更明细。 | 已覆盖 |
| 群聊提交交付卡（CommitCard） | 数值极值 | `data.ts#messages` · #/p/cadora/group，cad-submitted 文件变更删除数为 0。 | 已覆盖 |
| 群聊提交交付卡（CommitCard） | 无数据（未知） | `coverage-chat.ts#developmentCommitUnknown` · #/p/cadora/group?mock-scenario=developmentCommitUnknown，查看旧验收人名称缺失时显示 @未知。 | 已覆盖 |
| 群聊通用结果卡（GeneralResult） | 默认 | `data.ts#messages` · #/p/mist-tide/group，g11 通用结果和证据操作。 | 已覆盖 |
| 群聊通用结果卡（GeneralResult） | 加载 | `api.ts#api.act` · #/p/mist-tide/group，点 g11 的合并等待结果。 | 已覆盖 |
| 群聊通用结果卡（GeneralResult） | 空 | — · GeneralResult 保留 taskId 和 headline；空 evidence 或 actions 隐藏各自区块。 | 不适用 |
| 群聊通用结果卡（GeneralResult） | 错误 | `data.ts#messages` · #/p/mist-tide/group，g5 的验收失败结果。 | 已覆盖 |
| 群聊通用结果卡（GeneralResult） | 成功 | `data.ts#messages` · #/p/mist-tide/group，g11 的通过及合并操作。 | 已覆盖 |
| 群聊通用结果卡（GeneralResult） | 禁用 | `scenarios.ts#groupResultDisabled` · #/p/mist-tide/group?mock-scenario=groupResultDisabled，点击 g11 合并，等待期间合并按钮禁用。 | 已覆盖 |
| 群聊通用结果卡（GeneralResult） | 长文本/多行内容 | `data.ts#messages` · #/p/mist-tide/group，g5 的多行验收输出。 | 已覆盖 |
| 群聊通用结果卡（GeneralResult） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 群聊通用结果卡（GeneralResult） | 无数据（未知） | — · GeneralResult 未返回 outcome 时隐藏结果徽标，未返回证据时隐藏证据区。 | 不适用 |
| 群聊设计进行中（DesignProgress） | 默认 | `data.ts#messages` · #/p/mist-tide/group，g-design-progress。 | 已覆盖 |
| 群聊设计进行中（DesignProgress） | 加载 | `data.ts#messages` · #/p/mist-tide/group，正在准备新版本设计。 | 已覆盖 |
| 群聊设计进行中（DesignProgress） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 群聊设计进行中（DesignProgress） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 群聊设计进行中（DesignProgress） | 成功 | — · 没有独立成功结果。 | 不适用 |
| 群聊设计进行中（DesignProgress） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊设计进行中（DesignProgress） | 长文本/多行内容 | `scenarios.ts#designProgressLongText` · #/p/mist-tide/group?mock-scenario=designProgressLongText，T-91034 设计进行中卡显示两行真实说明。 | 已覆盖 |
| 群聊设计进行中（DesignProgress） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 群聊设计进行中（DesignProgress） | 无数据（未知） | `scenarios.ts#designProgressUnknown` · #/p/mist-tide/group?mock-scenario=designProgressUnknown，T-91034 设计进行中卡未返回版本，显示版本未知。 | 已覆盖 |
| 群聊设计交付/原型卡（DesignChatCard、PrototypeCard） | 默认 | `data.ts#messages` · #/p/mist-tide/group，g10 待审核版本、g9a 旧版本。 | 已覆盖 |
| 群聊设计交付/原型卡（DesignChatCard、PrototypeCard） | 加载 | `api.ts#api.act` · #/p/mist-tide/group，g10 审批时等待。 | 已覆盖 |
| 群聊设计交付/原型卡（DesignChatCard、PrototypeCard） | 空 | — · DesignChatCard 的 screenshots 缺失时隐藏截图轨，保留原型卡和预览入口。 | 不适用 |
| 群聊设计交付/原型卡（DesignChatCard、PrototypeCard） | 错误 | `data.ts#messages` · #/p/mist-tide/group，g9a 已打回。 | 已覆盖 |
| 群聊设计交付/原型卡（DesignChatCard、PrototypeCard） | 成功 | `data.ts#messages` · #/p/cadora/group，cad-design-approved 展示已通过并移交开发；#/p/mist-tide/group 也有已通过示例。 | 已覆盖 |
| 群聊设计交付/原型卡（DesignChatCard、PrototypeCard） | 禁用 | `scenarios.ts#groupPrototypeDisabled` · #/p/mist-tide/group?mock-scenario=groupPrototypeDisabled，点击 g10 的审批，等待期间禁用。 | 已覆盖 |
| 群聊设计交付/原型卡（DesignChatCard、PrototypeCard） | 长文本/多行内容 | `data.ts#messages` · #/p/mist-tide/group，g10 设计说明和双端截图。 | 已覆盖 |
| 群聊设计交付/原型卡（DesignChatCard、PrototypeCard） | 数值极值 | `scenarios.ts#groupPrototypeNumericLimits` · #/p/mist-tide/group?mock-scenario=groupPrototypeNumericLimits，打开 T-91022 两版设计，对比第 1 版与第 1024 版。 | 已覆盖 |
| 群聊设计交付/原型卡（DesignChatCard、PrototypeCard） | 无数据（未知） | `scenarios.ts#groupPrototypeUnknown` · #/p/mist-tide/group?mock-scenario=groupPrototypeUnknown，T-91022 的设计卡省略分支及提交，显示分支未知与提交未知。 | 已覆盖 |
| 群聊方案卡（PlanCard） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-plan-ready 的 v2 和 cad-plan-archive 的 v1。 | 已覆盖 |
| 群聊方案卡（PlanCard） | 加载 | `api.ts#api.task` · #/p/cadora/group，打开方案等任务详情；补充答案后提交可见处理中。 | 已覆盖 |
| 群聊方案卡（PlanCard） | 空 | `data.ts#messages` · #/p/cadora/group，cad-plan-archive 无待拍板问题。 | 已覆盖 |
| 群聊方案卡（PlanCard） | 错误 | `coverage-requests.ts#coverageErrors.groupPlanError` · #/p/cadora/group?mock-scenario=groupPlanError，查看 T-60 当前方案详情读取失败。 | 已覆盖 |
| 群聊方案卡（PlanCard） | 成功 | `api.ts#api.feedback` · #/p/cadora/group?mock-scenario=plan-card-reply，回答至少一道问题后交给方案 bot。 | 已覆盖 |
| 群聊方案卡（PlanCard） | 禁用 | `scenarios.ts#injectScenario` · #/p/cadora/group?mock-scenario=plan-card-reply，答复框为空时提交禁用。 | 已覆盖 |
| 群聊方案卡（PlanCard） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-plan-ready 的多段 Markdown 和子任务表。 | 已覆盖 |
| 群聊方案卡（PlanCard） | 数值极值 | `scenarios.ts#groupPlanNumericLimits` · #/p/cadora/group?mock-scenario=groupPlanNumericLimits，T-60 无待拍板问题或待处理答复，卡片显示确认后创建 2048 个开发任务。 | 已覆盖 |
| 群聊方案卡（PlanCard） | 无数据（未知） | `coverage-chat.ts#groupPlanUnknown` · #/p/cadora/group?mock-scenario=groupPlanUnknown，查看交付消息没记录版本号时显示版本未知。 | 已覆盖 |
| 群聊决策卡（DecisionCard） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-group-decision 两个选项、推荐项及上下文。 | 已覆盖 |
| 群聊决策卡（DecisionCard） | 加载 | `api.ts#api.decide` · #/p/cadora/group，点击 cad-group-decision 的选项。 | 已覆盖 |
| 群聊决策卡（DecisionCard） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 群聊决策卡（DecisionCard） | 错误 | `coverage-requests.ts#coverageErrors.groupDecisionError` · #/p/cadora/group?mock-scenario=groupDecisionError，选择暂停排查，查看拍板提交失败。 | 已覆盖 |
| 群聊决策卡（DecisionCard） | 成功 | `api.ts#api.decide` · #/p/cadora/group，选项处理完成后显示拍板结果。 | 已覆盖 |
| 群聊决策卡（DecisionCard） | 禁用 | `api.ts#api.decide` · #/p/cadora/group，选择请求进行中时按钮禁用。 | 已覆盖 |
| 群聊决策卡（DecisionCard） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-group-decision 展开上下文及选项说明。 | 已覆盖 |
| 群聊决策卡（DecisionCard） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 群聊决策卡（DecisionCard） | 无数据（未知） | — · DecisionCard 未返回 chosen 时展示待选项；已处理但无 chosen 时展示未记录选项，未渲染未知。 | 不适用 |
| 群聊调查报告卡（InvestigationCard） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-filter-investigation 有复现步骤、证据和后续任务。 | 已覆盖 |
| 群聊调查报告卡（InvestigationCard） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 群聊调查报告卡（InvestigationCard） | 空 | `investigation-fixture.ts#withIncompleteInvestigation` · /?investigation=incomplete#/p/cadora/group，移除复现部分及路由结果。 | 已覆盖 |
| 群聊调查报告卡（InvestigationCard） | 错误 | `scenarios.ts#groupInvestigationError` · #/p/cadora/group?mock-scenario=groupInvestigationError，T-91246 调查卡显示分流出错及原因。 | 已覆盖 |
| 群聊调查报告卡（InvestigationCard） | 成功 | `data.ts#messages` · #/p/cadora/group，cad-filter-investigation 已产出调查结论。 | 已覆盖 |
| 群聊调查报告卡（InvestigationCard） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊调查报告卡（InvestigationCard） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，展开调查证据及复现长文。 | 已覆盖 |
| 群聊调查报告卡（InvestigationCard） | 数值极值 | `scenarios.ts#groupInvestigationNumericLimits` · #/p/cadora/group?mock-scenario=groupInvestigationNumericLimits，T-91246 调查卡显示 1 个已记录待办和 256 个待决定项。 | 已覆盖 |
| 群聊调查报告卡（InvestigationCard） | 无数据（未知） | — · InvestigationCard 用未附报告、未记录主线任务等说明表示缺失，未渲染未知。 | 不适用 |
| 群聊额度通知卡（QuotaCard） | 默认 | `data.ts#messages` · #/p/mist-tide/group，g9 本地暂停卡；#/p/cadora/group 的 cad-quota-released 展示恢复。 | 已覆盖 |
| 群聊额度通知卡（QuotaCard） | 加载 | `api.ts#api.runs` · #/p/mist-tide/group，展开 g9 的运行日志。 | 已覆盖 |
| 群聊额度通知卡（QuotaCard） | 空 | `scenarios.ts#groupQuotaEmpty` · #/p/mist-tide/group?mock-scenario=groupQuotaEmpty，g9 额度卡显示 0 个受影响挂起任务。 | 已覆盖 |
| 群聊额度通知卡（QuotaCard） | 错误 | `scenarios.ts#groupQuotaError` · #/p/mist-tide/group?mock-scenario=groupQuotaError，在 g9 点击解除额度限制，显示节点未确认恢复。 | 已覆盖 |
| 群聊额度通知卡（QuotaCard） | 成功 | `data.ts#messages` · #/p/cadora/group，cad-quota-released 显示已恢复派工。 | 已覆盖 |
| 群聊额度通知卡（QuotaCard） | 禁用 | `scenarios.ts#groupQuotaDisabled` · #/p/mist-tide/group?mock-scenario=groupQuotaDisabled，g9 额度卡显示等待恢复中，操作禁用。 | 已覆盖 |
| 群聊额度通知卡（QuotaCard） | 长文本/多行内容 | `scenarios.ts#groupQuotaLongText` · #/p/mist-tide/group?mock-scenario=groupQuotaLongText，g9 额度卡显示多行暂停原因。 | 已覆盖 |
| 群聊额度通知卡（QuotaCard） | 数值极值 | `scenarios.ts#groupQuotaNumericLimits` · #/p/mist-tide/group?mock-scenario=groupQuotaNumericLimits，g9 额度卡显示剩余 0 次、上限 120000 次。 | 已覆盖 |
| 群聊额度通知卡（QuotaCard） | 无数据（未知） | `scenarios.ts#groupQuotaUnknown` · #/p/mist-tide/group?mock-scenario=groupQuotaUnknown，g9 额度卡未返回剩余额度，显示剩余未知。 | 已覆盖 |
| 群聊重试卡（TextBubble.retry） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-g5，第 2/3 次重试。 | 已覆盖 |
| 群聊重试卡（TextBubble.retry） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 群聊重试卡（TextBubble.retry） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 群聊重试卡（TextBubble.retry） | 错误 | `data.ts#messages` · #/p/cadora/group，cad-g5 单元测试失败。 | 已覆盖 |
| 群聊重试卡（TextBubble.retry） | 成功 | — · TextBubble.retry 是失败重试通知；后续成功交付进入 ResultCard，重试卡无成功状态。 | 不适用 |
| 群聊重试卡（TextBubble.retry） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊重试卡（TextBubble.retry） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-g5 展开输出。 | 已覆盖 |
| 群聊重试卡（TextBubble.retry） | 数值极值 | `scenarios.ts#retryCardNumericLimits` · #/p/cadora/group?mock-scenario=retryCardNumericLimits，T-91049 重试卡显示第 1024 次重试，宽屏同时显示总量 2048。 | 已覆盖 |
| 群聊重试卡（TextBubble.retry） | 无数据（未知） | — · TextBubble.retry 直接插值 attempt 和 total，未返回时没有未知提示。 | 不适用 |
| 群聊动态行及详情（StatusUpdates、异常卡） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-update-legacy 及过程/里程碑动态。 | 已覆盖 |
| 群聊动态行及详情（StatusUpdates、异常卡） | 加载 | `data.ts#messages` · #/p/cadora/group，cad-update-retry 的自动合并重试。 | 已覆盖 |
| 群聊动态行及详情（StatusUpdates、异常卡） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 群聊动态行及详情（StatusUpdates、异常卡） | 错误 | `data.ts#messages` · #/p/cadora/group，cad-update-anomaly 异常推送。 | 已覆盖 |
| 群聊动态行及详情（StatusUpdates、异常卡） | 成功 | `data.ts#messages` · #/p/cadora/group，cad-update-merged 合并成功。 | 已覆盖 |
| 群聊动态行及详情（StatusUpdates、异常卡） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊动态行及详情（StatusUpdates、异常卡） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，展开 cad-update-retry 或异常卡的多行日志。 | 已覆盖 |
| 群聊动态行及详情（StatusUpdates、异常卡） | 数值极值 | `data.ts#messages` · #/p/cadora/group，cad-update-cleanup 报告释放 2201170739 字节。 | 已覆盖 |
| 群聊动态行及详情（StatusUpdates、异常卡） | 无数据（未知） | — · groupStatusUpdate 仅接收可识别的状态消息；withStatusUpdateDefaults 将未返回的 level 归为 process。 | 不适用 |
| 群聊及 PM 思考指示（ThinkingLine、StreamCaret） | 默认 | `data.ts#messages` · #/p/cadora/group 或 #/p/cadora/pm，有当前和历史思考步骤。 | 已覆盖 |
| 群聊及 PM 思考指示（ThinkingLine、StreamCaret） | 加载 | `data.ts#messages` · #/p/cadora/group 的 cad-g-progress 或 #/p/cadora/pm 的 cad-progress；首次加载后尽早观察。 | 已覆盖 |
| 群聊及 PM 思考指示（ThinkingLine、StreamCaret） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 群聊及 PM 思考指示（ThinkingLine、StreamCaret） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 群聊及 PM 思考指示（ThinkingLine、StreamCaret） | 成功 | `data.ts#messages` · #/p/cadora/group 的 cad-g-progress-done 或 #/p/cadora/pm 的 cad-progress-done；也可等待模拟回复。 | 已覆盖 |
| 群聊及 PM 思考指示（ThinkingLine、StreamCaret） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊及 PM 思考指示（ThinkingLine、StreamCaret） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-g-progress-done 含四条进度。 | 已覆盖 |
| 群聊及 PM 思考指示（ThinkingLine、StreamCaret） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 群聊及 PM 思考指示（ThinkingLine、StreamCaret） | 无数据（未知） | — · ThinkingLine 缺少当前 step 时使用默认思考动画或文案，不渲染未知。 | 不适用 |
| 聊天消息气泡、引用、回复菜单和跳转（TextBubble、Quote） | 默认 | `data.ts#messages` · #/p/cadora/group，cad-g-refs 中的任务/提交/PR；悬停或长按消息打开菜单。 | 已覆盖 |
| 聊天消息气泡、引用、回复菜单和跳转（TextBubble、Quote） | 加载 | `api.ts#api.send` · #/p/cadora/group 或 #/p/cadora/pm，发送消息可见发送中。 | 已覆盖 |
| 聊天消息气泡、引用、回复菜单和跳转（TextBubble、Quote） | 空 | — · TextBubble 不渲染空正文；无效消息由 UnavailableMessage 替代。 | 不适用 |
| 聊天消息气泡、引用、回复菜单和跳转（TextBubble、Quote） | 错误 | `coverage-chat.ts#chatMessageError` · #/p/cadora/group?mock-scenario=chatMessageError，查看带正文的发送失败消息及失败原因。 | 已覆盖 |
| 聊天消息气泡、引用、回复菜单和跳转（TextBubble、Quote） | 成功 | `quoted-replies.ts#addQuotedReplies` · #/p/cadora/group 或 #/p/cadora/pm，查看示例引用回复；也可在菜单中引用后发送。 | 已覆盖 |
| 聊天消息气泡、引用、回复菜单和跳转（TextBubble、Quote） | 禁用 | — · 消息气泡和引用没有独立的禁用字段；没有回复目标时移除入口。 | 不适用 |
| 聊天消息气泡、引用、回复菜单和跳转（TextBubble、Quote） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-team 的多段消息；cad-g-refs 含多个行内引用。 | 已覆盖 |
| 聊天消息气泡、引用、回复菜单和跳转（TextBubble、Quote） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 聊天消息气泡、引用、回复菜单和跳转（TextBubble、Quote） | 无数据（未知） | — · 引用卡缺少来源时显示失效占位；TextBubble 的空正文会被隐藏。 | 不适用 |
| 聊天输入、发送、附件及图片查看（Composer、ChatImages） | 默认 | `api.ts#api.send` · #/p/cadora/group 或 #/p/cadora/pm，在消息框输入文字；可添加图片。 | 已覆盖 |
| 聊天输入、发送、附件及图片查看（Composer、ChatImages） | 加载 | `api.ts#api.send` · #/p/cadora/group 或 #/p/cadora/pm，点击发送后观察发送状态。 | 已覆盖 |
| 聊天输入、发送、附件及图片查看（Composer、ChatImages） | 空 | `api.ts#api.messages` · #/p/cadora/group 或 #/p/cadora/pm，首次进入时输入框为空。 | 已覆盖 |
| 聊天输入、发送、附件及图片查看（Composer、ChatImages） | 错误 | `api.ts#api.send` · #/p/cadora/pm，使用默认不支持图片的 PM 引擎，尝试发送带图片消息。 | 已覆盖 |
| 聊天输入、发送、附件及图片查看（Composer、ChatImages） | 成功 | `api.ts#api.send` · #/p/cadora/group 或 #/p/cadora/pm，发送文字后进入消息列表。 | 已覆盖 |
| 聊天输入、发送、附件及图片查看（Composer、ChatImages） | 禁用 | `api.ts#api.messages` · #/p/cadora/group 或 #/p/cadora/pm，空白草稿禁用发送；上传/发送时也受控件状态约束。 | 已覆盖 |
| 聊天输入、发送、附件及图片查看（Composer、ChatImages） | 长文本/多行内容 | `scenarios.ts#composerLongText` · #/p/cadora/group?mock-scenario=composerLongText，启动时恢复已有草稿，输入框显示两行交付核对说明。 | 已覆盖 |
| 聊天输入、发送、附件及图片查看（Composer、ChatImages） | 数值极值 | `scenarios.ts#composerNumericLimits` · #/p/cadora/group?mock-scenario=composerNumericLimits，用预览图验证 1 张至 4 张附件计数及第 5 张的上限。 | 已覆盖 |
| 聊天输入、发送、附件及图片查看（Composer、ChatImages） | 无数据（未知） | — · Composer 没有服务端草稿时回退为空输入，附件列表缺失时回退为空列表。 | 不适用 |
| 群聊成员候选与 @ 发送目标（MentionPicker） | 默认 | `api.ts#api.mentionCandidates` · #/p/cadora/group，输入 @；可切换候选或选择具体成员。 | 已覆盖 |
| 群聊成员候选与 @ 发送目标（MentionPicker） | 加载 | `api.ts#api.mentionCandidates` · #/p/cadora/group，首次打开候选时等待请求。 | 已覆盖 |
| 群聊成员候选与 @ 发送目标（MentionPicker） | 空 | `api.ts#api.mentionCandidates` · #/p/cadora/group?mentions=empty，输入 @。 | 已覆盖 |
| 群聊成员候选与 @ 发送目标（MentionPicker） | 错误 | `api.ts#api.mentionCandidates` · #/p/cadora/group?mentions=error，输入 @。 | 已覆盖 |
| 群聊成员候选与 @ 发送目标（MentionPicker） | 成功 | `api.ts#api.send` · #/p/cadora/group，选择成员并发送。 | 已覆盖 |
| 群聊成员候选与 @ 发送目标（MentionPicker） | 禁用 | — · MentionPicker 不可联系的成员在 mock 候选层过滤，option 没有禁用数据分支。 | 不适用 |
| 群聊成员候选与 @ 发送目标（MentionPicker） | 长文本/多行内容 | `scenarios.ts#mentionLongText` · #/p/cadora/group?mock-scenario=mentionLongText，输入 @折，清空搜索词后选择长名称的折纸 Bot。 | 已覆盖 |
| 群聊成员候选与 @ 发送目标（MentionPicker） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 群聊成员候选与 @ 发送目标（MentionPicker） | 无数据（未知） | `scenarios.ts#mentionUnknown` · #/p/cadora/group?mock-scenario=mentionUnknown，输入 @ 并查看折纸 Bot 状态缺少活动任务，显示未知。 | 已覆盖 |
| 群聊活动栏及成员任务跳转（ActivityBar） | 默认 | `data.ts#bots` · #/p/cadora/group，查看活跃成员并点任务引用。 | 已覆盖 |
| 群聊活动栏及成员任务跳转（ActivityBar） | 加载 | `api.ts#api.bots` · #/p/cadora/group，首次读取成员列表。 | 已覆盖 |
| 群聊活动栏及成员任务跳转（ActivityBar） | 空 | `api.ts#api.bots` · #/p/empty-repository/group，无项目成员。 | 已覆盖 |
| 群聊活动栏及成员任务跳转（ActivityBar） | 错误 | — · ActivityBar 只接收 bots 数组，读取错误由承载页处理，活动栏无 error 入参。 | 不适用 |
| 群聊活动栏及成员任务跳转（ActivityBar） | 成功 | — · 没有独立成功结果。 | 不适用 |
| 群聊活动栏及成员任务跳转（ActivityBar） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 群聊活动栏及成员任务跳转（ActivityBar） | 长文本/多行内容 | — · 内容为固定短标签或图形。 | 不适用 |
| 群聊活动栏及成员任务跳转（ActivityBar） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 群聊活动栏及成员任务跳转（ActivityBar） | 无数据（未知） | — · ActivityBar 仅保留有 activity 且状态为 working、stuck 或 waiting 的成员，缺字段时隐藏。 | 不适用 |
| 聊天日分隔、时间与失效消息占位（DaySeparator、UnavailableMessage） | 默认 | `data.ts#messages` · #/p/mist-tide/group，跨天消息及时间戳。 | 已覆盖 |
| 聊天日分隔、时间与失效消息占位（DaySeparator、UnavailableMessage） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 聊天日分隔、时间与失效消息占位（DaySeparator、UnavailableMessage） | 空 | — · DaySeparator 没有可显示的跨日时间时不创建分隔行；UnavailableMessage 是失效回退而非空列表。 | 不适用 |
| 聊天日分隔、时间与失效消息占位（DaySeparator、UnavailableMessage） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 聊天日分隔、时间与失效消息占位（DaySeparator、UnavailableMessage） | 成功 | — · 没有独立成功结果。 | 不适用 |
| 聊天日分隔、时间与失效消息占位（DaySeparator、UnavailableMessage） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 聊天日分隔、时间与失效消息占位（DaySeparator、UnavailableMessage） | 长文本/多行内容 | — · 内容为固定短标签或图形。 | 不适用 |
| 聊天日分隔、时间与失效消息占位（DaySeparator、UnavailableMessage） | 数值极值 | — · DaySeparator 渲染日期而非数值计量，TimeAgo 将毫秒转为时间标签。 | 不适用 |
| 聊天日分隔、时间与失效消息占位（DaySeparator、UnavailableMessage） | 无数据（未知） | — · MessageList 仅比较有效时间以渲染日期，TimeAgo 对未提供时间不显示内容。 | 不适用 |

## PM 私聊

实际分支见 `pages/pm.tsx` 的 `pmCards` 与群聊共用的 `MessageRow`。PM 的验收路由为 `/#/p/cadora/pm`。

| 组件 | 状态 | 对应 mock 场景文件与导出名 | 是否覆盖 |
| --- | --- | --- | --- |
| PM 消息列表和会话头（PmPage、PmBar） | 默认 | `data.ts#messages` · #/p/cadora/pm，打开 PM 直连和成员面板。 | 已覆盖 |
| PM 消息列表和会话头（PmPage、PmBar） | 加载 | `api.ts#api.messages` · #/p/cadora/pm，首次读取。 | 已覆盖 |
| PM 消息列表和会话头（PmPage、PmBar） | 空 | `api.ts#api.messages` · #/p/empty-repository/pm，无会话历史。 | 已覆盖 |
| PM 消息列表和会话头（PmPage、PmBar） | 错误 | `coverage-requests.ts#coverageErrors.pmTimelineError` · #/p/cadora/pm?mock-scenario=pmTimelineError，会话记录读取失败后显示加载失败和重试入口。 | 已覆盖 |
| PM 消息列表和会话头（PmPage、PmBar） | 成功 | `data.ts#messages` · #/p/cadora/pm，读取消息后定位到最新项。 | 已覆盖 |
| PM 消息列表和会话头（PmPage、PmBar） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| PM 消息列表和会话头（PmPage、PmBar） | 长文本/多行内容 | `coverage-chat.ts#pmTimelineLongText` · #/p/cadora/pm?mock-scenario=pmTimelineLongText，查看发布批次核对和下一批交付计划两段正文。 | 已覆盖 |
| PM 消息列表和会话头（PmPage、PmBar） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| PM 消息列表和会话头（PmPage、PmBar） | 无数据（未知） | `scenarios.ts#pmTimelineUnknown` · #/p/cadora/pm?mock-scenario=pmTimelineUnknown，PM 成员仍存在，未上报的今日花费和在线状态显示未知。 | 已覆盖 |
| PM 决策卡（DecisionCard） | 默认 | `data.ts#messages` · #/p/cadora/pm 的 cad-limit，或 #/p/mist-tide/pm 的 m7。 | 已覆盖 |
| PM 决策卡（DecisionCard） | 加载 | `api.ts#api.decide` · #/p/cadora/pm，对 cad-limit 选择选项。 | 已覆盖 |
| PM 决策卡（DecisionCard） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| PM 决策卡（DecisionCard） | 错误 | `coverage-requests.ts#coverageErrors.pmDecisionError` · #/p/cadora/pm?mock-scenario=pmDecisionError，选择增加一次运行机会，查看拍板提交失败。 | 已覆盖 |
| PM 决策卡（DecisionCard） | 成功 | `data.ts#messages` · #/p/cadora/pm，cad-p-card 有已选结果。 | 已覆盖 |
| PM 决策卡（DecisionCard） | 禁用 | `data.ts#messages` · #/p/cadora/pm，cad-p-card 已拍板，选项禁用。 | 已覆盖 |
| PM 决策卡（DecisionCard） | 长文本/多行内容 | `inbox.ts#investigationProposalMessage` · #/p/mist-tide/pm?inbox=investigation-proposal，调查建议含较长提问和选项说明。 | 已覆盖 |
| PM 决策卡（DecisionCard） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| PM 决策卡（DecisionCard） | 无数据（未知） | — · DecisionCard 无 chosen 的已处理记录使用「已处理（未记录选项）」。 | 不适用 |
| PM 草案确认与创建结果卡（DecisionCard.draft） | 默认 | `data.ts#messages` · #/p/cadora/pm，cad-draft 待确认任务草案。 | 已覆盖 |
| PM 草案确认与创建结果卡（DecisionCard.draft） | 加载 | `api.ts#api.decide` · #/p/cadora/pm，选择开工或其他选项。 | 已覆盖 |
| PM 草案确认与创建结果卡（DecisionCard.draft） | 空 | `draft-outcome-fixture.ts#withDraftOutcomes` · /?draft=outcome#/p/cadora/pm，draft-all-existing 本次无新建任务。 | 已覆盖 |
| PM 草案确认与创建结果卡（DecisionCard.draft） | 错误 | `coverage-requests.ts#coverageErrors.pmDraftError` · #/p/cadora/pm?mock-scenario=pmDraftError，点按这个建，查看草案的提交失败提示。 | 已覆盖 |
| PM 草案确认与创建结果卡（DecisionCard.draft） | 成功 | `draft-outcome-fixture.ts#withDraftOutcomes` · /?draft=outcome#/p/cadora/pm，draft-mixed 同时有新建和已有任务。 | 已覆盖 |
| PM 草案确认与创建结果卡（DecisionCard.draft） | 禁用 | `data.ts#messages` · #/p/cadora/pm，cad-built 已建不可重复提交。 | 已覆盖 |
| PM 草案确认与创建结果卡（DecisionCard.draft） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/pm，cad-draft 的多项草案说明和验收标准。 | 已覆盖 |
| PM 草案确认与创建结果卡（DecisionCard.draft） | 数值极值 | `draft-outcome-fixture.ts#withDraftOutcomes` · /?draft=outcome#/p/cadora/pm，draft-all-existing 的创建数为 0。 | 已覆盖 |
| PM 草案确认与创建结果卡（DecisionCard.draft） | 无数据（未知） | `scenarios.ts#pmDraftUnknown` · #/p/cadora/pm?mock-scenario=pmDraftUnknown，已执行草案仍有任务关联，但缺少执行人，显示未知。 | 已覆盖 |
| PM 方案卡（PlanCard） | 默认 | `data.ts#messages` · #/p/cadora/pm，cad-pm-plan-old 与 cad-pm-plan-current。 | 已覆盖 |
| PM 方案卡（PlanCard） | 加载 | `api.ts#api.task` · #/p/cadora/pm，进入当期方案卡时等待任务详情。 | 已覆盖 |
| PM 方案卡（PlanCard） | 空 | `scenarios.ts#pmPlanEmpty` · #/p/cadora/pm?mock-scenario=pmPlanEmpty，当前方案不含任务和答复内容，显示确认后创建 0 个开发任务。 | 已覆盖 |
| PM 方案卡（PlanCard） | 错误 | `coverage-requests.ts#coverageErrors.pmPlanError` · #/p/cadora/pm?mock-scenario=pmPlanError，查看 T-60 当前方案详情读取失败。 | 已覆盖 |
| PM 方案卡（PlanCard） | 成功 | `scenarios.ts#pmPlanSuccess` · #/p/cadora/pm?mock-scenario=pmPlanSuccess，当前方案显示已确认并创建任务。 | 已覆盖 |
| PM 方案卡（PlanCard） | 禁用 | `data.ts#messages` · #/p/cadora/pm，cad-pm-plan-old 是历史版本。 | 已覆盖 |
| PM 方案卡（PlanCard） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/pm，cad-pm-plan-current 的多段方案说明。 | 已覆盖 |
| PM 方案卡（PlanCard） | 数值极值 | `scenarios.ts#pmPlanNumericLimits` · #/p/cadora/pm?mock-scenario=pmPlanNumericLimits，当前方案显示确认后创建 2048 个开发任务。 | 已覆盖 |
| PM 方案卡（PlanCard） | 无数据（未知） | `coverage-chat.ts#pmPlanUnknown` · #/p/cadora/pm?mock-scenario=pmPlanUnknown，查看当前方案消息没记录版本号时显示版本未知。 | 已覆盖 |
| PM 原型卡（PrototypeCard） | 默认 | `data.ts#messages` · #/p/mist-tide/pm，m5 原型 P-9 v2。 | 已覆盖 |
| PM 原型卡（PrototypeCard） | 加载 | `api.ts#api.act` · #/p/mist-tide/pm，点 m5 的审批操作。 | 已覆盖 |
| PM 原型卡（PrototypeCard） | 空 | — · PrototypeCard 缺少 screenshot 时使用 ScreenshotThumb，note 缺失时隐藏说明。 | 不适用 |
| PM 原型卡（PrototypeCard） | 错误 | — · PM PrototypeCard 仅声明审批成功回调，审批失败没有错误节点。 | 不适用 |
| PM 原型卡（PrototypeCard） | 成功 | `api.ts#api.act` · #/p/mist-tide/pm，审批 m5 后查看结果。 | 已覆盖 |
| PM 原型卡（PrototypeCard） | 禁用 | `scenarios.ts#pmPrototypeDisabled` · #/p/mist-tide/pm?mock-scenario=pmPrototypeDisabled，点 m5 待确认原型的通过，观察等待期间按钮禁用。 | 已覆盖 |
| PM 原型卡（PrototypeCard） | 长文本/多行内容 | `data.ts#messages` · #/p/mist-tide/pm，m5 的原型说明和预览入口。 | 已覆盖 |
| PM 原型卡（PrototypeCard） | 数值极值 | `scenarios.ts#pmPrototypeNumericLimits` · #/p/mist-tide/pm?mock-scenario=pmPrototypeNumericLimits，观察待确认原型版本为 1024。 | 已覆盖 |
| PM 原型卡（PrototypeCard） | 无数据（未知） | — · PM PrototypeCard 不展示分支与提交字段，版本缺失时直接使用版本模板。 | 不适用 |
| PM 验收/合并结果卡（ResultCard） | 默认 | `data.ts#messages` · #/p/mist-tide/pm，m6 的通过、预览及合并入口。 | 已覆盖 |
| PM 验收/合并结果卡（ResultCard） | 加载 | `api.ts#api.act` · #/p/mist-tide/pm，点击 m6 的合并。 | 已覆盖 |
| PM 验收/合并结果卡（ResultCard） | 空 | — · PM 的 GeneralResult 缺少证据或操作时隐藏区块，headline 仍显示。 | 不适用 |
| PM 验收/合并结果卡（ResultCard） | 错误 | `scenarios.ts#pmResultError` · #/p/mist-tide/pm?mock-scenario=pmResultError，m6 显示失败徽标与切换工作区后的验收失败原因。 | 已覆盖 |
| PM 验收/合并结果卡（ResultCard） | 成功 | `data.ts#messages` · #/p/sand-bell/pm，a2 结果摘要。 | 已覆盖 |
| PM 验收/合并结果卡（ResultCard） | 禁用 | `scenarios.ts#pmResultDisabled` · #/p/mist-tide/pm?mock-scenario=pmResultDisabled，点 m6 合并，观察操作等待期间禁用。 | 已覆盖 |
| PM 验收/合并结果卡（ResultCard） | 长文本/多行内容 | `data.ts#messages` · #/p/mist-tide/pm，m6 验收说明。 | 已覆盖 |
| PM 验收/合并结果卡（ResultCard） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| PM 验收/合并结果卡（ResultCard） | 无数据（未知） | — · PM 的 GeneralResult 缺少 outcome 时隐藏结果徽标。 | 不适用 |
| PM 流式回复气泡和失败重试（TextBubble、RetryReply） | 默认 | `data.ts#messages` · #/p/cadora/pm，查看普通 PM 回复。 | 已覆盖 |
| PM 流式回复气泡和失败重试（TextBubble、RetryReply） | 加载 | `pm-stream-fixture.ts#withPmStreamFixture` · #/p/cadora/pm，桌面端新会话等待首 token。 | 已覆盖 |
| PM 流式回复气泡和失败重试（TextBubble、RetryReply） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| PM 流式回复气泡和失败重试（TextBubble、RetryReply） | 错误 | `scenarios.ts#pmStreamError` · #/p/cadora/pm?mock-scenario=pmStreamError，查看接收中断的回复与重试入口。 | 已覆盖 |
| PM 流式回复气泡和失败重试（TextBubble、RetryReply） | 成功 | `api.ts#api.send` · #/p/cadora/pm，发送文字并等 mock 回复结束。 | 已覆盖 |
| PM 流式回复气泡和失败重试（TextBubble、RetryReply） | 禁用 | `scenarios.ts#pmStreamDisabled` · #/p/cadora/pm?mock-scenario=pmStreamDisabled，在接收中断的回复中点重试，观察等待期间的禁用。 | 已覆盖 |
| PM 流式回复气泡和失败重试（TextBubble、RetryReply） | 长文本/多行内容 | `draft-outcome-fixture.ts#withDraftOutcomes` · /?draft=outcome#/p/cadora/pm，查看旧稿工具结果转为可读摘要的回复。 | 已覆盖 |
| PM 流式回复气泡和失败重试（TextBubble、RetryReply） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| PM 流式回复气泡和失败重试（TextBubble、RetryReply） | 无数据（未知） | — · TextBubble 没有 replyNotice 时隐藏回复诊断和重试入口，未渲染未知。 | 不适用 |

## 看板和任务

看板分支见 `components/task/index.tsx`，详情及抽屉见 `components/task/detail.tsx`、`components/task/drawer.tsx` 和 `pages/task.tsx`。

| 组件 | 状态 | 对应 mock 场景文件与导出名 | 是否覆盖 |
| --- | --- | --- | --- |
| 看板任务卡（BoardCard、CardTaskChip、TaskLevels） | 默认 | `data.ts#tasks` · #/p/cadora/group?tab=board，观察排队、开发、验收、待合并、停放各栏。 | 已覆盖 |
| 看板任务卡（BoardCard、CardTaskChip、TaskLevels） | 加载 | `data.ts#tasks` · #/p/cadora/group?tab=board，T-91048 执行中、T-91247 验收中。 | 已覆盖 |
| 看板任务卡（BoardCard、CardTaskChip、TaskLevels） | 空 | — · 没有任务时是看板列空态；BoardCard 总是以有 id 和 title 的任务渲染。 | 不适用 |
| 看板任务卡（BoardCard、CardTaskChip、TaskLevels） | 错误 | `data.ts#tasks` · #/p/cadora/group?tab=board，T-91049 失败停放；mist-tide 看板有额度等待。 | 已覆盖 |
| 看板任务卡（BoardCard、CardTaskChip、TaskLevels） | 成功 | `data.ts#tasks` · #/p/cadora/group?tab=board，已结束栏显示 T-91050。 | 已覆盖 |
| 看板任务卡（BoardCard、CardTaskChip、TaskLevels） | 禁用 | — · BoardCard 的打开交互没有禁用字段；不允许的排序操作由队列规则移除或由排序请求短时禁用。 | 不适用 |
| 看板任务卡（BoardCard、CardTaskChip、TaskLevels） | 长文本/多行内容 | `data.ts#tasks` · #/p/cadora/group?tab=board，T-91049 的停放原因和提示；T-91048 的多行运行尾迹。 | 已覆盖 |
| 看板任务卡（BoardCard、CardTaskChip、TaskLevels） | 数值极值 | `scenarios.ts#boardCardNumericLimits` · #/p/cadora/group?tab=board&mock-scenario=boardCardNumericLimits，T-91049 显示 8192 次重试上限。 | 已覆盖 |
| 看板任务卡（BoardCard、CardTaskChip、TaskLevels） | 无数据（未知） | `scenarios.ts#boardCardUnknown` · #/p/cadora/group?tab=board&mock-scenario=boardCardUnknown，窄屏打开已完成列，T-91050 显示分支未知；宽屏的等待中任务 T-91092 显示未知实例。 | 已覆盖 |
| 看板父任务和子任务展开（TaskRow、SubtaskFold、ParentStatus） | 默认 | `data.ts#tasks` · #/p/mist-tide/group?tab=board，T-91028 展开及跳转子任务。 | 已覆盖 |
| 看板父任务和子任务展开（TaskRow、SubtaskFold、ParentStatus） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 看板父任务和子任务展开（TaskRow、SubtaskFold、ParentStatus） | 空 | `data.ts#tasks` · #/p/mist-tide/group?tab=board，筛选至无子任务的普通卡。 | 已覆盖 |
| 看板父任务和子任务展开（TaskRow、SubtaskFold、ParentStatus） | 错误 | — · SubtaskFold 使用当前任务数组按 parentId 分组，没有独立请求和失败分支。 | 不适用 |
| 看板父任务和子任务展开（TaskRow、SubtaskFold、ParentStatus） | 成功 | `data.ts#tasks` · #/p/mist-tide/group?tab=board，父子任务进度混合；查看已完成任务。 | 已覆盖 |
| 看板父任务和子任务展开（TaskRow、SubtaskFold、ParentStatus） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 看板父任务和子任务展开（TaskRow、SubtaskFold、ParentStatus） | 长文本/多行内容 | `data.ts#tasks` · #/p/mist-tide/group?tab=board，T-91028 子任务列表。 | 已覆盖 |
| 看板父任务和子任务展开（TaskRow、SubtaskFold、ParentStatus） | 数值极值 | `scenarios.ts#boardSubtasksNumericLimits` · #/p/mist-tide/group?tab=board&mock-scenario=boardSubtasksNumericLimits，展开 T-91028，查看追加的 64 个已完成归档子任务。 | 已覆盖 |
| 看板父任务和子任务展开（TaskRow、SubtaskFold、ParentStatus） | 无数据（未知） | — · SubtaskFold 按现有子任务数组计算数量，缺少子任务时不渲染展开控件。 | 不适用 |
| 看板列、筛选、搜索和新建入口（LaneSwitcher、BoardHeader） | 默认 | `data.ts#tasks` · #/p/cadora/group?tab=board，关键词、标签、负责人、隐藏已取消及列切换。 | 已覆盖 |
| 看板列、筛选、搜索和新建入口（LaneSwitcher、BoardHeader） | 加载 | `api.ts#api.tasks` · #/p/cadora/group?tab=board，首次加载显示 TaskBoardSkeleton。 | 已覆盖 |
| 看板列、筛选、搜索和新建入口（LaneSwitcher、BoardHeader） | 空 | `api.ts#api.tasks` · #/p/cadora/group?tab=board，搜索不存在的内容；或 #/p/empty-repository/group?tab=board。 | 已覆盖 |
| 看板列、筛选、搜索和新建入口（LaneSwitcher、BoardHeader） | 错误 | `coverage-requests.ts#coverageErrors.boardFiltersError` · #/p/cadora/group?tab=board&mock-scenario=boardFiltersError，任务分段读取失败后显示看板列错误。 | 已覆盖 |
| 看板列、筛选、搜索和新建入口（LaneSwitcher、BoardHeader） | 成功 | `data.ts#tasks` · #/p/cadora/group?tab=board，搜索批次或筛选标签后保留匹配卡片。 | 已覆盖 |
| 看板列、筛选、搜索和新建入口（LaneSwitcher、BoardHeader） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 看板列、筛选、搜索和新建入口（LaneSwitcher、BoardHeader） | 长文本/多行内容 | `scenarios.ts#boardFiltersLongText` · #/p/cadora/group?tab=board&mock-scenario=boardFiltersLongText，T-91108 带长标签，打开标签筛选观察原有完整标签。 | 已覆盖 |
| 看板列、筛选、搜索和新建入口（LaneSwitcher、BoardHeader） | 数值极值 | `data.ts#tasks` · #/p/mist-tide/group?tab=board，切换显示已取消，检查数量较多的一栏。 | 已覆盖 |
| 看板列、筛选、搜索和新建入口（LaneSwitcher、BoardHeader） | 无数据（未知） | `scenarios.ts#boardFiltersUnknown` · #/p/cadora/group?tab=board&mock-scenario=boardFiltersUnknown，未收到空间占用，运行中筛选计数显示未知。 | 已覆盖 |
| 看板排序、置顶与队列折叠（BoardCard、LaneHeader） | 默认 | `scenarios.ts#injectScenario` · #/p/cadora/group?tab=board&mock-scenario=board，T-75302 可置顶、T-75303 可键盘排序。 | 已覆盖 |
| 看板排序、置顶与队列折叠（BoardCard、LaneHeader） | 加载 | `api.ts#api.moveTask` · /?motion-order=slow#/p/cadora/group?tab=board&mock-scenario=board，移动后等待。 | 已覆盖 |
| 看板排序、置顶与队列折叠（BoardCard、LaneHeader） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 看板排序、置顶与队列折叠（BoardCard、LaneHeader） | 错误 | `api.ts#api.moveTask` · /?motion-order=error#/p/cadora/group?tab=board&mock-scenario=board，执行排序可观察回滚；conflict 可观察并发冲突。 | 已覆盖 |
| 看板排序、置顶与队列折叠（BoardCard、LaneHeader） | 成功 | `api.ts#api.moveTask` · #/p/cadora/group?tab=board&mock-scenario=board，置顶、拖动或键盘移动卡片。 | 已覆盖 |
| 看板排序、置顶与队列折叠（BoardCard、LaneHeader） | 禁用 | `api.ts#api.moveTask` · /?motion-order=slow#/p/cadora/group?tab=board&mock-scenario=board，提交期间排序受限。 | 已覆盖 |
| 看板排序、置顶与队列折叠（BoardCard、LaneHeader） | 长文本/多行内容 | `scenarios.ts#injectScenario` · #/p/cadora/group?tab=board&mock-scenario=board，新增 12 个排队卡触发队列展开。 | 已覆盖 |
| 看板排序、置顶与队列折叠（BoardCard、LaneHeader） | 数值极值 | `scenarios.ts#injectScenario` · #/p/cadora/group?tab=board&mock-scenario=board，对第一位与末位执行排序。 | 已覆盖 |
| 看板排序、置顶与队列折叠（BoardCard、LaneHeader） | 无数据（未知） | — · 缺少 queuePos 的任务不显示排位；排序不渲染未知位置。 | 不适用 |
| 任务详情页、摘要及抽屉（TaskDetail、TaskDrawer） | 默认 | `api.ts#api.task` · #/p/cadora/task/T-91048；也可在群聊中点任务引用。 | 已覆盖 |
| 任务详情页、摘要及抽屉（TaskDetail、TaskDrawer） | 加载 | `api.ts#api.task` · #/p/cadora/task/T-91048，初次查询。 | 已覆盖 |
| 任务详情页、摘要及抽屉（TaskDetail、TaskDrawer） | 空 | `api.ts#api.task` · #/p/cadora/task/T-0，任务不存在。 | 已覆盖 |
| 任务详情页、摘要及抽屉（TaskDetail、TaskDrawer） | 错误 | `coverage-requests.ts#coverageErrors.taskDetailError` · #/p/cadora/task/T-91048?mock-scenario=taskDetailError，读取失败后进入错误态。 | 已覆盖 |
| 任务详情页、摘要及抽屉（TaskDetail、TaskDrawer） | 成功 | `data.ts#tasks` · #/p/cadora/task/T-91050，查看已完成。 | 已覆盖 |
| 任务详情页、摘要及抽屉（TaskDetail、TaskDrawer） | 禁用 | `scenarios.ts#taskDetailDisabled` · #/p/mist-tide/task/T-91021?mock-scenario=taskDetailDisabled，点击确认并合并，等待期间打回修改禁用。 | 已覆盖 |
| 任务详情页、摘要及抽屉（TaskDetail、TaskDrawer） | 长文本/多行内容 | `data.ts#tasks` · #/p/cadora/task/T-91048，查看标准、执行轨迹和提交说明。 | 已覆盖 |
| 任务详情页、摘要及抽屉（TaskDetail、TaskDrawer） | 数值极值 | `scenarios.ts#taskDetailNumericLimits` · #/p/cadora/task/T-91048?mock-scenario=taskDetailNumericLimits，任务标题区显示第 2048 次运行。 | 已覆盖 |
| 任务详情页、摘要及抽屉（TaskDetail、TaskDrawer） | 无数据（未知） | `scenarios.ts#taskDetailUnknown` · #/p/cadora/task/T-91048?mock-scenario=taskDetailUnknown，API 引擎缺实例名，任务侧栏显示未知实例。 | 已覆盖 |
| 任务操作、取消和二次确认（TaskDetail 操作区） | 默认 | `data.ts#tasks` · #/p/cadora/task/T-91049，打开重试、取消等动作。 | 已覆盖 |
| 任务操作、取消和二次确认（TaskDetail 操作区） | 加载 | `api.ts#api.act` · #/p/cadora/task/T-91049，确认重试后等待 mock。 | 已覆盖 |
| 任务操作、取消和二次确认（TaskDetail 操作区） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 任务操作、取消和二次确认（TaskDetail 操作区） | 错误 | `scenarios.ts#taskActionsError` · #/p/cadora/task/T-91049?mock-scenario=taskActionsError，移动端点击重试，桌面端确认取消任务，观察操作失败提示。 | 已覆盖 |
| 任务操作、取消和二次确认（TaskDetail 操作区） | 成功 | `api.ts#api.act` · #/p/cadora/task/T-91049，重试后回到队列。 | 已覆盖 |
| 任务操作、取消和二次确认（TaskDetail 操作区） | 禁用 | `api.ts#api.act` · #/p/cadora/task/T-91049，重试请求等待期间观察按钮禁用。 | 已覆盖 |
| 任务操作、取消和二次确认（TaskDetail 操作区） | 长文本/多行内容 | `scenarios.ts#taskActionsLongText` · #/p/cadora/task/T-91049?mock-scenario=taskActionsLongText，打开任务详情，查看多行停放原因。 | 已覆盖 |
| 任务操作、取消和二次确认（TaskDetail 操作区） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 任务操作、取消和二次确认（TaskDetail 操作区） | 无数据（未知） | — · TaskToolbar 按任务 state 决定可见动作；未满足条件时隐藏动作，没有未知操作。 | 不适用 |
| 新建任务、改派、父任务关联和标签（NewTask、ParentLink、TaskLabels） | 默认 | `api.ts#api.tasks` · #/p/cadora/group?tab=board，打开新建任务或任务详情中的编辑控件。 | 已覆盖 |
| 新建任务、改派、父任务关联和标签（NewTask、ParentLink、TaskLabels） | 加载 | `api.ts#api.createTask` · #/p/cadora/group?tab=board，提交新任务。 | 已覆盖 |
| 新建任务、改派、父任务关联和标签（NewTask、ParentLink、TaskLabels） | 空 | `api.ts#api.taskLabelChoices` · #/p/cadora/group?tab=board，打开新建任务初始空表单；标签可留空。 | 已覆盖 |
| 新建任务、改派、父任务关联和标签（NewTask、ParentLink、TaskLabels） | 错误 | `api.ts#api.saveTaskLabels` · #/p/cadora/task/T-91048，mock 校验标签数量和长度。 | 已覆盖 |
| 新建任务、改派、父任务关联和标签（NewTask、ParentLink、TaskLabels） | 成功 | `api.ts#api.createTask` · #/p/cadora/group?tab=board，新建后在看板查看任务。 | 已覆盖 |
| 新建任务、改派、父任务关联和标签（NewTask、ParentLink、TaskLabels） | 禁用 | `api.ts#api.tasks` · #/p/cadora/group?tab=board，打开新建任务，必填标题未填写。 | 已覆盖 |
| 新建任务、改派、父任务关联和标签（NewTask、ParentLink、TaskLabels） | 长文本/多行内容 | `scenarios.ts#taskFormsLongText` · #/p/cadora/group?tab=board&mock-scenario=taskFormsLongText，打开新建任务表单，用样例内容录入两行说明。 | 已覆盖 |
| 新建任务、改派、父任务关联和标签（NewTask、ParentLink、TaskLabels） | 数值极值 | `api.ts#api.saveTaskLabels` · #/p/cadora/task/T-91048，标签数量和长度上限。 | 已覆盖 |
| 新建任务、改派、父任务关联和标签（NewTask、ParentLink、TaskLabels） | 无数据（未知） | — · 新建或改派表单在没有初始值时用输入提示或空候选，不渲染未知。 | 不适用 |
| 验收标准、验证证据/截图和反馈表单（CriteriaList、VerificationShots、FeedbackSheet） | 默认 | `data.ts#tasks` · #/p/cadora/task/T-91193，展开条目和验收截图。 | 已覆盖 |
| 验收标准、验证证据/截图和反馈表单（CriteriaList、VerificationShots、FeedbackSheet） | 加载 | `api.ts#api.verification` · #/p/cadora/task/T-91193，等待验收证据。 | 已覆盖 |
| 验收标准、验证证据/截图和反馈表单（CriteriaList、VerificationShots、FeedbackSheet） | 空 | `data.ts#tasks` · #/p/cadora/task/T-91050，验收标准为空。 | 已覆盖 |
| 验收标准、验证证据/截图和反馈表单（CriteriaList、VerificationShots、FeedbackSheet） | 错误 | `coverage-requests.ts#taskEvidenceError` · #/p/cadora/task/T-91193?mock-scenario=taskEvidenceError，查看截图归档失败原因。 | 已覆盖 |
| 验收标准、验证证据/截图和反馈表单（CriteriaList、VerificationShots、FeedbackSheet） | 成功 | `api.ts#api.act` · #/p/cadora/task/T-91324，确认后查看验收及合并结果。 | 已覆盖 |
| 验收标准、验证证据/截图和反馈表单（CriteriaList、VerificationShots、FeedbackSheet） | 禁用 | `scenarios.ts#taskEvidenceDisabled` · #/proto/P-9?mock-scenario=taskEvidenceDisabled，打开修改意见表单，提交后等待期间禁用。 | 已覆盖 |
| 验收标准、验证证据/截图和反馈表单（CriteriaList、VerificationShots、FeedbackSheet） | 长文本/多行内容 | `task-detail.ts#detailTasks` · #/p/cadora/task/T-91070，多条验收标准。 | 已覆盖 |
| 验收标准、验证证据/截图和反馈表单（CriteriaList、VerificationShots、FeedbackSheet） | 数值极值 | `scenarios.ts#taskEvidenceNumericLimits` · #/p/cadora/task/T-91193?mock-scenario=taskEvidenceNumericLimits，查看 64 项验收标准，与默认 T-91050 无验收标准对比。 | 已覆盖 |
| 验收标准、验证证据/截图和反馈表单（CriteriaList、VerificationShots、FeedbackSheet） | 无数据（未知） | `coverage-requests.ts#taskEvidenceUnknown` · #/p/mist-tide/task/T-91020?mock-scenario=taskEvidenceUnknown，检查验收仍在运行时未上报的经过时长显示为未知。 | 已覆盖 |
| 运行详情、日志、用量和取消（Trace、RunLog） | 默认 | `data.ts#runs` · #/p/mist-tide/task/T-91020 或 #/p/cadora/task/T-91048，查看进行中运行记录。 | 已覆盖 |
| 运行详情、日志、用量和取消（Trace、RunLog） | 加载 | `coverage-requests.ts#coverageDelays.taskRunLoading` · #/p/cadora/task/T-91193?mock-scenario=taskRunLoading，打开执行时间线，等待骨架切换为实际运行记录。 | 已覆盖 |
| 运行详情、日志、用量和取消（Trace、RunLog） | 空 | `api.ts#api.runs` · #/p/cadora/task/T-91050，无匹配运行时查看空列表。 | 已覆盖 |
| 运行详情、日志、用量和取消（Trace、RunLog） | 错误 | `data.ts#runs` · #/p/mist-tide/task/T-91021，查看失败的验收运行。 | 已覆盖 |
| 运行详情、日志、用量和取消（Trace、RunLog） | 成功 | `data.ts#runs` · #/p/cadora/task/T-91193，查看已完成的开发、验收和合并运行。 | 已覆盖 |
| 运行详情、日志、用量和取消（Trace、RunLog） | 禁用 | `scenarios.ts#taskRunDisabled` · #/p/mist-tide/task/T-91020?mock-scenario=taskRunDisabled，展开运行记录，点取消运行后等待期间禁用。 | 已覆盖 |
| 运行详情、日志、用量和取消（Trace、RunLog） | 长文本/多行内容 | `api.ts#api.runLog` · #/p/cadora/task/T-91193，展开验收日志的多条检查记录。 | 已覆盖 |
| 运行详情、日志、用量和取消（Trace、RunLog） | 数值极值 | `scenarios.ts#taskRunNumericLimits` · #/p/cadora/task/T-91193?mock-scenario=taskRunNumericLimits，在执行时间线对比 0 与 1200 万 token 的运行记录。 | 已覆盖 |
| 运行详情、日志、用量和取消（Trace、RunLog） | 无数据（未知） | `api.ts#api.taskUsage` · #/p/mist-tide/task/T-91018，R-91088 的 usage.known 为 false。 | 已覆盖 |
| 原型预览、版本、截图灯箱（ProtoPage、CodeDesignCard、ScreenshotLightbox） | 默认 | `api.ts#api.prototypeInfo` · #/proto/P-9，查看原型版本及审阅；在 T-91022 打开截图灯箱。 | 已覆盖 |
| 原型预览、版本、截图灯箱（ProtoPage、CodeDesignCard、ScreenshotLightbox） | 加载 | `api.ts#api.prototype` · #/proto/P-9，初次加载预览。 | 已覆盖 |
| 原型预览、版本、截图灯箱（ProtoPage、CodeDesignCard、ScreenshotLightbox） | 空 | `api.ts#api.prototype` · #/proto/P-missing，没有可预览原型。 | 已覆盖 |
| 原型预览、版本、截图灯箱（ProtoPage、CodeDesignCard、ScreenshotLightbox） | 错误 | `coverage-requests.ts#coverageErrors.prototypePreviewError` · #/proto/P-9?mock-scenario=prototypePreviewError，查看原型预览加载失败和重试入口。 | 已覆盖 |
| 原型预览、版本、截图灯箱（ProtoPage、CodeDesignCard、ScreenshotLightbox） | 成功 | `data.ts#prototypeHtml` · #/proto/P-9，打开示例原型 HTML。 | 已覆盖 |
| 原型预览、版本、截图灯箱（ProtoPage、CodeDesignCard、ScreenshotLightbox） | 禁用 | `scenarios.ts#prototypePreviewDisabled` · #/proto/P-9?mock-scenario=prototypePreviewDisabled，待确认原型点通过原型，等待期间按钮禁用。 | 已覆盖 |
| 原型预览、版本、截图灯箱（ProtoPage、CodeDesignCard、ScreenshotLightbox） | 长文本/多行内容 | `data.ts#messages` · #/p/mist-tide/task/T-91022，查看版本说明和截图说明。 | 已覆盖 |
| 原型预览、版本、截图灯箱（ProtoPage、CodeDesignCard、ScreenshotLightbox） | 数值极值 | `scenarios.ts#prototypePreviewNumericLimits` · #/proto/P-9?mock-scenario=prototypePreviewNumericLimits，打开设计说明，查看从第 1 版到第 1024 版的变更说明。 | 已覆盖 |
| 原型预览、版本、截图灯箱（ProtoPage、CodeDesignCard、ScreenshotLightbox） | 无数据（未知） | — · ProtoPage 缺少原型时进入空态，缺少截图时不创建灯箱；版本字段直接插值。 | 不适用 |

## 共用反馈及控件

`components/common`、`components/patterns`、`components/ui` 以实际入口登记共享控件。基础组件与由它组成的业务组件分开登记；纯布局/图标/样式包装随其使用处覆盖，无独立状态。

| 组件 | 状态 | 对应 mock 场景文件与导出名 | 是否覆盖 |
| --- | --- | --- | --- |
| 空状态（EmptyState 页面/区块/筛选） | 默认 | `api.ts#api.messages` · #/p/empty-repository/group，页面显示空态标题与引导。 | 已覆盖 |
| 空状态（EmptyState 页面/区块/筛选） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 空状态（EmptyState 页面/区块/筛选） | 空 | `inbox.ts#emptyInbox` · #/inbox?inbox=empty；#/p/cadora/group?tab=board 的无匹配筛选也是独立空态。 | 已覆盖 |
| 空状态（EmptyState 页面/区块/筛选） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 空状态（EmptyState 页面/区块/筛选） | 成功 | — · 没有独立成功结果。 | 不适用 |
| 空状态（EmptyState 页面/区块/筛选） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 空状态（EmptyState 页面/区块/筛选） | 长文本/多行内容 | — · 内容为固定短标签或图形。 | 不适用 |
| 空状态（EmptyState 页面/区块/筛选） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 空状态（EmptyState 页面/区块/筛选） | 无数据（未知） | — · EmptyState 用 reason 选择图标和文案，不消费待判明的数值或状态。 | 不适用 |
| 加载态（QueryView、ListSkeleton、Skeleton） | 默认 | `api.ts#api.apiEngines` · #/settings?section=engines&instances=loading，显示列表骨架。 | 已覆盖 |
| 加载态（QueryView、ListSkeleton、Skeleton） | 加载 | `api.ts#api.inbox` · #/inbox?mock-scenario=inbox-list，延迟期间显示骨架。 | 已覆盖 |
| 加载态（QueryView、ListSkeleton、Skeleton） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 加载态（QueryView、ListSkeleton、Skeleton） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 加载态（QueryView、ListSkeleton、Skeleton） | 成功 | `api.ts#api.apiEngines` · #/settings?section=engines&instances=loading，延迟结束切回列表。 | 已覆盖 |
| 加载态（QueryView、ListSkeleton、Skeleton） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 加载态（QueryView、ListSkeleton、Skeleton） | 长文本/多行内容 | — · 内容为固定短标签或图形。 | 不适用 |
| 加载态（QueryView、ListSkeleton、Skeleton） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 加载态（QueryView、ListSkeleton、Skeleton） | 无数据（未知） | — · Skeleton 和 ListSkeleton 是占位元件；QueryView 的结果状态由查询生命周期决定。 | 不适用 |
| 请求错误态和重试（QueryView、ErrorState） | 默认 | `api.ts#api.apiEngines` · #/settings?section=engines&instances=error，显示列表错误。 | 已覆盖 |
| 请求错误态和重试（QueryView、ErrorState） | 加载 | `api.ts#api.apiEngines` · 同一场景点击重试时等待。 | 已覆盖 |
| 请求错误态和重试（QueryView、ErrorState） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 请求错误态和重试（QueryView、ErrorState） | 错误 | `api.ts#api.apiEngines` · #/settings?section=engines&instances=error，首次请求拒绝。 | 已覆盖 |
| 请求错误态和重试（QueryView、ErrorState） | 成功 | `api.ts#api.apiEngines` · 同一场景重试后恢复。 | 已覆盖 |
| 请求错误态和重试（QueryView、ErrorState） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 请求错误态和重试（QueryView、ErrorState） | 长文本/多行内容 | `coverage-requests.ts#coverageErrors.queryErrorLongText` · #/settings?section=engines&mock-scenario=queryErrorLongText，查看包含同步背景和操作说明的两行读取错误。 | 已覆盖 |
| 请求错误态和重试（QueryView、ErrorState） | 数值极值 | — · ErrorState 不消费 HTTP 状态码或重试次数；这些值不会在通用错误视图渲染。 | 不适用 |
| 请求错误态和重试（QueryView、ErrorState） | 无数据（未知） | — · ErrorState 不消费业务字段；没有详情时填入通用错误说明。 | 不适用 |
| 页面错误边界及降级提示（ContentError、RouteError、DegradedNotice） | 默认 | — · ContentError 和 RouteError 只在出错时挂载，DegradedNotice 在正常状态下隐藏。 | 不适用 |
| 页面错误边界及降级提示（ContentError、RouteError、DegradedNotice） | 加载 | `scenarios.ts#appErrorLoading` · #/p/cadora/group?tab=board&mock-scenario=appErrorLoading，首次读取项目概览时用量分段失败，点击全局降级提示中的重试，看到重试中，随后恢复。 | 已覆盖 |
| 页面错误边界及降级提示（ContentError、RouteError、DegradedNotice） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 页面错误边界及降级提示（ContentError、RouteError、DegradedNotice） | 错误 | `scenarios.ts#appErrorError` · #/settings?section=engines&mock-scenario=appErrorError，API 引擎目录持续读取失败，查看全局降级提示。 | 已覆盖 |
| 页面错误边界及降级提示（ContentError、RouteError、DegradedNotice） | 成功 | `scenarios.ts#appErrorSuccess` · #/settings?section=engines&mock-scenario=appErrorSuccess，API 实例目录先失败再恢复，重试后查看真实条目。 | 已覆盖 |
| 页面错误边界及降级提示（ContentError、RouteError、DegradedNotice） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 页面错误边界及降级提示（ContentError、RouteError、DegradedNotice） | 长文本/多行内容 | — · DegradedNotice 使用固定翻译和重试提示，响应 error.message 不进入提示；ContentError 详情来自渲染异常而非 mock 请求结果。 | 不适用 |
| 页面错误边界及降级提示（ContentError、RouteError、DegradedNotice） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 页面错误边界及降级提示（ContentError、RouteError、DegradedNotice） | 无数据（未知） | — · DegradedNotice 用 degraded 和连接状态选择固定提示，缺业务字段不产生未知展示。 | 不适用 |
| 按钮与操作行（Button、Action、ActionRow） | 默认 | `data.ts#tasks` · #/p/cadora/group?tab=board，查看新建任务及任务卡操作。 | 已覆盖 |
| 按钮与操作行（Button、Action、ActionRow） | 加载 | `api.ts#api.act` · #/p/cadora/group，合并确认卡显示处理中按钮。 | 已覆盖 |
| 按钮与操作行（Button、Action、ActionRow） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 按钮与操作行（Button、Action、ActionRow） | 错误 | `api.ts#api.moveTask` · /?motion-order=error#/p/cadora/group?tab=board&mock-scenario=board，触发失败通知。 | 已覆盖 |
| 按钮与操作行（Button、Action、ActionRow） | 成功 | `api.ts#api.act` · #/p/cadora/group，合并确认后显示已处理反馈。 | 已覆盖 |
| 按钮与操作行（Button、Action、ActionRow） | 禁用 | `api.ts#api.messages` · #/p/cadora/group，空白输入时发送禁用。 | 已覆盖 |
| 按钮与操作行（Button、Action、ActionRow） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，cad-group-decision 的操作文案和说明。 | 已覆盖 |
| 按钮与操作行（Button、Action、ActionRow） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 按钮与操作行（Button、Action、ActionRow） | 无数据（未知） | — · Button 与 Action 由 props 控制子内容和禁用；未返回业务字段由承载组件决定。 | 不适用 |
| 输入框、文本域和表单字段（Control、Input、Textarea、Field、Label） | 默认 | `api.ts#api.messages` · #/p/cadora/group，消息文本域；#/p/cadora/group?tab=board 的搜索单行框。 | 已覆盖 |
| 输入框、文本域和表单字段（Control、Input、Textarea、Field、Label） | 加载 | `api.ts#api.feedback` · #/p/cadora/group?mock-scenario=plan-card-reply，填写答复后提交。 | 已覆盖 |
| 输入框、文本域和表单字段（Control、Input、Textarea、Field、Label） | 空 | `api.ts#api.messages` · #/p/cadora/group，消息框初始空白。 | 已覆盖 |
| 输入框、文本域和表单字段（Control、Input、Textarea、Field、Label） | 错误 | `automations.ts#mockAutomations.create` · #/p/cadora/automations，打开新建表单，尝试保存空白名称以触发表单校验。 | 已覆盖 |
| 输入框、文本域和表单字段（Control、Input、Textarea、Field、Label） | 成功 | `api.ts#api.send` · #/p/cadora/group，发送成功后输入框回到空白。 | 已覆盖 |
| 输入框、文本域和表单字段（Control、Input、Textarea、Field、Label） | 禁用 | `scenarios.ts#injectScenario` · #/p/cadora/group?mock-scenario=plan-card-reply，方案答复提交时只读。 | 已覆盖 |
| 输入框、文本域和表单字段（Control、Input、Textarea、Field、Label） | 长文本/多行内容 | `scenarios.ts#planCardReply` · #/p/cadora/group?mock-scenario=plan-card-reply，使用导出的两行方案答案填入答复框。 | 已覆盖 |
| 输入框、文本域和表单字段（Control、Input、Textarea、Field、Label） | 数值极值 | `scenarios.ts#formFieldsNumericLimits` · #/projects/new?mock-scenario=formFieldsNumericLimits，项目 ID 输入框验证 1 字符和 40 字符边界。 | 已覆盖 |
| 输入框、文本域和表单字段（Control、Input、Textarea、Field、Label） | 无数据（未知） | — · Field 只展示传入的 hint 或 error；输入值缺失时由控件用空值和 placeholder 处理。 | 不适用 |
| 切换与过滤（Tabs、Chip、Toggle/TabBar） | 默认 | `data.ts#tasks` · #/p/cadora/group?tab=board，切换看板列、选中和取消标签筛选。 | 已覆盖 |
| 切换与过滤（Tabs、Chip、Toggle/TabBar） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 切换与过滤（Tabs、Chip、Toggle/TabBar） | 空 | `api.ts#api.tasks` · #/p/cadora/group?tab=board，选择与关键词无交集的筛选结果。 | 已覆盖 |
| 切换与过滤（Tabs、Chip、Toggle/TabBar） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 切换与过滤（Tabs、Chip、Toggle/TabBar） | 成功 | `data.ts#tasks` · #/p/cadora/group?tab=board，应用筛选后匹配的任务仍可打开。 | 已覆盖 |
| 切换与过滤（Tabs、Chip、Toggle/TabBar） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 切换与过滤（Tabs、Chip、Toggle/TabBar） | 长文本/多行内容 | `scenarios.ts#tabsChipsLongText` · #/p/cadora/group?tab=board&mock-scenario=tabsChipsLongText，打开标签筛选，查看交付批次筛选胶囊的长名称。 | 已覆盖 |
| 切换与过滤（Tabs、Chip、Toggle/TabBar） | 数值极值 | `data.ts#tasks` · #/p/mist-tide/group?tab=board，观察空列和取消栏的计数。 | 已覆盖 |
| 切换与过滤（Tabs、Chip、Toggle/TabBar） | 无数据（未知） | `scenarios.ts#tabsChipsUnknown` · #/p/cadora/group?tab=board&mock-scenario=tabsChipsUnknown，运行中筛选胶囊在占用数据缺失时显示未知。 | 已覆盖 |
| 选择器和选项组（Select、Combobox、RadioGroup、SelectionCardGroup） | 默认 | `api.ts#api.engines` · #/settings?section=model-tiers，打开引擎选择器；自动化表单有频率和目标选项。 | 已覆盖 |
| 选择器和选项组（Select、Combobox、RadioGroup、SelectionCardGroup） | 加载 | `api.ts#api.branches` · #/p/cadora/settings?tab=repository，打开目标分支选择器。 | 已覆盖 |
| 选择器和选项组（Select、Combobox、RadioGroup、SelectionCardGroup） | 空 | `api.ts#api.branches` · #/p/empty-repository/settings?tab=repository，目标分支列表为空。 | 已覆盖 |
| 选择器和选项组（Select、Combobox、RadioGroup、SelectionCardGroup） | 错误 | `coverage-requests.ts#coverageErrors.selectControlsError` · #/p/cadora/settings?tab=repository&mock-scenario=selectControlsError，查看目标分支列表的读取失败提示。 | 已覆盖 |
| 选择器和选项组（Select、Combobox、RadioGroup、SelectionCardGroup） | 成功 | `api.ts#api.setTargetBranch` · #/p/cadora/settings?tab=repository，选择存在的分支保存。 | 已覆盖 |
| 选择器和选项组（Select、Combobox、RadioGroup、SelectionCardGroup） | 禁用 | `api.ts#api.engines` · #/settings?section=model-tiers，已停用引擎不可选。 | 已覆盖 |
| 选择器和选项组（Select、Combobox、RadioGroup、SelectionCardGroup） | 长文本/多行内容 | `scenarios.ts#selectControlsLongText` · #/p/cadora/settings?tab=repository&mock-scenario=selectControlsLongText，在分支选择器中查看长发布分支。 | 已覆盖 |
| 选择器和选项组（Select、Combobox、RadioGroup、SelectionCardGroup） | 数值极值 | — · 分支和引擎选择器用字符串 key 匹配选项，选项没有可显示的数值极值字段。 | 不适用 |
| 选择器和选项组（Select、Combobox、RadioGroup、SelectionCardGroup） | 无数据（未知） | `scenarios.ts#selectControlsUnknown` · #/p/cadora/settings?tab=repository&mock-scenario=selectControlsUnknown，分支候选数据未上报时，选择器提示仓库分支未知。 | 已覆盖 |
| 开关（Switch、SwitchField） | 默认 | `automations.ts#mockAutomations` · #/p/cadora/automations，每日汇报开启、每周复盘关闭。 | 已覆盖 |
| 开关（Switch、SwitchField） | 加载 | `coverage-requests.ts#coverageDelays.switchControlsLoading` · #/p/cadora/automations?mock-scenario=switchControlsLoading，切换每日进度汇报并观察保存等待期间的开关禁用。 | 已覆盖 |
| 开关（Switch、SwitchField） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 开关（Switch、SwitchField） | 错误 | `coverage-requests.ts#coverageErrors.switchControlsError` · #/p/cadora/automations?mock-scenario=switchControlsError，切换每日进度汇报，查看保存失败提示及状态回退。 | 已覆盖 |
| 开关（Switch、SwitchField） | 成功 | `automations.ts#mockAutomations.patch` · #/p/cadora/automations，切换后持久化。 | 已覆盖 |
| 开关（Switch、SwitchField） | 禁用 | `automations.ts#mockAutomations` · #/p/cadora/automations，系统巡检不可停用。 | 已覆盖 |
| 开关（Switch、SwitchField） | 长文本/多行内容 | `scenarios.ts#switchControlsLongText` · #/p/cadora/automations?mock-scenario=switchControlsLongText，自动化列表中开关使用完整的长名称。 | 已覆盖 |
| 开关（Switch、SwitchField） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 开关（Switch、SwitchField） | 无数据（未知） | `coverage-requests.ts#switchControlsUnknown` · #/p/cadora/automations?mock-scenario=switchControlsUnknown，查看旧归档状态同步缺少启用状态时显示未知。 | 已覆盖 |
| 弹窗、确认框与侧栏（Dialog、Sheet、Drawer、FormOverlay） | 默认 | `api.ts#api.task` · #/p/cadora/group?tab=board，打开任务抽屉；#/p/cadora/group 点击成员打开侧栏。 | 已覆盖 |
| 弹窗、确认框与侧栏（Dialog、Sheet、Drawer、FormOverlay） | 加载 | `api.ts#api.botDetail` · #/p/cadora/group，首次打开成员详情等待。 | 已覆盖 |
| 弹窗、确认框与侧栏（Dialog、Sheet、Drawer、FormOverlay） | 空 | `api.ts#api.task` · #/p/cadora/task/T-0，无任务详情可展示。 | 已覆盖 |
| 弹窗、确认框与侧栏（Dialog、Sheet、Drawer、FormOverlay） | 错误 | `scenarios.ts#overlaysError` · #/p/cadora/automations?mock-scenario=overlaysError，先新建可删除的自动化，确认删除时弹窗中显示发布窗口限制。 | 已覆盖 |
| 弹窗、确认框与侧栏（Dialog、Sheet、Drawer、FormOverlay） | 成功 | `api.ts#api.act` · #/p/cadora/group，合并或任务操作完成后关闭确认层。 | 已覆盖 |
| 弹窗、确认框与侧栏（Dialog、Sheet、Drawer、FormOverlay） | 禁用 | `api.ts#api.createTask` · #/p/cadora/group?tab=board，新建任务空标题时提交禁用。 | 已覆盖 |
| 弹窗、确认框与侧栏（Dialog、Sheet、Drawer、FormOverlay） | 长文本/多行内容 | `data.ts#tasks` · #/p/cadora/group?tab=board，打开 T-91049 查看多段任务说明。 | 已覆盖 |
| 弹窗、确认框与侧栏（Dialog、Sheet、Drawer、FormOverlay） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 弹窗、确认框与侧栏（Dialog、Sheet、Drawer、FormOverlay） | 无数据（未知） | — · Dialog、Sheet 和 FormOverlay 只控制开合，内容缺失由承载组件处理。 | 不适用 |
| 菜单、弹层与提示（DropdownMenu、Popover、Tooltip） | 默认 | `data.ts#messages` · #/p/cadora/group，消息菜单与行内引用预览；#/p/cadora/group?tab=board 打开标签筛选菜单。 | 已覆盖 |
| 菜单、弹层与提示（DropdownMenu、Popover、Tooltip） | 加载 | `api.ts#api.mentionCandidates` · #/p/cadora/group，输入 @ 等待弹层内容。 | 已覆盖 |
| 菜单、弹层与提示（DropdownMenu、Popover、Tooltip） | 空 | `api.ts#api.mentionCandidates` · #/p/cadora/group?mentions=empty，无候选。 | 已覆盖 |
| 菜单、弹层与提示（DropdownMenu、Popover、Tooltip） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 菜单、弹层与提示（DropdownMenu、Popover、Tooltip） | 成功 | `data.ts#messages` · #/p/cadora/group，选中引用后可跳转原消息。 | 已覆盖 |
| 菜单、弹层与提示（DropdownMenu、Popover、Tooltip） | 禁用 | — · 聊天消息缺少操作时 Quote 菜单移除对应条目；菜单外壳不从数据决定禁用。 | 不适用 |
| 菜单、弹层与提示（DropdownMenu、Popover、Tooltip） | 长文本/多行内容 | `data.ts#messages` · #/p/cadora/group，查看长提交、任务引用和提示。 | 已覆盖 |
| 菜单、弹层与提示（DropdownMenu、Popover、Tooltip） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 菜单、弹层与提示（DropdownMenu、Popover、Tooltip） | 无数据（未知） | — · Popover、DropdownMenu 和 Tooltip 不对缺字段生成状态文本。 | 不适用 |
| 徽标、标签、状态点和计数（Badge、Tag、Pill） | 默认 | `data.ts#tasks` · #/p/cadora/group?tab=board，任务状态徽标和多标签。 | 已覆盖 |
| 徽标、标签、状态点和计数（Badge、Tag、Pill） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 徽标、标签、状态点和计数（Badge、Tag、Pill） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 徽标、标签、状态点和计数（Badge、Tag、Pill） | 错误 | `data.ts#tasks` · #/p/cadora/group?tab=board，T-91049 的停放异常徽标。 | 已覆盖 |
| 徽标、标签、状态点和计数（Badge、Tag、Pill） | 成功 | `data.ts#tasks` · #/p/cadora/group?tab=board，T-91050 的项目完成标记。 | 已覆盖 |
| 徽标、标签、状态点和计数（Badge、Tag、Pill） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 徽标、标签、状态点和计数（Badge、Tag、Pill） | 长文本/多行内容 | `scenarios.ts#badgesLongText` · #/p/cadora/group?tab=board&mock-scenario=badgesLongText，查看 T-91108 卡片的长标签。 | 已覆盖 |
| 徽标、标签、状态点和计数（Badge、Tag、Pill） | 数值极值 | `data.ts#tasks` · #/p/cadora/group?tab=board，观察空筛选和多任务栏的计数。 | 已覆盖 |
| 徽标、标签、状态点和计数（Badge、Tag、Pill） | 无数据（未知） | — · Badge、Tag 和 Pill 只渲染使用方传入的内容，缺数值的回退由使用方处理。 | 不适用 |
| 数量和占用可视化（Progress、ClampedFillSlider、StorageParticleBar、TokenUsageCard） | 默认 | `data.ts#spaces` · #/spaces，查看空间使用条和槽位调节。 | 已覆盖 |
| 数量和占用可视化（Progress、ClampedFillSlider、StorageParticleBar、TokenUsageCard） | 加载 | `api.ts#api.spaces` · #/spaces，等待空间数据。 | 已覆盖 |
| 数量和占用可视化（Progress、ClampedFillSlider、StorageParticleBar、TokenUsageCard） | 空 | `api.ts#api.taskUsage` · #/p/cadora/task/T-91050，查看无运行用量。 | 已覆盖 |
| 数量和占用可视化（Progress、ClampedFillSlider、StorageParticleBar、TokenUsageCard） | 错误 | — · Progress、StorageParticleBar 和 ClampedFillSlider 接收已经解析的数值，没有数据请求或错误 props。 | 不适用 |
| 数量和占用可视化（Progress、ClampedFillSlider、StorageParticleBar、TokenUsageCard） | 成功 | `data.ts#spaces` · #/spaces，资源数据加载完成。 | 已覆盖 |
| 数量和占用可视化（Progress、ClampedFillSlider、StorageParticleBar、TokenUsageCard） | 禁用 | — · Progress 和 StorageParticleBar 仅显示数据；档位滑块禁用由模型档位表的候选判断，见模型档位禁用条目。 | 不适用 |
| 数量和占用可视化（Progress、ClampedFillSlider、StorageParticleBar、TokenUsageCard） | 长文本/多行内容 | — · Progress、StorageParticleBar 和 ClampedFillSlider 的主值是数值；说明由外层卡片渲染。 | 不适用 |
| 数量和占用可视化（Progress、ClampedFillSlider、StorageParticleBar、TokenUsageCard） | 数值极值 | `data.ts#spaces` · #/spaces，已用/总量相等的白砂节点以及离线节点的空闲槽位。 | 已覆盖 |
| 数量和占用可视化（Progress、ClampedFillSlider、StorageParticleBar、TokenUsageCard） | 无数据（未知） | `space-project-runs-fixture.ts#withSpaceProjectRuns` · /?space-project-runs=t746#/spaces，含未知项目归属和 mergeSlots=null。 | 已覆盖 |
| 列表行、卡片、折叠与滚动（ListRow、Card、MotionFold、ScrollArea） | 默认 | `data.ts#tasks` · #/p/cadora/group?tab=board，查看可点击任务列表、卡片及父子折叠。 | 已覆盖 |
| 列表行、卡片、折叠与滚动（ListRow、Card、MotionFold、ScrollArea） | 加载 | `api.ts#api.tasks` · #/p/cadora/group?tab=board，初次进入。 | 已覆盖 |
| 列表行、卡片、折叠与滚动（ListRow、Card、MotionFold、ScrollArea） | 空 | `api.ts#api.tasks` · #/p/empty-repository/group?tab=board。 | 已覆盖 |
| 列表行、卡片、折叠与滚动（ListRow、Card、MotionFold、ScrollArea） | 错误 | `scenarios.ts#commonListsError` · #/p/cadora/group?tab=board&mock-scenario=commonListsError，看板任务列表显示分段读取失败。 | 已覆盖 |
| 列表行、卡片、折叠与滚动（ListRow、Card、MotionFold、ScrollArea） | 成功 | `data.ts#tasks` · #/p/cadora/group?tab=board，展开有内容的队列。 | 已覆盖 |
| 列表行、卡片、折叠与滚动（ListRow、Card、MotionFold、ScrollArea） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 列表行、卡片、折叠与滚动（ListRow、Card、MotionFold、ScrollArea） | 长文本/多行内容 | `scenarios.ts#injectScenario` · #/p/cadora/group?tab=board&mock-scenario=board，12 个附加任务形成可滚动列表。 | 已覆盖 |
| 列表行、卡片、折叠与滚动（ListRow、Card、MotionFold、ScrollArea） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 列表行、卡片、折叠与滚动（ListRow、Card、MotionFold、ScrollArea） | 无数据（未知） | — · ListRow、Card 和 MotionFold 缺少内容时不渲染对应 slot，没有独立的未知字段。 | 不适用 |
| 操作通知与复制控件（Sonner、CopyCommand） | 默认 | `data.ts#tasks` · #/p/cadora/group?tab=board，打开有分支的任务；点击复制，或在 #/spaces 复制加入命令。 | 已覆盖 |
| 操作通知与复制控件（Sonner、CopyCommand） | 加载 | — · CopyCommand 无 pending UI，只在剪贴板 Promise 完成后提示成功或失败。 | 不适用 |
| 操作通知与复制控件（Sonner、CopyCommand） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 操作通知与复制控件（Sonner、CopyCommand） | 错误 | `api.ts#api.moveTask` · /?motion-order=error#/p/cadora/group?tab=board&mock-scenario=board，操作失败通知。 | 已覆盖 |
| 操作通知与复制控件（Sonner、CopyCommand） | 成功 | `api.ts#api.moveTask` · #/p/cadora/group?tab=board&mock-scenario=board，置顶后确认通知；空间复制成功也有反馈。 | 已覆盖 |
| 操作通知与复制控件（Sonner、CopyCommand） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 操作通知与复制控件（Sonner、CopyCommand） | 长文本/多行内容 | `scenarios.ts#toastCopyLongText` · #/projects/new?mock-scenario=toastCopyLongText，提交有效仓库后显示两行交付异常通知。 | 已覆盖 |
| 操作通知与复制控件（Sonner、CopyCommand） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 操作通知与复制控件（Sonner、CopyCommand） | 无数据（未知） | — · CopyCommand 缺少命令时承载页不挂载复制控件，Sonner 不维护未知状态。 | 不适用 |

## 工作台、导航与收件箱

收件箱的列表、历史和卡片分派见 `pages/inbox.tsx`、`mock/inbox.ts`。导航和工作台见 `components/layout`、`pages/home.tsx`。

| 组件 | 状态 | 对应 mock 场景文件与导出名 | 是否覆盖 |
| --- | --- | --- | --- |
| 全局导航、项目切换、会话搜索和工作台（AppShell、Workbench、ConversationList） | 默认 | `api.ts#api.conversations` · /，打开项目、群聊、PM、收件箱、空间和设置。 | 已覆盖 |
| 全局导航、项目切换、会话搜索和工作台（AppShell、Workbench、ConversationList） | 加载 | `api.ts#api.conversations` · /，清空缓存首次读取。 | 已覆盖 |
| 全局导航、项目切换、会话搜索和工作台（AppShell、Workbench、ConversationList） | 空 | `api.ts#api.conversations` · /，会话搜索输入无匹配关键词。 | 已覆盖 |
| 全局导航、项目切换、会话搜索和工作台（AppShell、Workbench、ConversationList） | 错误 | `scenarios.ts#navigationError` · #/?mock-scenario=navigationError，会话目录读取失败，工作台显示错误和重试。 | 已覆盖 |
| 全局导航、项目切换、会话搜索和工作台（AppShell、Workbench、ConversationList） | 成功 | `api.ts#api.markRead` · #/p/cadora/pm，打开会话后已读标记更新。 | 已覆盖 |
| 全局导航、项目切换、会话搜索和工作台（AppShell、Workbench、ConversationList） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 全局导航、项目切换、会话搜索和工作台（AppShell、Workbench、ConversationList） | 长文本/多行内容 | `data.ts#projects` · /，展开演示项目组，观察项目名与会话列表。 | 已覆盖 |
| 全局导航、项目切换、会话搜索和工作台（AppShell、Workbench、ConversationList） | 数值极值 | `scenarios.ts#navigationNumericLimits` · #/?mock-scenario=navigationNumericLimits，工作台槽位摘要对比 0 个和至少 256 个排队任务。 | 已覆盖 |
| 全局导航、项目切换、会话搜索和工作台（AppShell、Workbench、ConversationList） | 无数据（未知） | `scenarios.ts#navigationUnknown` · #/?mock-scenario=navigationUnknown，没有空间槽位数据时，工作台槽位摘要显示未知。 | 已覆盖 |
| 收件箱列表、分组和筛选（InboxPage、InboxSectionTitle） | 默认 | `inbox.ts#createInboxItems` · #/inbox，默认待办、其他通知、已处理分组。 | 已覆盖 |
| 收件箱列表、分组和筛选（InboxPage、InboxSectionTitle） | 加载 | `api.ts#api.inbox` · #/inbox?mock-scenario=inbox-list，等待 mock 后显示 14 条附加待办。 | 已覆盖 |
| 收件箱列表、分组和筛选（InboxPage、InboxSectionTitle） | 空 | `inbox.ts#emptyInbox` · #/inbox?inbox=empty，全部办完空态。 | 已覆盖 |
| 收件箱列表、分组和筛选（InboxPage、InboxSectionTitle） | 错误 | `coverage-requests.ts#coverageErrors.inboxListError` · #/inbox?mock-scenario=inboxListError，收件箱分段读取失败并等待重试结束，查看加载失败提示。 | 已覆盖 |
| 收件箱列表、分组和筛选（InboxPage、InboxSectionTitle） | 成功 | `scenarios.ts#injectScenario` · #/inbox?mock-scenario=inbox-unread，全部/未读切换。 | 已覆盖 |
| 收件箱列表、分组和筛选（InboxPage、InboxSectionTitle） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 收件箱列表、分组和筛选（InboxPage、InboxSectionTitle） | 长文本/多行内容 | `scenarios.ts#injectScenario` · #/inbox?mock-scenario=inbox-list，跨屏列表。 | 已覆盖 |
| 收件箱列表、分组和筛选（InboxPage、InboxSectionTitle） | 数值极值 | `inbox.ts#createInboxHistory` · #/inbox?inbox=long-history，历史达到 30 条。 | 已覆盖 |
| 收件箱列表、分组和筛选（InboxPage、InboxSectionTitle） | 无数据（未知） | — · InboxPage 只在 countsReady 时显示分组计数，未返回时隐藏计数。 | 不适用 |
| 收件箱决策详情（InboxDecisionDetail） | 默认 | `inbox.ts#dispatchDecisionMessage` · #/inbox，点开「T-745」决策（D-745），正文和选项说明在 390px 下超过一屏。 | 已覆盖 |
| 收件箱其他详情（InboxCard mode=detail） | 默认 | `inbox.ts#createInboxItems` · #/inbox，群聊动态 failure:cad-update-anomaly 和任务卡 merge:T-91031。 | 已覆盖 |
| 收件箱决策详情（InboxDecisionDetail） | 长文本/多行内容 | `inbox.ts#longDecisionInboxItem` · #/inbox?mock-scenario=inbox-decision-long，点开「交付批次核对结果互相矛盾」，正文和选项说明超过一屏，含不可断行的长分支名和链接。 | 已覆盖 |
| 收件箱待办卡（InboxCard 的 decision、failure、knowledge、prototype、merge、quota、space、debt） | 默认 | `inbox.ts#createInboxItems` · #/inbox，打开分组查看八种待办卡及各自操作。 | 已覆盖 |
| 收件箱待办卡（InboxCard 的 decision、failure、knowledge、prototype、merge、quota、space、debt） | 加载 | `api.ts#api.markInboxRead` · /?motion-read=slow#/inbox，未读卡操作等待。 | 已覆盖 |
| 收件箱待办卡（InboxCard 的 decision、failure、knowledge、prototype、merge、quota、space、debt） | 空 | `scenarios.ts#inboxCardEmpty` · #/inbox?mock-scenario=inboxCardEmpty，查看无可执行操作的历史索引通知，卡片正文保留。 | 已覆盖 |
| 收件箱待办卡（InboxCard 的 decision、failure、knowledge、prototype、merge、quota、space、debt） | 错误 | `api.ts#api.markInboxRead` · /?motion-read=error#/inbox，标记已读失败并回滚；conflict 为冲突。 | 已覆盖 |
| 收件箱待办卡（InboxCard 的 decision、failure、knowledge、prototype、merge、quota、space、debt） | 成功 | `api.ts#api.resolveInbox` · #/inbox，处理一条收件箱通知后查看已处理。 | 已覆盖 |
| 收件箱待办卡（InboxCard 的 decision、failure、knowledge、prototype、merge、quota、space、debt） | 禁用 | `api.ts#api.resolveInbox` · #/inbox，处理待办时其他按钮禁用。 | 已覆盖 |
| 收件箱待办卡（InboxCard 的 decision、failure、knowledge、prototype、merge、quota、space、debt） | 长文本/多行内容 | `inbox.ts#createInboxItems` · #/inbox，T-91099 超长标题。 | 已覆盖 |
| 收件箱待办卡（InboxCard 的 decision、failure、knowledge、prototype、merge、quota、space、debt） | 数值极值 | `inbox.ts#createInboxItems` · #/inbox，T-91049 已达 11 次重试上限。 | 已覆盖 |
| 收件箱待办卡（InboxCard 的 decision、failure、knowledge、prototype、merge、quota、space、debt） | 无数据（未知） | — · InboxCard 缺少项目出处和有效时间时隐藏对应文字；状态由 kind 派生。 | 不适用 |
| 收件箱已处理行（HandledSection） | 默认 | `inbox.ts#createInboxHistory` · #/inbox，展开已处理，查看已合并、已批准、已选择。 | 已覆盖 |
| 收件箱已处理行（HandledSection） | 加载 | — · 没有独立的等待分支，随承载组件展示。 | 不适用 |
| 收件箱已处理行（HandledSection） | 空 | `inbox.ts#createInboxHistory` · #/inbox?inbox=empty，没有历史。 | 已覆盖 |
| 收件箱已处理行（HandledSection） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| 收件箱已处理行（HandledSection） | 成功 | `api.ts#api.resolveInbox` · #/inbox，处理待办后查看新增历史。 | 已覆盖 |
| 收件箱已处理行（HandledSection） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 收件箱已处理行（HandledSection） | 长文本/多行内容 | `inbox.ts#createInboxHistory` · #/inbox?inbox=long-history，滚动查看历史列表。 | 已覆盖 |
| 收件箱已处理行（HandledSection） | 数值极值 | `inbox.ts#createInboxHistory` · #/inbox?inbox=long-history，30 条历史记录上限。 | 已覆盖 |
| 收件箱已处理行（HandledSection） | 无数据（未知） | — · HandledSection 缺少 at 时隐藏 time，缺少项目时省略项目，未渲染未知。 | 不适用 |

## 知识和自动化

页面和控件见 `pages/knowledge.tsx`、`components/knowledge/shared.tsx`、`components/automations/list.tsx` 和 `components/automation/automation-form.tsx`。

| 组件 | 状态 | 对应 mock 场景文件与导出名 | 是否覆盖 |
| --- | --- | --- | --- |
| 知识标签、搜索、知识卡和文档详情（KnowledgeCard、DocDetail） | 默认 | `api.ts#api.knowledge` · #/p/cadora/knowledge，浏览知识、筛选及打开文档。 | 已覆盖 |
| 知识标签、搜索、知识卡和文档详情（KnowledgeCard、DocDetail） | 加载 | `api.ts#api.knowledge` · #/p/cadora/knowledge，首次查询。 | 已覆盖 |
| 知识标签、搜索、知识卡和文档详情（KnowledgeCard、DocDetail） | 空 | `api.ts#api.knowledge` · #/p/empty-repository/knowledge，未索引项目；可在 cadora 使用不匹配的搜索词。 | 已覆盖 |
| 知识标签、搜索、知识卡和文档详情（KnowledgeCard、DocDetail） | 错误 | `knowledge.ts#projectKnowledge` · #/p/cadora/knowledge，打开不可读取的样例文档。 | 已覆盖 |
| 知识标签、搜索、知识卡和文档详情（KnowledgeCard、DocDetail） | 成功 | `knowledge.ts#projectKnowledge` · #/p/cadora/knowledge，打开有正文的样例文档。 | 已覆盖 |
| 知识标签、搜索、知识卡和文档详情（KnowledgeCard、DocDetail） | 禁用 | `scenarios.ts#knowledgeDisabled` · #/p/cadora/knowledge?mock-scenario=knowledgeDisabled，目录加载后点击刷新知识；窄的桌面内容区先收起项目导航。检查刷新期间按钮禁用，完成后恢复。 | 已覆盖 |
| 知识标签、搜索、知识卡和文档详情（KnowledgeCard、DocDetail） | 长文本/多行内容 | `knowledge.ts#projectKnowledge` · #/p/cadora/knowledge，打开含多段正文、路径和命令的文档。 | 已覆盖 |
| 知识标签、搜索、知识卡和文档详情（KnowledgeCard、DocDetail） | 数值极值 | `scenarios.ts#knowledgeNumericLimits` · #/p/cadora/knowledge?mock-scenario=knowledgeNumericLimits，查看目录筛选的 128 条规则与 0 条归档。 | 已覆盖 |
| 知识标签、搜索、知识卡和文档详情（KnowledgeCard、DocDetail） | 无数据（未知） | — · KnowledgePanel 缺少同步时间时显示未返回同步时间；DocDetail 缺少正文时显示无法读取。 | 不适用 |
| 知识提案、编辑、记忆条目及审核（ProposalCard、ProposalDetail） | 默认 | `api.ts#api.knowledge` · #/p/mist-tide/knowledge，打开 KP-21 知识提案。 | 已覆盖 |
| 知识提案、编辑、记忆条目及审核（ProposalCard、ProposalDetail） | 加载 | `api.ts#api.reviewProposal` · #/p/mist-tide/knowledge，点击提案审核。 | 已覆盖 |
| 知识提案、编辑、记忆条目及审核（ProposalCard、ProposalDetail） | 空 | `api.ts#api.memories` · #/p/sand-bell/knowledge，无记忆条目。 | 已覆盖 |
| 知识提案、编辑、记忆条目及审核（ProposalCard、ProposalDetail） | 错误 | `coverage-requests.ts#coverageErrors.knowledgeEditError` · #/p/mist-tide/knowledge?tab=library&doc=KP-21&mock-scenario=knowledgeEditError，点写入仓库，查看提案审核失败原因。 | 已覆盖 |
| 知识提案、编辑、记忆条目及审核（ProposalCard、ProposalDetail） | 成功 | `api.ts#api.reviewProposal` · #/p/mist-tide/knowledge，审核后更新知识状态。 | 已覆盖 |
| 知识提案、编辑、记忆条目及审核（ProposalCard、ProposalDetail） | 禁用 | `scenarios.ts#knowledgeEditDisabled` · #/p/mist-tide/knowledge?tab=library&doc=KP-21&mock-scenario=knowledgeEditDisabled，点击写入仓库，观察等待期间忽略操作禁用。 | 已覆盖 |
| 知识提案、编辑、记忆条目及审核（ProposalCard、ProposalDetail） | 长文本/多行内容 | `api.ts#api.knowledge` · #/p/mist-tide/knowledge，打开 KP-21 查看提案正文。 | 已覆盖 |
| 知识提案、编辑、记忆条目及审核（ProposalCard、ProposalDetail） | 数值极值 | `scenarios.ts#knowledgeEditNumericLimits` · #/p/mist-tide/knowledge?mock-scenario=knowledgeEditNumericLimits，查看待审核计数 64 与归档计数 0。 | 已覆盖 |
| 知识提案、编辑、记忆条目及审核（ProposalCard、ProposalDetail） | 无数据（未知） | — · ProposalCard 缺少 created 时省略时间，ProposalDetail 缺少 originTaskId 时不渲染关联任务。 | 不适用 |
| 自动化列表、开关和删除确认（AutomationsList） | 默认 | `automations.ts#mockAutomations.list` · #/p/cadora/automations，查看系统巡检、每日报告和每周复盘。 | 已覆盖 |
| 自动化列表、开关和删除确认（AutomationsList） | 加载 | `coverage-requests.ts#coverageDelays.automationsLoading` · #/p/cadora/automations?mock-scenario=automationsLoading，先看到列表骨架，随后出现每日进度汇报。 | 已覆盖 |
| 自动化列表、开关和删除确认（AutomationsList） | 空 | `automations.ts#mockAutomations.list` · #/p/mist-tide/automations，没有自动化记录。 | 已覆盖 |
| 自动化列表、开关和删除确认（AutomationsList） | 错误 | `coverage-requests.ts#coverageErrors.automationsError` · #/p/cadora/automations?mock-scenario=automationsError，自动化列表显示无法读取自动化。 | 已覆盖 |
| 自动化列表、开关和删除确认（AutomationsList） | 成功 | `automations.ts#mockAutomations.patch` · #/p/cadora/automations，切换每日报告；自建项可删除。 | 已覆盖 |
| 自动化列表、开关和删除确认（AutomationsList） | 禁用 | `automations.ts#mockAutomations.list` · #/p/cadora/automations，系统巡检无法停用或删除。 | 已覆盖 |
| 自动化列表、开关和删除确认（AutomationsList） | 长文本/多行内容 | `coverage-requests.ts#automationsLongText` · #/p/cadora/automations?mock-scenario=automationsLongText，查看每日进度汇报的多行失败原因，打开编辑查看多行提示词。 | 已覆盖 |
| 自动化列表、开关和删除确认（AutomationsList） | 数值极值 | `coverage-requests.ts#automationsNumericLimits` · #/p/cadora/automations?mock-scenario=automationsNumericLimits，对比 30 分钟与 10080 分钟的触发周期。 | 已覆盖 |
| 自动化列表、开关和删除确认（AutomationsList） | 无数据（未知） | `automations.ts#mockAutomations.list` · #/p/cadora/automations，每周复盘没有上次/下次运行时间。 | 已覆盖 |
| 自动化表单和频率控件（AutomationForm） | 默认 | `automations.ts#mockAutomations.list` · #/p/cadora/automations，打开新建或编辑，切换每天、每周和间隔。 | 已覆盖 |
| 自动化表单和频率控件（AutomationForm） | 加载 | `coverage-requests.ts#coverageDelays.automationFormLoading` · #/p/cadora/automations?mock-scenario=automationFormLoading，提交有效表单，保存等待期间字段禁用，成功后出现新条目。 | 已覆盖 |
| 自动化表单和频率控件（AutomationForm） | 空 | `automations.ts#mockAutomations.list` · #/p/cadora/automations，打开空白新建表单。 | 已覆盖 |
| 自动化表单和频率控件（AutomationForm） | 错误 | `coverage-requests.ts#coverageErrors.automationFormError` · #/p/cadora/automations?mock-scenario=automationFormError，填有效名称和提示词，保存时显示调度器维护错误。 | 已覆盖 |
| 自动化表单和频率控件（AutomationForm） | 成功 | `automations.ts#mockAutomations.create` · #/p/cadora/automations，填有效的名称和提示词后保存。 | 已覆盖 |
| 自动化表单和频率控件（AutomationForm） | 禁用 | `automations.ts#mockAutomations.list` · #/p/cadora/automations，系统巡检没有编辑入口。 | 已覆盖 |
| 自动化表单和频率控件（AutomationForm） | 长文本/多行内容 | `automations.ts#mockAutomations.patch` · #/p/cadora/automations，修改每日报告提示词为多段后保存并重开。 | 已覆盖 |
| 自动化表单和频率控件（AutomationForm） | 数值极值 | `automations.ts#mockAutomations.create` · #/p/cadora/automations，设置 30 分钟与 10080 分钟两端边界。 | 已覆盖 |
| 自动化表单和频率控件（AutomationForm） | 无数据（未知） | — · AutomationForm 的 initialDraft 将旧配置的缺字段回填为每日、09:00 和默认目标等表单值。 | 不适用 |

## 设置、空间、额度和接入

见 `pages/settings.tsx`、`pages/project-settings.tsx`、`pages/space.tsx`、`pages/setup.tsx`、`pages/new-project.tsx`，及其对应目录下的表单。

| 组件 | 状态 | 对应 mock 场景文件与导出名 | 是否覆盖 |
| --- | --- | --- | --- |
| 通用和外观设置、登录与退出（GeneralSettings、LoginPage） | 默认 | `api.ts#api.me` · /，进入 #/settings 调整主题、语言和账号；demo.html 可查看登录。 | 已覆盖 |
| 通用和外观设置、登录与退出（GeneralSettings、LoginPage） | 加载 | `scenarios.ts#accountLoading` · #/settings?mock-scenario=accountLoading，打开后先显示会话校验占位，随后出现设置。 | 已覆盖 |
| 通用和外观设置、登录与退出（GeneralSettings、LoginPage） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| 通用和外观设置、登录与退出（GeneralSettings、LoginPage） | 错误 | `api.ts#api.login` · /demo.html，提交错误凭据显示错误。 | 已覆盖 |
| 通用和外观设置、登录与退出（GeneralSettings、LoginPage） | 成功 | `config.ts#demoCredentials` · /demo.html，使用导出的演示账号和密码登录。 | 已覆盖 |
| 通用和外观设置、登录与退出（GeneralSettings、LoginPage） | 禁用 | `api.ts#api.me` · /demo.html，空白登录字段时登录操作受限。 | 已覆盖 |
| 通用和外观设置、登录与退出（GeneralSettings、LoginPage） | 长文本/多行内容 | — · 内容为固定短标签或图形。 | 不适用 |
| 通用和外观设置、登录与退出（GeneralSettings、LoginPage） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 通用和外观设置、登录与退出（GeneralSettings、LoginPage） | 无数据（未知） | — · AuthGate 未取得会话时进入登录页；已登录页面没有缺失账户状态的占位。 | 不适用 |
| 设置项目列表和项目跳转（ProjectsSettings） | 默认 | `api.ts#api.projects` · #/settings?section=projects，项目列表及配置入口。 | 已覆盖 |
| 设置项目列表和项目跳转（ProjectsSettings） | 加载 | `api.ts#api.projects` · #/settings?section=projects，首次读取项目。 | 已覆盖 |
| 设置项目列表和项目跳转（ProjectsSettings） | 空 | `coverage-requests.ts#coverageEmpty.settingsProjectsEmpty` · #/settings?section=projects&mock-scenario=settingsProjectsEmpty，查看还没有项目的提示。 | 已覆盖 |
| 设置项目列表和项目跳转（ProjectsSettings） | 错误 | `coverage-requests.ts#coverageErrors.settingsProjectsError` · #/settings?section=projects&mock-scenario=settingsProjectsError，查看已接入项目的加载失败与重试操作。 | 已覆盖 |
| 设置项目列表和项目跳转（ProjectsSettings） | 成功 | `data.ts#projects` · #/settings?section=projects，点击跳转项目。 | 已覆盖 |
| 设置项目列表和项目跳转（ProjectsSettings） | 禁用 | — · 没有可禁用的操作。 | 不适用 |
| 设置项目列表和项目跳转（ProjectsSettings） | 长文本/多行内容 | — · 内容为固定短标签或图形。 | 不适用 |
| 设置项目列表和项目跳转（ProjectsSettings） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| 设置项目列表和项目跳转（ProjectsSettings） | 无数据（未知） | — · ProjectsSettings 按可见团队和空间计算计数，缺 repo 时隐藏仓库文本。 | 不适用 |
| API 引擎列表、测试、启停及删除（EnginesSettings、ApiEngineDialog） | 默认 | `api.ts#api.apiEngines` · #/settings?section=engines，演示实例及开关。 | 已覆盖 |
| API 引擎列表、测试、启停及删除（EnginesSettings、ApiEngineDialog） | 加载 | `api.ts#api.apiEngines` · #/settings?section=engines&instances=loading，延时 4 秒。 | 已覆盖 |
| API 引擎列表、测试、启停及删除（EnginesSettings、ApiEngineDialog） | 空 | `api.ts#api.apiEngines` · #/settings?section=engines&instances=empty，无 API 实例。 | 已覆盖 |
| API 引擎列表、测试、启停及删除（EnginesSettings、ApiEngineDialog） | 错误 | `api.ts#api.apiEngines` · #/settings?section=engines&instances=error，首次失败后可重试。 | 已覆盖 |
| API 引擎列表、测试、启停及删除（EnginesSettings、ApiEngineDialog） | 成功 | `api.ts#api.testApiEngine` · #/settings?section=engines，测试已启用的实例。 | 已覆盖 |
| API 引擎列表、测试、启停及删除（EnginesSettings、ApiEngineDialog） | 禁用 | `api.ts#api.apiEngines` · #/settings?section=engines，雪桥备用已停用。 | 已覆盖 |
| API 引擎列表、测试、启停及删除（EnginesSettings、ApiEngineDialog） | 长文本/多行内容 | `scenarios.ts#apiEnginesLongText` · #/settings?section=engines&mock-scenario=apiEnginesLongText，查看第一条 API 引擎的长名称。 | 已覆盖 |
| API 引擎列表、测试、启停及删除（EnginesSettings、ApiEngineDialog） | 数值极值 | `api.ts#api.updateApiEngine` · #/settings?section=engines，填写合法并发上下界 1 和 64、价格 0。 | 已覆盖 |
| API 引擎列表、测试、启停及删除（EnginesSettings、ApiEngineDialog） | 无数据（未知） | — · InstanceRow 缺 model 时显示未填写，缺密钥时展示现有就绪状态，未渲染未知。 | 不适用 |
| 引擎实例表单和引用影响确认（ApiEngineDialog、EngineImpact） | 默认 | `api.ts#api.apiEngines` · #/settings?section=engines，新增/编辑实例、协议、模型、密钥和视觉开关。 | 已覆盖 |
| 引擎实例表单和引用影响确认（ApiEngineDialog、EngineImpact） | 加载 | `api.ts#api.updateApiEngine` · #/settings?section=engines，保存实例时等待。 | 已覆盖 |
| 引擎实例表单和引用影响确认（ApiEngineDialog、EngineImpact） | 空 | `api.ts#api.apiEngines` · #/settings?section=engines，新增实例字段初始为空。 | 已覆盖 |
| 引擎实例表单和引用影响确认（ApiEngineDialog、EngineImpact） | 错误 | `api.ts#api.deleteApiEngine` · #/settings?section=engines，删除仍被引用的实例会拒绝。 | 已覆盖 |
| 引擎实例表单和引用影响确认（ApiEngineDialog、EngineImpact） | 成功 | `api.ts#api.createApiEngine` · #/settings?section=engines，保存有效实例。 | 已覆盖 |
| 引擎实例表单和引用影响确认（ApiEngineDialog、EngineImpact） | 禁用 | `api.ts#api.apiEngines` · #/settings?section=engines，编辑时可见按当前状态限制的动作。 | 已覆盖 |
| 引擎实例表单和引用影响确认（ApiEngineDialog、EngineImpact） | 长文本/多行内容 | `scenarios.ts#apiEngineFormLongText` · #/settings?section=engines&mock-scenario=apiEngineFormLongText，编辑萤石推理，检查接口地址字段的长 URL。 | 已覆盖 |
| 引擎实例表单和引用影响确认（ApiEngineDialog、EngineImpact） | 数值极值 | `api.ts#api.updateApiEngine` · #/settings?section=engines，并发允许 1 至 64，零价格可保存。 | 已覆盖 |
| 引擎实例表单和引用影响确认（ApiEngineDialog、EngineImpact） | 无数据（未知） | — · InstanceForm 将未返回的字段初始化为空值或默认选项，并以必填校验控制保存。 | 不适用 |
| 模型档位及辅助引擎（ModelTiersSettings、TierTable、AssistEngine） | 默认 | `api.ts#api.modelTiers` · #/settings?section=model-tiers，查看全局模型档位。 | 已覆盖 |
| 模型档位及辅助引擎（ModelTiersSettings、TierTable、AssistEngine） | 加载 | `api.ts#api.modelTiers` · #/settings?section=model-tiers，首次读取。 | 已覆盖 |
| 模型档位及辅助引擎（ModelTiersSettings、TierTable、AssistEngine） | 空 | — · ModelTiersSettings 将空的全局配置合并到 initial 的各档位模型，界面始终展示默认档位。 | 不适用 |
| 模型档位及辅助引擎（ModelTiersSettings、TierTable、AssistEngine） | 错误 | `coverage-requests.ts#coverageErrors.modelTiersError` · #/settings?section=model-tiers&mock-scenario=modelTiersError，查看全局档位读取失败。 | 已覆盖 |
| 模型档位及辅助引擎（ModelTiersSettings、TierTable、AssistEngine） | 成功 | `api.ts#api.saveModelTiers` · #/settings?section=model-tiers，保存修改。 | 已覆盖 |
| 模型档位及辅助引擎（ModelTiersSettings、TierTable、AssistEngine） | 禁用 | `api.ts#api.engines` · #/settings?section=model-tiers，辅助引擎候选受启停状态限制。 | 已覆盖 |
| 模型档位及辅助引擎（ModelTiersSettings、TierTable、AssistEngine） | 长文本/多行内容 | `scenarios.ts#modelTiersLongText` · #/settings?section=model-tiers&mock-scenario=modelTiersLongText，选择 Codex，查看大型档位的长模型名。 | 已覆盖 |
| 模型档位及辅助引擎（ModelTiersSettings、TierTable、AssistEngine） | 数值极值 | — · ModelTiersSettings 的 effort 是具名枚举；滑块用离散候选，没有数值字段。 | 不适用 |
| 模型档位及辅助引擎（ModelTiersSettings、TierTable、AssistEngine） | 无数据（未知） | — · ModelTiersSettings 未收到 model 时使用内置默认模型，未收到 effort 回退到引擎默认。 | 不适用 |
| 新建项目、空间选择和连接（NewProjectPage） | 默认 | `api.ts#api.spaces` · #/projects/new，填写仓库和空间。 | 已覆盖 |
| 新建项目、空间选择和连接（NewProjectPage） | 加载 | `api.ts#api.spaces` · #/projects/new，等待工作空间备选。 | 已覆盖 |
| 新建项目、空间选择和连接（NewProjectPage） | 空 | `api.ts#api.spaces` · #/projects/new，初始仓库信息为空。 | 已覆盖 |
| 新建项目、空间选择和连接（NewProjectPage） | 错误 | `coverage-requests.ts#coverageErrors.newProjectError` · #/projects/new?mock-scenario=newProjectError，提交有效仓库地址，查看仓库授权错误。 | 已覆盖 |
| 新建项目、空间选择和连接（NewProjectPage） | 成功 | `api.ts#api.createProject` · #/projects/new，填仓库后创建并进入接入检查。 | 已覆盖 |
| 新建项目、空间选择和连接（NewProjectPage） | 禁用 | `api.ts#api.spaces` · #/projects/new，必填项为空时提交禁用。 | 已覆盖 |
| 新建项目、空间选择和连接（NewProjectPage） | 长文本/多行内容 | `scenarios.ts#newProjectLongText` · #/projects/new?mock-scenario=newProjectLongText，填入样例长仓库地址，确认表单保留完整输入。 | 已覆盖 |
| 新建项目、空间选择和连接（NewProjectPage） | 数值极值 | `scenarios.ts#newProjectNumericLimits` · #/projects/new?mock-scenario=newProjectNumericLimits，输入 1 或 40 字符的合法项目 ID 后显示可创建。 | 已覆盖 |
| 新建项目、空间选择和连接（NewProjectPage） | 无数据（未知） | — · NewProjectPage 在仓库、项目 ID 或空间缺失时显示表单提示，不使用未知状态。 | 不适用 |
| 仓库、目标分支和接入检查（RepositorySettings、AccessChecks、SetupPage） | 默认 | `api.ts#api.projectChecks` · #/p/cadora/settings?tab=repository，查看各空间检查。 | 已覆盖 |
| 仓库、目标分支和接入检查（RepositorySettings、AccessChecks、SetupPage） | 加载 | `api.ts#api.branches` · #/p/cadora/settings?tab=repository，等待分支列表；点击重新检查也有处理中，加 &space-check=pass 可看等待秒数（`space-check.ts`）。 | 已覆盖 |
| 仓库、目标分支和接入检查（RepositorySettings、AccessChecks、SetupPage） | 空 | `api.ts#api.branches` · #/p/empty-repository/settings?tab=repository，仓库尚无分支。 | 已覆盖 |
| 仓库、目标分支和接入检查（RepositorySettings、AccessChecks、SetupPage） | 错误 | `skeleton.ts#injectSkeletonFailure` · #/p/cadora/settings?tab=repository&skeleton=target-readonly，接入的 skeleton 附加检查报告拒绝；检查超时用 &space-check=timeout（`space-check.ts`）。 | 已覆盖 |
| 仓库、目标分支和接入检查（RepositorySettings、AccessChecks、SetupPage） | 成功 | `api.ts#api.recheck` · /?branch-picker=first-push#/p/empty-repository/settings?tab=repository，执行检查后发现首次推送分支。 | 已覆盖 |
| 仓库、目标分支和接入检查（RepositorySettings、AccessChecks、SetupPage） | 禁用 | `api.ts#api.branches` · #/p/empty-repository/settings?tab=repository，无分支时目标分支无法保存。 | 已覆盖 |
| 仓库、目标分支和接入检查（RepositorySettings、AccessChecks、SetupPage） | 长文本/多行内容 | `api.ts#api.projectChecks` · #/p/cadora/settings?tab=repository，展开多条通过/失败原因。 | 已覆盖 |
| 仓库、目标分支和接入检查（RepositorySettings、AccessChecks、SetupPage） | 数值极值 | — · RepositorySettings 以字符串显示目标分支，AccessChecks 对每个检查只显示状态和说明。 | 不适用 |
| 仓库、目标分支和接入检查（RepositorySettings、AccessChecks、SetupPage） | 无数据（未知） | `scenarios.ts#repositoryUnknown` · #/p/cadora/settings?tab=repository&mock-scenario=repositoryUnknown，分支数据未上报时，仓库区提示仓库分支未知。 | 已覆盖 |
| 项目文档检查、生成草稿及查看修复（DocsCard） | 默认 | `api.ts#api.docsCheck` · #/p/cadora/setup，查看文档检查。 | 已覆盖 |
| 项目文档检查、生成草稿及查看修复（DocsCard） | 加载 | `api.ts#api.docsCheck` · #/p/cadora/setup，首次读取检查结果。 | 已覆盖 |
| 项目文档检查、生成草稿及查看修复（DocsCard） | 空 | `api.ts#api.docsCheck` · #/p/empty-repository/setup，仓库无项目说明书。 | 已覆盖 |
| 项目文档检查、生成草稿及查看修复（DocsCard） | 错误 | `coverage-requests.ts#coverageErrors.setupDocsError` · #/p/cadora/setup?mock-scenario=setupDocsError，查看项目说明读不到时的错误信息。 | 已覆盖 |
| 项目文档检查、生成草稿及查看修复（DocsCard） | 成功 | `api.ts#api.draftDoc` · #/p/cadora/setup，生成可查看的项目文档草案。 | 已覆盖 |
| 项目文档检查、生成草稿及查看修复（DocsCard） | 禁用 | `coverage-requests.ts#coverageDelays.setupDocsDisabled` · #/p/cadora/setup?mock-scenario=setupDocsDisabled，点让 PM 起草一份，观察起草期间按钮禁用。 | 已覆盖 |
| 项目文档检查、生成草稿及查看修复（DocsCard） | 长文本/多行内容 | `api.ts#api.draftDoc` · #/p/cadora/setup，打开生成的多段内容。 | 已覆盖 |
| 项目文档检查、生成草稿及查看修复（DocsCard） | 数值极值 | — · DocsSection 使用布尔文档存在标记和状态枚举，资料列表没有数值计量分支。 | 不适用 |
| 项目文档检查、生成草稿及查看修复（DocsCard） | 无数据（未知） | — · DocsSection 通过 missing、pending、error 或 none 分类，none 隐藏整个文档区。 | 不适用 |
| 项目成员和 Bot 详情、绑定及增删（Members、BotSheet、AddBotSheet、DeleteBotDialog） | 默认 | `api.ts#api.bots` · #/p/cadora/settings?tab=members，打开成员详情、引擎绑定和添加表单。 | 已覆盖 |
| 项目成员和 Bot 详情、绑定及增删（Members、BotSheet、AddBotSheet、DeleteBotDialog） | 加载 | `api.ts#api.botDetail` · #/p/cadora/settings?tab=members，打开成员面板等待。 | 已覆盖 |
| 项目成员和 Bot 详情、绑定及增删（Members、BotSheet、AddBotSheet、DeleteBotDialog） | 空 | `api.ts#api.bots` · #/p/empty-repository/settings?tab=members，无 Bot 的成员列表。 | 已覆盖 |
| 项目成员和 Bot 详情、绑定及增删（Members、BotSheet、AddBotSheet、DeleteBotDialog） | 错误 | `scenarios.ts#botsError` · #/p/cadora/settings?tab=members&mock-scenario=botsError，读取成员列表失败并展示错误。 | 已覆盖 |
| 项目成员和 Bot 详情、绑定及增删（Members、BotSheet、AddBotSheet、DeleteBotDialog） | 成功 | `api.ts#api.addBot` · #/p/cadora/settings?tab=members，选择角色及可用引擎后添加。 | 已覆盖 |
| 项目成员和 Bot 详情、绑定及增删（Members、BotSheet、AddBotSheet、DeleteBotDialog） | 禁用 | `api.ts#api.engines` · #/p/cadora/settings?tab=members，停用/无可用空间的绑定受限。 | 已覆盖 |
| 项目成员和 Bot 详情、绑定及增删（Members、BotSheet、AddBotSheet、DeleteBotDialog） | 长文本/多行内容 | `scenarios.ts#botsLongText` · #/p/cadora/settings?tab=members&mock-scenario=botsLongText，成员列表显示折纸 Bot 长名称。 | 已覆盖 |
| 项目成员和 Bot 详情、绑定及增删（Members、BotSheet、AddBotSheet、DeleteBotDialog） | 数值极值 | `scenarios.ts#botsNumericLimits` · #/?mock-scenario=botsNumericLimits，展开 cadora 槽位面板，对比两个成员上限 1 和 64。 | 已覆盖 |
| 项目成员和 Bot 详情、绑定及增删（Members、BotSheet、AddBotSheet、DeleteBotDialog） | 无数据（未知） | `api.ts#api.botDetail` · #/p/cadora/settings?tab=members，查看未分配任务或无绑定成员的详情。 | 已覆盖 |
| Bot 头像装扮、预览、保存（AvatarDialog、AvatarEditor） | 默认 | `data.ts#bots` · #/p/cadora/settings?tab=members，打开头像设置切换装扮。 | 已覆盖 |
| Bot 头像装扮、预览、保存（AvatarDialog、AvatarEditor） | 加载 | `api.ts#api.updateBot` · #/p/cadora/settings?tab=members，保存外观。 | 已覆盖 |
| Bot 头像装扮、预览、保存（AvatarDialog、AvatarEditor） | 空 | — · 组件自身没有空态分支。 | 不适用 |
| Bot 头像装扮、预览、保存（AvatarDialog、AvatarEditor） | 错误 | — · 组件自身没有独立错误分支。 | 不适用 |
| Bot 头像装扮、预览、保存（AvatarDialog、AvatarEditor） | 成功 | `api.ts#api.updateBot` · #/p/cadora/settings?tab=members，保存后成员列表使用新装扮。 | 已覆盖 |
| Bot 头像装扮、预览、保存（AvatarDialog、AvatarEditor） | 禁用 | `scenarios.ts#avatarEditorDisabled` · #/p/cadora/settings?avatar=cad-dev&mock-scenario=avatarEditorDisabled，保存头像搭配后等待期间禁用。 | 已覆盖 |
| Bot 头像装扮、预览、保存（AvatarDialog、AvatarEditor） | 长文本/多行内容 | — · AvatarEditor 装扮项是固定短标签与预览，头像存档只存选项键，不渲染外部长文本。 | 不适用 |
| Bot 头像装扮、预览、保存（AvatarDialog、AvatarEditor） | 数值极值 | — · 没有可比较的数值边界。 | 不适用 |
| Bot 头像装扮、预览、保存（AvatarDialog、AvatarEditor） | 无数据（未知） | — · 没有单独呈现的缺失字段。 | 不适用 |
| 流程策略、验收时段和工作空间选择（WorkflowSettings、ReviewHours） | 默认 | `api.ts#api.projects` · #/p/cadora/settings?tab=workflow，查看工作和验收空间及复盘时段。 | 已覆盖 |
| 流程策略、验收时段和工作空间选择（WorkflowSettings、ReviewHours） | 加载 | `api.ts#api.spaces` · #/p/cadora/settings?tab=workflow，读取空间候选。 | 已覆盖 |
| 流程策略、验收时段和工作空间选择（WorkflowSettings、ReviewHours） | 空 | `api.ts#api.projects` · #/p/empty-repository/settings?tab=workflow，无已绑定空间。 | 已覆盖 |
| 流程策略、验收时段和工作空间选择（WorkflowSettings、ReviewHours） | 错误 | `coverage-requests.ts#coverageErrors.workflowError` · #/p/cadora/settings?tab=workflow&mock-scenario=workflowError，切换推进方式，查看保存失败提示。 | 已覆盖 |
| 流程策略、验收时段和工作空间选择（WorkflowSettings、ReviewHours） | 成功 | `api.ts#api.assignSpace` · #/p/cadora/settings?tab=workflow，调整空间绑定。 | 已覆盖 |
| 流程策略、验收时段和工作空间选择（WorkflowSettings、ReviewHours） | 禁用 | `scenarios.ts#workflowDisabled` · #/p/cadora/settings?tab=workflow&mock-scenario=workflowDisabled，打回上限为 10 时查看增加操作已禁用。 | 已覆盖 |
| 流程策略、验收时段和工作空间选择（WorkflowSettings、ReviewHours） | 长文本/多行内容 | `scenarios.ts#injectScenario` · #/p/cadora/settings?tab=workflow&mock-scenario=workflow-scroll，60 个长名称工作空间。 | 已覆盖 |
| 流程策略、验收时段和工作空间选择（WorkflowSettings、ReviewHours） | 数值极值 | `scenarios.ts#workflowScrollSpaceCount` · #/p/cadora/settings?tab=workflow&mock-scenario=workflow-scroll，工作空间列表有 60 条。 | 已覆盖 |
| 流程策略、验收时段和工作空间选择（WorkflowSettings、ReviewHours） | 无数据（未知） | — · WorkflowSettings 与 ReviewHours 缺省策略字段采用默认值或关闭时段，没有未知状态节点。 | 不适用 |
| 空间概况、存储和空间管理（SpaceSummary、SpaceCard、RemoveSpace） | 默认 | `data.ts#spaces` · #/spaces，在线、离线和带项目标签的空间。 | 已覆盖 |
| 空间概况、存储和空间管理（SpaceSummary、SpaceCard、RemoveSpace） | 加载 | `api.ts#api.spaces` · #/spaces，首次读取。 | 已覆盖 |
| 空间概况、存储和空间管理（SpaceSummary、SpaceCard、RemoveSpace） | 空 | `coverage-requests.ts#coverageEmpty.spacesEmpty` · #/spaces?mock-scenario=spacesEmpty，查看还没有空间和加入空间的引导。 | 已覆盖 |
| 空间概况、存储和空间管理（SpaceSummary、SpaceCard、RemoveSpace） | 错误 | `data.ts#spaces` · #/spaces，灰岩节点离线。 | 已覆盖 |
| 空间概况、存储和空间管理（SpaceSummary、SpaceCard、RemoveSpace） | 成功 | `api.ts#api.cleanupSpace` · #/spaces，有占用的空间执行清理。 | 已覆盖 |
| 空间概况、存储和空间管理（SpaceSummary、SpaceCard、RemoveSpace） | 禁用 | `data.ts#spaces` · #/spaces，离线节点的使用量暂不可用。 | 已覆盖 |
| 空间概况、存储和空间管理（SpaceSummary、SpaceCard、RemoveSpace） | 长文本/多行内容 | `scenarios.ts#spacesLongText` · #/spaces?mock-scenario=spacesLongText，查看琥珀节点的长工作用途名称。 | 已覆盖 |
| 空间概况、存储和空间管理（SpaceSummary、SpaceCard、RemoveSpace） | 数值极值 | `data.ts#spaces` · #/spaces，节点无工作目录时有真实 0。 | 已覆盖 |
| 空间概况、存储和空间管理（SpaceSummary、SpaceCard、RemoveSpace） | 无数据（未知） | `data.ts#spaces` · #/spaces，离线节点未提供实时存储用量。 | 已覆盖 |
| 空间槽位、项目占用明细和并发设置（SlotList、SlotsEditor、HeavyRunsEditor） | 默认 | `data.ts#spaces` · #/spaces，普通和合并槽位，打开分项目明细。 | 已覆盖 |
| 空间槽位、项目占用明细和并发设置（SlotList、SlotsEditor、HeavyRunsEditor） | 加载 | `api.ts#api.spaces` · #/spaces，等待槽位数据。 | 已覆盖 |
| 空间槽位、项目占用明细和并发设置（SlotList、SlotsEditor、HeavyRunsEditor） | 空 | `t697-slots-fixture.ts#withT697Slots` · #/spaces?t697-slots=merge-only，普通槽位占用为零。 | 已覆盖 |
| 空间槽位、项目占用明细和并发设置（SlotList、SlotsEditor、HeavyRunsEditor） | 错误 | `coverage-requests.ts#coverageErrors.slotsError` · #/spaces?mock-scenario=slotsError，修改琥珀演示节点槽位，查看更新失败且输入仍保留。 | 已覆盖 |
| 空间槽位、项目占用明细和并发设置（SlotList、SlotsEditor、HeavyRunsEditor） | 成功 | `scenarios.ts#spacesSingle` · #/spaces?mock-scenario=spacesSingle，点并发设置直接打开「调整并发」步进器，改数后保存并弹出通知。 | 已覆盖 |
| 空间槽位、项目占用明细和并发设置（SlotList、SlotsEditor、HeavyRunsEditor） | 禁用 | `data.ts#spaces` · #/spaces，离线节点对应的不可用操作。 | 已覆盖 |
| 空间槽位、项目占用明细和并发设置（SlotList、SlotsEditor、HeavyRunsEditor） | 长文本/多行内容 | `space-project-runs-fixture.ts#withSpaceProjectRuns` · /?space-project-runs=t746#/spaces，多个项目与合并运行说明。 | 已覆盖 |
| 空间槽位、项目占用明细和并发设置（SlotList、SlotsEditor、HeavyRunsEditor） | 数值极值 | `t697-slots-fixture.ts#withT697Slots` · #/spaces?t697-slots=ordinary-only，合并占用为零，也有 1/1 已满的预设。 | 已覆盖 |
| 空间槽位、项目占用明细和并发设置（SlotList、SlotsEditor、HeavyRunsEditor） | 无数据（未知） | `space-project-runs-fixture.ts#withSpaceProjectRuns` · /?space-project-runs=t746#/spaces，未上报合并槽位及归属未知。 | 已覆盖 |
| 项目份额与槽位说明（SpaceShares、SlotRows、ConcurrencyOverlay） | 默认 | `slot-share-fixture.ts#withSlotShareLoad` · #/p/mist-tide/group?tab=board&mock-slot-shares=shared，展开 Bot 槽位，两个项目共用琥珀演示节点；#/spaces?mock-slot-shares=shared 的并发设置里数值相同。 | 已覆盖 |
| 项目份额与槽位说明（SpaceShares、SlotRows、ConcurrencyOverlay） | 加载 | `api.ts#api.spaces` · #/spaces?mock-slot-shares=shared，首次读取空间时显示占位。 | 已覆盖 |
| 项目份额与槽位说明（SpaceShares、SlotRows、ConcurrencyOverlay） | 空 | `api.ts#api.projects` · #/spaces，并发设置里溪桥资料库没有分配空间。 | 已覆盖 |
| 项目份额与槽位说明（SpaceShares、SlotRows、ConcurrencyOverlay） | 错误 | `coverage-requests.ts#coverageErrors.slotsError` · #/spaces?mock-scenario=slotsError，调整并发保存失败，说明和输入保留。 | 已覆盖 |
| 项目份额与槽位说明（SpaceShares、SlotRows、ConcurrencyOverlay） | 成功 | `api.ts#api.setSlots` · #/spaces，调整琥珀演示节点的槽位数并保存，项目槽位按新值重算。 | 已覆盖 |
| 项目份额与槽位说明（SpaceShares、SlotRows、ConcurrencyOverlay） | 禁用 | `data.ts#spaces` · #/spaces，灰岩演示节点离线，不上报份额。 | 已覆盖 |
| 项目份额与槽位说明（SpaceShares、SlotRows、ConcurrencyOverlay） | 长文本/多行内容 | `scenarios.ts#spacesLongText` · #/spaces?mock-scenario=spacesLongText，并发设置里长空间名换行。 | 已覆盖 |
| 项目份额与槽位说明（SpaceShares、SlotRows、ConcurrencyOverlay） | 数值极值 | `slot-share-fixture.ts#withSlotShareLoad` · #/p/mist-tide/group?tab=board&mock-slot-shares=full，槽位全满，雾汐在白砂演示节点的在用和当前可用是真实的 0。 | 已覆盖 |
| 项目份额与槽位说明（SpaceShares、SlotRows、ConcurrencyOverlay） | 无数据（未知） | `slot-share-fixture.ts#withoutSlotShares` · #/p/mist-tide/group?tab=board&mock-slot-shares=unknown，接口不返回份额字段，在用、当前可用和 Bot 份额显示「未知」。 | 已覆盖 |
| 额度窗口、账户、Bot 用量和解除限制（Quota、BotQuotaCard、EngineLimit） | 默认 | `quota.ts#projectQuota` · #/p/cadora/settings?tab=quota，切换时间窗；成员侧栏可看 Bot 额度。 | 已覆盖 |
| 额度窗口、账户、Bot 用量和解除限制（Quota、BotQuotaCard、EngineLimit） | 加载 | `quota.ts#botQuota` · #/p/cadora/settings?tab=members，打开 Bot 额度标签等待。 | 已覆盖 |
| 额度窗口、账户、Bot 用量和解除限制（Quota、BotQuotaCard、EngineLimit） | 空 | `quota.ts#projectQuota` · #/p/empty-repository/settings?tab=quota，无项目运行记录。 | 已覆盖 |
| 额度窗口、账户、Bot 用量和解除限制（Quota、BotQuotaCard、EngineLimit） | 错误 | `api.ts#api.resetQuota` · /?quota=retry#/p/mist-tide/settings?tab=quota，解除限制时 mock 模拟仍受限。 | 已覆盖 |
| 额度窗口、账户、Bot 用量和解除限制（Quota、BotQuotaCard、EngineLimit） | 成功 | `api.ts#api.resetQuota` · #/p/mist-tide/settings?tab=quota，使用额度解除入口。 | 已覆盖 |
| 额度窗口、账户、Bot 用量和解除限制（Quota、BotQuotaCard、EngineLimit） | 禁用 | `scenarios.ts#quotaDisabled` · #/spaces?mock-scenario=quotaDisabled，解除空间限额，操作执行期间按钮禁用。 | 已覆盖 |
| 额度窗口、账户、Bot 用量和解除限制（Quota、BotQuotaCard、EngineLimit） | 长文本/多行内容 | `data.ts#apiStops` · #/p/mist-tide/settings?tab=quota，展开限额原因及账户明细。 | 已覆盖 |
| 额度窗口、账户、Bot 用量和解除限制（Quota、BotQuotaCard、EngineLimit） | 数值极值 | `quota.ts#projectQuota` · #/p/mist-tide/settings?tab=quota，检查为零的计量与很大的 token 数。 | 已覆盖 |
| 额度窗口、账户、Bot 用量和解除限制（Quota、BotQuotaCard、EngineLimit） | 无数据（未知） | `quota.ts#projectQuota` · #/p/mist-tide/settings?tab=quota，未上报额度或窗口显示未知。 | 已覆盖 |
