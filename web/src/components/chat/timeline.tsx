import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { Message, Task } from '@/lib/types'
import { flashMessage, readAnchors, renderedRows, type Anchor } from './anchors'
import './timeline.css'

const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' })
type Point = Anchor & { y: number }

export function GroupTimeline({
  list,
  messages,
  tasks,
  release,
}: {
  list: RefObject<HTMLOListElement | null>
  messages: Message[]
  tasks?: Task[]
  release: () => void
}) {
  const [points, setPoints] = useState<Point[]>([])
  const [active, setActive] = useState('')
  const clicked = useRef<{ id: string; top: number } | null>(null)
  const [hint, setHint] = useState('')
  const [{ zone, height, length }, setSize] = useState({ zone: 0, height: 0, length: 0 })
  const rail = useRef<HTMLDivElement>(null)
  const [railTop, setRailTop] = useState(0)
  const [opened, setOpened] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => {
    const toggle = () => {
      setDismissed(false)
      setOpened((v) => !v)
    }
    const close = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.group-timeline')) setOpened(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHint('')
        setOpened(false)
        setDismissed(true)
      }
    }
    window.addEventListener('group-timeline-toggle', toggle)
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('group-timeline-toggle', toggle)
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  function jump(id: string) {
    const log = list.current
    const scroll = log?.closest<HTMLElement>('#group-chat-scroll')
    const row = log && renderedRows(log).get(id)
    if (!row || !scroll) return
    release()
    for (let parent = row.parentElement; parent && parent !== log; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement) parent.setAttribute('open', '')
    }
    const room = scroll.clientHeight - row.offsetHeight
    const inset = Math.max(8, Math.min(70, room / 2))
    const top = scroll.scrollTop + row.getBoundingClientRect().top - scroll.getBoundingClientRect().top - inset
    scroll.scrollTo({ top, behavior: 'instant' })
    setOpened(false)
    clicked.current = { id, top: scroll.scrollTop }
    setActive(id)
    setHint('')
    flashMessage(row)
  }

  useEffect(() => {
    const log = list.current
    const scroll = log?.closest<HTMLElement>('#group-chat-scroll')
    if (!log || !scroll) return
    let targets: { id: string; center: number }[] = []
    let timeout = 0,
      raf = 0
    function track() {
      const selection = clicked.current
      if (
        selection &&
        Math.abs(scroll!.scrollTop - selection.top) < 1 &&
        targets.some((t) => t.id === selection.id)
      )
        return
      clicked.current = null
      const center = scroll!.scrollTop + scroll!.clientHeight / 2
      let current = ''
      let distance = Infinity
      for (const t of targets) {
        const d = Math.abs(t.center - center)
        if (d < distance) {
          distance = d
          current = t.id
        }
      }
      setActive(current)
    }
    function update() {
      const rows = renderedRows(log!)
      const anchors = readAnchors(log!, { messages, tasks }, rows)
      const top = scroll!.getBoundingClientRect().top - scroll!.scrollTop
      targets = anchors.map((a) => {
        const r = rows.get(a.id)!.getBoundingClientRect()
        return { id: a.id, center: r.top - top + r.height / 2 }
      })
      const inset = parseFloat(getComputedStyle(scroll!).paddingTop) || 12
      const viewport = scroll!.clientHeight
      // Keep the whole gutter discoverable even when the visible track is short.
      const zone = Math.max(0, viewport - 2 * inset)
      const gap = window.matchMedia('(pointer: coarse)').matches ? 44 : 32
      const needed = targets.length * gap
      const height = Math.min(zone, Math.round(Math.min(viewport * 0.4, Math.max(viewport * 0.35, needed))))
      const length = Math.max(height, needed)
      // Reserve each hit area first. Distribute spare room between the first
      // and last anchors, even when all the actions are late in the conversation.
      const start = targets[0]?.center ?? 0
      const span = (targets.at(-1)?.center ?? start) - start
      const next = anchors.map((a, i) => {
        if (anchors.length === 1) return { ...a, y: length / 2 }
        const position = span > 0 ? (targets[i].center - start) / span : i / (anchors.length - 1)
        return { ...a, y: (i + 0.5) * gap + position * (length - needed) }
      })
      setPoints((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
      setSize((prev) =>
        prev.zone === zone && prev.height === height && prev.length === length
          ? prev
          : { zone, height, length },
      )
      track()
    }
    function schedule() {
      if (!timeout)
        timeout = window.setTimeout(() => {
          timeout = 0
          update()
        }, 90)
    }
    function onScroll() {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0
          track()
        })
    }
    const size = new ResizeObserver(schedule)
    size.observe(log)
    size.observe(scroll)
    const observer = new MutationObserver(schedule)
    observer.observe(log, {
      subtree: true,
      childList: true,
      attributeFilter: ['disabled', 'data-send-status', 'data-merge-confirmation', 'data-chat-pending', 'open'],
    })
    scroll.addEventListener('scroll', onScroll, { passive: true })
    schedule()
    return () => {
      scroll.removeEventListener('scroll', onScroll)
      observer.disconnect()
      size.disconnect()
      clearTimeout(timeout)
      cancelAnimationFrame(raf)
    }
  }, [list, messages, tasks])
  const current = points.find((p) => p.id === active)
  useEffect(() => {
    if (!current || !rail.current) return
    const r = rail.current
    if (current.y < r.scrollTop + 20 || current.y > r.scrollTop + r.clientHeight - 20)
      r.scrollTop = current.y - r.clientHeight / 2
  }, [current, height])
  if (!points.length || !height) return null
  const pending = points.filter((p) => p.pending).length
  return (
    <div className="group-timeline-slot" style={{ '--gt-zone': zone + 'px' } as CSSProperties}>
      <nav
        className="group-timeline"
        data-open={opened || undefined}
        data-dismissed={dismissed || undefined}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') setDismissed(false)
        }}
        onPointerLeave={() => {
          setHint('')
          setDismissed(false)
        }}
        aria-label={'群聊时间轴，' + pending + ' 项待处理'}
        style={{ height, top: (zone - height) / 2 }}
      >
        <span className="gt-track" aria-hidden="true" />
        <div
          ref={rail}
          className="gt-rail"
          onScroll={(e) => {
            setRailTop(e.currentTarget.scrollTop)
            setHint('')
          }}
        >
          <div style={{ height: length, position: 'relative' }}>
            {points.map((p) => {
              const timestamp = date.format(p.at) + ' ' + clock.format(p.at)
              const label = [p.pending ? '待处理' : '已处理', p.label, p.task, p.title, timestamp]
                .filter(Boolean)
                .join(' · ')
              return (
                <button
                  type="button"
                  className="gt-point"
                  key={p.id}
                  data-pending={p.pending}
                  data-anchor-id={p.id}
                  style={{ top: p.y }}
                  aria-label={label}
                  aria-current={p.id === active ? 'location' : undefined}
                  onPointerEnter={(e) => {
                    if (e.pointerType === 'mouse') setHint(p.id)
                  }}
                  onPointerLeave={() => setHint('')}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(':focus-visible')) {
                      setDismissed(false)
                      setHint(p.id)
                    }
                  }}
                  onBlur={() => setHint('')}
                  onClick={() => jump(p.id)}
                >
                  <span />
                </button>
              )
            })}
          </div>
        </div>
        {points
          .filter((p) => p.id === hint)
          .map((p) => (
            <div
              key={p.id}
              role="tooltip"
              className="gt-hint"
              style={{ top: Math.max(34, Math.min(height - 34, p.y - railTop)) }}
            >
              <div>
                <b>{p.pending ? p.label : '已处理'}</b> {p.task} <time>{clock.format(p.at)}</time>
              </div>
              <strong>{p.title}</strong>
            </div>
          ))}
      </nav>
    </div>
  )
}
