import restaurants from '../data/restaurants.json' with { type: 'json' }
import dishes from '../data/dishes.json' with { type: 'json' }
import {
  user,
  atomic,
  check,
  get,
  all,
  run,
  nonce,
  invalidate,
  centers,
  known,
  exclusions,
} from './store.js'

// Select public columns explicitly. Free text descriptions never cross this boundary.
export const venues = new Map(
  restaurants.map(({ id, name, city, cuisine, rating, is_open, lat, lng, open_hours, price_band }) => [
    id,
    { id, name, city, cuisine, rating, is_open, lat, lng, open_hours, price_band },
  ]),
)
export const items = new Map(dishes.map((d) => [d.id, d]))
const menus = Map.groupBy(dishes, (d) => d.restaurant_id)

function distance(r, p) {
  const [lat, lng] = p.lat == null ? centers[p.city] : [p.lat, p.lng]
  const rad = Math.PI / 180
  const a =
    Math.sin(((r.lat - lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(r.lat * rad) * Math.sin(((r.lng - lng) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)))
}
function location(r, p) {
  const km = distance(r, p)
  return { ...r, distance_km: +km.toFixed(2), travel_minutes: Math.ceil((km * 60) / 25) }
}
function dietOK(d, diet) {
  if (diet === 'jain') return d.veg_type === 'veg' && d.jain_friendly
  if (diet === 'veg') return d.veg_type === 'veg'
  if (diet === 'eggetarian') return d.veg_type !== 'nonveg'
  return true
}
function conflict(d, p, f = {}) {
  if (
    !dietOK(d, p.diet) ||
    !dietOK(d, f.diet) ||
    (f.veg && d.veg_type !== 'veg') ||
    (f.jain && !dietOK(d, 'jain'))
  )
    return 'Diet restriction'
  const avoid = [...p.allergens, ...exclusions(f.exclude_allergens || [])]
  for (const a of avoid) {
    if (!known.includes(a)) return 'Unverified allergen: ' + a
    if (d.allergens.includes(a) || (a === 'egg' && d.veg_type === 'egg')) return 'Allergen conflict: ' + a
  }
}
const matches = (s, q) => !q || s.toLowerCase().includes(q.toLowerCase().trim())
function suitable(r, p, f) {
  const cap = Math.min(f.max_price ?? Infinity, p.budget, f.max_total ?? Infinity)
  return menus
    .get(r.id)
    .filter(
      (d) =>
        !conflict(d, p, f) &&
        d.price <= cap &&
        d.prep_minutes + r.travel_minutes <= (f.max_eta_minutes ?? Infinity) &&
        d.spice_level >= (f.min_spice ?? 0) &&
        d.spice_level <= (f.max_spice ?? 5) &&
        d.rating >= (f.min_dish_rating ?? 0) &&
        (!f.dish_id || d.id === f.dish_id) &&
        matches(d.name, f.dish_query) &&
        (!f.veg_type || d.veg_type === f.veg_type) &&
        (matches(d.name, f.query) || matches(r.name, f.query) || matches(r.cuisine, f.query)),
    )
    .map((d) => ({ ...d, eta_minutes: d.prep_minutes + r.travel_minutes }))
    .sort((a, b) => b.rating - a.rating || a.price - b.price)
}
export function search(uid, f) {
  const p = user(uid)
  const found = []
  for (const v of venues.values()) {
    if (
      v.city !== p.city ||
      (f.city && !matches(v.city, f.city)) ||
      (!v.is_open && !f.include_closed) ||
      !matches(v.cuisine, f.cuisine) ||
      v.rating < (f.min_rating ?? 0) ||
      (f.restaurant_id && v.id !== f.restaurant_id)
    )
      continue
    const r = location(v, p),
      m = suitable(r, p, f)
    if (m.length)
      found.push({
        ...r,
        min_price: Math.min(...m.map((d) => d.price)),
        eta_minutes: Math.min(...m.map((d) => d.eta_minutes)),
        matches: m.slice(0, f.per_restaurant ?? 3),
      })
  }
  return {
    restaurants: found
      .sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes)
      .slice(0, f.limit ?? 20),
  }
}
export function menu(uid, f) {
  const p = user(uid),
    v = venues.get(f.restaurant_id)
  check(v, 'Restaurant not found.', 404)
  const r = location(v, p)
  return { restaurant: r, deliverable: r.city === p.city && r.is_open, dishes: suitable(r, p, f) }
}
function allowed(d, p, f = {}) {
  check(d, 'Unknown dish.', 404)
  const r = venues.get(d.restaurant_id)
  check(r.is_open, 'Restaurant is closed.')
  check(r.city === p.city, 'Outside your delivery city.')
  const reason = conflict(d, p, f)
  check(!reason, reason)
  const local = location(r, p)
  check(
    suitable(local, p, f).some((x) => x.id === d.id),
    'Dish exceeds budget or requested filters.',
  )
  return local
}
export function cart(uid) {
  const p = user(uid)
  let restaurant = null,
    total = 0,
    eta_minutes = 0
  const lines = all('SELECT dish,qty FROM cart WHERE uid=? ORDER BY rowid', uid).map(({ dish, qty }) => {
    const d = items.get(dish)
    restaurant = allowed(d, p)
    const eta = d.prep_minutes + restaurant.travel_minutes
    eta_minutes = Math.max(eta_minutes, eta)
    total += qty * d.price
    return { ...d, quantity: qty, subtotal: qty * d.price, eta_minutes: eta }
  })
  check(
    total <= p.budget,
    'Cart exceeds your ₹' + p.budget + ' budget. Change your budget in Profile first.',
  )
  return {
    items: lines,
    restaurant,
    total,
    eta_minutes,
    budget: p.budget,
    address: p.address,
    revision: p.revision,
  }
}
function modify(uid, f) {
  const p = user(uid)
  check(f.revision == null || f.revision === p.revision, 'Cart changed. Review it again.', 409)
  const qty = f.quantity ?? 1
  check(
    !(f.clear && (f.dish_id || f.replace_dish_id || f.quantity != null)),
    'Clear the cart or edit a dish in separate calls.',
  )
  if (f.clear) run('DELETE FROM cart WHERE uid=?', uid)
  else {
    const d = items.get(f.dish_id)
    check(d, 'Unknown dish.')
    check(!f.restaurant_id || d.restaurant_id === f.restaurant_id, 'Wrong restaurant for this dish.')
    if (f.replace_dish_id) {
      check(
        qty > 0 && run('DELETE FROM cart WHERE uid=? AND dish=?', uid, f.replace_dish_id).changes,
        'Select an item in your cart to replace.',
      )
    }
    if (!qty)
      check(
        run('DELETE FROM cart WHERE uid=? AND dish=?', uid, d.id).changes,
        'That dish is not in your cart.',
      )
    else {
      allowed(d, p, f)
      const rest = cart(uid).restaurant
      check(
        !rest || rest.id === d.restaurant_id,
        'Your cart has food from another restaurant. Clear it first or choose a dish from ' +
          rest?.name +
          '.',
      )
      const current = get('SELECT qty FROM cart WHERE uid=? AND dish=?', uid, d.id)?.qty || 0
      const next = f.mode === 'set' ? qty : current + qty
      check(next <= 99, 'Maximum 99 per dish.')
      run('INSERT OR REPLACE INTO cart VALUES(?,?,?)', uid, d.id, next)
    }
  }
  invalidate(uid)
  const result = cart(uid)
  check(result.total <= (f.max_total ?? Infinity), 'That exceeds the requested total.')
  for (const line of result.items) {
    const reason = conflict(line, p, f)
    check(!reason, reason)
    check(line.eta_minutes <= (f.max_eta_minutes ?? Infinity), 'Order cannot arrive in time.')
  }
  return result
}
function preview(uid, f, chat) {
  const c = cart(uid)
  check(c.items.length, 'Your cart is empty.')
  check(f.revision == null || c.revision === f.revision, 'Cart changed. Review it again.', 409)
  const code = nonce(),
    expires = Date.now() + 300000
  run('INSERT OR REPLACE INTO previews VALUES(?,?,?,?,0,?)', uid, code, c.revision, expires, +chat)
  return {
    ...c,
    confirmation_id: code,
    expires_at: new Date(expires).toISOString(),
    requires_double_confirmation: c.total > 2000,
  }
}
function place(uid, f, chat) {
  const row = get('SELECT * FROM previews WHERE uid=? AND code=?', uid, f.confirmation_id)
  const c = cart(uid)
  check(
    row && row.expires > Date.now() && row.revision === c.revision && c.items.length,
    'Invalid, stale or expired confirmation. Preview again.',
    409,
  )
  check(!chat || row.chat, 'Preview this cart in Genie first.')
  if (c.total > 2000 && !row.second) {
    const code = nonce()
    run('UPDATE previews SET second=1,code=? WHERE uid=?', code, uid)
    return {
      status: 'CONFIRM_AGAIN',
      total: c.total,
      confirmation_id: code,
      message: 'Over ₹2,000. Ask again and use the new ID only after a second yes.',
    }
  }
  const id = 'TG-' + nonce().slice(0, 12)
  run('INSERT INTO orders(id,uid,created,snapshot) VALUES(?,?,?,?)', id, uid, Date.now(), JSON.stringify(c))
  run('DELETE FROM cart WHERE uid=?', uid)
  invalidate(uid)
  return track(uid, { order_id: id })
}
export const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
const step = Math.max(100, Number(process.env.STEP_MS) || 15000)
function snapshot(row) {
  const status = row.cancelled
    ? 'CANCELLED'
    : stages[Math.min(4, Math.floor(Math.max(0, Date.now() - row.created) / step))]
  return {
    ...JSON.parse(row.snapshot),
    order_id: row.id,
    created_at: new Date(row.created).toISOString(),
    status,
  }
}
export function history(uid) {
  return all('SELECT * FROM orders WHERE uid=? ORDER BY created DESC LIMIT 30', uid).map(snapshot)
}
function track(uid, { order_id }) {
  const row = order_id
    ? get('SELECT * FROM orders WHERE uid=? AND id=?', uid, order_id)
    : get('SELECT * FROM orders WHERE uid=? ORDER BY created DESC LIMIT 1', uid)
  check(row, 'No matching order.', 404)
  return snapshot(row)
}
function cancel(uid, f) {
  const order = track(uid, f)
  check(
    ['PLACED', 'ACCEPTED'].includes(order.status),
    'Cancellation is only available before preparation.',
    409,
  )
  run('UPDATE orders SET cancelled=1 WHERE id=? AND uid=?', order.order_id, uid)
  return track(uid, f)
}
const handlers = {
  search_restaurants: search,
  get_menu: menu,
  view_cart: cart,
  add_to_cart: modify,
  preview_order: preview,
  place_order: place,
  track_order: track,
  cancel_order: cancel,
}
export function execute(uid, name, input, chat = false) {
  return atomic(() => handlers[name](uid, input, chat))
}
