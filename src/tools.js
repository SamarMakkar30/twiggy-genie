import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Problem, nonce, allergies, diets } from './store.js'
import { execute, stages } from './commerce.js'

const s = z.string(),
  n = z.number(),
  b = z.boolean(),
  positive = n.int().positive()
const restaurantId = s.regex(/^R\d{3}$/),
  dishId = s.regex(/^D\d{4}$/)
const venue = z.object({
  id: restaurantId,
  name: s,
  city: s,
  cuisine: s,
  is_open: b,
  rating: n,
  open_hours: s,
  lat: n,
  lng: n,
  price_band: n,
  distance_km: n,
  travel_minutes: n,
})
const dish = z.object({
  id: dishId,
  name: s,
  restaurant_id: restaurantId,
  price: n,
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: b,
  allergens: z.array(s),
  spice_level: n,
  rating: n,
  prep_minutes: n,
  eta_minutes: n,
})
const cart = {
  items: z.array(dish.extend({ quantity: n, subtotal: n })),
  restaurant: venue.nullable(),
  total: n,
  budget: n,
  address: s,
  eta_minutes: n,
  revision: n,
}
const order = { ...cart, order_id: s, status: z.enum([...stages, 'CANCELLED']), created_at: s }
const filters = {
  query: s.max(120).optional(),
  dish_query: s.trim().min(1).max(120).optional(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']).optional(),
  diet: diets.optional(),
  veg: b.optional(),
  jain: b.optional(),
  exclude_allergens: allergies.optional(),
  max_price: positive.optional(),
  max_total: positive.optional(),
  min_spice: n.int().min(0).max(5).optional(),
  max_spice: n.int().min(0).max(5).optional(),
  max_eta_minutes: positive.optional(),
  min_dish_rating: n.min(0).max(5).optional(),
}
const revision = n.int().nonnegative().optional()
function spec(description, input, output) {
  return { description, inputSchema: z.strictObject(input), outputSchema: z.object(output) }
}
export const tools = {
  search_restaurants: spec(
    'Search the delivery city. Safe and open by default. ETA is in minutes and prices are INR. Matches include dish IDs. Use dish_query for dish names only and query for venue, cuisine or dish. Spice is 0–5.',
    {
      ...filters,
      city: s.optional(),
      cuisine: s.optional(),
      restaurant_id: restaurantId.optional(),
      min_rating: n.min(0).max(5).optional(),
      dish_id: dishId.optional(),
      include_closed: b.optional(),
      limit: positive.max(20).optional(),
      per_restaurant: positive.max(25).optional(),
    },
    { restaurants: z.array(venue.extend({ min_price: n, eta_minutes: n, matches: z.array(dish) })) },
  ),
  get_menu: spec(
    'List dishes compatible with your profile at a restaurant. Check deliverable before adding.',
    { restaurant_id: restaurantId, ...filters },
    { restaurant: venue, deliverable: b, dishes: z.array(dish) },
  ),
  add_to_cart: spec(
    'Add a dish (quantity defaults to 1). Set mode=set to edit, quantity 0 to remove, clear=true to empty, replace_dish_id for an atomic swap. Pass requested limits.',
    {
      ...filters,
      dish_id: dishId.optional(),
      quantity: n.int().min(0).max(99).optional(),
      restaurant_id: restaurantId.optional(),
      mode: z.enum(['set', 'add']).optional(),
      replace_dish_id: dishId.optional(),
      clear: b.optional(),
      revision,
    },
    cart,
  ),
  view_cart: spec('Read my cart and revision.', {}, cart),
  preview_order: spec(
    'Preview totals and address. Show to the user and wait for explicit yes. Expires in five minutes.',
    { revision },
    { ...cart, confirmation_id: s, expires_at: s, requires_double_confirmation: b },
  ),
  place_order: spec(
    'Only after explicit approval of the preview. CONFIRM_AGAIN requires a second yes and the new ID.',
    { confirmation_id: s.min(1).max(100) },
    {
      ...z.object(order).partial().shape,
      total: n,
      status: z.enum(['PLACED', 'CONFIRM_AGAIN']),
      confirmation_id: s.optional(),
      message: s.optional(),
    },
  ),
  track_order: spec('Get order status. Defaults to most recent.', { order_id: s.optional() }, order),
  cancel_order: spec('Cancel my order before preparation starts.', { order_id: s.min(1) }, order),
}
export function invoke(uid, name, args, chat = false) {
  if (!Object.hasOwn(tools, name)) throw new Problem('Unknown tool.', 404)
  const t = tools[name]
  return t.outputSchema.parse(execute(uid, name, t.inputSchema.parse(args), chat))
}
const internal = nonce()
export async function mcp(req, res, uid, body) {
  const server = new McpServer({ name: 'twiggy', version: '1.0.0' })
  for (const [name, schema] of Object.entries(tools)) {
    server.registerTool(name, schema, async (args) => {
      try {
        const data = invoke(uid, name, args, req.headers['x-genie-internal'] === internal)
        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }
      } catch (e) {
        return {
          isError: true,
          content: [{ type: 'text', text: e instanceof Problem ? e.message : 'Invalid tool request.' }],
        }
      }
    })
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  res.on('close', () => server.close().catch(() => {}))
  await server.connect(transport)
  await transport.handleRequest(req, res, body)
}
export async function connect(base, token, chat = false) {
  const client = new Client({ name: 'genie', version: '1.0.0' })
  const headers = { Authorization: 'Bearer ' + token }
  if (chat) headers['x-genie-internal'] = internal
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', base), { requestInit: { headers } }),
  )
  return client
}
