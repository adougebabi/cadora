// T-14 unit tests: one image check for paste / drop / picker (C3, C6), bubble sizing, and image references in
// optimistic sends (C4, C5). Run from web/: node --test e2e/t14-images.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { QueryClient } from '@tanstack/react-query'
import { checkImageFiles, formatBytes, MAX_IMAGE_BYTES, resolveImageMime, singleImageBox, splitName } from '../src/lib/images.ts'
import { EMPTY_OUTBOX, mergeMessages, retryOptimistic, sendOptimistic, useOutbox } from '../src/store/outbox.ts'
import { useAttachments } from '../src/store/attachments.ts'

const f = (name, type, size = 1000) => ({ name, type, size })

test('C3: accepts PNG/JPEG/WebP/GIF, refuses other files, over-size images and the fifth image with readable reasons', () => {
  const { accepted, rejected } = checkImageFiles(
    [f('a.png', 'image/png'), f('b.jpg', 'image/jpeg'), f('notes.txt', 'text/plain'), f('big.png', 'image/png', MAX_IMAGE_BYTES + 1), f('c.webp', 'image/webp'), f('d.heic', 'image/heic'), f('e.gif', 'image/gif'), f('f.png', 'image/png')],
    0,
  )
  assert.deepEqual(accepted.map((x) => x.name), ['a.png', 'b.jpg', 'c.webp', 'e.gif'])
  const why = Object.fromEntries(rejected.map((r) => [r.name, r.reason]))
  assert.match(why['notes.txt'], /不是图片/)
  assert.match(why['big.png'], /超过单张 10 MB 上限/)
  assert.match(why['d.heic'], /HEIC/)
  assert.match(why['f.png'], /最多 4 张/)
})

test('C3: the per-message cap counts images already waiting in the composer', () => {
  const { accepted, rejected } = checkImageFiles([f('a.png', 'image/png'), f('b.png', 'image/png')], 3)
  assert.equal(accepted.length, 1)
  assert.equal(rejected.length, 1)
})

test('clipboard screenshot without a name still gets a readable label', () => {
  const { rejected } = checkImageFiles([f('', 'application/pdf')], 0)
  assert.equal(rejected[0].name, '粘贴的文件')
})

test('C3: falls back to file extension when OS omits MIME type, still rejects non-images', () => {
  assert.equal(resolveImageMime({ name: 'cover.webp', type: '' }), 'image/webp')
  assert.equal(resolveImageMime({ name: 'photo.JPG', type: '' }), 'image/jpeg')
  assert.equal(resolveImageMime({ name: 'spec.txt', type: '' }), '')
  const { accepted, rejected } = checkImageFiles([f('cover.webp', ''), f('spec.txt', '')], 0)
  assert.deepEqual(accepted.map((x) => x.name), ['cover.webp'])
  assert.equal(rejected.length, 1)
  assert.match(rejected[0].reason, /不是图片/)
})

test('helpers: sizes, middle truncation keeps the extension, single-image box stays within 132–240px', () => {
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2048), '2 KB')
  assert.equal(formatBytes(12.4 * 1024 * 1024), '12.4 MB')
  const [head, tail] = splitName('屏幕截图 2026-12-11 全屏 5K.png')
  assert.ok(tail.endsWith('.png') && head + tail === '屏幕截图 2026-12-11 全屏 5K.png')
  for (const [w, h] of [[1170, 2532], [2532, 1170], [50, 50], [4000, 300], [0, 0]]) {
    const box = singleImageBox(w, h)
    assert.ok(box.width >= 132 && box.width <= 240, `${w}x${h} width ${box.width}`)
    const [bw, bh] = box.ratio.split('/').map(Number)
    assert.ok(box.width / (bw / bh) <= 240.5, `${w}x${h} height`)
  }
  assert.ok(singleImageBox(1170, 2532, 220).width <= 220)
})

const img = (id) => ({ id, name: `${id}.png`, mime: 'image/png', size: 10, width: 4, height: 4 })

test('C5: an optimistic send carries only image references and dedupes against the saved message with the same images', async () => {
  useOutbox.setState({ byConv: {} })
  const qc = new QueryClient()
  qc.setQueryData(['messages', 'pm:cc'], [])
  const calls = []
  const { done } = sendOptimistic(qc, { conversationId: 'pm:cc', text: '看图', images: [img('I-1'), img('I-2')] }, {
    send: async (...args) => {
      calls.push(args)
      return { id: 'm1', conversationId: 'pm:cc', author: 'user', kind: 'text', at: 1, text: '看图', images: [img('I-1'), img('I-2')] }
    },
  })
  const pending = mergeMessages([], useOutbox.getState().byConv['pm:cc'])
  assert.deepEqual(pending[0].images.map((i) => i.id), ['I-1', 'I-2'])
  await done
  assert.deepEqual(calls[0], ['pm:cc', '看图', undefined, ['I-1', 'I-2']])
  assert.equal((useOutbox.getState().byConv['pm:cc'] ?? EMPTY_OUTBOX).length, 0)
})

test('C4: a model without image support fails the send but keeps text and images; "send text only" retries without images', async () => {
  useOutbox.setState({ byConv: {} })
  const qc = new QueryClient()
  qc.setQueryData(['messages', 'pm:cc'], [])
  const calls = []
  let refuse = true
  const transport = {
    send: async (...args) => {
      calls.push(args)
      if (refuse && args[3]?.length) {
        const e = new Error('当前模型 m 不支持图片，消息没有发出，文字已保留')
        e.code = 'IMAGES_UNSUPPORTED'
        throw e
      }
      return { id: 'm9', conversationId: 'pm:cc', author: 'user', kind: 'text', at: 1, text: args[1] }
    },
    formatError: (e) => e.message,
    errorCode: (e) => e.code,
  }
  const { localId, done } = sendOptimistic(qc, { conversationId: 'pm:cc', text: '保留我', images: [img('I-7')] }, transport)
  await done
  let [m] = mergeMessages([], useOutbox.getState().byConv['pm:cc'])
  assert.equal(m.localStatus, 'failed')
  assert.equal(m.localErrorCode, 'IMAGES_UNSUPPORTED')
  assert.equal(m.text, '保留我')
  assert.deepEqual(m.images.map((i) => i.id), ['I-7'])
  assert.match(m.localError, /文字已保留/)
  await retryOptimistic(qc, 'pm:cc', localId, transport, { textOnly: true })
  assert.deepEqual(calls.at(-1), ['pm:cc', '保留我', undefined])
  assert.equal((useOutbox.getState().byConv['pm:cc'] ?? EMPTY_OUTBOX).length, 0)
})

test('C4: endpoint unsupported error also preserves text and images for retry or text-only send', async () => {
  useOutbox.setState({ byConv: {} })
  useAttachments.setState({ byConv: {}, notice: {}, sendWhenReady: {} })
  const qc = new QueryClient()
  qc.setQueryData(['messages', 'pm:cc'], [])
  const transport = {
    send: async (...args) => {
      if (args[3]?.length) {
        const e = new Error('当前接口不支持图片，消息没有发出，文字已保留')
        e.code = 'ENDPOINT_IMAGES_UNSUPPORTED'
        throw e
      }
      return { id: 'm10', conversationId: 'pm:cc', author: 'user', kind: 'text', at: 1, text: args[1] }
    },
    formatError: (e) => e.message,
    errorCode: (e) => e.code,
  }
  const { localId, done } = sendOptimistic(qc, { conversationId: 'pm:cc', text: '接口仅支持文字', images: [img('I-8')] }, transport)
  await done
  const [m] = mergeMessages([], useOutbox.getState().byConv['pm:cc'])
  assert.equal(m.localStatus, 'failed')
  assert.equal(m.localErrorCode, 'ENDPOINT_IMAGES_UNSUPPORTED')
  assert.equal(m.text, '接口仅支持文字')
  assert.deepEqual(m.images.map((i) => i.id), ['I-8'])
  await retryOptimistic(qc, 'pm:cc', localId, transport, { textOnly: true })
  assert.equal((useOutbox.getState().byConv['pm:cc'] ?? EMPTY_OUTBOX).length, 0)
})
