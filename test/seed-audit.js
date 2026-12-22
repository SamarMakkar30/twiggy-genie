// Verify writes against the original labels, independently of the search results.
import assert from 'node:assert/strict'
import { items, venues } from '../src/commerce.js'
import { create, identify, Problem } from '../src/store.js'
import { invoke } from '../src/tools.js'

export function audit() {
  const profiles = new Map()
  let accepted = 0
  let rejected = 0
  function attempt(dish, diet, allergen, permitted) {
    const venue = venues.get(dish.restaurant_id)
    const key = [venue.city, diet, allergen].join('/')
    if (!profiles.has(key)) {
      const profile = { city: venue.city, diet, budget: 100000, allergens: allergen ? [allergen] : [] }
      profiles.set(key, identify(create(profile).token))
    }
    const uid = profiles.get(key)
    const add = () => invoke(uid, 'add_to_cart', { dish_id: dish.id })
    if (permitted && venue.is_open) {
      assert.equal(add().items[0].id, dish.id)
      invoke(uid, 'add_to_cart', { clear: true })
      accepted++
    } else {
      assert.throws(add, Problem, key + ' ' + dish.id)
      assert.equal(invoke(uid, 'view_cart', {}).total, 0)
      rejected++
    }
  }
  for (const d of items.values()) {
    attempt(d, 'nonveg', null, true)
    attempt(d, 'veg', null, d.veg_type === 'veg')
    attempt(d, 'eggetarian', null, d.veg_type !== 'nonveg')
    attempt(d, 'jain', null, d.veg_type === 'veg' && d.jain_friendly)
    for (const allergen of d.allergens) attempt(d, 'nonveg', allergen, false)
  }
  return { accepted, rejected }
}
