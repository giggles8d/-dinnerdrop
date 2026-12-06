// Checks for lib/vote-open.ts (care, Dec 6 2026). Run: npx tsx scripts/vote-open.test.ts
import assert from 'node:assert/strict'
import { voteCoversWeek, voteOpenForWeek } from '../lib/vote-open'
import type { SupabaseClient } from '@supabase/supabase-js'

// Sarah's house, Dec 6: plan 12/07, Saturday vote for 12/07 still open at 10:00 → hold the shop reminder.
assert.equal(voteCoversWeek([{ week_start: '2026-12-07' }], '2026-12-07'), true, 'same week')
// Nov 28: shop-day text for the 11/23 week while the 11/30 vote was open → hold it too.
assert.equal(voteCoversWeek([{ week_start: '2026-11-30' }], '2026-11-23'), true, 'later week')
// A leftover round for a past week says nothing about this week's list.
assert.equal(voteCoversWeek([{ week_start: '2026-11-16' }], '2026-11-23'), false, 'older week')
assert.equal(voteCoversWeek([], '2026-12-07'), false, 'no open round')
assert.equal(voteCoversWeek(null, '2026-12-07'), false, 'null rounds')
assert.equal(voteCoversWeek([{ week_start: '2026-12-07' }], null), false, 'no plan week')
assert.equal(voteCoversWeek([{ week_start: null }], '2026-12-07'), false, 'round without a week')

// A fake admin client: records the query and answers with the given rows / error.
function fakeAdmin(rows: Array<{ week_start: string }> | null, error: { message: string } | null = null) {
  const calls: Record<string, unknown>[] = []
  const chain: Record<string, unknown> = {}
  const q = (name: string) => (...args: unknown[]) => { calls.push({ [name]: args }); return chain }
  for (const m of ['select', 'eq', 'limit']) chain[m] = q(m)
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error })
  const admin = { from: (table: string) => { calls.push({ from: table }); return chain } }
  return { admin: admin as unknown as SupabaseClient, calls }
}

void (async () => {
  const a = fakeAdmin([{ week_start: '2026-12-07' }])
  assert.equal(await voteOpenForWeek(a.admin, 'hh-1', '2026-12-07'), true, 'open round found')
  assert.deepEqual(a.calls[0], { from: 'vote_rounds' })
  assert.ok(a.calls.some((c) => JSON.stringify(c) === JSON.stringify({ eq: ['status', 'open'] })), 'only open rounds')
  assert.ok(a.calls.some((c) => JSON.stringify(c) === JSON.stringify({ eq: ['household_id', 'hh-1'] })), 'this household')

  const b = fakeAdmin([])
  assert.equal(await voteOpenForWeek(b.admin, 'hh-1', '2026-12-07'), false, 'no open round')

  const c = fakeAdmin(null)
  assert.equal(await voteOpenForWeek(c.admin, null, '2026-12-07'), false, 'no household: nothing to check')
  assert.equal(c.calls.length, 0, 'no query without a household')

  const d = fakeAdmin(null, { message: 'boom' })
  assert.equal(await voteOpenForWeek(d.admin, 'hh-1', '2026-12-07'), true, 'a failed read holds the text')
  console.log('vote-open: all 12 checks passed')
})()
