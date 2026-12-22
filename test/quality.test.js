import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh, request, say } from './harness.js'
import { items, venues } from '../src/commerce.js'
import { identify } from '../src/store.js'
import { invoke } from '../src/tools.js'
import { audit } from './seed-audit.js'

test('every catalogue item respects the four diets, its declared allergens and open status', () => {
  const totals = audit()
  console.log('Catalogue write audit', totals)
  assert.equal(items.size, 3000)
  assert.ok(totals.accepted + totals.rejected >= 12000)
})

test('level-zero dishes can be found, filtered and added', async () => {
  const mild = [...items.values()].filter(d => d.spice_level === 0)
  assert.equal(mild.length, 430)
  const d = mild.find(d => venues.get(d.restaurant_id).is_open)
  const uid = identify(await fresh({ city: venues.get(d.restaurant_id).city, budget: 5000, diet: 'nonveg' }))
  const filters = { max_spice: 0, min_spice: 0, restaurant_id: d.restaurant_id }
  const menu = invoke(uid, 'get_menu', filters)
  assert.ok(menu.dishes.some(x => x.id === d.id))
  assert.ok(menu.dishes.every(x => !x.spice_level))
  assert.equal(invoke(uid, 'add_to_cart', { ...filters, dish_id: d.id }).total, d.price)
})

test('nut exclusions include both peanut and tree nut on direct tool calls', async () => {
  for (const label of ['peanut', 'tree_nut']) {
    const d = [...items.values()].find(d => d.allergens.includes(label) && venues.get(d.restaurant_id).is_open)
    const t = await fresh({ city: venues.get(d.restaurant_id).city, diet: 'nonveg', budget: 5000 })
    await assert.rejects(request('tools/add_to_cart', t, { dish_id: d.id, exclude_allergens: ['nuts'] }), /Allergen/)
  }
})

test('dish-only search never returns unrelated matches based on restaurant names', async () => {
  const t = await fresh({ diet: 'nonveg' })
  const { restaurants } = await request('tools/search_restaurants', t, { dish_query: 'dosa', veg_type: 'veg' })
  assert.ok(restaurants.length)
  for (const r of restaurants) for (const d of r.matches) {
    assert.match(d.name, /dosa/i)
    assert.equal(d.veg_type, 'veg')
  }
})

test('outdated browser review cannot authorize an edited cart in the same session', async () => {
  const token = await fresh({budget:3000})
  const first = await say(token, 'add D0001')
  const next = await say(token, 'make it two')
  assert.ok(first.review && next.review && first.review !== next.review)
  const stale = await request('chat', token, {message: 'yes', review: first.review})
  assert.equal(stale.kind, 'clarify')
  assert.deepEqual(await request('orders',token), [])
  const valid = await say(token,'review my cart')
  assert.equal((await request('chat',token,{message:'yes',review:valid.review})).kind,'placed')
})

test('another login cannot confirm a preview issued to the same user in a different session', async () => {
  const { session } = await import('../src/store.js')
  const t = await fresh()
  const other = session(identify(t)).token
  const preview = await say(t, 'add D0001')
  const answer = await request('chat', other, {message:'yes',review:preview.review})
  assert.equal(answer.kind, 'clarify')
  assert.deepEqual(await request('orders',t), [])
})

test('quantity clarification carries the number to the requested dish', async () => {
  const t = await fresh({budget:1000})
  assert.equal((await say(t,'make it two')).kind,'clarify')
  assert.equal((await say(t,'Mysore Masala Dosa from R001')).total,686)
})

test('invalid quantities and unsupported allergy requests do not add items', async () => {
  const t = await fresh({budget:5000})
  for (const message of ['add 0 D0001','add -1 D0001','add 1.5 D0001','add 100 D0001','order dosa, allergic to kiwi', 'dosa under 0']) {
    const reply = await say(t, message)
    assert.ok(['clarify','refused'].includes(reply.kind), message)
    assert.equal((await request('cart',t)).total,0)
  }
})

test('nonveg dish type, minimum rating and multiple allergy exclusions survive the planner', async () => {
  const t = await fresh({diet:'nonveg',budget:2000})
  const result = await say(t,'Show non-veg food rated above 4, no peanuts, dairy or soy')
  assert.ok(result.options?.length)
  for (const d of result.options) {
    assert.equal(d.veg_type,'nonveg')
    assert.ok(venues.get(d.restaurant_id).rating >= 4)
    assert.ok(!d.allergens.some(a => ['peanut','dairy','soy'].includes(a)))
  }
})

test('a tighter total in a follow-up blocks the edit and keeps the original cart', async () => {
  const t = await fresh({budget:3000})
  await say(t,'add D0001')
  assert.equal((await say(t,'make it two under 500')).kind, 'refused')
  assert.equal((await request('cart', t)).total,343)
})
