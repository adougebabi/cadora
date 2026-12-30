// A small Markdown parser for chat bubbles (CommonMark/GFM subset). It only builds a tree of plain data;
// the React renderer turns it into elements, so raw HTML in a message is never interpreted — it stays text.
//
// Supported: ATX headings, paragraphs (single newlines become line breaks, as people expect in chat),
// bullet / ordered lists (nested), fenced code blocks, GFM pipe tables, blockquotes, thematic breaks,
// and inline code, **strong**, *em*, ~~del~~, [links](url), bare https:// links and <https://autolinks>.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong' | 'em' | 'del'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'br' }

export type Align = 'left' | 'center' | 'right' | null

export type Block =
  | { t: 'heading'; level: number; text: string; src: string }
  | { t: 'p'; text: string; src: string }
  | { t: 'code'; lang: string; text: string; open: boolean; src: string }
  | { t: 'list'; ordered: boolean; start: number; items: Block[][]; src: string }
  | { t: 'quote'; children: Block[]; src: string }
  | { t: 'table'; align: Align[]; head: string[]; rows: string[][]; src: string }
  | { t: 'hr'; src: string }

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const QUOTE = /^ {0,3}> ?(.*)$/
const ITEM = /^( {0,12})([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/
const TABLE_DELIM = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/

const isBlank = (s: string) => /^[ \t]*$/.test(s)
const indentOf = (s: string) => s.length - s.trimStart().length

function isTableStart(lines: string[], i: number) {
  return i + 1 < lines.length && lines[i].includes('|') && TABLE_DELIM.test(lines[i + 1]) && lines[i + 1].includes('-') && (lines[i + 1].includes('|') || splitRow(lines[i]).length === 1)
}

function startsBlock(lines: string[], i: number) {
  const l = lines[i]
  if (FENCE.test(l) || HR.test(l) || QUOTE.test(l) || isTableStart(lines, i)) return true
  const h = HEADING.exec(l)
  if (h && (h[2] !== undefined || /#$/.test(l.trim()))) return true
  const m = ITEM.exec(l)
  // A list interrupts a paragraph only with content, and an ordered one only when it starts at 1 (CommonMark).
  return !!m && indentOf(l) < 4 && !!m[4] && (/^[-*+]$/.test(m[2]) || /^1[.)]$/.test(m[2]))
}

/** Splits a table row on unescaped pipes outside inline code. */
export function splitRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  let tick = 0
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|'
      i++
    } else if (ch === '`') {
      let n = 0
      while (s[i + n] === '`') n++
      tick = tick === n ? 0 : tick || n
      cur += '`'.repeat(n)
      i += n - 1
    } else if (ch === '|' && !tick) {
      cells.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  cells.push(cur.trim())
  return cells
}

export function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (isBlank(line)) {
      i++
      continue
    }
    const start = i

    const fence = FENCE.exec(line)
    if (fence) {
      const mark = fence[1]
      const pad = indentOf(line)
      const body: string[] = []
      let open = true
      i++
      while (i < lines.length) {
        const l = lines[i]
        if (new RegExp(`^ {0,3}${mark[0] === '`' ? '`' : '~'}{${mark.length},}[ \\t]*$`).test(l)) {
          open = false
          i++
          break
        }
        body.push(l.slice(Math.min(pad, indentOf(l))))
        i++
      }
      out.push({ t: 'code', lang: fence[2], text: body.join('\n'), open, src: lines.slice(start, i).join('\n') })
      continue
    }

    const h = HEADING.exec(line)
    if (h && (h[2] !== undefined || /#$/.test(line.trim()))) {
      const text = (h[2] ?? '').replace(/(?:^|[ \t]+)#+[ \t]*$/, '')
      out.push({ t: 'heading', level: h[1].length, text, src: line })
      i++
      continue
    }

    if (HR.test(line)) {
      out.push({ t: 'hr', src: line })
      i++
      continue
    }

    if (QUOTE.test(line)) {
      const body: string[] = []
      while (i < lines.length && !isBlank(lines[i])) {
        const q = QUOTE.exec(lines[i])
        // Lines without ">" continue the quote's paragraph (lazy continuation).
        if (!q && startsBlock(lines, i)) break
        body.push(q ? q[1] : lines[i])
        i++
      }
      out.push({ t: 'quote', children: parseBlocks(body.join('\n')), src: lines.slice(start, i).join('\n') })
      continue
    }

    if (isTableStart(lines, i)) {
      const head = splitRow(line)
      const align: Align[] = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null))
      const rows: string[][] = []
      i += 2
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]))
        i++
      }
      out.push({ t: 'table', align, head, rows, src: lines.slice(start, i).join('\n') })
      continue
    }

    const item = ITEM.exec(line)
    if (item && indentOf(line) < 4) {
      const ordered = !/^[-*+]$/.test(item[2])
      const delim = item[2].slice(-1)
      const items: Block[][] = []
      while (i < lines.length) {
        const m = ITEM.exec(lines[i])
        if (!m || indentOf(lines[i]) >= 4 || ordered !== !/^[-*+]$/.test(m[2]) || m[2].slice(-1) !== delim) break
        const markerEnd = m[1].length + m[2].length
        const gap = m[3]?.length ?? 1
        const col = markerEnd + (gap > 4 || !m[4] ? 1 : gap)
        const body: string[] = [m[4] ?? '']
        i++
        while (i < lines.length) {
          const l = lines[i]
          if (isBlank(l)) {
            let j = i
            while (j < lines.length && isBlank(lines[j])) j++
            if (j < lines.length && indentOf(lines[j]) >= col) {
              for (; i < j; i++) body.push('')
              continue
            }
            break
          }
          const sub = ITEM.exec(l)
          if (indentOf(l) >= col) body.push(l.slice(col))
          else if (sub && indentOf(l) > m[1].length + 1) body.push(l.slice(indentOf(l))) // loosely indented child list
          else if (sub || startsBlock(lines, i) || isBlank(body[body.length - 1])) break
          else body.push(l.trim()) // lazy continuation of the item's paragraph
          i++
        }
        items.push(parseBlocks(body.join('\n')))
        // Blank lines between items keep the same list going.
        let j = i
        while (j < lines.length && isBlank(lines[j])) j++
        const next = j < lines.length ? ITEM.exec(lines[j]) : null
        if (j > i && next && indentOf(lines[j]) < 4 && ordered === !/^[-*+]$/.test(next[2]) && next[2].slice(-1) === delim) i = j
      }
      out.push({ t: 'list', ordered, start: ordered ? parseInt(item[2], 10) : 1, items, src: lines.slice(start, i).join('\n') })
      continue
    }

    const para: string[] = [line.trim()]
    i++
    while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines, i)) {
      // A "---" / "===" under a paragraph would be a setext heading; keep it simple and read "---" as a rule.
      para.push(lines[i].trim())
      i++
    }
    out.push({ t: 'p', text: para.join('\n'), src: lines.slice(start, i).join('\n') })
  }
  return out
}

// ---------- inline ----------

const PUNCT = /[!-/:-@[-`{-~]/
const URL_RE = /^(?:https?:\/\/|www\.)[^\s<>"'`\u0080-\uffff]*[^\s<>"'`.,:;!?)\]}\u0080-\uffff]/i
const WORD = /[\p{L}\p{N}]/u

export function isFeedbackSettingsLink(hash: string) {
  const [path, query] = hash.split('?')
  const search = new URLSearchParams(query)
  if (path === '#/settings') return search.get('section') === 'feedback'
  return /^#\/p\/[^/]+\/settings\/?$/.test(path) && search.get('tab') === 'feedback'
}

/** Web, mail and local feedback links are clickable. Other schemes and relative paths render as text. */
export function safeHref(raw: string): string | null {
  const url = raw.trim()
  if (isFeedbackSettingsLink(url)) return url
  if (/^www\./i.test(url)) return `https://${url}`
  return /^(?:https?:\/\/|mailto:)/i.test(url) ? url : null
}

function findClose(s: string, from: number, marker: string): number {
  for (let k = from; k < s.length; k++) {
    if (s[k] === '\\') {
      k++
      continue
    }
    if (s[k] === '`') {
      let n = 0
      while (s[k + n] === '`') n++
      const end = s.indexOf('`'.repeat(n), k + n)
      if (end > 0) k = end + n - 1
      continue
    }
    if (s.startsWith(marker, k) && k > from && !/\s/.test(s[k - 1])) {
      // "_" only closes at a word boundary (snake_case stays as is).
      if (marker[0] === '_' && WORD.test(s[k + marker.length] ?? '')) continue
      if (marker === '*' && s[k + 1] === '*') {
        k++
        continue
      }
      return k
    }
  }
  return -1
}

function pushText(out: Inline[], v: string) {
  const last = out[out.length - 1]
  if (last?.t === 'text') last.v += v
  else out.push({ t: 'text', v })
}

export function parseInline(s: string): Inline[] {
  const out: Inline[] = []
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    const prev = s[i - 1] ?? ''

    if (ch === '\\' && i + 1 < s.length && PUNCT.test(s[i + 1])) {
      pushText(out, s[i + 1])
      i += 2
      continue
    }
    if (ch === '\\' && s[i + 1] === '\n') {
      out.push({ t: 'br' })
      i += 2
      continue
    }
    if (ch === '\n') {
      const last = out[out.length - 1]
      if (last?.t === 'text') last.v = last.v.replace(/[ \t]+$/, '')
      out.push({ t: 'br' })
      i++
      continue
    }

    if (ch === '`') {
      let n = 0
      while (s[i + n] === '`') n++
      const end = s.indexOf('`'.repeat(n), i + n)
      if (end > 0 && s[end + n] !== '`') {
        let v = s.slice(i + n, end).replace(/\n/g, ' ')
        if (/^ .*[^ ].* $/.test(v)) v = v.slice(1, -1)
        out.push({ t: 'code', v })
        i = end + n
        continue
      }
      pushText(out, '`'.repeat(n))
      i += n
      continue
    }

    if (ch === '[') {
      const link = matchLink(s, i)
      if (link) {
        const href = safeHref(link.href)
        const c = parseInline(link.label)
        if (href) out.push({ t: 'link', href, c })
        else
          for (const x of c) {
            if (x.t === 'text') pushText(out, x.v)
            else out.push(x)
          }
        i = link.end
        continue
      }
    }

    if (ch === '<') {
      const m = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(s.slice(i))
      if (m) {
        out.push({ t: 'link', href: m[1], c: [{ t: 'text', v: m[1].replace(/^mailto:/i, '') }] })
        i += m[0].length
        continue
      }
    }

    if ((ch === 'h' || ch === 'H' || ch === 'w' || ch === 'W') && !/[A-Za-z0-9/.:@-]/.test(prev)) {
      const m = URL_RE.exec(s.slice(i))
      if (m) {
        const href = safeHref(m[0])
        if (href) {
          out.push({ t: 'link', href, c: [{ t: 'text', v: m[0] }] })
          i += m[0].length
          continue
        }
      }
    }

    if (ch === '*' || ch === '_' || ch === '~') {
      const double = s[i + 1] === ch
      if (ch === '~' && !double) {
        pushText(out, ch)
        i++
        continue
      }
      const marker = double ? ch + ch : ch
      const after = s[i + marker.length] ?? ''
      const leftOk = after !== '' && !/\s/.test(after) && !(ch === '_' && WORD.test(prev))
      if (leftOk) {
        const end = findClose(s, i + marker.length, marker)
        if (end > 0) {
          const t = ch === '~' ? 'del' : double ? 'strong' : 'em'
          out.push({ t, c: parseInline(s.slice(i + marker.length, end)) })
          i = end + marker.length
          continue
        }
      }
      pushText(out, marker)
      i += marker.length
      continue
    }

    // Plain run up to the next character that could start something.
    let j = i + 1
    while (j < s.length && !/[\\\n`[<*_~hHwW]/.test(s[j])) j++
    pushText(out, s.slice(i, j))
    i = j
  }
  return out
}

function matchLink(s: string, i: number): { label: string; href: string; end: number } | null {
  let depth = 0
  let k = i
  for (; k < s.length; k++) {
    if (s[k] === '\\') k++
    else if (s[k] === '[') depth++
    else if (s[k] === ']' && --depth === 0) break
  }
  if (k >= s.length || s[k + 1] !== '(') return null
  const m = /^\(\s*(<[^<>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/.exec(s.slice(k + 1))
  if (!m) return null
  return { label: s.slice(i + 1, k), href: m[1].replace(/^<|>$/g, ''), end: k + 1 + m[0].length }
}

/**
 * While a reply is still streaming, its last paragraph may hold an opening "**" or "`" whose closing half hasn't
 * arrived yet. Closing it virtually keeps the text styled from the first character, so it doesn't flash raw
 * symbols and then jump when the closing half lands.
 */
export function closeDangling(text: string): string {
  let s = text
  const ticks = s.match(/`+/g) ?? []
  if (ticks.filter((t) => t.length === 1).length % 2 === 1 && !/`\s*$/.test(s)) s += '`'
  const outsideCode = s.replace(/`[^`]*`/g, '')
  const strong = outsideCode.match(/\*\*/g)?.length ?? 0
  if (strong % 2 === 1 && !/\*\*\s*$/.test(s)) s += '**'
  return s
}

/** Plain-text version for previews (conversation list, notifications). */
export function toPlainText(text: string): string {
  const flat = (xs: Inline[]): string => xs.map((x) => (x.t === 'text' || x.t === 'code' ? x.v : x.t === 'br' ? ' ' : flat(x.c))).join('')
  const walk = (bs: Block[]): string[] =>
    bs.flatMap((b) => {
      switch (b.t) {
        case 'heading':
        case 'p':
          return [flat(parseInline(b.text))]
        case 'code':
          return [b.text]
        case 'list':
          return b.items.flatMap(walk)
        case 'quote':
          return walk(b.children)
        case 'table':
          return [b.head.join(' '), ...b.rows.map((r) => r.join(' '))]
        default:
          return []
      }
    })
  return walk(parseBlocks(text)).join(' ').replace(/\s+/g, ' ').trim()
}
