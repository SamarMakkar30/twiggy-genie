import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'

export class Problem extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
export function check(ok, message, status) {
  if (!ok) throw new Problem(message, status)
}
export const centers = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
}
export const diets = z.enum(['veg', 'nonveg', 'eggetarian', 'jain'])
export const known = ['peanut', 'tree_nut', 'dairy', 'soy', 'gluten', 'shellfish', 'egg']
export const aliases = {
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  cashews: 'tree_nut',
  almonds: 'tree_nut',
  walnuts: 'tree_nut',
  walnut: 'tree_nut',
  shrimp: 'shellfish',
  prawns: 'shellfish',
  crab: 'shellfish',
  curd: 'dairy',
  paneer: 'dairy',
  lactose: 'dairy',
  nuts: 'tree_nut',
  tree_nuts: 'tree_nut',
  milk: 'dairy',
  eggs: 'egg',
  soya: 'soy',
  wheat: 'gluten',
  prawn: 'shellfish',
  cashew: 'tree_nut',
  almond: 'tree_nut',
}
export function normalize(s) {
  const key = s.toLowerCase().trim().replace(/[ -]/g, '_')
  return Object.hasOwn(aliases, key) ? aliases[key] : key
}
export function exclusions(values) {
  return [
    ...new Set(
      values.flatMap((a) => (/^nuts?$/i.test(a.trim()) ? ['peanut', 'tree_nut'] : [normalize(a)])),
    ),
  ]
}
export const allergies = z.array(z.string().trim().min(1).max(40)).max(24)
export const profileSchema = z.strictObject({
  city: z.enum(Object.keys(centers)),
  diet: diets,
  allergens: allergies.default([]),
  budget: z.number().int().min(1).max(100000).default(500),
  address: z.string().trim().min(1).max(180).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
})
export function profile(input) {
  const p = profileSchema.parse(input)
  check((p.lat == null) === (p.lng == null), 'Supply both coordinates.')
  p.allergens = exclusions(p.allergens)
  check(!/[\r\n]/.test(p.address || ''), 'Enter a single-line delivery address.')
  p.address ??= p.city + ' city centre'
  return p
}
export const db = new DatabaseSync(process.env.DB_PATH || 'twiggy.sqlite')
db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA foreign_keys=ON;
 PRAGMA busy_timeout=4000;
 CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY,email TEXT UNIQUE,secret TEXT,profile TEXT NOT NULL,revision INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS sessions(
 digest TEXT PRIMARY KEY,uid INTEGER REFERENCES users,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS cart(
 uid INTEGER REFERENCES users,dish TEXT,qty INTEGER CHECK(qty>0),PRIMARY KEY(uid,dish));
 CREATE TABLE IF NOT EXISTS previews(
 uid INTEGER PRIMARY KEY REFERENCES users,code TEXT UNIQUE,revision INTEGER,expires INTEGER,
 second INTEGER,chat INTEGER);
 CREATE TABLE IF NOT EXISTS orders(
 id TEXT PRIMARY KEY,uid INTEGER REFERENCES users,created INTEGER,snapshot TEXT,cancelled INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS history ON orders(uid,created DESC);
 CREATE TABLE IF NOT EXISTS conversation(uid INTEGER PRIMARY KEY REFERENCES users,state TEXT);
`)
export const get = (sql, ...args) => db.prepare(sql).get(...args)
export const all = (sql, ...args) => db.prepare(sql).all(...args)
export const run = (sql, ...args) => db.prepare(sql).run(...args)
export function atomic(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
export const nonce = () => randomBytes(24).toString('base64url')
export const digest = (t) => createHash('sha256').update(t).digest('hex')
const hash = (pw, salt) =>
  promisify(scrypt)(pw, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
export function session(uid) {
  const token = nonce()
  run('INSERT INTO sessions VALUES(?,?,?)', digest(token), uid, Date.now() + 86400000)
  return { token }
}
export function identify(token) {
  const user = get('SELECT uid FROM sessions WHERE digest=? AND expires>?', digest(token), Date.now())
  check(user, 'Sign in again.', 401)
  return user.uid
}
export function logout(token) {
  run('DELETE FROM sessions WHERE digest=?', digest(token))
}
export function create(p, email = null, secret = null) {
  check(!email || !get('SELECT id FROM users WHERE email=?', email), 'Email already registered.', 409)
  return session(
    run('INSERT INTO users(profile,email,secret) VALUES(?,?,?)', JSON.stringify(profile(p)), email, secret)
      .lastInsertRowid,
  )
}
export async function auth(body, signup) {
  const {
    email,
    password,
    profile: p,
  } = z
    .object({
      email: z.string().trim().email().max(200).toLowerCase(),
      password: z.string().min(8).max(128),
      profile: profileSchema.optional(),
    })
    .parse(body)
  if (signup) {
    const salt = nonce()
    return create(p, email, salt + '.' + (await hash(password, salt)).toString('hex'))
  }
  const u = get('SELECT id,secret FROM users WHERE email=?', email)
  const [salt, key] = (u?.secret || nonce() + '.').split('.')
  const attempt = await hash(password, salt)
  check(u && timingSafeEqual(attempt, Buffer.from(key, 'hex')), 'Invalid email or password.', 401)
  return session(u.id)
}
export function user(uid) {
  const row = get('SELECT profile,email,revision FROM users WHERE id=?', uid)
  return { ...JSON.parse(row.profile), email: row.email, revision: row.revision }
}
export function invalidate(uid) {
  run('UPDATE users SET revision=revision+1 WHERE id=?', uid)
  run('DELETE FROM previews WHERE uid=?', uid)
}
export function update(uid, p) {
  return atomic(() => {
    const next = profile(p)
    run('UPDATE users SET profile=? WHERE id=?', JSON.stringify(next), uid)
    run('DELETE FROM cart WHERE uid=?', uid)
    run('DELETE FROM conversation WHERE uid=?', uid)
    invalidate(uid)
    return user(uid)
  })
}
