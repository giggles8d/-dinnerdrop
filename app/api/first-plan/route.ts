import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { buildFirstPlan, weekOptions, shouldOfferOptions } from '@/lib/first-plan'
import { attachLibraryImages } from '@/lib/library-images'
import { sendFirstPlanText, sendWeekUpdatedText, type SetupProfile } from '@/lib/texting-setup'
import { trackStep } from '@/lib/activation'

export const dynamic = 'force-dynamic'

/**
 * POST — a brand-new user's first week, instantly: library dinners, saved on the spot.
 * Returns { ok: false } when it can't (the dashboard then falls back to AI generation).
 */
export async function POST() {
  const auth = createServerSupabaseClient()
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: 'signed out' }, { status: 401 })
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  try {
    // Setup finished (the walkthrough sets onboarding_complete) → a waiting starter week is rebuilt from the answers.
    const { data: prof } = await admin.from('profiles').select('onboarding_complete').eq('id', user.id).single()
    const r = await buildFirstPlan(admin, user.id, { afterSetup: !!prof?.onboarding_complete })
    // Every failure is recorded (Nov 11 2026: three first weeks fell back to the other planner and nothing said why).
    if (!r.ok) {
      if (r.reason !== 'not enough library recipes') await trackStep(admin, user.id, 'first_plan_failed', { reason: r.reason }).catch(() => {})
      return NextResponse.json(r)
    }
    const meals = await attachLibraryImages(admin, r.meals)
    // Nov 9 2026: alongside the saved week, 12–15 dinners that fit the family so they pick their own week.
    const options = (await shouldOfferOptions(admin, user.id, meals)) ? await attachLibraryImages(admin, await weekOptions(admin, user.id, meals)) : []
    // First text for a family that gave us a number in setup. When they're picking their own week, it waits for
    // their picks (/api/texting/week-picked, or the poll's 30-minute fallback) so the numbers match what they chose.
    if (!r.existing && !options.length) {
      const { data: p } = await admin.from('profiles').select('id, household_id, full_name, settings, subscription_status, is_beta_member, family_until').eq('id', user.id).single()
      if (p) {
        const sent = await sendFirstPlanText(admin, p as SetupProfile, meals).catch((e) => { console.error('[first-plan] text', e); return false })
        // Dec 24 2026: the starter week they were texted was just replaced by this one → tell them the new numbers.
        if (!sent && r.replacedStarter) await sendWeekUpdatedText(admin, p as SetupProfile, meals).catch((e) => console.error('[first-plan] update text', e))
      }
    }
    return NextResponse.json({ ...r, meals, options, pickCount: meals.length })
  } catch (e) {
    console.error('[first-plan]', e)
    await trackStep(admin, user.id, 'first_plan_failed', { reason: 'error', message: String(e).slice(0, 300) }).catch(() => {})
    return NextResponse.json({ ok: false, reason: 'error' })
  }
}
