/**
 * Tonight's dinner text, worked out from the plan as it is RIGHT NOW.
 *
 * The daily run composes "DinnerDrop tonight: …" at ~7 AM and holds it in sms_outbox until the family's cook-tonight
 * time (3:30 PM by default). What the run read is what gets sent — and the run has been reading a stale plan: the
 * GET cron route's Supabase reads come back from Next's fetch cache (fix/care-2026-11-23-pm / -11-29-am), so
 * tdubb's family was told to cook their Nov 9 gnocchi on Dec 7 (13th time) while their real Monday, set by the
 * 7:05 AM vote close, was chicken tenders — the dinner on the list they opened. A SWAP, a regenerate or a vote
 * closing after 7 AM leaves the held text just as wrong. So the sender re-reads the plan when the row comes due
 * (lib/send-window flushOutbox, inside POST /api/sms/poll, which is not fetch-cached) and rewrites or skips the
 * text; the run uses the same helper, so the two can never disagree.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { mergeSettings, WEEKDAY_LABEL, tripsConfig } from '@/lib/settings'
import { isClassic, tonightTrip } from '@/lib/trips'
import { localNow, timeLabel } from '@/lib/plan'
import type { Meal } from '@/types'

const APP = 'https://www.dinnerdrop.app'

export type TonightDinner = { meal: Meal; line: string; body: string; steps: string }

/** Tonight's dinner for a planner, or null when they have no dinner tonight (not a cook day, no plan, night cleared). */
export async function tonightFor(
  admin: SupabaseClient,
  p: { id: string; timezone?: string | null; settings?: unknown },
  now: Date = new Date(),
): Promise<TonightDinner | null> {
  const settings = mergeSettings(p.settings as Parameters<typeof mergeSettings>[0])
  const tz = p.timezone || 'America/New_York'
  const { weekday, dateStr } = localNow(tz, now)
  if (!settings.plan.cookDays.includes(weekday)) return null
  const tcfg = tripsConfig(settings)
  const tripMode = !isClassic(tcfg)
  const tt = tripMode ? tonightTrip(tcfg, dateStr) : null
  if (tripMode && !tt) return null
  const q = admin.from('meal_plans').select('meals').eq('user_id', p.id)
  const { data: plan } = await (tt ? q.eq('week_start', tt.key) : q).order('created_at', { ascending: false }).limit(1).maybeSingle()
  const meal = ((plan?.meals as Meal[] | null) ?? []).find((m) => m.day === WEEKDAY_LABEL[weekday])
  if (!meal?.name) return null
  const line = `${meal.name} — ${timeLabel(meal)}`
  const steps = `${APP}/recipe/${encodeURIComponent(String(meal.day).toLowerCase())}?cook=1`
  return { meal, line, steps, body: `DinnerDrop tonight: ${line}. Steps: ${steps}` }
}

/**
 * The text a held cook-tonight row should carry now: the same body when nothing changed, a fresh one when the
 * dinner did, or null when there is no dinner tonight any more (the row is then skipped, not sent).
 * Looks up the planner through the household; any lookup failure keeps the original text rather than losing it.
 */
export async function refreshCookTonight(admin: SupabaseClient, householdId: string, body: string, now: Date = new Date()): Promise<string | null> {
  try {
    const { data: h } = await admin.from('households').select('owner_id').eq('id', householdId).maybeSingle()
    if (!h?.owner_id) return body
    const { data: p } = await admin.from('profiles').select('id, timezone, settings').eq('id', h.owner_id).maybeSingle()
    if (!p) return body
    const t = await tonightFor(admin, p, now)
    return t ? t.body : null
  } catch {
    return body
  }
}
