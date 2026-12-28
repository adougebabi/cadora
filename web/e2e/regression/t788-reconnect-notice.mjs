// cadora: T-788 C1 C2 C3
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const source = await readFile(new URL('../../src/components/layout/degraded-notice.tsx', import.meta.url), 'utf8')

assert.match(source, /toast\.loading\(t\('state\.streamDetail'\), \{ id: RECONNECT_TOAST_ID, duration: Number\.POSITIVE_INFINITY \}\)/,
  'SSE disconnect must use a persistent lightweight toast while reconnecting')
assert.match(source, /toast\.dismiss\(RECONNECT_TOAST_ID\)/,
  'the reconnect toast must be dismissed when the stream recovers and on unmount')
assert.match(source, /open=\{visible && snap\.kind !== 'stream'\}/,
  'stream disconnect must never open the modal dialog')
assert.match(source, /snap\.kind === 'stream'/,
  'the reconnect toast must be scoped to the stream state')
