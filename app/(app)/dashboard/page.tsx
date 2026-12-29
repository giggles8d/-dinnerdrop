'use client'

import BlackFridayBanner from '@/components/BlackFridayBanner'
import WeekHeadcount from '@/components/WeekHeadcount'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { AlertCircle, Sparkles } from 'lucide-react'
import { recordMealSignal } from '@/lib/taste-profile'
import { createClient } from '@/lib/supabase'
import MealGrid from '@/components/MealGrid'
import ConversionTracker from '@/components/ConversionTracker'
import FamilyEndedBanner, { familyEndedBannerMode } from '@/components/FamilyEndedBanner'
import FamilyVoteCard from '@/components/FamilyVoteCard'
import DealsCard from '@/components/DealsCard'
import { type QuickSetupAnswers } from '@/components/QuickSetup'
import Walkthrough from '@/components/Walkthrough'
import GiftCardStart from '@/components/GiftCardStart'
import { receiptRewardOpen } from '@/lib/receipt-reward'
import FirstWeekReveal from '@/components/FirstWeekReveal'
import type { Meal } from '@/types'
import { assignNights, DEFAULT_SHAPE, type PlanShape } from '@/lib/plan'
import { resolvePlanOwner } from '@/lib/household'
import { attachLibraryImages } from '@/lib/library-images'
import { track, trackOnce } from '@/lib/activation'
import EngagementTracker from '@/components/EngagementTracker'
import WeekCheckCard from '@/components/WeekCheckCard'
import TextingNudge from '@/components/TextingNudge'
import DinnerReminders from '@/components/DinnerReminders'
import FamilyMessages from '@/components/FamilyMessages'
import SavingsCard from '@/components/SavingsCard'
import ShareWeekButton from '@/components/ShareWeekButton'
import { pickWithOverlap, overlapWith, sharedSummary } from '@/lib/overlap'
import { varietyLimits, varietyOk } from '@/lib/variety'
import { repeatPlan, lastWeekPlan, mondayISO, planWeekISO } from '@/lib/repeat-plan'
import { mergeSettings, tripsConfig } from '@/lib/settings'
import { listRatio, storeFactor } from '@/lib/budget-math'
import { isClassic, currentKey } from '@/lib/trips'

export default function DashboardPage() {
  return (
    <Suspense>
      <DashboardContent />
    </Suspense>
  )
}

function DashboardContent() {
  const [meals, setMeals] = useState<Meal[]>([])
  const [totalCost, setTotalCost] = useState(0)
  // What they'll actually pay vs shelf estimates (Instacart prices + fees, learned store factor, store brands).
  const [payFactor, setPayFactor] = useState(2)
  const [inStoreMode, setInStoreMode] = useState(false)
  // "Pick first, then the family votes" (settings.plan.pickFirst, Sarah Dec 27 2026): her picks become the family vote.
  const [pickFirst, setPickFirst] = useState(false)
  const [voteSent, setVoteSent] = useState<number | null>(null)
  const [budget, setBudget] = useState('$100')
  const [loading, setLoading] = useState(false)
  const [initialLoading, setInitialLoading] = useState(true)
  const [hasGenerated, setHasGenerated] = useState(false)
  const [isPlanStale, setIsPlanStale] = useState(false)
  const [generateError, setGenerateError] = useState('')
  const [pendingMeals, setPendingMeals] = useState<Meal[]>([])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [favoriteNames, setFavoriteNames] = useState<Set<string>>(new Set())
  const [subscriptionStatus, setSubscriptionStatus] = useState<string>('free')
  const [planCount, setPlanCount] = useState(0)
  const [planShape, setPlanShape] = useState<PlanShape>(DEFAULT_SHAPE)
  const [isPartner, setIsPartner] = useState(false)
  const [referralCode, setReferralCode] = useState<string | null>(null)
  const [votes, setVotes] = useState<Record<string, { keep: number; skip: number; again: number; voters: string[] }>>({})
  const [planMode, setPlanMode] = useState<'fresh' | 'favorites'>('fresh')
  // "Repeat last week": the most recent plan from before this week, and this week's plan date (to ask before replacing it).
  const [prevWeek, setPrevWeek] = useState<{ week_start: string; meals: Meal[] } | null>(null)
  // Shopping trips (Nov 1 2026): families with more than one trip a week plan and save per trip; classic families never touch this.
  const [tripMode, setTripMode] = useState(false)
  const [tripKey, setTripKey] = useState<string | null>(null)
  const [currentWeekStart, setCurrentWeekStart] = useState<string | null>(null)
  const [confirmRepeat, setConfirmRepeat] = useState(false)
  // null = unknown yet; false = this week's list hasn't gone to a store (drives the sticky "list is ready" bar).
  const [listSent, setListSent] = useState<boolean | null>(null)
  // Instant first plan: brand-new users (no plan yet) get their first week
  // auto-generated with smart defaults — no quiz gate before seeing value.
  const [needsPersonalize, setNeedsPersonalize] = useState(false)
  const [shouldAutoGen, setShouldAutoGen] = useState(false)
  // First visit, not personalized yet: ask 3 quick questions before building week one.
  const [showQuickSetup, setShowQuickSetup] = useState(false)
  // $5 gift card ad sign-ups skip setup (Nov 14 2026): they get a ready week and a 3-step checklist.
  const [giftStart, setGiftStart] = useState(false)
  // Answers from the first-visit setup, shown back once the first week is on screen.
  const [firstAnswers, setFirstAnswers] = useState<QuickSetupAnswers | null>(null)
  const autoGenFired = useRef(false)
  // True while this visit is building the family's very first week (instantFirstPlan and its AI fallback).
  const firstPlanFlow = useRef(false)
  const router = useRouter()
  const searchParams = useSearchParams()
  const supabase = createClient()

  const [isFoundingMember, setIsFoundingMember] = useState(false)
  const [familyCredit, setFamilyCredit] = useState(false)
  // When free Family days end (FamilyEndedBanner, Nov 22 2026 review, Sarah approved).
  const [familyUntil, setFamilyUntil] = useState<string | null>(null)
  const [promoApplied, setPromoApplied] = useState<{ code: string; until: string; days: number } | null>(null)
  // Founding families have Family free for their first year (through 2027-10-18).
  const isSubscribed = subscriptionStatus === 'active' || subscriptionStatus === 'trialing' || isFoundingMember || familyCredit
  // Free plan includes unlimited weekly plans (2026-10-18). Only past_due is blocked, handled in generatePlan.
  const canGenerate = true
  const isPickingMeals = pendingMeals.length > 0
  const selectedMeals = pendingMeals.filter(m => selectedIds.has(m.day))
  // Picking screen: which fresh ingredients each option shares with the current picks.
  const sharesWith: Record<string, string[]> = {}
  if (isPickingMeals && selectedMeals.length) {
    for (const m of pendingMeals) sharesWith[m.day] = overlapWith(m, selectedMeals.filter((x) => x.day !== m.day))
  }
  const pickSummary = isPickingMeals ? sharedSummary(selectedMeals) : null
  const planSummary = !isPickingMeals && meals.length ? sharedSummary(meals) : null

  const loadExistingPlan = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user ?? null
      if (!user) {
        router.push('/login')
        return
      }

      // Fetch profile first (need onboarding_complete before proceeding)
      const { data: profile } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single()

      if (profile) {
        setBudget(profile.weekly_budget)
        setSubscriptionStatus(profile.subscription_status || 'free')
        setIsFoundingMember(profile.is_beta_member === true)
        setFamilyCredit(!!profile.family_until && new Date(profile.family_until) > new Date())
        setFamilyUntil(profile.family_until ?? null)
        // Don't gate the dashboard behind the quiz anymore — show the product
        // first, offer personalization after. (This was where 95% of signups
        // used to vanish.)
        setNeedsPersonalize(!profile.onboarding_complete)
      }
      const giftFast = !!profile && !profile.onboarding_complete && receiptRewardOpen()
        && (profile.signup_source as { c?: string } | null)?.c === 'weekend-receipt'
      if (giftFast) setGiftStart(true)
      const tcfg = tripsConfig(mergeSettings(profile?.settings))
      { const ms = mergeSettings(profile?.settings); const st = ms.stores; setPayFactor(listRatio(st) * storeFactor(st)); setInStoreMode(st.mode === 'instore'); setPickFirst(ms.plan.pickFirst > 0 && ms.texting.enabled) }
      const trips = !isClassic(tcfg)
      setTripMode(trips)
      const now = new Date()
      const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

      // Referral attribution (no-op without the dd_ref cookie).
      if (document.cookie.includes('dd_ref=')) fetch('/api/referrals/attach', { method: 'POST' }).catch(() => {})
      // Signup source (utm / ad click / referring site) captured by middleware — saved once for new accounts.
      if (document.cookie.includes('dd_src=')) fetch('/api/attribution/attach', { method: 'POST' }).catch(() => {})
      // Promo code picked up from ?code=XXX on the way in (no-op without the dd_promo cookie).
      if (document.cookie.includes('dd_promo=')) {
        fetch('/api/promo/redeem', { method: 'POST' }).then((r) => r.json()).then((j) => {
          if (j?.ok) { setFamilyCredit(true); setPromoApplied({ code: j.code, until: j.until, days: j.days }) }
        }).catch(() => {})
      }
      if (profile?.referral_code) setReferralCode(profile.referral_code)

      // Partners who joined by invite see the household owner's plan.
      const owner = await resolvePlanOwner(supabase, user.id)
      setIsPartner(owner.isPartner)
      const planUserId = owner.ownerId

      // Run remaining queries in parallel — no dependency between them
      const [favoritesRes, planRes, countRes] = await Promise.all([
        supabase.from('favorites').select('meal_name').eq('user_id', user.id),
        supabase.from('meal_plans').select('*').eq('user_id', planUserId)
          .order('created_at', { ascending: false }).limit(1).single(),
        supabase.from('meal_plans').select('id', { count: 'exact', head: true }).eq('user_id', planUserId),
      ])

      if (favoritesRes.data) {
        setFavoriteNames(new Set(favoritesRes.data.map(f => f.meal_name)))
      }

      const plan = planRes.data
      if (!owner.isPartner) lastWeekPlan(supabase, planUserId).then(setPrevWeek).catch(() => {})
      setCurrentWeekStart(plan?.week_start ?? null)
      if (plan) {
        const planMeals = await attachLibraryImages(supabase, plan.meals as Meal[])
        setMeals(planMeals)
        setTotalCost(plan.total_estimated_cost || 0)
        setHasGenerated(true)
        localStorage.setItem('current-meals', JSON.stringify(planMeals))

        // Has this plan's list been sent to a store yet? Most new families never find the
        // list button at the bottom of the page, so we pin one until they do.
        supabase.from('grocery_handoffs').select('created_at').eq('user_id', planUserId)
          .order('created_at', { ascending: false }).limit(1)
          .then(({ data: hs }) => setListSent(!!hs?.[0] && hs[0].created_at >= plan.created_at))

        // Family votes (texted in) for this plan's week.
        if (profile?.household_id && plan.week_start) {
          const { data: voteRows } = await supabase
            .from('meal_votes')
            .select('meal_name, vote, member_id, household_members(name)')
            .eq('household_id', profile.household_id)
            .eq('week_start', plan.week_start)
          const tally: Record<string, { keep: number; skip: number; again: number; voters: string[] }> = {}
          for (const v of (voteRows ?? []) as Array<{ meal_name: string; vote: 'keep' | 'skip' | 'again'; household_members: { name: string } | { name: string }[] | null }>) {
            const t = tally[v.meal_name] ?? (tally[v.meal_name] = { keep: 0, skip: 0, again: 0, voters: [] })
            t[v.vote]++
            const hm = Array.isArray(v.household_members) ? v.household_members[0] : v.household_members
            if (hm?.name && !t.voters.includes(hm.name)) t.voters.push(hm.name)
          }
          setVotes(tally)
        }

        if (plan.week_start) {
          // Compare dates as strings: new Date('YYYY-MM-DD') is UTC midnight, which is Sunday evening in the US.
          if (plan.week_start < (trips ? currentKey(tcfg, todayLocal) : mondayISO())) setIsPlanStale(true)
        }
      }

      setPlanCount(countRes.count ?? 0)

      // Families who have never ordered get their week as options to pick from, every week until they order.
      if (plan && !owner.isPartner) {
        fetch('/api/week-options').then((r) => r.json()).then((j: { options?: Meal[] }) => {
          if (j.options?.length) offerOptions(j.options, plan.meals as Meal[], 'weekly')
        }).catch(() => {})
      }

      // First-ever visit with no plan: kick off generation automatically so the
      // user's first experience is watching their dinners appear.
      if (!plan && (countRes.count ?? 0) === 0 && !owner.isPartner) {
        if (profile && !profile.onboarding_complete && !giftFast) setShowQuickSetup(true)
        else setShouldAutoGen(true)
      }
    } catch (err) {
      console.error('Dashboard load error:', err)
    } finally {
      setInitialLoading(false)
    }
  }, [supabase, router])

  useEffect(() => {
    loadExistingPlan()
  }, [loadExistingPlan])

  // First visit with no plan: the first week appears instantly from the recipe
  // library and is saved on the spot (no AI wait, nothing to confirm), so a family
  // that leaves and comes back finds their dinners waiting. Falls back to AI
  // generation if the library can't fill the week. Guarded so it runs once.
  useEffect(() => {
    if (!initialLoading && shouldAutoGen && !autoGenFired.current) {
      autoGenFired.current = true
      instantFirstPlan()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLoading, shouldAutoGen])

  useEffect(() => { trackOnce('dashboard_view') }, [])
  // Their real time zone, so texts come at a decent hour where they live (app/api/profile/timezone).
  useEffect(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
      if (tz) fetch('/api/profile/timezone', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tz }) }).catch(() => {})
    } catch { /* older browsers: keep the default */ }
  }, [])

  /** Never ordered (Sarah, Nov 9 2026): open as "pick your week" from 12–15 dinners, their current week pre-checked. */
  function offerOptions(options: Meal[], current: Meal[], source: string): boolean {
    if (options.length < 12 || !current.length) return false
    const n = current.length
    const nights = current.map((m) => String(m.day ?? '').slice(0, 3).toLowerCase()).filter((d) => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].includes(d)) as PlanShape['cookDays']
    setPendingMeals(options)
    setSelectedIds(new Set(options.slice(0, n).map((m) => m.day)))
    setPlanShape((s) => ({ ...s, dinnersPerWeek: n, cookDays: nights.length === n ? nights : s.cookDays }))
    track('first_week_options', { options: options.length, picks: n, source })
    return true
  }

  /**
   * After the family's first week, go straight to the grocery list (Sarah, Nov 25 2026: competitor review action 3).
   * Picking from options already did this (Nov 10); families who got a week with no options stayed on the dashboard
   * and had to find "Build my grocery list": of 131 such families since Nov 10, 2 opened the list and none sent.
   */
  function firstPlanToList() {
    firstPlanFlow.current = false
    track('picked_to_list', { source: 'first_plan' })
    router.push('/grocery-list?picked=1')
  }

  async function instantFirstPlan() {
    firstPlanFlow.current = true
    setLoading(true)
    try {
      const res = await fetch('/api/first-plan', { method: 'POST' })
      const r = await res.json().catch(() => null) as { ok?: boolean; meals?: Meal[]; totalCost?: number; options?: Meal[]; pickCount?: number } | null
      if (r?.ok && r.meals?.length) {
        // 12–15 dinners to choose from, with the starter week pre-picked (the saved week stays as a fallback).
        const offered = r.options ? offerOptions(r.options, r.meals, 'first') : false
        setMeals(r.meals)
        setListSent(false)
        setTotalCost(r.totalCost ?? r.meals.reduce((s, m) => s + (Number(m.estimatedCost) || 0), 0))
        setHasGenerated(true)
        setIsPlanStale(false)
        setPlanCount(1)
        localStorage.setItem('current-meals', JSON.stringify(r.meals))
        setLoading(false)
        // The week is already saved; with nothing to pick, the next step is the list. (Not on the gift-card start
        // screen, which has its own next step.)
        if (!offered && !giftStart) firstPlanToList()
        return
      }
    } catch {
      // fall through to AI generation
    }
    setLoading(false)
    generatePlan()
  }

  // Refresh subscription status when returning from Stripe
  useEffect(() => {
    // Record the finished checkout once (Nov 26 2026, sale tracking; app/api/stripe/checkout-done checks it with Stripe).
    const sid = searchParams.get('session_id')
    if (searchParams.get('subscribed') === 'true' && sid) {
      let seen = false
      try { seen = sessionStorage.getItem(`dd_checkout_done_${sid}`) === '1'; sessionStorage.setItem(`dd_checkout_done_${sid}`, '1') } catch { /* ignore */ }
      if (!seen) fetch('/api/stripe/checkout-done', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: sid }) }).catch(() => {})
    }
    if (searchParams.get('subscribed') === 'true') {
      const refresh = async () => {
        const { data: { session } } = await supabase.auth.getSession()
        const user = session?.user ?? null
        if (!user) return
        const { data: profile } = await supabase
          .from('profiles')
          .select('subscription_status, is_beta_member, family_until')
          .eq('id', user.id)
          .single()
        if (profile) {
          setSubscriptionStatus(profile.subscription_status || 'free')
          setIsFoundingMember(profile.is_beta_member === true)
          setFamilyCredit(!!profile.family_until && new Date(profile.family_until) > new Date())
          setFamilyUntil(profile.family_until ?? null)
        }
      }
      refresh()
    }
  }, [searchParams, supabase])

  async function toggleFavorite(meal: Meal) {
    const { data: { session } } = await supabase.auth.getSession()
    const user = session?.user ?? null
    if (!user) return

    const isFav = favoriteNames.has(meal.name)

    if (isFav) {
      await supabase
        .from('favorites')
        .delete()
        .eq('user_id', user.id)
        .eq('meal_name', meal.name)

      setFavoriteNames(prev => {
        const next = new Set(prev)
        next.delete(meal.name)
        return next
      })
      await recordMealSignal({
        event_type: 'unfavorited',
        meal_name: meal.name,
        cuisine: meal.cuisine,
        protein: meal.protein,
        cook_time: meal.cookTime,
      })
    } else {
      await supabase.from('favorites').insert({
        user_id: user.id,
        meal_name: meal.name,
        meal_data: meal,
      })

      setFavoriteNames(prev => new Set(prev).add(meal.name))
      await recordMealSignal({
        event_type: 'favorited',
        meal_name: meal.name,
        cuisine: meal.cuisine,
        protein: meal.protein,
        cook_time: meal.cookTime,
      })
    }
  }

  /** `keep`: dinners already picked this week — they stay, and new options fill the rest. */
  async function generatePlan(keep?: Meal[] | unknown) {
    const keepMeals: Meal[] = Array.isArray(keep) ? keep : []
    // past_due no longer blocks planning (Nov 22 2026 review, Sarah approved): planning is free; only Family pauses.
    if (!canGenerate) {
      router.push('/subscribe')
      return
    }

    setLoading(true)
    setGenerateError('')

    if (hasGenerated && !keepMeals.length) {
      await recordMealSignal({ event_type: 'regenerated_week' })
    }

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user ?? null
      if (!user) {
        router.push('/login')
        return
      }

      // Fetch profile + favorites in parallel
      const [profileRes, favoritesRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', user.id).single(),
        supabase.from('favorites').select('meal_data').eq('user_id', user.id),
      ])

      const profile = profileRes.data
      if (!profile) { setGenerateError('Could not load your profile. Please refresh.'); return }

      const favoriteMeals = favoritesRes.data?.map(f => f.meal_data as Meal) || []

      // Generation occasionally fails on the first attempt — auto-retry once,
      // transparently, so users don't get stranded with no plan.
      let data: { meals?: Meal[]; plan?: PlanShape; error?: string; tripKey?: string | null } | null = null
      let lastErr: unknown = null
      for (let attempt = 0; attempt < 2; attempt++) {
        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), 50000)
        try {
          const res = await fetch('/api/generate-plan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              familySize: profile.family_size,
              weekStart: planWeekISO(),
              weeklyBudget: profile.weekly_budget,
              maxCookTime: profile.max_cook_time,
              cuisinePreference: profile.cuisine_preference,
              dietaryNeeds: profile.dietary_needs || [],
              favoriteMeals,
              userId: user.id,
              mode: planMode,
              keepMeals: keepMeals.map(({ name, protein, cuisine, ingredients }) => ({ name, protein, cuisine, ingredients })),
            }),
          })
          const json = await res.json()
          if (!res.ok || json.error) throw new Error(json.error || `Server error ${res.status}`)
          data = json
          lastErr = null
          break
        } catch (err) {
          lastErr = err
        } finally {
          clearTimeout(timeoutId)
        }
      }

      if (!data) {
        throw lastErr instanceof Error ? lastErr : new Error('Generation failed')
      }

      if (data.meals) {
        const shape = data.plan ?? DEFAULT_SHAPE
        setPlanShape(shape)
        setTripKey(data.tripKey ?? null)
        if (keepMeals.length) {
          // Kept picks stay on top (re-keyed so their ids can't clash with the new options), and the
          // rest of the week is pre-filled with the new options that share the most fresh ingredients.
          const kept = keepMeals.map((m, i) => ({ ...m, day: `K${i + 1}` }))
          const fill = pickWithOverlap(data.meals, Math.max(shape.dinnersPerWeek - kept.length, 0), kept, (m, ch) => varietyOk(m, ch, varietyLimits(shape.dinnersPerWeek)))
          setPendingMeals([...kept, ...data.meals])
          setSelectedIds(new Set([...kept.map(m => m.day), ...fill.map(m => m.day)]))
        } else {
          setPendingMeals(data.meals)
          // First plan ever: pre-select the week so one tap confirms — new users
          // should be one click from done, not facing unchecked boxes. Returning
          // users regenerating start empty and choose deliberately.
          // Dinners the family texted "bring it back" for come pre-picked (tagged "family pick").
          const familyPicks = data.meals.filter(m => (m.tags ?? []).includes('family pick')).slice(0, shape.dinnersPerWeek)
          setSelectedIds(
            planCount === 0 && !hasGenerated
              ? new Set(pickWithOverlap(data.meals, shape.dinnersPerWeek, [], (m, ch) => varietyOk(m, ch, varietyLimits(shape.dinnersPerWeek))).map(m => m.day))
              : new Set(familyPicks.map(m => m.day))
          )
        }
        setGenerateError('')
      }
    } catch (error) {
      console.error('Error generating plan:', error)
      const isTimeout = error instanceof Error && (error.name === 'AbortError' || error.message.includes('timeout'))
      track('plan_error', { message: error instanceof Error ? error.message : String(error), timeout: isTimeout })
      setGenerateError(
        isTimeout
          ? 'Generation took too long — please try again. It usually works on the second attempt.'
          : error instanceof Error ? error.message : 'Something went wrong. Please try again.'
      )
    } finally {
      setLoading(false)
    }
  }

  /** One tap: plan last week's dinners again for this week (asks first if this week already has a plan). */
  async function repeatLastWeek() {
    if (!prevWeek) return
    if (currentWeekStart === planWeekISO() && !confirmRepeat) { setConfirmRepeat(true); return }
    setConfirmRepeat(false)
    setLoading(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.user) { router.push('/login'); return }
      const r = await repeatPlan(supabase, session.user.id, prevWeek.meals)
      if (!r) { setGenerateError('Could not repeat last week — please try again.'); return }
      const withImages = await attachLibraryImages(supabase, r.meals)
      setMeals(withImages)
      setTotalCost(r.total)
      setHasGenerated(true)
      setIsPlanStale(false)
      setListSent(false)
      setCurrentWeekStart(planWeekISO())
      setPlanCount((n) => n + 1)
      localStorage.setItem('current-meals', JSON.stringify(withImages))
    } finally {
      setLoading(false)
    }
  }

  /** Mealime-style auto-builder: keep whatever is picked and fill the week with the options that share the most fresh ingredients. */
  function pickForMe() {
    const fill = pickWithOverlap(pendingMeals, Math.max(planShape.dinnersPerWeek - selectedMeals.length, 0), selectedMeals, (m, ch) => varietyOk(m, ch, varietyLimits(planShape.dinnersPerWeek)))
    setSelectedIds(new Set([...selectedMeals.map(m => m.day), ...fill.map(m => m.day)]))
  }

  /** Mark a dinner cooked (or not) on the saved plan; the card fades like a crossed-off item. */
  async function toggleCooked(meal: Meal) {
    const next = meals.map(m => (m.day === meal.day && m.name === meal.name ? { ...m, cookedAt: m.cookedAt ? undefined : new Date().toISOString() } : m))
    setMeals(next)
    localStorage.setItem('current-meals', JSON.stringify(next))
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.user) return
      const { data: plan } = await supabase.from('meal_plans').select('id').eq('user_id', session.user.id)
        .order('created_at', { ascending: false }).limit(1).single()
      if (plan) await supabase.from('meal_plans').update({ meals: next }).eq('id', plan.id)
    } catch (e) {
      console.error('Could not save cooked state', e)
    }
  }

  function toggleMealSelection(meal: Meal) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(meal.day)) {
        next.delete(meal.day)
      } else {
        next.add(meal.day)
      }
      return next
    })
  }

  async function confirmPlan() {
    if (selectedMeals.length === 0) return
    setLoading(true)
    setGenerateError('')
    try {
      // pickedByFamily: they chose these themselves, so the "pick your week" options don't reopen (/api/week-options).
      const confirmed = assignNights(selectedMeals, planShape).map((m) => ({ ...m, pickedByFamily: true }))
      const confirmedCost = confirmed.reduce((sum, m) => sum + m.estimatedCost, 0)

      // Library signal: what this family kept vs. passed on (fire and forget).
      const kept = selectedMeals.map(m => m.recipeId).filter((x): x is string => !!x)
      const skipped = pendingMeals.filter(m => !selectedIds.has(m.day)).map(m => m.recipeId).filter((x): x is string => !!x)
      if (kept.length || skipped.length) {
        fetch('/api/recipes/signal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kept, skipped }) }).catch(() => {})
      }

      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user ?? null
      if (!user) { router.push('/login'); return }

      // Saturday or Sunday: the picks are for the coming week, not the one ending (Dec 27 2026, lib/repeat-plan).
      await supabase.from('meal_plans').insert({
        user_id: user.id,
        week_start: tripKey ?? planWeekISO(),
        meals: confirmed,
        grocery_list: {},
        total_estimated_cost: confirmedCost,
      })
      // Their first "your week" text waits for their picks, so its numbers match what they chose.
      fetch('/api/texting/week-picked', { method: 'POST' }).catch(() => {})
      // Pick first: more picks than the week needs go to the family as the vote; the winners become the week.
      let votedOn = 0
      if (pickFirst && confirmed.length > planShape.dinnersPerWeek) {
        const v = await fetch('/api/vote/from-picks', { method: 'POST' }).then((r) => r.json()).catch(() => null) as { voted?: boolean } | null
        if (v?.voted) votedOn = Math.min(confirmed.length, 12)
      }

      setMeals(confirmed)
      setListSent(false)
      setTotalCost(confirmedCost)
      setHasGenerated(true)
      setIsPlanStale(false)
      setPlanCount(prev => prev + 1)
      localStorage.setItem('current-meals', JSON.stringify(confirmed))
      // Nov 10 2026: 7 of 9 new families picked their week but only 1 sent it to a store. After picking from the
      // week's options, go straight to the list with the send button up top.
      const fromOptions = pendingMeals[0]?.day === 'O1'
      setPendingMeals([])
      setSelectedIds(new Set())
      if (votedOn) { setVoteSent(votedOn); window.scrollTo({ top: 0 }) }
      else if (fromOptions) { firstPlanFlow.current = false; track('picked_to_list', { dinners: confirmed.length }); router.push('/grocery-list?picked=1') }
      // First week built by the AI fallback (confirmed here, not from options): also straight to the list (Nov 25 2026).
      else if (firstPlanFlow.current) firstPlanToList()
    } catch (error) {
      console.error('Error confirming plan:', error)
      setGenerateError('Something went wrong saving your plan. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  async function handleUpdatePayment() {
    try {
      const res = await fetch('/api/stripe/customer-portal', { method: 'POST' })
      const data = await res.json()
      if (data.url) {
        window.location.href = data.url
      }
    } catch (err) {
      console.error('Failed to open billing portal:', err)
    }
  }

  const showListBar = hasGenerated && meals.length > 0 && !isPickingMeals && !loading && listSent === false

  return (
    <main className="min-h-screen bg-background">
      {/* Fire ad-platform conversion pings on successful Stripe return */}
      {searchParams.get('subscribed') === 'true' && <ConversionTracker />}
      {/* Free signups (no card) are the main conversion now — count them on every ad platform, once per browser. */}
      {searchParams.get('new') === '1' && searchParams.get('subscribed') !== 'true' && <ConversionTracker value={10} onceKey="dd_signup_conv" />}
      {showListBar && (
        <div className="fixed bottom-0 inset-x-0 z-40 border-t border-border bg-background/95 backdrop-blur px-4 py-3 print:hidden native-raise">
          <div className="mx-auto max-w-6xl flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground">Your grocery list is ready</p>
              {/* Nov 22 2026 review (Sarah approved): the bar promised only an online cart; many families shop in person. */}
              <p className="text-xs text-muted-foreground truncate">{inStoreMode ? `${meals.length} dinners, one list for the store` : `${meals.length} dinners, one list. Order online or take it to the store.`}</p>
            </div>
            <Link
              href="/grocery-list"
              data-track="shop_my_list_bar"
              className="shrink-0 inline-flex min-h-[44px] items-center px-5 py-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors shadow-sm"
            >
              Get my list &rarr;
            </Link>
          </div>
        </div>
      )}
      {/* Picking dinners: the next step stays in reach at the bottom of the screen (Nov 21 2026 review). */}
      {isPickingMeals && !loading && (
        <div className="fixed bottom-0 inset-x-0 z-40 border-t border-border bg-background/95 backdrop-blur px-4 py-3 print:hidden native-raise">
          <div className="mx-auto max-w-6xl flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground">{pickFirst ? `${selectedMeals.length} picked for the family vote` : `${selectedMeals.length} of ${planShape.dinnersPerWeek} picked`}</p>
              <p className="text-xs text-muted-foreground truncate">{pickFirst ? (selectedMeals.length > 12 ? 'Up to 12 go to the vote' : `Pick ${planShape.dinnersPerWeek + 1} to 12. The family votes on ${planShape.dinnersPerWeek}.`) : selectedMeals.length ? (inStoreMode ? 'Next: your grocery list for the store' : 'Next: your grocery list, one tap to Instacart or Walmart') : 'Tap the dinners you want'}</p>
            </div>
            <button
              onClick={confirmPlan}
              disabled={selectedMeals.length === 0}
              data-track="pick_bar_confirm"
              className="shrink-0 px-5 py-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors shadow-sm"
            >
              {pickFirst && selectedMeals.length > planShape.dinnersPerWeek ? 'Send to family vote' : <>Use these {selectedMeals.length || ''}</>} &rarr;
            </button>
          </div>
        </div>
      )}
      <div className={`container mx-auto px-4 py-8 max-w-6xl${showListBar || isPickingMeals ? ' pb-32' : ''}`}>
        {/* After a receipt: did every dinner's ingredients arrive? */}
        {hasGenerated && meals.length > 0 && !loading && <WeekCheckCard />}
        {voteSent !== null && (
          <div className="mb-6 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-foreground">
            Sent your {voteSent} picks to the family vote. Anyone new gets a &ldquo;reply YES&rdquo; text first. When the votes are in, the top {planShape.dinnersPerWeek} become your week and grocery list.
          </div>
        )}
        {/* Family texting in one step — shows once a family has a plan and no numbers yet; ?texting=1 (emails) opens it. */}
        {hasGenerated && meals.length > 0 && !loading && <TextingNudge forceOpen={searchParams.get('texting') === '1'} />}
        {hasGenerated && meals.length > 0 && !loading && <DinnerReminders meals={meals} />}
        <EngagementTracker page="dashboard" ready={hasGenerated && meals.length > 0 && !loading} />
        <BlackFridayBanner page="dashboard" />

        {/* Past due payment banner */}
        {subscriptionStatus === 'past_due' && (
          <div className="flex items-center justify-between mb-6 px-5 py-4 rounded-xl bg-red-50 border border-red-200">
            <div className="flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
              <div>
                <p className="text-sm font-semibold text-red-800">Your Family payment didn&apos;t go through</p>
                <p className="text-xs text-red-600 mt-0.5">Family texting, profiles and reminders are paused until you update your card. Planning and your grocery list still work.</p>
              </div>
            </div>
            <button
              onClick={handleUpdatePayment}
              className="min-h-[44px] text-xs font-semibold text-red-700 hover:text-red-900 flex-shrink-0 underline"
            >
              Update card &rarr;
            </button>
          </div>
        )}

        {/* Free Family days ending / ended: the card ask (replaces the generic banner while it shows). */}
        <FamilyEndedBanner familyUntil={familyUntil} subscriptionStatus={subscriptionStatus} isFoundingMember={isFoundingMember} />

        {/* Subscription upgrade banner */}
        {!isSubscribed && subscriptionStatus !== 'past_due' && planCount > 0 && !familyEndedBannerMode({ familyUntil, subscriptionStatus, isFoundingMember }) && (
          <Link
            href="/subscribe"
            className="web-only flex items-center justify-between mb-6 px-5 py-4 rounded-xl bg-foreground text-primary-foreground hover:bg-foreground/90 transition-colors"
          >
            <div className="flex items-center gap-3">
              <Sparkles className="w-5 h-5 text-accent flex-shrink-0" />
              <div>
                <p className="text-sm font-semibold">Add the whole household with Family</p>
                <p className="text-xs text-primary-foreground/60 mt-0.5">Kroger cart push, priority support, new family features first · $4.99/mo · 14 days free</p>
              </div>
            </div>
            <span className="text-xs font-semibold text-accent flex-shrink-0">
              Try Family free &rarr;
            </span>
          </Link>
        )}

        {promoApplied && (
          <div className="mb-5 px-4 py-3 rounded-lg bg-accent/15 border border-accent/40 text-sm text-foreground">
            <span className="font-semibold">Code {promoApplied.code} applied.</span> The Family plan is yours free through {new Date(promoApplied.until + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} — family texting, per-person profiles and reminders included. No card, nothing to cancel.
          </div>
        )}
        {giftStart && !initialLoading && !showQuickSetup && (
          <GiftCardStart hasWeek={hasGenerated || isPickingMeals || meals.length > 0} onPersonalize={() => { setGiftStart(false); setShowQuickSetup(true) }} />
        )}
        {/* Personalization nudge — user is on smart defaults, quiz is optional */}
        {needsPersonalize && !initialLoading && !showQuickSetup && !giftStart && (
          <div className="mb-5 flex items-center justify-between px-4 py-3 rounded-lg bg-primary/5 border border-primary/20">
            <p className="text-sm text-foreground/70">
              {isPickingMeals || hasGenerated || loading
                ? 'These dinners use smart defaults — tell us about your family to make them perfect.'
                : 'Tell us about your family to personalize your dinners.'}
            </p>
            <Link
              href="/onboarding"
              className="text-xs font-semibold text-primary hover:text-primary/80 underline flex-shrink-0 ml-4"
            >
              Personalize (2 min) &rarr;
            </Link>
          </div>
        )}

        {/* Stale plan nudge */}
        {isPlanStale && hasGenerated && !loading && !initialLoading && (
          <div className="mb-5 flex items-center justify-between px-4 py-3 rounded-lg bg-accent/10 border border-accent/30">
            <p className="text-sm text-foreground/70">
              Your plan is from last week — ready for a fresh one?
            </p>
            <button
              onClick={generatePlan}
              disabled={loading}
              className="text-xs font-semibold text-primary hover:text-primary/80 underline flex-shrink-0 ml-4"
            >
              Refresh plan &rarr;
            </button>
          </div>
        )}

        {/* Generate error banner */}
        {generateError && (
          <div className="mb-5 flex items-center justify-between px-4 py-3 rounded-lg bg-destructive/10 border border-destructive/30">
            <p className="text-sm text-destructive">{generateError}</p>
            <button onClick={() => setGenerateError('')} className="text-xs font-semibold text-destructive ml-4 hover:underline">Dismiss</button>
          </div>
        )}

        {/* First visit: setup is the only thing on the page (Nov 21 2026 review). */}
        {!showQuickSetup && (<>
        <div className="flex items-start justify-between mb-8 pb-6 border-b border-border">
          <div>
            <p className="text-xs font-semibold tracking-widest text-primary uppercase mb-2">
              {isPickingMeals ? 'Pick your meals' : 'Weekly meal plan'}
            </p>
            <h1 className="text-4xl font-heading font-bold text-foreground leading-tight">
              {isPickingMeals ? 'Choose your favorites' : "This week's dinners"}
            </h1>
            <p className="text-muted-foreground mt-2">
              {isPickingMeals
                ? pickFirst && pendingMeals[0]?.day === 'O1'
                  ? `Pick the ${planShape.dinnersPerWeek + 1} to 12 you like from these ${pendingMeals.length} dinners. Your family votes on them by text, and the top ${planShape.dinnersPerWeek} become your week · ${selectedMeals.length} picked`
                  : pendingMeals.length >= 12 && pendingMeals[0]?.day === 'O1'
                  ? `Pick ${planShape.dinnersPerWeek} from these ${pendingMeals.length} dinners. We checked ${planShape.dinnersPerWeek} to start; tap to change · ${selectedMeals.length} picked`
                  : planCount === 0
                  ? `We picked ${planShape.dinnersPerWeek} to get you started — tap any to swap · ${selectedMeals.length} selected`
                  : `Tap the dinners you want this week — pick about ${planShape.dinnersPerWeek} · ${selectedMeals.length} selected`
                : meals.length > 0
                  ? `${meals.length} dinners planned around your budget and preferences`
                  : 'Planned around your budget and preferences'}
            </p>
          </div>
          {isPickingMeals ? (
            <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
              {selectedMeals.length < planShape.dinnersPerWeek && (
                <button
                  onClick={pickForMe}
                  disabled={loading}
                  title="Keeps your picks and fills the week with dinners that share fresh ingredients"
                  className="px-4 py-3 rounded-xl border border-primary/40 text-primary font-semibold hover:bg-primary/5 transition-colors text-sm"
                >
                  {selectedMeals.length ? `Fill the rest for me` : 'Pick for me'}
                </button>
              )}
              {selectedMeals.length > 0 && selectedMeals.length < pendingMeals.length && (
                <button
                  onClick={() => generatePlan(selectedMeals)}
                  disabled={loading}
                  title="Keeps the dinners you picked and brings new options for the rest of the week"
                  className="px-4 py-3 rounded-xl border border-border text-foreground/80 font-semibold hover:bg-muted transition-colors text-sm"
                >
                  Keep {selectedMeals.length}, show new options
                </button>
              )}
              <button
                onClick={() => { setPendingMeals([]); setSelectedIds(new Set()) }}
                className="px-4 py-3 rounded-xl border border-border text-foreground/70 font-semibold hover:bg-muted transition-colors text-sm"
              >
                Start over
              </button>
              <button
                onClick={confirmPlan}
                disabled={loading || selectedMeals.length === 0}
                className="px-6 py-3 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors shadow-sm"
              >
                {loading ? 'Saving...' : pickFirst && selectedMeals.length > planShape.dinnersPerWeek ? `Send ${Math.min(selectedMeals.length, 12)} to the family vote →` : `Confirm ${selectedMeals.length} meal${selectedMeals.length !== 1 ? 's' : ''} →`}
              </button>
            </div>
          ) : isPartner ? (
            <p className="text-xs text-muted-foreground max-w-xs">Shared household plan. Swaps and new weeks happen from the planner&apos;s account; you can edit the grocery list and vote by text.</p>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              {favoriteNames.size >= 3 && !loading && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                  <input type="checkbox" checked={planMode === 'favorites'} onChange={(e) => setPlanMode(e.target.checked ? 'favorites' : 'fresh')} className="accent-[#1a5c38]" />
                  Build from my favorites
                </label>
              )}
              {prevWeek && !tripMode && !loading && !initialLoading && (
                <button
                  onClick={repeatLastWeek}
                  onBlur={() => setConfirmRepeat(false)}
                  title={`Plan last week's ${prevWeek.meals.length} dinners again: ${prevWeek.meals.map((m) => m.name).join(', ')}`}
                  className={`px-4 py-3 rounded-xl border font-semibold transition-colors text-sm ${confirmRepeat ? 'border-amber-400 bg-amber-50 text-amber-900' : 'border-primary/40 text-primary hover:bg-primary/5'}`}
                >
                  {confirmRepeat ? "Replace this week's dinners? Tap again" : 'Repeat last week'}
                </button>
              )}
              <button
                onClick={generatePlan}
                disabled={loading || initialLoading}
                className="px-6 py-3 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors shadow-sm"
              >
                {initialLoading
                  ? 'Loading...'
                  : loading
                  ? 'Generating...'
                  : !canGenerate
                    ? 'Upgrade to generate'
                    : hasGenerated
                      ? 'Generate new week'
                      : 'Generate my plan'}
              </button>
              <Link href="/settings" className="text-xs text-muted-foreground hover:text-primary underline-offset-2 hover:underline sm:ml-1">Settings</Link>
              <Link href="/history" className="text-xs text-muted-foreground hover:text-primary underline-offset-2 hover:underline">Past weeks</Link>
            </div>
          )}
        </div>
        </>)}

        {showQuickSetup && (
          <Walkthrough
            onDone={(a) => {
              setBudget(a.weeklyBudget)
              setFirstAnswers(a)
              setNeedsPersonalize(false)
              setShowQuickSetup(false)
              setShouldAutoGen(true)
            }}
          />
        )}
        {!isPickingMeals && !showQuickSetup && <FamilyVoteCard onClosed={() => loadExistingPlan()} />}
        {!isPickingMeals && !showQuickSetup && <FamilyMessages />}
        {!isPickingMeals && !showQuickSetup && (
          <Link href="/tonight" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 hover:border-primary/40 transition-colors">
            <span className="text-sm"><span className="font-semibold text-foreground">📸 What can I make tonight?</span> <span className="text-muted-foreground">Snap your fridge — get dinners from what you have.</span></span>
            <span className="text-sm font-semibold text-primary whitespace-nowrap">Try it →</span>
          </Link>
        )}
        {!isPickingMeals && !showQuickSetup && <DealsCard />}
        {!isPickingMeals && !showQuickSetup && meals.length > 0 && <WeekHeadcount meals={meals} onChange={setMeals} />}

        {/* First-plan auto-generation in progress */}
        {loading && !hasGenerated && !isPickingMeals && (
          <div className="mb-8 p-6 rounded-2xl border border-primary/20 bg-primary/5 text-center">
            <div className="text-3xl mb-3 animate-bounce">&#127859;</div>
            <h2 className="text-xl font-heading font-bold text-foreground mb-2">
              Building your first week of dinners&hellip;
            </h2>
            <p className="text-muted-foreground text-sm max-w-md mx-auto">
              Planning a week of dinners around your budget, cook time, and who&apos;s
              at the table. Just a few seconds.
            </p>
          </div>
        )}

                {!hasGenerated && !initialLoading && !loading && !isPickingMeals && !showQuickSetup && (
          <div className="mb-8 p-6 rounded-2xl border border-accent/30 bg-accent/5 text-center">
            <div className="text-3xl mb-3">&#127858;</div>
            <h2 className="text-xl font-heading font-bold text-foreground mb-2">Welcome to DinnerDrop!</h2>
            <p className="text-muted-foreground text-sm max-w-md mx-auto mb-4">
              Your family&apos;s personal dinner planner is ready. Tap &ldquo;Generate my plan&rdquo; above to get a week of dinner ideas — planned around your budget, cook time, and who&apos;s at the table — then pick the ones you want.
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">&#10003; A week of dinner ideas to choose from</span>
              <span className="hidden sm:block">·</span>
              <span className="flex items-center gap-1">&#10003; Budget-tracked grocery list</span>
              <span className="hidden sm:block">·</span>
              <span className="flex items-center gap-1">&#10003; One-tap store handoff</span>
            </div>
          </div>
        )}
        {firstAnswers && hasGenerated && meals.length > 0 && !isPickingMeals && !loading && (
          <FirstWeekReveal answers={firstAnswers} meals={meals} totalCost={totalCost} onClose={() => setFirstAnswers(null)} />
        )}
        {(isPickingMeals ? pickSummary : planSummary) && !loading && (
          <p className="mb-4 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">
            🌿 {isPickingMeals ? pickSummary : planSummary}
          </p>
        )}
        {isPickingMeals ? (
          <MealGrid
            meals={pendingMeals}
            loading={loading}
            selectable
            selectedIds={selectedIds}
            onSelectMeal={toggleMealSelection}
            sharesWith={sharesWith}
          />
        ) : (
          <MealGrid
            meals={meals}
            loading={initialLoading || loading}
            favoriteNames={favoriteNames}
            onToggleFavorite={toggleFavorite}
            votes={votes}
            onToggleCooked={isPartner ? undefined : toggleCooked}
          />
        )}

        {hasGenerated && meals.length > 0 && !isPickingMeals && (
          <>
            <div className="mt-8 p-4 rounded-lg border border-border bg-card">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-foreground">
                  {inStoreMode ? 'Estimated grocery total' : 'Estimated cart through Instacart'}
                </span>
                <span className="text-sm text-muted-foreground">
                  Budget: {budget}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, ((totalCost * payFactor) / parseFloat(budget.replace('$', '').replace('+', ''))) * 100)}%`,
                    }}
                  />
                </div>
                <span className="text-2xl font-heading font-bold text-foreground">
                  ${(totalCost * payFactor).toFixed(0)}
                </span>
              </div>
              {/* Honest pricing (Nov 10 2026): a family planned at $73 shelf prices met a much bigger Instacart total. */}
              <p className="text-xs text-muted-foreground mt-2">
                {`The dinners use about $${totalCost.toFixed(0)} of ingredients, but the cart buys whole packages${inStoreMode ? '' : ' and Instacart adds its prices and fees'}. Tap “have it” on your grocery list for anything already in your pantry to lower it.${inStoreMode ? '' : ' Pickup or shopping in person usually costs less.'}`}
              </p>
            </div>

            <SavingsCard />

            <div className="mt-6 text-center">
<div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link
                href="/grocery-list"
                data-track="build_list_button"
                className="inline-block px-8 py-3 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-colors shadow-sm"
              >
                Build my grocery list &rarr;
              </Link>
              <ShareWeekButton />
              <Link href="/plan/print" className="web-only inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-border text-sm font-semibold text-foreground hover:bg-muted">🖨️ Print the week</Link>
              </div>
              <div className="mt-6 p-4 rounded-xl border border-accent/30 bg-accent/5 text-center">
                <p className="text-sm font-semibold text-foreground mb-1">Know someone who dreads the dinner question?</p>
                <p className="text-xs text-muted-foreground mb-3">Share your link — it&apos;s free for them, and when they start Family you both get a month of Family free.</p>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(referralCode ? `https://www.dinnerdrop.app/start?ref=${referralCode}` : 'https://www.dinnerdrop.app/start?utm_source=referral&utm_medium=dashboard')
                    alert('Link copied! Share it — DinnerDrop is free for them too.')
                  }}
                  className="px-5 py-2 rounded-lg border border-accent text-accent text-xs font-semibold hover:bg-accent/10 transition-colors"
                >
                  Copy invite link
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  )
}
