import { t } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { Button, Input, Label } from '@xpert-ai/shadcn-ui'
import { ArrowLeft, ArrowRight, Eye, EyeOff, LoaderCircle, Settings2, ShieldCheck } from '@/icons/hugeicons'
import { BrandLogo } from './branding/BrandLogo'
import branding from '../electron/branding.json'
import { invoke } from './host'
import type { AppState } from './types'
import type { AuthOptions } from './auth-types'

type AuthPage = 'login' | 'signup' | 'forgot' | 'reset'
type LoginProps = { state: AppState; onLogin: (state: AppState) => void; onSettings: () => void }

export function Login(props: LoginProps) {
  return <AuthScreen key={`${props.state.config.apiUrl}|${props.state.config.webUrl}`} {...props} />
}

function AuthScreen({ state, onLogin, onSettings }: LoginProps) {
  const [page, setPage] = useState<AuthPage>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [referralCode, setReferralCode] = useState('')
  const [link, setLink] = useState('')
  const [visiblePassword, setVisiblePassword] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [options, setOptions] = useState<AuthOptions | null>(null)
  const [optionsError, setOptionsError] = useState('')
  const [revision, setRevision] = useState(0)
  const active = useRef(true)
  const operation = useRef('')

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      if (operation.current === 'sso') void invoke('cancelSso').catch(() => {})
    }
  }, [])
  useEffect(() => {
    let current = true
    setOptionsError('')
    void invoke('authOptions').then(
      (value) => {
        if (current) setOptions(value)
      },
      (cause) => {
        if (current) setOptionsError(cause instanceof Error ? cause.message : t('Could not load sign-in options.'))
      }
    )
    return () => {
      current = false
    }
  }, [revision])

  function navigate(next: AuthPage) {
    setPage(next)
    setError('')
    setNotice('')
    setPassword('')
    setConfirmPassword('')
    setLink('')
    setVisiblePassword(false)
  }

  async function run(kind: string, action: () => Promise<void>) {
    if (operation.current) return
    operation.current = kind
    setBusy(kind)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (cause) {
      if (active.current) setError(cause instanceof Error ? cause.message : t('The operation failed. Please retry.'))
    } finally {
      operation.current = ''
      if (active.current) {
        setBusy('')
        setPassword('')
        setConfirmPassword('')
      }
    }
  }

  async function submit() {
    if ((page === 'signup' || page === 'reset') && password !== confirmPassword) {
      setError(t('The passwords do not match.'))
      return
    }
    await run(page, async () => {
      if (page === 'login') {
        const next = await invoke('login', { email, password })
        if (active.current) onLogin(next)
      } else if (page === 'signup') {
        await invoke('signup', { email, password, confirmPassword, referralCode })
        if (active.current) {
          navigate('login')
          setNotice(t('Account created. Check your email to verify your account, then sign in.'))
        }
      } else if (page === 'forgot') {
        await invoke('requestPassword', { email })
        if (active.current)
          setNotice(t('Reset email sent. Open the link in your email, or paste it here to set a new password.'))
      } else {
        await invoke('resetPassword', { link, password, confirmPassword })
        if (active.current) {
          navigate('login')
          setNotice(t('Password updated. Sign in with your new password.'))
        }
      }
    })
  }

  const title = {
    login: t('You set the goal. Bosi leads the team.'),
    signup: t('Create account'),
    forgot: t('Forgot password?'),
    reset: t('Reset password')
  }[page]
  const description = {
    login: t('Sign in with your Xpert account to get started.'),
    signup: t('Create your Xpert account. We will email you a verification link.'),
    forgot: t('Enter your account email to receive a password reset link.'),
    reset: t('Paste the complete link from your reset email and choose a new password.')
  }[page]
  const submitLabel = {
    login: t('Sign in'),
    signup: t('Create account'),
    forgot: t('Send reset email'),
    reset: t('Reset password')
  }[page]
  const newPassword = page === 'signup' || page === 'reset'

  return (
    <div className="relative flex h-full flex-col bg-background">
      <div className="window-drag h-12 shrink-0" />
      <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto px-8 py-10">
        <div className="my-auto w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3">
            <BrandLogo className="size-14" />
            <div>
              <div className="text-2xl font-semibold tracking-tight">{branding.fullName}</div>
              <p className="mt-1 text-sm text-muted-foreground">{t('Your AI team leader.')}</p>
            </div>
          </div>
          {page !== 'login' && (
            <Button
              type="button"
              variant="ghost"
              className="-ml-3 mb-4"
              disabled={!!busy}
              onClick={() => navigate('login')}
            >
              <ArrowLeft />
              {t('Back to sign in')}
            </Button>
          )}
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
          {notice && (
            <p role="status" className="mt-5 rounded-lg border bg-muted p-3 text-sm leading-6">
              {notice}
            </p>
          )}
          <form
            key={page}
            className="mt-6 space-y-5"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            {page !== 'reset' ? (
              <div className="space-y-2">
                <Label htmlFor="email">{t('Email')}</Label>
                <Input
                  className="h-11"
                  id="email"
                  type="email"
                  autoComplete={page === 'login' ? 'username' : 'email'}
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@company.com"
                  disabled={!!busy}
                />
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="reset-link">{t('Password reset link')}</Label>
                <Input
                  className="h-11"
                  id="reset-link"
                  type="url"
                  autoComplete="off"
                  required
                  value={link}
                  onChange={(event) => setLink(event.target.value)}
                  disabled={!!busy}
                />
              </div>
            )}
            {page !== 'forgot' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">{newPassword ? t('New password') : t('Password')}</Label>
                  {page === 'login' && (
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 text-xs"
                      disabled={!!busy}
                      onClick={() => navigate('forgot')}
                    >
                      {t('Forgot password?')}
                    </Button>
                  )}
                </div>
                <div className="relative">
                  <Input
                    className="h-11 pr-12"
                    id="password"
                    type={visiblePassword ? 'text' : 'password'}
                    autoComplete={newPassword ? 'new-password' : 'current-password'}
                    required
                    minLength={newPassword ? (page === 'reset' ? 8 : 6) : undefined}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    disabled={!!busy}
                    aria-describedby={newPassword ? 'password-hint' : undefined}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-0 top-0 size-11"
                    aria-label={visiblePassword ? t('Hide password') : t('Show password')}
                    aria-pressed={visiblePassword}
                    onClick={() => setVisiblePassword(!visiblePassword)}
                  >
                    {visiblePassword ? <EyeOff /> : <Eye />}
                  </Button>
                </div>
                {newPassword && (
                  <p id="password-hint" className="text-xs text-muted-foreground">
                    {t('Use at least {{count}} characters for your password.', { count: page === 'reset' ? 8 : 6 })}
                  </p>
                )}
              </div>
            )}
            {newPassword && (
              <div className="space-y-2">
                <Label htmlFor="confirm-password">{t('Confirm password')}</Label>
                <Input
                  className="h-11"
                  id="confirm-password"
                  type={visiblePassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  disabled={!!busy}
                />
              </div>
            )}
            {page === 'signup' && (
              <div className="space-y-2">
                <Label htmlFor="referral-code">{t('Referral code (optional)')}</Label>
                <Input
                  className="h-11"
                  id="referral-code"
                  maxLength={32}
                  value={referralCode}
                  onChange={(event) => setReferralCode(event.target.value)}
                  disabled={!!busy}
                />
              </div>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" className="h-11 w-full" disabled={!!busy}>
              {busy ? <LoaderCircle className="animate-spin" /> : <ArrowRight />}
              {submitLabel}
            </Button>
          </form>
          {page === 'forgot' && (
            <Button variant="ghost" className="mt-3 w-full" disabled={!!busy} onClick={() => navigate('reset')}>
              {t('I already have a reset link')}
            </Button>
          )}
          {page === 'login' && (
            <>
              {options?.providers.length ? (
                <div className="mt-6 space-y-3 border-t pt-5">
                  <p className="text-center text-xs text-muted-foreground">{t('Or continue with SSO')}</p>
                  {options.providers.map((provider) => (
                    <Button
                      key={provider.provider}
                      variant="outline"
                      className="min-h-11 w-full whitespace-normal"
                      disabled={!!busy || !options.ssoAvailable}
                      onClick={() =>
                        void run('sso', async () => {
                          const next = await invoke('loginSso', { provider: provider.provider })
                          if (active.current) onLogin(next)
                        })
                      }
                    >
                      <ShieldCheck />
                      {t('Continue with {{provider}}', { provider: provider.displayName })}
                    </Button>
                  ))}
                  {!options.ssoAvailable && (
                    <p className="text-xs text-muted-foreground">{t('Open the desktop app to use SSO.')}</p>
                  )}
                  {busy === 'sso' && (
                    <Button variant="ghost" className="w-full" onClick={() => void invoke('cancelSso').catch(() => {})}>
                      {t('Cancel sign-in')}
                    </Button>
                  )}
                </div>
              ) : null}
              {options?.publicSignup && (
                <div className="mt-5 flex items-center justify-center gap-1 text-sm">
                  <span className="text-muted-foreground">{t('New to Xpert?')}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-8 px-2 text-primary"
                    disabled={!!busy}
                    onClick={() => navigate('signup')}
                  >
                    {t('Create account')}
                  </Button>
                </div>
              )}
              {!options && !optionsError && (
                <p role="status" className="mt-5 text-center text-xs text-muted-foreground">
                  {t('Loading sign-in options…')}
                </p>
              )}
              {optionsError && (
                <div className="mt-5 text-center text-xs text-muted-foreground">
                  <p role="alert">
                    {t('Could not load sign-in options.')} {optionsError}
                  </p>
                  <Button variant="ghost" disabled={!!busy} onClick={() => setRevision(revision + 1)}>
                    {t('Retry')}
                  </Button>
                </div>
              )}
              {state.localLoginAvailable && (
                <Button
                  variant="outline"
                  className="mt-3 h-11 w-full"
                  disabled={!!busy}
                  onClick={() =>
                    void run('local', async () => {
                      const next = await invoke('loginLocal')
                      if (active.current) onLogin(next)
                    })
                  }
                >
                  <ShieldCheck />
                  {t('Use local development account')}
                </Button>
              )}
            </>
          )}
          <div className="mt-8 border-t pt-5">
            <p className="mb-2 break-all text-xs text-muted-foreground">
              {t('Current service · {{url}}', { url: state.config.apiUrl })}
            </p>
            <Button className="-ml-3" variant="ghost" onClick={onSettings} disabled={!!busy}>
              <Settings2 />
              {t('Connection settings')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
