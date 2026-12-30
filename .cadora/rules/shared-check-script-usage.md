---
domain: test/check
roles: [pm, dev]
paths: ["web/scripts/", "scripts/"]
assert: "任务检查命令里调用共享检查脚本 web/scripts/check-*.mjs 时，第一个位置参数必须以 http:// 或 https:// 开头，或是 $BASE_URL_PREVIEW / $BASE_URL 变量；git 基线（如 origin/dev）只能作为脚本 --base 参数的值，不得出现在位置参数位置。"
check: "todo"
---
# 共享布局检查脚本的调用约定

共享检查脚本指 web/scripts/check-*.mjs 这类被多个任务共同调用的脚本（布局、token、组件约束等）。

## 断言

任务检查命令里调用 web/scripts/check-*.mjs 时，第一个位置参数必须以 http:// 或 https:// 开头，或是 $BASE_URL_PREVIEW / $BASE_URL 变量；git 基线（如 origin/dev）只能作为脚本 --base 参数的值。

## 怎么用

- pm：写任务检查命令时按上面的参数约定，不要自己拼 URL 或把 git ref 当位置参数。
- dev：改共享脚本时位置参数只接受 URL，git 基线一律走 --base，且不得破坏已有的 --base 调用方式。

## 检查

断言能测但检查还没写：需新建 scripts/check-shared-check-usage.sh，扫描任务检查命令里 web/scripts/check-*.mjs 的调用，位置参数必须是 http(s):// 开头或 $BASE_URL_PREVIEW/$BASE_URL，出现 origin/dev 之类 ref 位置参数即退出 1。
