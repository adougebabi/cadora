import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { FolderPlus, MessagesSquare } from 'lucide-react'
import { PageHeader } from '@/components/common'
import { ConversationList } from '@/components/layout'

export default function HomePage() {
  const { t } = useTranslation()
  return (
    <>
      {/* Phone: the conversation list is the home page. */}
      <div className="lg:hidden">
        <PageHeader
          title={t('home.title')}
          actions={
            <Link to="/projects/new" aria-label={t('home.newProject')} className="flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent">
              <FolderPlus className="size-5" />
            </Link>
          }
        />
        <ConversationList />
      </div>
      {/* Desktop: the list lives in the sidebar, so the content pane shows a hint. */}
      <div className="hidden h-dvh flex-col items-center justify-center px-8 text-center lg:flex">
        <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
          <MessagesSquare className="size-6" />
        </div>
        <p className="text-[17px] font-medium">{t('home.selectHint')}</p>
        <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">{t('home.selectHintDetail')}</p>
      </div>
    </>
  )
}
