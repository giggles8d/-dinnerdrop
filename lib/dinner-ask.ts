/**
 * The 7 PM "what was dinner tonight?" text (care fix, Dec 17 2026). A reply that says dinner was skipped —
 * "Skipped dinner. Had a party. Still need to make the Mongolian beef" — used to be read as a recipe to save, and the
 * family got "I couldn't tell what dinner that is". Now a skip is a skip, and if the reply names a dinner that is
 * still on the week, the answer says so. Client-safe, no AI.
 */
import type { Meal } from '@/types'

// Bare "no" / "nothing" count only as the whole message ("Nothing fancy, just spaghetti" is a dinner).
const BARE_NO_RE = /^(?:no|nope|nah|none|nothing|n\/a)(?:[\s.!,]+(?:tonight|today|really|much|thanks|thank you|dinner|sorry))*[\s.!,]*$/i
const SKIP_RE =
  /^(?:(?:we|i|they)\s+)?(?:skip(?:ped)?(?:\s+(?:it|dinner|tonight))?|leftovers?|takeout|take ?out|pizza delivery|ate out|went out|were out|didn'?t (?:cook|make|have|eat)|did not (?:cook|make|have|eat)|no dinner|not tonight|nothing tonight|had a party|ordered(?: in| out| pizza| food)?|cereal|snacks?)\b/i

/** True when a reply to "what was dinner tonight?" says there was no dinner to save. */
export function dinnerSkipped(body: string): boolean {
  const t = body.trim()
  return BARE_NO_RE.test(t) || SKIP_RE.test(t)
}

// Words that name a dish only in combination (so "rice" alone never matches a dinner).
const GENERIC = new Set(['with', 'and', 'the', 'style', 'easy', 'quick', 'sheet', 'pan', 'baked', 'creamy', 'crispy', 'roasted', 'grilled', 'garlic', 'lemon', 'honey', 'rice', 'pasta', 'sauce', 'salad', 'bowl', 'bowls', 'skillet', 'dinner', 'night', 'beans', 'green', 'potatoes', 'simple', 'classic', 'homemade', 'family', 'instant'])

function words(s: string): string[] {
  return s.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !GENERIC.has(w))
}

/** The planned dinner a reply mentions by name ("still need to make the Mongolian beef"), if any. */
export function mentionedDinner(body: string, meals: Pick<Meal, 'name' | 'day'>[]): Pick<Meal, 'name' | 'day'> | undefined {
  const said = new Set(words(body))
  if (!said.size) return undefined
  let best: { meal: Pick<Meal, 'name' | 'day'>; hits: string[] } | null = null
  for (const meal of meals) {
    const hits = Array.from(new Set(words(meal.name))).filter((w) => said.has(w))
    if (!hits.length) continue
    if (!best || hits.length > best.hits.length) best = { meal, hits }
  }
  if (!best) return undefined
  // Two name words, or one distinctive long word ("mongolian", "stroganoff", "carbonara").
  if (best.hits.length >= 2 || best.hits.some((w) => w.length >= 8)) return best.meal
  return undefined
}

/** The reply to a skipped dinner: short, and it keeps a still-planned dinner on the week in writing. */
export function skipReply(body: string, meals: Pick<Meal, 'name' | 'day'>[]): string {
  const still = mentionedDinner(body, meals)
  if (!still) return 'No problem. 👍'
  return `No problem. 👍 ${still.name} is still on your week${still.day ? ` (${still.day})` : ''} — make it whenever works.`
}

/** When a dinner-ask reply didn't read as a recipe, don't scold; say what to send if they did cook. */
export const DINNER_ASK_UNREAD = `No problem. 👍 If you did cook something, text it the way you'd say it (like "chicken and rice") and I'll save it.`
