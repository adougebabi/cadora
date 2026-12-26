import { useContext } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { PageTopBar } from '@/components/layout/page-top-bar'
import { SettingsScopeSwitch } from '@/components/layout/settings-scope'
import { AdminShell } from '@/components/layout/admin-shell'
import { TabsRoot, TabsList, TabsContent } from '@/components/ui/tabs'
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

const settingsWidth = 'mx-auto w-full min-w-0 max-lg:px-(--ui-space-12) max-lg:sm:px-(--ui-space-24) min-[769px]:max-lg:w-4/5 min-[769px]:max-lg:px-0 lg:reading-width'

export default function SettingsPage() {
  const desktop = useIsDesktop('(min-width: 769px)')
  const wide = useIsDesktop('(min-width: 1280px)')
  const currentProject = useContext(CurrentProject)
  const { data: projects } = useProjects(desktop)
  const projectName = projects?.find(project => project.id === currentProject)?.name ?? projects?.[0]?.name ?? 'cadora'
  const { section = 'general' } = useSearch({ from: '/settings' })
  const navigate = useNavigate({ from: '/settings' })
  const { Content } = tabs.find(tab => tab.value === section) ?? tabs[0]

  return (
    <TabsRoot className="settings-page min-h-full min-w-0 gap-0 bg-background" value={section} onValueChange={value => {
      const next = tabs.find(tab => tab.value === value)?.value
      void navigate({ search: { section: next === 'general' ? undefined : next }, replace: true })
    }}>
      <div className="sticky top-0 z-20 bg-background">
        <PageTopBar desktop={desktop} project={projectName} title="设置" subtitle="管理系统偏好、引擎与全局模型档位"
          back="previous" mobileSubtitle="个人偏好与全局配置" mobileAction={<SettingsScopeSwitch scope="global" />} />
        {!wide && <div className={settingsWidth}>
          <TabsList label="全局设置" items={tabs} value={section} fill={!desktop} />
        </div>}
      </div>
      <AdminShell wide={wide} place={{ scope: 'global', item: section }}>
        <TabsContent key={section} value={section} className={wide ? undefined : `${settingsWidth} pt-(--ui-space-12) pb-(--ui-space-20) sm:pb-(--ui-space-24)`}>
          <Content />
        </TabsContent>
      </AdminShell>
    </TabsRoot>
  )
}
