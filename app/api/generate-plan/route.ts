import { planningFactor } from '@/lib/budget'
import { headcountFor } from '@/lib/headcount'
import { HOUSE_NEVER_WORDS, breaksHouseRules } from '@/lib/house-rules'
import { generateWithClaude, parseClaudeJSON } from '@/lib/claude'
import { mayActFor } from '@/lib/route-auth'
import { selectedStyles } from '@/lib/styles'
import { cleanNutrition } from '@/lib/nutrition-shared'
import { allergyConflicts } from '@/lib/allergens'
import { createClient } from '@supabase/supabase-js'
import { mergeSettings, cookTimeFor, WEEKDAY_LABEL, tripsConfig, type Settings, type Weekday } from '@/lib/settings'
import { isClassic, resolveTrips, shoppingTrip, tripByKey } from '@/lib/trips'
import { localNow } from '@/lib/plan'
import { upsertRecipes, pickLibraryRecipes, recipeToMeal, normalizeName, honestTags } from '@/lib/recipe-library'
import { classicsDue } from '@/lib/family-recipes'
import type { Meal } from '@/types'
import { ensurePortions } from '@/lib/portions'
import { currentSales, salesPromptBlock } from '@/lib/sales'
import { loadPantry, pantryPromptBlock } from '@/lib/pantry'
import { pickWithOverlap, isFresh } from '@/lib/overlap'
import { hasMix, scaleMix, mixLabel, proteinGroup, MIX_GROUPS, mixForThisWeek } from '@/lib/protein-mix'
import { computeTastes, householdBoost, learned, likeScore, type MemberTaste } from '@/lib/tastes'
import { activeNeeds, applyNeeds, needsPromptLines } from '@/lib/member-needs'
import { varietyLimits, varietyOk, pickVaried, recentUsage, overusePenalty } from '@/lib/variety'
import { completePlates } from '@/lib/full-plate'
import { libraryWeek, weekOptions } from '@/lib/first-plan'
import { pendingSuggestions, resolveSuggestion, markSuggestionsUsed } from '@/lib/suggestions'
import { limitAi } from '@/lib/rate-limit'
import { cleanBudget, cleanCookTime, cleanDiets, cleanFamilySize, cleanText } from '@/lib/profile-validate'

// Extend serverless timeout — AI generation needs up to 55s
/** Sit-down Sunday dinners in the library: roasts, bakes, braises and other big comforting dinners. */
const SUNDAY_LIKE = /\b(roast|pot roast|lasagna|ziti|baked|bake|casserole|meatloaf|ham|braised|short ribs|stuffed|shepherd|pot pie|enchiladas|brisket)\b/i

export const maxDuration = 120

interface GeneratePlanResponse {
  meals: Meal[]
  totalEstimatedCost: number
}

interface MemberRow {
  id: string
  name: string
  role: 'adult' | 'kid'
  age_band: string | null
  likes: string[]
  dislikes: string[]
  allergies: string[]
  safe_foods: string[]
}

function list(a: string[] | null | undefined): string {
  return (a ?? []).filter(Boolean).join(', ')
}

export async function POST(request: Request) {
  const startedAt = Date.now()
  try {
    const body = await request.json()

    if (!body.userId || typeof body.userId !== 'string') {
      return Response.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )

    const { data: profileRow } = await supabase
      .from('profiles')
      .select('id, family_size, weekly_budget, max_cook_time, cuisine_preference, dietary_needs, settings, household_id, timezone')
      .eq('id', body.userId)
      .single()

    if (!profileRow) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!(await mayActFor(request, supabase, body.userId))) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const limited = await limitAi(supabase, body.userId, 'generate-plan', request)
    if (limited) return limited

    const settings: Settings = mergeSettings(profileRow.settings)
    // Library only (Sarah, Nov 14 2026): every week comes from the recipe library, so "plan from favorites" (an AI
    // mode) is retired and builds a regular week. body.mode is kept for older clients.
    const mode = 'fresh' as 'fresh' | 'favorites'

    const profile = {
      userId: body.userId as string,
      // Shared custody: an every-other-week schedule decides how many are eating the week being planned (lib/headcount).
      familySize: headcountFor(settings, typeof body.tripKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.tripKey) ? body.tripKey : typeof body.weekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.weekStart) ? body.weekStart : new Date().toISOString().slice(0, 10), cleanFamilySize(body.familySize, profileRow.family_size || 4)),
      // Nov 30 2026 security fix: body values go into the AI prompt, so only well-formed ones are used.
      weeklyBudget: cleanBudget(body.weeklyBudget, profileRow.weekly_budget || '$150'),
      maxCookTime: cleanCookTime(body.maxCookTime, profileRow.max_cook_time || 30),
      cuisinePreference: cleanText(body.cuisinePreference, 200, profileRow.cuisine_preference || 'mixed'),
      dietaryNeeds: cleanDiets(body.dietaryNeeds, profileRow.dietary_needs || []),
      favoriteMeals: Array.isArray(body.favoriteMeals) ? body.favoriteMeals as Meal[] : [],
    }
    // "Keep my picks, fill the rest": dinners the family already chose this week. New options
    // should not repeat them and should share fresh ingredients with them where it's natural.
    const keepMeals: Meal[] = Array.isArray(body.keepMeals) ? (body.keepMeals as Meal[]).slice(0, 7) : []

    // ---------- household members: per-person likes / won't-eats / allergies / safe foods ----------
    let members: MemberRow[] = []
    if (profileRow.household_id) {
      const { data } = await supabase
        .from('household_members')
        .select('id, name, role, age_band, likes, dislikes, allergies, safe_foods')
        .eq('household_id', profileRow.household_id)
      members = (data as MemberRow[]) ?? []
    }
    // What each voter tends to pick (lib/tastes) — steers which dinners are offered.
    let tastes: MemberTaste[] = []
    if (profileRow.household_id && mode === 'fresh') {
      try { tastes = await computeTastes(supabase, profileRow.household_id, settings.tastes.hidden) } catch (e) { console.error('tastes failed', e) }
    }
    // Health needs (carbs at every meal / a daily carb limit) — fitted onto each dinner below (lib/member-needs).
    const needPeople = activeNeeds(settings.health, members.map((m) => ({ id: m.id, name: m.name })))
    const glutenFree = profile.dietaryNeeds.some((d: string) => /gluten/i.test(d)) || members.some((m) => (m.allergies ?? []).some((a) => /gluten|wheat|celiac/i.test(a)))
    const fitNeeds = (ms: Meal[]) => needPeople.length ? applyNeeds(ms, needPeople, { glutenFree }) : ms
    const allAllergies = Array.from(new Set(members.flatMap((m) => m.allergies ?? [])))
    const allDislikes = Array.from(new Set(members.flatMap((m) => m.dislikes ?? [])))
    const kidSafeFoods = members.filter((m) => m.role === 'kid').flatMap((m) => m.safe_foods ?? [])
    const hasKids = members.some((m) => m.role === 'kid') || settings.food.kidFriendly
    const hardExclusions = Array.from(new Set([...allAllergies, ...settings.food.neverIngredients, ...settings.food.avoidProteins, ...HOUSE_NEVER_WORDS]))
    // Allergy safety net by allergen, not just the word: each person's allergies plus household "-free" diets (Dairy-free → dairy).
    const freeDiets = profile.dietaryNeeds.filter((d: string) => /-free$/i.test(d.trim())).map((d: string) => d.replace(/-free$/i, '').trim())
    const allergyPeople = [...members.filter((m) => m.allergies?.length).map((m) => ({ name: m.name, allergies: m.allergies })), ...(freeDiets.length ? [{ name: '', allergies: freeDiets }] : [])]

    // ---------- plan shape ----------
    // Shopping trips (Nov 1 2026): a family that shops more than once a week plans the next trip's nights only.
    // The classic setup (Monday week, one trip) skips this entirely.
    const tcfg = tripsConfig(settings)
    // The caller names the trip (vote day, auto-plan); otherwise the next trip to shop for.
    const askedTrip = !isClassic(tcfg) && typeof body.tripKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.tripKey) ? tripByKey(tcfg, body.tripKey) : null
    const trip = isClassic(tcfg) ? null : (askedTrip && askedTrip.nights.length ? askedTrip : shoppingTrip(tcfg, localNow(profileRow.timezone || 'America/New_York').dateStr))
    const weekNights = isClassic(tcfg) ? 0 : resolveTrips(tcfg).reduce((n, t) => n + t.nights.length, 0)
    const cookDays = trip ? trip.nights.map((n) => n.day) : settings.plan.cookDays.length ? settings.plan.cookDays : (['mon', 'tue', 'wed', 'thu', 'fri'] as Weekday[])
    const dinnersPerWeek = trip ? Math.min(Math.max(trip.nights.length, 1), 7) : Math.min(Math.max(settings.plan.dinnersPerWeek, 3), 7)
    const requested = Number(body.optionsCount) > 0 ? Number(body.optionsCount) : settings.plan.optionsCount
    // Up to 12 ideas, plus up to 5 Sunday dinner ideas when the family has Sunday dinner on.
    const optionsCount = Math.min(Math.max(requested, dinnersPerWeek, 5), settings.plan.sundayDinner?.on ? 17 : 12)
    // Weekly protein mix (Settings → Food): counts for the cooked dinners, scaled to the options offered.
    // "How often" (every other week / once a month) can sit a group out this week, based on the last month's plans.
    let mix = hasMix(settings.food.mix) ? settings.food.mix : null
    if (mix && Object.values(settings.food.mixEvery ?? {}).some((c) => Number(c) > 1)) {
      const { data: monthPlans } = await supabase.from('meal_plans').select('meals, created_at').eq('user_id', profile.userId).gte('created_at', new Date(Date.now() - 24 * 86400000).toISOString())
      const recent = (monthPlans ?? []).map((p) => ({
        ageDays: (Date.now() - new Date(p.created_at as string).getTime()) / 86400000,
        groups: ((p.meals as Meal[]) ?? []).map((m) => proteinGroup(m.protein, m.name)),
      }))
      mix = mixForThisWeek(mix, settings.food.mixEvery, recent)
    }
    const quota = mix ? scaleMix(mix, optionsCount) : undefined
    // Sunday family dinner (Nov 7 2026): two of the options are bigger sit-down Sunday dinners, written fresh.
    const sunday = settings.plan.sundayDinner?.on && cookDays.includes('sun') ? settings.plan.sundayDinner : null
    const sundayTimes = sunday ? (sunday.times?.length ? sunday.times : [sunday.minutes]) : []
    const sundaySlots = sunday && mode === 'fresh' ? Math.min(Math.max(Number(sunday.options) || 3, sundayTimes.length, 2), 5, optionsCount - 3) : 0
    const libTarget = optionsCount - sundaySlots
    const nightTimes = cookDays.map((d) => ({ day: d, label: WEEKDAY_LABEL[d], minutes: cookTimeFor(d, settings, profile.maxCookTime) }))
    const fastestNight = Math.min(...nightTimes.map((n) => n.minutes))
    const slowestNight = Math.max(...nightTimes.map((n) => n.minutes))
    // The family's budget is what they'll pay at their store; estimates are at typical prices,
    // so plan to budget ÷ priceFactor (learned from their real orders; 1 until the first one).
    const priceFactor = Number(settings.stores.priceFactor) > 0 ? Number(settings.stores.priceFactor) : 1
    // Plan to what they'll pay at checkout (lib/budget, Nov 10 2026): Instacart prices and fees or their learned
    // store factor, and store brands. (priceFactor is folded into familyFactor.)
    void priceFactor
    const weeklyBudget = (Number(String(profile.weeklyBudget).replace(/[^0-9.]/g, '')) || 100) / planningFactor(settings.stores)
    // A trip spends its share of the weekly dinner budget.
    const budgetNumber = trip && weekNights > 0 ? weeklyBudget * (trip.nights.length / weekNights) : weeklyBudget
    const perMealBudget = (budgetNumber / dinnersPerWeek).toFixed(0)

    // ---------- taste profile (learned) + recent plans, fetched together ----------
    const [{ data: tasteProfile }, { data: recentPlans }, saleSets, pantryRows] = await Promise.all([
      supabase.from('taste_profiles').select('*').eq('user_id', profile.userId).single(),
      supabase.from('meal_plans').select('meals').eq('user_id', profile.userId).order('created_at', { ascending: false }).limit(3),
      settings.food.useSales ? currentSales(supabase, profile.userId).catch(() => []) : Promise.resolve([]),
      loadPantry(supabase, profile.userId).catch(() => []),
    ])
    const salesSection = salesPromptBlock(saleSets, dinnersPerWeek)
    const pantrySection = pantryPromptBlock(pantryRows, dinnersPerWeek)
    let tasteProfileSection = ''

    if (tasteProfile && tasteProfile.total_signals >= 3) {
      const cuisineScores: Record<string, number> = tasteProfile.cuisine_scores ?? {}
      const sorted = Object.entries(cuisineScores).sort((a, b) => (b[1] as number) - (a[1] as number))
      const preferred = sorted.filter(([, s]) => (s as number) > 0).map(([c]) => c)
      const avoided = sorted.filter(([, s]) => (s as number) < -1).map(([c]) => c)
      const avoidedProteins: string[] = tasteProfile.avoided_proteins ?? []
      const lines: string[] = []
      if (preferred.length) lines.push(`Preferred cuisines: ${preferred.join(', ')}`)
      if (avoided.length) lines.push(`Cuisines to avoid: ${avoided.join(', ')}`)
      if (avoidedProteins.length) lines.push(`Avoided proteins: ${avoidedProteins.join(', ')}`)
      if (lines.length) tasteProfileSection = `\nLearned from this family's past choices:\n${lines.join('\n')}\n`
    }

    // ---------- recent plans: don't repeat ----------
    const recentNames = Array.from(new Set(
      (recentPlans ?? []).flatMap((p) => ((p.meals as Meal[]) ?? []).map((m) => m.name)).filter(Boolean)
    ))

    // ---------- variety + listening to the family (Sarah, Nov 7 2026) ----------
    // At most one taco-style dinner a week, no more than two of one dish type or cuisine (lib/variety), dinners lots of
    // families already got this week pushed down, every dinner a full plate (lib/full-plate), and nothing the family
    // skipped comes back.
    const lim = varietyLimits(optionsCount)
    const vOk = (m: Meal, chosen: Meal[]) => varietyOk(m, chosen, lim)
    const usage = mode === 'fresh' ? await recentUsage(supabase) : new Map<string, number>()
    let skippedNames: string[] = []
    if (profileRow.household_id) {
      try {
        const { data: votes } = await supabase.from('meal_votes').select('meal_name, vote').eq('household_id', profileRow.household_id).in('vote', ['keep', 'skip', 'again']).gte('created_at', new Date(Date.now() - 120 * 86400000).toISOString())
        const tally = new Map<string, { name: string; skip: number; keep: number }>()
        for (const v of votes ?? []) {
          const k = normalizeName(String(v.meal_name ?? ''))
          if (!k) continue
          const t = tally.get(k) ?? { name: String(v.meal_name), skip: 0, keep: 0 }
          if (v.vote === 'skip') t.skip++; else t.keep++
          tally.set(k, t)
        }
        // Skipped more than kept = the family doesn't want it.
        skippedNames = Array.from(tally.values()).filter((t) => t.skip > t.keep).map((t) => t.name)
      } catch (e) {
        console.error('skip lookup failed', e)
      }
    }
    const skippedSet = new Set(skippedNames.map(normalizeName))
    const notSkipped = (m: Meal) => !skippedSet.has(normalizeName(m.name))
    const plate = (ms: Meal[]) => settings.food.fullPlate ? completePlates(ms, { dietaryNeeds: profile.dietaryNeeds, avoid: [...allDislikes, ...hardExclusions] }) : ms

    // ---------- library picks: proven dinners that fit, no generation needed ----------
    // Library first (instant): the library is grown nightly by /api/cron/grow-library, so
    // most weeks are filled entirely from it. AI writes live only to cover what the library
    // can't (tight diets / allergy combos), and those dinners join the library for next time.
    // ---------- "bring it back": dinners the family texted AGAIN for in the last month ----------
    let bringBack: Meal[] = []
    if (mode === 'fresh' && profileRow.household_id) {
      try {
        const since = new Date(Date.now() - 30 * 86400000).toISOString()
        const { data: again } = await supabase.from('meal_votes').select('meal_name, created_at').eq('household_id', profileRow.household_id).eq('vote', 'again').gte('created_at', since).order('created_at', { ascending: true })
        const lastPlanNames = new Set((((recentPlans ?? [])[0]?.meals as Meal[]) ?? []).map((m) => normalizeName(m.name)))
        // A bring-back is one ask, not a standing order: once a week saved after the AGAIN text has that dinner,
        // it's been brought back and leaves the ballot. (Dec 9 2026: a family who texted AGAIN for four dinners on
        // Nov 26 got the first two of them as options 1 and 2 on every ballot for two weeks, and because nobody
        // voted, the no-vote close served those two every week — tortilla soup three times in nine days — while
        // the other two asks were never offered.)
        const { data: servedPlans } = await supabase.from('meal_plans').select('meals, created_at').eq('user_id', profile.userId).gte('created_at', since)
        const servedSince = (name: string, votedAt: string) => (servedPlans ?? []).some((p) =>
          String(p.created_at) > votedAt && (((p.meals as Meal[]) ?? []).some((m) => normalizeName(m.name) === name)))
        const wanted: string[] = []
        for (const v of again ?? []) {
          const n = normalizeName(v.meal_name)
          if (wanted.includes(n) || lastPlanNames.has(n) || servedSince(n, String(v.created_at))) continue
          wanted.push(n)
          if (wanted.length >= 4) break
        }
        if (wanted.length) {
          const { data: rows } = await supabase.from('recipes').select('*').in('normalized_name', wanted).limit(8)
          // .in() returns rows in no particular order: keep the family's order (oldest ask first), one recipe per name.
          type Row = Parameters<typeof recipeToMeal>[0]
          const byName = new Map<string, Row>()
          for (const r of (rows ?? []) as Row[]) {
            const key = r.normalized_name || normalizeName(r.name)
            const have = byName.get(key)
            if (!have || (r.is_public && !have.is_public)) byName.set(key, r)
          }
          bringBack = wanted.map((n) => byName.get(n)).filter((r): r is Row => !!r).slice(0, 2)
            .map((r, i) => ({ ...recipeToMeal(r, `B${i + 1}`, profile.familySize), tags: ['family pick', ...((r as { tags?: string[] }).tags ?? []).slice(0, 2)] }))
        }
      } catch (e) {
        console.error('bring-back lookup failed', e)
      }
    }

    // ---------- the family's own recipes (lib/family-recipes): rotate N a week into the options ----------
    if (mode === 'fresh' && settings.food.familyRecipesPerWeek > 0) {
      const blocked = (m: Meal) => hardExclusions.some((x) => x && m.ingredients?.some((i) => i.name.toLowerCase().includes(x.toLowerCase())))
      const taken = new Set([...bringBack, ...keepMeals].map((m) => normalizeName(m.name)))
      const own = classicsDue(profile.favoriteMeals.filter((m) => !blocked(m) && !taken.has(normalizeName(m.name))), (recentPlans ?? []).map((p) => (p.meals as Meal[]) ?? []), Math.min(settings.food.familyRecipesPerWeek, Math.max(optionsCount - 1, 0)))
      bringBack = [...bringBack, ...own.map((m, i) => ({ ...m, day: `F${i + 1}`, tags: Array.from(new Set(['family recipe', ...(m.tags ?? [])])) }))]
    }

    // ---------- dinners the family texted in as ideas ("can we have spaghetti and meatballs?") go into the week ----------
    // The vote (optionsCount set by the texting cycle) adds them itself; this covers the weekly auto-plan and the dashboard.
    if (mode === 'fresh' && !(Number(body.optionsCount) > 0) && !keepMeals.length) {
      try {
        const ideas = pendingSuggestions(profileRow.settings).slice(0, 2)
        const used: string[] = []
        for (const sug of ideas) {
          const taken = [...bringBack, ...keepMeals].map((m) => m.name)
          const m = await resolveSuggestion(supabase, profileRow, sug, [...taken, ...skippedNames])
          if (m && notSkipped(m)) {
            bringBack.push({ ...m, day: `I${bringBack.length + 1}`, tags: Array.from(new Set(['family pick', 'family idea', ...(m.tags ?? [])])) })
            used.push(sug.name)
          }
        }
        if (used.length) await markSuggestionsUsed(supabase, profileRow, used)
      } catch (e) {
        console.error('family ideas failed', e)
      }
    }
    bringBack = bringBack.filter(notSkipped)

    // A family who has never ordered gets the same rules here as on their very first week (lib/first-plan): no seafood
    // unless asked, familiar favorites first, each person's won't-eats, the variety rules — 12–15 options to pick from.
    // (Nov 11 2026: three new families whose week came from this route instead got tilapia, clam chowder and two soups.)
    if (mode === 'fresh' && !keepMeals.length && !(Number(body.optionsCount) > 0) && isClassic(tcfg)) {
      const { count: carts } = await supabase.from('grocery_handoffs').select('id', { count: 'exact', head: true }).eq('user_id', profile.userId)
      if (!carts) {
        const built = await libraryWeek(supabase, profile.userId, skippedNames, { firstWeek: true }).catch((e) => { console.error('[generate-plan] first-week library', e); return null })
        if (built?.ok) {
          const options = await weekOptions(supabase, profile.userId, built.meals).catch(() => [] as Meal[])
          const meals = fitNeeds(options.length ? options : built.meals)
          return Response.json({
            meals,
            totalEstimatedCost: built.meals.reduce((s, m) => s + (Number(m.estimatedCost) || 0), 0),
            plan: built.shape,
            source: 'library-first-week',
            tripKey: null,
          })
        }
      }
    }

    let libraryMeals: Meal[] = []
    if (mode === 'fresh') {
      try {
        const libOpts = {
          limit: optionsCount + 16,
          maxCookTime: slowestNight,
          maxCalories: settings.food.maxCalories,
          dietary: profile.dietaryNeeds,
          excludeWords: [...settings.food.neverIngredients, ...settings.food.avoidProteins, ...allDislikes],
          allergies: allergyPeople.flatMap((p) => p.allergies),
          excludeNames: [...recentNames, ...profile.favoriteMeals.map((m) => m.name), ...keepMeals.map((m) => m.name), ...skippedNames],
          cuisines: settings.food.cuisines,
          quota,
          boost: (() => {
            const hb = householdBoost(tastes)
            return (r: { name: string; protein: string | null; cuisine: string | null; tags?: string[] | null }) => (hb ? hb(r) : 0) - overusePenalty(usage, r.name)
          })(),
        }
        const perDinner = Number(perMealBudget) || 20
        const toAffordable = (rows: Awaited<ReturnType<typeof pickLibraryRecipes>>, slack: number) => rows
          .map((r, i) => recipeToMeal(r, `L${i + 1}`, profile.familySize))
          .filter((m) => (Number(m.estimatedCost) || 0) <= perDinner * slack)
        // Weeks come from the library, not live AI. If the strict filters leave the week short,
        // relax the soft preferences in steps (cuisines → recent-repeat window → cook time → budget)
        // before ever asking AI. Allergies, never-ingredients and diets are never relaxed.
        let picks = await pickLibraryRecipes(supabase, libOpts)
        let affordable = toAffordable(picks, 1.4)
        const need = libTarget - bringBack.length
        const relaxations: Array<[string, Partial<typeof libOpts>, number]> = [
          ['cuisines', { cuisines: [] }, 1.4],
          ['recent repeats', { cuisines: [], excludeNames: [...keepMeals.map((m) => m.name), ...skippedNames] }, 1.4],
          ['cook time', { cuisines: [], excludeNames: [...keepMeals.map((m) => m.name), ...skippedNames], maxCookTime: slowestNight + 20, maxCalories: 0 }, 1.6],
          ['budget', { cuisines: [], excludeNames: [...keepMeals.map((m) => m.name), ...skippedNames], maxCookTime: slowestNight + 30, maxCalories: 0 }, 2.5],
        ]
        for (const [label, extra, slack] of relaxations) {
          if (affordable.length >= need) break
          picks = await pickLibraryRecipes(supabase, { ...libOpts, ...extra, limit: optionsCount + 24 })
          affordable = toAffordable(picks, slack)
          console.log(`[generate-plan] library short (${affordable.length}/${need}) — relaxed ${label}`)
        }
        // Favor options that share fresh ingredients with each other (and with kept picks),
        // so whatever the family picks uses whole bunches/bags instead of half of each.
        const backNames = new Set(bringBack.map((m) => normalizeName(m.name)))
        const fresh = affordable.filter((m) => !backNames.has(normalizeName(m.name)) && notSkipped(m))
        if (quota) {
          // Fill each protein group's count (bring-backs use up their group's slots), still favoring shared ingredients.
          const left = { ...quota }
          for (const b of bringBack) { const g = proteinGroup(b.protein, b.name); if ((left[g] ?? 0) > 0) left[g]-- }
          const picked: Meal[] = []
          for (const g of MIX_GROUPS.map((x) => x.key)) {
            const n = left[g] ?? 0
            if (n > 0) picked.push(...pickWithOverlap(fresh.filter((m) => proteinGroup(m.protein, m.name) === g), n, [...keepMeals, ...bringBack, ...picked], vOk))
          }
          libraryMeals = [...bringBack, ...picked].slice(0, libTarget)
        } else {
          libraryMeals = [...bringBack, ...pickWithOverlap(fresh, libTarget - bringBack.length, [...keepMeals, ...bringBack], vOk)]
        }
        // Everyone gets something: each voter with a track record should see at least two options they're
        // likely to pick. If not, swap in their best fit from the spares (same protein group when a mix is set),
        // replacing the option the household as a whole likes least.
        const ts = learned(tastes)
        if (ts.length) {
          const chosenNames = () => new Set(libraryMeals.map((m) => normalizeName(m.name)))
          const fam = (m: Meal) => ts.reduce((sum, t) => sum + likeScore(t, m), 0)
          for (const t of ts) {
            let liked = libraryMeals.filter((m) => likeScore(t, m) > 0.5).length
            for (let tries = 0; liked < 2 && tries < 2; tries++) {
              const taken = chosenNames()
              const spares = fresh.filter((m) => !taken.has(normalizeName(m.name)) && likeScore(t, m) > 0.5).sort((a, b) => likeScore(t, b) - likeScore(t, a))
              const swapIn = spares.find((sp) => libraryMeals.some((m, i) => i >= bringBack.length && likeScore(t, m) <= 0.5 && (!quota || proteinGroup(m.protein, m.name) === proteinGroup(sp.protein, sp.name)) && varietyOk(sp, libraryMeals.filter((_, j) => j !== i), lim)))
              if (!swapIn) break
              const outIdx = libraryMeals
                .map((m, i) => ({ m, i }))
                .filter(({ m, i }) => i >= bringBack.length && likeScore(t, m) <= 0.5 && (!quota || proteinGroup(m.protein, m.name) === proteinGroup(swapIn.protein, swapIn.name)))
                .sort((a, b) => fam(a.m) - fam(b.m))[0]?.i
              if (outIdx === undefined) break
              libraryMeals[outIdx] = swapIn
              liked++
            }
          }
        }
      } catch (e) {
        console.error('library picks failed', e)
      }
    }
    // Library only, core first (Sarah, Nov 14 2026: "I don't want the AI to make any dinners not in the lib" and
    // "core only for now"). Sunday family dinners come from the core too, and a short week is topped up from the
    // library without the soft preferences (allergies, no-lists and diets still hold). AI never writes a dinner.
    if (mode === 'fresh') {
      const taken = () => [...libraryMeals, ...keepMeals].map((m) => m.name)
      const hardWords = [...settings.food.neverIngredients, ...settings.food.avoidProteins, ...allDislikes, ...HOUSE_NEVER_WORDS]
      const allergyList = allergyPeople.flatMap((p) => p.allergies)
      if (sundaySlots > 0) {
        try {
          const sundayish = (r: { name: string; tags?: string[] | null }) => SUNDAY_LIKE.test(r.name) || (r.tags ?? []).some((t) => t === 'comfort-food' || t === 'slow-cooker')
          const rows = await pickLibraryRecipes(supabase, {
            limit: sundaySlots + 12, maxCookTime: Math.max(slowestNight, ...sundayTimes) + 30, maxCalories: settings.food.maxCalories,
            dietary: profile.dietaryNeeds, excludeWords: hardWords, allergies: allergyList, excludeNames: [...recentNames, ...taken(), ...skippedNames],
            boost: (r) => (sundayish(r) ? 4 : 0),
          })
          const servings = sunday?.extraForMonday ? Math.round(profile.familySize * 1.5) : profile.familySize
          const sun = [...rows.filter(sundayish), ...rows.filter((r) => !sundayish(r))].slice(0, sundaySlots)
          libraryMeals.push(...sun.map((r, i) => ({ ...recipeToMeal(r, `S${i + 1}`, servings), suggestedNight: 'Sunday' })))
        } catch (e) { console.error('[generate-plan] sunday picks failed', e) }
      }
      if (libraryMeals.length < optionsCount) {
        try {
          const rows = await pickLibraryRecipes(supabase, {
            limit: optionsCount - libraryMeals.length + 10, maxCookTime: slowestNight + 30, maxCalories: 0,
            dietary: profile.dietaryNeeds, excludeWords: hardWords, allergies: allergyList, excludeNames: [...taken(), ...skippedNames],
          })
          const fill = rows.map((r, i) => recipeToMeal(r, `T${i + 1}`, profile.familySize)).filter((m) => !breaksHouseRules(m))
          libraryMeals.push(...pickVaried(fill, optionsCount - libraryMeals.length, [...keepMeals, ...libraryMeals], lim))
          if (libraryMeals.length < optionsCount) libraryMeals.push(...fill.filter((m) => !libraryMeals.some((x) => normalizeName(x.name) === normalizeName(m.name))).slice(0, optionsCount - libraryMeals.length))
        } catch (e) { console.error('[generate-plan] top-up failed', e) }
      }
      // Still short with a stack of diets (Nov 20 2026: Vegetarian + Nut-free + Dairy-free + Low-carb matched 1 library
      // dinner, so the family's week never built): keep the hard limits (vegetarian/vegan, allergen-free, halal, gluten-free,
      // allergies, no-lists) and let go of the eating-style ones (low-carb, keto, paleo) for the top-up only.
      const SOFT_DIETS = /^(low-carb|keto|paleo)$/i
      const hardDiets = profile.dietaryNeeds.filter((d: string) => !SOFT_DIETS.test(d))
      if (libraryMeals.length < optionsCount && hardDiets.length < profile.dietaryNeeds.length) {
        try {
          const rows = await pickLibraryRecipes(supabase, {
            limit: optionsCount - libraryMeals.length + 10, maxCookTime: slowestNight + 30, maxCalories: 0,
            dietary: hardDiets, excludeWords: hardWords, allergies: allergyList, excludeNames: [...taken(), ...skippedNames],
          })
          const fill = rows.map((r, i) => recipeToMeal(r, `R${i + 1}`, profile.familySize)).filter((m) => !breaksHouseRules(m))
          libraryMeals.push(...pickVaried(fill, optionsCount - libraryMeals.length, [...keepMeals, ...libraryMeals], lim))
        } catch (e) { console.error('[generate-plan] relaxed top-up failed', e) }
      }
      if (!libraryMeals.length) return Response.json({ error: "We couldn't find dinners that fit all of your settings. Try a longer cook time or fewer food limits." }, { status: 422 })
      return Response.json({
        meals: plate(fitNeeds(libraryMeals)),
        totalEstimatedCost: libraryMeals.reduce((s, m) => s + (Number(m.estimatedCost) || 0), 0),
        plan: { dinnersPerWeek, cookDays, nightTimes, leftoverNight: settings.plan.leftoverNight },
        source: 'library',
        tripKey: trip?.key ?? null,
      })
    }
    // Unreachable while weeks are library only (above); kept for a future AI mode.
    const generateCount = Math.max(optionsCount, 3)
    // What the AI still has to cover of the mix, after the library's picks.
    let mixNeeded: Record<string, number> | null = null
    if (quota) {
      mixNeeded = { ...quota }
      for (const m of libraryMeals) { const g = proteinGroup(m.protein, m.name); if ((mixNeeded[g] ?? 0) > 0) mixNeeded[g]-- }
      if (!Object.values(mixNeeded).some((n) => n > 0)) mixNeeded = scaleMix(mix!, generateCount)
    }

    // ---------- favorites ----------
    let favoritesSection = ''
    if (mode === 'favorites' && profile.favoriteMeals.length > 0) {
      favoritesSection = `
PLAN FROM FAVORITES MODE. The family's saved favorites are: ${profile.favoriteMeals.map((m) => m.name).join(', ')}.
Build the ${generateCount} options primarily from these favorites (use them as named; adjust servings and quantities for ${profile.familySize}). If there are fewer favorites than options, fill the rest with new dinners in the same spirit.
`
    } else if (profile.favoriteMeals.length > 0) {
      favoritesSection = `
The family has these saved favorites: ${profile.favoriteMeals.map((m) => m.name).join(', ')}
Include 1–2 of them (exactly as named; adjust servings to ${profile.familySize}). Fill the remaining slots with new dinners.
`
    }

    // ---------- people ----------
    let peopleSection = ''
    if (members.length) {
      const lines = members.map((m) => {
        const bits: string[] = []
        if (m.likes?.length) bits.push(`loves ${list(m.likes)}`)
        if (m.dislikes?.length) bits.push(`won't eat ${list(m.dislikes)}`)
        if (m.allergies?.length) bits.push(`ALLERGIC to ${list(m.allergies)}`)
        if (m.safe_foods?.length) bits.push(`safe foods: ${list(m.safe_foods)}`)
        const who = `${m.name} (${m.role}${m.age_band && m.age_band !== 'adult' ? `, ${m.age_band}` : ''})`
        return `- ${who}${bits.length ? ': ' + bits.join('; ') : ''}`
      })
      peopleSection = `\nWho's eating:\n${lines.join('\n')}\n`
      if (needPeople.length) peopleSection += `Health needs (keep the shared main; fit each person with a side they can take or skip):\n${needsPromptLines(needPeople).join('\n')}\n`
      if (kidSafeFoods.length) {
        peopleSection += `RULE: every dinner must include, as a component or simple side, at least one of the kids' safe foods (${list(kidSafeFoods)}) OR be built from ingredients a picky kid already eats. Say which in the "kidNote" field.\n`
      }
    }

    // ---------- constraints ----------
    const constraintLines: string[] = []
    if (profile.dietaryNeeds.length) constraintLines.push(`STRICT dietary requirements, every dinner complies: ${profile.dietaryNeeds.join(', ')}.`)
    if (hardExclusions.length) constraintLines.push(`NEVER use these ingredients (allergies and hard no's): ${hardExclusions.join(', ')}.`)
    if (allDislikes.length) constraintLines.push(`Avoid or make optional/on-the-side: ${allDislikes.join(', ')}.`)
    if (settings.food.cuisines.length) constraintLines.push(`Cuisines this family likes: ${settings.food.cuisines.join(', ')} (lean on these; one or two outside is fine).`)
    else if (profile.cuisinePreference && profile.cuisinePreference !== 'mixed') constraintLines.push(`Cuisine preference: ${profile.cuisinePreference}.`)
    constraintLines.push(`Spice level: ${settings.food.spice}${settings.food.spice === 'mild' ? ' (kids at the table; heat goes on the side)' : ''}.`)
    if (settings.food.equipment.length) constraintLines.push(`Equipment to lean on: ${settings.food.equipment.join(', ')}. Some options should use these, but keep most dinners stovetop/oven weeknight cooking.`)
    const maxLong = settings.plan.maxLongCookNights
    if (maxLong >= 0) constraintLines.push(maxLong === 0 ? `No slow-cooker or all-day dinners this week.` : `At most ${maxLong} slow-cooker / Instant-Pot all-day dinner${maxLong === 1 ? '' : 's'} (cookTime 90+ min) among the options.`)
    {
      const d = profile.dietaryNeeds.map((x: string) => x.toLowerCase())
      constraintLines.push(`Everyday family dinners: most options should be the familiar meals a typical household makes (chicken, beef, pork, meat and potatoes, spaghetti and pasta, tacos, casseroles, burgers). Keep restaurant-style or unusual dishes to one at most.`)
      constraintLines.push(`Variety: at most ${lim.taco} taco/fajita/quesadilla/burrito-style dinner${lim.taco === 1 ? '' : 's'}, and no more than ${lim.perCuisine} from any one cuisine or ${lim.perType} of one dish type (pasta, soup, sandwich, bowl, casserole).`)
      if (skippedNames.length) constraintLines.push(`The family turned these down; don't offer them or close copies: ${skippedNames.slice(0, 15).join(', ')}.`)
      if (!d.some((x: string) => x === 'vegetarian' || x === 'vegan')) constraintLines.push(`No tofu, tempeh or seitan.`)
      if (!d.some((x: string) => x === 'low-carb' || x === 'keto' || x === 'paleo')) constraintLines.push(`No low-carb swaps: no cauliflower rice, lettuce wraps or cups, zucchini noodles or spaghetti squash — use regular rice, pasta, potatoes, tortillas and bread.`)
    }
    if (hasKids) constraintLines.push(`Kid-friendly by default: familiar flavors, components kept separate where possible, nothing "mixed" that a kid can't pick apart.`)
    if (settings.plan.leftoverNight) constraintLines.push(`Mark at least 2 options "leftoverFriendly": true — dinners that double well and reheat well (for the family's leftover night). Their servings should be ${profile.familySize * 2}.`)
    if (recentNames.length) constraintLines.push(`Do not repeat these recent dinners: ${recentNames.slice(0, 20).join(', ')}.`)
    constraintLines.push(`Share fresh ingredients across options where it's natural: if one dinner uses half a bunch of cilantro, a few green onions, part of a bag of spinach or a tub of sour cream, have another option use the rest (different dish, different protein). A family picking several options should use whole packages, not throw half away.`)
    if (keepMeals.length) {
      const keptFresh = Array.from(new Set(keepMeals.flatMap((m) => (m.ingredients ?? []).filter(isFresh).map((i) => i.name.toLowerCase()))))
      constraintLines.push(`The family already chose: ${keepMeals.map((m) => m.name).join(', ')}. Do not repeat them. These options fill the rest of the week${keptFresh.length ? `; where natural, reuse their fresh ingredients (${keptFresh.slice(0, 10).join(', ')})` : ''}.`)
    }

    if (mixNeeded) {
      const off = MIX_GROUPS.filter((g) => !(Number(mix?.[g.key]) > 0)).map((g) => g.label.toLowerCase())
      constraintLines.push(`Main protein for these options (the family sets this mix): ${mixLabel(mixNeeded)}.${off.length ? ` No ${off.join(', ')} as the main protein.` : ''} Fill the "protein" field with the main protein.`)
    }
    const nightLines = nightTimes.map((n) => `- ${n.label}: ${n.minutes} min`).join('\n')
    for (const st of selectedStyles(settings.food)) if (st.rule) constraintLines.push(st.rule)
    if (sunday) {
      const n = Math.min(Math.max(sundaySlots, 2), generateCount)
      // (n Sunday options; the rest of generateCount are weeknight dinners)
      const label = (m: number) => (m >= 240 ? 'all afternoon (3 to 4 hours)' : m >= 120 ? 'about 2 hours' : 'about 1 hour')
      const timeLine = sundayTimes.length > 1 ? ` Mix the Sunday options' times: ${sundayTimes.map(label).join(', ')} (one of each where you can).` : ` Each takes ${label(sundayTimes[0] ?? sunday.minutes)}.`
      constraintLines.push(`Sunday is this family's sit-down family dinner. Make ${n} of these options Sunday dinners (suggestedNight "Sunday"): a bigger, comforting dinner the family sits down to, like a roast chicken, pot roast, lasagna, baked ziti, ham, braised short ribs or a roast with vegetables, with one or two real sides (mashed potatoes, rolls, a salad, green beans).${timeLine} For those Sunday options only, up to 10 ingredients and 6 steps are fine.${sunday.extraForMonday ? ` Make the Sunday options with ${Math.round(profile.familySize * 1.5)} servings so there are leftovers for Monday, and say so in the description.` : ''} The other options are regular weeknight dinners for the weeknights.`)
    }
    const timeRule = fastestNight === slowestNight
      ? `- Every dinner must be completable in ${slowestNight} minutes or less, prep included.`
      : `- Cook nights and the time available each night:\n${nightLines}\n- At least ${Math.max(2, Math.ceil(generateCount / 3))} options must take ${fastestNight} minutes or less (for the fastest nights). No option may exceed ${slowestNight} minutes. Set "suggestedNight" to the night each dinner fits best.`

    const nutritionField = settings.food.nutritionInfo

    const prompt = `You are the meal planner for DinnerDrop. Generate exactly ${generateCount} diverse weeknight dinner options for one family to choose ${dinnersPerWeek} from.

Family:
- ${profile.familySize} people at dinner
- Weekly dinner budget at typical prices: $${budgetNumber.toFixed(0)} (about $${perMealBudget} per dinner)
- Default cook time: ${profile.maxCookTime} minutes
- Dietary needs: ${profile.dietaryNeeds.length ? profile.dietaryNeeds.join(', ') : 'none'}
${peopleSection}${favoritesSection}${tasteProfileSection}${salesSection}${pantrySection}
Rules:
${constraintLines.map((l) => `- ${l}`).join('\n')}
${timeRule}
- estimatedCost is the realistic grocery cost of the ingredients at typical US supermarket prices (most weeknight dinners for ${profile.familySize} run $12–$30); do not inflate it. The ${dinnersPerWeek} dinners they pick must fit in $${budgetNumber.toFixed(0)} at typical prices, so keep every option under $${perMealBudget}
- Make the options diverse — different proteins, cuisines, and cooking styles; no two options share a main protein + style
- Maximum 6 ingredients per dinner, maximum 4 short steps (one sentence each), written for a tired parent
- cookTime = minutes until it's on the table; prepTime = hands-on minutes. A slow-cooker dinner is cookTime 480 with prepTime 15 (tag "slow-cooker"); an Instant Pot dinner is cookTime 30–60 (tag "instant-pot") and is not an all-day dinner — only offer those when the night allows it (the family has a slow cooker; assume it's started in the morning). Set "servings" to exactly ${profile.familySize}${settings.plan.leftoverNight ? ` (${profile.familySize * 2} for leftover-friendly ones)` : ''}
- Ingredient quantities must be shoppable (what you'd buy: "1" "lb", "2" "cans", "1" "bunch"), with a "searchTerm" that matches a grocery product name
- "side" is a simple side dish that goes with the dinner (a salad, a vegetable, bread, rice) in 2–20 minutes, with its own 1–2 shoppable items; skip the side only for soups and one-pot meals that are complete on their own (then omit the field).
- "safeBite" is the one plain component of that dinner a picky eater can have on its own, in 2–4 words ("plain rice", "a plain tortilla", "chicken, sauce on the side"); every dinner must have one.
- Size every ingredient for the dinner's servings — this is a real family, not a recipe for 4. Per serving buy at least 6 oz raw boneless meat or fish (8 oz bone-in, 5 1/2 oz ground meat), 3 1/2 oz dry pasta or 1/2 cup dry rice, 1/2 lb potatoes, and 1 cup of vegetables. So ${profile.familySize} servings needs about ${(Math.ceil((profile.familySize * 6) / 4) / 4).toFixed(2).replace(/\.?0+$/, '')} lb of boneless meat${settings.plan.leftoverNight ? `, and a leftover-friendly dinner (${profile.familySize * 2} servings) needs double that` : ''}.
- Give each dinner 1–3 short tags from: quick, sheet-pan, one-pot, air-fryer, slow-cooker, instant-pot, grill, kid-favorite, leftover-friendly, budget, high-protein, vegetarian, 15-min
${settings.food.maxCalories ? `- Every dinner must be under ${settings.food.maxCalories} calories per serving (lean proteins, more vegetables, lighter sauces); include the nutrition estimate.` : ''}
${settings.food.nutritionInfo ? '- Estimate nutrition per serving from the ingredient amounts (calories; grams of protein, carbs, fat, saturated fat, fiber, sugar; mg sodium)' : ''}

Return ONLY valid JSON with this exact structure, no markdown:
{
  "meals": [
    {
      "day": "1",
      "name": "string",
      "cuisine": "Italian",
      "protein": "chicken",
      "cookTime": 25,
      "prepTime": 10,
      "servings": ${profile.familySize},
      "estimatedCost": 18.50,
      "tags": ["quick", "kid-favorite"],
      "suggestedNight": "Tuesday",
      "leftoverFriendly": false,
      "safeBite": "plain rice",
      "side": { "name": "Garlicky green beans", "minutes": 10, "items": [{ "name": "green beans", "quantity": "12", "unit": "oz", "category": "Produce", "searchTerm": "fresh green beans" }] },${pantrySection ? '\n      "usesPantry": ["chicken thighs"],' : ''}${salesSection ? '\n      "saleItems": ["chicken thighs $1.99/lb"],' : ''}${kidSafeFoods.length ? '\n      "kidNote": "plain rice on the side for Max",' : ''}${nutritionField ? '\n      "nutrition": { "calories": 520, "protein": 34, "carbs": 48, "fat": 18, "satFat": 6, "fiber": 7, "sugar": 9, "sodium": 890 },' : ''}
      "ingredients": [
        { "name": "string", "quantity": "1 1/2", "unit": "lb", "category": "Meat & Seafood", "searchTerm": "chicken breast" }
      ],
      "steps": ["Step 1", "Step 2", "Step 3"]
    }
  ],
  "totalEstimatedCost": 87.50
}

Categories must be one of: Produce, Meat & Seafood, Dairy & Eggs, Pantry & Dry Goods, Frozen, Bakery, Beverages.
Use "day" values "1" through "${generateCount}" as unique identifiers.`

    // A long plan (nutrition, sides, sales) sometimes ran past 7,000 tokens and came back cut off, so the family saw
    // "try again" (4 times Oct 31–Nov 7). More room instead of a retry, which wouldn't fit in the time limit (Nov 8 2026).
    let planData: GeneratePlanResponse | null = null
    const text = await generateWithClaude(prompt, 12000)
    try { planData = parseClaudeJSON<GeneratePlanResponse>(text) } catch { console.error('Failed to parse Claude response:', text.slice(-200)) }
    if (!planData) return Response.json({ error: 'AI returned an unexpected format. Please try again.' }, { status: 500 })

    // Safety net on hard exclusions (allergies / never list): drop any option that slipped through.
    const excl = [...settings.food.neverIngredients, ...settings.food.avoidProteins].map((w) => w.toLowerCase()) // allergies: checked by allergen below
    let generated = (planData.meals ?? []).filter((m) => {
      const hay = `${m.name} ${(m.ingredients ?? []).map((i) => i.name).join(' ')}`.toLowerCase()
      if (excl.some((w) => w && hay.includes(w))) return false
      if (breaksHouseRules(m)) return false
      if (settings.food.maxCalories && m.nutrition?.calories && m.nutrition.calories > settings.food.maxCalories * 1.1) return false
      return !allergyConflicts(m.ingredients ?? [], allergyPeople, m.name).length
    })
    // Pin servings to the family (the model drifts); leftover-friendly dinners are sized for two nights.
    generated = generated.map((m) => ({
      ...m,
      servings: m.leftoverFriendly ? profile.familySize * 2 : profile.familySize,
      cookTime: Number(m.cookTime) || 30,
      prepTime: Number(m.prepTime) || 0,
      nutrition: cleanNutrition(m.nutrition) ?? undefined,
      side: m.side && typeof m.side === 'object' && m.side.name && Array.isArray(m.side.items) ? { name: String(m.side.name).slice(0, 60), minutes: Number(m.side.minutes) || 10, items: m.side.items.filter((i) => i?.name).slice(0, 3) } : undefined,
    })).map(ensurePortions).map((m) => ({ ...m, tags: honestTags(m.tags ?? [], (m.cookTime ?? 0) + (m.prepTime ?? 0)) }))
    // Enforce the all-day dinner cap (the model over-leans on slow cookers when they're listed).
    if (maxLong >= 0) {
      let longSeen = 0
      generated = generated.filter((m) => {
        if ((Number(m.cookTime) || 0) < 90) return true
        longSeen++
        return longSeen <= maxLong
      })
    }
    // De-dupe against library picks by name.
    const libNames = new Set(libraryMeals.map((m) => normalizeName(m.name)))
    generated = generated.filter((m) => !libNames.has(normalizeName(m.name)))

    // Store generated dinners in the library (once each) and pick up stored images —
    // unless generation already used most of the 60s budget, in which case respond first.
    const elapsed = Date.now() - startedAt
    if (elapsed < 46000) {
      try {
        generated = await upsertRecipes(supabase, generated, { userId: profile.userId, dietary: profile.dietaryNeeds, fetchImages: elapsed < 40000 })
      } catch (e) {
        console.error('recipe upsert failed', e)
      }
    } else {
      console.warn(`[generate-plan] skipped library upsert, generation took ${elapsed}ms`)
    }

    // Varied dinners first, so the week (the first N) keeps to the rules even when the AI leaned one way.
    const ordered = pickVaried([...libraryMeals.slice(0, bringBack.length), ...generated.filter(notSkipped), ...libraryMeals.slice(bringBack.length)], generated.length + libraryMeals.length, [...keepMeals], lim)
    const meals = plate(fitNeeds(ordered))
    const totalEstimatedCost = meals.reduce((s, m) => s + (Number(m.estimatedCost) || 0), 0)

    return Response.json({
      meals,
      totalEstimatedCost,
      plan: { dinnersPerWeek, cookDays, nightTimes, leftoverNight: settings.plan.leftoverNight },
      tripKey: trip?.key ?? null,
    })
  } catch (error) {
    console.error('Error generating meal plan:', error)
    return Response.json(
      { error: 'Failed to generate meal plan. Please try again.' },
      { status: 500 }
    )
  }
}
