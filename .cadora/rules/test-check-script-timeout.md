---
domain: test/check
roles: [pm, verify]
assert: "每条验收检查命令里调用的每个脚本都带单脚本超时（默认 ≤3 分钟），超时即判该检查失败并打印是哪个脚本超时；任何检查命令不得整体挂到 10 分钟框架上限（≤6 分钟内自结束）。"
check: "todo"
---
# 检查命令必须有单脚本超时

## 断言

每条验收检查命令里调用的每个脚本都带单脚本超时（默认 ≤3 分钟），超时即判该检查失败并打印是哪个脚本超时；任何检查命令不得整体挂到 10 分钟框架上限（≤6 分钟内自结束）。

## 适用范围

PM 写的每条检查（`run`）里调用的脚本、通用检查与任务专属回归脚本。

## 怎么写

- 用 `timeout 180 node web/e2e/regression/t123-xxx.mjs "$BASE_URL"` 给每个脚本单独设上限，超时后打印脚本名再退出。
- 循环跑多个脚本时每个都单独包超时，并保留「任一失败即退出」（`|| exit 1`），不要用 `exit $?`。
- 脚本内部等待元素也要设上限，不要用无限重试或长 sleep 掩盖「等不到元素」。
- 通用检查（e2e-regression 等）同样按这个要求改。
- 相关规则：rule/check-writing、rule/check-self-verify、rule/test-regression-covers-change。
