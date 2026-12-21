// Digits typed in the walkthrough's "Person 2 (optional)" box are not a name (Dec 20 2026 care review). Run: npx tsx scripts/member-name.test.ts
import { cleanMemberName, looksLikeName, memberNameHint } from '../lib/member-name'
let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }
// What the 9 affected families typed since Nov 14: a count, or their own phone number.
for (const bad of ['1', '2', '4', '8', '9153017255', '915-301-7255', '(915) 301 7255', ' 1 ', '']) {
  eq(`not a name: "${bad}"`, looksLikeName(bad), false)
  eq(`dropped: "${bad}"`, cleanMemberName(bad), '')
}
// Real names stay, trimmed and capped, including accents and short names.
eq('Sam', cleanMemberName('  Sam '), 'Sam')
eq('accent', cleanMemberName('José'), 'José')
eq('initial', cleanMemberName('J'), 'J')
eq('kid 2', cleanMemberName('Kid 2'), 'Kid 2')
eq('cap', cleanMemberName('a'.repeat(50)).length, 40)
// Inline hints: phone-looking digits get the texting-step hint, a count gets the name hint, names get none.
eq('phone hint', memberNameHint('9153017255')?.includes('phone number'), true)
eq('count hint', memberNameHint('1')?.includes('first name'), true)
eq('no hint', memberNameHint('Sam'), null)
eq('blank no hint', memberNameHint('   '), null)
if (fail) { console.log(fail + ' failed'); process.exit(1) } else console.log('all member-name tests pass')
