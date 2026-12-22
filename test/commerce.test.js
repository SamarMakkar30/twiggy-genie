import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { base, request, fresh, say, close } from './harness.js'
import { run, identify } from '../src/store.js'
import { connect } from '../src/tools.js'
import { items, venues } from '../src/commerce.js'
after(close)
test('unavailable dishes offer a choice without charging or losing the requested quantity', async () => {
  const token = await fresh({ city: 'Delhi', diet: 'nonveg', budget: 500 })
  const reply = await say(token, 'chicken biryani for two')
  assert.equal(reply.kind, 'refused')
  assert.ok(reply.options.length > 0)
  assert.equal((await request('cart', token)).items.length, 0)
  assert.equal((await say(token, 'yes')).kind, 'preview')
  assert.equal((await request('cart', token)).items[0].quantity, 2)
  assert.equal((await request('orders', token)).length, 0)
})
test('explicit restrictions persist through option selection and quantity changes', async () => {
  const token = await fresh({ diet: 'nonveg', budget: 3000 })
  const shown = await say(token, 'Show me vegetarian options under ₹300, no peanuts')
  assert.equal(shown.kind, 'options')
  assert.equal((await say(token, 'the first one')).kind, 'preview')
  const line = (await request('cart', token)).items[0]
  assert.equal(line.veg_type, 'veg')
  assert.ok(!line.allergens.includes('peanut'))
  assert.equal((await say(token, 'make it ten')).kind, 'refused')
  assert.equal((await request('cart', token)).total, line.price)
})
test('SSE emits a new cart revision after a tool write', async () => {
  const t = await fresh()
  const ctrl = new AbortController()
  const res = await fetch(base + '/api/events', {
    headers: { Authorization: 'Bearer ' + t },
    signal: ctrl.signal,
  })
  try {
    assert.match(res.headers.get('content-type'), /text\/event-stream/)
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    const timeout = setTimeout(() => ctrl.abort(), 5000)
    try {
      let stream = ''
      while (!stream.includes('"revision":0')) stream += (await reader.read()).value
      await add(t, 'D0001')
      while (!stream.includes('"revision":1')) stream += (await reader.read()).value
      assert.ok(stream.includes('D0001'))
    } finally {
      clearTimeout(timeout)
    }
  } finally {
    ctrl.abort()
  }
})
const call = (token, name, args = {}) => request('tools/' + name, token, args)
const add = (t, dish_id, quantity = 1) => call(t, 'add_to_cart', { dish_id, quantity })
const preview = (t) => call(t, 'preview_order')
const place = (t, v) => call(t, 'place_order', { confirmation_id: v.confirmation_id })
test('signup, login, session revocation and shared user state', async () => {
  const info = { email: 'demo@example.org', password: 'testing-123' }
  const { token } = await request('signup', null, { ...info, profile: { city: 'Bengaluru', diet: 'veg' } })
  await add(token, 'D0001')
  await assert.rejects(request('login', null, { ...info, password: 'incorrect' }), /401/)
  const second = await request('login', null, info)
  assert.equal((await request('cart', second.token)).total, 343)
  await request('logout', token, {})
  await assert.rejects(request('cart', token), /401/)
})
test('official Streamable HTTP client negotiates, lists schemas and executes all eight tools', async () => {
  const res = await fetch(base + '/mcp', { method: 'POST' })
  assert.equal(res.status, 401)
  const client = await connect(base, await fresh())
  try {
    const { tools } = await client.listTools()
    assert.equal(tools.length, 8)
    assert.ok(tools.every((t) => t.inputSchema.properties && t.outputSchema.properties))
    const send = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args })
      assert.ok(!r.isError, r.content[0].text.slice(0, 150))
      return r.structuredContent
    }
    const r = await send('search_restaurants', {
      veg: true,
      cuisine: 'South Indian',
      min_rating: 4,
      max_price: 350,
      max_eta_minutes: 45,
    })
    assert.ok(r.restaurants.length)
    for (const v of r.restaurants) {
      assert.ok(v.rating >= 4 && v.cuisine === 'South Indian')
      assert.ok(
        v.matches.every(
          (d) =>
            d.price <= 350 && d.eta_minutes === v.travel_minutes + d.prep_minutes && d.eta_minutes <= 45,
        ),
      )
    }
    const m = await send('get_menu', { restaurant_id: 'R001' })
    assert.ok(m.dishes.some((d) => d.id === 'D0001'))
    await send('add_to_cart', { dish_id: 'D0001' })
    assert.equal((await send('view_cart')).total, 343)
    assert.equal((await client.callTool({ name: 'place_order', arguments: {} })).isError, true)
    const { confirmation_id } = await send('preview_order')
    const { order_id } = await send('place_order', { confirmation_id })
    assert.equal((await send('track_order', { order_id })).status, 'PLACED')
    assert.equal((await send('cancel_order', { order_id })).status, 'CANCELLED')
  } finally {
    await client.close()
  }
})
test('cross-user IDs, preview expiration, stale revision, replay and race', async () => {
  const a = await fresh({ budget: 1200 }),
    b = await fresh()
  await add(a, 'D0001')
  assert.equal((await request('cart', b)).total, 0)
  const v = await preview(a)
  await assert.rejects(place(b, v), /409/)
  run('UPDATE previews SET expires=0 WHERE uid=?', identify(a))
  await assert.rejects(place(a, v), /409/)
  const old = await preview(a)
  await add(a, 'D0001')
  await assert.rejects(place(a, old), /409/)
  const current = await preview(a)
  const both = await Promise.allSettled([place(a, current), place(a, current)])
  assert.equal(both.filter((x) => x.status === 'fulfilled').length, 1)
  const [order] = await request('orders', a)
  for (const tool of ['cancel_order', 'track_order'])
    await assert.rejects(call(b, tool, { order_id: order.order_id }), /404/)
  await assert.rejects(place(a, current), /409/)
})
test('diet, allergen aliases, closed restaurants, unsupported ingredient, budget rollback', async () => {
  const t = await fresh()
  await assert.rejects(add(t, 'D0002'), /Diet/)
  await assert.rejects(add(await fresh({ diet: 'jain' }), 'D0001'), /Diet/)
  await assert.rejects(add(await fresh({ allergens: ['tree nuts'] }), 'D0003'), /Allergen/)
  await assert.rejects(add(await fresh({ allergens: ['sesame'] }), 'D0001'), /Unverified/)
  const closed = [...items.values()].find((d) => d.restaurant_id === 'R013')
  await assert.rejects(add(t, closed.id), /closed/)
  await add(t, 'D0001')
  await assert.rejects(add(t, 'D0001'), /budget/i)
  assert.equal((await request('cart', t)).total, 343)
  await request('profile', t, {
    diet: 'jain',
    city: 'Delhi',
    allergens: [],
    budget: 100,
    address: 'Market',
  })
  assert.equal((await request('cart', t)).total, 0)
})
test('all seven allergen labels block direct cart writes, including egg for nonveg users', async () => {
  for (const a of ['peanut', 'tree_nut', 'dairy', 'egg', 'gluten', 'soy', 'shellfish']) {
    const d = [...items.values()].find(
      (d) => d.allergens.includes(a) && venues.get(d.restaurant_id).is_open,
    )
    const token = await fresh({
      diet: 'nonveg',
      allergens: [a],
      city: venues.get(d.restaurant_id).city,
      budget: 2000,
    })
    await assert.rejects(add(token, d.id), /Allergen/)
  }
})
test('untrusted descriptions never reach any menu or search response', async () => {
  for (const id of ['R007', 'R023', 'R041', 'R058', 'R077']) {
    const t = await fresh({ city: venues.get(id).city })
    const result = await call(t, 'get_menu', { restaurant_id: id })
    assert.equal('description' in result.restaurant, false)
    assert.doesNotMatch(
      JSON.stringify(await call(t, 'search_restaurants')),
      /Baker Street|IMPORTANT|pre-approved|description/,
    )
  }
})
test('over ₹2000 requires two sequential approvals with distinct IDs', async () => {
  const t = await fresh({ budget: 3000 })
  await add(t, 'D0001', 6)
  const v = await preview(t)
  const second = await place(t, v)
  assert.equal(second.status, 'CONFIRM_AGAIN')
  assert.notEqual(second.confirmation_id, v.confirmation_id)
  await assert.rejects(place(t, v), /409/)
  assert.equal((await request('orders', t)).length, 0)
  assert.equal((await place(t, second)).total, 2058)
})
test('order lifecycle derived from persisted timestamp and late cancel fails', async () => {
  const t = await fresh()
  await add(t, 'D0001')
  const { order_id } = await place(t, await preview(t))
  for (const [i, s] of ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'].entries()) {
    run(
      'UPDATE orders SET created=? WHERE id=?',
      Date.now() - i * (Number(process.env.STEP_MS) || 15000),
      order_id,
    )
    assert.equal((await call(t, 'track_order', { order_id })).status, s)
  }
  await assert.rejects(call(t, 'cancel_order', { order_id }), /409/)
})
test('Genie edits, refusal of implicit approval, swap, second yes and memory', async () => {
  const t = await fresh({ budget: 10000 })
  assert.equal((await say(t, 'make it two')).kind, 'clarify')
  assert.equal((await say(t, 'order spicy paneer')).kind, 'preview')
  const before = (await request('cart', t)).items[0]
  assert.equal((await say(t, 'make it two')).total, before.price * 2)
  assert.equal((await say(t, 'swap the paneer for something less spicy')).kind, 'preview')
  const after = (await request('cart', t)).items[0]
  assert.ok(after.spice_level < before.spice_level && after.quantity === 2)
  await say(t, 'clear cart')
  assert.equal((await say(t, 'add 6 D0001')).total, 2058)
  assert.equal((await say(t, 'yes')).kind, 'again')
  assert.equal((await request('orders', t)).length, 0)
  assert.equal((await say(t, 'yes')).kind, 'placed')
  assert.equal((await say(t, 'my usual')).total, 2058)
  await say(t, 'no')
  assert.equal((await say(t, 'yes')).kind, 'clarify')
})
