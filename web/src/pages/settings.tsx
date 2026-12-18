import { useContext } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { SettingsTabs } from '@/components/ui/settings-tabs'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { EnginesSettings } from '@/components/settings/engines'
import { GeneralSettings } from '@/components/settings/general'
import { ModelTiersSettings } from '@/components/settings/model-tiers'
import { ProjectsSettings } from '@/components/settings/projects'
import { CurrentProject } from '@/lib/overview'
import { useProjects } from '@/lib/queries'
import { useIsDesktop } from '@/lib/use-desktop'
import type { CustomEngine } from '@/lib/types'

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

const tabs = [
  { value: 'general', label: '通用与外观', Content: GeneralSettings },
  { value: 'engines', label: '引擎', Content: () => <EnginesSettings examples={examples} /> },
  { value: 'model-tiers', label: '模型档位', Content: ModelTiersSettings },
  { value: 'projects', label: '项目', Content: ProjectsSettings },
] as const

const settingsWidth = 'mx-auto w-full min-w-0 min-[769px]:w-4/5'

export default function SettingsPage() {
  const desktop = useIsDesktop('(min-width: 769px)')
  const currentProject = useContext(CurrentProject)
  const { data: projects } = useProjects(desktop)
  const projectName = projects?.find(project => project.id === currentProject)?.name ?? projects?.[0]?.name ?? 'cadora'
  const { section = 'general' } = useSearch({ from: '/settings' })
  const navigate = useNavigate({ from: '/settings' })
  const { Content } = tabs.find(tab => tab.value === section) ?? tabs[0]

  return (
    <Tabs className="settings-page min-h-full min-w-0 gap-0 bg-background" value={section} onValueChange={value => {
      const next = tabs.find(tab => tab.value === value)?.value
      void navigate({ search: { section: next === 'general' ? undefined : next }, replace: true })
    }}>
      <div className="sticky top-0 z-20 border-b bg-background min-[769px]:border-0">
        {desktop ? (
          <header className={`${settingsWidth} pt-(--ui-space-20) pb-(--ui-space-8)`}>
            <h1 className="flex min-w-0 items-baseline gap-1 text-(length:--ui-text-1) font-semibold tracking-tight">
              <span className="min-w-0 truncate font-medium text-muted-foreground" title={projectName}>{projectName}</span>
              <span className="shrink-0">/ 设置</span>
            </h1>
            <p className="mt-1 text-(length:--ui-text-3) text-muted-foreground">管理系统偏好、引擎与全局模型档位</p>
          </header>
        ) : <MobilePageHeader title="设置" />}
        <div className={`${settingsWidth} px-(--ui-space-12) min-[769px]:px-0`}>
          <SettingsTabs label="全局设置" items={tabs} value={section} />
        </div>
      </div>
      <TabsContent key={section} value={section} className={`${settingsWidth} px-(--ui-space-12) py-(--ui-space-20) sm:px-(--ui-space-24) sm:py-(--ui-space-24) min-[769px]:px-0 [&_[data-pattern-card=wide]]:[max-inline-size:none]!`}>
        <Content />
      </TabsContent>
    </Tabs>
  )
}
