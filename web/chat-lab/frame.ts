import { prototypeFor } from './prototypes'
import { pmDensity, pmTurns, pmReading, compactCards, opts as params } from './options'
const send = (kind: string, data: object) => window.parent.postMessage({ kind, ...data }, location.origin)
function memoryStorage(): Storage {
  const items = new Map<string, string>()
  return {
    get length() {
      return items.size
    },
    clear() {
      items.clear()
    },
    key(index) {
      return [...items.keys()][index] ?? null
    },
    getItem(key) {
      return items.get(key) ?? null
    },
    removeItem(key) {
      items.delete(key)
    },
    setItem(key, val) {
      items.set(key, String(val))
    },
  }
}
async function start() {
  if (import.meta.env.VITE_DATA !== 'mock') throw Error('请用独立实验配置启动，不连接真实接口。')
  for (const name of ['localStorage', 'sessionStorage'])
    Object.defineProperty(window, name, { value: memoryStorage() })
  localStorage.setItem('theme', params.get('dark') === '1' ? 'dark' : 'light')
  document.documentElement.dataset.lab = params.get('mode') ?? 'original'
  // Only app search terms should reach the hash router.
  history.replaceState(null, '', location.pathname + location.hash)
  const example = prototypeFor(params.get('page'))
  if (example?.load) {
    document.documentElement.classList.toggle('dark', params.get('dark') === '1')
    await import('../src/index.css')
    await import('../src/i18n')
    const [{ createElement }, { createRoot }, { default: View }] = await Promise.all([
      import('react'),
      import('react-dom/client'),
      example.load(),
    ])
    createRoot(document.getElementById('root')!).render(createElement(View))
  } else await import('../src/main')
  if (pmDensity || pmReading || params.get('mode') !== 'original')
    await import('../src/components/chat/conversation.css')
  if (compactCards) await import('../src/components/chat/cards.css')
  const mode = params.get('mode')
  if (mode === 'rules' && (pmTurns || !pmDensity)) {
    await import('../src/components/chat/reading.css')
  } else if (pmTurns || (pmDensity && mode !== 'original')) {
    await import('./pm-density.css')
    if (pmTurns && mode === 'style') await import('../src/components/chat/reading-spacing.css')
  }
}
start().catch((e) => {
  send('lab-error', { error: String(e) })
  document.body.textContent = String(e)
})
