import { useTranslation } from 'react-i18next'
import { FileText, ListChecks, MessageSquareWarning, Search } from 'lucide-react'
import { Pill } from '@/components/common'
import { api } from '@/lib/backend'
import type { InvestigationMessage } from '@/lib/types'
import { ChatCard, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle, TaskRef, cardRowClass } from './card'
import { Markdown } from './markdown'

/** An investigation's report (design §7.8): the bot's own conclusion, its evidence, and where its proposals went. */
export function InvestigationCard({ m, onTaskClick }: { m: InvestigationMessage; onTaskClick?: (id: string) => void }) {
  const { t } = useTranslation()
  const r = m.report
  const images = (r.evidence ?? []).filter((e) => e.artifact && e.image)
  const files = (r.evidence ?? []).filter((e) => !e.image || !e.artifact)
  const routed = m.routed
  return (
    <ChatCard>
      <ChatCardText>
        <ChatCardMeta>
          <TaskRef id={m.taskId} title={m.title} onClick={onTaskClick} />
          <Pill tone="info">
            <Search className="size-3.5" aria-hidden />
            {t('investigation.label')}
          </Pill>
          <span>{t(`investigation.level.${r.evidence_level}`, { defaultValue: r.evidence_level })}</span>
        </ChatCardMeta>
        <ChatCardTitle>{m.title || t('investigation.title')}</ChatCardTitle>
        <ChatCardBody>
          <Markdown text={r.conclusion} />
        </ChatCardBody>
      </ChatCardText>
      <ChatCardInset>
        {images.length > 0 && (
          <div className="flex min-w-0 items-start gap-1.5 overflow-x-auto no-scrollbar">
            {images.map((e) => (
              <a
                key={e.artifact}
                href={api.artifactUrl(e.artifact!)}
                target="_blank"
                rel="noreferrer"
                title={e.note}
                className="flex w-28 shrink-0 flex-col gap-1 rounded-lg bg-muted p-1.5 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <img src={api.artifactUrl(e.artifact!)} alt={e.note || e.file} className="aspect-[4/3] w-full rounded-md object-cover object-top" loading="lazy" />
                <span className="line-clamp-2 text-xs text-muted-foreground">{e.note || e.file}</span>
              </a>
            ))}
          </div>
        )}
        {files.map((e) =>
          e.artifact ? (
            <a key={e.file} href={api.artifactUrl(e.artifact)} target="_blank" rel="noreferrer" className={cardRowClass}>
              <FileText className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{e.note || e.file}</span>
            </a>
          ) : (
            <div key={e.file} className={cardRowClass}>
              <FileText className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{e.note || e.file}</span>
            </div>
          ),
        )}
        {(r.need_evidence ?? []).length > 0 && (
          <div className="flex flex-col gap-1 rounded-lg bg-muted px-3 py-2 text-[13px]">
            <p className="flex items-center gap-1.5 font-medium">
              <MessageSquareWarning className="size-4 shrink-0 text-warning" aria-hidden />
              {t('investigation.needEvidence')}
            </p>
            <ul className="list-disc ps-5 text-muted-foreground">
              {r.need_evidence!.map((n) => (
                <li key={n} className="[overflow-wrap:anywhere]">{n}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">{t('investigation.needEvidenceHint')}</p>
          </div>
        )}
        {routed && (routed.tasks.length > 0 || routed.decisions.length > 0 || routed.memories.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted px-3 py-2 text-[13px] text-muted-foreground">
            <ListChecks className="size-4 shrink-0" aria-hidden />
            {routed.tasks.length > 0 && (
              <span className="flex flex-wrap items-center gap-1">
                {t('investigation.tasks')}
                {routed.tasks.map((id) => (
                  <TaskRef key={id} id={id} onClick={onTaskClick} />
                ))}
              </span>
            )}
            {routed.decisions.length > 0 && <span>{t('investigation.decisions', { count: routed.decisions.length })}</span>}
            {routed.memories.length > 0 && <span>{t('investigation.memories', { count: routed.memories.length })}</span>}
          </div>
        )}
      </ChatCardInset>
    </ChatCard>
  )
}
