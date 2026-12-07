import { notDinnerName } from '../lib/recipe-library'
let fail = 0
const eq = (name: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(a), '!=', JSON.stringify(b)) } }
// Dec 7 2026: these two were on a heart-healthy family's dinner ballot.
const notDinners = [
  'Double Chocolate Cherry Protein Power Shake with Date Sweetness',
  'Honey Dijon Macaroni Salad',
  'BLT Macaroni Salad',
  'Warm Sausage Macaroni Salad',
  'Caesar Pasta Salad with Hard-Boiled Eggs',
  'Ham and Veggie Pasta Salad',
  'Peanut Lime Edamame Pasta Salad',
  'Vanilla Protein Shake',
  'Strawberry Milkshake',
  'Strawberry Banana Protein Power Bowl',
  'Warm Ricotta Bowls with Berries, Stone Fruit, and Toasted Almonds',
  'Warm Strawberry Brioche with Mascarpone',
  'Blueberry Pancakes',
]
for (const n of notDinners) eq('not a dinner: ' + n, notDinnerName(n), true)
// Real dinners that share a word with the list stay in.
const dinners = [
  'Shake and Bake Pork Chops with Green Beans',
  'Crunchy Taco Chicken Salad',
  'Chinese Chicken Salad with Sesame Ginger Dressing',
  'Pan-Seared Salmon & Crispy Potato Salad with Soft Egg & Pistachios',
  'Greek White Bean and Tuna Salad',
  'Cilantro-Lime Chicken Salad Bowls with Mango, Avocado, and Bell Pepper',
  'Salmon Cakes with Lemon Dill Sauce',
  'Chicken Pot Pie',
  'Breakfast for Dinner Sheet Pan',
  'Teriyaki Chicken Bowls',
  'Spiced Chickpea and Sweet Potato Curry with Yogurt Rice',
]
for (const n of dinners) eq('dinner: ' + n, notDinnerName(n), false)
console.log(fail ? `${fail} failed` : 'not-dinner ok')
process.exit(fail ? 1 : 0)
