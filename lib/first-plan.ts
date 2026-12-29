/**
 * Instant first week for a brand-new family: picked from the recipe library
 * (recipes with real photos) and saved right away — no AI wait, no
 * confirm step. If they leave and come back, their dinners are already there.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { mergeSettings, cookTimeFor, type Weekday } from '@/lib/settings'
import { pickLibraryRecipes, recipeToMeal, fitBudget } from '@/lib/recipe-library'
import { pickWithOverlap } from '@/lib/overlap'
import { proteinGroup, scaleMix } from '@/lib/protein-mix'
import { varietyLimits, varietyOk, recentUsage, overusePenalty } from '@/lib/variety'
import { completePlates } from '@/lib/full-plate'
import { DEFAULT_SHAPE, localNow, planWeekFor, type PlanShape } from '@/lib/plan'
import { savePlan } from '@/lib/autoplan'
import { trackStep } from '@/lib/activation'
import { grantNewFamilyTrial } from '@/lib/family-grant'
import { dropStarterWeek } from '@/lib/starter-week'
import { shelfBudget } from '@/lib/budget'
import type { Meal } from '@/types'

export type FirstPlanResult =
  | { ok: true; meals: Meal[]; totalCost: number; existing: boolean }
  | { ok: false; reason: string }

export async function buildFirstPlan(admin: SupabaseClient, userId: string, opts: { afterSetup?: boolean } = {}): Promise<FirstPlanResult> {
  // Finished setup after we'd built them a starter week (lib/starter-week)? Rebuild it from their answers.
  if (opts.afterSetup) await dropStarterWeek(admin, userId).catch(() => false)
  // Never overwrite: anyone who already has a plan keeps it.
  const { data: existing } = await admin.from('meal_plans').select('meals, total_estimated_cost').eq('user_id', userId).order('created_at', { ascending: false }).limit(1)
  if (existing?.[0]) return { ok: true, meals: existing[0].meals as Meal[], totalCost: Number(existing[0].total_estimated_cost) || 0, existing: true }

  // Every new family starts with 14 days of Family (texting, profiles, reminders) — no card.
  await grantNewFamilyTrial(admin, userId).catch(() => {})
  const built = await libraryWeek(admin, userId, [], { firstWeek: true })
  if (!built.ok) {
    if (built.reason === 'not enough library recipes') await trackStep(admin, userId, 'first_plan_failed', { found: built.found ?? 0 })
    return { ok: false, reason: built.reason }
  }
  const saved = await savePlan(admin, userId, await firstWeekStart(admin, userId), built.meals, built.shape)
  const totalCost = saved.reduce((s, m) => s + (Number(m.estimatedCost) || 0), 0)
  await trackStep(admin, userId, 'first_plan_saved', { source: 'library', count: saved.length })
  return { ok: true, meals: saved, totalCost, existing: false }
}

/**
 * Which week a brand-new family's first plan is for: this week, or the coming Monday when it is already Saturday or
 * Sunday where they live (lib/plan planWeekFor, the weekend-vote rule). Dec 27 2026 (a Sunday): 20 families who
 * joined that day got a week dated to the Monday that had just passed and saw "Your plan is from last week" on
 * Monday; Saturday sign-ups hit the same thing the next morning. (Also Nov 15 2026, 15 families.)
 */
export async function firstWeekStart(admin: SupabaseClient, userId: string, now: Date = new Date()): Promise<string> {
  const { data: p } = await admin.from('profiles').select('timezone').eq('id', userId).maybeSingle()
  const { weekday } = localNow(p?.timezone || 'America/New_York', now)
  return planWeekFor(now, weekday)
}

/**
 * A week picked from the recipe library for this family's settings — fast, no AI. Used for a new family's first
 * week and by the Sunday Drop ("I picked 5 dinners for you", lib/sunday-drop). Not saved; the caller saves it.
 */
export async function libraryWeek(admin: SupabaseClient, userId: string, excludeNames: string[] = [], opts: { firstWeek?: boolean } = {}): Promise<{ ok: true; meals: Meal[]; shape: PlanShape } | { ok: false; reason: string; found?: number }> {
  const { data: p } = await admin.from('profiles').select('family_size, weekly_budget, max_cook_time, dietary_needs, settings').eq('id', userId).single()
  if (!p) return { ok: false, reason: 'no profile' }
  const settings = mergeSettings(p.settings)
  const cookDays: Weekday[] = settings.plan.cookDays.length ? settings.plan.cookDays : DEFAULT_SHAPE.cookDays
  const dinners = Math.min(Math.max(settings.plan.dinnersPerWeek, 3), 7)
  const maxCook = Math.max(...cookDays.map((d) => cookTimeFor(d, settings, p.max_cook_time || 30)))

  // Nov 7 2026: everyone's first week was the same few dinners (one pita recipe went to 86 families in 3 days).
  // Recipes many families already got this week are pushed down, and the week keeps to the variety rules.
  const usage = await recentUsage(admin)
  // First week (Sarah, Nov 9 2026, after comparing 194 first weeks: weeks with 2+ seafood/adventurous dinners were sent
  // to a store 5% of the time, weeks with 2+ familiar favorites about 13%): no seafood unless the family asked for it
  // (pescatarian, fish in their weekly mix, or Mediterranean), and when no diet is picked, familiar kid favorites lead.
  const diets = (p.dietary_needs ?? []).map((d: string) => d.toLowerCase())
  const styles: string[] = (settings.food as { styles?: string[] }).styles ?? []
  const wantsSeafood = diets.includes('pescatarian') || styles.includes('mediterranean') || Number((settings.food.mix as Record<string, number> | null)?.fish ?? 0) > 0
  const noSeafood = !!opts.firstWeek && !wantsSeafood
  const favoritesFirst = !!opts.firstWeek && diets.length === 0
  // What the family said they like in setup (Tacos, Pasta, Mac and cheese…) leads too, and a cuisine picked as one
  // style among several (e.g. Mediterranean + family + budget) is a preference, not the only food they eat
  // (Nov 9 2026: a taco-and-mac-and-cheese family got fava beans and lamb kebabs).
  // Each person's likes, won't-eats and allergies from setup (Nov 11 2026: a mom who won't eat beans or bell peppers got
  // black bean soup and sausage with peppers, because library weeks only read likes). Allergies are hard: a dinner with
  // one never comes. A won't-eat in the dinner's name keeps it off the week; one only in the ingredients counts against it.
  let likes: string[] = []
  let allergies: string[] = []
  let dislikes: string[] = []
  {
    const { data: hh } = await admin.from('profiles').select('household_id').eq('id', userId).single()
    if (hh?.household_id) {
      const { data: mem } = await admin.from('household_members').select('likes, dislikes, allergies').eq('household_id', hh.household_id)
      const rows = (mem ?? []) as Array<{ likes: string[] | null; dislikes: string[] | null; allergies: string[] | null }>
      if (opts.firstWeek) likes = Array.from(new Set(rows.flatMap((x) => x.likes ?? []).map((l) => l.toLowerCase().replace(/s$/, '')).filter((l) => l.length >= 3)))
      allergies = Array.from(new Set(rows.flatMap((x) => x.allergies ?? []).filter(Boolean)))
      dislikes = Array.from(new Set(rows.flatMap((x) => x.dislikes ?? []).map(dislikeWord).filter((w): w is string => !!w)))
    }
  }
  // "black pepper" is seasoning, not a pepper (removed before matching, so a list with both still counts the bell pepper).
  const dislikeHit = (text: string) => { const t = text.replace(/black pepper/g, ''); return dislikes.filter((w) => (DISLIKE_PATTERNS[w] ?? new RegExp(`\\b${w}s?\\b`)).test(t)) }
  const dislikePenalty = (r: { name: string; ingredients?: Array<{ name: string }> | null }) =>
    dislikeHit((r.ingredients ?? []).map((i) => i.name.toLowerCase()).join(' | ')).length * 3
  const softCuisine = !!opts.firstWeek && styles.length > 1
  const preferred = softCuisine ? settings.food.cuisines.map((c) => c.toLowerCase()) : []
  const firstWeekBoost = (r: { name: string; protein: string | null; cuisine: string | null; tags?: string[] | null }) =>
    (favoritesFirst && (r.tags ?? []).some((t) => t === 'kid-favorite' || t === 'comfort-food') ? 3 : 0)
    + (likes.some((l) => r.name.toLowerCase().includes(l)) ? 2 : 0)
    + (preferred.length && r.cuisine && preferred.includes(r.cuisine.toLowerCase()) ? 0.7 : 0)
  // Nov 9 2026: a family ticked six diets at once (vegetarian + keto + paleo + …) and no dinner fits all of them,
  // so their first week failed. When too few dinners fit, loosen step by step: cuisines first, then the softer
  // diet styles one at a time. Hard needs (vegetarian, vegan, allergies) are never dropped.
  const want = Math.min(3, dinners) + 2
  let picks: Awaited<ReturnType<typeof pickLibraryRecipes>> = []
  for (const step of relaxSteps(p.dietary_needs ?? [], softCuisine ? [] : settings.food.cuisines)) {
    picks = await pickLibraryRecipes(admin, {
      kidOnly: settings.food.kidOnly,
      boost: (r) => -overusePenalty(usage, r.name) + firstWeekBoost(r) - dislikePenalty(r as never),
      limit: dinners + 24,
      maxCookTime: maxCook,
      dietary: step.dietary,
      excludeWords: [...settings.food.neverIngredients, ...settings.food.avoidProteins],
      excludeNames,
      cuisines: step.cuisines,
      ignoreKept: true,
      allergies,
    })
    if (noSeafood) picks = picks.filter((r) => proteinGroup(r.protein, r.name) !== 'fish')
    if (picks.length >= want) break
  }
  // A won't-eat in the dinner's name ("Black Bean Salsa Soup" for someone who won't eat beans) stays off the week.
  const clear = picks.filter((r) => !dislikeHit(r.name.toLowerCase()).length)
  if (clear.length >= dinners) picks = clear
  // First impressions: dinners with a photo first. Sized to the family (cost included).
  const size = p.family_size || 4
  const withPhoto = picks.filter((r) => r.image_url).map((r, i) => recipeToMeal(r, `L${i + 1}`, size))
  const noPhoto = picks.filter((r) => !r.image_url).map((r, i) => recipeToMeal(r, `N${i + 1}`, size))
  // Within the photo-first order, lead with dinners that share fresh ingredients (whole packages get used).
  const lim = varietyLimits(dinners)
  let pool = [...pickWithOverlap(withPhoto, withPhoto.length, [], (m, ch) => varietyOk(m, ch.slice(0, dinners), lim)), ...noPhoto]
  // The family's weekly mix (setup "how often do you want chicken, beef…"), kept within the variety rules
  // (Nov 10 2026: a family who asked for chicken, beef, fish and turkey got four meatless dinners).
  const mix = settings.food.mix as Record<string, number> | null
  if (mix && Object.values(mix).some((n) => Number(n) > 0)) {
    const quota = scaleMix(mix as never, dinners)
    const left: Record<string, number> = { ...quota }
    const group = (m: Meal) => proteinGroup(m.protein, m.name)
    const head: Meal[] = []
    for (const m of pool) {
      if (head.length >= dinners) break
      if ((left[group(m)] ?? 0) > 0 && varietyOk(m, head, lim)) { head.push(m); left[group(m)]-- }
    }
    for (const m of pool) {   // a group that can't fill its count: other groups in the mix, then anything
      if (head.length >= dinners) break
      if (!head.includes(m) && (quota[group(m)] ?? 0) > 0 && varietyOk(m, head, lim)) head.push(m)
    }
    for (const m of pool) { if (head.length >= dinners) break; if (!head.includes(m)) head.push(m) }
    pool = [...head, ...pool.filter((m) => !head.includes(m))]
  }
  // The budget is what they pay at checkout (lib/budget): Instacart prices and fees, store brands. Dinners swapped in
  // to fit it are tagged budgetPick so the family knows a higher budget brings back more choice.
  const budget = shelfBudget(p.weekly_budget, settings) || 150 / 2
  const top = new Set(pool.slice(0, dinners).map((m) => m.name))
  const fitted = fitBudget(pool, dinners, budget, (m, rest) => varietyOk(m, rest, lim)).map((m) => (top.has(m.name) ? m : { ...m, budgetPick: true }))
  const meals = settings.food.fullPlate ? completePlates(fitted, { dietaryNeeds: p.dietary_needs ?? [], avoid: [...settings.food.neverIngredients, ...settings.food.avoidProteins] }) : fitted
  if (meals.length < Math.min(3, dinners)) return { ok: false, reason: 'not enough library recipes', found: meals.length }
  const shape: PlanShape = { dinnersPerWeek: dinners, cookDays, nightTimes: [], leftoverNight: settings.plan.leftoverNight }
  return { ok: true, meals, shape }
}

/** Softer styles drop first (first in this list goes first); anything not listed (vegetarian, vegan, allergies) stays. */
const SOFT_DIETS = ['paleo', 'keto', 'mediterranean', 'low-carb', 'high-protein', 'heart-healthy', 'diabetic-friendly']

export function relaxSteps(dietary: string[], cuisines: string[]): { dietary: string[]; cuisines: string[] }[] {
  const steps = [{ dietary, cuisines }]
  if (cuisines.length) steps.push({ dietary, cuisines: [] })
  let d = dietary
  for (const soft of SOFT_DIETS) {
    const next = d.filter((x) => x.toLowerCase() !== soft)
    if (next.length !== d.length) { d = next; steps.push({ dietary: d, cuisines: [] }) }
  }
  return steps
}


/**
 * 12–15 dinners for a family that has never ordered (Sarah, Nov 9 2026: "every week we need to try very hard to get
 * all the ones that have signed up but have not bought … give them more options to pick from and more family
 * friendly options"). Their current week leads (pre-checked on the dashboard), then more dinners that fit them
 * under the first-week rules (familiar favorites, no seafood unless asked). Keys O1…On; [] if fewer than 12.
 */
export async function weekOptions(admin: SupabaseClient, userId: string, current: Meal[], opts: { firstWeek?: boolean } = { firstWeek: true }): Promise<Meal[]> {
  // "Pick first, then the family votes" (settings.plan.pickFirst, Sarah Dec 27 2026): that many options (12–30), not 15.
  const { data: prof } = await admin.from('profiles').select('settings').eq('id', userId).maybeSingle()
  const ps = mergeSettings(prof?.settings)
  const target = ps.plan.pickFirst || 15
  // Pick first: a fresh set each week that follows today's settings (kid meals only, say), not last week's dinners on top.
  const pool: Meal[] = ps.plan.pickFirst ? [] : [...current]
  for (let i = 0; i < (target > 15 ? 10 : 3) && pool.length < target; i++) {
    const more = await libraryWeek(admin, userId, pool.map((m) => m.name), { firstWeek: opts.firstWeek !== false }).catch(() => null)
    if (!more || !more.ok || !more.meals.length) break
    pool.push(...more.meals.filter((m) => !pool.some((x) => x.name === m.name)))
  }
  return pool.length >= 12 ? pool.slice(0, target).map((m, i) => ({ ...m, day: `O${i + 1}` })) : []
}

/**
 * Show options when this week's dinners weren't picked by the family themselves and either they have never ordered,
 * or they turned on "I pick my dinners" (settings.plan.pickMyOwn — Sarah, Nov 10 2026, after a family who had ordered
 * asked to pick recipes instead of having them assigned).
 */
export async function shouldOfferOptions(admin: SupabaseClient, userId: string, latest: Meal[] | null): Promise<boolean> {
  if (!latest?.length) return false
  if (latest.some((m) => (m as Meal & { pickedByFamily?: boolean }).pickedByFamily)) return false
  // A family vote is open: the family is picking this week by text, so the dashboard shows the vote, not the
  // pick-your-week options (Nov 15 2026: "I pick my dinners" + texting hid Sarah's family vote card).
  const { data: prof } = await admin.from('profiles').select('household_id').eq('id', userId).maybeSingle()
  if (prof?.household_id) {
    const { count: open } = await admin.from('vote_rounds').select('id', { count: 'exact', head: true }).eq('household_id', prof.household_id).eq('status', 'open')
    if (open) return false
  }
  if (await picksOwn(admin, userId)) return true
  const { count } = await admin.from('grocery_handoffs').select('id', { count: 'exact', head: true }).eq('user_id', userId)
  return !(count ?? 0)
}

/** "I pick my dinners" is on for this family (the plan owner's setting). */
export async function picksOwn(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data } = await admin.from('profiles').select('settings').eq('id', userId).maybeSingle()
  const s = mergeSettings(data?.settings)
  return s.plan.pickMyOwn === true || s.plan.pickFirst > 0
}

/** Won't-eats that a single word can't catch (Nov 11 2026: a mom who won't eat spicy food got Blackened Cod). */
const DISLIKE_PATTERNS: Record<string, RegExp> = {
  'bell pepper': /\b(bell )?peppers?\b(?!oni)/,
  spicy: /\b(spicy|blackened|cajun|buffalo|chipotle|jalape[nñ]os?|habaneros?|serranos?|sriracha|hot sauce|nashville hot|diablo|arrabbiata|jerk|harissa|gochujang|chili crisp|red pepper flakes|crushed red pepper|cayenne)\b/,
  seafood: /\b(seafood|fish|salmon|tilapia|cod|shrimp|prawns?|tuna|crab|clams?|scallops?|mussels?|lobster|halibut|mahi|catfish|haddock|oysters?|anchov(y|ies)|sardines?|trout|pollock)\b/,
}

/** A setup "won't eat" as a word to look for: "Bell peppers" → "bell pepper", "Spicy food" → "spicy". Too-broad ones
 * ("Anything mixed together") are skipped. */
function dislikeWord(raw: string): string | null {
  const w = String(raw ?? '').toLowerCase().trim()
  if (!w || /anything|mixed/.test(w)) return null
  if (/spicy/.test(w)) return 'spicy'
  const base = w.replace(/\s+food$/, '').replace(/(es|s)$/, (m) => (w.endsWith('tomatoes') || w.endsWith('potatoes') ? '' : m === 's' ? '' : 'e')).trim()
  const fixed: Record<string, string> = { 'bell pepper': 'bell pepper', tomato: 'tomato', potato: 'potato', mushroom: 'mushroom', onion: 'onion', bean: 'bean', olive: 'olive', avocado: 'avocado', eggplant: 'eggplant', cilantro: 'cilantro', seafood: 'seafood' }
  return fixed[base] ?? (base.length >= 3 ? base : null)
}
