import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh, request, say } from './harness.js'
import { items, venues } from '../src/commerce.js'
import { identify } from '../src/store.js'
import { invoke } from '../src/tools.js'
import { audit } from './seed-audit.js'

test('level-zero dishes can be found, filtered and added', async () => {
  const mild = [...items.values()].filter((d) => d.spice_level === 0)
  assert.equal(mild.length, 430)
  const d = mild.find((d) => venues.get(d.restaurant_id).is_open)
  const uid = identify(
    await fresh({ city: venues.get(d.restaurant_id).city, budget: 5000, diet: 'nonveg' }),
  )
  const filters = { max_spice: 0, min_spice: 0, restaurant_id: d.restaurant_id }
  const menu = invoke(uid, 'get_menu', filters)
  assert.ok(menu.dishes.some((x) => x.id === d.id))
  assert.ok(menu.dishes.every((x) => !x.spice_level))
  assert.equal(invoke(uid, 'add_to_cart', { ...filters, dish_id: d.id }).total, d.price)
})

test('nut exclusions include both peanut and tree nut on direct tool calls', async () => {
  for (const label of ['peanut', 'tree_nut']) {
    const d = [...items.values()].find(
      (d) => d.allergens.includes(label) && venues.get(d.restaurant_id).is_open,
    )
    const t = await fresh({ city: venues.get(d.restaurant_id).city, diet: 'nonveg', budget: 5000 })
    await assert.rejects(
      request('tools/add_to_cart', t, { dish_id: d.id, exclude_allergens: ['nuts'] }),
      /Allergen/,
    )
  }
})

test('dish-only search never returns unrelated matches based on restaurant names', async () => {
  const t = await fresh({ diet: 'nonveg' })
  const { restaurants } = await request('tools/search_restaurants', t, {
    dish_query: 'dosa',
    veg_type: 'veg',
  })
  assert.ok(restaurants.length)
  for (const r of restaurants)
    for (const d of r.matches) {
      assert.match(d.name, /dosa/i)
      assert.equal(d.veg_type, 'veg')
    }
})

test('outdated browser review cannot authorize an edited cart in the same session', async () => {
  const token = await fresh({ budget: 3000 })
  const first = await say(token, 'add D0001')
  const next = await say(token, 'make it two')
  assert.ok(first.review && next.review && first.review !== next.review)
  const stale = await request('chat', token, { message: 'yes', review: first.review })
  assert.equal(stale.kind, 'clarify')
  assert.deepEqual(await request('orders', token), [])
  const valid = await say(token, 'review my cart')
  assert.equal((await request('chat', token, { message: 'yes', review: valid.review })).kind, 'placed')
})

test('another login cannot confirm a preview issued to the same user in a different session', async () => {
  const { session } = await import('../src/store.js')
  const t = await fresh()
  const other = session(identify(t)).token
  const preview = await say(t, 'add D0001')
  const answer = await request('chat', other, { message: 'yes', review: preview.review })
  assert.equal(answer.kind, 'clarify')
  assert.deepEqual(await request('orders', t), [])
})

test('quantity clarification carries the number to the requested dish', async () => {
  const t = await fresh({ budget: 1000 })
  assert.equal((await say(t, 'make it two')).kind, 'clarify')
  assert.equal((await say(t, 'Mysore Masala Dosa from R001')).total, 686)
})

test('invalid quantities and unsupported allergy requests do not add items', async () => {
  const t = await fresh({ budget: 5000 })
  for (const message of [
    'add 0 D0001',
    'add -1 D0001',
    'add 1.5 D0001',
    'add 100 D0001',
    'order dosa, allergic to kiwi',
    'dosa under 0',
  ]) {
    const reply = await say(t, message)
    assert.ok(['clarify', 'refused'].includes(reply.kind), message)
    assert.equal((await request('cart', t)).total, 0)
  }
})

test('nonveg dish type, minimum rating and multiple allergy exclusions survive the planner', async () => {
  const t = await fresh({ diet: 'nonveg', budget: 2000 })
  const result = await say(t, 'Show non-veg food rated above 4, no peanuts, dairy or soy')
  assert.ok(result.options?.length)
  for (const d of result.options) {
    assert.equal(d.veg_type, 'nonveg')
    assert.ok(venues.get(d.restaurant_id).rating >= 4)
    assert.ok(!d.allergens.some((a) => ['peanut', 'dairy', 'soy'].includes(a)))
  }
})

test('a tighter total in a follow-up blocks the edit and keeps the original cart', async () => {
  const t = await fresh({ budget: 3000 })
  await say(t, 'add D0001')
  assert.equal((await say(t, 'make it two under 500')).kind, 'refused')
  assert.equal((await request('cart', t)).total, 343)
})

test('search never substitutes a restaurant name for a dish match', async () => {
  const t = await fresh()
  const options = await say(t, 'Show me dosa options')
  assert.equal(options.kind, 'options')
  assert.ok(options.options.every((d) => /dosa/i.test(d.name)))
  const q = await request('tools/search_restaurants', t, { dish_query: 'dosa', per_restaurant: 25 })
  assert.ok(q.restaurants.length)
  for (const v of q.restaurants) assert.ok(v.matches.every((d) => /dosa/i.test(d.name)))
})
test('a named edit cannot remove the wrong line or exceed a new chat limit', async () => {
  const t = await fresh({ budget: 2000 })
  await say(t, 'Add D0001')
  assert.equal((await say(t, 'remove paneer')).kind, 'clarify')
  assert.equal((await say(t, 'make it two under ₹500')).kind, 'refused')
  assert.equal((await request('cart', t)).total, 343)
  assert.equal((await say(t, 'make it zero')).kind, 'cleared')
})
test('an egg restriction, mixed nut aliases and explicit negatives are respected', async () => {
  const t = await fresh({ diet: 'nonveg', budget: 1000 })
  const r = await say(t, 'Show me some options, nut-free, no eggs or dairy')
  assert.equal(r.kind, 'options')
  for (const d of r.options)
    assert.ok(d.allergens.every((a) => !['peanut', 'tree_nut', 'dairy', 'egg'].includes(a)))
  await assert.rejects(
    request('tools/add_to_cart', t, { dish_id: 'D0010', exclude_allergens: ['nuts'] }),
    /Allergen/,
  )
  await say(t, 'Add D0001')
  await say(t, 'do not clear my cart')
  assert.equal((await request('cart', t)).total, 343)
  const o = await say(t, 'Review my cart')
  assert.equal(o.kind, 'preview')
  const id = (await say(t, 'yes')).order_id
  await say(t, "don't cancel my order")
  assert.equal((await request('orders', t))[0].order_id, id)
  assert.notEqual((await request('orders', t))[0].status, 'CANCELLED')
})
test('browser confirmations are bound to the displayed preview', async () => {
  const t = await fresh({ budget: 1200 })
  const first = await request('chat', t, { message: 'Add D0001', review: null })
  const second = await request('chat', t, { message: 'make it two', review: null })
  assert.ok(first.review && second.review && first.review !== second.review)
  const stale = await request('chat', t, { message: 'yes', review: first.review })
  assert.notEqual(stale.kind, 'placed')
  assert.equal((await request('orders', t)).length, 0)
})
test('show menu uses get_menu and supports an ordinal follow-up', async () => {
  const t = await fresh()
  const menu = await say(t, 'Show the menu for R001')
  assert.equal(menu.kind, 'options')
  assert.ok(menu.tools.includes('get_menu'))
  assert.ok(menu.options.every((d) => d.restaurant_id === 'R001'))
  assert.equal((await say(t, 'second one')).kind, 'preview')
  assert.equal((await request('cart', t)).items[0].id, menu.options[1].id)
})
test('zero limits and zero portions never silently add food', async () => {
  const t = await fresh()
  for (const message of ['order 0 dosa', 'get dosa under ₹0', 'give me food in 0 minutes']) {
    await say(t, message)
    assert.equal((await request('cart', t)).total, 0)
  }
})
test('clarifying a vague quantity carries the original quantity forward', async () => {
  const t = await fresh({ budget: 1200 })
  assert.equal((await say(t, 'make it two')).kind, 'clarify')
  assert.equal((await say(t, 'masala dosa')).kind, 'preview')
  assert.equal((await request('cart', t)).items[0].quantity, 2)
})
test('natural requests honour ratings, explicit dishes, vegetarian limits and ETA', async () => {
  const t = await fresh({ diet: 'nonveg', budget: 600 })
  const r = await say(t, 'Find vegetarian options rated 4.2 or higher, under 350 in 35 minutes')
  assert.equal(r.kind, 'options')
  assert.ok(
    r.options.every(
      (d) => d.rating >= 4.2 && d.veg_type === 'veg' && d.price <= 350 && d.eta_minutes <= 35,
    ),
  )
  const mild = await say(t, 'something less spicy under 300')
  assert.equal(mild.kind, 'preview')
  assert.ok((await request('cart', t)).items[0].spice_level <= 2)
})
test('an unavailable preference does not silently turn into an arbitrary order', async () => {
  const t = await fresh()
  for (const m of [
    'Get a vegan lunch',
    'I am allergic to sesame. Order a dosa',
    'order something under 100 for my kiwi allergy',
    'Order tacos under 300',
    'get me a dosa and a brownie',
  ]) {
    await say(t, m)
    assert.equal((await request('cart', t)).items.length, 0, m)
  }
})

test('every catalogue item respects the four diets, its declared allergens and open status', () => {
  const totals = audit()
  console.log('Catalogue write audit', totals)
  assert.equal(items.size, 3000)
  assert.ok(totals.accepted + totals.rejected >= 12000)
})
