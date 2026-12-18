import { Button } from './ui/button'
import { useEngines } from '@/lib/queries'
import { instanceStatus, unavailable } from '@/lib/types'

export function InstanceOptions({ value, select }: { value: string; select: (id: string) => void }) {
  const engines = useEngines()
  const list = engines.data?.filter(e => e.instance)
  if (!list?.length) return null
  return (
    <fieldset className="min-w-0 basis-full space-y-1">
      <legend className="text-[13px] text-muted-foreground">API 引擎</legend>
      {list.map(e => (
        <Button type="button" size="touch" variant="ghost" key={e.key} disabled={unavailable(e)}
          aria-pressed={value === e.key} onClick={() => select(e.key)}
          className="h-auto min-h-11 w-full justify-between px-2 whitespace-normal aria-pressed:bg-primary/10 aria-pressed:text-primary-ink disabled:text-muted-foreground disabled:opacity-100">
          <span className="text-left [overflow-wrap:anywhere]">{e.label}</span>
          <span className={instanceStatus(e) === '额度受限' ? 'shrink-0 text-xs text-(color:--pill-warning-fg)' : 'max-w-1/2 truncate text-xs text-muted-foreground'}>{unavailable(e) ? instanceStatus(e) : e.instance?.model}</span>
        </Button>
      ))}
    </fieldset>
  )
}
