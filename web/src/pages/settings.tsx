import { useContext, type ReactNode } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { AdminLayout } from '@/components/layout/admin-shell'
import { TabsRoot, TabsContent } from '@/components/ui/tabs'
import { Action } from '@/components/patterns'
import { CadoraIssues } from '@/components/settings/feedback'
import { CadoraIssuesSettings } from '@/components/settings/cadora-issues'
import { EnginesSettings } from '@/components/settings/engines'
import { GeneralSettings } from '@/components/settings/general'
import { ModelTiersSettings } from '@/components/settings/model-tiers'
import { ProjectsSettings } from '@/components/settings/projects'
import { CurrentProject } from '@/lib/overview'
import { useProjects } from '@/lib/queries'
import { useIsFrameDesktop } from '@/lib/use-desktop'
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
  { value: 'feedback', label: '问题反馈', Content: CadoraIssues },
] as const

export default function SettingsPage() {
  const { section = 'general' } = useSearch({ from: '/settings' })
  const { Content } = tabs.find(tab => tab.value === section) ?? tabs[0]
  return <SettingsLayout section={section}><Content /></SettingsLayout>
}

export function FeedbackGitHubPage() {
  const { connect } = useSearch({ from: '/settings/feedback/github' })
  return (
    <SettingsLayout section="feedback">
      <Action variant="ghost" size="responsive" nativeButton={false}
        render={<Link to="/settings" search={{ section: 'feedback' }} />}>
        返回问题反馈
      </Action>
      <CadoraIssuesSettings startConnection={connect} />
    </SettingsLayout>
  )
}

function SettingsLayout({ section, children }: { section: typeof tabs[number]['value']; children: ReactNode }) {
  const desktop = useIsFrameDesktop()
  const currentProject = useContext(CurrentProject)
  const { data: projects } = useProjects(desktop)
  const projectName = projects?.find(project => project.id === currentProject)?.name ?? projects?.[0]?.name ?? 'cadora'
  const navigate = useNavigate()

  return (
    <TabsRoot className="settings-page min-h-full min-w-0 gap-0 bg-background" value={section} onValueChange={value => {
      const next = tabs.find(tab => tab.value === value)?.value
      void navigate({ to: '/settings', search: { section: next === 'general' ? undefined : next }, replace: true })
    }}>
      <AdminLayout
        place={{ scope: 'global', item: section }}
        project={projectName}
        title="设置"
        subtitle="个人偏好与全局配置"
        mobileSubtitle="个人偏好与全局配置"
        tabsLabel="全局设置"
        tabs={tabs}
        activeTab={section}
      >
        <TabsContent key={section} value={section}>
          {children}
        </TabsContent>
      </AdminLayout>
    </TabsRoot>
  )
}
