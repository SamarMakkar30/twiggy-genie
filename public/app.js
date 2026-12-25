const $ = (id) => document.getElementById(id)
const paths = {
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  down: 'M6 9l6 6 6-6',
  arrow: 'M5 19 19 5M6 5h13v13',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l4 2',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  bag: 'M4 7h16l1 14H3L4 7M8 9V6a4 4 0 0 1 8 0v3',
  plus: 'M5 12h14M12 5v14',
  sound: 'M3 9h4l6-5v16l-6-5H3zM16 9q3 3 0 6M19 5q7 7 0 14',
  rupee: 'M6 4h12M6 9h12M6 4h4a5 5 0 1 1 0 10H6l8 7',
  magic: 'M10 4q0 8 8 8-8 0-8 9 0-9-8-9 8 0 8-8M19 2v6m-3-3h6M19 16v5m-2-2h4',
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2M12 19v3',
  up: 'M12 20V4M5 11l7-7 7 7',
  shield: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM8 12l3 3 5-6',
  edit: 'M3 21l5-1L21 7l-4-4L4 16zM14 6l4 4',
  leaf: 'M20 3C-3 5 4 18 6 18 20 23 21 9 20 3M3 22l12-12',
}
function icon(key) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + paths[key] + '"/></svg>'
}
document.querySelectorAll('[data-icon]').forEach((i) => (i.innerHTML = icon(i.dataset.icon)))
const art = (id) => '<svg aria-hidden="true"><use href="/art.svg#' + id + '"/></svg>'
const escape = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const money = (n) => '₹' + n.toLocaleString('en-IN')
let review = null
let token = sessionStorage.getItem('twiggy'),
  me,
  cart,
  orders = [],
  busy = false,
  voice = false,
  feed,
  noticeTimer
const statuses = new Map()
function notify(s) {
  if ($('modal').open) {
    $('error').textContent = s
    return
  }
  $('notice').textContent = s
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => ($('notice').textContent = ''), 4500)
}
async function api(path, data, signal) {
  const res = await fetch('/api/' + path, {
    method: data ? 'POST' : 'GET',
    signal,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    const error = Error(err.error || 'Could not connect. Please retry.')
    error.status = res.status
    throw error
  }
  return res
}
const json = async (...args) => (await api(...args)).json()
async function stream(res, callback) {
  let buffer = ''
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const frames = buffer.split('\n\n')
    buffer = frames.pop()
    for (const frame of frames) {
      if (!frame.startsWith('event: ')) continue
      const [event, data] = frame.split('\n')
      callback(event.slice(7), JSON.parse(data.slice(6)))
    }
  }
}
function hideIntro() {
  $('intro').hidden = true
}
function bottom() {
  $('scroll').scrollTop = $('scroll').scrollHeight
}
function bubble(className, text = '') {
  hideIntro()
  const el = document.createElement('div')
  el.className = 'bubble ' + className
  el.textContent = text
  $('messages').append(el)
  bottom()
  return el
}
function clearChat() {
  review = null
  $('messages').replaceChildren()
  $('intro').hidden = false
  statuses.clear()
}
function button(parent, label, fn, primary = false) {
  const el = document.createElement('button')
  el.textContent = label
  if (primary) el.className = 'primary'
  el.onclick = fn
  el.disabled = busy
  parent.append(el)
}
function renderCart(c) {
  cart = c
  $('count').textContent = $('badge').textContent = c.items.reduce((n, x) => n + x.quantity, 0)
  if (!c.items.length) {
    $('cart').innerHTML =
      '<div class="empty">' +
      art('bag') +
      '<h3>Your cart is empty</h3><p>Pick a dish and I’ll keep the total and delivery time here.</p></div>'
    return
  }
  $('cart').innerHTML =
    '<h3>' +
    escape(c.restaurant.name) +
    '</h3><p>' +
    c.eta_minutes +
    ' min · ' +
    escape(c.restaurant.city) +
    '</p>' +
    c.items
      .map(
        (x) =>
          '<div class="line"><b>' +
          escape(x.name) +
          '</b><div>' +
          x.veg_type +
          ' · Spice ' +
          x.spice_level +
          '/5</div><div class="row"><div class="step"><button aria-label="Decrease ' +
          escape(x.name) +
          '" data-edit="' +
          x.id +
          '" data-n="' +
          (x.quantity - 1) +
          '">−</button>' +
          x.quantity +
          '<button aria-label="Increase ' +
          escape(x.name) +
          '" data-edit="' +
          x.id +
          '" data-n="' +
          (x.quantity + 1) +
          '">+</button></div><b>' +
          money(x.subtotal) +
          '</b></div></div>',
      )
      .join('') +
    '<div class="row total"><b>Total</b><b>' +
    money(c.total) +
    '</b></div>'
  button($('cart'), 'Review order', () => ask('Review my cart'), true)
  button($('cart'), 'Clear cart', () => ask('Clear cart'))
}
const dietNames = { veg: 'Vegetarian', nonveg: 'Non-vegetarian', jain: 'Jain', eggetarian: 'Eggetarian' }
function renderProfile() {
  $('city').textContent = me.city
  $('greeting').textContent =
    'I’ll find a meal in ' + me.city + ' that fits your ' + money(me.budget) + ' budget.'
  $('login').textContent = me.email ? 'Sign out' : 'Sign in'
  for (const [id, key, value] of [
    ['diet', 'leaf', dietNames[me.diet]],
    [
      'allergens',
      'shield',
      me.allergens.length ? 'Avoid ' + me.allergens.join(', ').replaceAll('_', ' ') : 'No allergies set',
    ],
    ['budget', 'rupee', money(me.budget) + ' per order'],
  ]) {
    $(id).innerHTML = '<i>' + icon(key) + '</i>' + escape(value)
  }
}
function track(o, force = false) {
  let item = statuses.get(o.order_id)
  if (!item && !force) return
  if (!item) {
    item = bubble('status')
    statuses.set(o.order_id, item)
  }
  item.textContent = o.order_id + '  ·  ' + o.status.replaceAll('_', ' ') + '  ·  ' + money(o.total)
  if (['PLACED', 'ACCEPTED'].includes(o.status))
    button(item, 'Cancel order', () => ask('Cancel order ' + o.order_id))
}
let lastUpdate = 0
function applyState(data) {
  lastUpdate = Date.now()
  if (!cart || data.cart.revision > cart.revision) renderCart(data.cart)
  orders = data.orders
  orders.forEach((o) => track(o))
}
async function live(signal) {
  // Some proxies buffer a stream. Keep active tracking usable in that case.
  let polling = false
  const timer = setInterval(async () => {
    if (polling || document.hidden || signal.aborted) return
    const active = orders.some((o) => !['DELIVERED', 'CANCELLED'].includes(o.status))
    if (Date.now() - lastUpdate < (active ? 4500 : 20000)) return
    polling = true
    try {
      const [nextCart, nextOrders] = await Promise.all([json('cart'), json('orders')])
      if (!signal.aborted) applyState({ cart: nextCart, orders: nextOrders })
    } catch {
      /* The stream will retry. */
    } finally {
      polling = false
    }
  }, 2500)
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })
  while (!signal.aborted) {
    try {
      await stream(await api('events', null, signal), (type, data) => {
        if (type !== 'state' || signal.aborted) return
        applyState(data)
      })
    } catch (e) {
      if (e.status === 401) {
        clearInterval(timer)
        notify('Session expired. Reload to start again.')
        return
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 2500))
  }
}
async function start(newToken) {
  feed?.abort()
  me = null
  orders = []
  $('cart').replaceChildren()
  ready(false)
  clearChat()
  token = newToken
  if (!token)
    token = (await json('eval/token', { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 })).token
  sessionStorage.setItem('twiggy', token)
  try {
    me = await json('profile')
  } catch (e) {
    if (e.status === 401) return start(null)
    throw e
  }
  renderProfile()
  renderCart(await json('cart'))
  orders = await json('orders')
  orders.filter((o) => !['CANCELLED', 'DELIVERED'].includes(o.status)).forEach((o) => track(o, true))
  feed = new AbortController()
  live(feed.signal)
  ready(true)
}
function ready(enabled) {
  document
    .querySelectorAll(
      'header button, .toolbar button, .send, .quick button, .ideas button, aside button:not(#closeCart), .status button',
    )
    .forEach((b) => {
      b.disabled = !enabled
    })
  $('composer').setAttribute('aria-busy', String(!enabled))
}
async function ask(message, display = message) {
  if (busy || !me || !message.trim()) return
  busy = true
  toggleCart(false)
  $('modal').close()
  $('message').value = ''
  ready(false)
  document.querySelectorAll('.actions button').forEach((b) => (b.disabled = true))
  bubble('mine', display)
  const previousReview = review
  review = null
  const el = bubble('answer')
  el.innerHTML =
    '<b>' +
    art('genie') +
    'Genie</b><details class="trace"><summary>Thinking…</summary></details><div class="reply"></div><div class="actions"></div>'
  const trace = el.querySelector('details'),
    reply = el.querySelector('.reply'),
    actions = el.querySelector('.actions')
  let count = 0,
    result
  try {
    await stream(await api('chat', { message, review: previousReview }), (type, data) => {
      if (type === 'tool') {
        const item = document.createElement('div')
        item.textContent =
          (data.ok ? '✓ ' : '× ') +
          data.name +
          ' · ' +
          (data.ok ? data.detail : 'blocked') +
          ' · ' +
          data.ms +
          ' ms'
        trace.append(item)
        trace.firstChild.textContent =
          ++count + ' tool ' + (count === 1 ? 'call' : 'calls') + ' · ' + data.name.replaceAll('_', ' ')
      }
      if (type === 'delta') reply.textContent += data
      if (type === 'error') throw Error(data)
      if (type === 'done') result = data
      bottom()
    })
    if (!result) throw Error('Reply interrupted. Please review your cart.')
    if (!count) trace.remove()
    review = result.review ?? null
    if (result.cart) {
      const c = result.cart
      reply.classList.add('receipt')
      reply.replaceChildren()
      const row = (label, value) => {
        const line = document.createElement('div')
        line.className = 'row'
        const right = document.createElement('strong')
        right.textContent = value
        line.append(label, right)
        reply.append(line)
      }
      row(c.restaurant.name, c.eta_minutes + ' min')
      for (const x of c.items) row(x.quantity + ' × ' + x.name, money(x.subtotal))
      row('Total', money(c.total))
      const address = document.createElement('p')
      address.textContent = 'Deliver to ' + c.address
      reply.append(
        address,
        c.total > 2000 ? 'Over ₹2,000. I’ll ask twice. Place this order?' : 'Place this order?',
      )
    }
    if (['preview', 'again'].includes(result.kind)) {
      button(
        actions,
        result.kind === 'again' ? 'Yes, confirm again' : 'Yes, place order',
        () => ask('yes'),
        true,
      )
      button(actions, 'No thanks', () => ask('no'))
    }
    result.options?.forEach((d) => {
      const qty = result.quantity || 1
      const label = (qty > 1 ? qty + ' × ' : '') + d.name
      button(actions, label + ' · ' + money(d.price * qty), () => ask('Add ' + qty + ' ' + d.id, label))
    })
    renderCart(await json('cart'))
    if (result.order_id) {
      orders = await json('orders')
      const o = orders.find((o) => o.order_id === result.order_id)
      if (o) track(o, true)
    }
    if (voice && window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(result.text)
      u.lang = 'en-IN'
      speechSynthesis.speak(u)
    }
  } catch (e) {
    trace.remove()
    reply.textContent = e.message
  } finally {
    busy = false
    ready(true)
    actions.querySelectorAll('button').forEach((b) => {
      b.disabled = false
    })
    bottom()
  }
}
function modal(title, html) {
  $('body').innerHTML = '<h2>' + title + '</h2>' + html + '<p id="error" role="alert" class="error"></p>'
  if (!$('modal').open) $('modal').showModal()
}
function edit() {
  if (!me || busy) return
  const choices = (list, current) =>
    list
      .map(
        (x) =>
          '<option value="' +
          x +
          '" ' +
          (x === current ? 'selected' : '') +
          '>' +
          (dietNames[x] || x) +
          '</option>',
      )
      .join('')
  modal(
    'Delivery & preferences',
    '<form id="settings"><label>City<select name="city">' +
      choices(['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'], me.city) +
      '</select></label>' +
      '<label>Delivery address<input name="address" required maxlength="180" value="' +
      escape(me.address) +
      '"></label>' +
      '<label>Diet<select name="diet">' +
      choices(Object.keys(dietNames), me.diet) +
      '</select></label>' +
      '<label>Allergens, separated by commas<input name="allergens" placeholder="Peanut, dairy, gluten" value="' +
      escape(me.allergens.join(', ')) +
      '"></label>' +
      '<p>Menu labels cover peanut, tree nut, dairy, gluten, egg, soy and shellfish. Other allergies block ordering.</p>' +
      '<label>Order limit (₹)<input type="number" min="1" max="100000" required name="budget" value="' +
      me.budget +
      '"></label>' +
      '<details><summary>Precise delivery coordinates</summary><p>Without coordinates, ETA uses the city centre.</p><label>Latitude<input type="number" step="any" name="lat" value="' +
      (me.lat ?? '') +
      '"></label><label>Longitude<input type="number" step="any" name="lng" value="' +
      (me.lng ?? '') +
      '"></label></details>' +
      (cart?.items.length ? '<p>Saving clears your cart and current preview.</p>' : '') +
      '<button class="primary">Save preferences</button></form>',
  )
  const form = $('settings')
  form.elements.city.onchange = (e) => {
    form.elements.address.value = e.target.value + ' city centre'
    form.elements.lat.value = form.elements.lng.value = ''
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    const p = Object.fromEntries(new FormData(form))
    p.budget = Number(p.budget)
    p.allergens = p.allergens
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const key of ['lat', 'lng'])
      if (p[key]) p[key] = Number(p[key])
      else delete p[key]
    try {
      me = await json('profile', p)
      renderProfile()
      renderCart(await json('cart'))
      clearChat()
      $('modal').close()
    } catch (e) {
      notify(e.message)
    }
  }
}
function login(signup = false) {
  if (busy || !me) return
  if (me.email) {
    json('logout', {})
      .then(() => start(null))
      .catch((e) => notify(e.message))
    return
  }
  modal(
    signup ? 'Create account' : 'Welcome back',
    '<p>Use a demo email and a unique password. Guest carts don’t transfer. This demo can reset when the server restarts.</p><form id="account"><label>Email<input name="email" type="email" autocomplete="email" required></label><label>Password<input name="password" type="password" minlength="8" maxlength="128" placeholder="At least 8 characters" autocomplete="' +
      (signup ? 'new-password' : 'current-password') +
      '" required></label><button class="primary">' +
      (signup ? 'Create account' : 'Sign in') +
      '</button></form>',
  )
  button($('body'), signup ? 'Already registered? Sign in' : 'Create account', () => login(!signup))
  $('account').onsubmit = async (e) => {
    e.preventDefault()
    const obj = Object.fromEntries(new FormData(e.target))
    if (signup) {
      const { revision, email, ...profile } = me
      obj.profile = profile
    }
    try {
      const next = await json(signup ? 'signup' : 'login', obj)
      $('modal').close()
      await start(next.token)
    } catch (e) {
      notify(e.message)
    }
  }
}
$('orders').onclick = async () => {
  try {
    orders = await json('orders')
  } catch (e) {
    notify(e.message)
    return
  }
  modal('Your orders', orders.length ? '' : '<p>Your orders will appear here after confirmation.</p>')
  for (const o of orders) {
    const line = document.createElement('div')
    line.className = 'line'
    line.innerHTML =
      '<b>' +
      escape(o.restaurant.name) +
      ' · ' +
      money(o.total) +
      '</b><p>' +
      escape(o.items.map((x) => x.quantity + ' × ' + x.name).join(', ')) +
      '</p>' +
      escape(o.status.replaceAll('_', ' '))
    button(line, 'Track', () => ask('Track ' + o.order_id))
    if (o.status !== 'CANCELLED' && o.items.length === 1 && !cart.items.length)
      button(line, 'Order again', () => ask('Reorder ' + o.order_id, 'Order ' + o.items[0].name + ' again'))
    $('body').append(line)
  }
}
$('composer').onsubmit = (e) => {
  e.preventDefault()
  ask($('message').value.trim())
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button')
  if (b?.dataset.ask) ask(b.dataset.ask)
  if (b?.dataset.edit)
    ask(
      +b.dataset.n ? 'Make it ' + b.dataset.n + ' ' + b.dataset.edit : 'Remove ' + b.dataset.edit,
      b.getAttribute('aria-label') + (+b.dataset.n ? ' to ' + b.dataset.n : ' to zero'),
    )
})
$('profile').onclick = $('location').onclick = $('edit').onclick = edit
const drawer = document.querySelector('aside')
function toggleCart(open) {
  const wasOpen = drawer.classList.contains('open')
  drawer.classList.toggle('open', open)
  $('bag').setAttribute('aria-expanded', String(open))
  document.querySelector('header').inert = document.querySelector('.workspace').inert = open
  if (open) $('closeCart').focus()
  else if (wasOpen) $('bag').focus()
}
$('bag').onclick = () => toggleCart(true)
$('closeCart').onclick = () => toggleCart(false)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('modal').open) toggleCart(false)
})
matchMedia('(max-width:900px)').addEventListener('change', () => toggleCart(false))
$('close').onclick = () => $('modal').close()
$('login').onclick = () => login()
$('new').onclick = $('home').onclick = async () => {
  if (busy) return
  try {
    await json('reset', {})
    clearChat()
    $('message').focus()
  } catch (e) {
    notify(e.message)
  }
}
$('voice').onclick = () => {
  if (!window.speechSynthesis) return notify('Speech playback is unavailable in this browser.')
  voice = !voice
  $('voice').setAttribute('aria-pressed', voice)
  if (!voice) speechSynthesis.cancel()
  notify(voice ? 'Spoken replies on' : 'Spoken replies off')
}
$('mic').onclick = () => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
  if (!Recognition) return notify('Voice input needs a browser with speech recognition.')
  const r = new Recognition()
  r.lang = 'en-IN'
  r.onresult = (e) => {
    $('message').value = e.results[0][0].transcript
    $('message').focus()
    notify('Check the text, then send.')
  }
  r.onerror = () => notify('Voice input unavailable. Try typing instead.')
  try {
    r.start()
    notify('Listening…')
  } catch {
    notify('Voice input unavailable. Try typing instead.')
  }
}
function menuList(title, caption, rows, choose, back) {
  modal(
    escape(title),
    '<p></p><input type="search" aria-label="Filter menu" placeholder="Search this list"><div class="menu"></div>',
  )
  const root = $('body')
  root.querySelector('p').textContent = caption
  const input = root.querySelector('input')
  if (back) {
    const holder = document.createElement('div')
    button(holder, 'All restaurants', back)
    input.before(holder)
  }
  const list = root.querySelector('.menu')
  function filter() {
    list.replaceChildren()
    const q = input.value.toLowerCase().trim()
    for (const row of rows) {
      if (!(row.name + ' ' + row.details).toLowerCase().includes(q)) continue
      const item = document.createElement('button')
      const label = document.createElement('strong')
      const details = document.createElement('span')
      const price = document.createElement('span')
      label.textContent = row.name
      details.textContent = row.details
      price.textContent = row.right
      item.append(label, details, price)
      item.onclick = () => choose(row)
      list.append(item)
    }
    if (!list.childElementCount)
      list.textContent = q
        ? 'No matches. Try a shorter search.'
        : 'No matches within your current preferences.'
  }
  input.oninput = filter
  filter()
}
$('browse').onclick = async () => {
  if (!me || busy) return
  const session = token
  try {
    const { restaurants } = await json('tools/search_restaurants', {
      per_restaurant: 1,
      restaurant_id: cart.restaurant?.id,
    })
    if (session !== token || busy) return
    const show = () =>
      menuList(
        'Browse menus',
        me.city + ' · ' + dietNames[me.diet] + ' · Up to ' + money(me.budget),
        restaurants.map((r) => ({
          id: r.id,
          name: r.name,
          right: '★ ' + r.rating,
          details: r.cuisine + ' · From ' + money(r.min_price) + ' · ' + r.eta_minutes + ' min+',
        })),
        async (r) => {
          try {
            const { dishes } = await json('tools/get_menu', { restaurant_id: r.id })
            if (!$('modal').open || session !== token || !$('body').querySelector('.menu')) return
            menuList(
              r.name,
              'Choose a dish to review it in your cart.',
              dishes.map((d) => ({
                id: d.id,
                name: d.name,
                right: '+ ' + money(d.price),
                details:
                  d.veg_type +
                  ' · ' +
                  d.eta_minutes +
                  ' min · Spice ' +
                  d.spice_level +
                  '/5' +
                  (d.allergens.length ? ' · Contains ' + d.allergens.join(', ').replaceAll('_', ' ') : ''),
              })),
              (d) => ask('Add 1 ' + d.id, 'Add ' + d.name),
              show,
            )
          } catch (e) {
            notify(e.message)
          }
        },
      )
    show()
  } catch (e) {
    notify(e.message)
  }
}
ready(false)
start(token).catch((e) => notify(e.message))
