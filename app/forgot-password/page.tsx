'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useTurnstile } from '@/components/Turnstile'
import { TURNSTILE_FAIL_MESSAGE } from '@/lib/turnstile'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  // Bot check before we email a reset link (Sarah, Nov 30 2026).
  const turnstile = useTurnstile('reset')


  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    let captchaToken: string | undefined
    try { captchaToken = await turnstile.getToken() } catch { setError(TURNSTILE_FAIL_MESSAGE); setLoading(false); return }

    // Our own reset email (works in any browser) — see app/api/auth/reset/route.ts
    const res = await fetch('/api/auth/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, captchaToken }) })
    const j = await res.json().catch(() => ({}))
    setLoading(false)
    if (!res.ok && j?.error) { setError(j.error); return }
    setSubmitted(true)
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center">
          <h1 className="text-3xl font-heading font-bold text-foreground">Reset your password</h1>
          <p className="mt-2 text-muted-foreground">
            Enter your email and we&apos;ll send you a link to set a new one.
          </p>
        </div>

        {submitted ? (
          <div className="space-y-4">
            <div className="bg-primary/10 text-foreground p-4 rounded-md">
              <p className="font-medium">📬 Check your email</p>
              <p className="text-sm text-muted-foreground mt-2">
                If an account exists for <strong>{email}</strong>, a password reset link is on its way.
                The link expires in 1 hour. (Also check your spam folder — it may land there.)
              </p>
            </div>
            <p className="text-center text-sm text-muted-foreground">
              <Link href="/login" className="text-primary hover:underline font-medium">
                Back to sign in
              </Link>
            </p>
          </div>
        ) : (
          <>
            {error && (
              <div className="bg-destructive/10 text-destructive text-sm p-3 rounded-md">
                {error}
              </div>
            )}

            {turnstile.element}

            <form onSubmit={handleSubmit} className="space-y-4">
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
                disabled={loading || !email}
                className="w-full rounded-md bg-primary px-4 py-2 text-primary-foreground font-medium hover:bg-primary/90 disabled:opacity-50 transition-colors"
              >
                {loading ? 'Sending reset link...' : 'Send reset link'}
              </button>
            </form>

            <p className="text-center text-sm text-muted-foreground">
              Remembered it?{' '}
              <Link href="/login" className="text-primary hover:underline font-medium">
                Back to sign in
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  )
}
