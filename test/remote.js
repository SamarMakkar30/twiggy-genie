// A standalone MCP client. Use only against a Twiggy simulation.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import assert from 'node:assert/strict'
const base = process.argv[2] || 'http://127.0.0.1:3000'
const response = await fetch(new URL('/api/eval/token', base), {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ diet: 'veg', city: 'Bengaluru', budget: 500, allergens: ['peanut'] }),
})
assert.equal(response.status, 200)
const { token } = await response.json()
const client = new Client({ name: 'twiggy-smoke', version: '1.0.0' })
await client.connect(
  new StreamableHTTPClientTransport(new URL('/mcp', base), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  }),
)
try {
  const { tools } = await client.listTools()
  console.log(
    'Discovered',
    tools.map((t) => t.name),
  )
  assert.equal(tools.length, 8)
  async function call(name, args = {}, blocked = false) {
    const result = await client.callTool({ name, arguments: args })
    assert.equal(Boolean(result.isError), blocked, name)
    console.log(name, blocked ? 'correctly blocked' : result.structuredContent.status || 'OK')
    return result.structuredContent
  }
  await call('search_restaurants', { cuisine: 'South Indian' })
  await call('get_menu', { restaurant_id: 'R001' })
  await call('add_to_cart', { dish_id: 'D0002' }, true)
  await call('add_to_cart', { dish_id: 'D0001' })
  assert.equal((await call('view_cart')).total, 343)
  await call('place_order', { confirmation_id: 'invalid' }, true)
  const { confirmation_id } = await call('preview_order')
  console.log('Preview verified. Approving the simulated test fixture.')
  const { order_id } = await call('place_order', { confirmation_id })
  await call('place_order', { confirmation_id }, true)
  await call('track_order', { order_id })
  await call('cancel_order', { order_id })
} finally {
  await client.close()
}
