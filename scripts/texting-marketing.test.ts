// Marketing texts stay out of the reply reader, and the reader never sells (care, Nov 29 2026).
// Run: npx tsx scripts/texting-marketing.test.ts
import assert from 'node:assert/strict'
import { isMarketingRow, understandPrompt } from '../lib/texting'

// The Black Friday blast (intent promo_bf2026) and any promo_* / promo:* text are marketing; nothing else is.
assert.equal(isMarketingRow({ direction: 'out', intent: 'promo_bf2026' }), true)
assert.equal(isMarketingRow({ direction: 'out', intent: 'promo' }), true)
assert.equal(isMarketingRow({ direction: 'out', intent: 'PROMO:spring' }), true)
assert.equal(isMarketingRow({ direction: 'out', intent: 'deals:aldi:2026-11-25' }), false)
assert.equal(isMarketingRow({ direction: 'out', intent: 'vote_request' }), false)
assert.equal(isMarketingRow({ direction: 'out', intent: 'reply' }), false)
assert.equal(isMarketingRow({ direction: 'out', intent: null }), false)
assert.equal(isMarketingRow({ direction: 'in', intent: 'promo_bf2026' }), false)

// The no-selling rule is in the prompt whenever facts are given (the free-text path).
const prompt = understandPrompt('Im broke as a joke', { lastAsk: null, history: [] }, [{ name: 'Chicken Lo Mein' }], 'week', { family: 'Michele', tonight: 'Chicken Lo Mein' })
assert.match(prompt, /Never sell\./)
assert.match(prompt, /211/)
assert.match(prompt, /not even if a promotion appears in the conversation/)

console.log('texting-marketing: ok')
