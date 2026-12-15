import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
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
        <div className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="login-user" className="text-[13px] text-muted-foreground">{t('login.user')}</label>
            <input id="login-user" autoComplete={isDemoEntry ? 'off' : 'username'} autoCapitalize="none" value={user} onChange={(e) => setUser(e.target.value)} className="h-11 w-full rounded-lg border bg-card px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
          </div>
          <div className="space-y-1">
            <label htmlFor="login-password" className="text-[13px] text-muted-foreground">{t('login.password')}</label>
            <input id="login-password" type="password" autoComplete={isDemoEntry ? 'off' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!error} aria-describedby="login-error" className="h-11 w-full rounded-lg border bg-card px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive" />
          </div>
          <p id="login-error" aria-live="polite" className="min-h-5 text-[13px] text-destructive">{error}</p>
        </div>
        <Button type="submit" size="touch" className="w-full" disabled={!user || !password || login.isPending}>
          {t('login.submit')}
        </Button>
      </form>
    </main>
  )
}
