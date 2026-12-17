import { Action, Text } from '@/components/patterns'
import { useTranslation } from 'react-i18next'
import { FileText, MessageSquareWarning, Search } from 'lucide-react'
import { Pill } from '@/components/common'
import { api } from '@/lib/backend'
import type { InvestigationMessage, Task } from '@/lib/types'
import { ChatCard, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle, ReportTaskRef } from './card'
import { Markdown } from './markdown'

export function InvestigationCard({ m, taskById, onTaskClick }: {
  m: InvestigationMessage
  taskById: Map<string, Task>
  onTaskClick?: (id: string) => void
}) {
  const { t } = useTranslation()
  const r = m.report
  const images = (r.evidence ?? []).filter((e) => e.artifact && e.image)
  const files = (r.evidence ?? []).filter((e) => !e.image || !e.artifact)
  const routed = m.routed
  return (
    <ChatCard>
      <ChatCardText>
        <ChatCardMeta>
          {onTaskClick ? <ReportTaskRef id={m.taskId} title={m.title} onClick={onTaskClick} /> : <span>{m.taskId}</span>}
          <Pill tone="neutral" icon={Search}>{t('investigation.title')}</Pill>
          <span className="basis-full @lg:ms-auto @lg:basis-auto">{t(`investigation.level.${r.evidence_level}`, { defaultValue: r.evidence_level })}</span>
        </ChatCardMeta>
        <ChatCardTitle>{m.title || t('investigation.title')}</ChatCardTitle>
        <ChatCardBody>
          <Markdown text={r.conclusion} />
        </ChatCardBody>
      </ChatCardText>
      {(images.length > 0 || files.length > 0 || !!r.need_evidence?.length) && <ChatCardInset>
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
            <Action
              key={e.file}
              render={<a href={api.artifactUrl(e.artifact)} target="_blank" rel="noreferrer" />}
              nativeButton={false}
              role="link"
              className="self-start"
            >
              <FileText aria-hidden />
              <span className="min-w-0">{e.note || e.file}</span>
            </Action>
          ) : (
            <div key={e.file} className="flex min-w-0 items-start gap-2 rounded-lg bg-muted/50 px-3 py-2.5 text-[13px]">
              <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{e.note || e.file}</span>
            </div>
          ),
        )}
        {(r.need_evidence ?? []).length > 0 && (
          <div className="flex flex-col gap-1 rounded-lg bg-muted px-3 py-2 text-[13px]">
            <p className="flex items-center gap-1.5 font-medium">
              <MessageSquareWarning className="size-4 shrink-0 text-warning-ink" aria-hidden />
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
      </ChatCardInset>}
      {routed && (routed.tasks.length > 0 || routed.decisions.length > 0 || routed.memories.length > 0) && (
        <Text kind="meta" render={<footer />} className="flex min-w-0 flex-wrap items-center gap-2">
          {routed.tasks.length > 0 && (
            <>
              <span>{t('investigation.tasks')}</span>
              {routed.tasks.map((id) => {
                const title = taskById.get(id)?.title
                return onTaskClick
                  ? <ReportTaskRef key={id} id={id} title={title} label={title} onClick={onTaskClick} />
                  : <span key={id}>{id} {title}</span>
              })}
            </>
          )}
          {routed.decisions.length > 0 && <span>{t('investigation.decisions', { count: routed.decisions.length })}</span>}
          {routed.memories.length > 0 && <span>{t('investigation.memories', { count: routed.memories.length })}</span>}
        </Text>
      )}
    </ChatCard>
  )
}
