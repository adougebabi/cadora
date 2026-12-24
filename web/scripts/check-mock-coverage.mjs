import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const src = new URL('../src/', import.meta.url)
const mock = new URL('mock/', src)
const manifest = new URL('COVERAGE.md', mock)
const columns = ['组件', '状态', '对应 mock 场景文件与导出名', '是否覆盖']
const states = ['默认', '加载', '空', '错误', '成功', '禁用', '长文本/多行内容', '数值极值', '无数据（未知）']
const statuses = ['已覆盖', '未覆盖', '不适用']
const reference = /^`([\w-]+\.ts)#([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)` · \S/

function readManifest() {
  const errors = []
  const rows = []
  const seen = new Map()
  let hasHeader = false
  let hasSeparator = false

  for (const [index, line] of readFileSync(manifest, 'utf8').split(/\r?\n/).entries()) {
    const source = line.trim()
    if (!source.startsWith('|')) {
      hasHeader = false
      hasSeparator = false
      continue
    }
    const cells = source.slice(1, -1).split('|').map(cell => cell.trim())
    const location = `COVERAGE.md:${index + 1}`
    if (!source.endsWith('|') || cells.length !== columns.length || cells.some(cell => !cell)) {
      errors.push(`${location} 表格需要四个非空单元格`)
      continue
    }
    if (!hasHeader) {
      hasHeader = cells.every((cell, i) => cell === columns[i])
      if (!hasHeader) errors.push(`${location} 表头应为 ${columns.join(' / ')}`)
      continue
    }
    if (!hasSeparator) {
      hasSeparator = cells.every(cell => /^:?-{3,}:?$/.test(cell))
      if (!hasSeparator) errors.push(`${location} 缺少 Markdown 表头分隔行`)
      continue
    }

    const [component, state, scenario, status] = cells
    const label = `${location} ${component} / ${state}`
    if (!states.includes(state) || !statuses.includes(status)) {
      errors.push(`${label}：无效状态维度或覆盖标记「${status}」`)
      continue
    }
    if (!seen.has(component)) seen.set(component, new Set())
    const componentStates = seen.get(component)
    if (componentStates.has(state)) errors.push(`${label}：重复条目`)
    componentStates.add(state)

    if (status === '不适用') {
      if (!/^— · \S/.test(scenario)) errors.push(`${label}：请填写不适用的原因`)
      continue
    }
    const match = scenario.match(reference)
    if (!match) {
      errors.push(`${label}：请填写 mock 文件名、导出名和触发方式或缺口`)
      continue
    }
    const [, file, name] = match
    rows.push({ label, file, name, status })
  }

  if (!seen.size) errors.push('COVERAGE.md：没有状态条目')
  for (const [component, componentStates] of seen) {
    for (const state of states) {
      if (!componentStates.has(state)) errors.push(`COVERAGE.md ${component} / ${state}：缺少条目`)
    }
  }
  return { errors, rows, components: seen.size }
}

async function checkExports(rows, errors) {
  // Match Vite's source alias and extensionless TypeScript imports when loading the mock.
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!context.parentURL?.startsWith(src.href)) return nextResolve(specifier, context)
      const resolved = specifier.startsWith('@/') ? new URL(specifier.slice(2), src).href : specifier
      try {
        return nextResolve(resolved, context)
      } catch (error) {
        if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.url?.startsWith(src.href)) throw error
        const typed = new URL(`${error.url}.ts`)
        if (!existsSync(typed)) throw error
        return nextResolve(typed.href, context)
      }
    },
  })

  try {
    const namespace = new Map()
    const mockDirectory = realpathSync(mock)
    for (const { label, file, name } of rows) {
      try {
        if (!namespace.has(file)) {
          namespace.set(file, (async () => {
            const moduleUrl = new URL(file, mock)
            if (realpathSync(moduleUrl) !== join(mockDirectory, file)) {
              throw new Error('文件必须位于 web/src/mock')
            }
            return import(moduleUrl.href)
          })())
        }
        let value = await namespace.get(file)
        for (const part of name.split('.')) {
          if (value == null || !Object.hasOwn(value, part)) throw new Error('找不到导出或成员')
          value = value[part]
        }
      } catch (error) {
        errors.push(`${label}：缺失或无法校验 mock 导出 ${file}#${name}（${error.message}）`)
      }
    }
  } finally {
    hook.deregister()
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.some(arg => arg !== '--strict')) {
    console.error('用法：node web/scripts/check-mock-coverage.mjs [--strict]')
    return 2
  }
  const strict = args.includes('--strict')
  const { errors, rows, components } = readManifest()
  const covered = rows.filter(row => row.status === '已覆盖')
  const gaps = rows.filter(row => row.status === '未覆盖')
  await checkExports(covered, errors)

  for (const error of errors) console.error(error)
  if (strict) {
    for (const { label, file, name } of gaps) {
      console.error(`${label}：未覆盖，缺少 mock 场景导出 ${file}#${name}`)
    }
  }
  console.log(`Mock 覆盖清单：${components} 个组件/控件，${covered.length} 项声明覆盖，${gaps.length} 项未覆盖，${errors.length} 项校验错误。`)
  return errors.length || (strict && gaps.length) ? 1 : 0
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(`Mock 覆盖检查失败（${fileURLToPath(manifest)}）：${error.message}`)
  process.exitCode = 1
}
