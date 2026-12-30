import { Link } from '@tanstack/react-router'
import { MarkdownReferences } from './markdown-references'
import { memo, useMemo, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { closeDangling, isFeedbackSettingsLink, parseBlocks, parseInline, type Block, type Inline } from '@/lib/markdown'

// Markdown body of a chat bubble (ui-spec C-14). Everything is built as React elements from parsed data:
// raw HTML in the source stays visible text and is never inserted into the DOM.

export type MarkdownTone = 'card' | 'primary'

/** Per-tone colours. `--md-surface` is the bubble's own background, used by the frozen first table column. */
const toneClass: Record<MarkdownTone, string> = {
  card: '[--md-surface:var(--card)] [--md-sunken:var(--muted)] [--md-subtle:var(--muted-foreground)] [--md-link:var(--ui-primary-ink)] [--md-line:var(--border)]',
  primary:
    '[--md-surface:var(--primary)] [--md-sunken:color-mix(in_oklab,var(--primary-foreground)_14%,var(--primary))] [--md-subtle:var(--primary-foreground)] [--md-link:var(--primary-foreground)] [--md-line:color-mix(in_oklab,var(--primary-foreground)_25%,var(--primary))]',
}

export function Markdown({ text, streaming, tone = 'card', lead, trail }: { text: string; streaming?: boolean; tone?: MarkdownTone; lead?: ReactNode; trail?: ReactNode }) {
  const blocks = useMemo(() => parseBlocks(text), [text])
  const last = blocks.length - 1
  return (
    <div className={cn('flex min-w-0 flex-col gap-2 leading-[1.6] [overflow-wrap:anywhere]', toneClass[tone])}>
      {lead && blocks[0]?.t !== 'p' && <div>{lead}</div>}
      {blocks.map((b, i) => (
        // Keys by position: while streaming only the last block changes, earlier ones keep their DOM (C4).
        <MdBlock key={i} block={b} streaming={streaming && i === last} lead={i === 0 && b.t === 'p' ? lead : undefined} trail={i === last && b.t === 'p' ? trail : undefined} />
      ))}
      {trail && blocks[last]?.t !== 'p' && <div>{trail}</div>}
    </div>
  )
}

const MdBlock = memo(
  function MdBlock({ block, streaming, lead, trail }: { block: Block; streaming?: boolean; lead?: ReactNode; trail?: ReactNode }) {
    return <BlockView block={block} streaming={streaming} lead={lead} trail={trail} />
  },
  (a, b) => a.block.src === b.block.src && a.streaming === b.streaming && a.lead === b.lead && a.trail === b.trail,
)

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {blocks.map((b, i) => (
        <BlockView key={i} block={b} />
      ))}
    </div>
  )
}

const headingClass = ['text-[17px]', 'text-base', 'text-[15px]', 'text-[15px]', 'text-[15px]', 'text-[15px]']

function BlockView({ block: b, streaming, lead, trail }: { block: Block; streaming?: boolean; lead?: ReactNode; trail?: ReactNode }) {
  switch (b.t) {
    case 'heading': {
      const H = `h${Math.min(b.level + 2, 6)}` as 'h3' // chat headings sit under the page and bubble hierarchy
      return <H className={cn('leading-[1.3] font-semibold text-balance', headingClass[b.level - 1], b.level === 1 && 'tracking-[-0.01em]')}>{renderInline(parseInline(streaming ? closeDangling(b.text) : b.text))}</H>
    }
    case 'p':
      return (
        <p className="text-pretty">
          {lead && <span className="mr-1">{lead}</span>}
          {renderInline(parseInline(streaming ? closeDangling(b.text) : b.text))}
          {trail && <span className="ml-1.5 align-middle">{trail}</span>}
        </p>
      )
    case 'code':
      return <CodeBlock lang={b.lang} text={b.text} />
    case 'list':
      return <ListView block={b} />
    case 'quote':
      return (
        <blockquote className="rounded-sm bg-(--md-sunken) px-3 py-2">
          <Blocks blocks={b.children} />
        </blockquote>
      )
    case 'table':
      return <TableView block={b} />
    case 'hr':
      return <hr className="my-1 border-(--md-line)" />
  }
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-sm bg-(--md-sunken)">
      {lang && <div className="px-3 pt-2 font-mono text-[11px] leading-none text-(--md-subtle)">{lang}</div>}
      {/* tabIndex: the scroll area can be scrolled from the keyboard. */}
      <pre tabIndex={0} className={cn('overflow-x-auto overscroll-x-contain px-3 pb-2.5', lang ? 'pt-1.5' : 'pt-2.5', 'font-mono text-[13px] leading-[1.5] outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset')}>
        <code className="whitespace-pre [overflow-wrap:normal]">{text}</code>
      </pre>
    </div>
  )
}

function ListView({ block: b }: { block: Extract<Block, { t: 'list' }> }) {
  const L = b.ordered ? 'ol' : 'ul'
  const wide = b.ordered && b.start + b.items.length - 1 >= 10
  return (
    <L className="flex flex-col gap-1" start={b.ordered && b.start !== 1 ? b.start : undefined}>
      {b.items.map((item, i) => (
        // Hanging marker column (ui-spec U-08): wrapped lines align with the text, not the marker.
        <li key={i} className={cn('grid items-baseline', wide ? 'grid-cols-[28px_minmax(0,1fr)]' : 'grid-cols-[20px_minmax(0,1fr)]')}>
          <span aria-hidden className={cn('text-(--md-subtle)', b.ordered && 'tabular-nums')}>
            {b.ordered ? `${b.start + i}.` : '•'}
          </span>
          {item.length ? <Blocks blocks={item} /> : <span />}
        </li>
      ))}
    </L>
  )
}

const alignClass = { left: 'text-left', center: 'text-center', right: 'text-right' } as const

/** Wide tables scroll inside the bubble with the first column frozen (ui-spec C-04, U-59). */
function TableView({ block: b }: { block: Extract<Block, { t: 'table' }> }) {
  const [scrolled, setScrolled] = useState(false)
  const cols = b.head.length
  const cell = (i: number) => cn('px-2.5 py-1.5 align-top', alignClass[b.align[i] ?? 'left'], i === 0 && 'sticky left-0 bg-(--md-surface)')
  return (
    <div
      tabIndex={0}
      onScroll={(e) => {
        const s = e.currentTarget.scrollLeft > 2
        if (s !== scrolled) setScrolled(s)
      }}
      className="-mx-1 min-w-0 overflow-x-auto overscroll-x-contain rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <table className="w-max border-separate border-spacing-0 text-[13px] leading-[1.5] tabular-nums">
        <thead>
          <tr>
            {b.head.map((h, i) => (
              <th key={i} scope="col" className={cn(cell(i), 'bg-(--md-sunken) font-medium first:rounded-l-sm last:rounded-r-sm')}>
                <div className="max-w-[22em]">{renderInline(parseInline(h))}</div>
                {i === 0 && <Seam on={scrolled} />}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {b.rows.map((r, ri) => (
            <tr key={ri}>
              {Array.from({ length: cols }, (_, i) => (
                <td key={i} className={cn(cell(i), 'border-t border-(--md-line)', ri === 0 && 'border-t-0')}>
                  {/* Cells keep their natural width up to ~22em, then wrap; the table scrolls instead of squeezing columns (C-04). */}
                  <div className="max-w-[22em]">{renderInline(parseInline(r[i] ?? ''))}</div>
                  {i === 0 && <Seam on={scrolled} />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Seam({ on }: { on: boolean }) {
  return <span aria-hidden className={cn('pointer-events-none absolute top-0 -right-3 bottom-0 w-3 bg-gradient-to-r from-black/8 to-transparent transition-opacity duration-150 dark:from-black/30', on ? 'opacity-100' : 'opacity-0')} />
}

export function InlineMarkdown({ text }: { text: string }) {
  return <span className={cn('[overflow-wrap:anywhere]', toneClass.card)}>{renderInline(parseInline(text))}</span>
}

function renderInline(xs: Inline[], references = true): ReactNode[] {
  return xs.map((x, i) => {
    switch (x.t) {
      case 'text':
        return references
          ? <MarkdownReferences.Consumer key={i}>{render => render ? render(x.v) : x.v}</MarkdownReferences.Consumer>
          : x.v
      case 'br':
        return <br key={i} />
      case 'code':
        return (
          <code key={i} className="rounded-sm bg-(--md-sunken) px-1 py-px font-mono text-[0.8125em]">
            {x.v}
          </code>
        )
      case 'strong':
        return (
          <strong key={i} className="font-semibold">
            {renderInline(x.c, references)}
          </strong>
        )
      case 'em':
        return <em key={i}>{renderInline(x.c, references)}</em>
      case 'del':
        return <del key={i}>{renderInline(x.c, references)}</del>
      case 'link': {
        const className = 'rounded-sm text-(--md-link) underline decoration-1 underline-offset-2 outline-none hover:decoration-2 focus-visible:ring-2 focus-visible:ring-ring/50'
        const local = x.href.startsWith('#/') || x.href.startsWith(`${window.location.origin}/`)
        const hashIndex = x.href.indexOf('#')
        if (local && hashIndex >= 0 && isFeedbackSettingsLink(x.href.slice(hashIndex))) {
          return <Link key={i} to="/settings" search={{ section: 'feedback' }} className={className}>{renderInline(x.c, false)}</Link>
        }
        return (
          <a key={i} href={x.href} target="_blank" rel="noopener noreferrer" className={className}>
            {renderInline(x.c, false)}
          </a>
        )
      }
    }
  })
}
