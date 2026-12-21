---
domain: web/token
roles: [design, dev, verify]
assert: "除项目的设计 token 文件外，前端源码里不出现颜色字面量（#hex、rgb()/rgba()、hsl()、oklch() 色值）；主题颜色变量的取值只能引用 token"
check: "todo"
origin: [T-485, T-519]
---
# 颜色只走 token

- 每个语义只有一个色值，不另起第二套绿或蓝。
- 新增颜色先加 token（亮、暗两套都给），再引用。
- 项目把 token 文件和检查脚本写进自己的同名规则时，以项目的为准。
