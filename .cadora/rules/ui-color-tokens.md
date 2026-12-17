---
roles: [pm, dev, design, verify]
paths: ["web/src/"]
---
# UI 颜色 token：唯一来源与色值表

用户 2025-12-17 直接给定。下面这份是**颜色**的唯一来源，组件里不允许写字面色值。

## 适用范围

所有前端界面（PC、手机、暗色）用到的颜色。头像绘制里的角色色也算，走 `--hair-*` / `--bg-avatar-*`。

## 一、表面与中性色（4 层台阶）

整套界面只用这 4 层表面明度，不得再出现第五种灰底。

| Token | 亮色 | 暗色 | 用途 |
| --- | --- | --- | --- |
| `--bg-canvas` | `#FAFAFA` | `oklch(0.17 0.01 253)` | 页面底层画布（聊天流主背景、侧栏底层） |
| `--bg-surface` | `#FFFFFF` | `oklch(0.22 0.01 253)` | 独立卡片、确认/方案/调查卡、输入框、微胶囊（浮层优先用它） |
| `--bg-subtle` | `#F3F4F6` | `oklch(0.27 0.01 253)` | 普通 Bot 聊天气泡、次级浅灰信息条、普通折叠胶囊 |
| `--bg-user-bubble` | `#EEF2FF` | `rgba(79, 70, 229, 0.18)` | 用户右侧发言气泡 |
| `--border-default` | `rgba(226, 232, 240, 0.85)` | `rgba(255, 255, 255, 0.12)` | 卡片外框、微胶囊描边 |
| `--text-primary` | `#0F172A` | `#F1F4FA` | 标题、正文主文字、任务编号 |
| `--text-secondary` | `#475569` | `#CED5E1` | 副标题、说明文案、引用正文 |
| `--text-muted` | `#94A3B8` | `#A5B0C1` | 时间戳、日志路径、元数据 |

规则：

- 页面层次只靠这 4 层表面拉开；卡片浮在画布上用 `--bg-surface`，普通气泡和浅灰信息条用 `--bg-subtle`。
- 浮层（Popover / Dialog / Sheet / Toast）用 `--bg-surface`。
- 暗色下三档表面沿用 t-485 的 OKLCH，亮度 17% → 22% → 27%，每层相差 5 个百分点。

## 二、品牌主色与状态语义色

每个状态色都是「主色 + 浅底 + 深字」三件套同时出现：浅底做背景，主色做图标和圆点，深字做文字。不允许只拿主色当文字色。

| 语义 | 主色 | 浅色底 | 深字 | 暗色浅底 | 暗色深字 | 适用场景 |
| --- | --- | --- | --- | --- | --- | --- |
| 主操作 / 链接 | `--color-primary` `#4F46E5` | `--color-primary-soft` `#EEF2FF` | `--color-primary-text` `#4338CA` | `rgba(79, 70, 229, 0.18)` | `#A5B4FC` | 主按钮、任务微胶囊圆点、链接 |
| 主操作悬停 | `--color-primary-hover` `#4338CA` | | | | | 主按钮悬停/按下 |
| 成功 / 已恢复 | `--color-success` `#10B981` | `--color-success-soft` `#ECFDF5` | `--color-success-text` `#047857` | `rgba(16, 185, 129, 0.16)` | `#6EE7B7` | 原地收敛态绿条、已合并成功通知 |
| 警告 / 待确认 | `--color-warning` `#F59E0B` | `--color-warning-soft` `#FFFBEB` | `--color-warning-text` `#B45309` | `rgba(245, 158, 11, 0.16)` | `#FCD34D` | 额度受限、未验证提示、外部直推 dev、含异常的折叠胶囊点 |
| 危险 / 打回 | `--color-danger` `#EF4444` | `--color-danger-soft` `#FEF2F2` | `--color-danger-text` `#B91C1C` | `rgba(239, 68, 68, 0.16)` | `#FCA5A5` | 严重报错、打回修改、强破坏操作 |

暗色下这些语义色只用于强调点、描边、图标和小色块，不用于小字号正文；正文一律用 `--text-*`。

## 三、头像与角色色板

发色和圆底色成对绑定，禁止单独改其中一项。角色按 bot 的职能判定，同一职能的不同 bot 用同一组色。

| 角色 | 发色 `--hair-*` | 圆底 `--bg-avatar-*` |
| --- | --- | --- |
| PM（需求统筹） | `--hair-pm` `#583B73` | `--bg-avatar-pm` `#F3EFF7` |
| 开发（Codex / Claude） | `--hair-dev` `#283E6B` | `--bg-avatar-dev` `#EBF2FA` |
| 验收 / QA | `--hair-qa` `#2A5243` | `--bg-avatar-qa` `#EBF5F0` |
| 设计 / Design | `--hair-design` `#853957` | `--bg-avatar-design` `#FAF0F4` |
| 运维 / 方案师 | `--hair-ops` `#6B4732` | `--bg-avatar-ops` `#FAF3EB` |
| 云端 / API 池 | `--hair-cloud` `#4A6583` | `--bg-avatar-cloud` `#EFF4F7` |

固定描边与脸模色：`--avatar-stroke` `#2D2638`（所有头像描边基准线）、`--avatar-skin` `#FFF1E8`（固定脸模肤色）、`--avatar-blush` `#FFB3BA`（腮红）。

## 四、与既有 token 表的关系

- 本表只管**颜色**。圆角、卡片内边距、卡片宽度三档、按钮高度三档、字号三级、间距档仍以 `.cadora/design/t-485.md` 的值表为准，本次不动。
- 旧的颜色类 token（`--ui-surface-1/2/3`、`--ui-ink-1/2/3`、`--ui-border-card`、`--ui-danger`）不再写字面值：保留名字、值改成 `var()` 指向本表对应的新 token，让存量引用一处生效，不出现两套色值。
- `--ui-running`（cyan `#06b6d4`）不再作为状态色使用：在线/运行中改用 `--color-primary`；确需与普通主色区分时用 `--color-success`。
- 颜色 token 只定义在 `web/src/styles/tokens.css`；组件样式里除本表 token 外不写字面色值。

## 五、验收口径

- 组件与页面样式里除本表 token 外不出现字面色值（头像 SVG 内部也走 `--avatar-stroke` / `--avatar-skin` / `--avatar-blush`）。
- 旧的 `--ui-surface-*`、`--ui-ink-*`、`--ui-border-card`、`--ui-danger` 只出现 `var()` 引用，不出现字面值。
- 暗色下三档表面层级仍逐级相差 5 个百分点 OKLCH 亮度。
- PC 和手机两种宽度下都要能看到颜色分层：画布 / 卡片 / 气泡 / 用户气泡四层能分辨，元信息文字比正文明显更浅。
