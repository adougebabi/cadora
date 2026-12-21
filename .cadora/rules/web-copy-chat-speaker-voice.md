---
domain: web/copy
roles: [design, dev, verify]
paths: ["web/src/components/chat/", "internal/store/voice.go", "internal/store/status_update.go", "internal/store/pm_format.go"]
assert: >-
  群聊里的每条动态都有发言人（执行该动作的 bot 或用户本人的头像和名字），正文是该发言人第一人称的一句话；
  居中灰色分隔条只用于日期
judgment: >-
  「是否读成一段自然对话」无法机器判断。验收时由 verify 挑一个任务，从派工、开发、合并到验收在群聊里通读一遍：
  每条动态有发言人、交接用 @、等待与阻塞说明了原因和恢复条件、长内容收进「展开详情」、没有居中日志条，即通过
---
# 群聊气泡由发言人第一人称说

- 交接用 @：PM 派工 @ 开发 bot，开发完成 @ 验收 bot，验收不通过 @ 回原开发 bot。
- 用户在界面上的操作（重试、批准、改派、暂停）显示为用户自己的气泡，靠右，自然语言描述，不显示自己的名字。
- 等待与阻塞说明原因和预计恢复时间；没有明确时间就写可查依据，不猜。
- 失败原因、日志、PR 报错放进「展开详情」，正文只留一句。
- 卡片本身的文案不用「我」，见 web-copy-card-no-first-person。
