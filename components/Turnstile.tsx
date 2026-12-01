'use client'

import { useCallback, useEffect, useRef } from 'react'
import { turnstileSiteKey } from '@/lib/turnstile'

/**
 * Cloudflare Turnstile for the sign-up / sign-in forms (Sarah, Nov 30 2026; see lib/turnstile.ts).
 *
 *   const ts = useTurnstile('signup')
 *   ...{ts.element}   // where a challenge may appear (it's invisible for almost everyone)
 *   const captchaToken = await ts.getToken()   // fresh single-use token per auth call; throws if the check fails
 *
 * Tokens work once, so getToken() asks Cloudflare for a new one every time (one submit can make two auth calls:
 * signUp, then a magic link for an existing account). The widget only shows itself when Cloudflare wants a
 * click ("interaction-only"). With no site key for this host, getToken() resolves undefined and the form works
 * as before.
 */

type WidgetOpts = {
  sitekey: string
  action: string
  appearance: 'interaction-only'
  execution: 'execute'
  size: 'flexible'
  'refresh-expired': 'manual'
  callback: (token: string) => void
  'error-callback': (code: string) => boolean
  'expired-callback': () => void
  'timeout-callback': () => void
  'unsupported-callback': () => void
}
type TurnstileApi = {
  render: (el: HTMLElement, opts: WidgetOpts) => string
  execute: (id: string) => void
  reset: (id: string) => void
  remove: (id: string) => void
}
declare global {
  interface Window { turnstile?: TurnstileApi }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
let scriptPromise: Promise<TurnstileApi> | null = null

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (scriptPromise) return scriptPromise
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT_SRC
    s.async = true
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile-missing')))
    s.onerror = () => { scriptPromise = null; s.remove(); reject(new Error('turnstile-script')) }
    document.head.appendChild(s)
  })
  return scriptPromise
}

// Long enough for a person to tick the box if Cloudflare asks; the invisible check takes a second or two.
const TOKEN_TIMEOUT_MS = 90_000

export function useTurnstile(action: string) {
  const box = useRef<HTMLDivElement>(null)
  const widgetId = useRef<string | null>(null)
  const used = useRef(false)
  const pending = useRef<{ resolve: (t: string) => void; reject: (e: Error) => void } | null>(null)

  const settle = useCallback((token: string | null, err?: string) => {
    const p = pending.current
    pending.current = null
    if (!p) return
    if (token) p.resolve(token)
    else p.reject(new Error(err || 'turnstile-failed'))
  }, [])

  const ensureWidget = useCallback(async (): Promise<{ api: TurnstileApi; id: string } | null> => {
    const sitekey = turnstileSiteKey(window.location.hostname)
    if (!sitekey) return null
    const api = await loadTurnstile()
    if (widgetId.current === null) {
      if (!box.current) throw new Error('turnstile-no-container')
      widgetId.current = api.render(box.current, {
        sitekey,
        action,
        appearance: 'interaction-only',
        execution: 'execute',
        size: 'flexible',
        'refresh-expired': 'manual',
        callback: (t) => settle(t),
        'error-callback': (code) => { settle(null, `turnstile-error-${code}`); return true },
        'expired-callback': () => { /* tokens are fetched fresh per call */ },
        'timeout-callback': () => settle(null, 'turnstile-timeout'),
        'unsupported-callback': () => settle(null, 'turnstile-unsupported'),
      })
    }
    return { api, id: widgetId.current }
  }, [action, settle])

  // Start loading early so the first tap isn't slowed down by the script download.
  useEffect(() => {
    ensureWidget().catch(() => { /* reported when the form is submitted */ })
    return () => {
      if (widgetId.current !== null) { try { window.turnstile?.remove(widgetId.current) } catch { /* ignore */ } }
      widgetId.current = null
      settle(null, 'turnstile-unmounted')
    }
  }, [ensureWidget, settle])

  const getToken = useCallback(async (): Promise<string | undefined> => {
    const w = await ensureWidget()
    if (!w) return undefined
    settle(null, 'turnstile-superseded')
    const token = new Promise<string>((resolve, reject) => {
      pending.current = { resolve, reject }
      setTimeout(() => { if (pending.current?.resolve === resolve) settle(null, 'turnstile-slow') }, TOKEN_TIMEOUT_MS)
    })
    if (used.current) w.api.reset(w.id)
    used.current = true
    w.api.execute(w.id)
    return token
  }, [ensureWidget, settle])

  const element = <div ref={box} className="flex justify-center [&:empty]:hidden" data-turnstile={action} />
  return { element, getToken }
}
