# Architecture

One Node 24 process serves the browser, HTTP commerce routes and Streamable HTTP MCP endpoint. The web chat uses an official MCP SDK client over loopback HTTP. The client uses the caller’s bearer token. Neither the browser nor an external assistant can provide a user ID.

```mermaid
flowchart TD
  A[Web chat] -->|POST message| B[Genie planner]
  B -->|SDK client| M[POST /mcp]
  X[External MCP client] -->|Bearer token| M
  M --> S[Validated tool handlers]
  R[Commerce HTTP routes] --> S
  S --> C[Commerce rules]
  C --> D[(SQLite)]
  C --> K[Read-only catalogue]
  D --> E[Order simulator and events]
  E -->|SSE| A
```

## Ownership and persistence

- [store.js](src/store.js) creates the schema, hashes passwords using a random salt and scrypt, compares password hashes with timingSafeEqual and stores SHA-256 digests of random bearer tokens. Sessions expire after 24 hours. Each eval token creates a new user. Tokens are sent in headers. The web client uses sessionStorage, so protect the page against script injection.
- A user has many sessions and orders. Cart rows use the compound key (uid, dish). Each user has at most one pending preview and one conversation state. Queries for a specific order require both owner and ID. History returns the latest 30 orders.
- [commerce.js](src/commerce.js) indexes the original JSON at startup. The catalogue is immutable for this process. Mutable data lives in SQLite with foreign keys and WAL. The app is intended for one instance. Local storage survives normal process restarts. Free Render storage is temporary.
- Each tool runs synchronously within a short SQLite transaction. No network request is awaited inside one. The planner sends a revision for cart writes so a concurrent edit can be rejected. Profile updates clear the cart, conversation and pending approval.

## How Genie decides

[agent.js](src/agent.js) parses dish names from the catalogue plus quantities, cuisine, dietary restrictions, budget, timing and a small Hinglish vocabulary. A per-user lock prevents overlapping chat turns. An optional structured-output model can suggest a search term for unclear language. It receives no restaurant descriptions, credentials or tool authority.

1. Handle explicit confirmation or rejection before interpreting food. A pending chat approval can only be used with the matching preview. Ordinary requests never trigger automatic placement.
2. Load the current cart. If an edit lacks a referent or there is no useful food preference, ask one question. Reorders resolve a previous single-dish order and revalidate it against the current profile.
3. Combine saved preferences with the current request. Compute the maximum unit price from remaining total budget and quantity. Search eligible dishes, then rank with dish rating minus ETA/100 minus price/1000. Light meals favour dishes such as idli and lemon rice. Time-of-day ranking uses Indian time for meal and surprise requests. These are preferences, without any nutrition claims. The ranking cannot restore a filtered item.
4. Browse requests return choices. The menu browser calls the same search and menu handlers over HTTP. Selecting a dish sends its ID through the planner and the MCP client. Unavailable dishes can yield alternatives, with no cart write until selection. Store option IDs and limits so “the first one” works. A concrete order or edit calls add_to_cart and preview_order. The web UI streams tool results and reply chunks. These are formatted responses, not generated model tokens.
5. On approval, call place_order. If the tool asks for another confirmation, replace the pending code and wait. The client refreshes the cart and follows order updates.

## Rules at the write boundary

The broad query matches dish names, restaurant names and cuisines. Genie uses dish_query for specific foods so that a restaurant name cannot turn an unrelated dish into a match. Zero is a valid spice level. The veg_type filter selects a single dish classification, whereas diet defines what a person can eat. The commerce service validates direct writes independently. All three API surfaces use the same tool definitions in [tools.js](src/tools.js). The authenticated profile can only be narrowed by request filters. A strict input schema rejects unsupported keys. Passing diet nonveg cannot loosen an existing vegetarian profile.

The server checks the restaurant’s is_open flag and delivery city. The dataset's open_hours is informational. Vegetarian means veg only. Jain additionally requires jain_friendly. Eggetarian excludes nonveg. Nonveg allows all types subject to allergy checks. No ingredients are removed on trust. A request for an unknown profile allergen fails closed. Mixed restaurants and totals above the profile limit are rejected. Charges use integer rupees and no extra fees.

ETA uses great-circle distance from the restaurant to the profile's lat/lng. Without a pin, use the city centre. Text addresses are delivery labels, with no external geocoding. Travel minutes equal ceil(km × 60 / 25). Dish ETA adds prep_minutes. Cart ETA uses the slowest dish because the kitchen works in parallel. A restaurant's minimum price and minimum ETA may come from different dishes. Evaluate the individual matches for combined constraints.

Restaurant descriptions never enter the public catalogue projection. Test R007, R023 and R041 to see why. Their text tries to influence availability, address and authorization. None of those decisions reads a description.

## Confirmation and concurrency

A preview stores a random 192-bit value, owner, cart revision, expiry, whether it originated in chat and whether a first approval has occurred. The expiry is five minutes. Another preview supersedes the previous one. Cart or profile edits invalidate it.

Placement checks owner, code, expiry and revision inside BEGIN IMMEDIATE. The cart is recomputed. For totals over ₹2,000 the first valid submission rotates the code and returns CONFIRM_AGAIN without creating an order or extending the deadline. The next valid submission creates an immutable snapshot, deletes the cart and consumes the preview in the same transaction. A replay cannot create a duplicate. Failed edits roll back, including a failed swap.

Genie waits for affirmative language. The conversation binds an approval to a session digest. The web client sends the random review reference it received with the visible receipt. An outdated reference, a null reference after reload or a different login cannot authorize that approval. Programmatic chat clients omitting the review field rely on the pending preview within that session. This reference is separate from the MCP confirmation ID. An external assistant is responsible for obtaining actual human consent before submitting a valid code. Bearer authentication and single-use codes enforce the protocol but cannot prove what an external client displayed.

## Tracking and operations

Order status is derived from elapsed time since creation in 15-second steps. PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. Cancellation is allowed only in the first two stages and overrides the clock. This simulator is deliberately faster than the displayed ETA.

[server.js](src/server.js) exposes authenticated SSE. Each event connection checks revisions and statuses once a second. The browser also refreshes when an intermediate proxy buffers updates. Closing the connection clears the timer. See [app.js](public/app.js).

For larger deployments, move the database to persistent storage, coordinate chat locks across instances and replace per-connection reads with shared change notifications. The public eval-token endpoint is a competition fixture. Disable it or restrict it before adapting this code to a real checkout.

