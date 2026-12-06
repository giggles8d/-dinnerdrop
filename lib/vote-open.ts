/**
 * Is the family's text vote still open for the week a shop text is about to describe? (Care, Dec 6 2026.)
 *
 * Dec 6 2026: Sarah's house got "your grocery list for 3 dinners is ready, tap to fill your cart" at 10:00 AM while
 * the Saturday vote was still open; it closed at 10:05 and swapped two of the three dinners in. Nov 28-29 three more
 * families got the shop-day text ("your 5 dinners are planned, tap once to fill your cart") a full day before their
 * vote closed. A cart filled from the old list is the wrong cart. While a vote for that week, or a later one, is
 * open, the vote-result text is the one that says the week is set and carries the list link.
 *
 * Used by the shop reminder (lib/reminders, Settings → shop-by day) and the shop-day nudge (lib/shop-day).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

type Row = { week_start: string | null }

/** True when an open vote_rounds row for this household targets `weekStart` or a later week. */
export function voteCoversWeek(rounds: Row[] | null | undefined, weekStart: string | null | undefined): boolean {
  if (!weekStart) return false
  return (rounds ?? []).some((r) => !!r.week_start && r.week_start >= weekStart)
}

export async function voteOpenForWeek(admin: SupabaseClient, householdId: string | null | undefined, weekStart: string | null | undefined): Promise<boolean> {
  if (!householdId || !weekStart) return false
  const { data, error } = await admin.from('vote_rounds').select('week_start').eq('household_id', householdId).eq('status', 'open').limit(5)
  // A failed read is "don't know": hold the shop text rather than send a cart link that may be about to change.
  if (error) return true
  return voteCoversWeek(data as Row[] | null, weekStart)
}
