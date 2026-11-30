import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { mergeSettings, WEEKDAYS, tripsConfig } from '@/lib/settings'
import { isClassic } from '@/lib/trips'
import { localNow } from '@/lib/plan'
import { isQuiet } from '@/lib/engagement'
import { dropConfig } from '@/lib/sunday-drop'
import { planWeekAndNotify } from '@/lib/reminders'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * Plan the week `weekStart` for every auto-plan family whose plan day has passed and who still has no week
 * (Nov 30 2026: the Saturday run reached 111 of ~300 families, the Sunday catch-up re-planned families that already
 * had a week off a stale read, and 132 active families started Monday with no dinners and no "your week is ready"
 * email or text — and the daily cron only plans on the plan day and the day after, so there was no way to catch up).
 * Each family gets exactly what the cron would have given them: the week, the plan-ready email or Sunday Drop, and
 * the plan-ready / reorder text (lib/reminders planWeekAndNotify). Quiet families (no cart, visit or text in 14 days)
 * are skipped, as in the cron; families who shopped in the last 24 h or already have the week are left alone.
 *  POST { weekStart, apply?, limit?, userIds? } → without apply: who is due and still unplanned. With apply: plans up
 *  to `limit` (default 20, max 60) of them, oldest sign-ups first, and returns each family's result.
 * Auth: x-image-token (pipeline token in app_kv.recipe_image_token). POST, so no route-handler fetch cache.
 */
async function authorized(req: NextRequest, admin: SupabaseClient): Promise<boolean> {
  const token = req.headers.get('x-image-token') ?? ''
  if (token.length < 32) return false
  const { data } = await admin.from('app_kv').select('value').eq('key', 'recipe_image_token').maybeSingle()
  return (data?.value as { token?: string } | null)?.token === token
}

type ProfileRow = Parameters<typeof planWeekAndNotify>[1]

/** The local date (YYYY-MM-DD) a classic family's auto-plan for `weekStart` runs: Sat/Sun before it, or that weekday of it. */
function planDateFor(planDay: string, weekStart: string): string {
  const idx = WEEKDAYS.indexOf(planDay as never)
  const d = new Date(`${weekStart}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + (planDay === 'sat' ? -2 : planDay === 'sun' ? -1 : Math.max(idx, 0)))
  return d.toISOString().split('T')[0]
}

export async function POST(req: NextRequest) {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  if (!(await authorized(req, admin))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = await req.json().catch(() => ({})) as { weekStart?: string; apply?: boolean; limit?: number; userIds?: string[] }
  const weekStart = String(b.weekStart ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) return NextResponse.json({ error: 'weekStart YYYY-MM-DD required' }, { status: 400 })
  const only = new Set((b.userIds ?? []).map(String))
  const now = new Date()

  const { data: profiles } = await admin
    .from('profiles')
    .select('id, email, full_name, timezone, settings, household_id, family_size, weekly_budget, max_cook_time, cuisine_preference, dietary_needs, subscription_status, is_beta_member, family_until, email_unsubscribed, created_at')
    .order('created_at', { ascending: true })
  const { data: planned } = await admin.from('meal_plans').select('user_id').eq('week_start', weekStart)
  const has = new Set((planned ?? []).map((p) => p.user_id as string))

  const due: ProfileRow[] = []
  let quiet = 0
  for (const p of (profiles ?? []) as ProfileRow[]) {
    if (only.size && !only.has(p.id)) continue
    if (has.has(p.id)) continue
    const settings = mergeSettings(p.settings)
    if (!settings.schedule.autoPlan || !isClassic(tripsConfig(settings))) continue
    const today = localNow(p.timezone || 'America/New_York', now).dateStr
    if (planDateFor(settings.schedule.planDay, weekStart) > today) continue   // their plan day hasn't come yet
    if (await isQuiet(admin, p, now)) { quiet++; continue }
    due.push(p)
  }
  if (!b.apply) return NextResponse.json({ weekStart, due: due.length, quietSkipped: quiet, userIds: due.slice(0, 50).map((p) => p.id) })

  const dropCfg = await dropConfig(admin)
  const started = Date.now()
  const results: Array<{ user: string; email: string | null; planned: boolean; error?: string }> = []
  for (const p of due.slice(0, Math.min(Math.max(Number(b.limit) || 20, 1), 60))) {
    if (Date.now() - started > 250_000) break
    try {
      const planned = await planWeekAndNotify(admin, p, mergeSettings(p.settings), weekStart, { now, dropCfg })
      results.push({ user: p.id, email: p.email, planned })
    } catch (e) {
      results.push({ user: p.id, email: p.email, planned: false, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return NextResponse.json({ weekStart, planned: results.filter((r) => r.planned).length, left: due.length - results.length, results })
}
