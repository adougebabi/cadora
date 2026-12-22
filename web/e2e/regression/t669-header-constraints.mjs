// cadora: T-669 C2
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = file => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8')
const header = source('components/layout/mobile-page-header.tsx')
const group = source('pages/group.tsx')
const knowledge = source('pages/knowledge.tsx')

for (const [name, contents] of [
  ['MobilePageHeader', header],
  ['DesktopProjectBar', source('components/layout/group-bar.tsx')],
  ['SubHeaderBar', source('components/layout/sub-header-bar.tsx')],
  ['GroupView', group],
  ['KnowledgePanel', knowledge],
]) {
  const viewportBranch = contents.match(/@media\s*\(\s*(?:max|min)-width\s*:\s*\d+px\b|(?<!@)\b(?:max|min)-\[\d+px\]:|\bwindow\.innerWidth\b/)
  assert.equal(viewportBranch?.[0], undefined, `${name} 不应包含单一宽度特判`)
}

assert.match(group, /import \{ MobilePageHeader \} from '@\/components\/layout\/mobile-page-header'/)
assert.equal([...group.matchAll(/<MobilePageHeader\b/g)].length, 1)
assert.doesNotMatch(group + knowledge, /<header\b|data-mobile-page-header/)
for (const tokenClass of [
  'min-h-[calc(var(--ui-page-header-mobile-h)+env(safe-area-inset-top))]',
  'px-(--ui-space-16)',
  'gap-(--ui-space-4)',
  'text-(length:--ui-text-page-header-mobile)',
  'size-(--ui-control-h-touch)',
  '-ms-(--ui-space-12)',
]) {
  assert.ok(header.includes(tokenClass), `共享手机页头应使用 ${tokenClass}`)
}
