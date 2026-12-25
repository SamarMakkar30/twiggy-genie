import { once } from 'node:events'
process.env.DB_PATH = ':memory:'
process.env.GENIE_LLM = 'local'
const { server } = await import('../src/server.js')
server.listen(0, '127.0.0.1')
await once(server, 'listening')
// Only the explicit eval command can target the published simulator.
const live = process.argv[1]?.replaceAll('\\', '/').endsWith('/test/eval.js') && process.argv.includes('--live')
export const base = live
  ? 'https://twiggy-genie-gjn3.onrender.com'
  : 'http://127.0.0.1:' + server.address().port
export function close() {
  server.close()
  server.closeAllConnections()
}
export async function request(path, token, body) {
  const res = await fetch(base + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw Error(res.status + ' ' + (await res.text()))
  if (path !== 'chat') return res.json()
  const events = (await res.text())
    .trim()
    .split('\n\n')
    .filter((s) => s.startsWith('event: '))
    .map((s) => {
      const [type, json] = s.split('\n')
      return [type.slice(7), JSON.parse(json.slice(6))]
    })
  const end = events.at(-1)
  if (end[0] !== 'done') throw Error(end[1])
  return { ...end[1], tools: events.filter((e) => e[0] === 'tool').map((e) => e[1].name) }
}
export const fresh = async (p = {}) =>
  (await request('eval/token', null, { diet: 'veg', city: 'Bengaluru', allergens: [], budget: 500, ...p }))
    .token
export const say = (token, message) => request('chat', token, { message })
