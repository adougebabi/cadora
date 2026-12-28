import type { CadoraIssue, CadoraIssuesResponse, CadoraIssueSettings, CadoraIssueTestResponse } from '@/lib/types'
import { ApiError } from '@/lib/http'

const repo = 'adougebabi/cadora'
const repoUrl = `https://github.com/${repo}`
const byProject = new Map<string, CadoraIssue[]>()
const tokenStorageKey = 'mock:cadora-issues-token'
let token = (() => { try { return globalThis.localStorage?.getItem(tokenStorageKey) ?? '' } catch { return '' } })()
let updatedAt = token ? Date.now() : 0
let sequence = 1

function scenario(): string {
  const raw = `${globalThis.location?.search ?? ''} ${globalThis.location?.hash ?? ''}`
  return new URLSearchParams(raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : '').get('mock-scenario') ?? ''
}
function issue(_projectId: string, state: CadoraIssue['state'] = 'submitted'): CadoraIssue {
  const id = `CI-${(sequence++).toString(16).padStart(6, '0')}`
  const now = Date.now()
  return { id, kind: 'bug', area: '界面', title: '反馈表单无法保存', body: '使用场景\n一个网页项目的设置页\n\n出现的问题\n保存操作没有完成\n\n影响\n无法完成设置\n\n运行环境\n未知\n\n反馈编号\n' + id, source: 'chat', state, issueNumber: state === 'submitted' ? sequence + 40 : 0, issueUrl: state === 'submitted' ? `${repoUrl}/issues/${sequence + 40}` : '', issueState: state === 'submitted' ? 'open' : '', stateReason: state === 'failed' ? '令牌尚未配置' : '', syncedAt: now, syncError: '', errorCode: state === 'failed' ? 'NOT_CONFIGURED' : '', error: state === 'failed' ? '请先配置令牌' : '', manualUrl: '', reportCount: 1, createdAt: now - 86_400_000, updatedAt: now }
}
function seed(projectId: string): CadoraIssue[] {
  if (!byProject.has(projectId)) byProject.set(projectId, scenario() === 'issue-empty' ? [] : [issue(projectId, scenario() === 'issue-failed' || scenario() === 'issue-unconfigured' ? 'failed' : 'submitted')])
  return byProject.get(projectId)!
}
function settings(): CadoraIssueSettings { return { repo, repoUrl, hasToken: !!token, tokenMasked: token ? `••••${token.slice(-4)}` : '', updatedAt } }
export const cadoraIssuesMock = {
  async list(projectId: string): Promise<CadoraIssuesResponse> {
    return { repo, configured: !!token, isCadora: projectId === 'cadora', items: structuredClone(seed(projectId)).reverse() }
  },
  async retry(projectId: string, id: string) {
    const row = seed(projectId).find(item => item.id === id)
    if (!row) throw new ApiError(404, 'NOT_FOUND', '找不到这条反馈')
    if (!token) { row.state = 'failed'; row.errorCode = 'NOT_CONFIGURED'; row.error = '请先配置令牌'; row.stateReason = row.error; return { result: 'failed', issue: structuredClone(row) } }
    row.state = 'submitted'; row.issueNumber = 42; row.issueUrl = `${repoUrl}/issues/42`; row.issueState = 'open'; row.error = ''; row.errorCode = ''; row.stateReason = ''; row.updatedAt = Date.now()
    return { result: 'created', issue: structuredClone(row) }
  },
  async sync(projectId: string): Promise<CadoraIssuesResponse> { if (scenario() === 'issue-sync-failed') throw new ApiError(503, 'UNREACHABLE', 'GitHub 暂时无法访问'); return this.list(projectId) },
  async remove(projectId: string, id: string) { const rows = seed(projectId); const row = rows.find(item => item.id === id); if (!row) throw new ApiError(404, 'NOT_FOUND', '找不到这条反馈'); if (row.state !== 'failed') throw new ApiError(409, 'STATE', '只能删除失败记录'); byProject.set(projectId, rows.filter(item => item.id !== id)); return { ok: true as const } },
  async getSettings() { return settings() },
  async saveSettings(input: { token?: string; clearToken?: boolean }) { if (input.clearToken) token = ''; else if (input.token?.trim()) token = input.token.trim(); try { if (token) localStorage.setItem(tokenStorageKey, token); else localStorage.removeItem(tokenStorageKey) } catch { /* storage unavailable in isolated previews */ } updatedAt = Date.now(); return settings() },
  async testSettings(): Promise<CadoraIssueTestResponse> {
    if (scenario() === 'issue-failed') return { ok: false, code: 'TOKEN_INVALID', summary: '令牌无效或已过期。\n请检查令牌权限是否包含 Issues 写入。\n若令牌已轮换，请粘贴最新令牌后重试。', expiresAt: '' }
    if (!token) return { ok: false, code: 'NOT_CONFIGURED', summary: '尚未配置令牌', expiresAt: '' }
    return { ok: true, code: '', summary: '令牌有效，仓库可达且已开启 Issues。写权限会在首次提交时确认。', expiresAt: '' }
  },
}
