// cadora: T-879 C1
// cadora: T-879 C2
// cadora: T-879 C3
// cadora: T-879 C4
// cadora-routes: /settings
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const run = promisify(execFile)
const expect = baseExpect.configure({ timeout: 25_000 })
const base = previewUrl()
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const settingsPath = '/api/v1/settings/cadora-issues'
const connectPath = `${settingsPath}/github/connect`
const pageUrl = `${base}/#/settings?mock-scenario=auth-edge-upstream`
const invalidRequestId = 'T879:INVALID'
const fakeToken = `ghp_${randomUUID().replaceAll('-', '')}T879`
const safe = value => String(value).replaceAll(fakeToken, '[redacted]')

let browser, page, api, upstream, work, apiUrl, authHeaders
let logs = ''
let fixture
const replies = []
const pageErrors = []
process.once('exit', () => api?.kill()) // Also stop the API if the regression watchdog exits.

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}

function close(server) {
  return new Promise(resolve => server.close(resolve))
}

function githubFixture() {
  return createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json')
    if (request.method === 'POST' && request.url === '/login/device/code') {
      fixture.starts++
      response.end(JSON.stringify({
        device_code: fixture.deviceCode, user_code: fixture.userCode,
        verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 1,
      }))
    } else if (request.method === 'POST' && request.url === '/login/oauth/access_token') {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const code = new URLSearchParams(Buffer.concat(chunks).toString()).get('device_code')
      fixture.polls.push({ code, outcome: fixture.outcome })
      if (fixture.outcome === 'invalid') {
        response.statusCode = 502
        response.setHeader('X-GitHub-Request-Id', invalidRequestId)
        response.end(JSON.stringify({ access_token: fakeToken, error_description: `upstream failure: ${fakeToken}` }))
      } else {
        response.end(JSON.stringify({ error: fixture.outcome }))
      }
    } else {
      response.writeHead(404).end()
    }
  })
}

async function startApi() {
  work = await mkdtemp(join(process.env.CADORA_EVIDENCE_DIR || tmpdir(), 't879-'))
  upstream = githubFixture()
  const githubUrl = await listen(upstream)
  const binary = join(work, 'cadora')
  const data = join(work, 'data')
  await run('go', ['build', '-o', binary, './cmd/cadora'], { cwd: repo, timeout: 120_000 })
  const credentials = { user: 'verify', password: 'verify-password-123' }
  const setup = run(binary, ['user', 'set-password', credentials.user, '--data', data], { timeout: 35_000 })
  setup.child.stdin.end(`${credentials.password}\n`)
  await setup

  const reservation = createServer()
  apiUrl = await listen(reservation)
  await close(reservation)
  api = spawn(binary, ['server', '--data', data, '--addr', new URL(apiUrl).host], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CADORA_GITHUB_WEB_URL: githubUrl, CADORA_GITHUB_APP_CLIENT_ID: 't879-fixture' },
  })
  for (const stream of [api.stdout, api.stderr]) {
    stream.setEncoding('utf8').on('data', chunk => { logs += chunk })
  }
  await expect.poll(async () => {
    const response = await fetch(`${apiUrl}/healthz`, { signal: AbortSignal.timeout(1000) }).catch(() => null)
    return response?.ok
  }, { message: '隔离的 Cadora API 应通过健康检查' }).toBe(true)
  const login = await fetch(`${apiUrl}/api/v1/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials), signal: AbortSignal.timeout(30_000),
  })
  assert.equal(login.status, 200, '隔离 API 登录失败')
  authHeaders = {
    Cookie: login.headers.get('set-cookie').split(';', 1)[0],
    'X-CSRF-Token': (await login.json()).csrf,
  }
}

async function openPage() {
  browser ??= await launchBrowser()
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(25_000)
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.route(url => [settingsPath, connectPath].includes(url.pathname), async route => {
    const request = route.request()
    const method = request.method()
    const path = new URL(request.url()).pathname
    const body = request.postData()
    const response = await fetch(apiUrl + path, {
      method, body, headers: { ...authHeaders, ...(body && { 'Content-Type': 'application/json' }) },
      signal: AbortSignal.timeout(12_000),
    })
    const raw = await response.text()
    replies.push({ method, status: response.status, raw })
    await route.fulfill({ status: response.status, contentType: 'application/json', body: raw })
  })
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
}

const section = () => page.locator('section').filter({
  has: page.getByRole('heading', { name: 'Cadora 问题反馈', exact: true }),
})
const cancel = () => section().getByRole('button', { name: '取消连接', exact: true })
const waiting = () => section().getByText('等待 GitHub 授权', { exact: true })
const readReplies = () => replies.filter(reply => reply.method === 'GET')

async function assertWaiting(label) {
  await expect(waiting(), `${label} 应显示授权等待状态`).toBeVisible()
  assert.equal(await section().locator('code').innerText(), fixture.userCode, `${label} 应显示同一会话的用户码`)
  await expect(cancel(), `${label} 应保留取消连接按钮`).toBeEnabled()
  await expect(section().getByText('未连接 GitHub', { exact: true }), `${label} 回到了未连接状态`).toHaveCount(0)
}

async function begin() {
  fixture = {
    userCode: 'T879-0001', deviceCode: randomUUID(),
    starts: 0, polls: [], outcome: 'authorization_pending',
  }
  await openPage()
  const connect = section().getByRole('button', { name: '连接 GitHub 账号', exact: true })
  await expect(connect, '应可发起设备授权').toBeEnabled()
  await connect.evaluate(button => button.click())
  await assertWaiting('前置条件')
  assert.equal(fixture.starts, 1, 'GitHub 替身应收到一次设备授权申请')
  await expect.poll(() => fixture.polls.length, { message: 'GitHub 替身应收到设备码轮询' }).toBeGreaterThan(0)
  return JSON.parse(replies.find(reply => reply.method === 'POST').raw).auth.device
}

async function assertResumed(label, previousReads, previousPolls, device) {
  await assertWaiting(label)
  await expect.poll(() => readReplies().length, { message: `${label} 应读取状态并定时重查` }).toBeGreaterThanOrEqual(previousReads + 2)
  await expect.poll(() => fixture.polls.length, { message: `${label} 服务端应继续轮询` }).toBeGreaterThan(previousPolls)
  for (const reply of readReplies().slice(previousReads)) {
    assert.equal(reply.status, 200, label)
    const { auth } = JSON.parse(reply.raw)
    assert.equal(auth.state, 'pending', label)
    assert.deepEqual(auth.device, device, `${label} 更换了授权会话`)
  }
  assert.equal(fixture.starts, 1, `${label} 重新申请了设备码`)
  assert.ok(fixture.polls.every(({ code }) => code === fixture.deviceCode), `${label} 轮询使用了另一个 device_code`)
}

const cases = [
  ['C1', async function multipleReloads(device) {
    for (let refresh = 1; refresh <= 3; refresh++) {
      const reads = readReplies().length
      const polls = fixture.polls.length
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 })
      await assertResumed(`C1 第 ${refresh} 次刷新`, reads, polls, device)
    }
  }],
  ['C2', async function browserRestart(device) {
    await browser.close()
    browser = undefined
    const reads = readReplies().length
    const polls = fixture.polls.length
    await openPage()
    await assertResumed('C2 浏览器关闭后重新打开', reads, polls, device)
  }],
  ['C4', async function secretRedaction() {
    await assertWaiting('C4 前置条件')
    fixture.outcome = 'invalid'
    await expect(section().getByRole('status').filter({ hasText: /未收到有效的 GitHub 授权响应.*仍在自动重试/ }),
      'C4 应处理实际注入的异常响应并继续等待').toBeVisible()
    assert.ok(fixture.polls.filter(({ outcome }) => outcome === 'invalid').length >= 2, 'C4 GitHub 替身应至少返回两次含令牌的异常响应')
    assert.ok(logs.split('\n').some(line => line.includes('device_flow_invalid_response ') && line.includes(`request_id=${invalidRequestId}`)),
      'C4 服务端日志应包含此次异常的诊断记录')
    assert.ok(replies.every(reply => !reply.raw.includes(fakeToken)), 'C4 返回前端的响应体泄露了令牌明文')
    assert.ok(!(await page.locator('body').innerText()).includes(fakeToken), 'C4 页面提示泄露了令牌明文')
    assert.ok(!logs.includes(fakeToken), 'C4 服务端日志泄露了令牌明文')
  }],
  ['C3', async function expiredCode() {
    await assertWaiting('C3 前置条件')
    fixture.outcome = 'expired_token'
    await expect(section().getByRole('status').filter({ hasText: '设备码已过期' }), 'C3 应提示设备码已过期').toBeVisible()
    await expect(waiting(), 'C3 过期后应结束等待').toHaveCount(0)
    await expect(cancel(), 'C3 过期后应收起取消连接按钮').toHaveCount(0)
    assert.ok(fixture.polls.some(({ outcome }) => outcome === 'expired_token'), 'GitHub 替身应已返回 expired_token')
    const reads = readReplies().length
    const polls = fixture.polls.length
    await delay(4000) // Observe beyond the 3 s settings interval and the 1 s upstream interval.
    assert.equal(readReplies().length, reads, 'C3 前端仍在定时请求授权状态')
    assert.equal(fixture.polls.length, polls, 'C3 服务端仍在轮询过期的设备码')
  }],
]

let step = '启动 API'
let started = Date.now()
try {
  await startApi()
  step = '建立授权等待会话'
  started = Date.now()
  const device = await begin()
  for (const [criterion, test] of cases) {
    step = criterion
    started = Date.now()
    await test(device)
    console.log(`T-879 ${criterion} 通过`)
  }
} catch (error) {
  const status = error.signal ? `子进程信号 ${error.signal}\n` : ''
  const rendered = await page?.locator('body').innerText({ timeout: 5000 }).catch(() => '无法读取页面')
  const requests = replies.map(reply => `${reply.method} ${reply.status}`).join(', ') || '无'
  console.error(safe(`T-879 ${step} 失败（${Date.now() - started} ms，设备码申请 ${fixture?.starts ?? 0} 次，GitHub 轮询 ${fixture?.polls.length ?? 0} 次，前端响应 ${requests}）\n${page?.url() ?? ''}\n${rendered?.slice(-3000) ?? ''}\n${pageErrors.join('\n')}\n${status}${error.stack}\n${step === '启动 API' ? logs : ''}`))
  process.exitCode = 1
} finally {
  await browser?.close()
  if (api?.exitCode === null && api.signalCode === null) {
    const stopped = once(api, 'exit')
    api.kill()
    await stopped
  }
  if (upstream) await close(upstream)
  if (work) await rm(work, { recursive: true, force: true })
}
