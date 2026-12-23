---
domain: web/component
roles: [pm, dev]
paths: ["web/src/index.css"]
assert: "web/src/index.css 里不出现只服务于单个组件的类选择器；组件样式写在组件自己的样式文件里，全局样式表只留主题变量、全局基类和跨组件通用规则。"
judgment: "CI 的 Web static rules 已能自动拦下这类改动，这条规则的作用是把它写进规范，并要求 PM 在任务 brief 里提前提醒开发 bot 本地先跑静态规则与 type-check / build / demo build。"
---
# 组件样式不写进全局样式表

适用范围：web/src/index.css 等全局样式文件。

断言：web/src/index.css 里不出现只服务于单个组件的类选择器；组件样式写在组件自己的样式文件里，全局样式表只留主题变量、全局基类和跨组件通用规则。

检查方式（judgment）：CI 的 Web static rules（css-boundaries）已能自动拦下这类改动；PM 派工时在 brief 里提前写明「推送前在本地跑通 Web 静态规则、type-check、build、demo build」，不要等 CI 报错再回来改一轮。
