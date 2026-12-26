import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Action, Control, Field } from '@/components/patterns'
import { BotAvatar } from '@/components/bot/avatar'
import { useLogin } from '@/lib/queries'
import { ApiError } from '@/lib/http'
import { demoCredentials, isDemoEntry } from '@/mock/config'

export default function LoginPage() {
  const { t } = useTranslation()
  const login = useLogin()
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const error = login.error instanceof ApiError && login.error.status === 401 ? t('login.wrong') : login.error ? t('login.failed') : ''
  return (
    <main className="flex min-h-svh items-center justify-center bg-(--ui-surface-1) px-4">
      <form
        className="w-full max-w-(--ui-layout-auth) rounded-(--ui-radius-card-lg) border border-(--iris-admin-border) bg-(--ui-surface-2) px-(--ui-space-40) pt-4 pb-(--ui-space-16) max-md:border-0 max-md:bg-transparent max-md:px-1"
        onSubmit={(e) => {
          e.preventDefault()
          if (!user || !password || login.isPending) return
          login.mutate({ user, password })
        }}
      >
        <div className="flex flex-col items-center text-center">
          <BotAvatar role="pm" seed={7} shape="squircle" mood={login.isPending ? 'thinking' : 'idle'} size={68} />
          <h1 className="mt-(--ui-space-24) text-(length:--ui-text-doc-title) leading-9 font-bold text-(--ui-ink-1)">登录 Cadora</h1>
          {isDemoEntry ? (
            <div className="space-y-1 text-(length:--ui-text-detail) text-muted-foreground">
              <p className="font-medium text-foreground">{t('login.demo')}</p>
              <p>{t('login.demoCredentials', demoCredentials)}</p>
            </div>
          ) : <p className="mt-(--ui-space-20) text-(length:--ui-text-2) leading-[21px] text-(--iris-muted)">继续管理你的项目和团队</p>}
        </div>
        <div className="mt-(--ui-space-40) grid gap-(--ui-space-28)">
          <Field id="login-user" label={t('login.user')}>
            <Control kind="input" autoComplete={isDemoEntry ? 'off' : 'username'} autoCapitalize="none" value={user} onChange={(e) => setUser(e.target.value)} />
          </Field>
          <Field id="login-password" label={t('login.password')} error={error || undefined}>
            <Control kind="input" type="password" autoComplete={isDemoEntry ? 'off' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        </div>
        <Action type="submit" variant="primary" className="mt-(--ui-space-40) h-12! w-full rounded-(--ui-radius-control)! text-(length:--ui-text-2)! [&:not(:disabled)]:bg-(--ui-preview-accent)!" disabled={!user || !password} busy={login.isPending}>
          登录
        </Action>
      </form>
    </main>
  )
}
