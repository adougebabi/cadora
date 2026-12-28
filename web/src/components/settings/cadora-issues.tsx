import { useEffect, useState } from 'react'
import { ExternalLink, KeyRound, ShieldCheck, Trash2 } from 'lucide-react'
import { Action, ConfirmDialog, PanelSection } from '@/components/patterns'
import { Input } from '@/components/ui/input'
import { useCadoraIssueSettings, useSaveCadoraIssueSettings, useTestCadoraIssueSettings } from '@/lib/queries'
import { ApiError } from '@/lib/http'

export function CadoraIssuesSettings() {
  const settings = useCadoraIssueSettings()
  const save = useSaveCadoraIssueSettings()
  const test = useTestCadoraIssueSettings()
  const [token, setToken] = useState('')
  const [clearOpen, setClearOpen] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => { if (settings.data?.hasToken) setToken('') }, [settings.data?.hasToken, settings.data?.updatedAt])
  const saveToken = () => { setMessage(null); save.mutate({ token }, { onSuccess: () => { setToken(''); setMessage('令牌已保存') }, onError: error => setMessage(error instanceof ApiError ? error.message : '保存失败') }) }
  const testConnection = () => { setMessage(null); test.mutate(undefined, { onSuccess: result => setMessage(result.ok ? result.summary : `${result.code}：${result.summary}`), onError: error => setMessage(error instanceof ApiError ? error.message : '测试连接失败') }) }
  const clearToken = () => { save.mutate({ clearToken: true }, { onSuccess: () => { setClearOpen(false); setMessage('令牌已清除') } }) }
  return <PanelSection title="Cadora 问题反馈" className="grid gap-(--ui-space-20)">
    <div className="grid min-w-0 gap-(--ui-space-16) rounded-(--ui-radius-card) border border-(--ui-border-card) p-(--ui-space-16)">
      <div className="flex min-w-0 items-start gap-3"><ShieldCheck aria-hidden className="mt-0.5 size-(--ui-icon-md) shrink-0 text-(--ui-ink-2)" /><div className="min-w-0"><p className="font-medium text-(--ui-ink-1)">提交到 GitHub</p><p className="mt-1 text-sm leading-5 text-(--ui-ink-2)">令牌只需要该仓库的 Issues 读写权限。仓库是公开的，issue 作者会显示为令牌的主人，PM bot 会直接提交。</p><a className="mt-2 inline-flex min-h-(--ui-control-h-touch) items-center gap-1 text-sm text-(--ui-primary-ink)" href={settings.data?.repoUrl ?? 'https://github.com/adougebabi/cadora'} target="_blank" rel="noreferrer">{settings.data?.repo ?? 'adougebabi/cadora'}<ExternalLink aria-hidden className="size-4" /></a></div></div>
      <label className="grid gap-2 text-sm font-medium text-(--ui-ink-1)" htmlFor="cadora-issue-token"><span>个人访问令牌</span><Input id="cadora-issue-token" type="password" value={token} onChange={event => setToken(event.target.value)} placeholder={settings.data?.hasToken ? `已保存（末四位 ${settings.data.tokenMasked.slice(-4)}）` : '粘贴令牌'} autoComplete="off" /></label>
      <div className="flex min-w-0 flex-wrap items-center gap-2" role="toolbar" aria-label="Cadora 问题反馈令牌操作"><Action variant="primary" size="responsive" busy={save.isPending} disabled={!token.trim()} onClick={saveToken}><KeyRound aria-hidden />保存令牌</Action><Action variant="secondary" size="responsive" busy={test.isPending} onClick={testConnection}>测试连接</Action><Action variant="ghost" size="responsive" disabled={!settings.data?.hasToken || save.isPending} onClick={() => setClearOpen(true)}><Trash2 aria-hidden />清除令牌</Action></div>
      {message && <p role="status" className="text-sm text-(--ui-ink-2)" aria-live="polite">{message}</p>}
    </div>
    <ConfirmDialog open={clearOpen} onOpenChange={setClearOpen} title="清除 Cadora 令牌" description="清除后，新的问题反馈将无法提交到 GitHub。" confirmLabel="清除令牌" busy={save.isPending} onConfirm={clearToken} />
  </PanelSection>
}
