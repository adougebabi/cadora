import type { CadoraIssue, CadoraIssueAuth, CadoraIssueDevicePrompt, CadoraIssueRetryResponse, CadoraIssuesResponse, CadoraIssueSettings, CadoraIssueTestResponse } from '@/lib/types'
import { ApiError, httpApi } from '@/lib/http'

const repo = 'adougebabi/cadora'
const repoUrl = `https://github.com/${repo}`
const byProject = new Map<string, CadoraIssue[]>()
const retries = new Map<string, number>()
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const minute = 60_000

/** issue-empty, issue-failed, issue-unconfigured, issue-reauth, issue-connected, issue-sync-failed, issue-unknown; none: a mixed list.
 *  issue-connected: the records of issue-unconfigured after GitHub was connected. */
function readScenario(): string {
  const raw = `${globalThis.location?.search ?? ''} ${globalThis.location?.hash ?? ''}`
  return new URLSearchParams(raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : '').get('mock-scenario') ?? ''
}
// Navigation drops the parameter from the URL; the scenario the page was opened with stays in force.
const opened = readScenario()
const scenario = () => readScenario() || opened
// Let a regression fixture handle the auth HTTP routes while the rest of the app uses mock data.
// The fixture owns the device session, so a reload or a new browser does not recreate it.
const injectedAuth = opened === 'auth-edge-upstream'

const newDevicePrompt = (lifetime = 15 * minute): CadoraIssueDevicePrompt => ({
  userCode: 'R7KD-4Q9M',
  verificationUri: 'https://github.com/login/device',
  expiresAt: Date.now() + lifetime,
})
const DEVICE_STORAGE_KEY = 'cadora:mock-github-device'
const POLL_ERROR_KEY = 'cadora:mock-auth-poll-error'

function loadPendingDevice(): CadoraIssueDevicePrompt | undefined {
  try {
    const raw = globalThis.sessionStorage?.getItem(DEVICE_STORAGE_KEY)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as { scenario?: string; device?: CadoraIssueDevicePrompt }
    if (parsed.scenario !== opened || !parsed.device?.userCode) return undefined
    return parsed.device
  } catch {
    return undefined
  }
}

function savePendingDevice(value?: CadoraIssueDevicePrompt) {
  try {
    if (!value) globalThis.sessionStorage?.removeItem(DEVICE_STORAGE_KEY)
    else globalThis.sessionStorage?.setItem(DEVICE_STORAGE_KEY, JSON.stringify({ scenario: opened, device: value }))
  } catch { /* storage unavailable */ }
}

const available = opened !== 'auth-unavailable'
const connectedAuth = (): CadoraIssueAuth => ({ available, state: 'connected', login: 'cadora-demo', connectedAt: Date.now() })
const denied = 'GitHub 授权已被拒绝，请重新连接'
const reauth = 'GitHub 授权已过期，请重新连接'
let auth: CadoraIssueAuth = { available, state: 'none' }
if (opened === 'auth-reauth' || opened === 'issue-reauth') auth = { ...connectedAuth(), state: 'reauth', error: reauth }
else if (opened === 'auth-denied') auth.error = denied
else if (opened.startsWith('issue-') && opened !== 'issue-unconfigured') auth = connectedAuth()

/** auth-poll-error: polls keep failing. auth-poll-recovers: they fail for 8 s, then GitHub answers that it is
 *  waiting, and 8 s later the authorization succeeds. Each phase outlasts the page's 3 s refresh. */
const pollScenario = opened === 'auth-poll-error' || opened === 'auth-poll-recovers'
const pollPhase = 8000
const pollError = '未收到有效的 GitHub 授权响应，请稍后重试'
let pollStarted = Date.now()
let device = opened === 'auth-pending'
  ? (loadPendingDevice() ?? newDevicePrompt())
  : opened === 'auth-expired'
    ? newDevicePrompt(4500)
    : pollScenario
      ? newDevicePrompt()
      : loadPendingDevice()
let completionTimer: ReturnType<typeof setTimeout> | undefined

function clearDevice() {
  clearTimeout(completionTimer)
  device = undefined
  savePendingDevice(undefined)
}

function settings(): CadoraIssueSettings {
  if (device && device.expiresAt <= Date.now()) {
    clearDevice()
    auth = { ...auth, error: '设备码已过期，请重新发起 GitHub 连接' }
  }
  const elapsed = Date.now() - pollStarted
  if (device && opened === 'auth-poll-recovers' && elapsed >= 2 * pollPhase) {
    clearDevice()
    auth = connectedAuth()
  }
  const failing = opened === 'auth-poll-error' || (opened === 'auth-poll-recovers' && elapsed < pollPhase)
  const current = device ? { ...auth, state: 'pending' as const, error: failing ? pollError : '', device } : auth
  return { repo, repoUrl, mode: current.state === 'connected' ? 'github' : 'manual', auth: current }
}

const body = (scene: string, symptom: string) => `使用场景\n${scene}\n\n出现的问题\n${symptom}\n\n影响\n需要手动重复操作\n\n运行环境\nCadora 版本：未知\n引擎类型：codex`

function issue(id: string, title: string, patch: Partial<CadoraIssue> = {}): CadoraIssue {
  const now = Date.now()
  const number = patch.issueNumber ?? 0
  return {
    id, kind: 'bug', area: '界面', title, body: body('一个网页项目的设置页', '保存操作没有完成'), source: 'chat', state: 'submitted',
    issueNumber: number, issueUrl: number ? `${repoUrl}/issues/${number}` : '', issueState: 'open', stateReason: '', syncedAt: now - 12 * minute, syncError: '',
    errorCode: '', error: '', manualUrl: '', reportCount: 1, createdAt: now - 1440 * minute, updatedAt: now - 12 * minute, ...patch,
  }
}
const failed = (id: string, title: string, patch: Partial<CadoraIssue> = {}) =>
  issue(id, title, { state: 'failed', issueState: '', syncedAt: 0, errorCode: 'UNREACHABLE', error: '连接 GitHub 超时，稍后可以重试', manualUrl: `${repoUrl}/issues/new?title=${encodeURIComponent(title)}`, ...patch })
/** Waiting to be submitted by hand. The server puts the feedback number and a hidden marker in the text. */
function manual(id: string, title: string, patch: Partial<CadoraIssue> = {}): CadoraIssue {
  const row = issue(id, title, { state: 'manual', issueState: '', syncedAt: 0, errorCode: 'NOT_CONFIGURED', ...patch })
  const full = `${row.body}\n\n反馈编号：${id}\n<!-- cadora-issue:${id} -->`
  const link = (text: string) => `${repoUrl}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`
  if (link(full).length <= 8000) return { ...row, manualUrl: link(full) }
  return { ...row, manualUrl: link(full.slice(0, 700)), manualTruncated: true, manualBody: full }
}
const manualRows = (patch: Partial<CadoraIssue> = {}) => [
  manual('CI-9c1f07', '[缺陷] 反馈表单无法保存', patch),
  manual('CI-4d8a12', '[缺陷] 长篇运行记录导出后缺少后半段', { body: body('导出一次很长的运行记录', Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 步：打开运行记录并导出，文件只包含前半段内容。`).join('\n')), ...patch }),
]

function fixtures(projectId: string): CadoraIssue[] {
  if (projectId === 'cadora') return []
  if (projectId !== 'mist-tide') return [issue('CI-5b20e1', '[优化] 看板希望能按标签筛选', { kind: 'improvement', issueNumber: 61, body: '现在的情况\n只能逐张查看卡片\n\n希望怎样\n按标签筛选\n\n为什么需要\n卡片多时不好找\n\nCadora 版本\n未知' })]
  switch (scenario()) {
    case 'issue-empty': return []
    case 'issue-unknown': return [issue('CI-0e44d2', '[缺陷] 通知点开后停在空白页', { issueNumber: 57, issueState: '', syncedAt: 0 })]
    case 'issue-failed': return [failed('CI-9c1f07', '[缺陷] 反馈表单无法保存')]
    case 'issue-unconfigured': return manualRows()
    case 'issue-connected': return manualRows()
    case 'issue-reauth': return manualRows({ errorCode: 'REAUTH_REQUIRED', error: 'GitHub 授权已失效，请重新连接' })
  }
  return [
    failed('CI-9c1f07', '[缺陷] 反馈表单无法保存'),
    issue('CI-7f3a9c', '[缺陷] 派工后运行一直停在等待，刷新页面也看不到原因', { issueNumber: 58, reportCount: 3 }),
    issue('CI-0e44d2', '[缺陷] 通知点开后停在空白页', { issueNumber: 57, issueState: '', syncedAt: 0 }),
    issue('CI-2ab81e', '[优化] 希望方案卡能一次答复所有问题', { kind: 'improvement', issueNumber: 52, issueState: 'closed', stateReason: 'completed' }),
    issue('CI-66d0f4', '[优化] 希望支持自定义提示音', { kind: 'improvement', issueNumber: 49, issueState: 'closed', stateReason: 'not_planned' }),
    issue('CI-31c7ba', '[缺陷] 长标题在手机上被截断', { issueNumber: 47, issueState: 'closed', stateReason: 'duplicate' }),
  ]
}
function seed(projectId: string): CadoraIssue[] {
  if (!byProject.has(projectId)) byProject.set(projectId, fixtures(projectId))
  return byProject.get(projectId)!
}
function find(projectId: string, id: string): CadoraIssue {
  const row = seed(projectId).find(item => item.id === id)
  if (!row) throw new ApiError(404, 'NOT_FOUND', '找不到这条反馈')
  return row
}
export const cadoraIssuesMock = {
  async list(projectId: string): Promise<CadoraIssuesResponse> {
    const { mode, auth } = settings()
    return { repo, configured: mode === 'github', mode, authState: auth.state, isCadora: projectId === 'cadora', items: structuredClone(seed(projectId)) }
  },
  /** The first retry of a failed record fails again, the next one goes through; a manual record goes through at once. */
  async retry(projectId: string, id: string): Promise<CadoraIssueRetryResponse> {
    const row = find(projectId, id)
    await wait(600)
    const { mode, auth } = settings()
    if (mode === 'manual') {
      const errorCode = auth.state === 'reauth' ? 'REAUTH_REQUIRED' : 'NOT_CONFIGURED'
      Object.assign(row, manual(row.id, row.title, { ...row, state: 'manual', errorCode, error: auth.state === 'reauth' ? auth.error ?? '' : '' }))
      return { result: 'manual', issue: structuredClone(row) }
    }
    const attempt = (retries.get(id) ?? 0) + 1
    retries.set(id, attempt)
    if (row.state === 'failed' && attempt === 1) {
      Object.assign(row, { errorCode: 'RATE_LIMITED', error: 'GitHub 请求次数已达上限，请稍后再试', updatedAt: Date.now() })
      return { result: 'failed', issue: structuredClone(row) }
    }
    Object.assign(row, { state: 'submitted', issueNumber: 64, issueUrl: `${repoUrl}/issues/64`, issueState: 'open', errorCode: '', error: '', manualUrl: '', manualTruncated: undefined, manualBody: undefined, updatedAt: Date.now() })
    return { result: 'created', issue: structuredClone(row) }
  },
  /** issue-sync-failed: opening the page fails for one issue, asking again fails as a whole. */
  async sync(projectId: string): Promise<CadoraIssuesResponse> {
    await wait(300)
    if (settings().mode === 'manual') return this.list(projectId)
    const rows = seed(projectId).filter(row => row.state === 'submitted')
    if (scenario() === 'issue-sync-failed') {
      if (rows.some(row => row.syncError)) throw new ApiError(503, 'UNREACHABLE', 'GitHub 暂时无法访问')
      if (rows[0]) rows[0].syncError = 'GitHub 请求超时'
      return this.list(projectId)
    }
    for (const row of rows) if (row.issueState) row.syncedAt = Date.now()
    return this.list(projectId)
  },
  async remove(projectId: string, id: string) {
    if (!['failed', 'manual'].includes(find(projectId, id).state)) throw new ApiError(409, 'STATE', '只能删除还没有提交的记录')
    byProject.set(projectId, seed(projectId).filter(item => item.id !== id))
  },
  async getSettings() {
    if (injectedAuth) return httpApi.cadoraIssueSettings()
    if (scenario() === 'auth-poll-refresh') {
      const injectError = (() => {
        try { return globalThis.sessionStorage?.getItem(POLL_ERROR_KEY) } catch { return null }
      })()
      if (injectError) throw new ApiError(502, 'BAD_GATEWAY', '授权服务响应异常，请稍后重试')
    }
    return settings()
  },
  async connect(onChange: () => void) {
    if (injectedAuth) return httpApi.connectCadoraGitHub()
    if (!available) throw new ApiError(409, 'GITHUB_APP_NOT_CONFIGURED', '此版本未配置 GitHub App')
    const current = settings()
    if (current.auth.state === 'pending') return current
    device = newDevicePrompt()
    savePendingDevice(device)
    pollStarted = Date.now()
    if (pollScenario || scenario() === 'auth-poll-refresh') return settings()
    completionTimer = setTimeout(() => {
      clearDevice()
      auth = opened === 'auth-denied' ? { ...auth, error: denied } : connectedAuth()
      onChange()
    }, 4500)
    return settings()
  },
  async cancelConnect() {
    if (injectedAuth) return httpApi.cancelCadoraGitHubConnect()
    clearDevice()
    if (auth.state !== 'reauth') auth = { ...auth, error: '' }
    return settings()
  },
  async disconnect() {
    clearDevice()
    auth = { available, state: 'none' }
    return settings()
  },
  async testSettings(): Promise<CadoraIssueTestResponse> {
    if (settings().mode === 'manual') return { ok: false, code: 'NOT_CONFIGURED', summary: '未连接 GitHub，反馈将由你手动提交' }
    if (scenario() === 'issue-failed') return {
      ok: false, code: 'FORBIDDEN', summary: 'GitHub 拒绝访问目标仓库。\n请检查 GitHub App 是否可以访问 adougebabi/cadora。\n确认仓库权限后，再测试连接。',
    }
    return { ok: true, code: '', summary: `已连接 GitHub 账号 ${auth.login}。仓库可达且已开启 Issues。` }
  },
}
