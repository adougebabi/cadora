import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const settings = read('pages/settings.tsx')
const project = read('pages/project-settings.tsx')
const api = read('components/api-engines.tsx')
const addBot = read('components/bot/add-bot.tsx')
const bot = read('components/bot/index.tsx')
const deleteBot = read('components/bot/delete-bot.tsx')
const quota = read('components/quota.tsx')
const avatar = read('components/bot/avatar-builder.tsx')
const hours = read('components/bot/review-hours.tsx')
const tiers = read('components/bot/tier-table.tsx')

test('C1: both settings routes share group cards, rows and controlled preferences', () => {
  assert.match(settings, /<Section title=\{t\('settings\.project'\)\}>\s*<Card>[\s\S]*?<ListRow\s+interactive\s+render=\{<Link to="\/p\/\$pid\/settings" params=\{\{ pid: p\.id \}\}/)
  assert.match(settings, /<Section title=\{t\('settings\.general'\)\}>\s*<Card>[\s\S]*?<Segmented<Theme>\s+label=\{t\('settings\.theme'\)\}\s+value=\{theme\}\s+onChange=\{setTheme\}/)
  assert.match(settings, /<SwitchField\s+id="reduce-avatar-motion"[\s\S]*?checked=\{reduced\}\s+disabled=\{system\}\s+onCheckedChange=\{setReduced\}/)
  assert.match(settings, /<Field id="assist-engine"[^>]+>\s*<Control kind="select" native\s+value=\{current\}\s+disabled=\{!provider\.data \|\| save\.isPending\}/)
  assert.match(project, /<Section title=\{t\('settings\.flow'\)\}>\s*<Card>\s*<DesignModeField projectId=\{project\.id\} value=\{s\.designMode\} onChange=\{\(designMode\) => set\(\{ designMode \}\)\}/)
  assert.match(project, /<Segmented<DesignMode>\s+label=\{t\('settings\.designMode'\)\}\s+value=\{value\}\s+onChange=\{onChange\}[\s\S]*?options=\{DESIGN_MODES\.map/)
  assert.match(project, /<Segmented label=\{t\('settings\.mergeMode'\)\} value=\{s\.mergeMode\} onChange=\{\(v\) => set\(\{ mergeMode: v \}\)\}/)
  assert.match(project, /<Segmented\s+label=\{t\('settings\.approvalTimeout'\)\}\s+value=\{s\.approvalTimeout\}\s+onChange=\{\(v\) => set\(\{ approvalTimeout: v \}\)\}/)
  for (const key of ['reworkCap', 'humanWip', 'botWip', 'taskMaxRuns']) {
    assert.match(project, new RegExp(`<ListRow label=\\{t\\('settings\\.${key}'\\)\\} meta=\\{t\\('settings\\.${key}Hint'\\)\\}\\s+actions=\\{<Stepper`))
  }
  assert.match(project, /<SwitchField id="auto-merge"[^\n]+\n\s*checked=\{s\.autoMerge\} onCheckedChange=\{\(v\) => set\(\{ autoMerge: v \}\)\}/)
  assert.match(project, /<Field id="daily-budget"[\s\S]*?<Control kind="input" type="text" inputMode="decimal" value=\{draft\}[\s\S]*?onBlur=\{commit\}/)
  assert.match(project, /<Field id="branch-input" label=\{t\('repo\.target'\)\} hint=\{t\('repo\.inputHint'\)\} error=\{error \|\| undefined\}>\s*<Control kind="input"\s+ref=\{input\}/)
  assert.doesNotMatch(project, /\bfunction Row\(|<Row\b|<RadioGroup\b/)
  for (const page of [settings, project]) {
    assert.doesNotMatch(page, /<input\b|<select\b|<Switch\b|rounded-xl border bg-card/)
  }
})

test('C1: CLI and API engine editors use real form controls and distinct engine identities', () => {
  assert.match(settings, /<BuiltinEnginesSection \/>\s*<ApiEngines \/>\s*<EnginesSection \/>/)
  assert.match(settings, /e\.builtin && !e\.instance && e\.key !== 'api'/)
  assert.match(settings, /<Field id="eng-key"[^>]+>\s*<Control kind="input" required readOnly=\{!isNew\}/)
  assert.match(settings, /<Field id="eng-cmd"[^>]+>\s*<Control kind="textarea" required/)
  assert.match(api, /<Section title="API 引擎"[^\n]+\n\s*<Card>\s*<QueryView\s+query=\{instances\}/)
  for (const [id, kind, name] of [
    ['name', 'input', 'name'], ['protocol', 'select', 'protocol'], ['url', 'input', 'url'],
    ['secret', 'input', 'secret'], ['model', 'input', 'model'], ['concurrency', 'input', 'concurrency'],
    ['price-in', 'input', 'priceIn'], ['price-out', 'input', 'priceOut'],
  ]) {
    assert.match(api, new RegExp(`<Field id="api-${id}"[^>]+>\\s*<Control kind="${kind}"[^>]* name="${name}"`))
  }
  assert.match(api, /<SwitchField id="api-vision"[\s\S]*?checked=\{vision\} onCheckedChange=\{setVision\}/)
  assert.match(api, /<SwitchField\s+id=\{`api-engine-enabled-\$\{item\.id\}`\}[\s\S]*?checked=\{item\.enabled\}[\s\S]*?toggle\.mutate\(\{ id: item\.id, enabled \}/)
  assert.match(api, /save\.mutate\(\{ id: item\?\.id, input: \{ name: get\('name'\), baseUrl, model: get\('model'\), key: get\('secret'\) \|\| undefined,/)
  assert.match(api, /<ActionRow\s+others=\{\[\{ variant: 'ghost', disabled: save\.isPending, onClick: close, children: '取消' \}\]\}\s+primary=\{\{ type: 'submit', busy: save\.isPending, children: '保存' \}\}/)
  assert.match(api, /\{confirm \? \([\s\S]*?<ActionRow[\s\S]*?onClick: \(\) => setConfirm\(false\)[\s\S]*?danger=\{\{[\s\S]*?onClick: \(\) => remove\.mutate\(item\.id/)
  assert.match(api, /onClick: \(\) => \{ remove\.reset\(\); setConfirm\(true\) \}/)
  assert.doesNotMatch(api, /<(?:Input|input|select|Switch)\b|<Button type="submit"/)
})

test('C1: Bot add and both deletion states use action slots with the existing guards', () => {
  assert.match(addBot, /<Segmented<Role>\s+label=\{t\('addBot\.role'\)\}\s+value=\{role\}\s+onChange=\{setRole\}/)
  assert.match(addBot, /<Field id="bot-name"[^>]+>\s*<Control kind="input" maxLength=\{16\}/)
  assert.match(addBot, /<Select value=\{value \|\| null\}[^\n]+\n\s*<Control kind="select" aria-label="引擎">/)
  assert.match(addBot, /<ActionRow primary=\{\{ type: 'submit', disabled: !allowed, busy: add\.isPending, children: t\('addBot\.add'\) \}\}/)
  assert.match(bot, /const list = \(engines\.data \?\? \[\]\)\.filter\(e => !pm \|\| e\.instance\)/)
  assert.match(project, /bot\.role === 'pm' \? \(\s*<DropdownMenuItem[^>]+disabled>/)
  assert.match(deleteBot, /setPhase\(active\.length \? 'blocked' : 'confirm'\)/)
  assert.match(deleteBot, /if \(!del\.isPending\) setPhase\(null\)/)
  assert.match(deleteBot, /if \(phase === 'blocked'\)[\s\S]*?<ActionRow\s+primary=\{\{ autoFocus: true, onClick: onClose, children: t\('botDelete\.gotIt'\) \}\}\s+others=\{bot\.enabled \? \[\{/)
  assert.match(deleteBot, /<ActionRow\s+align="start"\s+others=\{\[\{ autoFocus: true, disabled: pending, onClick: onClose, children: t\('botDelete\.keep'\) \}\]\}\s+danger=\{\{ busy: pending, onClick: onConfirm,/)
  assert.match(deleteBot, /<DialogContent role="alertdialog"[\s\S]*?<DeleteBotContent/)
  assert.match(bot, /if \(flow\.phase\) \{[\s\S]*?<DeleteBotContent inSheet/)
  assert.doesNotMatch(deleteBot, /<Button\b/)
})

test('C1: quota headings and totals remain in a semantic table with shared rows', () => {
  assert.match(quota, /<Segmented<QuotaWindowKey>\s+label=\{t\('quota\.window'\)\}\s+value=\{value\}\s+onChange=\{onChange\}/)
  assert.match(quota, /<table[^>]*>\s*<caption[^>]*>\{t\('quota\.perBot'\)\}<\/caption>\s*<thead>\s*<ListRow as="tr">/)
  for (const key of ['bot', 'tokensInOut', 'runsShort']) {
    assert.match(quota, new RegExp(`<th scope="col"[^>]*>\\{t\\('quota\\.${key}'\\)\\}</th>`))
  }
  assert.match(quota, /<tbody>\s*\{a\.bots\.map[\s\S]*?<ListRow as="tr" key=\{b\.botId\}[^\n]*\n\s*<th scope="row"[\s\S]*?<td[^>]*>[\s\S]*?<td[^>]*>\{b\.runs\}<\/td>\s*<\/ListRow>/)
  assert.doesNotMatch(quota, /<\/?tr\b/)
})

test('C1: time, tier and avatar controls share primitives and keep their handlers', () => {
  for (const key of ['start', 'end']) {
    assert.match(hours, new RegExp(`<Control kind="input"\\s+type="time"\\s+required\\s+value=\\{r\\.${key}\\}[\\s\\S]*?onBlur=\\{\\(\\) => r\\.${key} && commit\\(draft\\)\\}`))
  }
  assert.match(hours, /<SwitchField id=\{\x60review-hours-weekends-\$\{projectId\}\x60\} label=\{t\('reviewHours\.weekends'\)\}\s+checked=\{weekends\}/)
  assert.match(tiers, /<Control kind="select" id=\{id\} aria-label=\{label\}>\s*<SelectValue/)
  assert.match(tiers, /<Control kind="input" aria-label=\{t\('bot\.tierEffort'/)
  assert.match(tiers, /<Field id=\{\x60\$\{id\}-custom\x60\}[^>]+>\s*<Control kind="input" value=\{model\}/)
  assert.doesNotMatch(hours + tiers, /<(?:input|Input|SelectTrigger|Switch)\b/)
  assert.match(avatar, /<Segmented<EditorTab>\s+as="tabs"\s+label="头像部件"\s+value=\{tab\}\s+onChange=\{value => \{ setTab\(value\); setHidden\(\[\]\) \}\}/)
  assert.match(avatar, /'aria-controls': \x60\$\{tabsId\}-panel-\$\{value\}\x60/)
  assert.match(avatar, /<div role="tabpanel" id=\{\x60\$\{tabsId\}-panel-\$\{value\}\x60\} aria-labelledby=\{\x60\$\{tabsId\}-tab-\$\{value\}\x60\}\s+hidden=\{selected !== value\}/)
  assert.match(avatar, /<ActionRow[\s\S]*?others=\{\[\{ disabled: update\.isPending, onClick: close, children: '取消' \}\]\}\s+primary=\{\{ busy: update\.isPending, onClick: save, children: '保存并应用' \}\}/)
  assert.doesNotMatch(avatar, /<(?:TabsList|TabsTrigger)\b/)
})

test('C1: the shared groups and controls use tokens for both widths and keep hover geometry stable', () => {
  const cardCss = read('components/patterns/card.css')
  const fieldCss = read('components/patterns/field.css')
  const rowCss = read('components/patterns/list-row.css')
  assert.match(cardCss, /\[data-pattern-card\] \{[\s\S]*?padding: var\(--ui-space-card\);[\s\S]*?background: var\(--ui-surface-2\);/)
  assert.match(fieldCss, /--field-control-height: var\(--ui-control-h\);[\s\S]*?@media \(max-width: 768px\), \(pointer: coarse\)[\s\S]*?--field-control-height: var\(--ui-control-h-touch\);/)
  assert.match(fieldCss, /\[data-pattern-switch\] \{[^}]*inline-size: var\(--field-control-height\);[^}]*block-size: var\(--field-control-height\);/)
  assert.doesNotMatch(fieldCss, /:hover/)
  assert.match(rowCss, /\[data-pattern-list-row\]\[data-interactive\]:hover\s*\{\s*background-color: var\(--ui-surface-3\);\s*\}/)
})
