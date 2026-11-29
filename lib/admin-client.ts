import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Service-role Supabase client whose every request bypasses Next's fetch cache.
 *
 * Nov 29 2026: the Sunday cron re-planned 81 families whose week was already built on Saturday, and every vote
 * that closed inserted a second meal_plans row instead of updating the Saturday one. Both read "is there a plan for
 * this week yet?" through fetch() and got Saturday's cached "no" (the same stale-read bug behind the wrong
 * "tonight" texts, fix/care-2026-11-23-pm). The route-level `fetchCache = 'force-no-store'` is the first guard;
 * this client is the second: `cache: 'no-store'` on each request works whatever the route segment config says,
 * so a plan or vote read in a cron can never come back from the cache.
 */
export function adminClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
  })
}
