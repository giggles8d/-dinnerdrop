import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Per-user rate limits for every route that calls Claude (Sarah, Nov 30 2026 security fix: an outside attacker was
 * making throwaway accounts and probing the app; each AI call costs money). Counts live in public.rate_limits
 * (migration 044) and only the service role can touch them. Fixed windows, so a family that hits a limit waits until
 * the hour (or day) rolls over.
 *
 * Limits are far above what a real family does (a busy week is 2–3 plans and a handful of swaps), so only scripts
 * hit them. Our own server jobs (the cron secret) are never limited. If the counter can't be reached we let the call
 * through: a database hiccup must not break planning.
 */
export const AI_LIMITS = {
  'generate-plan': { limit: 12, windowSeconds: 3600 },
  'generate-list': { limit: 20, windowSeconds: 3600 },
  'swap-meal': { limit: 40, windowSeconds: 3600 },
  'scan-pantry': { limit: 10, windowSeconds: 3600 },
  tonight: { limit: 15, windowSeconds: 3600 },
  'import-favorites': { limit: 10, windowSeconds: 3600 },
  'recipe-import': { limit: 15, windowSeconds: 3600 },
  'family-recipe': { limit: 15, windowSeconds: 3600 },
  'list-estimate': { limit: 30, windowSeconds: 3600 },
  sales: { limit: 10, windowSeconds: 3600 },
  receipt: { limit: 10, windowSeconds: 3600 },
  'family-ask': { limit: 10, windowSeconds: 3600 },
  'vote-draft': { limit: 30, windowSeconds: 3600 },
} as const
export type AiBucket = keyof typeof AI_LIMITS

/** Every AI call by one family, all routes together, per day. */
const DAILY = { bucket: 'ai-day', limit: 200, windowSeconds: 86400 }

export function isCronRequest(request: Request | null | undefined): boolean {
  const auth = request?.headers.get('authorization')
  return !!process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`
}

type Hit = { allowed: boolean; hits: number; retry_after: number }

async function hit(admin: SupabaseClient, userId: string, bucket: string, limit: number, windowSeconds: number): Promise<Hit | null> {
  try {
    const { data, error } = await admin.rpc('hit_rate_limit', { p_user: userId, p_bucket: bucket, p_limit: limit, p_window_seconds: windowSeconds })
    if (error) { console.error('[rate-limit]', bucket, error.message); return null }
    const row = (Array.isArray(data) ? data[0] : data) as Hit | undefined
    return row ?? null
  } catch (e) {
    console.error('[rate-limit]', bucket, e instanceof Error ? e.message : e)
    return null
  }
}

/**
 * Count one AI call for `userId`. Returns a 429 Response to send back when the family is over a limit, or null to go
 * ahead. Pass the request so cron calls skip the limit.
 */
export async function limitAi(admin: SupabaseClient | null, userId: string, bucket: AiBucket, request?: Request | null): Promise<Response | null> {
  if (!userId || isCronRequest(request)) return null
  admin ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { limit, windowSeconds } = AI_LIMITS[bucket]
  const route = await hit(admin, userId, bucket, limit, windowSeconds)
  if (route && !route.allowed) return tooMany(route.retry_after)
  const day = await hit(admin, userId, DAILY.bucket, DAILY.limit, DAILY.windowSeconds)
  if (day && !day.allowed) return tooMany(day.retry_after)
  return null
}

function tooMany(retryAfter: number): Response {
  const mins = Math.max(1, Math.ceil(retryAfter / 60))
  return Response.json(
    { error: `You've done that a lot in a short time. Please try again in ${mins < 60 ? `${mins} minute${mins === 1 ? '' : 's'}` : 'a few hours'}.`, rateLimited: true },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } },
  )
}
