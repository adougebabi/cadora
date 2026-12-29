---
domain: test/check
roles: [pm, verify]
paths: ["web/e2e"]
assert: "任务检查命令引用 web/e2e/regression 下的脚本时，命令行里出现 \"$BASE_URL\"、使用 \"|| exit 1\" 形式的失败传播，且被执行的脚本路径全部匹配 web/e2e/regression/t<任务号>-*.mjs。"
check: "scripts/check-task-checks.sh {target}（待建：校验任务检查命令的预览地址参数、失败传播与专属脚本路径）"
origin: [T-705, T-703]
---
# 机器检查怎么写（PM）

PM 写的任务检查满足：引用 web/e2e/regression 下的脚本时命令里必须带预览地址参数（"$BASE_URL"）并逐个执行、任一失败即退出（用 `|| exit 1`，不写 `exit $?`）；任务专属用例只写在以 t<任务号>- 开头的独立脚本里，不写进共享的 web/e2e/layout-invariants.test.mjs；通用 e2e-regression 报出的基线已失败脚本不计为本次改动的失败证据。

机器检查：见 check 字段（待建），由它校验检查命令本身是否符合上面的三条写法。
