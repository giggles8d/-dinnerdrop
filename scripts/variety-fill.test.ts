// Jan 1 2027: a gluten-free family's 11-dinner vote carried 4 taco dinners (cap 2) because a protein group's share was
// filled from a pool that had only tacos left, and the relaxed fill took them in pool order. Run: npx tsx scripts/variety-fill.test.ts
import { pickWithOverlap } from '../lib/overlap'
import { pickVaried, varietyLimits, varietyOk } from '../lib/variety'
import type { Meal } from '../types'

let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }
const meal = (name: string, protein: string, cuisine = 'American'): Meal => ({ id: name, name, protein, cuisine, ingredients: [], day: '', cookTime: 30 } as unknown as Meal)

const lim = varietyLimits(11)
const ok = (m: Meal, chosen: Meal[]) => varietyOk(m, chosen, lim)
const chicken = [meal('Grilled Chicken Street Tacos', 'chicken', 'Mexican'), meal('Oven-Crisp Chicken Tacos', 'chicken', 'Mexican'), meal('Sweet Cajun Chicken Bites with Rice', 'chicken')]
const turkey = [meal('Turkey Chili', 'turkey'), meal('Turkey Taco Rice Bowls', 'turkey', 'Mexican'), meal('Spiced Ground Turkey Taco Skillet with Peppers', 'turkey', 'Mexican')]

// 1) Strict group fill stops at the taco cap instead of forcing a third and fourth taco from the same group.
const c = pickWithOverlap(chicken, 3, [], ok)
eq('chicken share', c.map((m) => m.name).sort(), chicken.map((m) => m.name).sort())
const tLoose = pickWithOverlap(turkey, 3, c, ok)
eq('loose turkey forces tacos', tLoose.length, 3)
const tStrict = pickWithOverlap(turkey, 3, c, ok, true)
eq('strict turkey stops', tStrict.map((m) => m.name), ['Turkey Chili'])

// 2) The relaxed fill in pickVaried takes plain dinners before taco/Mexican ones.
const pool = [meal('Beef Tacos', 'beef', 'Mexican'), meal('Chicken Quesadillas', 'chicken', 'Mexican'), meal('Shrimp Fajitas', 'fish', 'Mexican'), meal('Pork Chops with Applesauce', 'pork'), meal('Steak Bites and Potatoes', 'beef')]
const five = pickVaried(pool, 5, [], varietyLimits(5))
eq('5-week: one taco, plain first', five.map((m) => m.name), ['Beef Tacos', 'Pork Chops with Applesauce', 'Steak Bites and Potatoes', 'Chicken Quesadillas', 'Shrimp Fajitas'])
const four = pickVaried(pool, 3, [], varietyLimits(5))
eq('3 of 5: no second taco while a plain one is left', four.filter((m) => /taco|quesadilla|fajita/i.test(m.name)).length, 1)

// 3) Nothing else left: the cap still relaxes rather than leaving the week short.
const onlyTacos = pickVaried(pool.slice(0, 3), 3, [], varietyLimits(5))
eq('all tacos still fills', onlyTacos.length, 3)

console.log(fail ? `${fail} failed` : 'ok')
process.exit(fail ? 1 : 0)
