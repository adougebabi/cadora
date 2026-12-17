import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Cpu, Server, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Action, Card, Control, Field, Inset } from '@/components/patterns'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectValue } from '@/components/ui/select'
import { spaceEngineOptions } from '@/lib/bot-engine-binding'
import { useEngines, useSpaces } from '@/lib/queries'
import type { Bot } from '@/lib/types'
import { useUpdateBot } from '@/lib/queries'
import { toast } from 'sonner'

export function EngineBinding({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const { t } = useTranslation()
  const id = useId()
  const current = bot.engineBinding
    ? { spaceId: bot.engineBinding.spaceId, engineKey: bot.engineBinding.engineKey, engineLabel: bot.engineBinding.engineName }
    : { spaceId: bot.spaceId ?? '', engineKey: bot.engineKey ?? '', engineLabel: bot.engine }
  const update = useUpdateBot()
  const spaces = useSpaces()
  const engines = useEngines()
  const allSpaces = spaces.data ?? []
  const allEngines = engines.data ?? []
  const projectSpaces = allSpaces.filter(space => space.projects.includes(bot.projectId) || space.id === current.spaceId)
  const currentSpace = allSpaces.find(space => space.id === current.spaceId)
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
    <Card as="section" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="text-[15px] font-semibold text-foreground">引擎绑定</h3>
      <Inset aria-live="polite">
        <dl className="grid gap-1">
          <dt className="text-xs text-muted-foreground">当前绑定</dt>
          <dd className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-foreground">
            {bound ? <>
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Server className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                {currentSpace?.name ?? (failed && !spaces.data ? '空间名称暂不可读' : spaces.data ? '空间已移除' : '正在读取空间…')}
              </span>
              <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Cpu className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 wrap-anywhere">{current.engineLabel}</span>
              </span>
            </> : '未绑定空间与引擎'}
          </dd>
        </dl>
      </Inset>
      <div className="grid gap-x-3 gap-y-3 md:grid-cols-2">
        <Select modal={false} value={selectedSpace?.id ?? null} disabled={!projectSpaces.length || bot.deleted}
          onValueChange={spaceId => {
            if (spaceId) setDraft(spaceId === current.spaceId ? undefined : { spaceId, engineKey: '', engineLabel: '' })
          }}>
          <Field id={`${id}-space`} label="空间" hint={!projectSpaces.length && !loading && !failed ? '此项目尚未接入空间' : undefined}>
            <Control kind="select">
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
        <Select modal={false} value={selected?.engine.key ?? null} disabled={!options.length || selectedSpace?.state !== 'online' || bot.deleted}
          onValueChange={engineKey => {
            const option = available.find(option => option.engine.key === engineKey)
            if (option) setDraft({ spaceId: selection.spaceId, engineKey: option.engine.key, engineLabel: option.engineLabel })
          }}>
          <Field id={`${id}-engine`} label="引擎" hint={engineHint} className="mt-0! content-start">
            <Control kind="select">
              <SelectValue placeholder="选择引擎">{selected?.engine.label}</SelectValue>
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
          <Action variant="ghost" onClick={() => setDraft(undefined)}>取消更改</Action>
          <Action variant="primary" disabled={!canSave || update.isPending} busy={update.isPending} onClick={() => {
            if (!canSave) return
            update.mutate({ id: bot.id, patch: { engineKey: selection.engineKey, engineSpaceId: selection.spaceId } }, {
              onSuccess: () => { setDraft(undefined); toast.success(t('settings.saved')) },
              onError: error => toast.error(error.message),
            })
          }}>保存绑定</Action>
        </div>
      )}
    </Card>
  )
}
