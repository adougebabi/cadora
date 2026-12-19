# 通用按钮

从 `@/components/ui/button` 导入 `Button`。新调用显式选用 `variant` 和 `size`，宽度随按钮内容自适应。

```tsx
import { Button } from '@/components/ui/button'

<Button variant="primary" size="md" type="submit" loading={isSaving}>
  保存设置
</Button>
<Button variant="secondary" onClick={showDetails}>查看详情</Button>
<Button variant="ghost" size="sm" onClick={openTrace}>查看 Trace 日志</Button>
<Button variant="danger" size="md" onClick={confirmRemoval}>删除空间</Button>
```

示例中的 Secondary 省略 `size` 时使用 `md`。提交期间保持原文案，`loading` 会显示进度指示、设置 `aria-busy` 并阻止重复操作。用 `disabled` 表示当前不可执行的操作。图标按钮用 `iconOnly` 并提供 `aria-label`。

在 mock 预览里可以对照四种变体和交互状态。

- 看板 `/#/p/cadora/group?tab=board&buttonPreview=1`
- 任务详情 `/#/p/cadora/task/T-91048?buttonPreview=1`
- 空间 `/#/spaces?buttonPreview=1`
