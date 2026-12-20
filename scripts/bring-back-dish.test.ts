// "Put the Mongolian beef back on my menu next week" is a dinner idea for a coming week, saved for the next vote —
// not a free-text answer that promises to add it (wildthings, Dec 20 2026 9:25 AM).
// Run: npx tsx --tsconfig tsconfig.json scripts/bring-back-dish.test.ts
import { bringBackDish, parseInbound } from '../lib/texting'
let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }

// The Dec 20 text, and the shapes families use for the same thing.
eq('mom', bringBackDish('Put the Mongolian beef back on my menu next week'), 'Mongolian beef')
eq('mom parsed', parseInbound('Put the Mongolian beef back on my menu next week'), { kind: 'suggest', items: ['Mongolian beef'] })
eq('bring back the', bringBackDish('bring back the chicken parm'), 'chicken parm')
eq('bring back please', bringBackDish('Bring back the steak tips please!'), 'steak tips')
eq('put back bare', bringBackDish('put tacos back'), 'tacos')
eq('put back rotation', bringBackDish('Can you put the honey garlic pork chops back in our rotation soon?'), 'honey garlic pork chops')
eq('have again', bringBackDish('can we have spaghetti and meatballs again next week'), 'spaghetti and meatballs')
eq('want again', bringBackDish('I want the Mongolian beef again'), 'Mongolian beef')
eq("we'd love again", bringBackDish("We'd love to have the sliders again soon"), 'sliders')

// Not a dinner idea: numbers stay with AGAIN, groceries stay with the list, vague words stay with the AI step.
eq('number', bringBackDish('bring back 2'), null)
eq('numbers parsed', parseInbound('BRING BACK 2'), { kind: 'again', numbers: [2] })
eq('grocery list', bringBackDish('put the milk back on the list'), null)
eq('grocery list parsed kind', parseInbound('put the milk back on the list').kind !== 'suggest', true)
eq('cart', bringBackDish('put my cart back'), null)
eq('vague it', bringBackDish('put it back'), null)
eq('vague that again', bringBackDish('can we have that again'), null)
eq('unrelated', bringBackDish('Thanks, see you next week'), null)
eq('unrelated 2', bringBackDish('I want to go back to 3 dinners a week'), null)

if (fail) { console.log(`${fail} failing`); process.exit(1) }
console.log('bring-back-dish: all good')
