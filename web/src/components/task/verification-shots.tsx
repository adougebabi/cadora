import { EvidenceImage } from '@/components/common/evidence-image'
import type { Verification } from '@/lib/types'
import { useVerification } from '@/lib/queries'

export function MergeShots({ taskId }: { taskId: string }) {
  const result = useVerification(taskId)
  if (result.isError) return <p className="text-sm text-warning-ink">截图证据加载失败</p>
  if (!result.data) return <p className="text-sm text-muted-foreground">正在读取截图证据…</p>
  if (result.data.acceptanceResult?.runId && result.data.acceptanceResult.runId !== result.data.runId) {
    return <p className="text-sm text-warning-ink">本次验收未截到改动位置</p>
  }
  return <VerificationShots data={result.data} />
}

export function VerificationShots({ data }: { data: Verification }) {
  return (
    <div className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
      {data.screenshotIssue && <p className="text-sm text-warning-ink">{data.screenshotIssue}</p>}
      {!!data.screenshots.length && (
        <div className="grid grid-cols-2 items-start gap-3">
          {data.screenshots.map(({ name, viewport, artifactId }) => {
            if (!artifactId) return null
            const label = viewport ? `${name} · ${viewport}px` : name
            return (
              <EvidenceImage key={artifactId} artifactId={artifactId} alt={label} link caption={label}
                className="max-h-72 w-full rounded-lg border object-contain"
                captionClassName="block text-center text-xs text-primary-ink underline underline-offset-2" />
            )
          })}
        </div>
      )}
    </div>
  )
}
