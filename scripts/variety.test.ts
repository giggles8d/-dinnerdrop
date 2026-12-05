// Variety rules: Philly-style dinners are one dish family, capped like tacos (Dec 4 2026).
// Run: npx tsx scripts/variety.test.ts
import assert from 'node:assert/strict'
import { dishType, pickVaried, varietyLimits, varietyOk } from '../lib/variety'

const m = (name: string, cuisine = 'American') => ({ name, cuisine })

// Every Philly shape reads as the same type, whatever the other words in the name say.
for (const name of ['Roast Beef Cheesesteak Sliders', 'Philly Steak Skillet Bake', 'Chicken Philly Sandwiches', 'Philly Cheesesteak Stuffed Peppers', 'Cheese Steak Hoagies']) {
  assert.equal(dishType(m(name)), 'cheesesteak', name)
}
// Plain sliders, bakes and sandwiches keep their own types.
assert.equal(dishType(m('Turkey Sliders')), 'burger')
assert.equal(dishType(m('Chicken and Stuffing Casserole')), 'bake')
assert.equal(dishType(m('Grilled Chicken Sandwiches')), 'sandwich')

// A 7-dinner week: one Philly dinner, then no more.
const lim = varietyLimits(7)
assert.equal(varietyOk(m('Philly Steak Skillet Bake'), [], lim), true)
assert.equal(varietyOk(m('Chicken Philly Sandwiches'), [m('Philly Steak Skillet Bake')], lim), false)
assert.equal(varietyOk(m('Roast Beef Cheesesteak Sliders'), [m('Philly Steak Skillet Bake')], lim), false)
// Still room for a plain burger night and a plain sandwich night alongside it.
assert.equal(varietyOk(m('Turkey Sliders'), [m('Philly Steak Skillet Bake')], lim), true)
assert.equal(varietyOk(m('Grilled Chicken Sandwiches'), [m('Philly Steak Skillet Bake')], lim), true)

// Victoria's Dec 4 pool, in preference order: the week keeps one Philly dinner and fills from the rest.
const pool = [
  m('Pasta Primavera', 'Italian'), m('Penne Pasta with Turkey Meatballs and Marinara', 'Italian'), m('Chicken and Stuffing Casserole'),
  m('Roast Beef Cheesesteak Sliders'), m('Philly Steak Skillet Bake'), m('Chicken Philly Sandwiches'),
  m('Pork Chops with Applesauce and Roasted Potatoes'), m('Beef and Broccoli Stir-Fry', 'Asian'), m('Chicken Noodle Soup'),
]
const week = pickVaried(pool, 7, [], lim).map((x) => x.name)
assert.equal(week.filter((n) => dishType(m(n)) === 'cheesesteak').length, 1, week.join(', '))
assert.equal(week.length, 7)

console.log('variety.test.ts: ok')
