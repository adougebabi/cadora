// T-123 unit tests: branch, short commit SHA, push timestamp, and push status normalization.
// Run from web/: node --test e2e/t123-push-status.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { formatPushTime, getTaskPushInfo, normalizePushedAt, shortCommitSha } from '../src/lib/push-status.ts'

test('shortCommitSha trims and shortens to 7 characters, rejects empty or zero values', () => {
  assert.equal(shortCommitSha('3f2a9c18d4e5a1b2c3'), '3f2a9c1')
  assert.equal(shortCommitSha('  abc123  '), 'abc123')
  assert.equal(shortCommitSha(''), null)
  assert.equal(shortCommitSha('   '), null)
  assert.equal(shortCommitSha('0'), null)
  assert.equal(shortCommitSha('0000000000000000'), null)
  assert.equal(shortCommitSha(undefined), null)
  assert.equal(shortCommitSha(null), null)
})

test('normalizePushedAt accepts valid timestamps and rejects 0, negative, NaN, or blank', () => {
  const ts = 1765537212000
  assert.equal(normalizePushedAt(ts), ts)
  assert.equal(normalizePushedAt(String(ts)), ts)
  assert.equal(normalizePushedAt('2026-12-12T10:48:12Z'), Date.parse('2026-12-12T10:48:12Z'))
  assert.equal(normalizePushedAt(0), null)
  assert.equal(normalizePushedAt('0'), null)
  assert.equal(normalizePushedAt(-100), null)
  assert.equal(normalizePushedAt(Number.NaN), null)
  assert.equal(normalizePushedAt(''), null)
  assert.equal(normalizePushedAt('not-a-date'), null)
  assert.equal(normalizePushedAt(undefined), null)
  assert.equal(normalizePushedAt(null), null)
})

test('getTaskPushInfo distinguishes pushed, unpushed, and unknown states', () => {
  const pushed = getTaskPushInfo({
    branch: 'cadora/T-21',
    commitSha: '3f2a9c18d4e5',
    pushed: true,
    pushedAt: 1765537212000,
  })
  assert.deepEqual(pushed, {
    branch: 'cadora/T-21',
    commitSha: '3f2a9c18d4e5',
    shortCommit: '3f2a9c1',
    pushedAt: 1765537212000,
    status: 'pushed',
  })

  const unpushed = getTaskPushInfo({
    branch: 'cadora/T-27',
    commitSha: 'b7e3d901a6c2',
    pushed: false,
  })
  assert.deepEqual(unpushed, {
    branch: 'cadora/T-27',
    commitSha: 'b7e3d901a6c2',
    shortCommit: 'b7e3d90',
    pushedAt: null,
    status: 'unpushed',
  })

  const missingFields = getTaskPushInfo({
    branch: 'cadora/T-20',
    commitSha: '',
    pushed: true,
    pushedAt: 0,
  })
  assert.deepEqual(missingFields, {
    branch: 'cadora/T-20',
    commitSha: null,
    shortCommit: null,
    pushedAt: null,
    status: 'pushed',
  })

  const legacyTask = getTaskPushInfo({
    branch: '  cadora/T-70  ',
  })
  assert.deepEqual(legacyTask, {
    branch: 'cadora/T-70',
    commitSha: null,
    shortCommit: null,
    pushedAt: null,
    status: 'unknown',
  })
})

test('formatPushTime uses relative time within 30 days and short date beyond 30 days', () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  assert.equal(formatPushTime(now - 12 * 60_000, () => '12 分钟前', now), '12 分钟前')
  const old = Date.parse('2026-10-01T12:00:00Z')
  assert.match(formatPushTime(old, () => '72 天前', now), /2026/)
})
