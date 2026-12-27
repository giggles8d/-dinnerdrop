import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { mergeSettings } from '@/lib/settings'
import { startVoteCycle } from '@/lib/texting'
import { limitAi } from '@/lib/rate-limit'
import type { Meal } from '@/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * "Pick first, then the family votes" (settings.plan.pickFirst — Sarah, Dec 27 2026, for a planner who picks from 30
 * kid dinners and has two family phones vote). Called by the dashboard right after the planner saves her picks.
 * The ballot is read from the week she just saved (never from the request), so only real library dinners get texted.
 *  POST → { voted: true, sent } | { voted: false, reason }
 */
export async function POST(req: Request) {
  const auth = createServerSupabaseClient()
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 })
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const limited = await limitAi(admin, user.id, 'vote-draft', req)
  if (limited) return limited

  const { data: profile } = await admin.from('profiles').select('id, household_id, settings').eq('id', user.id).single()
  if (!profile?.household_id) return NextResponse.json({ voted: false, reason: 'no household' })
  const settings = mergeSettings(profile.settings)
  if (!(settings.plan.pickFirst > 0)) return NextResponse.json({ voted: false, reason: 'pick-first is off' })
  if (!settings.texting.enabled) return NextResponse.json({ voted: false, reason: 'texting is off' })

  const { data: plan } = await admin.from('meal_plans').select('meals').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
  const picks = ((plan?.meals ?? []) as Array<Meal & { pickedByFamily?: boolean }>).filter((m) => m.pickedByFamily)
  // Picked only as many as the week needs: nothing to vote on, the week stands as picked.
  if (picks.length <= settings.plan.dinnersPerWeek) return NextResponse.json({ voted: false, reason: 'picked exactly the week' })

  const ballot = picks.map((m) => { const c = { ...m }; delete c.pickedByFamily; return c as Meal })
  // The vote is for the week being voted on (vote-day rules), not the week the picks were saved under.
  const r = await startVoteCycle(admin, user.id, { candidates: ballot })
  return NextResponse.json({ voted: r.planned, sent: r.voteTextsSent, optIns: r.optInsSent, skipped: r.skipped })
}
