import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { ChevronRight, FlaskConical, KeyRound, Puzzle } from 'lucide-react'
import { PageHeader, Section, Segmented } from '@/components/common'
import { useMe, useProjects } from '@/lib/queries'
import { useUi, type DemoMode, type Theme } from '@/store/ui'

export default function SettingsPage() {
  const { t } = useTranslation()
  const theme = useUi((s) => s.theme)
  const setTheme = useUi((s) => s.setTheme)
  const demoMode = useUi((s) => s.demoMode)
  const setDemoMode = useUi((s) => s.setDemoMode)
  const projects = useProjects()
  const me = useMe()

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
            {[
              { icon: KeyRound, label: t('settings.providers'), value: me.data?.provider || t('settings.providerDemo') },
              { icon: Puzzle, label: t('settings.plugins'), value: '1 个：engine-gemini（示例）' },
            ].map(({ icon: Icon, label, value }) => (
              <div key={label} className="flex min-h-14 items-center gap-3 rounded-lg px-3">
                <Icon className="size-5 text-muted-foreground" />
                <span className="flex-1 text-[15px]">{label}</span>
                <span className="truncate text-[13px] text-muted-foreground">{value}</span>
              </div>
            ))}
          </div>
        </Section>

        <Section title={t('settings.demo')}>
          <div className="space-y-3 rounded-xl border border-dashed bg-card p-3">
            <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
              <FlaskConical className="mt-0.5 size-4 shrink-0" />
              {t('settings.demoHint')}
            </p>
            <Segmented<DemoMode>
              label={t('settings.demoMode')}
              value={demoMode}
              onChange={setDemoMode}
              options={[
                { value: 'normal', label: t('settings.demoNormal') },
                { value: 'loading', label: t('settings.demoLoading') },
                { value: 'empty', label: t('settings.demoEmpty') },
                { value: 'error', label: t('settings.demoError') },
              ]}
            />
          </div>
        </Section>
      </div>
    </div>
  )
}
