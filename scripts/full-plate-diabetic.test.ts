// Dec 12 2026: a Diabetic-friendly family gets a second vegetable, not garlic bread or rice, when a dinner has no starch.
// Run: npx tsx scripts/full-plate-diabetic.test.ts
import { completePlates } from '../lib/full-plate'
import type { Meal } from '../types'

let fail = 0
const check = (name: string, ok: boolean, info?: unknown) => { if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(info)) } }

const meal = (name: string, ingredients: string[]): Meal => ({
  day: 'Monday', name, cookTime: 20, prepTime: 10, servings: 2, estimatedCost: 10,
  ingredients: ingredients.map((n) => ({ name: n, quantity: '1', unit: '', category: 'Produce' as const })), steps: [],
})
const STARCHY = /bread|rice|potato|rolls|pita|naan/i

// 1) Chicken thighs + Brussels sprouts (vegetable, no starch): diabetic -> a second vegetable, never bread/rice.
const thighs = meal('Garlic Herb Chicken Thighs with Roasted Brussels Sprouts and Bacon', ['boneless chicken thighs', 'Brussels sprouts', 'bacon', 'garlic'])
const [d1] = completePlates([thighs], { dietaryNeeds: ['Diabetic-friendly'] })
// (name + ingredients already count as two vegetables, so no side is added at all; the point is that no bread/rice is.)
check('diabetic: no starch side', !d1.side || !STARCHY.test(`${d1.side.name} ${d1.side.items.map((i) => i.name).join(' ')}`), d1.side)
// Same dinner for a family with no diet keeps the starch side (unchanged behaviour).
const [n1] = completePlates([thighs], { dietaryNeeds: [] })
check('no diet: starch side', !!n1.side && STARCHY.test(`${n1.side.name} ${n1.side.items.map((i) => i.name).join(' ')}`), n1.side)

// 2) Philly steak skillet (peppers + mushrooms, no starch): diabetic -> second vegetable instead of steamed rice.
const philly = meal('Philly Steak Skillet Bake', ['ribeye steak', 'white mushrooms', 'bell peppers', 'yellow onion', 'mozzarella cheese'])
const [d2] = completePlates([philly], { dietaryNeeds: ['Diabetic-friendly'] })
check('diabetic philly: no rice', !d2.side || !STARCHY.test(`${d2.side.name} ${d2.side.items.map((i) => i.name).join(' ')}`), d2.side)

// 3) Steak tips with roasted potatoes (starch in the dish): the potatoes stay, a vegetable is added.
const tips = meal('Grilled Steak Tips with Herb Butter and Roasted Potatoes', ['sirloin steak tips', 'baby potatoes', 'butter', 'rosemary'])
const [d3] = completePlates([tips], { dietaryNeeds: ['Diabetic-friendly'] })
check('diabetic tips: vegetable side added', !!d3.side && /broccoli|green beans|carrots|salad|corn/i.test(d3.side.name), d3.side)
check('diabetic tips: potatoes untouched', d3.ingredients.some((i) => /potato/i.test(i.name)), d3.ingredients)

// 4) Lower-case / spaced variants of the diet label behave the same.
for (const label of ['diabetic', 'Diabetic friendly', 'Low-carb', 'Keto']) {
  const [d] = completePlates([thighs], { dietaryNeeds: [label] })
  check(`label ${label}: no starch`, !d.side || !STARCHY.test(`${d.side.name} ${d.side.items.map((i) => i.name).join(' ')}`), d.side)
}

if (fail) { console.log(`${fail} failing`); process.exit(1) }
console.log('full-plate diabetic: all passed')
