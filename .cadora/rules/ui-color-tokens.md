---
roles: [pm, dev, verify, design]
paths: ["web/src", "web/scripts"]
---
# UI 颜色 token：唯一来源与色值表

颜色只有一处来源：`web/src/styles/tokens.css` 里的 `--ui-*` 变量。页面和组件不写死颜色字面量，旧主题颜色变量一律改成指向 `--ui-*` 的别名。

## 色值表

中性表面 4 层（暗色按 OKLCH 递推，每层亮度比上一层高 4–6 个百分点）：

| token | 亮色 | 暗色 | 用途 |
| --- | --- | --- | --- |
| `--ui-surface-1` | `#fafafa` | `oklch(0.17 0.01 253)` | 页面画布 |
| `--ui-surface-2` | `#ffffff` | `oklch(0.22 0.01 253)` | 主卡片、区块空状态 |
| `--ui-surface-3` | `#f3f4f6` | `oklch(0.27 0.01 253)` | 卡片内嵌区、浮层衬底 |
| `--ui-surface-4` | `#e9eaee` | `oklch(0.32 0.01 253)` | 次深表面、表格斑马纹、禁用态 |

文字 3 级（沿用 design/t-485）：`--ui-ink-1` `#19202c` / 暗色 `#f1f4fa`，`--ui-ink-2` `#455064` / `#ced5e1`，`--ui-ink-3` `#596376` / `#a5b0c1`。

边框与焦点：`--ui-border-card` `#e5e7eb99` / `#ffffff1f`，`--ui-border-control` `#737780` / `#858b97`，`--ui-border-primary` `#4f46e5` / `#a5b4fc`，`--ui-focus` `#4f46e5` / `#a5b4fc`，焦点环宽度 2px。

语义色，每个语义只有一个色值：

| token | 亮色 | 暗色 | 用途 |
| --- | --- | --- | --- |
| `--ui-primary` | `#4f46e5` | `#4f46e5` | 主操作、选中态 |
| `--ui-on-primary` | `#ffffff` | `#ffffff` | 主操作上的文字 |
| `--ui-running` | `#06b6d4` | `#06b6d4` | 只表示运行中 / 在线，不当通用状态色 |
| `--ui-success` | `#059669` | `#6ee7b7` | 通过、完成 |
| `--ui-warning` | `#f59e0b` | `#fcd34d` | 待确认、提醒 |
| `--ui-danger` | `#ef4444` | `#fca5a5` | 危险图形、失败 |
| `--ui-danger-text` | `#a8202a` | `#fca5a5` | 危险操作文字与边框 |

## 规则

- 语义色字面量（`#4f46e5`、`#06b6d4`、`#059669`、`#f59e0b`、`#ef4444`、`#a8202a` 及大小写变体）只允许出现在 `web/src/styles/tokens.css`。
- 不出现第二套绿：`#10b981` 这类值一律不用；状态色不只靠颜色，要配异形图标加文字。
- 旧主题颜色变量保留变量名，取值改成 `var(--ui-对应 token)`，不再写独立色值。
- `web/scripts/check-ui-tokens.mjs` 负责拦回归：在 tokens.css 之外新增语义色字面量、或旧颜色变量写成独立色值时退出码非 0。
- 暗色：至少 4 档表面，逐级变浅；`html` 上声明 `color-scheme: dark`，根节点背景取 `--ui-surface-1`。
- 颜色之外（圆角、间距、字号、控件高度）走 design/t-485 的 token 值表，不在本规则里另立一套。
