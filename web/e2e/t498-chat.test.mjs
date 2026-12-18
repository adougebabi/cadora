import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const chat = name => read(`components/chat/${name}.tsx`)
const source = chat('index')
const inbox = read('pages/inbox.tsx')

test('ChatCard keeps the plain bubble branch and delegates its card and content to the shared patterns', () => {
  const card = chat('card')
  const frame = card.slice(0, card.indexOf('export function ChatCardText'))
  const bubble = frame.match(/if \(bubble\) \{([\s\S]+?)\n  \}/)?.[1] ?? ''

  assert.match(bubble, /<div \{\.\.\.props\} data-slot="message-bubble" aria-busy=\{busy \|\| undefined\}[^>]*w-fit max-w-full/)
  assert.doesNotMatch(bubble, /<Card\b/)
  assert.match(frame, /\n  \}\n  return <Card \{\.\.\.props\} aria-busy=\{busy \|\| undefined\}[^>]*>\{children\}<\/Card>/)
  assert.match(card, /function ChatCardText[\s\S]*?return <Text kind="body" render=\{<div \/>\}/)
  assert.match(card, /function ChatCardTitle[\s\S]*?return <Text kind="title" render=\{<p \/>\}/)
  assert.match(card, /function ChatCardMeta[\s\S]*?return <Text kind="meta" render=\{<div \/>\}/)
  assert.match(card, /function ChatCardInset[\s\S]*?return <Inset[^>]*>\{children\}<\/Inset>/)
  assert.match(card, /function ChatCardActions\(props: ComponentProps<typeof ActionRow>\) \{\s*return <ActionRow \{\.\.\.props\} \/>/)
  const styles = read('components/patterns/card.css')
  assert.match(styles, /\[data-pattern-card\][\s\S]*?padding: var\(--ui-space-card\);[\s\S]*?background: var\(--ui-surface-2\)/)
  assert.match(styles, /\[data-pattern-inset\][^}]*padding: var\(--ui-space-12\);[^}]*background: var\(--ui-surface-3\)/)
})

test('inbox uses a shared card, named action slots and handled rows on both screen sizes', () => {
  const card = inbox.slice(inbox.indexOf('function InboxCard'))
  const handled = inbox.slice(inbox.indexOf('function HandledSection'), inbox.indexOf('function InboxCard'))

  assert.match(card, /<ChatCard busy=\{busy \|\| reset\.busy\}>/)
  assert.doesNotMatch(card, /max-\[769px\]:rounded-xl|border-transparent|\bmin-h-8!|size="sm"/)
  assert.match(card, /<ChatCardActions\s+primary=\{item\.quotaTarget \? \{ \.\.\.reset, disabled: busy \} : primary && describeAction\(primary\)\}\s+others=\{options\.filter/)
  assert.match(handled, /open && \(\s*<ul[\s\S]*?<ListRow\s+as="li"\s+key=\{item\.id\}[\s\S]*?label=\{<span title=\{item\.title\}>\{item\.title\}/)
  assert.match(handled, /<span>\{outcome\}<\/span>\s*<TimeAgo at=\{at\}/)
  const pm = read('pages/pm.tsx')
  assert.match(pm, /<QueryView query=\{messages\} loading=\{<ListSkeleton rows=\{4\} \/>\} empty=\{<EmptyState scope="section" reason="new" title=\{t\('chat\.empty'\)\}/)
  assert.match(pm, /focusDecisionId=\{focusDecisionId\} onFocusDecisionHandled=\{clearFocusDecision\}/)
})

test('quota, merge, plan and design map business actions to shared slots and keep pending or navigation behavior', () => {
  const quota = chat('quota-card')
  const merge = chat('merge-confirmation-card')
  const plan = chat('plan-card')
  const design = read('components/design/card.tsx')
  const designChat = read('components/design/chat-card.tsx')

  assert.match(quota, /<ChatCardActions\s+others=\{\[\{\s*busy: wait\.isPending,\s*disabled: reset\.isPending \|\| waiting,/)
  assert.match(quota, /primary=\{\{\s*busy: reset\.isPending,\s*disabled: wait\.isPending \|\| engine\?\.state !== 'limited',\s*onClick: \(\) => reset\.mutate\(\{ id: target\.spaceId, engine: target\.instanceId \?\? target\.name \}\)/)
  assert.match(merge, /<ChatCardActions\s+others=\{\[describeAction\('back', '打回修改'\)\]\}\s+primary=\{describeAction\('merge', '确认并合并'\)\}/)
  assert.match(merge, /act\.mutate\(\{ taskId: m\.taskId, action, echo: false \}\)/)
  assert.match(plan, /<Action size="compact" render=\{<Link \{\.\.\.taskRoute\} hash="plan-feedback" \/>\} nativeButton=\{false\}[\s\S]*?<Action variant="primary" size="compact" render=\{<Link \{\.\.\.taskRoute\} hash="plan-approve" \/>\} nativeButton=\{false\}/)
  for (const card of [design, designChat]) {
    assert.match(card, /<ChatCardActions\s+others=\{\[\{\s*disabled: act\.isPending,\s*onClick: \(\) => setFeedbackOpen\(true\),[\s\S]*?primary=\{\{\s*busy: act\.isPending,/)
  }
  assert.match(design, /<ActionRow\s+others=\{\[\{ onClick: \(\) => onOpenChange\(false\)[\s\S]*?primary=\{\{\s*type: 'submit',\s*disabled: busy && !feedback\.isPending,\s*busy: feedback\.isPending/)
  assert.doesNotMatch(quota + design + designChat, /size="sm"|\bmin-h-8!/)
  const css = read('components/patterns/action.css')
  assert.match(css, /--action-height: var\(--ui-control-h\)/)
  assert.match(css, /@media \(max-width: 768px\), \(pointer: coarse\) \{[\s\S]*?--action-height: var\(--ui-control-h-touch\)/)
})

test('acceptance, investigation and reply cards retain reports, links and retry guards', () => {
  const acceptance = chat('acceptance-card')
  assert.match(acceptance, /<ChatCardActions others=\{\[\s*\{ render: <DialogTrigger handle=\{reportDialog\}/)
  assert.match(acceptance, /<Dialog handle=\{reportDialog\}>[\s\S]*?\{checks\}/)
  assert.match(chat('investigation'), /<ReportCard>[\s\S]*?render=\{<a href=\{api\.artifactUrl\(e\.artifact\)\} target="_blank" rel="noreferrer" \/>\}\s+nativeButton=\{false\}/)
  const replies = chat('replies')
  assert.match(replies, /<ChatCardActions[\s\S]*?primary=\{!data\.resolved && !act\.isSuccess && !confirm \? \{\s*busy: act\.isPending,[\s\S]*?action: 'retry'/)
  assert.match(replies, /danger=\{!data\.resolved && !act\.isSuccess && confirm \? \{\s*busy: act\.isPending,[\s\S]*?action: 'skip'/)
  assert.match(source, /const pending = retry\.isPending \|\| retry\.isSuccess\s*return \(\s*<Action variant="ghost" busy=\{pending\} onClick=\{\(\) => retry\.mutate\(\)\}/)
})

test('message anchors, quote rendering, streaming and decision disclosure survive the migration', () => {
  assert.match(source, /<li key=\{m\.id\} data-message-id=\{m\.id\}/)
  assert.match(source, /data-message-id=\{m\.id\}[\s\S]*?<MessageRow/)
  assert.match(source, /renderSurface\(<ChatCard\s+bubble[\s\S]*?\{quote && <div[^>]+>\{quote\}/)
  assert.match(source, /<ChatCard\s+bubble[\s\S]*?busy=\{m\.streaming\}[\s\S]*?data-streaming=\{m\.streaming \|\| undefined\}[\s\S]*?streaming=\{m\.streaming\}[\s\S]*?<StreamCaret \/>/)
  assert.match(source, /if \(!chosen && !decide\.isPending\) decide\.mutate/)
  assert.match(source, /const details = \(!chosen \|\| expanded\) && \(/)
  assert.match(source, /disabled=\{!!chosen \|\| decide\.isPending\}\s+aria-busy=\{decide\.isPending && attempted === o\.id \|\| undefined\}/)
  assert.match(source, /<Action variant="ghost" aria-expanded=\{expanded\} onClick=\{\(\) => setExpanded\(open => !open\)\}>/)
})
