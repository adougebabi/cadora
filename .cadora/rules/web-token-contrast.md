---
domain: web/token
roles: [design, dev, verify]
paths: ["web/src/styles/", "web/src/"]
assert: >-
  亮色和暗色主题下分别测量：所有可见文字（含辅助文字、状态文字、占位符）与其实际背景的对比度 ≥ 4.5:1；
  输入框边框、开关轨道、图标按钮边界、焦点环与相邻背景的对比度 ≥ 3:1
check: node --test --test-name-pattern=web-token-contrast web/e2e/layout-invariants.test.mjs
origin: [T-485]
---
# 文字对比 ≥ 4.5:1，控件边界 ≥ 3:1

- 两套主题分别取值，不用一个半透明灰同时应付亮暗两种底色。
- 禁用态文字不在本条范围内。
- 不满足时改 tokens.css 里的取值，不在组件里局部覆盖颜色。
