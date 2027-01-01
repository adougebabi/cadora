import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

type Source = { src?: string; html?: string }

/**
 * A design at one width, or the desktop and phone widths side by side (stacked on a phone screen). Each
 * frame is its own copy of the design: clicking in one leaves the other alone.
 */
export function PreviewFrames({ widths, className, ...source }: Source & { widths: number[]; className?: string }) {
  if (widths.length === 1) return <Frame {...source} width={widths[0]} className={className} />
  return (
    <div data-slot="preview-pair" className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      {widths.map(width => <Frame key={width} {...source} width={width} className={className} />)}
    </div>
  )
}

// Keep the iframe's actual CSS viewport at the chosen breakpoint, even on a phone.
function Frame({ src, html, width, className }: Source & { width: number; className?: string }) {
  const container = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  useLayoutEffect(() => {
    const node = container.current!
    setAvailable(node.clientWidth)
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const scale = Math.min(1, available / width)
  return (
    <div ref={container} className={cn('flex h-[clamp(20rem,50svh,40rem)] w-full min-w-0 justify-center overflow-hidden rounded-lg bg-muted', className)}>
      {scale > 0 && <iframe title={`内嵌原型 ${width}px`} sandbox="allow-scripts" src={src} srcDoc={src ? undefined : html}
        className="shrink-0 origin-top bg-background" style={{ width, height: `${100 / scale}%`, transform: `scale(${scale})` }} />}
    </div>
  )
}
