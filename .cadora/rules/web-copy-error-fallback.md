---
domain: web/copy
roles: [design, dev, verify]
paths: ["web/src/components/layout/content-error.tsx", "web/src/lib/chunk-recovery.ts"]
assert: >-
  内容区错误兜底只有在分包（chunk）加载失败时渲染含「刷新」的文案和刷新按钮；其他运行时错误渲染「这页出错了」和「重试」，
  整个兜底区域文本不含「刷新」；单条消息或单张卡片渲染失败时只把该条替换为「这条消息无法显示」，其余消息和输入区保留
check: todo
---
# 错误兜底说真实原因

- 兜底只替换内容区，侧栏和导航照常可用。
- 错误文案写清原因和下一步，不只写「出错了」；技术细节收进默认收起的 `<details>`，可复制。
- 接口失败、断网走顶部轻提示，不进兜底页。
