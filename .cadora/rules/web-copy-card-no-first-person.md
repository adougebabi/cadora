---
domain: web/copy
roles: [design, dev, verify]
paths: ["web/src/components/chat/", "web/src/components/task/", "web/src/components/design/"]
assert: >-
  聊天卡片（ChatCard 及派工、开发、验收、设计、额度受限、决策、待确认合并卡）的组件自有文案——标题、状态行、进度行、说明、页脚、按钮——
  不含字符「我」；引用的用户原文和消息正文不在检查范围
check: todo
origin: [T-329, T-371, T-373, T-383]
---
# 卡片文案用中性陈述，不用「我」

- 写成「正在验收 T-247」「已提交 4 个文件变更」「已自动退回至 Codex Bot 重新修复（第 1 次打回）」「仅暂停 gemini bot，同引擎其他 Bot 照常派工」。
- 空态、失败态、收起态的文案同样检查。
- PC 与手机同一张卡共用文案，一起改。
