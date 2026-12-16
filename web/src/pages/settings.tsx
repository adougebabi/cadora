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
import { ChevronLeft, ChevronRight, Server, Cpu, Info, KeyRound, Plus, Terminal } from 'lucide-react'
import { QueryView, Section, Segmented } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useAllBots, useDeleteEngine, useEngines, useProjects, useProvider, useSaveEngine, useSaveProvider, useTestProvider } from '@/lib/queries'
import { useUi, type Theme } from '@/store/ui'
import type { AssistInput, CustomEngine, EngineChoice, ProviderInput, ProviderSettings, ProviderTest } from '@/lib/types'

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
      <div className="@container rounded-xl border bg-card">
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
        <label className="flex min-h-14 items-center justify-between gap-3 border-t px-3 py-3 sm:px-4">
          <span className="text-[15px]">减少动态效果
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {system ? '已跟随系统设置开启' : '开启后，所有头像保留表情，停止动作'}
            </span>
          </span>
          <Switch checked={reduced} disabled={system} onCheckedChange={setReduced} aria-label="减少动态效果"/>
        </label>
      </div>
    </Section>
  )
}

export default function SettingsPage() {
  const { t } = useTranslation()
  const desktop = useIsDesktop('(min-width: 769px)')
  const theme = useUi((s) => s.theme)
  const setTheme = useUi((s) => s.setTheme)
  const projects = useProjects()
  const provider = useProvider()
  const [editing, setEditing] = useState(false)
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
          <ul className="rounded-xl border bg-card p-1 max-lg:space-y-2">
            {projects.data?.map((p) => (
              <li key={p.id}>
                <Link to="/p/$pid/settings" params={{ pid: p.id }} className="flex min-h-14 items-center gap-3 rounded-lg px-3 hover:bg-accent active:bg-accent">
                  <span className="min-w-0 flex-1 text-[15px] wrap-anywhere">{p.name}</span>
                  <span className="max-w-1/2 truncate text-xs text-muted-foreground">{p.repo}</span>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        </Section>

        <Section title={t('settings.general')}>
          <div className="rounded-xl border bg-card p-1">
            <div className="flex min-h-14 items-center gap-3 rounded-lg px-3 py-2.5">
              <span className="flex-1 text-[15px]">{t('settings.theme')}</span>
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
            <button onClick={() => setEditing(true)} disabled={!provider.data} className="flex min-h-14 w-full items-center gap-3 rounded-lg px-3 text-left hover:bg-accent active:bg-accent">
              <KeyRound className="size-5 text-muted-foreground" />
              <span className="flex-1 text-[15px]">{t('settings.providers')}</span>
              <span className="truncate text-[13px] text-muted-foreground">
                {provider.data?.active ?? '…'}
                {provider.data?.assist?.active ? ` · ${t('settings.assistNow', { name: provider.data.assist.active })}` : ''}
              </span>
              <ChevronRight className="size-4 text-muted-foreground" />
            </button>
          </div>
        </Section>

        <Section title="运行环境">
          <Link to="/settings" search={{ section: 'engines' }} className="flex min-h-14 items-center gap-3 rounded-2xl border bg-card px-4 hover:bg-accent">
            <Cpu className="size-5 text-muted-foreground" />
            <span className="flex-1 text-[15px]">引擎</span>
            <span className="text-[13px] text-muted-foreground">内置引擎与自定义引擎</span>
            <ChevronRight className="size-4 text-muted-foreground" />
          </Link>
        </Section>
      </div>
      {provider.data && <ProviderSheet key={editing ? 'open' : 'closed'} open={editing} onOpenChange={setEditing} current={provider.data} />}
    </div>
  )
}

const field = 'h-11 w-full rounded-lg border bg-card px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50'

/** The PM model: an OpenAI-compatible API, tested before saving. The saved key is never sent back. */
function ProviderSheet({ open, onOpenChange, current }: { open: boolean; onOpenChange: (v: boolean) => void; current: ProviderSettings }) {
  const { t } = useTranslation()
  const [url, setUrl] = useState(current.url)
  const [key, setKey] = useState('')
  const [model, setModel] = useState(current.model)
  const [priceIn, setPriceIn] = useState(current.priceIn ? String(current.priceIn) : '')
  const [priceOut, setPriceOut] = useState(current.priceOut ? String(current.priceOut) : '')
  const [vision, setVision] = useState(!!current.vision)
  const [result, setResult] = useState<ProviderTest | null>(null)
  // The helper model (辅助模型): summaries and failure explanations. Empty address borrows PM's address and key.
  const ca = current.assist ?? { url: '', model: '', priceIn: 0, priceOut: 0, hasKey: false, active: '' }
  const [aUrl, setAUrl] = useState(ca.url)
  const [aKey, setAKey] = useState('')
  const [aModel, setAModel] = useState(ca.model)
  const [aPriceIn, setAPriceIn] = useState(ca.priceIn ? String(ca.priceIn) : '')
  const [aPriceOut, setAPriceOut] = useState(ca.priceOut ? String(ca.priceOut) : '')
  const [aResult, setAResult] = useState<ProviderTest | null>(null)
  const save = useSaveProvider()
  const test = useTestProvider()
  const assistInput = (): AssistInput => ({ url: aUrl, key: aKey || undefined, model: aModel, priceIn: Number(aPriceIn) || 0, priceOut: Number(aPriceOut) || 0 })
  const input = (): ProviderInput => ({ url, key: key || undefined, model, priceIn: Number(priceIn) || 0, priceOut: Number(priceOut) || 0, vision, assist: assistInput() })
  const complete = !!url.trim() && !!model.trim() && (!!key || current.hasKey)
  const trim = (u: string) => u.trim().replace(/\/+$/, '')
  // Its own address needs its own key, unless it is PM's address or the key for it is already saved.
  const aNeedsKey = !!aModel.trim() && !!trim(aUrl) && !aKey && trim(aUrl) !== trim(url) && !(ca.hasKey && trim(aUrl) === ca.url)
  const aTestable = !!aModel.trim() && (trim(aUrl) ? !aNeedsKey : complete)
  const submit = (v: ProviderInput) =>
    save.mutate(v, {
      onSuccess: (p) => {
        toast.success(p.assist?.active ? t('settings.providerSavedBoth', { name: p.active, assist: p.assist.active }) : t('settings.providerSaved', { name: p.active }))
        onOpenChange(false)
      },
      onError: (err) => toast.error(err.message),
    })

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form
          className="space-y-5 px-4 pt-5"
          onSubmit={(e) => {
            e.preventDefault()
            submit(input())
          }}
        >
          <div>
            <SheetTitle className="text-[17px] font-semibold">{t('settings.providers')}</SheetTitle>
            <SheetDescription className="text-[13px]">{t('settings.providerHint')}</SheetDescription>
            <p className="mt-1 text-[13px] text-muted-foreground">{t('settings.providerNow')}：{current.active}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="pv-url" className="text-[13px] text-muted-foreground">{t('settings.providerUrl')}</label>
            <input id="pv-url" type="url" inputMode="url" autoComplete="off" placeholder="https://api.deepseek.com/v1" value={url} onChange={(e) => setUrl(e.target.value)} aria-describedby="pv-url-hint" className={field} />
            <p id="pv-url-hint" className="text-xs text-muted-foreground">{t('settings.providerUrlHint')}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="pv-key" className="text-[13px] text-muted-foreground">{t('settings.providerKey')}</label>
            <input id="pv-key" type="password" autoComplete="new-password" placeholder={current.hasKey ? t('settings.providerKeySaved') : 'sk-…'} value={key} onChange={(e) => setKey(e.target.value)} className={field} />
          </div>
          <div className="space-y-1">
            <label htmlFor="pv-model" className="text-[13px] text-muted-foreground">{t('settings.providerModel')}</label>
            <input id="pv-model" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="deepseek-chat" value={model} onChange={(e) => setModel(e.target.value)} className={field} />
          </div>
          <fieldset className="space-y-1">
            <legend className="text-[13px] text-muted-foreground">{t('settings.providerPrice')}</legend>
            <div className="flex gap-2">
              <input type="number" inputMode="decimal" min={0} step="any" aria-label={t('settings.providerPriceIn')} placeholder={t('settings.providerPriceIn')} value={priceIn} onChange={(e) => setPriceIn(e.target.value)} className={field} />
              <input type="number" inputMode="decimal" min={0} step="any" aria-label={t('settings.providerPriceOut')} placeholder={t('settings.providerPriceOut')} value={priceOut} onChange={(e) => setPriceOut(e.target.value)} className={field} />
            </div>
          </fieldset>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <label htmlFor="pv-vision" className="text-[15px]">{t('settings.providerVision')}</label>
              <p id="pv-vision-hint" className="text-xs text-muted-foreground">{t('settings.providerVisionHint')}</p>
            </div>
            <Switch id="pv-vision" aria-label={t('settings.providerVision')} checked={vision} onCheckedChange={setVision} aria-describedby="pv-vision-hint" className="mt-1" />
          </div>
          {result && <TestResult result={result} />}
          <fieldset className="space-y-4 pt-3" aria-describedby="as-hint">
            <legend className="text-[15px] font-semibold">{t('settings.assist')}</legend>
            <p id="as-hint" className="-mt-3 text-xs text-muted-foreground">{t('settings.assistHint')}</p>
            <div className="space-y-1">
              <label htmlFor="as-model" className="text-[13px] text-muted-foreground">{t('settings.providerModel')}</label>
              <input id="as-model" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="deepseek-chat" value={aModel} onChange={(e) => setAModel(e.target.value)} aria-describedby="as-model-hint" className={field} />
              <p id="as-model-hint" className="text-xs text-muted-foreground">{t('settings.assistModelHint')}</p>
            </div>
            <div className="space-y-1">
              <label htmlFor="as-url" className="text-[13px] text-muted-foreground">{t('settings.providerUrl')}</label>
              <input id="as-url" type="url" inputMode="url" autoComplete="off" placeholder={url.trim() || 'https://api.deepseek.com/v1'} value={aUrl} onChange={(e) => setAUrl(e.target.value)} aria-describedby="as-url-hint" className={field} />
              <p id="as-url-hint" className="text-xs text-muted-foreground">{t('settings.assistUrlHint')}</p>
            </div>
            {!!aUrl.trim() && (
              <div className="space-y-1">
                <label htmlFor="as-key" className="text-[13px] text-muted-foreground">{t('settings.providerKey')}</label>
                <input
                  id="as-key"
                  type="password"
                  autoComplete="new-password"
                  placeholder={ca.hasKey && trim(aUrl) === ca.url ? t('settings.providerKeySaved') : 'sk-…'}
                  value={aKey}
                  onChange={(e) => setAKey(e.target.value)}
                  aria-invalid={aNeedsKey}
                  aria-describedby={aNeedsKey ? 'as-key-hint' : undefined}
                  className={field}
                />
                {aNeedsKey && (
                  <p id="as-key-hint" className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Info className="size-3.5 shrink-0" aria-hidden />
                    {t('settings.assistKeyNeeded')}
                  </p>
                )}
              </div>
            )}
            <fieldset className="space-y-1">
              <legend className="text-[13px] text-muted-foreground">{t('settings.providerPrice')}</legend>
              <div className="flex gap-2">
                <input type="number" inputMode="decimal" min={0} step="any" aria-label={`${t('settings.assist')} ${t('settings.providerPriceIn')}`} placeholder={t('settings.providerPriceIn')} value={aPriceIn} onChange={(e) => setAPriceIn(e.target.value)} className={field} />
                <input type="number" inputMode="decimal" min={0} step="any" aria-label={`${t('settings.assist')} ${t('settings.providerPriceOut')}`} placeholder={t('settings.providerPriceOut')} value={aPriceOut} onChange={(e) => setAPriceOut(e.target.value)} className={field} />
              </div>
            </fieldset>
            {aResult && <TestResult result={aResult} />}
            <Button
              type="button"
              variant="outline"
              size="touch"
              disabled={!aTestable || test.isPending}
              onClick={() => {
                setAResult(null)
                test.mutate({ ...input(), target: 'assist' }, { onSuccess: setAResult, onError: (err) => setAResult({ ok: false, error: err.message }) })
              }}
            >
              {t('settings.assistTest')}
            </Button>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="touch"
              disabled={!complete || test.isPending}
              onClick={() => {
                setResult(null)
                test.mutate(input(), { onSuccess: setResult, onError: (err) => setResult({ ok: false, error: err.message }) })
              }}
            >
              {t('settings.providerTest')}
            </Button>
            <Button type="submit" size="touch" className="flex-1" disabled={save.isPending || aNeedsKey || (!complete && !!(url.trim() || model.trim()))}>
              {t('settings.providerSave')}
            </Button>
          </div>
          {(current.url || current.hasKey) && (
            <Button type="button" variant="ghost" size="touch" className="w-full text-muted-foreground" disabled={save.isPending} onClick={() => submit({ url: '', model: '', priceIn: 0, priceOut: 0, assist: assistInput() })}>
              {t('settings.providerClear')}
            </Button>
          )}
        </form>
      </SheetContent>
    </Sheet>
  )
}

function TestResult({ result }: { result: ProviderTest }) {
  const { t } = useTranslation()
  return (
    <p role="status" className={result.ok ? 'text-[13px] text-emerald-600 dark:text-emerald-400' : 'text-[13px] break-words text-destructive'}>
      {result.ok ? t('settings.providerTestOk', { ms: result.ms, reply: result.reply || '—' }) : t('settings.providerTestFail', { error: result.error })}
    </p>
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
      <p className="px-1 text-xs text-muted-foreground">{t('engines.hint')}</p>
      {custom.length > 0 ? (
        <ul className="rounded-xl border bg-card p-1 max-lg:space-y-2">
          {custom.map((e) => (
            <li key={e.key}>
              <button onClick={() => setEditing(e.custom!)} className="flex min-h-14 w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-accent">
                <Terminal className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="text-[15px]">{e.key}</p>
                  <p className="truncate font-mono text-xs text-muted-foreground">{e.custom!.command}</p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">{availability(e, t)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed bg-card p-3 text-[13px] text-muted-foreground">{t('engines.empty')}</p>
      )}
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
      <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form
          className="space-y-5 px-4 pt-5"
          onSubmit={(e) => {
            e.preventDefault()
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
          <div>
            <SheetTitle className="text-[17px] font-semibold">{isNew ? t('engines.add') : t('engines.edit')}</SheetTitle>
            <SheetDescription className="text-[13px]">{t('engines.hint')}</SheetDescription>
          </div>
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
          <div className="space-y-1">
            <label htmlFor="eng-key" className="text-[13px] text-muted-foreground">{t('engines.key')}</label>
            <input id="eng-key" required readOnly={!isNew} pattern="[a-z][a-z0-9\-]{0,23}" autoCapitalize="off" spellCheck={false} placeholder="gemini" value={v.key} onChange={(e) => set({ key: e.target.value })} aria-describedby="eng-key-hint" className={field + (isNew ? '' : ' text-muted-foreground')} />
            <p id="eng-key-hint" className="text-xs text-muted-foreground">{t('engines.keyHint')}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="eng-cmd" className="text-[13px] text-muted-foreground">{t('engines.command')}</label>
            <textarea id="eng-cmd" required rows={3} autoCapitalize="off" spellCheck={false} placeholder="gemini --yolo --skip-trust -p {prompt} < /dev/null" value={v.command} onChange={(e) => set({ command: e.target.value })} aria-describedby="eng-cmd-hint" className="w-full resize-none rounded-lg border bg-card px-3 py-2.5 font-mono text-[13px] outline-none [field-sizing:content] focus-visible:ring-3 focus-visible:ring-ring/50" />
            <p id="eng-cmd-hint" className="text-xs text-muted-foreground">{t('engines.commandHint')}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="eng-bin" className="text-[13px] text-muted-foreground">{t('engines.binary')}</label>
            <input id="eng-bin" autoCapitalize="off" spellCheck={false} placeholder={v.command.trim().split(/\s+/)[0] ?? ''} value={v.binary ?? ''} onChange={(e) => set({ binary: e.target.value })} aria-describedby="eng-bin-hint" className={field} />
            <p id="eng-bin-hint" className="text-xs text-muted-foreground">{t('engines.binaryHint')}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="eng-quota" className="text-[13px] text-muted-foreground">{t('engines.quota')}</label>
            <input id="eng-quota" autoCapitalize="off" spellCheck={false} placeholder="quota|rate limit|429" value={v.quotaText ?? ''} onChange={(e) => set({ quotaText: e.target.value })} aria-describedby="eng-quota-hint" className={field} />
            <p id="eng-quota-hint" className="text-xs text-muted-foreground">{t('engines.quotaHint')}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="eng-format" className="text-[13px] text-muted-foreground">{t('engines.format')}</label>
            <select id="eng-format" value={v.format ?? ''} onChange={(e) => set({ format: e.target.value as CustomEngine['format'] })} aria-describedby="eng-format-hint" className={field}>
              <option value="">{t('engines.formatPlain')}</option>
              <option value="claude">Claude (stream-json)</option>
              <option value="codex">Codex (json)</option>
              <option value="opencode">OpenCode (json)</option>
              <option value="antigravity">Antigravity (stream-json)</option>
            </select>
            <p id="eng-format-hint" className="text-xs text-muted-foreground">{t('engines.formatHint')}</p>
          </div>
          <Button type="submit" size="touch" className="w-full" disabled={!v.key.trim() || !v.command.trim() || save.isPending}>
            {t('engines.save')}
          </Button>
          {!isNew && (
            <Button
              type="button"
              variant="ghost"
              size="touch"
              className="w-full text-destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(v.key, {
                  onSuccess: () => {
                    toast.success(t('engines.removed', { key: v.key }))
                    onClose()
                  },
                  onError: (err) => toast.error(err.message),
                })
              }
            >
              {t('engines.remove')}
            </Button>
          )}
        </form>
      </SheetContent>
    </Sheet>
  )
}

function BuiltinEnginesSection() {
  const engines = useEngines()
  return (
    <Section title="内置引擎">
      <QueryView query={engines} empty="暂无内置引擎">
        {list => (
          <div className="space-y-3">
            <ul className="space-y-1 rounded-2xl border bg-card p-2">
              {list.filter(e => e.builtin && !e.instance && e.key !== 'api').map(e => (
                <li key={e.key} className="flex min-h-11 items-center gap-3 px-2">
                  <Terminal className="size-5 text-muted-foreground" aria-hidden />
                  <span className="flex-1 text-[15px] font-medium">{e.label}</span>
                  <span className="text-[13px] text-muted-foreground">订阅 CLI</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </QueryView>
    </Section>
  )
}
