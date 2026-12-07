/**
 * Recipe library — server-only helpers around public.recipes.
 *
 * Every dinner the planner generates is stored once (name-normalized), with
 * its Unsplash photo fetched a single time and kept on the row. Only the
 * nightly grower's recipes are public; dinners generated inside a family's
 * plan or swap stay private to that family. Later plans pull from the public
 * library instead of regenerating, and families can browse / upload their own.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanNutrition } from '@/lib/nutrition-shared'
import { allergyConflicts } from '@/lib/allergens'
import { mergeDiets } from '@/lib/diets'
import type { Meal } from '@/types'
import { ensurePortions, scaleMeal } from '@/lib/portions'
import { pickByQuota, proteinGroup } from '@/lib/protein-mix'

/** Drop time-claim tags the recipe's own numbers don't support ("15-min" on a 30-minute dinner). */
export function honestTags(tags: string[], totalMinutes: number): string[] {
  return tags.filter((t) => {
    if (t.toLowerCase() === 'quick') return totalMinutes > 0 && totalMinutes <= 30
    const m = t.match(/^(\d+)-?min/i)
    if (!m) return true
    return totalMinutes > 0 && totalMinutes <= Number(m[1])
  })
}

/** Recipes that aren't a weeknight dinner (Nov 7 2026: "Warm Strawberry Brioche with Mascarpone" made a week; Dec 7 2026: a
 * heart-healthy family's ballot offered "Double Chocolate Cherry Protein Power Shake" and "Honey Dijon Macaroni Salad" as
 * two of its eight dinners — shakes and cold macaroni/pasta salads are drinks and sides, not dinners). */
const NOT_DINNER = /\b(brioche|pancakes?|waffles?|french toast|smoothies?|(?:protein |power )?(?:milk ?)?shakes?(?! and bake)|protein (?:drinks?|powder)|muffins?|oatmeal|overnight oats|parfaits?|(?<!crab |salmon |fish |potato |rice |corn |tuna |zucchini |chicken )cakes?|cookies?|brownies?|desserts?|scones?|granola|crepes?|cobbler|tarts?|pudding|power bowl|ricotta bowls?|(?:macaroni|pasta) salad|breakfast(?! for dinner))\b|\b(?<!pot |shepherd'?s |cottage |tamale |taco |pizza |chicken |turkey |meat )pies?\b/i

/** True when a recipe name is a breakfast, dessert, drink or side that must never be offered as a dinner. */
export function notDinnerName(name: string): boolean {
  return NOT_DINNER.test(name)
}

export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
}

export function slugify(name: string): string {
  return normalizeName(name).replace(/ /g, '-').slice(0, 80)
}

export interface RecipeRow {
  id: string
  normalized_name: string
  name: string
  slug: string
  cuisine: string | null
  protein: string | null
  cook_time: number | null
  prep_time: number | null
  servings: number | null
  estimated_cost: number | null
  ingredients: Meal['ingredients']
  steps: string[]
  tags: string[]
  dietary: string[]
  image_url: string | null
  image_credit: string | null
  nutrition: Meal['nutrition'] | null
  source: 'generated' | 'user'
  created_by: string | null
  is_public: boolean
  times_planned: number
  kept_count: number
  skipped_count: number
}

export function recipeToMeal(r: RecipeRow, day: string, servings?: number): Meal {
  const base = recipeAsStored(r, day)
  // Resize to the family: a recipe stored for 4 is half the groceries (and cost) for 2.
  const stored = Number(r.servings) || 4
  if (!servings || servings === stored) return base
  return ensurePortions(scaleMeal({ ...base, servings }, servings / stored))
}

function recipeAsStored(r: RecipeRow, day: string): Meal {
  return {
    day,
    name: r.name,
    cuisine: r.cuisine ?? undefined,
    protein: r.protein ?? undefined,
    cookTime: r.cook_time ?? 30,
    prepTime: r.prep_time ?? 10,
    servings: r.servings ?? 4,
    estimatedCost: Number(r.estimated_cost ?? 0),
    ingredients: r.ingredients ?? [],
    steps: r.steps ?? [],
    tags: r.tags ?? [],
    nutrition: r.nutrition ?? undefined,
    imageUrl: r.image_url ?? undefined,
    recipeId: r.id,
    fromLibrary: true,
  }
}

async function fetchUnsplash(name: string): Promise<{ url: string; credit: string } | null> {
  const key = process.env.NEXT_PUBLIC_UNSPLASH_ACCESS_KEY
  if (!key) return null
  try {
    const res = await fetch(
      `https://api.unsplash.com/search/photos?query=${encodeURIComponent(`${name} dinner food`)}&per_page=1&orientation=landscape&client_id=${key}`,
      { cache: 'no-store', signal: AbortSignal.timeout(2500) }
    )
    if (!res.ok) return null
    const data = await res.json()
    const r = data.results?.[0]
    if (!r) return null
    return { url: r.urls.regular as string, credit: `${r.user.name} / Unsplash` }
  } catch {
    return null
  }
}

/**
 * Store generated meals in the library (idempotent on normalized name) and
 * return the meals with recipeId + stored imageUrl attached.
 */
export async function upsertRecipes(
  supabase: SupabaseClient,
  meals: Meal[],
  opts: { userId?: string; dietary?: string[]; source?: 'generated' | 'user'; fetchImages?: boolean } = {}
): Promise<Meal[]> {
  if (!meals.length) return meals
  const names = meals.map((m) => normalizeName(m.name))
  const { data: existing } = await supabase
    .from('recipes')
    .select('id, normalized_name, image_url, times_planned')
    .in('normalized_name', names)
  const byName = new Map<string, { id: string; image_url: string | null; times_planned: number }>()
  for (const r of existing ?? []) byName.set(r.normalized_name, r)

  // Everything in parallel: image lookups and inserts are independent per meal.
  const out = await Promise.all(meals.map(async (meal): Promise<Meal> => {
    const norm = normalizeName(meal.name)
    const hit = byName.get(norm)
    if (hit) {
      await supabase.from('recipes').update({ times_planned: hit.times_planned + 1, updated_at: new Date().toISOString() }).eq('id', hit.id)
      return { ...meal, recipeId: hit.id, imageUrl: hit.image_url ?? meal.imageUrl }
    }
    const img = opts.fetchImages === false ? null : await fetchUnsplash(meal.name)
    const { data: inserted } = await supabase
      .from('recipes')
      .insert({
        normalized_name: norm,
        name: meal.name,
        slug: `${slugify(meal.name)}-${Math.random().toString(36).slice(2, 6)}`,
        cuisine: meal.cuisine ?? null,
        protein: meal.protein ?? null,
        cook_time: meal.cookTime,
        prep_time: meal.prepTime,
        servings: meal.servings,
        estimated_cost: meal.estimatedCost,
        ingredients: meal.ingredients,
        steps: meal.steps,
        tags: honestTags(meal.tags ?? [], (meal.cookTime ?? 0) + (meal.prepTime ?? 0)),
        dietary: mergeDiets(opts.dietary ?? [], { name: meal.name, ingredients: meal.ingredients, nutrition: meal.nutrition }),
        image_url: img?.url ?? null,
        image_credit: img?.credit ?? null,
        nutrition: cleanNutrition(meal.nutrition) ?? null,
        source: opts.source ?? 'generated',
        created_by: opts.userId ?? null,
        // Only the nightly grower (no userId) adds to the shared library. Dinners
        // generated inside one family's plan or swap are sized for that household and
        // labeled with that family's diet, so they stay private to the family.
        is_public: (opts.source ?? 'generated') === 'generated' && !opts.userId,
        // A grower recipe has not been planned by anyone yet.
        times_planned: opts.userId ? 1 : 0,
      })
      .select('id')
      .single()
    return { ...meal, recipeId: inserted?.id, imageUrl: img?.url ?? meal.imageUrl }
  }))
  return out
}

/**
 * Dinners from the shared library that fit this family's hard constraints.
 * Every public recipe is eligible; kept / photographed dinners are favored,
 * often-skipped ones are not, and picks are spread across proteins so the week
 * doesn't come back as four chicken dinners. Excludes anything containing an
 * excluded ingredient word, and anything this family has seen recently.
 */
const SOY_MAINS = /\b(tofu|tempeh|seitan)\b/
const LOW_CARB_SWAPS = /\b(cauliflower rice|riced cauliflower|cauliflower mash|mashed cauliflower|lettuce (wraps?|cups?|boats?)|zucchini noodles?|zoodles|spaghetti squash|shirataki|cloud bread)\b/

const FAMILIAR_CUISINE = /^(american|mexican|italian|tex-mex|southern|italian-american|mexican-american|bbq|comfort)/i
/** Kid-favorite / comfort-food dinners lead; for families who haven't chosen cuisines, familiar American, Mexican and Italian ones lead most. */
function everydayBonus(r: { tags?: string[] | null; cuisine: string | null }, choseCuisines: boolean): number {
  const kid = (r.tags ?? []).some((t) => t === 'kid-favorite' || t === 'comfort-food')
  if (choseCuisines) return kid ? 0.6 : 0
  const familiar = FAMILIAR_CUISINE.test(r.cuisine ?? '')
  return (kid ? 0.8 : 0) + (familiar ? 0.8 : 0)
}

/**
 * The core everyday dinners (Sarah, Nov 10 2026: "start with 200 and it will grow as we get more favorites").
 * Ids live in app_kv `core_recipes` ({ ids: [...] }); the nightly core job adds well-kept dinners and drops ones
 * families skip. Weeks come mostly from the core, with about one "try something new" dinner in five.
 */
let coreCache: { ids: Set<string>; at: number } | null = null
export async function coreRecipeIds(supabase: SupabaseClient): Promise<Set<string>> {
  if (coreCache && Date.now() - coreCache.at < 5 * 60_000) return coreCache.ids
  const { data } = await supabase.from('app_kv').select('value').eq('key', 'core_recipes').maybeSingle()
  const ids = new Set<string>(((data?.value as { ids?: string[] } | null)?.ids ?? []).map(String))
  coreCache = { ids, at: Date.now() }
  return ids
}
const CORE_BONUS = 3

export async function pickLibraryRecipes(
  supabase: SupabaseClient,
  opts: {
    limit: number
    maxCookTime: number
    dietary: string[]
    excludeWords: string[]
    excludeNames: string[]
    cuisines?: string[]
    /** Per-serving calorie cap (0/undefined = none). */
    maxCalories?: number
    /** Allergies: matched by allergen (dairy also catches cheese and butter), not just the word. */
    allergies?: string[]
    /** Protein mix scaled to the options wanted (lib/protein-mix scaleMix); groups not in it are left out. */
    quota?: Record<string, number>
    /** Extra preference per recipe (e.g. what this household's voters tend to pick); added to the score. */
    boost?: (r: { name: string; protein: string | null; cuisine: string | null; tags?: string[] | null }) => number
    /** First week for a new family: past keep counts mostly reflect families who never swapped, so don't let them snowball. */
    ignoreKept?: boolean
    /** Core dinners only, never the wider library (swaps: Sarah, Nov 14 2026 "only swap with core"). */
    coreOnly?: boolean
  }
): Promise<RecipeRow[]> {
  if (opts.limit <= 0) return []
  // Everyday family dinners by default (Sarah, Nov 5 2026: "meat and potatoes and spaghetti, not tofu or
  // cauliflower wraps"). Tofu/tempeh/seitan only for vegetarian or vegan families; low-carb swaps
  // (cauliflower rice, lettuce wraps, zucchini noodles) only for low-carb, keto or paleo families.
  const diets = opts.dietary.map((d) => d.toLowerCase())
  const allowSoyMains = diets.some((d) => d === 'vegetarian' || d === 'vegan')
  const allowLowCarbSwaps = diets.some((d) => d === 'low-carb' || d === 'keto' || d === 'paleo')
  let q = supabase
    .from('recipes')
    .select('id, normalized_name, name, cuisine, protein, ingredients, kept_count, skipped_count, image_url, nutrition, tags')
    .eq('is_public', true)
    .lte('cook_time', opts.maxCookTime)
    .limit(2000)
  if (opts.dietary.length) q = q.contains('dietary', opts.dietary)
  const { data } = await q
  type Lite = Pick<RecipeRow, 'id' | 'normalized_name' | 'name' | 'cuisine' | 'protein' | 'ingredients' | 'kept_count' | 'skipped_count' | 'image_url' | 'nutrition' | 'tags'>
  const quota = opts.quota && Object.values(opts.quota).some((n) => n > 0) ? opts.quota : null
  const excludeNorm = new Set(opts.excludeNames.map(normalizeName))
  const words = opts.excludeWords.map((w) => w.toLowerCase().trim()).filter(Boolean)
  const cuisines = (opts.cuisines ?? []).map((c) => c.toLowerCase()).filter((c) => c && c !== 'mixed')
  const allergyList = (opts.allergies ?? []).filter((a) => a && a.trim())
  const pool = ((data ?? []) as Lite[]).filter((r) => {
    if (excludeNorm.has(r.normalized_name)) return false
    if (NOT_DINNER.test(r.name)) return false   // breakfast / dessert recipes that slipped into the library
    if (quota && !((quota[proteinGroup(r.protein, r.name)] ?? 0) > 0)) return false
    if (opts.maxCalories && r.nutrition?.calories && r.nutrition.calories > opts.maxCalories) return false
    if (cuisines.length && r.cuisine && !cuisines.includes(r.cuisine.toLowerCase())) return false
    const hay = `${r.name} ${(r.ingredients ?? []).map((i) => i.name).join(' ')}`.toLowerCase()
    if (words.some((w) => hay.includes(w))) return false
    if (!allowSoyMains && SOY_MAINS.test(hay)) return false
    if (!allowLowCarbSwaps && LOW_CARB_SWAPS.test(hay)) return false
    if (allergyList.length && allergyConflicts(r.ingredients ?? [], [{ name: '', allergies: allergyList }], r.name).length) return false
    return true
  })
  // Core only (Sarah, Nov 14 2026: "core only for now" — no "try something new" picks until more families order).
  // Weeks come from the core dinners alone. Only when the core can't fill the request for this family's filters
  // (vegan, halal, keto…) does the wider library top it up, and those fill only the shortfall, after every core
  // dinner. The core is already everyday food, so chance counts more inside it — otherwise the same few core
  // dinners go to everyone.
  const core = await coreRecipeIds(supabase)
  const isCore = (r: Lite) => core.has(String(r.id))
  const corePool = core.size ? pool.filter(isCore) : pool
  // Callers ask for spares beyond the week (limit is often the week + 16), so core is enough at 12 (a full
  // pick-your-week list); below that the wider library joins, ranked after every core dinner.
  const usePool = opts.coreOnly || !(core.size && corePool.length < Math.min(opts.limit, 12)) ? corePool : pool
  const base = usePool.map((r) => {
    const inCore = !core.size || isCore(r)
    return {
      r,
      score: Math.random() * (inCore ? 2.5 : 1) + (opts.ignoreKept ? 0 : Math.min(r.kept_count ?? 0, 5) * 0.3) - Math.min(r.skipped_count ?? 0, 5) * 0.15 + (r.image_url ? 0.4 : 0)
        + (inCore ? CORE_BONUS * 10 : everydayBonus(r, cuisines.length > 0)) + (opts.boost ? opts.boost(r) : 0),
    }
  })
  const scored = base.sort((a, b) => b.score - a.score)
  // One dinner per main protein first; repeat proteins only if the pool runs short.
  const spread: Lite[] = []
  const usedProteins = new Set<string>()
  for (const { r } of scored) {
    const p = (r.protein ?? '').toLowerCase()
    if (p && usedProteins.has(p)) continue
    spread.push(r)
    if (p) usedProteins.add(p)
  }
  for (const { r } of scored) if (!spread.includes(r)) spread.push(r)
  // Every core dinner before any library top-up (stable sort keeps the order inside each group).
  if (core.size) spread.sort((a, b) => Number(isCore(b)) - Number(isCore(a)))
  // With a weekly mix, fill each group's count from that order (spares come from groups in the mix).
  const chosen: Lite[] = quota
    ? pickByQuota(spread, opts.limit, quota, (r) => proteinGroup(r.protein, r.name))
    : spread.slice(0, opts.limit)
  if (!chosen.length) return []
  const { data: full } = await supabase.from('recipes').select('*').in('id', chosen.map((c) => c.id))
  const byId = new Map(((full ?? []) as RecipeRow[]).map((r) => [r.id, r]))
  return chosen.map((c) => byId.get(c.id)).filter((r): r is RecipeRow => !!r)
}

/** Daily: give library recipes that were stored without a photo one (Unsplash, once). */
export async function backfillImages(supabase: SupabaseClient, limit = 40): Promise<number> {
  const { data } = await supabase.from('recipes').select('id, name').is('image_url', null).order('times_planned', { ascending: false }).limit(limit)
  let n = 0
  for (const r of data ?? []) {
    const img = await fetchUnsplash(r.name)
    if (!img) continue
    await supabase.from('recipes').update({ image_url: img.url, image_credit: img.credit }).eq('id', r.id)
    n++
  }
  return n
}

/**
 * Take `count` dinners from `pool` (in preference order) that fit the weekly budget:
 * while over budget, swap the priciest chosen dinner for the cheapest unused one.
 */
export function fitBudget(pool: Meal[], count: number, budget: number, ok?: (m: Meal, rest: Meal[]) => boolean): Meal[] {
  const cost = (m: Meal) => Number(m.estimatedCost) || 0
  const group = (m: Meal) => proteinGroup(m.protein ?? null, m.name)
  const chosen = pool.slice(0, count)
  const spares = pool.slice(count).sort((a, b) => cost(a) - cost(b))
  let total = chosen.reduce((s, m) => s + cost(m), 0)
  // Nov 10 2026: swaps keep the family's proteins and the variety rules (same protein first, then any that keeps
  // the week varied, only then simply the cheapest).
  while (total > budget && spares.length) {
    const i = chosen.reduce((best, m, idx) => (cost(m) > cost(chosen[best]) ? idx : best), 0)
    const rest = chosen.filter((_, j) => j !== i)
    const cheaper = spares.filter((s) => cost(s) < cost(chosen[i]))
    if (!cheaper.length) break
    const varied = ok ? cheaper.filter((s) => ok(s, rest)) : cheaper
    // Never break the variety rules to save money (Nov 11 2026: four soups in one week); a little over budget is better.
    const swapIn = varied.find((s) => group(s) === group(chosen[i])) ?? varied[0] ?? (ok ? null : cheaper[0])
    if (!swapIn) break
    spares.splice(spares.indexOf(swapIn), 1)
    total += cost(swapIn) - cost(chosen[i])
    chosen[i] = swapIn
  }
  return chosen
}
