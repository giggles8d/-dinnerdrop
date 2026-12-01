/**
 * Server-side checks for the profile fields a family types in (Sarah, Nov 30 2026 security fix: someone sent
 * weekly_budget "notanint"). The database refuses the same bad shapes (migration 044 CHECK constraints); these
 * helpers clean values that only pass through a request (e.g. into an AI prompt) and never reach the database.
 * Each returns the fallback when the value is missing or malformed.
 */
const BUDGET = /^\$\d{1,4}\+?$/

export function cleanBudget(raw: unknown, fallback = '$150'): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  return BUDGET.test(s) ? s : BUDGET.test(fallback) ? fallback : '$150'
}

function int(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,4}$/.test(raw.trim()) ? Number(raw) : NaN
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback
}

export const cleanFamilySize = (raw: unknown, fallback = 4) => int(raw, 1, 20, fallback)
export const cleanCookTime = (raw: unknown, fallback = 30) => int(raw, 5, 240, fallback)

/** Short free text (cuisine, a name): no control characters, capped length. */
export function cleanText(raw: unknown, max: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max)
  return s || fallback
}

export function cleanDiets(raw: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(raw)) return fallback
  return raw.filter((d): d is string => typeof d === 'string').map((d) => cleanText(d, 60)).filter(Boolean).slice(0, 30)
}
