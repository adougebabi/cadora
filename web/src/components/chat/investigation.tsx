import { useState } from 'react'
import { pmReadingMode } from '@/components/chat/presentation'
import { EvidenceImage } from '@/components/common/evidence-image'
import { Action, SideSheet, Text } from '@/components/patterns'
import { CardActions } from './card-actions'
import { useTranslation } from 'react-i18next'
import { CircleCheck, FileText, Hourglass, CircleHelp, MessageSquareWarning, MessagesSquare, TriangleAlert } from 'lucide-react'
import { api } from '@/lib/backend'
import type { InvestigationMessage, Task } from '@/lib/types'
import { ChatCardBody, ChatCardEyebrow, ChatCardInset, ChatCardText, ChatCardTitle, ReportCard, SourceTaskRef, useGroupChatLayout } from './card'
import { Markdown } from './markdown'

/** The card's processing state: always a word plus an icon, never colour alone (C2). */
function investigationStatus(m: InvestigationMessage, group: boolean) {
  const routed = m.routed
  const walked = m.report?.journey?.status
  if (walked === 'pass') return { tone: 'success', icon: CircleCheck, label: '整个功能走通了' } as const
  if (walked === 'blocked') return { tone: 'warning', icon: MessageSquareWarning, label: '缺东西，走不下去' } as const
  if (walked) return { tone: 'warning', icon: TriangleAlert, label: '整个功能没走通' } as const
  if (routed?.errors?.length) return { tone: 'warning', icon: TriangleAlert, label: '分流出错' } as const
  if (group && !m.report) return { tone: 'warning', icon: TriangleAlert, label: '未附调查报告' } as const
  if (m.report?.need_evidence?.length) return { tone: 'warning', icon: MessageSquareWarning, label: '待补证据' } as const
  if (routed?.tasks?.length) return { tone: 'success', icon: CircleCheck, label: '已派生任务' } as const
  if (routed?.decisions?.length) return { tone: 'warning', icon: Hourglass, label: '待决定' } as const
  if (routed) return { tone: 'success', icon: CircleCheck, label: '已结案' } as const
  return { tone: 'neutral', icon: Hourglass, label: '待分流' } as const
}

interface CardProps {
  m: InvestigationMessage
  taskById: Map<string, Task>
  onTaskClick?: (id: string) => void
  onReply?: () => void
}

export function InvestigationCard({ m, taskById, onTaskClick, onReply }: CardProps) {
  const group = useGroupChatLayout()
  if (m.discuss) return <DiscussionCard m={m} taskById={taskById} onTaskClick={onTaskClick} onReply={onReply} />
  return <ReportedInvestigation m={m} taskById={taskById} onTaskClick={onTaskClick} group={group} />
}

/** A discussion's answer reads like a long reply: shown whole, and answered by quoting it. */
function DiscussionCard({ m, taskById, onTaskClick, onReply }: CardProps) {
  const title = m.title?.trim() || '讨论'
  return (
    <ReportCard quoted={pmReadingMode === 'full' && m.conversationId.startsWith('pm:')}>
      <ChatCardText>
        <ChatCardEyebrow icon={MessagesSquare} tone="primary">
          <SourceTaskRef id={m.taskId} task={taskById.get(m.taskId)} title={title} onClick={onTaskClick} />{' · 讨论'}
        </ChatCardEyebrow>
        <ChatCardBody>
          {m.report?.conclusion?.trim() ? <Markdown text={m.report.conclusion} /> : '这次讨论没有留下回答。'}
        </ChatCardBody>
      </ChatCardText>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-(--ui-space-8)">
        <Text kind="meta">引用这条回复就能接着讨论；讨论本身不会建任务。</Text>
        {onReply && <CardActions actions={[{ key: 'reply', label: '接着讨论', onClick: onReply }]} />}
      </div>
    </ReportCard>
  )
}

const journeyStatus: Record<string, string> = { pass: '走通', fail: '没走通', blocked: '走不下去', skipped: '没走到' }

function ReportedInvestigation({ m, taskById, onTaskClick, group }: Omit<CardProps, 'onReply'> & { group: boolean }) {
  const { t } = useTranslation()
  const r = m.report
  const evidence = r?.evidence ?? []
  const needed = r?.need_evidence ?? []
  const routed = m.routed
  const taskIds = routed?.tasks ?? []
  const quoted = pmReadingMode === 'full' && m.conversationId.startsWith('pm:')
  const routingErrors = group || quoted ? routed?.errors?.map(error => error.trim()).filter(Boolean) ?? [] : []
  const title = m.title?.trim() || (m.taskId && taskById.get(m.taskId)?.title) || '调查任务未提供标题'
  const level = r?.evidence_level && t(`investigation.level.${r.evidence_level}`, {
    defaultValue: '证据来源：结论未注明证据类型',
  })
  const reproduction = r?.reproduction?.trim()
  const status = investigationStatus(m, group)
  const [reportOpen, setReportOpen] = useState(false)
  const openFromReport = (id: string) => { setReportOpen(false); onTaskClick?.(id) }

  // Cadora Iris 调查建议 (04 / 12): status, conclusion, an evidence summary, and the next step.
  // The full report (every source, reproduction, routing notes) opens in a side panel.
  const summary = (r?.conclusion ?? '').replace(quoted ? /[#>*`]+/g : /[#>*`_-]+/g, ' ').split(/\n\s*\n/)[0]?.replace(/\s+/g, ' ').trim()
  const points = [
    ...evidence.slice(0, 2).map(e => e.note?.trim() || e.file?.trim() || (e.task_id ? `关联任务 ${e.task_id}` : '调查附件')),
    ...(reproduction ? [`复现：${reproduction.split('\n')[0]}`] : []),
  ].slice(0, 3)
  return (
    <ReportCard quoted={quoted}>
      <ChatCardText>
        <div className="flex min-w-0 items-center gap-(--ui-space-8)">
          <ChatCardEyebrow icon={CircleHelp} tone={status.tone === 'warning' ? 'warning' : status.tone === 'success' ? 'success' : 'primary'}>
            {m.taskId
              ? <SourceTaskRef id={m.taskId} task={taskById.get(m.taskId)} title={title} onClick={onTaskClick} />
              : '结论未关联调查任务'}
            {' · '}{r?.journey ? '走通验收' : t('investigation.title')} · <span data-investigation-status="">{status.label}</span>
          </ChatCardEyebrow>
        </div>
        {(!quoted || !summary) && <ChatCardTitle>{title}</ChatCardTitle>}
        <ChatCardBody className="line-clamp-3">{summary || '本次调查未提供结论摘要。'}</ChatCardBody>
      </ChatCardText>
      {!quoted && (points.length > 0 || needed.length > 0) && (
        <ChatCardInset>
          <ul className="grid gap-(--ui-space-8)" aria-label="证据摘要">
            {points.map((point, index) => (
              <li key={index} className="flex min-w-0 gap-(--ui-space-8) text-(length:--ui-text-detail) text-(--ui-ink-2) before:mt-(--ui-space-8) before:size-(--ui-space-4) before:shrink-0 before:rounded-full before:bg-current">
                <span className="min-w-0 line-clamp-2 [overflow-wrap:anywhere]">{point}</span>
              </li>
            ))}
            {needed.length > 0 && (
              <li className="flex min-w-0 items-center gap-(--ui-space-6) text-(length:--ui-text-detail) text-(--ui-warning-ink)">
                <MessageSquareWarning className="size-(--ui-icon-sm) shrink-0" aria-hidden />{t('investigation.needEvidence')} · {needed.length} 项
              </li>
            )}
          </ul>
        </ChatCardInset>
      )}
      {routingErrors.length > 0 && (
        <p className="flex items-center gap-(--ui-space-6) text-(length:--ui-text-3) text-(--ui-warning-ink)"><TriangleAlert className="size-(--ui-icon-sm) shrink-0" aria-hidden />部分调查结果未能记录，见完整报告</p>
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-(--ui-space-8)">
        {(!quoted || taskIds.length > 0 || !!routed?.decisions?.length) && <Text kind="meta" data-slot="investigation-recorded">
          {taskIds.length > 0 ? (group ? `已记录待办：${taskIds.length} 项` : `已记录主线任务：${taskIds.join('、')}`)
            : routed?.decisions?.length ? t('investigation.decisions', { count: routed.decisions.length })
            : r?.journey ? '按真实用法走过一遍，每一步见完整报告。'
            : routed ? '本次调查未记录主线任务。' : group && !r ? '这条消息未附调查报告。' : '等待分流'}
        </Text>}
        <CardActions actions={[
          { key: 'report', label: '查看完整报告', onClick: () => setReportOpen(true) },
          ...(taskIds[0] ? [{ key: 'task', label: taskIds.length > 1 ? `查看 ${taskIds.length} 个任务` : '查看任务', tone: 'primary' as const, onClick: () => onTaskClick?.(taskIds[0]) }] : []),
        ]} />
      </div>
      <SideSheet open={reportOpen} onOpenChange={setReportOpen} title="调查报告" description={`${title} · ${level || '证据来源：结论未注明证据类型'}`}>
        <div className="grid min-w-0 gap-(--ui-space-16)">
          <div className={group ? '[&>*]:[--md-sunken:var(--ui-surface-2)]!' : undefined}>
            {r?.conclusion?.trim() ? <Markdown text={r.conclusion} /> : '本次调查未提供结论摘要。'}
          </div>
          {!!r?.journey?.steps?.length && (
            <ol className="grid list-decimal gap-(--ui-space-8) ps-5 [overflow-wrap:anywhere]" aria-label="走的每一步">
              {r.journey.steps.map((step, index) => (
                <li key={index}><span className="font-medium">{journeyStatus[step.status] ?? '状态未知'}</span> · {step.step}{step.note && <Text kind="meta" render={<p />}>{step.note}</Text>}</li>
              ))}
            </ol>
          )}
      <Text kind="meta" render={<div />} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">证据来源</span>
          {evidence.length === 0 && <span>本次调查未附上可查看的证据。</span>}
          {evidence.map((e, index) => {
            const label = e.note?.trim() || e.file?.trim()
            if (e.task_id) {
              return <SourceTaskRef key={index} id={e.task_id} task={taskById.get(e.task_id)} source={label} onClick={openFromReport} />
            }
            if (e.artifact && e.image) {
              return (
                <a
                  key={index}
                  href={api.artifactUrl(e.artifact)}
                  target="_blank"
                  rel="noreferrer"
                  title={label}
                  className="flex w-28 max-w-full flex-col gap-1 rounded-md focus-visible:outline-2 focus-visible:outline-(--ui-focus)"
                >
                  <EvidenceImage artifactId={e.artifact} alt={label || '调查证据截图'} className="aspect-[4/3] w-full rounded-md object-cover object-top" />
                  {label && <span className="line-clamp-2 [overflow-wrap:anywhere]">{label}</span>}
                </a>
              )
            }
            if (e.artifact) {
              return (
                <Action
                  key={index}
                  render={<a href={api.artifactUrl(e.artifact)} target="_blank" rel="noreferrer" />}
                  nativeButton={false}
                  role="link"
                  size="compact"
                  variant="secondary"
                  className="min-w-0"
                >
                  <FileText aria-hidden />
                  <span className="min-w-0 truncate" title={label}>{label || '查看调查附件'}</span>
                </Action>
              )
            }
            return (
              <span key={index} className="inline-flex min-w-0 items-start gap-1.5 [overflow-wrap:anywhere]">
                <FileText className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0">{label || '证据条目未附文件或任务链接。'}</span>
              </span>
            )
          })}
        </Text>
  
        <ChatCardBody className="flex items-start gap-1.5">
          <FileText className="mt-0.5 size-4 shrink-0 text-(--ui-ink-3)" aria-hidden />
          <p className="min-w-0">
            <span className="font-medium text-(--ui-ink-1)">现象复现：</span>
            {reproduction || (evidence.length > 0 ? '本次调查没有单独写复现说明，依据见上方证据来源。' : group ? '本次调查没有记录复现过程，也未附证据。' : '本次调查没有复现到问题，也未附证据。')}
          </p>
        </ChatCardBody>
  
        {needed.length > 0 && (
          <ChatCardBody>
            <p className="flex items-center gap-1.5 font-medium text-(--ui-warning-ink)">
              <MessageSquareWarning className="size-4 shrink-0" aria-hidden />
              {t('investigation.needEvidence')}
            </p>
            <ul className="list-disc ps-5">
              {needed.map((item) => <li key={item}>{item}</li>)}
            </ul>
            <Text kind="meta">{t('investigation.needEvidenceHint')}</Text>
          </ChatCardBody>
        )}
  
        {taskIds.length > 0 && (
          <div className="grid min-w-0 gap-1">
            {taskIds.map((id) => {
              const task = taskById.get(id)
              return (
                <div key={id} className="flex min-w-0 items-center gap-(--ui-space-4)">
                  <Text kind="meta" className="shrink-0 whitespace-nowrap">已派生主线任务：</Text>
                  <SourceTaskRef id={id} task={task} label={task?.title?.trim() || '查看任务详情'} onClick={openFromReport} />
                </div>
              )
            })}
          </div>
        )}
        {routingErrors.length > 0 && (
          <ChatCardBody className="flex items-start gap-1.5 text-(--ui-warning-ink)">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-medium">部分调查结果未能记录：</p>
              {routingErrors.map((error, index) => <p key={index}>{error}</p>)}
            </div>
          </ChatCardBody>
        )}
        <Text kind="meta" render={<footer />} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {taskIds.length > 0 ? (
            <span data-slot="investigation-recorded">{group ? `已记录待办：${taskIds.length} 项` : `已记录主线任务：${taskIds.join('、')}`}</span>
          ) : (
            <span>{routed?.errors?.length ? '主线任务未记录，调查分流时遇到了问题。' : routed ? '本次调查未记录主线任务。' : group && !r ? '这条消息未附调查报告，无法显示派生任务。' : '调查结论尚未附上主线任务记录。'}</span>
          )}
          {!!routed?.decisions?.length && <span>{t('investigation.decisions', { count: routed.decisions.length })}</span>}
          {!!routed?.memories?.length && <span>{t('investigation.memories', { count: routed.memories.length })}</span>}
        </Text>
          </div>
      </SideSheet>
    </ReportCard>
  )
}
