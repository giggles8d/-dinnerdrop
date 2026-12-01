'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { isNativeApp, nativePlatform } from '@/lib/native'
import EmailCodeSignIn from '@/components/EmailCodeSignIn'
import { emailProblem } from '@/lib/email-check'
import EmailTypoHint, { useEmailTypo } from '@/components/EmailTypoHint'
import { rememberPickedStyle } from '@/lib/picked-style'
import { useTurnstile } from '@/components/Turnstile'
import { TURNSTILE_FAIL_MESSAGE, isCaptchaError } from '@/lib/turnstile'

function SignupForm() {
  const [email, setEmail] = useState('')
  // Typo check: shown once; submitting the same address again goes through (it may be right).
  const [warnedFor, setWarnedFor] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [magicSent, setMagicSent] = useState(false)
  const [codeSent, setCodeSent] = useState(false)
  // One-tap "Did you mean …@gmail.com?" (Nov 25 2026: @gmil.com, @g.com, @iicloud.com sign-ups bounced).
  const typo = useEmailTypo(email, setEmail, 'signup')
  const searchParams = useSearchParams()
  const nextUrl = searchParams.get('redirect') || null
  // From a plan-style landing page (/dinners/…): pre-pick that style in the setup walkthrough.
  const pickedStyle = searchParams.get('style')
  useEffect(() => { rememberPickedStyle(pickedStyle) }, [pickedStyle])
  // Coming from a "Try Family" button: the next step is Stripe Checkout
  // (14-day trial), so the "no card" line would be false here.
  const toTrial = !!nextUrl && nextUrl.startsWith('/subscribe')

  const supabase = createClient()
  // Bot check on every sign-up call (Sarah, Nov 30 2026). A fresh token per call: tokens work once.
  const turnstile = useTurnstile('signup')
  async function captcha(): Promise<string | undefined | null> {
    try { return await turnstile.getToken() } catch { setError(TURNSTILE_FAIL_MESSAGE); setLoading(false); return null }
  }

  // Instant value: new users land straight on the dashboard, where their first
  // week of dinners auto-generates with smart defaults. The personalization
  // quiz is offered after they've seen the plan — not as a gate before it.
  function buildCallbackUrl() {
    const destination = postSignupDestination()
    return `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(destination)}`
  }

  // Always carry new=1: that's what fires the ad platforms' signup conversion on landing
  // (the /start ads send ?redirect=/dashboard, which used to drop it).
  function postSignupDestination() {
    if (!nextUrl || !nextUrl.startsWith('/')) return '/dashboard?new=1'
    if (/[?&]new=1(&|$)/.test(nextUrl)) return nextUrl
    return nextUrl + (nextUrl.includes('?') ? '&' : '?') + 'new=1'
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault()
    if (typo.holdSubmit()) { setError(''); return }
    // Problems we can't fix in one tap (no ending, odd ending) keep the Nov 8 text warning.
    const problem = typo.suggestion ? null : emailProblem(email)
    if (problem && warnedFor !== email.trim().toLowerCase()) {
      setWarnedFor(email.trim().toLowerCase())
      setError(`${problem} Fix it above, or tap the button again if it's right.`)
      return
    }
    setLoading(true)
    setError('')

    // Instant signup: create the account and sign the user straight in — no email
    // to verify, no link to click, no password for them to remember (we generate a
    // strong random one they never see; returning users sign in via magic link).
    // This requires Supabase "Confirm email" to be OFF. If it's still on, or the
    // account already exists, we fall back to a one-click email link so nothing breaks.
    let captchaToken = await captcha()
    if (captchaToken === null) return
    const password = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, "").slice(0, 64) // Supabase max is 72
    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: buildCallbackUrl(), captchaToken },
    })

    if (signUpError) {
      if (isCaptchaError(signUpError.message)) { setError(TURNSTILE_FAIL_MESSAGE); setLoading(false); return }
      // signUp used up the token; the fallback below needs a new one.
      captchaToken = await captcha()
      if (captchaToken === null) return
      // Most likely an existing account. In the phone app, sign in with an emailed code
      // (a magic link would open Safari, not the app).
      if (isNativeApp()) {
        const r = await fetch('/api/auth/email-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, create: true, captchaToken }) })
        const j = await r.json().catch(() => ({}))
        setLoading(false)
        if (!r.ok) { setError(j.error || 'Could not send a code. Try again.'); return }
        setCodeSent(true)
        return
      }
      // Website: send a one-click sign-in link instead.
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: buildCallbackUrl(), shouldCreateUser: true, captchaToken },
      })
      if (otpError) {
        setError(isCaptchaError(otpError.message) ? TURNSTILE_FAIL_MESSAGE : otpError.message)
        setLoading(false)
        return
      }
      setMagicSent(true)
      setLoading(false)
      return
    }

    // Session present → "Confirm email" is OFF, user is logged in instantly.
    if (data.session && data.user) {
      window.location.assign(postSignupDestination())
      return
    }

    // No session → "Confirm email" still enabled. Supabase sent a confirmation
    // email; show the inbox screen as a graceful fallback until the toggle is off.
    setMagicSent(true)
    setLoading(false)
  }

  async function handleGoogleSignup() {
    setError('')
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: buildCallbackUrl(),
      },
    })

    if (error) {
      setError(error.message)
    }
  }

  if (codeSent) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <EmailCodeSignIn email={email} onBack={() => setCodeSent(false)} onDone={() => window.location.assign(postSignupDestination())} />
      </div>
    )
  }

  if (magicSent) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="w-full max-w-md space-y-6 text-center">
          <div className="text-6xl">📩</div>
          <h1 className="text-3xl font-heading font-bold text-foreground">Check your inbox</h1>
          <p className="text-muted-foreground leading-relaxed">
            We sent a magic link to <strong className="text-foreground">{email}</strong>.
            <br />Click it to finish setting up your account.
          </p>
          <p className="text-xs text-muted-foreground">
            Didn&apos;t get it? Check your spam folder, or{' '}
            <button onClick={() => setMagicSent(false)} className="text-primary hover:underline font-medium">
              try a different email
            </button>.
          </p>
        </div>
      </div>
    )
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md space-y-8">
         <div className="text-center">
          {/* Logo so a visitor from an ad knows where they are (Nov 25 2026 review). */}
          <Link href="/" className="inline-flex min-h-[44px] items-center gap-2 mb-4" aria-label="DinnerDrop home">
            <span className="w-2 h-2 rounded-full bg-accent" aria-hidden="true" />
            <span className="font-heading font-bold text-xl text-primary">DinnerDrop</span>
          </Link>
          <h1 className="text-3xl font-heading font-bold text-foreground">
            {toTrial ? 'Keep Family after your free 14 days' : 'Create your free account'}
          </h1>
          <p className="mt-2 text-muted-foreground">
            {toTrial
              ? 'Step 1 of 2: your email. Step 2: add a card at secure checkout. Your first 14 days of Family are free either way; the card keeps Family after that. $0 today, then $4.99/month unless you cancel.'
              : 'Just your email. No password, no card. Next, a few quick taps (about a minute) so your week fits your family.'}
          </p>
        </div>

        {error && (
          <div className="bg-destructive/10 text-destructive text-sm p-3 rounded-md">
            {error}
          </div>
        )}

        {turnstile.element}

        <form onSubmit={handleSignup} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-foreground">
              Email
            </label>
            <input
              id="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
              aria-describedby={typo.visible ? 'email-typo' : undefined}
              className="mt-1 block w-full rounded-md border border-input bg-background px-3 py-2 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              placeholder="you@example.com"
            />
            <div id="email-typo"><EmailTypoHint hint={typo} /></div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-primary px-4 py-3 text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors"
          >
            {loading
              ? 'Setting up your account...'
              : toTrial
                ? 'Continue to secure checkout →'
                : 'Start free →'}
          </button>
          <p className="text-xs text-center text-muted-foreground">
            {toTrial
              ? 'No password to remember. Nothing charged for 14 days, and we email you 3 days before your free Family days end. Cancel anytime from Account.'
              : 'Free forever for planning and your Instacart or Walmart cart. Family texting is free for your first 14 days, no card. No password: you\'re in instantly.'}
          </p>
        </form>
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
          onClick={handleGoogleSignup}
          className="w-full rounded-md border border-input bg-background px-4 py-2 text-foreground font-medium hover:bg-muted transition-colors"
        >
          Continue with Google
        </button>
      </>)}

        <p className="text-center text-xs text-muted-foreground">
          By creating an account you agree to our{' '}
          <Link href="/terms" className="underline hover:text-foreground">Terms</Link> and{' '}
          <Link href="/privacy" className="underline hover:text-foreground">Privacy Policy</Link>. We&apos;ll send a weekly email with your dinners, an easy recipe and the occasional kitchen pick. Unsubscribe anytime.
        </p>
        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{' '}
          <Link href="/login" className="text-primary hover:underline font-medium">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  )
}

export default function SignupPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <SignupForm />
    </Suspense>
  )
}
