---
domain: ops/release
roles: [pm, dev]
paths: ["internal/store/runs.go", "internal/space/"]
assert: "任何改动空间端能力清单（capabilities）的提交，都必须在同一次改动里把 internal/store/runs.go 的 SpaceRevision 加 1，否则防漏升测试会失败并指出漏升。"
judgment: "机器判断不了「这次改动是否属于空间能力清单变更」这个语义归属：能力散落在 internal/space/、preview_scripts.go、verify.go 等多处。该判断由 T-888 交付的防漏升测试（能力清单增减时强制要求 SpaceRevision 加 1）加 PM 建任务时逐条核对承担；能力清单结构稳定后再收敛成脚本。"
origin: [T-888]
---
# 规则：空间能力变更必须同步提升空间版本号

## 断言

任何改动空间端能力清单（capabilities）的提交，都必须在同一次改动里把 `internal/store/runs.go` 的 `SpaceRevision` 加 1，否则防漏升测试会失败并指出漏升。

## 适用范围

- `internal/store/runs.go`（`SpaceRevision` 定义）
- `internal/space/`（空间端能力、协议）
- `preview_scripts.go`、`verify.go` 等随空间协议分发的文件

## 怎么保证

- T-888 把版本升到 13，并加了防漏升测试：能力清单增减而 `SpaceRevision` 没跟着加 1 时，测试失败并提示要升版本号。
- PM 建任务时：任务要改空间端能力清单（新增/删除 capability、升级空间协议、给空间端加行为），brief 里必须写明「本次要同步把 SpaceRevision 加 1」。
- 空间为什么没自动更新：比对空间自报版本号与服务端 `SpaceRevision`，相等即漏升。
