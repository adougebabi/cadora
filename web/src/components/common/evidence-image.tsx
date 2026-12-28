import { ImageOff } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { api } from '@/lib/backend'
import { cn } from '@/lib/utils'

/**
 * One evidence screenshot (an artifact): lazy loading, alt text, and the same 「截图加载失败」
 * placeholder everywhere. Sizing and cropping come from className; grouping and before/after
 * pairing stay with the caller. With `link`, the image opens full size in a new tab.
 */
export function EvidenceImage({ artifactId, alt, className, link, caption, captionClassName, captionFirst }: {
  artifactId: string
  alt: string
  className?: string
  link?: boolean
  caption?: ReactNode
  captionClassName?: string
  /** The caption reads as a label above the image instead of under it. */
  captionFirst?: boolean
}) {
  const [failed, setFailed] = useState(false)
  const url = api.artifactUrl(artifactId)
  const image = failed
    ? (
      <span role="img" aria-label={`${alt}（截图加载失败）`} data-evidence-failed=""
        className={cn('grid min-h-(--ui-space-96) place-items-center content-center gap-(--ui-space-4) bg-muted text-(length:--ui-text-3) text-muted-foreground', className)}>
        <ImageOff className="size-(--ui-icon-md)" aria-hidden />
        截图加载失败
      </span>
    )
    : <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} className={cn('bg-muted', className)} />
  const label = caption && <span className={captionClassName}>{caption}</span>
  const body = caption ? (captionFirst ? <>{label}{image}</> : <>{image}{label}</>) : image
  if (!link || failed) return caption ? <span className="block min-w-0 space-y-1.5">{body}</span> : image
  return <a href={url} target="_blank" rel="noreferrer" className="block min-w-0 space-y-1.5">{body}</a>
}
