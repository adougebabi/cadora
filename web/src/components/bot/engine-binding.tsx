import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Control, Field } from '@/components/patterns'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectValue } from '@/components/ui/select'
import { spaceEngineOptions } from '@/lib/bot-engine-binding'
import { useEngines, useSpaces, type useUpdateBot } from '@/lib/queries'
import type { Bot } from '@/lib/types'
import { toast } from 'sonner'

export function EngineBinding({ bot, update, onClose }: {
  bot: Bot
  update: ReturnType<typeof useUpdateBot>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const current = bot.engineBinding
    ? { spaceId: bot.engineBinding.spaceId, engineKey: bot.engineBinding.engineKey, engineLabel: bot.engineBinding.engineName }
    : { spaceId: bot.spaceId ?? '', engineKey: bot.engineKey ?? '', engineLabel: bot.engine }
  const spaces = useSpaces()
  const engines = useEngines()
  const allSpaces = spaces.data ?? []
  const allEngines = engines.data ?? []
  const projectSpaces = allSpaces.filter(space => space.projects.includes(bot.projectId) || space.id === current.spaceId)
  const bound = Boolean(current.spaceId && current.engineLabel)
  const [draft, setDraft] = useState<{ spaceId: string; engineKey: string; engineLabel: string }>()
  const selection = draft ?? current
  const selectedSpace = projectSpaces.find(space => space.id === selection.spaceId)
  const options = spaceEngineOptions(selectedSpace, allEngines, bot)
  const available = options.filter(option => !option.reason)
  const unavailable = options.filter(option => option.reason)
  const selected = options.find(option => option.engine.key === selection.engineKey)
  const changedSpace = selection.spaceId !== current.spaceId
  const dirty = changedSpace || selection.engineKey !== current.engineKey
  const canSave = dirty && selectedSpace?.state === 'online' && selected && !selected.reason && !bot.deleted
  const status = changedSpace && !selection.engineKey && bound
    ? available.some(option => option.engine.key === current.engineKey)
      ? '空间已切换，请重新选择引擎'
      : `原引擎 ${current.engineLabel} 在此空间不可用，请重新选择引擎`
    : ''
  const failed = spaces.isError || engines.isError
  const loading = spaces.isPending || engines.isPending
  const engineHint = !selection.spaceId ? '请先选择空间'
    : loading ? '正在读取引擎…'
    : failed && !engines.data ? '无法读取该空间的引擎'
    : !selectedSpace ? '原空间已移除，请重新选择空间'
    : selectedSpace.state !== 'online' ? '此空间当前不可用，请选择在线空间'
    : !options.length ? '此空间没有可选引擎'
    : !available.length ? '此空间没有可用引擎，可展开查看原因'
    : undefined

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-2">
      <h3 id={`${id}-title`} className="font-semibold">引擎绑定</h3>
      <div className="grid min-w-0 grid-cols-2 gap-x-2 sm:gap-x-3">
        <Select modal={false} value={selectedSpace?.id ?? null} disabled={!projectSpaces.length || bot.deleted || update.isPending}
          onValueChange={spaceId => {
            if (spaceId) setDraft(spaceId === current.spaceId ? undefined : { spaceId, engineKey: '', engineLabel: '' })
          }}>
          <Field id={`${id}-space`} label={<span className="sr-only">空间</span>} hint={!projectSpaces.length && !loading && !failed ? '此项目尚未接入空间' : undefined}>
            <Control kind="select" className="[--field-control-height:var(--ui-control-h-touch)]">
              <span className="shrink-0 text-xs text-muted-foreground" aria-hidden>空间</span>
              <SelectValue placeholder="选择空间">{selectedSpace?.name}</SelectValue>
            </Control>
          </Field>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {projectSpaces.map(space => (
                <SelectItem key={space.id} value={space.id} disabled={space.state !== 'online'} className="min-h-11">
                  {space.name}{space.state !== 'online' && `（${t(`spaceState.${space.state}`)}）`}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select modal={false} value={selected?.engine.key ?? null} disabled={!options.length || selectedSpace?.state !== 'online' || bot.deleted || update.isPending}
          onValueChange={engineKey => {
            const option = available.find(option => option.engine.key === engineKey)
            if (option) setDraft({ spaceId: selection.spaceId, engineKey: option.engine.key, engineLabel: option.engineLabel })
          }}>
          <Field id={`${id}-engine`} label={<span className="sr-only">引擎</span>} hint={engineHint} className="mt-0! content-start">
            <Control kind="select" className="[--field-control-height:var(--ui-control-h-touch)]">
              <span className="shrink-0 text-xs text-muted-foreground" aria-hidden>引擎</span>
              <SelectValue placeholder="选择引擎">{selected?.engine.label ?? (!dirty ? current.engineLabel || undefined : undefined)}</SelectValue>
            </Control>
          </Field>
          <SelectContent align="end" alignItemWithTrigger={false} className="w-[max(var(--anchor-width),18rem)] max-w-(--available-width) min-w-0">
            {available.length > 0 && <SelectGroup>
              <SelectLabel>可用引擎</SelectLabel>
              {available.map(({ engine }) => <SelectItem key={engine.key} value={engine.key} className="min-h-11">
                <span className="whitespace-normal wrap-anywhere">{engine.label}</span>
              </SelectItem>)}
            </SelectGroup>}
            {available.length > 0 && unavailable.length > 0 && <SelectSeparator className="mx-2" />}
            {unavailable.length > 0 && <SelectGroup>
              <SelectLabel>暂不可用</SelectLabel>
              {unavailable.map(({ engine, reason, limit }) => (
                <SelectItem key={engine.key} value={engine.key} label={engine.label} disabled className="min-h-11 data-disabled:opacity-100">
                  <span className="grid min-w-0 gap-0.5 whitespace-normal wrap-anywhere">
                    <span>{engine.label}</span>
                    <span className="text-xs text-muted-foreground">{limit && `${limit} · `}{reason}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>}
          </SelectContent>
        </Select>
      </div>
      {(status || selected?.reason || failed) && (
        <div role="status" className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-[13px]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-hidden />
          <span>{status || (selected?.reason ? `${selected.limit ? selected.limit + ' · ' : ''}${selected.reason}` : '读取空间或引擎失败，请稍后重试')}</span>
        </div>
      )}
      {(selected?.limit || bot.role === 'pm') && (
        <div className="flex flex-wrap gap-x-3">
          {selected?.limit && <Link to="/spaces" onClick={onClose} className="inline-flex min-h-11 items-center font-medium text-primary-ink">查看空间引擎</Link>}
          {bot.role === 'pm' && <Link to="/settings" search={{ section: 'engines' }} onClick={onClose} className="inline-flex min-h-11 items-center font-medium text-primary-ink">{t('bot.addApiEngine')}</Link>}
        </div>
      )}
      {dirty && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="md" variant="ghost" disabled={update.isPending} onClick={() => setDraft(undefined)}>取消更改</Button>
          <Button variant="primary" size="md" disabled={!canSave || update.isPending} onClick={() => {
            if (!canSave) return
            update.mutate({ id: bot.id, patch: { engineKey: selection.engineKey, engineSpaceId: selection.spaceId } }, {
              onSuccess: () => { setDraft(undefined); toast.success(t('settings.saved')) },
              onError: error => toast.error(error.message),
            })
          }}>保存绑定</Button>
        </div>
      )}
    </section>
  )
}
