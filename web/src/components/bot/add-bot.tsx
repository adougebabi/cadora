import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Segmented } from '@/components/common'
import { useAddBot, useTeam, useEngines, useSpaces } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { EngineChoice, Role } from '@/lib/types'

type BotRole = Exclude<Role, 'pm'>

/** The spaces of a project that report an engine as usable. */
export function engineSpaces(e: EngineChoice | undefined, projectSpaces: string[]) {
  return (e?.spaces ?? []).filter((s) => s.state !== 'missing' && (projectSpaces.length === 0 || projectSpaces.includes(s.id)))
}

/** Add a design, dev or verify bot to a project, on any engine the app knows (built-in, custom or plugin). */
export function AddBotSheet({ projectId, open, onOpenChange }: { projectId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const engines = useEngines()
  const spaces = useSpaces()
  const bots = useTeam(projectId)
  const add = useAddBot(projectId)
  const [role, setRole] = useState<BotRole>('dev')
  const [name, setName] = useState('')
  const [engine, setEngine] = useState('')
  const projectSpaces = (spaces.data ?? []).filter((s) => s.projects.includes(projectId)).map((s) => s.id)
  // Verification runs the project's recipe, so the script engine is the natural default there.
  const list = (engines.data ?? []).filter((e) => role === 'verify' || e.key !== 'script')
  const chosen = engine && list.some((e) => e.key === engine) ? engine : (list.find((e) => engineSpaces(e, projectSpaces).length > 0) ?? list[0])?.key ?? ''
  const defaultName = `${t(`role.${role}`)}-${(bots.data ?? []).filter((b) => b.role === role).length + 1}`

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form
          className="space-y-5 px-4 pt-5"
          onSubmit={(e) => {
            e.preventDefault()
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
          <div className="space-y-2">
            <p className="text-[13px] text-muted-foreground">{t('addBot.role')}</p>
            <Segmented<BotRole>
              label={t('addBot.role')}
              value={role}
              onChange={setRole}
              options={(['dev', 'design', 'verify'] as const).map((r) => ({ value: r, label: t(`role.${r}`) }))}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="bot-name" className="text-[13px] text-muted-foreground">{t('addBot.name')}</label>
            <input id="bot-name" maxLength={16} placeholder={defaultName} value={name} onChange={(e) => setName(e.target.value)} className="h-11 w-full rounded-lg border bg-card px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-[13px] text-muted-foreground">{t('addBot.engine')}</legend>
            <div className="grid gap-2">
              {list.map((e) => {
                const where = engineSpaces(e, projectSpaces)
                return (
                  <button
                    type="button"
                    key={e.key}
                    aria-pressed={chosen === e.key}
                    onClick={() => setEngine(e.key)}
                    className={cn('flex min-h-12 items-center gap-3 rounded-lg border px-3 py-2 text-left', chosen === e.key ? 'border-primary bg-primary/10' : 'hover:bg-accent', where.length === 0 && 'text-muted-foreground')}
                  >
                    <span className="flex-1 text-[15px]">{e.label}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {where.length ? t('onboard.engineOk', { spaces: where.map((s) => s.name).join('、') }) : t('engines.notFound')}
                    </span>
                  </button>
                )
              })}
            </div>
            <p className="text-xs text-muted-foreground">{t('addBot.customHint')}</p>
          </fieldset>
          <Button type="submit" size="touch" className="w-full" disabled={!chosen || add.isPending}>
            {t('addBot.add')}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}
