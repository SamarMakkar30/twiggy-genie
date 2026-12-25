// Run against a fresh in-memory store. No purchase or real microphone access.
import { chromium } from 'playwright'
import { base, close } from './harness.js'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL })
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
page.setDefaultTimeout(7000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (r.status() >= 400 && !r.url().endsWith('/api/login')) errors.push(r.url() + ' ' + r.status())
})
const el = (selector) => page.locator(selector)
const click = (selector) => el(selector).last().click()
const btn = (name) => page.getByRole('button', { name, exact: true }).last().click()
const shown = (selector) => el(selector).last().waitFor({ state: 'visible' })
const ready = () => shown('#composer[aria-busy=false]')
const shot = (name) => page.screenshot({ path: 'screenshots/' + name + '.png', fullPage: true })
const check = (title) => console.log('UI check passed — ' + title)
const cartCount = async (n) => assert.equal(await el('#count').innerText(), String(n))
async function turn(action) {
  const count = await el('.answer').count()
  await action()
  await el('.answer').nth(count).waitFor()
  await ready()
  const text = await el('.reply').last().innerText()
  assert.ok(text.trim() && !/Unexpected error|interrupted|Invalid tool request/.test(text), text)
  return text
}
async function type(message, enter = false) {
  await el('#message').fill(message)
  return turn(() => (enter ? el('#message').press('Enter') : btn('Send')))
}
async function newChat() {
  await click('#new')
  await shown('#intro')
}
async function save(city, diet, allergens, limit) {
  await el('[name=city]').selectOption(city)
  await el('[name=diet]').selectOption(diet)
  await el('[name=address]').fill('Example Road, ' + city)
  await el('[name=allergens]').fill(allergens)
  await el('[name=budget]').fill(String(limit))
  await btn('Save preferences')
  await el('dialog').waitFor({ state: 'hidden' })
  assert.equal(await el('#city').innerText(), city)
}
async function fits() {
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'body,header,main,footer,#intro,.workspace,.toolbar,aside,#messages,.ideas,dialog,.quick',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.id || el.className || el.tagName, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(overflow, [])
}

try {
  await mkdir('screenshots', { recursive: true })
  await page.goto(base)
  await ready()
  await page.evaluate(() => document.fonts.ready)
  assert.ok(
    await page.evaluate(
      () => document.fonts.check('15px Jakarta') && document.fonts.check('italic 36px Fraunces'),
    ),
  )
  await fits()
  await shot('desktop')
  await btn('Sign in')
  await btn('Create account')
  await btn('Already registered? Sign in')
  await btn('Create account')
  const password = randomUUID()
  const credentials = async (pw) => {
    await el('[name=email]').fill('qa@example.test')
    await el('[name=password]').fill(pw)
    await click('#account button')
  }
  await credentials(password)
  await btn('Sign out')
  await btn('Sign in')
  await credentials('invalid-test')
  await shown('#error:not(:empty)')
  assert.match(await el('#error').innerText(), /Invalid email or password/)
  await credentials(password)
  await shown('#login:text("Sign out")')
  await ready()
  await btn('Orders')
  await shown('dialog p:text("Your orders will appear")')
  await btn('Close dialog')
  check('registration, wrong password, logout, login, empty history')
  await click('#location')
  await click('#settings summary')
  await save('Mumbai', 'jain', 'peanuts, milk', 750)
  assert.match(await el('#allergens').innerText(), /peanut, dairy/)
  await btn('Edit preferences')
  await save('Bengaluru', 'veg', '', 3000)
  await btn('Profile and preferences')
  assert.equal(await el('[name=budget]').inputValue(), '3000')
  await page.keyboard.press('Escape')
  check('profile shortcuts, city switch, diet, allergy aliases, budget, coordinates disclosure')
  await btn('Browse menus')
  const filter = el('input[type=search]')
  await filter.fill('zzzz')
  await shown('.menu:text("No matches")')
  await filter.fill('chaat hub 1')
  await click('.menu button')
  await btn('All restaurants')
  await click('.menu button:has-text("Chaat Hub 1")')
  await shown('.menu button:has-text("Spice")')
  await filter.fill('dosa')
  await shot('menu')
  await turn(() => el('.menu button').first().click())
  await cartCount(1)
  await click('summary')
  await shown('.trace[open] div:text("preview_order")')
  await turn(() => click('[aria-label^=Increase]'))
  await cartCount(2)
  await turn(() => click('[aria-label^=Decrease]'))
  await cartCount(1)
  await turn(() => btn('Review order'))
  await turn(() => btn('No thanks'))
  await cartCount(1)
  await turn(() => click('[aria-label^=Decrease]'))
  await cartCount(0)
  check('menu filter, back, dish selection, tool trace, +/−, review, decline, remove')
  for (const name of [
    'Something spicy',
    'Light & healthy',
    'Sweet treats',
    'Under ₹200',
    'Within 25 min',
    'Surprise me',
  ]) {
    await newChat()
    await turn(() => btn(name))
    if (name.startsWith('Under') || name.startsWith('Within')) {
      await turn(() => el('.actions button:enabled').first().click())
    }
    await cartCount(1)
    await turn(() => btn('Clear cart'))
    await cartCount(0)
    check(name)
  }
  await click('#home')
  await shown('#intro')
  await type('add 6 D0001', true)
  await cartCount(6)
  await shot('review')
  assert.match(await turn(() => btn('Yes, place order')), /again/)
  await cartCount(6)
  assert.match(await turn(() => btn('Yes, confirm again')), /placed/)
  await cartCount(0)
  await turn(() => btn('Cancel order'))
  await shown('.status:text("CANCELLED")')
  check('home, keyboard submit, double approval, cancellation')
  await type('add D0001')
  await turn(() => btn('Yes, place order'))
  await btn('Orders')
  await turn(() => el('dialog button:text-is("Track")').first().click())
  await btn('Orders')
  await turn(() => btn('Order again'))
  await cartCount(1)
  await turn(() => btn('Clear cart'))
  check('send, order history, tracking and reorder')
  await newChat()
  await btn('Read replies aloud')
  await shown('#voice[aria-pressed=true]')
  await btn('Read replies aloud')
  await shown('#voice[aria-pressed=false]')
  await btn('Voice input')
  await shown('#notice:not(:empty)')
  check('speech toggle and microphone notice only')
  for (const width of [1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 844 })
    await fits()
    await shot('width-' + width)
    if (width <= 900) {
      await btn('View cart')
      await fits()
      await btn('Close cart')
      await btn('View cart')
      await page.keyboard.press('Escape')
      await el('aside').waitFor({ state: 'hidden' })
    }
    check('viewport ' + width)
  }
  await type('add D0001')
  await btn('View cart')
  await fits()
  await turn(() => btn('Review order'))
  await fits()
  await turn(() => btn('No thanks'))
  await btn('View cart')
  await turn(() => btn('Clear cart'))
  await cartCount(0)
  assert.deepEqual(errors, [])
  check('mobile checkout, decline and clear without overflow or page errors')
} catch (e) {
  await shot('failure').catch(() => {})
  console.error('UI failure', e.message, errors)
  throw e
} finally {
  await browser.close()
  close()
}
