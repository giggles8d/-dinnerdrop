// Dec 5 2026: a won't-eat matches its plural ("Tomatoes" setup word → "diced tomatoes"), seasonings are not the food,
// and the first-week library pick keeps a dinner with a won't-eat in its ingredients off the week (see lib/first-plan).
import { dislikeHits, dislikeWords } from '../lib/dislikes'
const w = dislikeWords(['Onions', 'Tomatoes', 'Mushrooms', 'Bell peppers', 'Olives', 'Potatoes'])
const check = (name: string, got: string[], want: string[]) => {
  const ok = JSON.stringify([...got].sort()) === JSON.stringify([...want].sort())
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${JSON.stringify(got)}`)
  if (!ok) process.exitCode = 1
}
check('queso pasta', dislikeHits(w, 'smoked sausage | onion | diced tomatoes with green chilies | rotini | green onions'), ['onion', 'tomato'])
check('seasonings only', dislikeHits(w, 'chicken thighs | onion powder | garlic powder | black pepper | kale'), [])
check('potatoes + olives', dislikeHits(w, 'baby potatoes | kalamata olives | chicken'), ['potato', 'olive'])
check('mushroom soup', dislikeHits(w, 'cream of mushroom soup | egg noodles'), ['mushroom'])
check('clean', dislikeHits(w, 'chicken breast | rice | baby carrots | cajun seasoning'), [])
