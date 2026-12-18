// Run: npx tsx --tsconfig tsconfig.json scripts/dinner-ask.test.ts
import { dinnerSkipped, mentionedDinner, skipReply } from '../lib/dinner-ask'
let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }

// wildthings, Dec 16 9:50 PM: read as a recipe to save on main.
const mom = 'Skipped dinner. Had a party. Still need to make the Mongolian beef'
eq('skipped dinner', dinnerSkipped(mom), true)
for (const s of ['No', 'nope', 'Skip', 'we skipped', 'Skipped it', "Didn't cook tonight", 'did not make dinner', 'No dinner', 'Leftovers', 'Takeout', 'take out', 'We went out', 'Ate out', 'Had a party', 'Ordered pizza', 'Not tonight', 'Cereal lol']) eq(`skip: ${s}`, dinnerSkipped(s), true)
// Real dinners still save.
for (const s of ['Salad with grilled chicken', 'kielbasa and pierogies with onions', 'Tacos', 'Nothing fancy, just spaghetti', 'Outback steak at home', 'Party sub sandwiches']) eq(`not skip: ${s}`, dinnerSkipped(s), false)

const meals = [
  { day: 'Tuesday', name: 'Mongolian Beef with Rice' },
  { day: 'Wednesday', name: 'Baked Chicken Parmesan with Garlic Green Beans' },
  { day: 'Thursday', name: 'Honey Garlic Pork Chops with Rice' },
]
eq('mentions mongolian beef', mentionedDinner(mom, meals)?.name, 'Mongolian Beef with Rice')
eq('mentions chicken parm', mentionedDinner('skipped, doing the chicken parmesan tomorrow', meals)?.name, 'Baked Chicken Parmesan with Garlic Green Beans')
eq('rice alone is nothing', mentionedDinner('we had rice', meals), undefined)
eq('no mention', mentionedDinner('Had a party', meals), undefined)
eq('reply keeps it', skipReply(mom, meals), 'No problem. 👍 Mongolian Beef with Rice is still on your week (Tuesday) — make it whenever works.')
eq('plain reply', skipReply('No', meals), 'No problem. 👍')

if (fail) { console.log(`${fail} failing`); process.exit(1) }
console.log('dinner-ask: all good')
