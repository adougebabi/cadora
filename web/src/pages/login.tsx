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
    <main className="flex min-h-svh items-center justify-center bg-background px-4">
      <form
        className="w-full max-w-sm space-y-6"
        onSubmit={(e) => {
          e.preventDefault()
          if (!user || !password || login.isPending) return
          login.mutate({ user, password })
        }}
      >
        <div className="flex flex-col items-center gap-3 text-center">
          <BotAvatar role="pm" seed={7} shape="squircle" mood={login.isPending ? 'thinking' : 'idle'} size={64} />
          <h1 className="text-[20px] font-semibold tracking-tight">{t('login.title')}</h1>
          {isDemoEntry ? (
            <div className="space-y-1 text-[13px] text-muted-foreground">
              <p className="font-medium text-foreground">{t('login.demo')}</p>
              <p>{t('login.demoCredentials', demoCredentials)}</p>
            </div>
          ) : <p className="text-[13px] text-muted-foreground">{t('login.hint')}</p>}
        </div>
        <div>
          <Field id="login-user" label={t('login.user')}>
            <Control kind="input" autoComplete={isDemoEntry ? 'off' : 'username'} autoCapitalize="none" value={user} onChange={(e) => setUser(e.target.value)} />
          </Field>
          <Field id="login-password" label={t('login.password')} error={error || undefined}>
            <Control kind="input" type="password" autoComplete={isDemoEntry ? 'off' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        </div>
        <Action type="submit" variant="primary" className="w-full" disabled={!user || !password} busy={login.isPending}>
          {t('login.submit')}
        </Action>
      </form>
    </main>
  )
}
