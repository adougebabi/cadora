import { instanceStatus } from '@/lib/types'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Segmented } from '@/components/common'
import { useAddBot, useTeam, useEngines, useSpaces } from '@/lib/queries'
import { Link } from '@tanstack/react-router'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { apiReady, unavailable } from '@/lib/types'
import type { EngineChoice, Role } from '@/lib/types'

export function EngineSelect({ list, value, change, close, disabled, current, spaces }: {
  list: EngineChoice[]; value: string; change: (key: string) => void; close: () => void
  disabled?: boolean; current?: string; spaces: string[]
}) {
  const selected = list.find(e => e.key === value)
  return (
    <div className="space-y-1">
      <Select value={value || null} disabled={disabled || !list.length} onValueChange={key => key && change(key)}>
        <SelectTrigger aria-label="引擎" className="w-full text-[15px] data-[size=default]:h-11">
          <SelectValue placeholder={current || '选择引擎'}>{selected?.label || current}</SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} side="top">
          {list.map(e => (
            <SelectItem key={e.key} value={e.key} disabled={unavailable(e)} className="min-h-11 text-[15px]">
              {e.label}
              <span className="ml-2 text-xs text-muted-foreground">
                {e.instance ? instanceStatus(e) : e.key === 'api' ? unavailable(e) ? '未配置' : '已配置' : engineSpaces(e, spaces).length ? '空间可用' : '空间未检测到'}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {list.some(e => e.key === 'api' && unavailable(e)) && <div className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
        API 引擎尚未配置
        <Link to="/settings" search={{ section: 'engines' }} onClick={close} className="inline-flex min-h-11 items-center font-medium text-primary">去设置</Link>
      </div>}
      {selected?.api && apiReady(selected.api) && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{selected.api.model}</p>}
    </div>
  )
}

/** The spaces of a project that report an engine as usable. */
export function engineSpaces(e: EngineChoice | undefined, projectSpaces: string[]) {
  return (e?.spaces ?? []).filter((s) => s.state !== 'missing' && (projectSpaces.length === 0 || projectSpaces.includes(s.id)))
}

/** Add a bot to a project, on any engine the app knows (built-in, custom or plugin). */
export function AddBotSheet({ projectId, open, onOpenChange }: { projectId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const engines = useEngines()
  const spaces = useSpaces()
  const bots = useTeam(projectId)
  const add = useAddBot(projectId)
  const [role, setRole] = useState<Role>('dev')
  const [name, setName] = useState('')
  const [engine, setEngine] = useState('')
  const projectSpaces = (spaces.data ?? []).filter((s) => s.projects.includes(projectId)).map((s) => s.id)
  const list = engines.data ?? []
  const available = list.filter(e => !unavailable(e))
  const chosen = engine || (available.find(e => engineSpaces(e, projectSpaces).length > 0) ?? available[0])?.key || ''
  const allowed = list.some(e => e.key === chosen && !unavailable(e))
  const defaultName = `${t(`role.${role}`)}-${(bots.data ?? []).filter((b) => b.role === role).length + 1}`

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form
          className="space-y-5 px-4 pt-5"
          onSubmit={(e) => {
            e.preventDefault()
            if (!allowed) return
            const n = name.trim() || defaultName
            add.mutate(
              { role, name: n, engine: chosen },
              {
                onSuccess: (b) => {
                  toast.success(t('addBot.added', { name: b.name }))
                  setName('')
                  onOpenChange(false)
                },
                onError: (err) => toast.error(err.message),
              },
            )
          }}
        >
          <div>
            <SheetTitle className="text-[17px] font-semibold">{t('addBot.title')}</SheetTitle>
            <SheetDescription className="text-[13px]">{t('addBot.engineHint')}</SheetDescription>
          </div>
          <div className="grid gap-1.5 [&_button]:h-11 [&_button]:flex-1">
            <p className="text-[13px] text-muted-foreground">{t('addBot.role')}</p>
            <Segmented<Role>
              label={t('addBot.role')}
              value={role}
              onChange={setRole}
              options={(['dev', 'design', 'plan', 'verify', 'pm'] as const).map((r) => ({ value: r, label: t(`role.${r}`) }))}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="bot-name" className="text-[13px] text-muted-foreground">{t('addBot.name')}</label>
            <input id="bot-name" maxLength={16} placeholder={defaultName} value={name} onChange={(e) => setName(e.target.value)} className="h-11 w-full rounded-lg border bg-card px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-[13px] text-muted-foreground">{t('addBot.engine')}</legend>
            <EngineSelect list={list} value={chosen} change={setEngine} spaces={projectSpaces} close={() => onOpenChange(false)} />
          </fieldset>
          <Button type="submit" size="touch" className="w-full" disabled={!allowed || add.isPending}>
            {t('addBot.add')}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}
