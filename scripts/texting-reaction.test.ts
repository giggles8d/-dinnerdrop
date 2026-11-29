// npx tsx scripts/texting-reaction.test.ts
// iMessage tapbacks (Loved “…” / Liked “…” / Disliked “…”) parse as a reaction, not an unknown message (Nov 28 2026).
import { parseInbound, REACTION_RE } from '../lib/texting'
let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }

const menu = 'DinnerDrop: your week is ready 🍽️\n1. Mon: Creamy Broccoli Mac and Cheese\n2. Tue: Beef Taco Skillet\n\nDon\'t love one? Reply SWAP + its number.\nYour list, no sign-in: https://www.dinnerdrop.app/list?u=abc&s=xyz · STOP to opt out'
eq('loved', parseInbound(`Loved “${menu}”`), { kind: 'reaction', tone: 'up' })
eq('liked straight quotes', parseInbound(`Liked "${menu}"`), { kind: 'reaction', tone: 'up' })
eq('laughed', parseInbound('Laughed at “Trash night.”'), { kind: 'reaction', tone: 'up' })
eq('emphasized', parseInbound('Emphasized “Tonight: Beef Stew”'), { kind: 'reaction', tone: 'up' })
eq('disliked', parseInbound(`Disliked “${menu}”`), { kind: 'reaction', tone: 'down' })
eq('questioned', parseInbound('Questioned “Your cleats are ordered — Thursday.”'), { kind: 'reaction', tone: 'down' })
eq('reacted emoji', parseInbound('Reacted 👍 to “Trash night.”'), { kind: 'reaction', tone: 'up' })
// Not reactions: a real sentence that starts with Loved, and commands still parse as before.
eq('loved it sentence', REACTION_RE.test('Loved it, thanks'), false)
eq('loved no quotes', REACTION_RE.test('Loved the tacos'), false)
eq('list', parseInbound('LIST'), { kind: 'list' })
eq('listen unknown', parseInbound('LISTEN'), { kind: 'unknown' })
eq('yes', parseInbound('Yes'), { kind: 'optin' })
eq('picks', parseInbound('1 3 5').kind, 'skip')

if (fail) { console.log(`${fail} failed`); process.exit(1) } else console.log('texting-reaction: all passed')
