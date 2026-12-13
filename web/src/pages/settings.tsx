import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ChevronRight, Cpu, Info, KeyRound, Plus, Terminal } from 'lucide-react'
import { PageHeader, Pill, Section, Segmented } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useDeleteEngine, useEngines, useProjects, useProvider, useSaveEngine, useSaveEngineApi, useSaveProvider, useTestProvider } from '@/lib/queries'
import { useUi, type Theme } from '@/store/ui'
import type { AssistInput, CustomEngine, EngineApiInput, EngineChoice, ProviderInput, ProviderSettings, ProviderTest } from '@/lib/types'

export default function SettingsPage() {
  const { t } = useTranslation()
  const theme = useUi((s) => s.theme)
  const setTheme = useUi((s) => s.setTheme)
  const projects = useProjects()
  const provider = useProvider()
  const [editing, setEditing] = useState(false)

  return (
    <div className="min-h-svh">
      <PageHeader title={t('settings.title')} />
      <div className="mx-auto max-w-2xl space-y-6 px-3 py-4 lg:px-6">
        <Section title={t('settings.project')}>
          <ul className="rounded-xl border bg-card p-1 max-lg:space-y-2">
            {projects.data?.map((p) => (
              <li key={p.id}>
                <Link to="/p/$pid/settings" params={{ pid: p.id }} className="flex min-h-14 items-center gap-3 rounded-lg px-3 hover:bg-accent active:bg-accent">
                  <span className="flex-1 text-[15px]">{p.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{p.repo}</span>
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

        <BuiltinEnginesSection />
        <EnginesSection />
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
      <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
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
      <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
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

/**
 * Built-in engines and how they are reached: the subscription CLI (default) or the model API with an API key,
 * for when the subscription runs out. The key is write-only: the page only learns whether one is saved.
 */
function BuiltinEnginesSection() {
  const engines = useEngines()
  const [editing, setEditing] = useState<EngineChoice | null>(null)
  const list = (engines.data ?? []).filter((e) => e.builtin && e.api)
  if (!list.length) return null
  return (
    <Section title="内置引擎">
      <p className="px-1 text-xs text-muted-foreground">订阅 CLI 额度用完时，可以填 API key 让引擎直接调模型 API。没配 key 时一直走订阅 CLI。</p>
      <ul className="rounded-xl border bg-card p-1 max-lg:space-y-2">
        {list.map((e) => (
          <li key={e.key}>
            <button onClick={() => setEditing(e)} className="flex min-h-14 w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-accent">
              <Cpu className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[15px]">{e.label}</p>
                <p className="truncate text-xs text-muted-foreground">{apiStatus(e)}</p>
              </div>
              <Pill tone={e.api!.mode === 'api' ? 'info' : 'neutral'} className="shrink-0">{e.api!.mode === 'api' ? '当前：API' : '当前：订阅 CLI'}</Pill>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {editing && <EngineApiSheet key={editing.key} engine={editing} onClose={() => setEditing(null)} />}
    </Section>
  )
}

function apiStatus(e: EngineChoice) {
  const a = e.api!
  const where = a.hasKey ? '已保存 API key' : a.envSpaces.length ? `${a.envSpaces.join('、')} 的环境变量里有 key` : '未配置 API key'
  const limited = (e.apiSpaces ?? []).filter((s) => s.state === 'limited').map((s) => s.name)
  return limited.length ? `${where} · API 在 ${limited.join('、')} 上受限` : where
}

function EngineApiSheet({ engine, onClose }: { engine: EngineChoice; onClose: () => void }) {
  const a = engine.api!
  const [mode, setMode] = useState<'cli' | 'api'>(a.mode)
  const [key, setKey] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [baseUrl, setBaseUrl] = useState(a.baseUrl ?? '')
  const [model, setModel] = useState(a.model ?? '')
  const save = useSaveEngineApi()
  const willHaveKey = (a.hasKey && !clearKey) || key.trim() !== '' || a.envSpaces.length > 0
  const missing = mode === 'api' && !willHaveKey
  const badUrl = baseUrl.trim() !== '' && !/^https?:\/\//.test(baseUrl.trim())
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form
          className="space-y-5 px-4 pt-5"
          onSubmit={(e) => {
            e.preventDefault()
            const input: EngineApiInput = { mode, key: key.trim() || undefined, clearKey: clearKey && !key.trim(), baseUrl: baseUrl.trim(), model: model.trim() }
            save.mutate(
              { key: engine.key, input },
              {
                onSuccess: (v) => {
                  toast.success(v.mode === 'api' ? `${engine.label} 改走模型 API` : `已保存 ${engine.label}，走订阅 CLI`)
                  onClose()
                },
                onError: (err) => toast.error(err.message),
              },
            )
          }}
        >
          <div>
            <SheetTitle className="text-[17px] font-semibold">{engine.label} 的接入方式</SheetTitle>
            <SheetDescription className="text-[13px]">API 模式下每次运行直接调模型 API，按 token 计费，不启动订阅 CLI；改动照常提交并推到任务分支。</SheetDescription>
          </div>
          <div className="space-y-1.5">
            <p id="api-mode-label" className="text-[13px] text-muted-foreground">运行方式</p>
            <Segmented<'cli' | 'api'> label="运行方式" value={mode} onChange={setMode} options={[{ value: 'cli', label: '订阅 CLI' }, { value: 'api', label: '模型 API' }]} />
            {missing && <p role="alert" className="text-xs text-destructive">API 模式需要 API key：在下面填写，或在空间上设置环境变量 {a.envKey}</p>}
          </div>
          <div className="space-y-1">
            <label htmlFor="api-key" className="text-[13px] text-muted-foreground">API key</label>
            <input id="api-key" type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder={a.hasKey && !clearKey ? '已保存，留空不改' : '粘贴 API key'} value={key} onChange={(e) => setKey(e.target.value)} aria-describedby="api-key-hint" className={field} />
            <p id="api-key-hint" className="text-xs text-muted-foreground">
              只保存在控制端，界面、日志和群聊里都不显示。{a.envSpaces.length > 0 && `${a.envSpaces.join('、')} 已在环境变量 ${a.envKey} 里配置，没填时用它。`}
            </p>
            {a.hasKey && (
              <label className="flex min-h-11 items-center gap-2 text-[13px]">
                <input type="checkbox" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} className="size-4" />
                删除已保存的 key
              </label>
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor="api-base" className="text-[13px] text-muted-foreground">API 地址（可选）</label>
            <input id="api-base" inputMode="url" autoCapitalize="off" spellCheck={false} placeholder={a.defaultBaseUrl} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} aria-invalid={badUrl} aria-describedby="api-base-hint" className={field} />
            <p id="api-base-hint" className={badUrl ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>{badUrl ? '要以 http:// 或 https:// 开头' : `留空用官方地址；接口格式：${a.protocol === 'anthropic' ? 'Anthropic Messages' : 'OpenAI chat completions'}`}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor="api-model" className="text-[13px] text-muted-foreground">模型（可选）</label>
            <input id="api-model" autoCapitalize="off" spellCheck={false} placeholder={a.defaultModel} value={model} onChange={(e) => setModel(e.target.value)} aria-describedby="api-model-hint" className={field} />
            <p id="api-model-hint" className="text-xs text-muted-foreground">留空时用 bot 配的完整模型名，没有就用 {a.defaultModel}</p>
          </div>
          <Button type="submit" size="touch" className="w-full" disabled={missing || badUrl || save.isPending} aria-busy={save.isPending}>
            {save.isPending ? '保存中…' : '保存'}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}
