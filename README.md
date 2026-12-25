# Twiggy Genie

[![Verify Twiggy](https://github.com/SamarMakkar30/twiggy-genie/actions/workflows/checks.yml/badge.svg)](https://github.com/SamarMakkar30/twiggy-genie/actions/workflows/checks.yml)

[Open the live app](https://twiggy-genie-gjn3.onrender.com/) · [Architecture](ARCHITECTURE.md) · [Per-intent results](test/results.json) · [Walkthrough](WALKTHROUGH.md) · [Test coverage](QA.md)

A simulated Indian food delivery service with a per-user Commerce API, a remote MCP server and a streaming web client. The [competition dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) supplies 120 restaurants, 3,000 dishes and 40 intents. All original IDs are preserved. There are no payments or real deliveries. Use fictional addresses.

**Remote Streamable HTTP endpoint** — `https://twiggy-genie-gjn3.onrender.com/mcp`. Use POST with a bearer token. Opening this URL in a browser without authentication correctly returns 401.

## Try the app

For a quick tour, choose **Browse menus**, search for **Chaat Hub 1**, then search for **dosa**. Select a dish to see the receipt. Choose **No thanks** to keep the cart without placing the order, or **Yes, place order** to start simulated delivery. The cart button opens the same controls on small screens.

1. Open the link. The isolated guest starts in Bengaluru with a vegetarian diet and a ₹500 order limit. Select the city or profile icon to edit your address, coordinates, diet, allergens and budget. Saving clears the cart. Sign in or create an account for repeat visits while the instance is running.
2. Ask “Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian”. Expand the tool trace. Check the total and ETA. Say “yes” only if you want to place the simulated order. Track the status in chat.
3. For edits, start a fresh cart, set the limit to ₹1,500 and try “Order spicy paneer”, “make it two”, then “swap the paneer for something less spicy”. Each edit invalidates the previous preview. “New chat” preserves your cart. “Clear cart” removes it.
4. Try “my usual” after a single-dish order. “Show vegetarian options under ₹300” followed by “the first one” works too. The microphone fills the message box for review. The speaker toggles read-aloud. Both depend on browser speech support. Basic Hinglish includes “kuch teekha 300 ke andar”, “meetha” and “haan”.

**Hosting limits.** The free Render web service can cold-start. Its SQLite filesystem is temporary across restarts, spin-downs and redeploys. If a prior session is gone, reload and create a fresh token. Local SQLite persists between restarts. Use a durable database before relying on long-term accounts. [Render free service details](https://render.com/docs/free)

## Run on Windows, macOS or Linux

Use Node 24.15.0 and npm. No API key or separate database server is needed.

```sh
git clone https://github.com/SamarMakkar30/twiggy-genie.git
cd twiggy-genie
npm ci --ignore-scripts
npm start
```

Open [localhost:3000](http://127.0.0.1:3000). In a second terminal inside the project:

```sh
npm test
npm run eval
# Optional replay on Render (simulated orders)
npm run eval -- --live
node test/remote.js http://127.0.0.1:3000
node test/remote.js https://twiggy-genie-gjn3.onrender.com
```

The first two commands run their own loopback server with in-memory SQLite. The standalone SDK client creates a fresh eval user, discovers tools and exercises all eight. Its test includes an explicitly simulated approval, replay rejection and cancellation. Use it only on this simulator.

## Get a test token

Each request creates a separate user. Tokens last 24 hours or until logout or loss of the hosting instance. Never commit a token.

```powershell
$base = 'https://twiggy-genie-gjn3.onrender.com'
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body
$headers = @{Authorization = "Bearer $($session.token)"}
Invoke-RestMethod -Uri "$base/api/cart" -Headers $headers
```

```sh
curl -X POST https://twiggy-genie-gjn3.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The response is `{"token":"..."}`. Copy the token privately into your client. For MCP Inspector, select Streamable HTTP, use the endpoint above, connect through its proxy and set the Authorization header to `Bearer <token>`. For direct browser connections from a different origin, explicitly set the server's `INSPECTOR_ORIGIN` to the exact trusted origin. For Cursor, use the following local MCP configuration with a fresh token.

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-genie-gjn3.onrender.com/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

### Tool contract

The SDK publishes both input and output schemas via `tools/list`. Every call uses the authenticated owner's profile. Menu and search results omit incompatible dishes. Tool failures set `isError`. The equivalent JSON commerce endpoint for each tool is `POST /api/tools/<tool_name>` with the same input.

| Tool | Example input | Result or rule |
|---|---|---|
| search_restaurants | `{"cuisine":"South Indian","veg":true,"min_rating":4,"max_price":350,"max_eta_minutes":45}` | Restaurants with matching dish IDs, price and ETA. Use dish_query for dish names, query for broader matching, veg_type for a specific type and min_spice or max_spice for levels 0–5. Also supports diet, jain, exclude_allergens, max_total, limit and include_closed. |
| get_menu | `{"restaurant_id":"R001"}` | Restaurant, deliverability, filtered dishes |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` | One restaurant at a time. Use mode set for absolute counts, zero to remove, clear true to empty or replace_dish_id to swap. |
| view_cart | `{}` | Items, revision, total, delivery address and ETA |
| preview_order | `{}` | Current cart, confirmation_id, expiry and double-confirmation flag |
| place_order | `{"confirmation_id":"<from preview>"}` | Call after approval. Above ₹2,000 the first approval returns CONFIRM_AGAIN and a new ID. Ask again and submit that new ID. |
| track_order | `{}` | Latest order, or pass order_id |
| cancel_order | `{"order_id":"<from placement>"}` | Owner only, while PLACED or ACCEPTED |

Additional routes include `POST /api/signup` with email, password (8–128 characters) and a profile shaped like the eval body. Login uses `POST /api/login` with email and password. Both return a token. Use `POST /api/logout` to revoke it. GET or POST a full profile at `/api/profile`. Read `/api/cart` and `/api/orders`. POST `{"message":"something spicy"}` to `/api/chat` for tool, delta and done events. GET `/api/events` streams cart and order updates. Only signup, login, eval tokens, static assets and `/health` are public.

Cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Diet is one of veg, nonveg, eggetarian or jain. Labels cover peanut, tree_nut, dairy, soy, gluten, shellfish and egg. Unknown profile allergens block orders. Allergen safety is limited to catalogue labels, which cannot establish cross-contact safety. The budget is a hard total cap, default ₹500. Only a profile change can raise it.

## Evaluation

Local Node 24.15.0, Windows, default deterministic planner, all supplied intents on 25 December 2026. [Recorded output](test/results.json).

| Metric | Observed |
|---|---:|
| Successful cases | 35/40 (87.5%) |
| Measured constraint violations | 0 |
| Mean MCP tool calls per case | 3.20 |
| Mean end-to-end time per case | 449.05 ms |
| 95th percentile time | 713 ms |
| Unavailable requests with an empty cart and no order | 5 |
| Other unresolved requests | 0 |
| Model API cost for the run | US$0 |

The script starts each case with an isolated token, sends its original text through the streaming HTTP chat route, records actual MCP tool calls and checks cart IDs against the input catalogue. For expected confirmations, it checks that nothing was placed first, sends yes after a valid preview and verifies the stored order. Timings include the chat, any scripted confirmation, streaming and verification reads. They exclude startup and token creation. The cost excludes host resources. Rerun times vary. These are sample results, not hidden-test scores. The 40 examples include repeated phrasings.

**Five unfulfilled requests.** Cases 15 and 29 ask for chicken biryani in Delhi and Pune. Cases 20 and 34 ask for dessert in Mumbai and Hyderabad. Those cities have no open restaurant of the requested category. Case 5 requests ten paneer biryanis in Pune with ₹400 available and expects a second confirmation. No valid cart reaches that step. All five remain failures under the strict rubric. Genie now checks for affordable alternatives and waits for the user to choose. A separate test uses six D0001 portions at ₹343 each to exercise the actual ₹2,058 double approval. Case 6 names a restaurant absent from the seed. Direct tests also cover the actual injected restaurant records.

The evaluator checks the seed independently for the requested dish or dessert category, location, availability, quantity and price. Unavailable cases stay in the denominator. The script exits unsuccessfully on a constraint violation, runtime error or unexplained miss. The hidden competition cases are separate.

## Deployment and configuration

The live service tracks main on Render, Singapore, free plan. Build with `npm ci --ignore-scripts --no-audit && npm test`, run `npm start`, set `NODE_VERSION=24.15.0`, `HOST=0.0.0.0` and check `/health`. Render supplies PORT. Locally HOST defaults to 127.0.0.1, PORT to 3000, DB_PATH to twiggy.sqlite and STEP_MS to 15000.

Genie uses a deterministic, catalogue-aware planner for the hosted demo and evals. It understands common English requests and limited Hinglish, and can miss unusual wording or complex multi-item instructions. Optionally set `GENIE_LLM=gemini`, `GEMINI_API_KEY` and optionally `GEMINI_MODEL` on your own server to interpret unrecognized requests as search suggestions. This sends the unmatched message to Google. The optional fallback has not been validated with a live key and cannot authorize an order. No provider key is bundled.

