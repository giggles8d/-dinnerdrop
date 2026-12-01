import { TURNSTILE_PROD_HOSTS } from '@/lib/turnstile'

/**
 * Server-side Turnstile check for our own routes that create accounts or email sign-in codes/links with the
 * Supabase service role (those skip Supabase's own CAPTCHA). See lib/turnstile.ts. (Sarah, Nov 30 2026)
 *
 * - TURNSTILE_SECRET_KEY not set → the check is off (returns ok), so this code can ship before the key exists.
 * - Set → the token must pass Cloudflare siteverify. On production the token must also come from
 *   www.dinnerdrop.app / dinnerdrop.app and carry one of the expected actions. Network trouble fails closed.
 */
export async function verifyTurnstile(
  req: Request,
  token: unknown,
  actions: string[],
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) return { ok: true }
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return { ok: false, reason: 'missing-token' }

  const remoteip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
  let result: { success?: boolean; action?: string; hostname?: string; 'error-codes'?: string[] }
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ secret, response: token, ...(remoteip ? { remoteip } : {}) }),
    })
    if (!r.ok) return { ok: false, reason: `siteverify-${r.status}` }
    result = await r.json()
  } catch {
    return { ok: false, reason: 'siteverify-unreachable' }
  }
  if (result.success !== true) return { ok: false, reason: (result['error-codes'] ?? ['failed']).join(',') }
  // Cloudflare's test keys answer with a placeholder hostname/action, so only production checks them.
  if (process.env.VERCEL_ENV === 'production') {
    if (!TURNSTILE_PROD_HOSTS.includes(result.hostname ?? '')) return { ok: false, reason: 'hostname' }
    if (!actions.includes(result.action ?? '')) return { ok: false, reason: 'action' }
  }
  return { ok: true }
}
