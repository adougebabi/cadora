// Turn the web demo scenario (web/src/mock/data.ts) into the server's demo seed, so both show the same data.
// Times become offsets from "now" (ms) and are rebased when the server imports them.
// Usage: node scripts/gen-demo-seed.mjs   (Node 24 strips the TypeScript types itself)
import fs from 'node:fs'
import path from 'node:path'
import url from 'node:url'

const root = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)))
const before = Date.now()
const data = await import(path.join(root, 'web/src/mock/data.ts'))
const now = Math.round((before + Date.now()) / 2)
const timeKeys = new Set(['at', 'lastSeen', 'updatedAt', 'startedAt', 'endedAt', 'until'])
const rel = (v) => JSON.parse(JSON.stringify(v, (k, x) => (timeKeys.has(k) && typeof x === 'number' && x > 1e12 ? x - now : x)))

const messages = rel(data.messages).map(({ id, conversationId, author, kind, at, ...body }) => ({ id, conversationId, author, kind, at, body }))
const decisions = rel(data.messages)
  .filter((m) => m.kind === 'decision')
  .map((m) => ({ id: m.decisionId, projectId: m.conversationId.split(':')[1], taskId: m.taskId ?? '', question: m.question, options: m.options, createdAt: m.at, state: 'open' }))
const debts = [
  { id: 'DB-1', projectId: 'cc', taskId: 'T-20', text: 'T-20 的 C2 没有验收脚本', createdAt: -3_600_000 },
  { id: 'DB-2', projectId: 'cc', taskId: 'T-15', text: 'T-15 的设计规范没写回', createdAt: -3_600_000 },
]
// Knowledge as repository files (the inverse of what the knowledge page shows).
const knowledge = {}
const proposals = []
for (const [pid, k] of Object.entries(data.knowledge)) {
  knowledge[pid] = {}
  for (const d of k.docs) {
    const front = d.paths.length ? `---\npaths: [${d.paths.join(', ')}]\n---\n` : ''
    knowledge[pid][d.path] = `${front}# ${d.title}\n\n${d.body}\n`
  }
  for (const p of k.proposals) proposals.push({ ...p, taskId: p.taskId ?? '', created: p.created - now })
}
const seed = { projects: data.projects, spaces: rel(data.spaces), bots: rel(data.bots), tasks: rel(data.tasks), runs: rel(data.runs), messages, decisions, debts, knowledge, proposals }
fs.writeFileSync(path.join(root, 'internal/seed/demo.json'), JSON.stringify(seed, null, 1) + '\n')
fs.writeFileSync(path.join(root, 'internal/seed/prototype-P-9.html'), data.prototypeHtml)
console.log(`demo seed: ${seed.projects.length} projects, ${seed.bots.length} bots, ${seed.tasks.length} tasks, ${messages.length} messages, ${decisions.length} decisions`)
