// Family texting in one step: save the planner's number (and any family numbers),
// switch texting on, send the YES opt-in texts. Used by the dashboard card and by
// the first-visit setup (lib/onboarding.ts).
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone, smsConfigured } from '@/lib/notify'
import { sendOptIn, textMember, type MemberRow } from '@/lib/texting'
import { isFamilyProfile } from '@/lib/access'
import { mergeSettings } from '@/lib/settings'
import { cartLink, listUrl, shopsInStore } from '@/lib/list-link'
import type { Meal } from '@/types'

export interface SetupProfile {
  id: string
  household_id: string | null
  full_name: string | null
  settings: unknown
  subscription_status: string | null
  is_beta_member: boolean | null
  family_until: string | null
}

export interface SetupResult { ok: true; saved: number; sent?: number; familyRequired?: boolean; reason?: string }

export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://www.dinnerdrop.app'

export async function ensureHousehold(admin: SupabaseClient, profile: SetupProfile): Promise<string | null> {
  if (profile.household_id) return profile.household_id
  const { data: h } = await admin.from('households').insert({ owner_id: profile.id, name: `${(profile.full_name || 'Our').split(' ')[0]} family` }).select('id').single()
  const id = h?.id ?? null
  if (id) { await admin.from('profiles').update({ household_id: id }).eq('id', profile.id); profile.household_id = id }
  return id
}

export async function setupFamilyTexting(
  admin: SupabaseClient,
  profile: SetupProfile,
  input: { ownerPhone?: string | null; members?: Array<{ name?: string; phone?: string }> },
): Promise<SetupResult | { error: string; status: number }> {
  const ownerPhone = normalizePhone(input.ownerPhone)
  const members = (input.members ?? []).map((m) => ({ name: String(m.name ?? '').trim().slice(0, 40), phone: normalizePhone(m.phone) })).filter((m) => m.phone)
  if (!ownerPhone && !members.length) return { error: 'Add at least one phone number', status: 400 }
  // The planner's own number typed again in a family row would make two people share one phone (STOP then hit the
  // wrong row — Nov 3 2026): it belongs to the planner only.
  const familyOnly = members.filter((m) => m.phone !== ownerPhone)


  const householdId = await ensureHousehold(admin, profile)
  if (!householdId) return { error: 'Could not set up the household', status: 500 }

  // Members with phones (skip numbers already in the household).
  const { data: existing } = await admin.from('household_members').select('id, phone, name').eq('household_id', householdId)
  const known = new Set((existing ?? []).map((m) => m.phone).filter(Boolean))
  for (const m of familyOnly) {
    if (known.has(m.phone)) continue
    const sameName = (existing ?? []).find((e) => !e.phone && m.name && e.name?.toLowerCase() === m.name.toLowerCase())
    if (sameName) await admin.from('household_members').update({ phone: m.phone }).eq('id', sameName.id)
    else await admin.from('household_members').insert({ household_id: householdId, name: m.name || 'Family', role: 'adult', age_band: 'adult', phone: m.phone, can_vote: true, can_add: true })
    known.add(m.phone)
  }

  // Texting on + the planner's own number.
  const settings = mergeSettings(profile.settings)
  settings.texting.enabled = true
  if (ownerPhone) settings.texting.ownerPhone = ownerPhone
  await admin.from('profiles').update({ settings }).eq('id', profile.id)
  profile.settings = settings

  // The planner gave us their own number on our form, so they're opted in; everyone else gets the YES text.
  if (ownerPhone) {
    const { data: mine } = await admin.from('household_members').select('id').eq('household_id', householdId).eq('profile_id', profile.id).limit(1)
    if (mine?.[0]) await admin.from('household_members').update({ phone: ownerPhone, phone_opt_in_at: new Date().toISOString(), phone_opted_out: false }).eq('id', mine[0].id)
    else await admin.from('household_members').insert({ household_id: householdId, profile_id: profile.id, name: (profile.full_name || 'Me').trim().split(' ')[0], role: 'adult', age_band: 'adult', phone: ownerPhone, phone_opt_in_at: new Date().toISOString(), can_vote: true, can_add: true })
  }

  const saved = members.length + (ownerPhone ? 1 : 0)
  if (!isFamilyProfile(profile)) return { ok: true, saved, familyRequired: true }
  if (!smsConfigured()) return { ok: true, saved, sent: 0, reason: 'sms_not_configured' }

  const { data: all } = await admin.from('household_members').select('*').eq('household_id', householdId).not('phone', 'is', null)
  const first = (profile.full_name || '').trim().split(' ')[0]
  const family = first ? `${first.charAt(0).toUpperCase() + first.slice(1)}'s family` : 'Your family'
  let sent = 0
  for (const m of (all ?? []) as MemberRow[]) if (await sendOptIn(admin, m, family)) sent++
  return { ok: true, saved, sent }
}

/** The planner's own member row (opted in), if they gave us a number. */
export async function ownerMember(admin: SupabaseClient, profile: SetupProfile): Promise<MemberRow | null> {
  if (!profile.household_id) return null
  const { data } = await admin.from('household_members').select('*').eq('household_id', profile.household_id).eq('profile_id', profile.id).not('phone', 'is', null).limit(1)
  return (data?.[0] as MemberRow | undefined) ?? null
}

async function sentBefore(admin: SupabaseClient, householdId: string, intent: string): Promise<boolean> {
  const { count } = await admin.from('sms_messages').select('id', { count: 'exact', head: true }).eq('household_id', householdId).eq('intent', intent)
  return (count ?? 0) > 0
}

/**
 * "Your week is ready" — the first text a new family gets, a minute after their first plan is built.
 * Only to the planner's own number (they opted in by giving it to us); once per household.
 */
export async function sendFirstPlanText(admin: SupabaseClient, profile: SetupProfile, meals: Meal[]): Promise<boolean> {
  if (!smsConfigured() || !isFamilyProfile(profile) || !profile.household_id) return false
  const settings = mergeSettings(profile.settings)
  if (!settings.texting.enabled) return false
  const me = await ownerMember(admin, profile)
  if (!me) return false
  if (await sentBefore(admin, profile.household_id, 'first_plan')) return false
  // Nov 9 2026: most families never replied to the old first text (a list + a link). Lead with one easy reply.
  const lines = meals.slice(0, 7).map((m, i) => `${i + 1}. ${m.day ? `${m.day.slice(0, 3)}: ` : ''}${m.name}`).join('\n')
  // The list link opens with no sign-in (Nov 22 2026 review, Sarah approved): /grocery-list asked web families,
  // who have no password, to sign in again from the text.
  const body = `DinnerDrop: your week is ready 🍽️\n${lines}\n\nDon't love one? Reply SWAP + its number (like SWAP 2) and I'll change it.\nNeed something? Text ADD milk and it goes on your list.\nYour list, no sign-in: ${listUrl(profile.id)} · STOP to opt out`
  return textMember(admin, me, body, 'first_plan')
}

/** The dinner names in a "your week is ready" text ("1. Mon: Pasta Primavera" → "Pasta Primavera"), in order. */
export function textedDinnerNames(body: string): string[] {
  return String(body ?? '').split('\n')
    .map((l) => l.match(/^\d+\.\s*(?:[A-Za-z]{3}:\s*)?(.+?)\s*$/)?.[1] ?? '')
    .filter(Boolean)
}

/** True when the dinners now on the week are not the ones the family was texted (same names, same order). */
export function weekTextIsStale(textedBody: string, meals: Meal[]): boolean {
  const was = textedDinnerNames(textedBody)
  const now = meals.slice(0, 7).map((m) => String(m.name ?? '').trim())
  return was.length > 0 && now.length > 0 && was.join('|') !== now.join('|')
}

/**
 * Dec 24 2026 (lizwinz43 household): "Text me my week" from the starter-week email sent the starter dinners at
 * 7:07 AM; the family finished setup 36 seconds later, which deleted that week and built one from their answers,
 * and nothing told them — the first-week text is once per household. Their only text named dinners they did not
 * have, so SWAP 2 would have swapped a different dinner than the one they meant.
 * When a texted starter week was replaced, send the new numbers once (intent first_plan_update).
 */
export async function sendWeekUpdatedText(admin: SupabaseClient, profile: SetupProfile, meals: Meal[]): Promise<boolean> {
  if (!smsConfigured() || !isFamilyProfile(profile) || !profile.household_id || !meals.length) return false
  const settings = mergeSettings(profile.settings)
  if (!settings.texting.enabled) return false
  // Only a family whose starter week was replaced by setup (lib/starter-week dropStarterWeek).
  const { data: kv } = await admin.from('app_kv').select('value').eq('key', `starter_week:${profile.id}`).maybeSingle()
  if ((kv?.value as { status?: string } | null)?.status !== 'replaced by setup') return false
  if (await sentBefore(admin, profile.household_id, 'first_plan_update')) return false
  const { data: last } = await admin.from('sms_messages').select('body').eq('household_id', profile.household_id).eq('intent', 'first_plan').order('created_at', { ascending: false }).limit(1)
  if (!last?.[0]?.body || !weekTextIsStale(String(last[0].body), meals)) return false
  const me = await ownerMember(admin, profile)
  if (!me) return false
  const lines = meals.slice(0, 7).map((m, i) => `${i + 1}. ${m.day ? `${m.day.slice(0, 3)}: ` : ''}${m.name}`).join('\n')
  const body = `DinnerDrop: you finished setup right after that text, so your week was rebuilt from your answers 🍽️\n${lines}\n\nSWAP + a number works on this list (like SWAP 2).\nYour list, no sign-in: ${listUrl(profile.id)}`
  return textMember(admin, me, body, 'first_plan_update')
}

/**
 * Day-after nudge: the list is built but nothing has gone to a store. One text, once.
 * Called from the daily cron for families whose first plan is 20–72 hours old.
 */
export async function sendListWaitingText(admin: SupabaseClient, profile: SetupProfile, firstName: string): Promise<boolean> {
  if (!smsConfigured() || !isFamilyProfile(profile) || !profile.household_id) return false
  const settings = mergeSettings(profile.settings)
  if (!settings.texting.enabled) return false
  const me = await ownerMember(admin, profile)
  if (!me) return false
  if (await sentBefore(admin, profile.household_id, 'list_waiting')) return false
  // Nov 22 2026 review (Sarah approved): the old text said "one tap" but linked /grocery-list, a sign-in screen on
  // most phones. Now the link works with no sign-in: the Instacart cart, or the list itself for in-store shoppers.
  const { data: plan } = await admin.from('meal_plans').select('meals').eq('user_id', profile.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
  const n = Array.isArray(plan?.meals) ? (plan!.meals as unknown[]).length : 0
  const dinners = n ? `${n} dinner${n === 1 ? '' : 's'}` : 'the week'
  const you = firstName ? `${firstName}, your` : 'your'
  const body = shopsInStore(settings)
    ? `DinnerDrop: ${you} list for ${dinners} is ready for the store. It opens on your phone, no sign-in: ${listUrl(profile.id)} Already shopped? Text spent 120.`
    : `DinnerDrop: ${you} list for ${dinners} is still waiting. Tap to put it in your Instacart cart, no sign-in: ${cartLink(profile.id, 'list_waiting')} You check out there. Already shopped? Text spent 120.`
  return textMember(admin, me, body, 'list_waiting')
}


/**
 * The first "your week" text for families who were picking their own week (Nov 9 2026): sent when they confirm
 * their picks, or by the poll 30 minutes after setup if they never did. Uses their latest plan, so the numbers
 * match what they see. Once per household (sendFirstPlanText checks).
 */
export async function sendWeekText(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data: p } = await admin.from('profiles').select('id, household_id, full_name, settings, subscription_status, is_beta_member, family_until').eq('id', userId).single()
  if (!p) return false
  const { data: plan } = await admin.from('meal_plans').select('meals').eq('user_id', userId).order('created_at', { ascending: false }).limit(1)
  const meals = (plan?.[0]?.meals ?? []) as Meal[]
  if (!meals.length) return false
  if (await sendFirstPlanText(admin, p as SetupProfile, meals)) return true
  // Already texted a starter week that setup then replaced? Send the new numbers once.
  return sendWeekUpdatedText(admin, p as SetupProfile, meals)
}

export async function sendLateWeekTexts(admin: SupabaseClient, now = new Date()): Promise<number> {
  const { data: profs } = await admin.from('profiles').select('id, settings')
    .gte('created_at', new Date(now.getTime() - 24 * 3600000).toISOString())
    .lte('created_at', new Date(now.getTime() - 30 * 60000).toISOString()).limit(80)
  let sent = 0
  for (const p of profs ?? []) {
    if (!mergeSettings(p.settings).texting.enabled) continue
    if (await sendWeekText(admin, p.id as string).catch(() => false)) sent++
  }
  return sent
}
