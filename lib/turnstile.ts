/**
 * Cloudflare Turnstile settings shared by the browser and the server. (Sarah, Nov 30 2026: an outside
 * attacker scripted throwaway sign-ups with curl; every sign-up and sign-in now needs a Turnstile token.)
 *
 * How it fits together:
 *   - Supabase checks the token itself on signUp / signInWithPassword / signInWithOtp once "Bot protection"
 *     (CAPTCHA) is switched on in Supabase → Authentication → Attack protection. Until then it ignores the token.
 *   - Our own routes that email codes/links with the service role (/api/auth/email-code, /api/auth/reset) skip
 *     Supabase's check, so they call Cloudflare's siteverify themselves (lib/turnstile-server.ts).
 *   - The real site key (NEXT_PUBLIC_TURNSTILE_SITE_KEY) is only used on www.dinnerdrop.app / dinnerdrop.app.
 *     Previews and local dev use Cloudflare's always-pass test key, which Supabase will REJECT once Bot protection
 *     is on — so after the switch-on, sign-ups on preview URLs fail. Make preview test accounts with the service
 *     role instead (admin.createUser), never through the sign-up form.
 *
 * Safe to import from client and server code.
 */

/** Cloudflare's published test site key: always passes, never shows a challenge. */
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA'

export const TURNSTILE_PROD_HOSTS = ['www.dinnerdrop.app', 'dinnerdrop.app']

/** Browser: the site key to use on this page, or '' when Turnstile isn't set up for this host yet. */
export function turnstileSiteKey(hostname: string): string {
  const real = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ''
  if (TURNSTILE_PROD_HOSTS.includes(hostname)) return real
  return TURNSTILE_TEST_SITE_KEY
}

/** What people see when the check can't run or fails. */
export const TURNSTILE_FAIL_MESSAGE =
  "We couldn't finish the quick security check. Please try again. If it keeps happening, turn off any content " +
  'blocker or VPN, or open this page in Safari or Chrome. Still stuck? Email sarah@dinnerdrop.app and we will help.'

/** True when an auth error came from the CAPTCHA check (Supabase says "captcha verification process failed"). */
export function isCaptchaError(message: string | undefined | null): boolean {
  return !!message && /captcha/i.test(message)
}
