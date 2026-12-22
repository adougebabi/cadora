import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Card } from '@/components/patterns'
import { cn } from '@/lib/utils'
import './token-usage-card.css'

export interface TokenUsagePoint {
  label: string
  total: number
  cached: number
  runs?: number
}

const CHART_W = 420
const CHART_H = 148
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

const compactFmt = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
const fullFmt = new Intl.NumberFormat('zh-CN')

function buildStepGeo(values: readonly number[], maxVal: number) {
  const count = Math.max(1, values.length)
  const stepW = CHART_W / count
  const safeMax = Math.max(1, maxVal)
  let line = ''
  const ys = values.map((v, i) => {
    const x0 = i * stepW
    const x1 = (i + 1) * stepW
    const y = CHART_H - (clamp(v, 0, safeMax) / safeMax) * (CHART_H - 18) - 4
    line += `${i === 0 ? 'M' : ' L'} ${x0.toFixed(1)} ${y.toFixed(1)} L ${x1.toFixed(1)} ${y.toFixed(1)}`
    return y
  })
  return {
    line,
    area: `${line} L ${CHART_W} ${CHART_H} L 0 ${CHART_H} Z`,
    ys,
    stepW,
  }
}

export function TokenUsageCard({
  title = 'Token 用量',
  rangeLabel,
  points,
  totals,
  className,
}: {
  title?: string
  rangeLabel: string
  points: readonly TokenUsagePoint[]
  totals: { total: number; cached: number; runs: number }
  className?: string
}) {
  const uid = useId().replace(/:/g, '')
  const [activeIdx, setActiveIdx] = useState<number | null>(null)
  const scrubRef = useRef<number | null>(null)
  useEffect(() => {
    scrubRef.current = activeIdx
  }, [activeIdx])

  const safePoints = useMemo<readonly TokenUsagePoint[]>(
    () => (points.length ? points : [{ label: rangeLabel, total: totals.total, cached: totals.cached, runs: totals.runs }]),
    [points, rangeLabel, totals.cached, totals.runs, totals.total],
  )

  const maxVal = useMemo(
    () => Math.max(1, ...safePoints.map((p) => Math.max(p.total, p.cached))),
    [safePoints],
  )

  const totalGeo = useMemo(
    () => buildStepGeo(safePoints.map((p) => p.total), maxVal),
    [safePoints, maxVal],
  )
  const cachedGeo = useMemo(
    () => buildStepGeo(safePoints.map((p) => p.cached), maxVal),
    [safePoints, maxVal],
  )
  const pointsKey = safePoints.map((p) => `${p.label}:${p.total}:${p.cached}:${p.runs}`).join('|')
  const geoRef = useRef({ totalGeo, cachedGeo })
  useEffect(() => {
    geoRef.current = { totalGeo, cachedGeo }
  }, [totalGeo, cachedGeo])
  const hasDrawnRef = useRef(false)

  const svgRef = useRef<SVGSVGElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const activeClipRef = useRef<SVGRectElement>(null)
  const mutedClipRef = useRef<SVGRectElement>(null)
  const mutedGroupRef = useRef<SVGGElement>(null)
  const cachedGroupRef = useRef<SVGGElement>(null)
  const crosshairRef = useRef<SVGLineElement>(null)
  const totalDotRef = useRef<SVGCircleElement>(null)
  const cachedDotRef = useRef<SVGCircleElement>(null)

  useEffect(() => {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const skipIntro = reduced || hasDrawnRef.current
    hasDrawnRef.current = true
    const startTs = performance.now()
    const initGeo = geoRef.current
    const s = {
      edge: skipIntro ? CHART_W : 0,
      gx: 0,
      gy: initGeo.totalGeo.ys[0] ?? CHART_H - 4,
      by: initGeo.cachedGeo.ys[0] ?? CHART_H - 4,
      tx: 0,
      ty: 0,
      muted: 0,
      tipShown: false,
    }
    let rafId = 0

    const tick = (now: number) => {
      const { totalGeo: curTotal, cachedGeo: curCached } = geoRef.current
      const elapsed = now - startTs
      const drawE = skipIntro ? 1 : clamp((elapsed - 120) / 900, 0, 1)
      const blueW = skipIntro ? 1 : clamp((elapsed - 520) / 480, 0, 1)
      const blueScaleY = blueW >= 1 ? 1 : 1 + 2.4 * (blueW - 1) ** 3 + 1.4 * (blueW - 1) ** 2

      cachedGroupRef.current?.setAttribute(
        'transform',
        blueScaleY === 1 ? '' : `translate(0 ${(CHART_H * (1 - blueScaleY)).toFixed(2)}) scale(1 ${blueScaleY.toFixed(4)})`,
      )

      const idx = scrubRef.current
      const scrubbing = idx !== null && drawE >= 1 && blueW >= 1
      const drawEase = drawE < 0.5 ? 4 * drawE ** 3 : 1 - (-2 * drawE + 2) ** 3 / 2
      const targetEdge = drawE < 1 ? CHART_W * drawEase : scrubbing ? (idx + 1) * curTotal.stepW : CHART_W

      s.edge = drawE < 1 || reduced ? targetEdge : lerp(s.edge, targetEdge, 0.24)
      s.muted = reduced ? (scrubbing ? 1 : 0) : lerp(s.muted, scrubbing ? 1 : 0, 0.24)

      activeClipRef.current?.setAttribute('width', String(Math.max(0, s.edge) + 0.5))
      mutedClipRef.current?.setAttribute('x', String(s.edge + 0.5))
      mutedClipRef.current?.setAttribute('width', String(Math.max(0, CHART_W - s.edge)))
      mutedGroupRef.current?.setAttribute('opacity', (s.muted * 0.28).toFixed(3))

      if (scrubbing && svgRef.current) {
        const targetX = (idx + 0.5) * curTotal.stepW
        const targetGy = curTotal.ys[idx] ?? CHART_H - 4
        const targetBy = curCached.ys[idx] ?? CHART_H - 4
        s.gx = reduced ? targetX : lerp(s.gx, targetX, 0.32)
        s.gy = reduced ? targetGy : lerp(s.gy, targetGy, 0.32)
        s.by = reduced ? targetBy : lerp(s.by, targetBy, 0.32)

        crosshairRef.current?.setAttribute('x1', s.gx.toFixed(1))
        crosshairRef.current?.setAttribute('x2', s.gx.toFixed(1))
        crosshairRef.current?.setAttribute('opacity', '1')
        totalDotRef.current?.setAttribute('cx', s.gx.toFixed(1))
        totalDotRef.current?.setAttribute('cy', s.gy.toFixed(1))
        totalDotRef.current?.setAttribute('opacity', '1')
        cachedDotRef.current?.setAttribute('cx', s.gx.toFixed(1))
        cachedDotRef.current?.setAttribute('cy', s.by.toFixed(1))
        cachedDotRef.current?.setAttribute('opacity', '1')

        if (tipRef.current) {
          const rect = svgRef.current.getBoundingClientRect()
          const px = s.gx * (rect.width / CHART_W)
          const tipW = tipRef.current.offsetWidth || 124
          const tipH = tipRef.current.offsetHeight || 56
          const targetTx = px + 12 + tipW > rect.width ? px - tipW - 12 : px + 12
          const targetTy = clamp(s.gy * (rect.height / CHART_H) - tipH / 2, 2, Math.max(2, rect.height - tipH - 2))
          s.tx = s.tipShown && !reduced ? lerp(s.tx, targetTx, 0.24) : targetTx
          s.ty = s.tipShown && !reduced ? lerp(s.ty, targetTy, 0.24) : targetTy
          s.tipShown = true
          tipRef.current.style.transform = `translate3d(${s.tx.toFixed(1)}px, ${s.ty.toFixed(1)}px, 0)`
        }
      } else {
        s.tipShown = false
        crosshairRef.current?.setAttribute('opacity', '0')
        totalDotRef.current?.setAttribute('opacity', '0')
        cachedDotRef.current?.setAttribute('opacity', '0')
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [pointsKey])

  const scrubByClientX = (clientX: number) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const idx = Math.floor(clamp((clientX - rect.left) / rect.width, 0, 0.9999) * safePoints.length)
    setActiveIdx(idx)
  }

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => scrubByClientX(e.clientX)
  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => scrubByClientX(e.clientX)
  const handlePointerLeave = () => setActiveIdx(null)

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!safePoints.length) return
    const last = safePoints.length - 1
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      setActiveIdx((prev) => (prev === null ? 0 : Math.min(last, prev + 1)))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setActiveIdx((prev) => (prev === null ? last : Math.max(0, prev - 1)))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setActiveIdx(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setActiveIdx(last)
    } else if (e.key === 'Escape') {
      setActiveIdx(null)
    }
  }

  const activePoint = activeIdx !== null ? safePoints[activeIdx] : null
  const displayTotal = activePoint ? activePoint.total : totals.total
  const displayCached = activePoint ? activePoint.cached : totals.cached
  const displayRuns = activePoint?.runs ?? totals.runs
  const cacheRate = displayTotal > 0 ? Math.round((displayCached / displayTotal) * 100) : 0

  return (
    <Card as="section" width="wide" density="compact" className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="font-semibold text-foreground">{title}</h3>
          <p className="text-xs text-muted-foreground tabular-nums">
            {activePoint ? activePoint.label : rangeLabel}
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2 rounded-full bg-[var(--ui-ink-3)]" />
            总用量
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2 rounded-full bg-[var(--ui-primary)]" />
            缓存命中
          </span>
        </div>
      </div>

      <div
        role="group"
        tabIndex={0}
        aria-label={`${title}趋势图，左右方向键或滑动查看明细`}
        className="token-usage-chart"
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerLeave={handlePointerLeave}
        onBlur={() => setActiveIdx(null)}
        onKeyDown={handleKeyDown}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          className="block h-auto w-full overflow-visible"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={`${uid}-total-grad`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--ui-ink-3)" stopOpacity="0.18" />
              <stop offset="100%" stopColor="var(--ui-ink-3)" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id={`${uid}-cached-grad`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--ui-primary)" stopOpacity="0.24" />
              <stop offset="100%" stopColor="var(--ui-primary)" stopOpacity="0.02" />
            </linearGradient>
            <clipPath id={`${uid}-active`}>
              <rect ref={activeClipRef} x="0" y="0" width={CHART_W} height={CHART_H} />
            </clipPath>
            <clipPath id={`${uid}-muted`}>
              <rect ref={mutedClipRef} x={CHART_W} y="0" width="0" height={CHART_H} />
            </clipPath>
          </defs>

          <g clipPath={`url(#${uid}-active)`}>
            <path d={totalGeo.area} fill={`url(#${uid}-total-grad)`} />
            <path d={totalGeo.line} fill="none" stroke="var(--ui-ink-3)" strokeWidth="1.75" strokeLinejoin="round" />
            <g ref={cachedGroupRef}>
              <path d={cachedGeo.area} fill={`url(#${uid}-cached-grad)`} />
              <path d={cachedGeo.line} fill="none" stroke="var(--ui-primary)" strokeWidth="2" strokeLinejoin="round" />
            </g>
          </g>

          <g ref={mutedGroupRef} clipPath={`url(#${uid}-muted)`} opacity="0">
            <path d={totalGeo.area} fill={`url(#${uid}-total-grad)`} />
            <path d={totalGeo.line} fill="none" stroke="var(--ui-ink-3)" strokeWidth="1.75" strokeLinejoin="round" />
            <path d={cachedGeo.area} fill={`url(#${uid}-cached-grad)`} />
            <path d={cachedGeo.line} fill="none" stroke="var(--ui-primary)" strokeWidth="2" strokeLinejoin="round" />
          </g>

          <line
            ref={crosshairRef}
            x1="0"
            y1="0"
            x2="0"
            y2={CHART_H}
            stroke="var(--ui-border-card)"
            strokeWidth="1"
            strokeDasharray="3 3"
            opacity="0"
          />
          <circle ref={totalDotRef} cx="0" cy="0" r="3.5" fill="var(--ui-surface-2)" stroke="var(--ui-ink-3)" strokeWidth="2" opacity="0" />
          <circle ref={cachedDotRef} cx="0" cy="0" r="4" fill="var(--ui-surface-2)" stroke="var(--ui-primary)" strokeWidth="2" opacity="0" />
        </svg>

        <div
          ref={tipRef}
          aria-hidden="true"
          data-visible={activePoint !== null}
          className="token-usage-tooltip text-xs tabular-nums"
        >
          {activePoint && (
            <div className="space-y-1">
              <p className="font-medium text-foreground">{activePoint.label}</p>
              <p className="flex items-center justify-between gap-3 text-muted-foreground">
                <span>总用量</span>
                <span className="font-medium text-foreground">{compactFmt.format(activePoint.total)}</span>
              </p>
              <p className="flex items-center justify-between gap-3 text-muted-foreground">
                <span>缓存</span>
                <span className="font-medium text-primary-ink">{compactFmt.format(activePoint.cached)}</span>
              </p>
            </div>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-3 gap-3 border-t pt-3 tabular-nums">
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">总 Token</dt>
          <dd className="mt-0.5 truncate text-base font-semibold text-foreground" title={`${fullFmt.format(displayTotal)} token`}>
            {compactFmt.format(displayTotal)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">缓存命中</dt>
          <dd className="mt-0.5 truncate text-base font-semibold text-primary-ink" title={`${fullFmt.format(displayCached)} token (${cacheRate}%)`}>
            {compactFmt.format(displayCached)}
            <span className="ms-1 text-xs font-normal text-muted-foreground">({cacheRate}%)</span>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">运行次数</dt>
          <dd className="mt-0.5 truncate text-base font-semibold text-foreground">
            {fullFmt.format(displayRuns)}
          </dd>
        </div>
      </dl>
    </Card>
  )
}
