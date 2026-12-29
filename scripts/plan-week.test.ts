// A plan made on Saturday or Sunday is for the coming week (Dec 27 2026: 20 Sunday sign-ups got the week that had
// just ended and saw "Your plan is from last week" on Monday). Run: npx tsx scripts/plan-week.test.ts
import { planWeekFor, localNow, mondayOf } from '../lib/plan'
import { planWeekISO, mondayISO } from '../lib/repeat-plan'
let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }

// Server side (lib/first-plan firstWeekStart): weekday where the family lives + UTC instant.
const tz = 'America/Chicago'
const at = (iso: string) => new Date(iso)
const srv = (iso: string) => planWeekFor(at(iso), localNow(tz, at(iso)).weekday)
eq('Sun 8:36 PM CT (Mon 02:36 UTC) → coming Monday', srv('2026-12-28T02:36:01Z'), '2026-12-28')
eq('Sun 6:15 AM CT → coming Monday, not the one that passed', srv('2026-12-27T12:15:43Z'), '2026-12-28')
eq('Sat 11:30 PM CT → coming Monday', srv('2026-12-27T05:30:00Z'), '2026-12-28')
eq('Sat noon CT → coming Monday', srv('2026-12-26T18:00:00Z'), '2026-12-28')
eq('Mon 9 PM CT (Tue 03:00 UTC) → this week', srv('2026-12-29T03:00:00Z'), '2026-12-28')
eq('Fri afternoon → this week', srv('2026-12-25T20:00:00Z'), '2026-12-21')
eq('weekday path unchanged', srv('2026-12-23T15:00:00Z'), mondayOf(at('2026-12-23T15:00:00Z')))

// Browser side (dashboard confirmPlan / repeat last week): local clock.
const local = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h)
eq('local Sun evening → coming Monday', planWeekISO(local(2026, 12, 27, 21)), '2026-12-28')
eq('local Sat → coming Monday', planWeekISO(local(2026, 12, 26, 9)), '2026-12-28')
eq('local Mon → this week', planWeekISO(local(2026, 12, 28, 8)), '2026-12-28')
eq('local Fri → this week', planWeekISO(local(2026, 12, 25, 18)), '2026-12-21')
eq('local Thu = mondayISO', planWeekISO(local(2026, 12, 24)), mondayISO(local(2026, 12, 24)))
eq('year end Sun → Jan 4', planWeekISO(local(2027, 1, 3, 20)), '2027-01-04')

console.log(fail ? `${fail} failing` : 'ok')
process.exit(fail ? 1 : 0)
