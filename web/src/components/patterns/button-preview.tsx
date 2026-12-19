import { useState } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Chip } from './labels'
import './button-preview.css'

const examples = {
  primary: { title: 'Primary 主操作', label: '新建任务', size: 'md', usage: '用于页面的主要操作，例如创建任务。' },
  secondary: { title: 'Secondary 次操作', label: '重新指派', size: 'md', usage: '用于重新指派、查看详情等辅助操作。' },
  ghost: { title: 'Ghost 轻量操作', label: '查看 Trace 日志', size: 'sm', usage: '用于卡片内的文字或图标操作，例如打开日志。' },
  danger: { title: 'Danger 危险操作', label: '删除空间', size: 'md', usage: '用于删除空间等危险操作，正式操作保留原有确认流程。' },
} as const

type Variant = keyof typeof examples

type PreviewProps = { variants: readonly Variant[]; className?: string }

export function ButtonPreview(props: PreviewProps) {
  const show = useRouterState({
    select: ({ location }) => new URLSearchParams(location.searchStr).get('buttonPreview') === '1',
  })
  return show ? <ButtonStateExamples {...props} /> : null
}

function ButtonStateExamples({ variants, className }: PreviewProps) {
  const [lastAction, setLastAction] = useState('')
  const [showCompact, setShowCompact] = useState(false)

  return (
    <section aria-label="T-592 按钮原型" className={cn('space-y-3 border-t border-(--ui-border-card) py-3', className)}>
      <h2 className="text-sm font-semibold">按钮状态</h2>
      <p className="text-xs text-muted-foreground">桌面 md 40px、sm 32px，手机及触屏 44px。按钮随文案变宽。按 Tab 查看 2px 焦点环。</p>
      {variants.includes('ghost') && (
        <div className="flex flex-wrap items-center gap-2">
          <Chip pressed={showCompact} onPressedChange={setShowCompact}>仅看紧凑尺寸</Chip>
          <span className="text-xs text-muted-foreground">筛选 Chip 保留选中状态。Ghost 执行动作。</span>
        </div>
      )}
      {variants.filter(variant => !showCompact || examples[variant].size === 'sm').map(variant => {
        const { title, label, size, usage } = examples[variant]
        return (
          <div key={variant} className="space-y-2">
            <h3 className="text-sm font-semibold">{title} <span className="font-normal text-muted-foreground">· {size}</span></h3>
            <p className="text-xs text-muted-foreground">{usage}</p>
            <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              <li className="flex flex-col items-start gap-1">
                默认 Default
                <Button type="button" variant={variant} size={variant === 'secondary' ? undefined : size} onClick={() => setLastAction(label)}>{label}</Button>
              </li>
              <li className="flex flex-col items-start gap-1">
                悬停 Hover
                <span data-button-variant={variant} data-button-size={size} data-button-preview-state="hover">{label}</span>
              </li>
              <li className="flex flex-col items-start gap-1">
                按下 Active
                <span data-button-variant={variant} data-button-size={size} data-button-preview-state="active">{label}</span>
              </li>
              <li className="flex flex-col items-start gap-1">
                禁用 Disabled
                <Button type="button" variant={variant} size={size} disabled>{label}</Button>
              </li>
              {variant === 'primary' && (
                <li className="flex flex-col items-start gap-1">
                  加载 Loading
                  <Button type="button" variant={variant} size={size} loading>{label}</Button>
                </li>
              )}
            </ul>
          </div>
        )
      })}
      <p role="status" className="text-xs text-muted-foreground">
        {lastAction ? `已试按「${lastAction}」。原型未提交任何操作。` : '点击默认示例可试按。'}
      </p>
    </section>
  )
}
