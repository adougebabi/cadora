import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowDownToLine,
  ArrowUpToLine,
  Check,
  ChevronDown,
  Columns2,
  Copy,
  Database,
  Dices,
  FileJson,
  FlaskConical,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  PanelLeft,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sun,
  X,
} from 'lucide-react'
import { isPreset, presets, settings, type Scene } from './catalog'
import type { Message, Task } from '../src/lib/types'
import { flashMessage, renderedRows } from '../src/components/chat/anchors'
import { prototypes, prototypeFor } from './prototypes'
import { ReviewNotes } from './ReviewNotes'
import './studio.css'

const splitIndex = presets.findIndex((p) => p[0] === 'all')
const modes = { original: '旧版', style: '仅排版', rules: '排版 + 规则' }
const readingModes = { original: '调整前', style: '只调排版', rules: 'PM 阅读版' }
const densityModes = { original: '原始长文', style: '只调排版', rules: '简述与决策' }
const turnsModes = { original: '上一版', style: '紧凑间距', rules: '双端统一' }
type Mode = keyof typeof modes
function modeLabels(scene: Scene, channel: string) {
  if (scene === 'pm-turns') return turnsModes
  if (scene === 'pm-density') return densityModes
  if (scene === 'pm-reading' && channel === 'pm') return readingModes
  return modes
}
type Config = ReturnType<typeof initial>
type Snapshot = { tasks: Task[]; messages: Message[] }
type Stats = { height: number; folded: number; over: number; route: string }
const widths = { 自适应: 0, '1440': 1440, '1100': 1100, '390': 390, '320': 320 }
function initial() {
  const q = new URLSearchParams(location.search)
  const prototype = prototypeFor(q.get('page'))
  const mode = prototype ? 'rules' : q.get('mode')
  if (q.get('scene')?.startsWith('pm-') && !q.has('chat')) q.set('chat', 'pm')
  const device = q.get('device') ?? '自适应'
  const now = Number(q.get('at'))
  return {
    ...settings(q),
    page: prototype?.id,
    mode: (mode === 'style' || mode === 'original' ? mode : 'rules') as Mode,
    at: Number.isSafeInteger(now) && now > 1e12 && now < 4e12 ? now : Math.floor(Date.now() / 60000) * 60000,
    device: Object.hasOwn(widths, device) ? (device as keyof typeof widths) : '自适应',
    dark: q.get('dark') === '1',
    pair: q.get('pair') === '1' && mode !== 'original',
    process: q.get('process') !== '0',
    cards: q.get('cards') !== '0',
    brief: q.get('brief') !== '0',
    thread: /^T-\d+$/.test(q.get('thread') || '') ? q.get('thread')! : '',
    slim: q.get('slim') === '1' || window.innerWidth < 900,
  }
}
function params(c: Config) {
  const p = new URLSearchParams({
    scene: c.scene,
    mode: c.mode,
    chat: c.channel,
    seed: String(c.seed),
    at: String(c.at),
  })
  if (c.page) p.set('page', c.page)
  if (c.count) p.set('n', String(c.count))
  if (c.device !== '自适应') p.set('device', c.device)
  if (c.thread && c.channel === 'group') p.set('thread', c.thread)
  for (const k of ['dark', 'pair', 'slim'] as const) if (c[k]) p.set(k, '1')
  for (const k of ['process', 'brief', 'cards'] as const) if (!c[k]) p.set(k, '0')
  return p
}
function source(c: Config, m: Mode) {
  const p = params({ ...c, mode: m })
  p.delete('thread')
  p.delete('pair')
  p.delete('slim')
  p.delete('device')
  const prototype = prototypeFor(c.page)
  if (prototype) {
    const query = new URLSearchParams({
      page: prototype.id,
      mode: 'rules',
      at: String(c.at),
      dark: c.dark ? '1' : '0',
    })
    return './frame.html?' + query + '#' + prototype.route
  }
  return (
    './frame.html?' +
    p +
    '#/p/cadora/' +
    c.channel +
    (c.thread && c.channel === 'group' ? '?thread=' + c.thread : '')
  )
}
function Choice<T extends string>({
  items,
  value,
  choose,
  label,
}: {
  items: Record<T, string>
  value: T
  choose: (v: T) => void
  label: string
}) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {(Object.keys(items) as T[]).map((k) => (
        <button key={k} aria-pressed={value === k} onClick={() => choose(k)}>
          {items[k]}
        </button>
      ))}
    </div>
  )
}
function inspect(frame: HTMLIFrameElement) {
  const doc = frame.contentDocument,
    log = doc?.querySelector<HTMLElement>('[role="log"]')
  if (!log) return
  let scroller = log.parentElement
  while (scroller && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowY))
    scroller = scroller.parentElement
  return { log, scroller: scroller ?? doc!.documentElement }
}
function Stage({
  c,
  mode,
  version,
  receive,
}: {
  c: Config
  mode: Mode
  version: number
  receive: (sample: Snapshot) => void
}) {
  const host = useRef<HTMLDivElement>(null),
    frame = useRef<HTMLIFrameElement>(null)
  const [size, setSize] = useState([0, 0]),
    [stats, setStats] = useState<Stats>(),
    [error, setError] = useState('')
  const url = source(c, mode)
  const title = c.page
    ? mode === 'original'
      ? '桌面端'
      : c.pair
        ? '手机端'
        : '页面预览'
    : modeLabels(c.scene, c.channel)[mode]
  const [w, h] = size
  const width = widths[c.device] || (c.pair ? 1360 : Math.max(320, w))
  const fixedHeight: Record<number, number> = { 320: 640, 390: 844, 1100: 800, 1360: 852, 1440: 852 }
  const height = widths[c.device] || c.pair ? fixedHeight[width] : Math.max(460, h)
  const scale = Math.min(1, w / width, h / height)
  useEffect(() => {
    const watch = new ResizeObserver(([e]) =>
      setSize([Math.floor(e.contentRect.width), Math.floor(e.contentRect.height)]),
    )
    watch.observe(host.current!)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    function update(e: MessageEvent) {
      if (e.source !== frame.current?.contentWindow || e.origin !== location.origin) return
      if (e.data?.kind === 'lab-data') receive(e.data.snapshot)
      if (e.data?.kind === 'lab-error') setError(e.data.error)
    }
    window.addEventListener('message', update)
    const timer = window.setInterval(() => {
      const el = frame.current
      if (!el) return
      const data = inspect(el)
      const route = el.contentWindow?.location.hash ?? ''
      const root = el.contentDocument?.documentElement
      const next =
        c.page && root
          ? { route, height: root.scrollHeight, over: root.scrollWidth - root.clientWidth, folded: 0 }
          : data
            ? {
                height: data.log.scrollHeight,
                folded: data.log.querySelectorAll(
                  'details[data-status-process]:not([open]),details.group\\/updates:not([open])',
                ).length,
                over: Math.max(
                  0,
                  data.scroller.scrollWidth - data.scroller.clientWidth,
                  data.log.scrollWidth - data.log.clientWidth,
                ),
                route,
              }
            : { height: 0, folded: 0, over: 0, route }
      setStats((old) => (JSON.stringify(next) === JSON.stringify(old) ? old : next))
    }, 650)
    return () => {
      clearInterval(timer)
      window.removeEventListener('message', update)
    }
  }, [url, version, receive, c.page])
  return (
    <section className="stage" aria-label={title}>
      <div className="meter">
        <strong>
          <span className={'signal ' + mode} />
          {title}
        </strong>
        <span>
          {width}×{height} · {Math.round(scale * 100)}%
        </span>
        {stats?.height ? (
          <>
            {!c.page && (
              <>
                <span>长 {stats.height.toLocaleString()} px</span>
                <span>折叠 {stats.folded} 组</span>
              </>
            )}
            {stats.over > 1 && <b>溢出 {stats.over}px</b>}
          </>
        ) : (
          <span>{stats?.route ? '未显示消息列表' : '正在加载'}</span>
        )}
      </div>
      <div className="mat" ref={host}>
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          w > 0 &&
          h > 0 && (
            <div className="clip" style={{ width: width * scale, height: Math.min(height * scale, h) }}>
              <iframe
                ref={frame}
                title={title}
                key={version + '-' + url}
                src={url}
                style={{ width, height, transform: 'scale(' + scale + ')' }}
              />
            </div>
          )
        )}
      </div>
    </section>
  )
}
export function App() {
  const [c, save] = useState(initial),
    [version, reload] = useState(0),
    [sample, setSample] = useState<Snapshot>()
  const [message, notice] = useState('')
  useEffect(() => {
    if (!message) return
    const timeout = setTimeout(() => notice(''), 3500)
    return () => clearTimeout(timeout)
  }, [message])
  const [copied, setCopied] = useState(false),
    [open, setOpen] = useState(false),
    [focus, setFocus] = useState(false)
  const [draft, setDraft] = useState(String(c.seed)),
    [n, setN] = useState(String(c.count))
  const dialog = useRef<HTMLDialogElement>(null)
  const preset = isPreset(c.scene)
  const reviewKey = [c.channel, c.scene, c.seed, c.mode, c.cards, c.process, c.brief, c.count, c.thread].join(
    '.',
  )
  const prototype = prototypeFor(c.page)
  function switchPage(id: string) {
    setOpen(false)
    change({
      page: prototypeFor(id)?.id,
      pair: !!id && !!c.page && c.pair,
      mode: 'rules',
      thread: '',
      slim: window.innerWidth < 900 || c.slim,
    })
  }

  function change(partial: Partial<Config>) {
    const next = { ...c, ...partial }
    if (partial.mode === 'original') next.pair = false
    if (source(c, c.mode) !== source(next, next.mode)) {
      setSample(undefined)
    }
    save(next)
  }
  function choose(scene: Scene) {
    const count = isPreset(scene)[3]
    setN(String(count))
    change({
      scene,
      count,
      channel: scene.startsWith('pm-') ? 'pm' : c.channel,
      thread: '',
      slim: window.innerWidth < 900 || c.slim,
    })
  }
  useEffect(() => {
    history.replaceState(null, '', '?' + params(c))
  }, [c])
  useEffect(() => {
    const exit = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFocus(false)
        setOpen(false)
      }
    }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [])
  function jump(to: 'start' | 'end' | string) {
    document.querySelectorAll('iframe').forEach((f) => {
      const view = inspect(f)
      if (!view) {
        notice('请先返回会话。')
        return
      }
      if (to !== 'end') f.contentWindow?.dispatchEvent(new Event('chat-release-follow'))
      if (to === 'start' || to === 'end')
        view.scroller.scrollTop = to === 'start' ? 0 : view.scroller.scrollHeight
      else {
        const el = renderedRows(view.log).get(to)
        if (!el) {
          notice('当前视图找不到这条消息，可能已被筛选、合并或隐藏。')
          return
        }
        for (let node = el.parentElement; node && node !== view.log; node = node.parentElement) {
          if (node.tagName === 'DETAILS') node.setAttribute('open', '')
        }
        const scroll = view.scroller
        scroll.scrollTop += el.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 70
        flashMessage(el)
      }
    })
  }
  const ids = [
    ...new Set(
      sample?.messages
        .flatMap((m) =>
          'taskId' in m && m.taskId
            ? [m.taskId]
            : m.kind === 'dispatch_batch'
              ? m.items.map((a) => a.taskId)
              : [],
        )
        .filter((id) => sample.tasks.some((t) => t.id === id)),
    ),
  ]
  const stats: Record<string, number> = {}
  for (const m of sample?.messages ?? []) stats[m.kind] = (stats[m.kind] || 0) + 1
  function sync() {
    const frame = document.querySelector('iframe')
    const view = frame && inspect(frame)
    if (!view) return notice('请先回到左侧会话。')
    const top = view.scroller.getBoundingClientRect().top
    const candidate = [...view.log.querySelectorAll<HTMLElement>(':scope > [data-message-id]')].find(
      (el) => el.getBoundingClientRect().top >= top,
    )
    if (candidate?.dataset.messageId) jump(candidate.dataset.messageId)
    else notice('左侧没有可对齐的消息。')
  }
  function download() {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify({ config: c, ...sample }, null, 2)], { type: 'application/json' }),
    )
    a.download = 'cadora-' + c.scene + '-' + c.seed + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 500)
  }
  const narrow = c.slim || focus
  return (
    <main className={(narrow ? 'slim ' : '') + (focus ? 'focus ' : '') + (c.dark ? 'dark' : '')}>
      {!narrow && <button className="shade" aria-label="关闭场景栏" onClick={() => change({ slim: true })} />}
      <aside hidden={narrow}>
        <div className="brand">
          <FlaskConical size={19} />
          <strong>原型实验室</strong>
          <small>LOCAL</small>
        </div>
        <div className="scenes">
          {prototype ? (
            <>
              <h3>
                页面与状态<small>{prototypes.length}</small>
              </h3>
              {prototypes.map((p) => (
                <button
                  key={p.id}
                  onClick={() => switchPage(p.id)}
                  aria-current={p === prototype ? 'true' : undefined}
                >
                  {p.name}
                  {p === prototype && <Activity size={15} />}
                </button>
              ))}
            </>
          ) : (
            presets.map(([k, name], i) => (
              <div key={k}>
                {(i === 0 || i === splitIndex) && (
                  <h3>
                    {i ? '组件与边界' : '业务会话'}
                    <small>{i ? presets.length - i : splitIndex}</small>
                  </h3>
                )}
                <button onClick={() => choose(k)} aria-current={c.scene === k ? 'true' : undefined}>
                  <span>{name}</span>
                  {c.scene === k ? <Activity size={15} /> : <small>{String(i + 1).padStart(2, '0')}</small>}
                </button>
              </div>
            ))
          )}
        </div>
        <div className="stamp">
          <Database size={15} /> 仅使用本地模拟数据
        </div>
      </aside>
      <div className="workspace">
        <header>
          <button aria-label="切换场景栏" title="场景" onClick={() => change({ slim: !c.slim })}>
            <PanelLeft />
          </button>
          <select aria-label="评审页面" value={c.page ?? ''} onChange={(e) => switchPage(e.target.value)}>
            <option value="">群聊与 PM</option>
            {prototypes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {prototype ? (
            <button aria-pressed={c.pair} onClick={() => change({ pair: !c.pair })}>
              <Columns2 />
              双端对照
            </button>
          ) : (
            <>
              <Choice
                label="会话"
                items={{ group: '群聊', pm: 'PM 私聊' }}
                value={c.channel}
                choose={(channel) => change({ channel, thread: '' })}
              />
              <Choice
                label="渲染方案"
                items={modeLabels(c.scene, c.channel)}
                value={c.mode}
                choose={(mode) => change({ mode, pair: mode === 'original' ? false : c.pair })}
              />
              <button
                aria-pressed={c.pair}
                title="与旧版并排"
                onClick={() => change({ pair: !c.pair, mode: c.mode === 'original' ? 'rules' : c.mode })}
              >
                <Columns2 />
                对照
              </button>
            </>
          )}
          <div className="device">
            {widths[c.device] && widths[c.device] < 600 ? <Smartphone /> : <Monitor />}
            <select
              aria-label="视口宽度"
              value={prototype && c.pair ? '自适应' : c.device}
              disabled={!!prototype && c.pair}
              onChange={(e) => change({ device: e.target.value as Config['device'] })}
            >
              {['自适应', '1440', '1100', '390', '320'].map((w) => (
                <option value={w} key={w}>
                  {w === '自适应' ? w : w + ' px'}
                </option>
              ))}
            </select>
          </div>
          <button onClick={() => change({ dark: !c.dark })} aria-label="切换明暗" title="切换明暗">
            {c.dark ? <Sun /> : <Moon />}
          </button>
          <div className="spacer" />
          <button
            title="重置预览内的操作"
            aria-label={prototype ? '重置页面' : '重置会话'}
            onClick={() => {
              reload(version + 1)
              setSample(undefined)
            }}
          >
            <RotateCcw />
          </button>
          <button
            title="复制初始场景链接，手动操作不会写入链接"
            aria-label="复制场景链接"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(location.href)
                setCopied(true)
                setTimeout(() => setCopied(false), 1600)
              } catch {
                window.prompt('复制地址', location.href)
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? '已复制' : ''}
          </button>
          <button title="沉浸预览" aria-label="沉浸预览" onClick={() => setFocus(true)}>
            <Maximize2 />
          </button>
        </header>
        {prototype ? (
          <section className="info">
            <div>
              <h1>{prototype.name}</h1>
              <p>{prototype.checks.join(' · ')}</p>
            </div>
            <ReviewNotes
              key={prototype.id}
              name={prototype.name}
              checks={prototype.checks}
              scope={prototype.id}
            />
          </section>
        ) : (
          <section className="info">
            <div>
              <h1>
                {preset[1]}{' '}
                <small>
                  {sample ? sample.messages.length + ' 条 · ' + ids.length + ' 个任务' : '加载样本…'}
                </small>
              </h1>
              <p>{preset[2]}</p>
            </div>
            <ReviewNotes
              key={reviewKey}
              name={preset[1] + ' · ' + (c.channel === 'pm' ? 'PM' : '群聊')}
              checks={['任务归属清楚', '需要处理的事项容易找到', '窄屏操作可达']}
              scope={reviewKey}
            />
            <div className="actions">
              {c.channel === 'group' && (
                <select
                  aria-label="筛选任务"
                  value={c.thread}
                  onChange={(e) => change({ thread: e.target.value })}
                >
                  <option value="">全部任务</option>
                  {[...new Set([...(c.thread ? [c.thread] : []), ...ids])].map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              )}
              {c.pair && (
                <button title="以左侧首条完整消息对齐右侧" onClick={sync}>
                  对齐消息
                </button>
              )}
              <button aria-label="跳到开头" title="跳到开头" onClick={() => jump('start')}>
                <ArrowUpToLine />
              </button>
              <button aria-label="跳到末尾" title="跳到末尾" onClick={() => jump('end')}>
                <ArrowDownToLine />
              </button>
              <button title="查看初始样本并定位消息" onClick={() => dialog.current?.showModal()}>
                <FileJson />
                数据
              </button>
              <button
                className="primary"
                aria-expanded={open}
                onClick={() => {
                  setN(String(c.count))
                  setDraft(String(c.seed))
                  setOpen(!open)
                }}
              >
                <SlidersHorizontal />
                实验设置
                <ChevronDown />
              </button>
            </div>
          </section>
        )}
        {open && !prototype && !focus && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const seed = Number(draft),
                count = Number(n)
              change({ seed, count })
              setOpen(false)
            }}
          >
            <label>
              种子
              <input
                type="number"
                min="1"
                max="99999999"
                required
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
            </label>
            <button
              type="button"
              aria-label="随机种子"
              onClick={() => setDraft(String(1 + Math.floor(Math.random() * 9999999)))}
            >
              <Dices />
            </button>
            <label>
              消息数
              <input
                type="number"
                min="12"
                max="1500"
                required
                disabled={!preset[3]}
                placeholder="固定"
                value={preset[3] ? n : ''}
                onChange={(e) => setN(e.target.value)}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={c.process}
                onChange={() => change({ process: !c.process, mode: 'rules' })}
              />
              过程与历史
            </label>
            <label>
              <input
                type="checkbox"
                checked={c.brief}
                onChange={() => change({ brief: !c.brief, mode: 'rules' })}
              />
              验收简述
            </label>
            <label>
              <input
                type="checkbox"
                checked={c.cards}
                onChange={() => change({ cards: !c.cards, mode: 'rules' })}
              />
              卡片精简
            </label>
            <button type="submit" className="primary">
              应用参数
            </button>
            <small>{preset[3] ? '12–1500 条' : '固定长度'} · 更改渲染规则将重置会话操作</small>
          </form>
        )}
        <div className={'display ' + (c.pair ? (prototype ? 'pair responsive' : 'pair') : '')}>
          {c.pair && (
            <Stage
              key={'compare-' + version + source(c, 'original')}
              mode="original"
              c={prototype ? { ...c, device: '1440' } : c}
              version={version}
              receive={setSample}
            />
          )}
          <Stage
            key={version + source(c, c.mode)}
            mode={c.mode}
            c={prototype && c.pair ? { ...c, device: '390' } : c}
            version={version}
            receive={setSample}
          />
        </div>
        {focus && (
          <button className="exit" onClick={() => setFocus(false)}>
            <Minimize2 />
            退出预览
          </button>
        )}
      </div>
      {message && (
        <div role="status" className="notice">
          {message}
        </div>
      )}
      <dialog ref={dialog}>
        <div className="sheet">
          <h2>初始消息样本</h2>
          <button disabled={!sample} onClick={download}>
            导出 JSON
          </button>
          <button aria-label="关闭" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        <p>
          种子 {c.seed} · {preset[1]} · {sample?.messages.length} 条。点击定位可在两版中查看同一条记录。
        </p>
        <div className="counts">
          {Object.entries(stats).map(([k, v]) => (
            <small key={k}>
              {k}　{v}
            </small>
          ))}
        </div>
        <div className="records">
          {sample?.messages.map((m, j) => (
            <details key={m.id}>
              <summary>
                {j + 1}　{m.kind}　{m.author}　{'taskId' in m && m.taskId}
                <button
                  onClick={(e) => {
                    e.preventDefault()
                    dialog.current?.close()
                    jump(m.id)
                  }}
                >
                  定位
                </button>
              </summary>
              <pre>{JSON.stringify(m, null, 2)}</pre>
            </details>
          ))}
        </div>
      </dialog>
    </main>
  )
}
