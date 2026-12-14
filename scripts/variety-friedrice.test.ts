// Dec 14 2026: two fried rices in one week (different names) and a 90-minute stand-in on a 30-minute night.
import { dishType, varietyOk, varietyLimits } from '../lib/variety'
let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }
const lim = varietyLimits(6)
const a = { name: 'Veggie Egg Fried Rice', cuisine: 'Asian' }
const b = { name: 'Vegetable Fried Rice with Egg', cuisine: 'Asian' }
eq('fried rice is its own type', dishType(a), 'friedrice')
eq('bowl stays bowl', dishType({ name: 'Teriyaki Turkey and Broccoli Rice Bowls' }), 'bowl')
eq('stir-fry stays bowl', dishType({ name: 'Beef and Broccoli Stir-Fry' }), 'bowl')
eq('second fried rice is out', varietyOk(b, [a], lim), false)
eq('a bowl after a fried rice is fine', varietyOk({ name: 'Beef and Broccoli Stir-Fry', cuisine: 'Asian' }, [a], lim), true)
eq('two bowls still allowed', varietyOk({ name: 'Chicken Burrito Bowls' }, [{ name: 'Teriyaki Rice Bowls' }], lim), true)
console.log(fail ? `${fail} failed` : 'ok')
process.exit(fail ? 1 : 0)
