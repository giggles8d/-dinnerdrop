/**
 * Won't-eats as words to look for in a recipe. Setup saves them the way the quiz shows them ("Bell peppers",
 * "Onions", "Spicy food"); recipes list ingredients one at a time ("green bell pepper", "sweet onion"). A plain
 * substring check never matches the plural against the singular, so until Dec 2 2026 a family whose four members
 * all won't eat bell peppers got a vote with five pepper dinners on it (lib/recipe-library excludeWords).
 */

/** Won't-eats that a single word can't catch (Nov 11 2026: a mom who won't eat spicy food got Blackened Cod). */
export const DISLIKE_PATTERNS: Record<string, RegExp> = {
  'bell pepper': /\b(bell )?peppers?\b(?!oni)/,
  spicy: /\b(spicy|blackened|cajun|buffalo|chipotle|jalape[nñ]os?|habaneros?|serranos?|sriracha|hot sauce|nashville hot|diablo|arrabbiata|jerk|harissa|gochujang|chili crisp|red pepper flakes|crushed red pepper|cayenne)\b/,
  seafood: /\b(seafood|fish|salmon|tilapia|cod|shrimp|prawns?|tuna|crab|clams?|scallops?|mussels?|lobster|halibut|mahi|catfish|haddock|oysters?|anchov(y|ies)|sardines?|trout|pollock)\b/,
}

/** A setup "won't eat" as a word to look for: "Bell peppers" → "bell pepper", "Spicy food" → "spicy". Too-broad ones
 * ("Anything mixed together") are skipped. */
export function dislikeWord(raw: string): string | null {
  const w = String(raw ?? '').toLowerCase().trim()
  if (!w || /anything|mixed/.test(w)) return null
  if (/spicy/.test(w)) return 'spicy'
  const base = w.replace(/\s+food$/, '').replace(/(es|s)$/, (m) => (w.endsWith('tomatoes') || w.endsWith('potatoes') ? '' : m === 's' ? '' : 'e')).trim()
  const fixed: Record<string, string> = { 'bell pepper': 'bell pepper', tomato: 'tomato', potato: 'potato', mushroom: 'mushroom', onion: 'onion', bean: 'bean', olive: 'olive', avocado: 'avocado', eggplant: 'eggplant', cilantro: 'cilantro', seafood: 'seafood' }
  return fixed[base] ?? (base.length >= 3 ? base : null)
}

/** Seasonings that read like a won't-eat but aren't one: "black pepper" is not a bell pepper, "onion powder" is not an onion. */
const SEASONING = /\b(black|white|lemon|cracked) pepper\b|\bpepper ?jack\b|\bpeppercorns?\b|\bonion (powder|salt)\b/g

/** Hot peppers are the "spicy" pattern's business, not a bell pepper's. */
const HOT_PEPPERS = /\b(red pepper flakes|crushed red pepper|chili peppers?|cayenne pepper|jalape[nñ]o peppers?|serrano peppers?|habanero peppers?)\b/g

function regexFor(w: string): RegExp {
  return DISLIKE_PATTERNS[w] ?? new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(es|s)?\\b`)
}

/** The won't-eats (as setup saved them) that `text` (a recipe name, or its ingredient names joined) contains. */
export function dislikeHits(dislikes: string[], text: string): string[] {
  const t = text.toLowerCase().replace(SEASONING, ' ')
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of dislikes) {
    const w = dislikeWord(raw)
    if (!w || seen.has(w)) continue
    seen.add(w)
    if (regexFor(w).test(w === 'bell pepper' ? t.replace(HOT_PEPPERS, ' ') : t)) out.push(raw)
  }
  return out
}
