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
