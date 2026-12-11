import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ChevronRight, KeyRound } from 'lucide-react'
import { PageHeader, Section, Segmented } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useProjects, useProvider, useSaveProvider, useTestProvider } from '@/lib/queries'
import { useUi, type Theme } from '@/store/ui'
import type { ProviderInput, ProviderSettings, ProviderTest } from '@/lib/types'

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
          <ul className="rounded-xl border bg-card p-1">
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
              <span className="truncate text-[13px] text-muted-foreground">{provider.data?.active ?? '…'}</span>
              <ChevronRight className="size-4 text-muted-foreground" />
            </button>
          </div>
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
  const [result, setResult] = useState<ProviderTest | null>(null)
  const save = useSaveProvider()
  const test = useTestProvider()
  const input = (): ProviderInput => ({ url, key: key || undefined, model, priceIn: Number(priceIn) || 0, priceOut: Number(priceOut) || 0 })
  const complete = !!url.trim() && !!model.trim() && (!!key || current.hasKey)
  const submit = (v: ProviderInput) =>
    save.mutate(v, {
      onSuccess: (p) => {
        toast.success(t('settings.providerSaved', { name: p.active }))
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
          {result && (
            <p role="status" className={result.ok ? 'text-[13px] text-emerald-600 dark:text-emerald-400' : 'text-[13px] break-words text-destructive'}>
              {result.ok ? t('settings.providerTestOk', { ms: result.ms, reply: result.reply || '—' }) : t('settings.providerTestFail', { error: result.error })}
            </p>
          )}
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
            <Button type="submit" size="touch" className="flex-1" disabled={save.isPending || (!complete && !!(url.trim() || model.trim()))}>
              {t('settings.providerSave')}
            </Button>
          </div>
          {(current.url || current.hasKey) && (
            <Button type="button" variant="ghost" size="touch" className="w-full text-muted-foreground" disabled={save.isPending} onClick={() => submit({ url: '', model: '', priceIn: 0, priceOut: 0 })}>
              {t('settings.providerClear')}
            </Button>
          )}
        </form>
      </SheetContent>
    </Sheet>
  )
}
