import { useRender } from '@base-ui/react/use-render'
import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import './directory.css'

/**
 * Cadora Iris 内容区：PC 上是画布中间的一张内容卡，手机上直接铺在画布上。项目知识、自动化等
 * 「目录 + 行」页面共用，内容自带的分区在卡里平铺，不卡套卡。
 */
export function ContentPanel({ render, ...props }: useRender.ComponentProps<'div'>) {
  return useRender({ defaultTagName: 'div', render, props: { ...props, 'data-content-panel': '' } })
}

/** 分区标题：16px 标题 + 右侧计数或文字操作。 */
export function PanelSection({ title, end, children, ...props }: Omit<React.ComponentProps<'section'>, 'title'> & {
  title: ReactNode
  end?: ReactNode
}) {
  return (
    <section data-panel-section="" {...props}>
      <div data-panel-section-header="">
        <h2>{title}</h2>
        {end}
      </div>
      {children}
    </section>
  )
}

type DirectoryRowProps = useRender.ComponentProps<'button'> & {
  icon: ReactNode
  title: ReactNode
  detail?: ReactNode
  end?: ReactNode
  /** Rows without a destination (system tasks) drop the chevron and the press state. */
  static?: boolean
}

/** 目录行：36px 图标底 + 标题 / 说明 + 右侧状态 + 箭头，分隔线从文字起。 */
export function DirectoryRow({ icon, title, detail, end, static: still, render, ...props }: DirectoryRowProps) {
  return useRender({
    defaultTagName: still ? 'div' as 'button' : 'button',
    render,
    props: {
      type: still || render ? undefined : 'button',
      ...props,
      'data-directory-row': '',
      'data-static': still || undefined,
      children: (
        <>
          {icon != null && <span data-directory-row-icon="" aria-hidden>{icon}</span>}
          <span data-directory-row-body="">
            <span data-directory-row-copy="">
              <span data-directory-row-title="">{title}</span>
              {detail != null && <span data-directory-row-detail="">{detail}</span>}
            </span>
            {end != null && <span data-directory-row-end="">{end}</span>}
            {!still && <ChevronRight data-directory-row-chevron="" aria-hidden />}
          </span>
        </>
      ),
    },
  })
}
