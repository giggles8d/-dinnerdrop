// npx tsx scripts/fresh-first.test.ts — last week's dinners go to the back of a ballot / option list (lib/variety freshFirst).
import { freshFirst } from '../lib/variety'
let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }
const m = (name: string) => ({ name })
const names = (xs: { name: string }[]) => xs.map((x) => x.name)

// Dec 26 2026, freshpurpleitaly45: the library ran short, the ballot was [Parm, Alfredo, Stroganoff, Potatoes, Salmon, Soup, Ramen, ...]
// and last week's week was Salmon, Soup, Potatoes, Parm — the first 4 candidates with no votes = the same week again.
const ballot = ['Baked Chicken Parmesan', 'Shortcut Chicken Broccoli Alfredo', 'Beef Stroganoff over Egg Noodles', 'Loaded Broccoli Cheddar Baked Potatoes', 'Honey Garlic Salmon Bites', 'Black Bean Salsa Soup', 'Quick Chicken Ramen', 'Beef and Broccoli Stir-Fry'].map(m)
const lastWeek = ['Honey Garlic Salmon Bites', 'Black Bean Salsa Soup', 'Loaded Broccoli Cheddar Baked Potatoes', 'Baked Chicken Parmesan']
eq('fresh first', names(freshFirst(ballot, lastWeek)), ['Shortcut Chicken Broccoli Alfredo', 'Beef Stroganoff over Egg Noodles', 'Quick Chicken Ramen', 'Beef and Broccoli Stir-Fry', 'Baked Chicken Parmesan', 'Loaded Broccoli Cheddar Baked Potatoes', 'Honey Garlic Salmon Bites', 'Black Bean Salsa Soup'])
// The first 4 (no-vote default) are now all new.
eq('top 4 new', names(freshFirst(ballot, lastWeek)).slice(0, 4).some((n) => lastWeek.includes(n)), false)
// Names match the way the library normalizes them (case, punctuation).
eq('normalized', names(freshFirst([m('Chicken Parmesan!'), m('Tacos')], ['chicken  parmesan'])), ['Tacos', 'Chicken Parmesan!'])
// Bring-backs (the first `keep`) never move, even if they were last week's.
eq('keep head', names(freshFirst([m('Tacos'), m('Soup'), m('Pizza')], ['Tacos', 'Soup'], 1)), ['Tacos', 'Pizza', 'Soup'])
// Nothing from last week, or an empty last week: untouched.
eq('no overlap', names(freshFirst(ballot.slice(0, 3), ['Pizza'])), names(ballot.slice(0, 3)))
eq('empty last', names(freshFirst(ballot, [])), names(ballot))
eq('all last week', names(freshFirst([m('A'), m('B')], ['A', 'B'])), ['A', 'B'])
console.log(fail ? `${fail} failed` : 'fresh-first: all passed')
process.exit(fail ? 1 : 0)
