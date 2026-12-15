import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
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
    <section aria-labelledby="review-hours-title" className="rounded-xl border bg-card p-1 text-[15px]">
      <div className="flex min-h-12 items-center gap-3 px-3">
        <div className="min-w-0 flex-1">
          <p id="review-hours-title">{t('reviewHours.title')}</p>
          <p className="text-xs text-muted-foreground">{on ? (allowed ? t('reviewHours.nowIn') : t('reviewHours.nowOut')) : t('reviewHours.off')}</p>
        </div>
        <Switch
          checked={on}
          aria-label={t('reviewHours.toggle')}
          disabled={save.isPending}
          onCheckedChange={(v) => put(v ? DEEPSEEK_OFF_PEAK : { retroWindows: [], retroWeekends: false })}
        />
      </div>
      {on && (
        <div className="space-y-2 px-3 pb-3">
          <ul className="space-y-2">
            {draft.map((r, i) => (
              <li key={i} className="flex items-center gap-2">
                <input
                  type="time"
                  required
                  value={r.start}
                  aria-label={t('reviewHours.start', { n: i + 1 })}
                  onChange={(e) => edit(i, 'start', e.target.value)}
                  onBlur={() => r.start && commit(draft)}
                  className="h-11 min-w-0 flex-1 rounded-lg border bg-background px-3 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                <span aria-hidden className="text-muted-foreground">–</span>
                <input
                  type="time"
                  required
                  value={r.end}
                  aria-label={t('reviewHours.end', { n: i + 1 })}
                  onChange={(e) => edit(i, 'end', e.target.value)}
                  onBlur={() => r.end && commit(draft)}
                  className="h-11 min-w-0 flex-1 rounded-lg border bg-background px-3 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                <Button
                  variant="ghost"
                  size="icon-touch"
                  aria-label={t('reviewHours.remove', { n: i + 1 })}
                  disabled={draft.length === 1}
                  onClick={() => commit(draft.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
          {draft.some((r) => r.start && r.end && minutes(r.end) < minutes(r.start)) && (
            <p className="text-xs text-muted-foreground">{t('reviewHours.overnight')}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {draft.length < MAX_RANGES && (
              <Button variant="outline" size="touch" onClick={() => commit([...draft, { start: '00:00', end: '08:00' }])}>
                <Plus />
                {t('reviewHours.add')}
              </Button>
            )}
            <Button variant="outline" size="touch" title={t('reviewHours.presetHint')} onClick={() => put(DEEPSEEK_OFF_PEAK)}>
              {t('reviewHours.preset')}
            </Button>
          </div>
          <div className="flex min-h-11 items-center gap-3">
            <span className="flex-1">{t('reviewHours.weekends')}</span>
            <Switch checked={weekends} aria-label={t('reviewHours.weekends')} disabled={save.isPending} onCheckedChange={(v) => put({ retroWeekends: v })} />
          </div>
          <p className="text-xs text-muted-foreground">{t('reviewHours.hint')}</p>
        </div>
      )}
    </section>
  )
}
