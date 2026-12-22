import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { Problem, check, auth, create, logout, identify, update, user } from './store.js'
import { cart, history } from './commerce.js'
import { mcp, invoke } from './tools.js'
import { chat, reset } from './agent.js'

const assets = {
  '/': 'index.html',
  '/app.js': 'app.js',
  '/style.css': 'style.css',
  '/art.svg': 'art.svg',
  '/rupee.ttf': 'rupee.ttf',
  '/jakarta.woff2': '../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2',
  '/fraunces.woff2': '../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2',
}
const mime = {
  js: 'text/javascript',
  html: 'text/html',
  css: 'text/css',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  woff2: 'font/woff2',
}
const buckets = new Map()
function rate(req, path) {
  const ip = process.env.RENDER
    ? String(req.headers['x-forwarded-for'] || req.socket.remoteAddress)
        .split(',')
        .at(-1)
    : req.socket.remoteAddress
  const id = ip + path
  const now = Date.now()
  const item = buckets.get(id)
  if (!item || now > item.until) buckets.set(id, { count: 1, until: now + 60000 })
  else check(++item.count <= (path.includes('eval') ? 150 : 24), 'Try again in a minute.', 429)
  if (buckets.size > 10000) for (const [k, v] of buckets) if (v.until < now) buckets.delete(k)
}
async function read(req) {
  check(req.headers['content-type']?.includes('application/json'), 'Use application/json.', 415)
  const chunks = []
  let size = 0
  for await (const part of req) {
    size += part.length
    check(size <= 65536, 'Request too large.', 413)
    chunks.push(part)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new Problem('Invalid JSON.')
  }
}
function error(e) {
  if (e instanceof Problem) return e
  if (e instanceof z.ZodError)
    return new Problem(e.issues.map((i) => i.path.join('.') + ' ' + i.message).join(', '))
  console.error(e.name, e.message)
  return new Problem('Unexpected error. Please retry.', 500)
}
function stream(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders()
  // Flush past buffering proxies. A colon starts an ignored SSE comment.
  res.write(': ' + ' '.repeat(4096) + '\n\n')
  return (event, data) => res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n')
}
async function handle(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname
  const post = req.method === 'POST'
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'",
  )
  const json = (data, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  try {
    if (req.method === 'GET' && Object.hasOwn(assets, path)) {
      const file = assets[path]
      res.setHeader('Content-Type', mime[file.split('.').at(-1)] + '; charset=utf-8')
      return res.end(readFileSync(new URL('../public/' + file, import.meta.url)))
    }
    if (path === '/health') return json({ ok: true, version: process.env.RENDER_GIT_COMMIT?.slice(0, 12) })
    if (req.headers.origin) {
      const origin = req.headers.origin
      check(
        origin === 'https://' + req.headers.host ||
          (!process.env.RENDER && origin === 'http://' + req.headers.host) ||
          origin === process.env.INSPECTOR_ORIGIN,
        'Untrusted origin.',
        403,
      )
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, DELETE')
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID',
      )
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        return res.end()
      }
    }
    if (post && ['/api/signup', '/api/login', '/api/eval/token'].includes(path)) {
      rate(req, path)
      const body = await read(req)
      return json(path === '/api/eval/token' ? create(body) : await auth(body, path === '/api/signup'))
    }
    const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1] || ''
    const uid = identify(token)
    if (path === '/mcp') {
      if (!post) {
        res.setHeader('Allow', 'POST')
        return json({ error: 'Stateless endpoint. Use POST.' }, 405)
      }
      return await mcp(req, res, uid, await read(req))
    }
    if (req.method === 'GET' && path === '/api/profile') return json(user(uid))
    if (req.method === 'GET' && path === '/api/orders') return json(history(uid))
    if (req.method === 'GET' && path === '/api/cart') return json(cart(uid))
    if (req.method === 'GET' && path === '/api/events') {
      const send = stream(res)
      let previous = ''
      const tick = () => {
        try {
          identify(token)
          const c = cart(uid),
            orders = history(uid)
          const key = JSON.stringify([c.revision, orders.map((o) => [o.order_id, o.status])])
          if (key !== previous) {
            send('state', { cart: c, orders })
            res.write(': ' + ' '.repeat(4096) + '\n\n')
            previous = key
          } else res.write(': ping\n\n')
        } catch {
          res.end()
          clearInterval(timer)
        }
      }
      const timer = setInterval(tick, 1000)
      res.on('close', () => clearInterval(timer))
      tick()
      return
    }
    check(post, 'Unknown route.', 404)
    const body = await read(req)
    if (path === '/api/logout') {
      logout(token)
      return json({ ok: true })
    }
    if (path === '/api/profile') return json(update(uid, body))
    if (path === '/api/reset') {
      reset(uid)
      return json({ ok: true })
    }
    if (path.startsWith('/api/tools/')) return json(invoke(uid, path.slice(11), body))
    if (path === '/api/chat') {
      const message = z.string().trim().min(1).max(800).parse(body.message)
      if (process.env.GENIE_LLM === 'gemini') rate(req, path)
      const send = stream(res)
      try {
        const base = 'http://127.0.0.1:' + req.socket.localPort
        const result = await chat(base, uid, token, message, send, body.review)
        for (const piece of result.text.match(/[\s\S]{1,12}/g)) {
          send('delta', piece)
          if (process.env.FAST_STREAM !== '1') await wait(18)
        }
        send('done', result)
      } catch (e) {
        send('error', error(e).message)
      }
      return res.end()
    }
    throw new Problem('Unknown route.', 404)
  } catch (e) {
    const problem = error(e)
    if (problem.status === 401) res.setHeader('WWW-Authenticate', 'Bearer')
    if (!res.headersSent) json({ error: problem.message }, problem.status)
    else res.end()
  }
}
export const server = createServer(handle)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  server.listen(
    Number(process.env.PORT) || 3000,
    process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1'),
    () => {
      console.log('Twiggy listening on port', server.address().port)
    },
  )
