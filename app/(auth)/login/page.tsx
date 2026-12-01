'use client'

import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { isNativeApp, nativePlatform } from '@/lib/native'
import EmailCodeSignIn from '@/components/EmailCodeSignIn'
import { useTurnstile } from '@/components/Turnstile'
import { TURNSTILE_FAIL_MESSAGE, isCaptchaError } from '@/lib/turnstile'

function LoginForm() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [magicSent, setMagicSent] = useState(false)
  const [usePassword, setUsePassword] = useState(false)
  const [codeSent, setCodeSent] = useState(false)
  const router = useRouter()
  const searchParams = useSearchParams()
  const redirect = searchParams.get('redirect') || '/dashboard'

  const supabase = createClient()
  // Bot check on every sign-in call (Sarah, Nov 30 2026). A fresh token per call: tokens work once.
  const turnstile = useTurnstile('login')
  async function captcha(): Promise<string | undefined | null> {
    try { return await turnstile.getToken() } catch { setError(TURNSTILE_FAIL_MESSAGE); setLoading(false); return null }
  }

  async function handleMagicLink(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    const captchaToken = await captcha()
    if (captchaToken === null) return

    // In the phone app a magic link would open Safari (the session would land there,
    // not in the app), so the app signs in with an emailed 6-digit code instead.
    if (isNativeApp()) {
      const r = await fetch('/api/auth/email-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, captchaToken }) })
      const j = await r.json().catch(() => ({}))
      setLoading(false)
      if (!r.ok) { setError(j.error || 'Could not send a code. Try again.'); return }
      setCodeSent(true)
      return
    }

    const callbackUrl = `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(redirect)}`
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: callbackUrl,
        // Login flow — don&apos;t auto-create new accounts here. Existing users only.
        shouldCreateUser: false,
        captchaToken,
      },
    })

    if (error) {
      setError(isCaptchaError(error.message) ? TURNSTILE_FAIL_MESSAGE : error.message)
      setLoading(false)
      return
    }

    setMagicSent(true)
    setLoading(false)
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')

    const captchaToken = await captcha()
    if (captchaToken === null) return
    const { error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } })

    if (error) {
      setError(isCaptchaError(error.message) ? TURNSTILE_FAIL_MESSAGE : error.message)
      setLoading(false)
      return
    }

    router.push(redirect)
    router.refresh()
  }

  async function handleGoogleLogin() {
    setError('')
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(redirect)}`,
      },
    })

    if (error) {
      setError(error.message)
    }
  }

  if (codeSent) {
    return <EmailCodeSignIn email={email} onBack={() => setCodeSent(false)} onDone={() => window.location.assign(redirect)} />
  }

  if (magicSent) {
    return (
      <div className="w-full max-w-md space-y-6 text-center">
        <div className="text-6xl">📩</div>
        <h1 className="text-3xl font-heading font-bold text-foreground">Check your inbox</h1>
        <p className="text-muted-foreground leading-relaxed">
          We sent a one-click sign-in link to <strong className="text-foreground">{email}</strong>.
          <br />Click it and you&apos;re in.
        </p>
        <p className="text-xs text-muted-foreground">
          Didn&apos;t get it? Check spam, or{' '}
          <button onClick={() => setMagicSent(false)} className="text-primary hover:underline font-medium">
            try a different email
          </button>.
        </p>
      </div>
    )
  }

  return (
    <div className="w-full max-w-md space-y-8">
      <div className="text-center">
        <h1 className="text-3xl font-heading font-bold text-foreground">Welcome back</h1>
        <p className="mt-2 text-muted-foreground">
          {usePassword
            ? 'Sign in with your password.'
            : isNativeApp() ? "We'll email you a 6-digit sign-in code." : "We'll email you a one-click sign-in link."}
        </p>
      </div>

      {error && (
        <div className="bg-destructive/10 text-destructive text-sm p-3 rounded-md">
          {error}
        </div>
      )}

      {turnstile.element}

      {usePassword ? (
        <form onSubmit={handlePasswordLogin} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-foreground">
              Email
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="mt-1 block w-full rounded-md border border-input bg-background px-3 py-2 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="password" className="block text-sm font-medium text-foreground">
                Password
              </label>
              <Link href="/forgot-password" className="text-xs text-primary hover:underline font-medium">
                Forgot password?
              </Link>
            </div>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="mt-1 block w-full rounded-md border border-input bg-background px-3 py-2 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-primary px-4 py-2 text-primary-foreground font-medium hover:bg-primary/90 disabled:opacity-50 transition-colors"
          >
            {loading ? 'Signing in...' : 'Sign in'}
          </button>
          <button
            type="button"
            onClick={() => setUsePassword(false)}
            className="w-full text-xs text-muted-foreground hover:text-foreground"
          >
            Use magic link instead
          </button>
        </form>
      ) : (
        <form onSubmit={handleMagicLink} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-foreground">
              Email
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
              className="mt-1 block w-full rounded-md border border-input bg-background px-3 py-2 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              placeholder="you@example.com"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-primary px-4 py-3 text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors"
          >
            {loading ? 'Sending…' : isNativeApp() ? 'Email me a sign-in code →' : 'Email me a magic link →'}
          </button>
          <button
            type="button"
            onClick={() => setUsePassword(true)}
            className="w-full text-xs text-muted-foreground hover:text-foreground"
          >
            Or sign in with password
          </button>
        </form>
      )}
      {/* Google sign-in is hidden until the Google provider is switched on in Supabase: it has never been on, and every tap ended in "provider is not enabled" (~12 a day, site review Nov 8 2026). Set NEXT_PUBLIC_GOOGLE_SIGNIN=on to show it. */}
      {process.env.NEXT_PUBLIC_GOOGLE_SIGNIN === 'on' && !(isNativeApp() && nativePlatform() === 'ios') && (<>

      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t border-border" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-background px-2 text-muted-foreground">Or</span>
        </div>
      </div>

      <button
        onClick={handleGoogleLogin}
        className="w-full rounded-md border border-input bg-background px-4 py-2 text-foreground font-medium hover:bg-muted transition-colors"
      >
        Continue with Google
      </button>
      </>)}

      <p className="text-center text-sm text-muted-foreground">
        Don&apos;t have an account?{' '}
        <Link href="/signup" className="text-primary hover:underline font-medium">
          Sign up
        </Link>
      </p>
    </div>
  )
}

export default function LoginPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <Suspense fallback={
        <div className="w-full max-w-md text-center">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
        </div>
      }>
        <LoginForm />
      </Suspense>
    </div>
  )
}
