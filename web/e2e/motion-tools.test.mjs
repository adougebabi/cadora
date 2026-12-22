// cadora: T-714 C1 C2 — shared motion helpers read tokens and go static under reduced motion.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const tokensCss = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')
const rootBlock = tokensCss.slice(tokensCss.indexOf(':root {'), tokensCss.indexOf('}', tokensCss.indexOf(':root {')))
const tokens = Object.fromEntries([...rootBlock.matchAll(/(--ui-motion-[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]))

let reduced = false
globalThis.window = { matchMedia: () => ({ matches: reduced }) }
globalThis.document = { documentElement: {} }
globalThis.getComputedStyle = () => ({ getPropertyValue: name => tokens[name] ?? '' })

const motion = await import('../src/lib/motion.ts')

test('motion tokens: tiers exist and fit the design ranges', () => {
  for (const name of [...Object.values(motion.durationTokens), ...Object.values(motion.easingTokens), '--ui-motion-press-scale']) {
    assert.ok(tokens[name], `tokens.css :root is missing ${name}`)
  }
  const enter = Number.parseFloat(tokens['--ui-motion-enter'])
  assert.ok(enter >= 200 && enter <= 240, `--ui-motion-enter=${tokens['--ui-motion-enter']} should be 200–240ms`)
  assert.equal(tokens['--ui-motion-exit'], '150ms')
  assert.equal(tokens['--ui-motion-press-scale'], '0.97')
})

test('motion helpers: normal preference returns token values', () => {
  reduced = false
  assert.equal(motion.prefersReducedMotion(), false)
  assert.equal(motion.readMotionDuration('enter'), Number.parseFloat(tokens['--ui-motion-enter']))
  assert.equal(motion.readMotionDuration('exit'), 150)
  assert.equal(motion.readMotionEasing('exit'), tokens['--ui-motion-ease-out'])
  assert.equal(motion.readPressScale(), 0.97)
  assert.equal(motion.motionTransition(['opacity', 'transform'], 'exit'),
    'opacity var(--ui-motion-exit) var(--ui-motion-ease-out), transform var(--ui-motion-exit) var(--ui-motion-ease-out)')
  const enter = motion.presenceKeyframes('enter', { y: 'var(--ui-space-4)' })
  assert.deepEqual(enter.keyframes[0], { opacity: 0, transform: 'translate(0, var(--ui-space-4))' })
  assert.deepEqual(enter.keyframes.at(-1), { opacity: 1, transform: 'none' })
  assert.equal(enter.options.duration, Number.parseFloat(tokens['--ui-motion-enter']))
  assert.equal(enter.options.easing, tokens['--ui-motion-standard'])
  const exit = motion.presenceKeyframes('exit')
  assert.deepEqual(exit.keyframes.at(-1), { opacity: 0, transform: 'translate(0, 0)' })
  assert.equal(exit.options.duration, 150)
  assert.equal(motion.pressStyle(true).scale, 'var(--ui-motion-press-scale)')
  assert.deepEqual(motion.staggerItem(1), { 'data-motion-stagger': '', style: { '--motion-order': 1 } })
})

test('motion helpers: reduced motion returns a static result (no offset, no scale, visible now)', async () => {
  reduced = true
  assert.equal(motion.prefersReducedMotion(), true)
  for (const tier of Object.keys(motion.durationTokens)) assert.equal(motion.readMotionDuration(tier), 0, tier)
  assert.equal(motion.readPressScale(), 1)
  assert.equal(motion.motionTransition('opacity'), 'none')
  for (const phase of ['enter', 'exit']) {
    const { keyframes, options } = motion.presenceKeyframes(phase, { x: 'var(--ui-space-16)', y: 'var(--ui-space-16)' })
    assert.deepEqual(keyframes, [{ opacity: 1, transform: 'none' }], phase)
    assert.equal(options.duration, 0)
  }
  let animated = false
  await motion.playPresence({ animate: () => { animated = true } }, 'enter')
  assert.equal(animated, false)
  assert.deepEqual(motion.pressStyle(true), {})
  assert.deepEqual(motion.staggerItem(0), {})
  assert.equal(motion.triggerDirection({ getBoundingClientRect: () => ({ x: 0, y: 0, width: 1, height: 1 }) }), undefined)
})
