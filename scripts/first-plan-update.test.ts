// A texted starter week replaced by setup: the family gets the new numbers (Dec 24 2026). Run: npx tsx scripts/first-plan-update.test.ts
import { textedDinnerNames, weekTextIsStale } from '../lib/texting-setup'
import type { Meal } from '../types'
let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }
const texted = `DinnerDrop: your week is ready 🍽️
1. Mon: Pasta Primavera
2. Tue: Chicken Lo Mein
3. Wed: Smoky Drumstick Sheet Pan with Roasted Summer Squash
4. Thu: Sheet Pan Chicken Sausage and Veggies
5. Fri: Kielbasa and Potato Skillet

Don't love one? Reply SWAP + its number (like SWAP 2) and I'll change it.
Need something? Text ADD milk and it goes on your list.
Your list, no sign-in: https://www.dinnerdrop.app/list?u=x&s=y · STOP to opt out`
eq('names', textedDinnerNames(texted), ['Pasta Primavera', 'Chicken Lo Mein', 'Smoky Drumstick Sheet Pan with Roasted Summer Squash', 'Sheet Pan Chicken Sausage and Veggies', 'Kielbasa and Potato Skillet'])
// No day prefix (older texts) still parses.
eq('no day', textedDinnerNames('1. Tacos\n2. Soup'), ['Tacos', 'Soup'])
const m = (name: string, day: string) => ({ name, day } as unknown as Meal)
const starter = [m('Pasta Primavera', 'Monday'), m('Chicken Lo Mein', 'Tuesday'), m('Smoky Drumstick Sheet Pan with Roasted Summer Squash', 'Wednesday'), m('Sheet Pan Chicken Sausage and Veggies', 'Thursday'), m('Kielbasa and Potato Skillet', 'Friday')]
const rebuilt = [m('Loaded Broccoli Cheddar Baked Potatoes', 'Monday'), m('Smoked Sausage Queso Pasta', 'Tuesday'), m('Honey Garlic Pork Chops with Rice', 'Wednesday'), m('Baked Chicken Cordon Bleu', 'Thursday'), m('Beef Stroganoff over Egg Noodles', 'Friday')]
eq('same week → not stale', weekTextIsStale(texted, starter), false)
eq('rebuilt week → stale', weekTextIsStale(texted, rebuilt), true)
eq('one dinner swapped → stale', weekTextIsStale(texted, [...starter.slice(0, 4), m('Beef Stroganoff over Egg Noodles', 'Friday')]), true)
eq('empty text → not stale', weekTextIsStale('', rebuilt), false)
eq('no meals → not stale', weekTextIsStale(texted, []), false)
console.log(fail ? `${fail} failed` : 'all passed')
process.exit(fail ? 1 : 0)
