// node e2e/avatar-motion.mjs — drive the avatar scheduler with a deterministic clock.
import assert from 'node:assert/strict'

let intersect, visibility, motion
const pending = new Map()
let sequence = 0
const media = { matches: false, addEventListener: (_, fn) => { motion = fn } }
Object.assign(globalThis, {
  window: {},
  document: { visibilityState: 'visible', addEventListener: (_, fn) => { visibility = fn } },
  matchMedia: () => media,
  IntersectionObserver: class {
    constructor(fn) { intersect = fn }
    observe() {}
    unobserve() {}
  },
  requestAnimationFrame(fn) { pending.set(++sequence, fn); return sequence },
  cancelAnimationFrame(id) { pending.delete(id) },
})
const { animateFace, updateFace, staticFace } = await import('../src/components/bot/motion.ts')

let now = performance.now()
function advance(count) {
  for (let i = 0; i < count; i++) {
    assert.equal(pending.size, 1)
    const [[id, tick]] = pending
    pending.delete(id)
    tick(now += 1000 / 60)
  }
}
function path() {
  return { setAttribute(key, value) { this[key] = value } }
}
const group = Array.from({ length: 40 }, () => {
  const paths = [path(), path()]
  const target = {
    ...path(), querySelectorAll: () => paths,
    ownerSVGElement: { getBoundingClientRect: () => ({ x: 0, y: 0, width: 32, height: 32 }) },
  }
  target.ownerSVGElement = Object.assign(target, target.ownerSVGElement)
  const pose = { current: { mood: 'working' } }
  const dispose = animateFace(target, pose)
  return { target, pose, paths, dispose, isIntersecting: true }
})
intersect(group)
const idle = staticFace('idle')
assert.deepEqual(staticFace('working'), idle)
assert.ok(Math.abs(2 * Number(idle.stroke) * .95 / 39 - .45) < .01)
const waiting = staticFace('waiting')
for (const eye of [waiting.left, waiting.right]) {
  const [, top, , , , bottom] = eye.match(/[-.\d]+/g).map(Number)
  assert.ok(bottom - top > 5, 'both waiting eyes remain capsules')
}
group[1].pose.current.quiet = true
const scans = [[], []]
for (let i = 0; i < 36; i++) {
  advance(10)
  scans.forEach((samples, j) => samples.push(parseFloat(group[j].target.transform.slice(10))))
}
for (const samples of scans) {
  assert.ok(Math.min(...samples) < 16 && Math.max(...samples) > 24)
}
const first = group[0]
const frozen = first.target.transform
intersect([{ ...first, isIntersecting: false }])
advance(30)
assert.equal(first.target.transform, frozen)
assert.notEqual(group[1].target.transform, frozen)
document.visibilityState = 'hidden'
visibility()
assert.equal(pending.size, 0)
document.visibilityState = 'visible'
visibility()
intersect(group)
first.pose.current = { mood: 'idle', target: { x: 1e6, y: 16 } }
advance(90)
assert.match(first.target.transform, /^translate\(25.3 20\)/)
media.matches = true
motion()
assert.equal(pending.size, 0)
for (const mood of ['happy', 'thinking', 'confused', 'sleeping', 'idle', 'stuck', 'working', 'waiting']) {
  first.pose.current.mood = mood
  updateFace(first.target)
  assert.equal(first.paths[0].d, staticFace(mood).left)
  assert.equal(first.paths[1].d, staticFace(mood).right)
  assert.equal(pending.size, 0)
}
media.matches = false
motion()
advance(10)
intersect(group.map(p => ({ ...p, isIntersecting: false })))
assert.equal(pending.size, 0)
group.forEach(p => p.dispose())
console.log('40 avatars passed shared loop, visibility, gaze and reduced motion checks')
