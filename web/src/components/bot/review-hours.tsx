import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, Control, ListRow, SwitchField } from '@/components/patterns'
import { useProject, useSaveSettings } from '@/lib/queries'
import { DEEPSEEK_OFF_PEAK, clockMinutes as minutes, reviewAllowed } from '@/lib/review-hours'
import type { TimeRange } from '@/lib/types'

const MAX_RANGES = 4

/** PM's review hours: when the weekly retrospective and the metric patrol may call the model. */
export function ReviewHours({ projectId }: { projectId: string }) {
  const project = useProject(projectId)
  if (!project.data) return null
  const saved = project.data.settings.retroWindows ?? []
  // Keyed by what is saved, so the draft starts over whenever the saved ranges change.
  return <ReviewHoursCard key={JSON.stringify(saved)} projectId={projectId} saved={saved} weekends={project.data.settings.retroWeekends ?? false} />
}

function ReviewHoursCard({ projectId, saved, weekends }: { projectId: string; saved: TimeRange[]; weekends: boolean }) {
  const { t } = useTranslation()
  const save = useSaveSettings(projectId)
  const [draft, setDraft] = useState<TimeRange[]>(saved)
  const savedKey = JSON.stringify(saved)

  const on = saved.length > 0
  const put = (patch: { retroWindows?: TimeRange[]; retroWeekends?: boolean }) =>
    save.mutate(patch, { onError: (e) => toast.error(e.message || t('settings.saveFailed')) })
  const commit = (next: TimeRange[]) => {
    setDraft(next)
    if (JSON.stringify(next) !== savedKey) put({ retroWindows: next })
  }
  const edit = (i: number, key: keyof TimeRange, v: string) => setDraft(draft.map((r, j) => (j === i ? { ...r, [key]: v } : r)))
  const allowed = reviewAllowed(saved, weekends)

  return (
    <Card as="section" aria-label={t('reviewHours.title')}>
      <SwitchField
        id={`review-hours-enabled-${projectId}`}
        label={t('reviewHours.title')}
        hint={on ? (allowed ? t('reviewHours.nowIn') : t('reviewHours.nowOut')) : t('reviewHours.off')}
        checked={on}
        aria-label={t('reviewHours.toggle')}
        disabled={save.isPending}
        onCheckedChange={(v) => put(v ? DEEPSEEK_OFF_PEAK : { retroWindows: [], retroWeekends: false })}
      />
      {on && (
        <div className="space-y-2">
          <ul className="space-y-2">
            {draft.map((r, i) => (
              <ListRow as="li" key={i}>
                <div className="flex min-w-0 flex-[1_1_15rem] flex-wrap items-center gap-2">
                  <Control kind="input"
                    type="time"
                    required
                    value={r.start}
                    aria-label={t('reviewHours.start', { n: i + 1 })}
                    onChange={(e) => edit(i, 'start', e.target.value)}
                    onBlur={() => r.start && commit(draft)}
                    className="flex-[1_1_6.5rem]"
                  />
                  <span aria-hidden>–</span>
                  <Control kind="input"
                    type="time"
                    required
                    value={r.end}
                    aria-label={t('reviewHours.end', { n: i + 1 })}
                    onChange={(e) => edit(i, 'end', e.target.value)}
                    onBlur={() => r.end && commit(draft)}
                    className="flex-[1_1_6.5rem]"
                  />
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label={t('reviewHours.remove', { n: i + 1 })}
                  disabled={draft.length === 1}
                  onClick={() => commit(draft.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
              </ListRow>
            ))}
          </ul>
          {draft.some((r) => r.start && r.end && minutes(r.end) < minutes(r.start)) && (
            <p className="text-xs text-muted-foreground">{t('reviewHours.overnight')}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {draft.length < MAX_RANGES && (
              <Button variant="secondary" size="sm" onClick={() => commit([...draft, { start: '00:00', end: '08:00' }])}>
                <Plus />
                {t('reviewHours.add')}
              </Button>
            )}
            <Button variant="secondary" size="sm" title={t('reviewHours.presetHint')} onClick={() => put(DEEPSEEK_OFF_PEAK)}>
              {t('reviewHours.preset')}
            </Button>
          </div>
          <SwitchField id={`review-hours-weekends-${projectId}`} label={t('reviewHours.weekends')}
            checked={weekends} disabled={save.isPending} onCheckedChange={(v) => put({ retroWeekends: v })} />
          <p className="text-xs text-muted-foreground">{t('reviewHours.hint')}</p>
        </div>
      )}
    </Card>
  )
}
