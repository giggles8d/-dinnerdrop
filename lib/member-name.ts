/**
 * Member names from the walkthrough (Dec 20 2026 care review): the second person's box says "Person 2 (optional)",
 * and 9 two-person families since Nov 14 typed a number there instead of a name — "1", "2", "4", "8", or their own
 * phone number ("9153017255"). Those rows then show up as a family member called "1", get their own no-list and,
 * when a phone was typed next to them, the opt-in text ("Gail's family wants to text you…") goes to a member named "1".
 * A string that is only digits, spaces and phone punctuation is not a name; it is dropped (treated as blank) on both
 * sides, and the walkthrough says so inline. Client-safe, no AI.
 */

/** True when the text is a usable first name: has at least one letter. "1", "4", "915-301-7255", "" are not. */
export function looksLikeName(raw: string | null | undefined): boolean {
  const s = String(raw ?? '').trim()
  if (!s) return false
  // Any letter, Latin accents included (no `u` flag: the project targets es5 for tsc).
  return /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0590-\u06FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(s)
}

/** The name to save: the trimmed text when it looks like a name, otherwise '' (so the person is skipped like a blank row). */
export function cleanMemberName(raw: string | null | undefined, max = 40): string {
  const s = String(raw ?? '').trim().slice(0, max)
  return looksLikeName(s) ? s : ''
}

/** Inline hint for the walkthrough when someone typed digits where a name goes; null when there is nothing to say. */
export function memberNameHint(raw: string): string | null {
  const s = raw.trim()
  if (!s || looksLikeName(s)) return null
  const digits = s.replace(/\D/g, '')
  if (digits.length >= 7) return 'That looks like a phone number — a first name goes here. Phone numbers come on the texting step.'
  return 'A first name goes here (like “Sam”), or leave it blank — the count above is already right.'
}
