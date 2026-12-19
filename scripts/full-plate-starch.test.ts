// Full plate: pasta shapes the STARCH matcher missed got a pointless rice / potato side added to the week and the list
// (care run Dec 19 2026: Cheesy Baked Ravioli came out "+ Steamed rice"). Run: npx tsx scripts/full-plate-starch.test.ts
import { completePlates } from '../lib/full-plate'
import type { Meal } from '../types'

let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }
const meal = (name: string, ings: string[]): Meal => ({
  day: 'Monday', name, cookTime: 20, prepTime: 10, servings: 4, estimatedCost: 12, steps: [], tags: [],
  ingredients: ings.map((n) => ({ name: n, quantity: '1', unit: 'count', category: 'Pantry & Dry Goods' as const })),
})
const sideOf = (m: Meal) => m.side?.name ?? null

// A pasta dinner that already has its vegetable gets no side at all.
eq('ravioli', sideOf(completePlates([meal('Cheesy Baked Ravioli', ['frozen cheese ravioli', 'marinara sauce', 'shredded mozzarella', 'bagged Caesar salad kit'])], { dietaryNeeds: [] })[0]), null)
eq('rotini', sideOf(completePlates([meal('Creamy Parmesan Tuna Rotini', ['canned tuna', 'rotini pasta', 'frozen peas', 'heavy cream'])], { dietaryNeeds: [] })[0]), null)
eq('tortellini', sideOf(completePlates([meal('Tortellini with Broccoli', ['cheese tortellini', 'broccoli florets', 'butter'])], { dietaryNeeds: [] })[0]), null)
eq('fettuccine', sideOf(completePlates([meal('Chicken Fettuccine', ['fettuccine', 'chicken breast', 'spinach'])], { dietaryNeeds: [] })[0]), null)
// A pasta dinner with no vegetable still gets a vegetable side, never a starch.
const alfredo = completePlates([meal('Fettuccine Alfredo', ['fettuccine', 'butter', 'half-and-half', 'parmesan'])], { dietaryNeeds: [] })[0]
eq('alfredo gets a veg side', !!alfredo.side && !/rice|potato|bread|rolls/i.test(alfredo.side.name), true)
// Control: a meat-and-vegetable dinner still gets its starch side.
const chops = completePlates([meal('Garlic Butter Pork Chops with Green Beans', ['pork chops', 'green beans', 'butter'])], { dietaryNeeds: [] })[0]
eq('pork chops get a starch', !!chops.side && /rice|potato|bread|rolls|mash/i.test(chops.side.name), true)

if (fail) { console.log(`${fail} failing`); process.exit(1) }
console.log('ok')
