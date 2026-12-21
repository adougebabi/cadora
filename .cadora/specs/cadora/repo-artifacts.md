---
paths: ["internal/space/outputs.go", "internal/store/mergequeue.go"]
---
# 仓库不留任务产物

## artifacts/ 不进仓库

验收截图、设计原型、.patch 文件、检查脚本这类任务产物一律不提交进仓库，不管放在 `artifacts/`、`docs/screenshots/`、`docs/prototypes/` 还是别的目录。需要留证据的，作为任务附件上传，或者只留在服务器本地目录。e2e 脚本的截图输出目录用 `artifacts/<任务号>/`。

## .gitignore

仓库根目录的 .gitignore 必须包含 `artifacts/`、`docs/screenshots/`、`docs/prototypes/`。

## 合并检查拦产物

任务分支合进 dev 前检查改动路径：包含 `artifacts/` 下新增或修改的文件时，拒绝合并，列出被拦下的文件路径并说明原因（中文，写清为什么拦、该怎么办）。

- 只删除 `artifacts/` 下文件的改动要放行，否则清理 artifacts/ 的那次合并会被自己挡住。
- 被拦下的任务停在待处理并说明原因，不静默失败，也不自动重试合并。
- PM 审查与合并检查用同一份判断，不出现两套口径。

## 清理历史产物

清理已经进过仓库的产物，用一次新提交把 `artifacts/` 从索引移除（`git rm -r --cached artifacts/`），不改写已发布的 git 历史，也不物理删除本地文件。

## 不做的事

这条只约束仓库里的文件与合并检查，不改功能代码和界面。
