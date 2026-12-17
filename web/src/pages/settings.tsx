import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { useSystemReducedMotion } from '@/components/bot/use-portrait-motion'
import { Portrait } from '@/components/bot/avatar'
import { memberAvatarMood, moods, presets, roleIndex, useBotLook, type AvatarMood } from '@/components/bot/avatar-presets'
import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { useIsDesktop } from '@/lib/use-desktop'
import { ApiEngines } from '@/components/api-engines'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ChevronLeft, ChevronRight, Server, Cpu, Plus, Terminal } from 'lucide-react'
import { QueryView, Section } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Action, ActionRow, Card, Control, Field, ListRow, Segmented, SwitchField } from '@/components/patterns'
import { fitFormPopup } from '@/components/ui/form-popup'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useAllBots, useApiEngines, useDeleteEngine, useEngines, useProjects, useProvider, useSaveAssist, useSaveEngine } from '@/lib/queries'
import { useUi, type Theme } from '@/store/ui'
import type { CustomEngine, EngineChoice } from '@/lib/types'

const avatarStateLabels: Partial<Record<AvatarMood, string>> = { stuck: '受阻', offline: '休眠' }

const avatarStates = [
  ['idle', '轻轻呼吸、微微晃，每隔 4–5 秒眨一次眼'],
  ['working', '跟着节奏左右摆头，摆到一侧时眯一下眼'],
  ['thinking', '抬眼往上看，头从下巴处慢慢左右摆'],
  ['waiting', '轻轻歪向右侧，右眼略睁大'],
  ['stuck', '叉叉眼、波浪嘴，头顶绕着晕眩圈'],
  ['quota', '半睁着眼往下沉，时不时打个盹'],
  ['done', '弯眼张嘴笑，隔一会儿轻跳，星光一直闪'],
  ['offline', '闭眼慢慢呼吸，偶尔闪过几点微光'],
] as const satisfies ReadonlyArray<readonly [AvatarMood, string]>

function AvatarPreferences() {
  const [selected, select] = useState<AvatarMood>()
  const { data: bots } = useAllBots()
  const bot = bots?.find(bot => bot.role === 'pm' && !bot.deleted && bot.enabled)
  const base = bot ? roleIndex(bot) : 0
  const look = useBotLook(bot) ?? presets[base]
  const system = useSystemReducedMotion()
  const reduced = useUi(s => s.reduceAvatarMotion) || system
  const setReduced = useUi(s => s.setReduceAvatarMotion)
  const mood = selected ?? (bot ? memberAvatarMood(bot) : 'working')
  const description = avatarStates.find(([state]) => state === mood)?.[1]
  return (
    <Section title="头像动效">
      <Card className="@container">
        <div className="flex min-h-40 items-center justify-center gap-4 px-3 py-4 sm:gap-7 sm:px-4">
          <Portrait base={base} look={look} size={112} mood={mood}/>
          <div className="w-52 min-w-0">
            <h3 className="text-lg font-semibold">{moods[mood]}</h3>
            <p className="mt-1 min-h-10 text-[13px] leading-5 text-muted-foreground">
              {reduced ? '仅显示当前状态的表情' : description}
            </p>
            <div role="group" aria-label="小头像预览" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              {[16, 20].map(size => (
                <div key={size} className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                  <Portrait size={size} base={base} look={look} mood={mood}/>
                  <span>{size} px</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-1 px-2 pb-3 @min-[600px]:grid-cols-8 sm:px-4" role="group" aria-label="选择头像状态">
          {avatarStates.map(([state]) => (
            <Button key={state} type="button" variant="ghost" aria-pressed={mood === state}
              onClick={() => select(state)}
              className="h-auto min-w-0 flex-col gap-1.5 rounded-xl px-1 py-2 text-xs font-normal text-muted-foreground aria-pressed:bg-muted aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-border">
              <span className="flex size-11 items-center justify-center @[480px]:size-14 [&_svg]:size-full!">
                <Portrait base={base} look={look} mood={state} size={56}/>
              </span>
              {avatarStateLabels[state] ?? moods[state]}
              <span aria-hidden className="flex items-center gap-1">
                {[16, 20].map(size => <Portrait key={size} base={base} look={look} mood={state} size={size}/>)}
              </span>
            </Button>
          ))}
        </div>
        <SwitchField
          id="reduce-avatar-motion"
          label="减少动态效果"
          hint={system ? '已跟随系统设置开启' : '开启后，所有头像保留表情，停止动作'}
          checked={reduced}
          disabled={system}
          onCheckedChange={setReduced}
        />
      </Card>
    </Section>
  )
}

export default function SettingsPage() {
  const { t } = useTranslation()
  const desktop = useIsDesktop('(min-width: 769px)')
  const theme = useUi((s) => s.theme)
  const setTheme = useUi((s) => s.setTheme)
  const projects = useProjects()
  const navigate = useNavigate()

  const { section } = useSearch({ from: '/settings' })
  if (section === 'engines') {
    const engines = (
      <>
        <BuiltinEnginesSection />
        <ApiEngines />
        <EnginesSection />
      </>
    )
    if (!desktop) return (
      <div className="settings-page min-h-full bg-background">
        <MobilePageHeader testId="settings-engines-bar" title={`cadora · ${t('settings.title')}`} subtitle="引擎"
          back={{ label: '返回设置', onClick: () => void navigate({ to: '/settings' }) }} />
        <div className="mx-auto max-w-2xl space-y-6 px-4 pt-3 pb-4">{engines}</div>
      </div>
    )
    return (
      <div className="settings-page mx-auto max-w-2xl space-y-6 px-4 pt-3 pb-4 sm:px-6 min-[769px]:pb-28">
        <header className="flex items-center gap-2">
          <Button variant="ghost" size="icon-touch" className="-ml-3" aria-label="返回设置" render={<Link to="/settings" />}>
            <ChevronLeft />
          </Button>
          <h1 className="text-lg font-semibold">引擎</h1>
        </header>
        {engines}
      </div>
    )
  }
  return (
    <div className="settings-page min-h-full bg-background">
      {desktop ? (
        <DesktopPageHeader title="用户设置" subtitle="项目、外观与引擎偏好"
          actions={
            <Button variant="ghost" size="icon-touch" aria-label="空间" render={<Link to="/spaces" />}>
              <Server />
            </Button>
          }
        />
      ) : <MobilePageHeader title={`cadora · ${t('settings.title')}`}
        subtitle={projects.data ? `${projects.data.length} 个项目` : projects.isError ? '读取项目失败' : '正在读取项目…'}
        actions={(
          <Button variant="ghost" size="icon-touch" aria-label={t('spaces.title')} render={<Link to="/spaces" />}>
            <Server />
          </Button>
        )}
      />}
      <div className="mx-auto max-w-2xl space-y-6 px-3 py-4 lg:px-6">
        <AvatarPreferences />
        <Section title={t('settings.project')}>
          <Card>
            <ul>
              {projects.data?.map((p) => (
                <li key={p.id}>
                  <ListRow
                    interactive
                    render={<Link to="/p/$pid/settings" params={{ pid: p.id }} />}
                    label={p.name}
                    meta={p.repo}
                    actions={<ChevronRight className="size-4" aria-hidden />}
                  />
                </li>
              ))}
            </ul>
          </Card>
        </Section>

        <Section title={t('settings.general')}>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>{t('settings.theme')}</p>
              <Segmented<Theme>
                label={t('settings.theme')}
                value={theme}
                onChange={setTheme}
                options={[
                  { value: 'system', label: t('settings.themeSystem') },
                  { value: 'light', label: t('settings.themeLight') },
                  { value: 'dark', label: t('settings.themeDark') },
                ]}
              />
            </div>
          </Card>
        </Section>

        <ModelSection />

        <Section title="运行环境">
          <Card>
            <ListRow
              interactive
              render={<Link to="/settings" search={{ section: 'engines' }} />}
              leading={<Cpu className="size-5" aria-hidden />}
              label="引擎"
              meta="内置引擎与自定义引擎"
              actions={<ChevronRight className="size-4" aria-hidden />}
            />
          </Card>
        </Section>
      </div>
    </div>
  )
}

/** PM's model is picked on each project's PM bot; here only the helper model, one of the API engine instances. */
function ModelSection() {
  const { t } = useTranslation()
  const provider = useProvider()
  const instances = useApiEngines()
  const save = useSaveAssist()
  const current = provider.data?.assist.engine ?? ''
  const options = (instances.data ?? []).filter((i) => i.enabled || i.key === current)
  return (
    <Section title={t('settings.model')}>
      <Card>
        <p className="text-[13px] text-muted-foreground">
          {t('settings.modelHint')}
          <Link to="/settings" search={{ section: 'engines' }} className="ml-1 font-medium text-primary-ink">{t('settings.manageApiEngines')}</Link>
        </p>
        <Field id="assist-engine" label={t('settings.assist')} hint={t('settings.assistHint')}>
          <Control kind="select" native
            value={current}
            disabled={!provider.data || save.isPending}
            onChange={(ev) => save.mutate(ev.target.value, {
              onSuccess: (v) => toast.success(v.assist.active ? t('settings.assistSaved', { name: v.assist.active }) : t('settings.assistSavedPm')),
              onError: (err) => toast.error(err.message),
            })}
          >
            <option value="">{t('settings.assistPm')}</option>
            {options.map((i) => (
              <option key={i.key} value={i.key} disabled={!i.enabled}>
                {i.name}{i.model ? ` · ${i.model}` : ''}{!i.enabled ? `（${t('settings.assistOff')}）` : ''}
              </option>
            ))}
            {current && !options.some((i) => i.key === current) && <option value={current}>{provider.data?.assist.active || current}</option>}
          </Control>
        </Field>
      </Card>
    </Section>
  )
}

// The same list as EngineExamples in internal/onboard/engines.go, which says why each flag is there; a Go test
// holds the two together and TestEngineExamplesLive runs each one with the real CLI. Keys and models stay in
// each tool's own environment on the space, never in the command.
const examples: CustomEngine[] = [
  { key: 'gemini', command: 'gemini --yolo --skip-trust -p {prompt} < /dev/null', quotaText: 'quota|rate limit|resource exhausted|429' },
  { key: 'qwen', command: 'qwen --yolo {prompt} < /dev/null', quotaText: 'quota|rate limit|429' },
  {
    key: 'aider',
    command: 'aider --yes-always --no-auto-commits --no-gitignore --chat-history-file /dev/null --input-history-file /dev/null --message-file {prompt_file}; s=$?; rm -rf .aider.tags.cache.v4; exit $s',
  },
]

/** Engines defined in the app: any coding CLI, run by one shell command on the spaces that have it. */
function EnginesSection() {
  const { t } = useTranslation()
  const engines = useEngines()
  const [editing, setEditing] = useState<CustomEngine | null>(null)
  const custom = (engines.data ?? []).filter((e) => e.custom)
  return (
    <Section title={t('engines.title')} action={<Button variant="ghost" size="touch" onClick={() => setEditing({ key: '', command: '' })}><Plus />{t('engines.add')}</Button>}>
      <Card>
        <p>{t('engines.hint')}</p>
        {custom.length > 0 ? (
          <ul>
            {custom.map((e) => (
              <ListRow as="li" key={e.key}
                leading={<Terminal className="size-5" aria-hidden />}
                label={e.key}
                meta={<span className="font-mono">{e.custom!.command}</span>}
                actions={<Action onClick={() => setEditing(e.custom!)}>{t('engines.edit')}</Action>}
              >
                <span>{availability(e, t)}</span>
              </ListRow>
            ))}
          </ul>
        ) : <p>{t('engines.empty')}</p>}
      </Card>
      {editing && <EngineSheet key={editing.key || 'new'} initial={editing} onClose={() => setEditing(null)} />}
    </Section>
  )
}

function availability(e: EngineChoice, t: TFunction) {
  const ok = e.spaces.filter((s) => s.state !== 'missing')
  return ok.length ? t('engines.availableOn', { spaces: ok.map((s) => s.name).join('、') }) : t('engines.notFound')
}

function EngineSheet({ initial, onClose }: { initial: CustomEngine; onClose: () => void }) {
  const { t } = useTranslation()
  const isNew = !initial.key
  const [v, setV] = useState<CustomEngine>(initial)
  const save = useSaveEngine()
  const remove = useDeleteEngine()
  const set = (patch: Partial<CustomEngine>) => setV((x) => ({ ...x, ...patch }))
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent ref={fitFormPopup} side="bottom" className="form-popup-sheet mx-auto w-full max-w-lg overflow-clip rounded-t-2xl">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault()
            if (save.isPending) return
            save.mutate(
              { key: v.key.trim(), command: v.command.trim(), binary: v.binary?.trim() || undefined, quotaText: v.quotaText?.trim() || undefined, format: v.format || undefined },
              {
                onSuccess: (d) => {
                  toast.success(t('engines.saved', { key: d.key }))
                  onClose()
                },
                onError: (err) => toast.error(err.message),
              },
            )
          }}
        >
          <SheetTitle className="shrink-0 px-4 pt-5 pr-14 text-[17px] font-semibold">{isNew ? t('engines.add') : t('engines.edit')}</SheetTitle>
          <div className="form-popup-body space-y-5 px-4 pb-3">
            <SheetDescription className="text-[13px]">{t('engines.hint')}</SheetDescription>
            {isNew && (
              <div className="space-y-2">
                <p className="text-[13px] text-muted-foreground">{t('engines.examples')}</p>
                <div className="flex flex-wrap gap-2">
                  {examples.map((ex) => (
                    <Button key={ex.key} type="button" variant="outline" size="sm" onClick={() => setV(ex)}>{ex.key}</Button>
                  ))}
                </div>
              </div>
            )}
            <Field id="eng-key" label={t('engines.key')} hint={t('engines.keyHint')}>
              <Control kind="input" required readOnly={!isNew} pattern="[a-z][a-z0-9\-]{0,23}" autoCapitalize="off" spellCheck={false} placeholder="gemini" value={v.key} onChange={(e) => set({ key: e.target.value })} />
            </Field>
            <Field id="eng-cmd" label={t('engines.command')} hint={t('engines.commandHint')}>
              <Control kind="textarea" required rows={3} autoCapitalize="off" spellCheck={false} placeholder="gemini --yolo --skip-trust -p {prompt} < /dev/null" value={v.command} onChange={(e) => set({ command: e.target.value })} />
            </Field>
            <Field id="eng-bin" label={t('engines.binary')} hint={t('engines.binaryHint')}>
              <Control kind="input" autoCapitalize="off" spellCheck={false} placeholder={v.command.trim().split(/\s+/)[0] ?? ''} value={v.binary ?? ''} onChange={(e) => set({ binary: e.target.value })} />
            </Field>
            <Field id="eng-quota" label={t('engines.quota')} hint={t('engines.quotaHint')}>
              <Control kind="input" autoCapitalize="off" spellCheck={false} placeholder="quota|rate limit|429" value={v.quotaText ?? ''} onChange={(e) => set({ quotaText: e.target.value })} />
            </Field>
            <Field id="eng-format" label={t('engines.format')} hint={t('engines.formatHint')}>
              <Control kind="select" native value={v.format ?? ''} onChange={(e) => set({ format: e.target.value as CustomEngine['format'] })}>
                <option value="">{t('engines.formatPlain')}</option>
                <option value="claude">Claude (stream-json)</option>
                <option value="codex">Codex (json)</option>
                <option value="opencode">OpenCode (json)</option>
                <option value="antigravity">Antigravity (stream-json)</option>
              </Control>
            </Field>
          </div>
          <ActionRow
            className="shrink-0 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
            primary={{ type: 'submit', children: t('engines.save'), disabled: !v.key.trim() || !v.command.trim(), busy: save.isPending }}
            danger={isNew ? undefined : {
              children: t('engines.remove'),
              busy: remove.isPending,
              onClick: () =>
                remove.mutate(v.key, {
                  onSuccess: () => {
                    toast.success(t('engines.removed', { key: v.key }))
                    onClose()
                  },
                  onError: (err) => toast.error(err.message),
                }),
            }}
          />
        </form>
      </SheetContent>
    </Sheet>
  )
}

function BuiltinEnginesSection() {
  const engines = useEngines()
  return (
    <Section title="内置引擎">
      <Card>
        <QueryView query={engines} empty="暂无内置引擎">
          {list => (
            <ul>
              {list.filter(e => e.builtin && !e.instance && e.key !== 'api').map(e => (
                <ListRow as="li" key={e.key}
                  leading={<Terminal className="size-5" aria-hidden />}
                  label={e.label}
                  actions="订阅 CLI"
                />
              ))}
            </ul>
          )}
        </QueryView>
      </Card>
    </Section>
  )
}
