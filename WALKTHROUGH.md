# Round 2 walkthrough

Use the [live app](https://twiggy-genie-gjn3.onrender.com/) with a fictional address. Open it early so the free service can wake up. Keep a local copy running during the demo.

## Suggested 20-minute sequence

| Time | Show | Explain |
|---|---|---|
| 0–3 min | Ask “something nice”, then “spicy vegetarian food under ₹300 in 30 minutes, no peanuts” | The first turn needs one preference. The second has enough information to find a meal. Expand the trace and compare the cart total and ETA. |
| 3–6 min | Say “no”, clear the cart, set Bengaluru, veg and ₹1,500. Ask “order spicy paneer”, “make it two”, “swap the paneer for something less spicy” | The selected line changes, the quantity survives the swap, and the preview changes. Compare the spice numbers before and after. |
| 6–9 min | Say “yes”. Check Orders and the status in chat. After placement try “my usual”. | The order stores a snapshot. Reorder checks the current profile and asks again. |
| 9–12 min | Clear the cart. Set Bengaluru, veg, no allergies and ₹3,000. Ask “add 6 D0001”, then “yes” twice | Six portions cost ₹2,058. The first yes rotates the approval code. No order exists for that cart until the second yes. |
| 12–15 min | Run the standalone client in the README and show tools.js and commerce.js | The SDK discovers the schemas. The service blocks D0002 on a vegetarian profile, a made-up approval and a replay. |
| 15–18 min | Show R041 in the seed and the explicit venue projection. Show the race and expiry tests. | The description cannot preapprove an order. One transaction wins the concurrent placement race. |
| 18–20 min | Show test/results.json, test/eval.js and limitations | Explain the five unfulfilled requests, local timing, optional model and temporary hosted database. |

## Questions worth practising

**Why is confirmation in code?** A prompt can ask an assistant to wait. It cannot atomically stop a second request. The database checks the owner, cart version and time and consumes the ID in the same transaction that creates the order.

**When do you ask instead of acting?** With an empty cart, “make it two” has no target. I ask which dish. With a selected dish, I can apply the edit and show a new preview. If a meal is unavailable, I suggest alternatives without adding them.

**Which failure changed the design?** Case 15 asks for two chicken biryanis in Delhi. The seed has no open biryani venue there. The first run stopped at a refusal. I added another constrained search and a test that verifies the substitute keeps the quantity and needs another preview. I still count the original request as unfulfilled.

**What did the catalogue audit catch?** The first search implementation defaulted to a minimum spice level of 1. That hid 430 dishes labelled 0. I changed both the filter and schema, then tested that a real spice-zero dish could be listed and added. The audit tries every dish under each diet, then repeats each write with one of its declared allergens excluded.

**What did browser testing catch?** “Light & healthy” originally searched only restaurants tagged Healthy. Bengaluru had no open restaurant under that category. Asking for a light lunch now ranks lighter dishes across open menus, so the user can get lemon rice from a South Indian restaurant.

**What happens if two tabs show different receipts?** A browser confirmation has to match both the current review and the session that saw it. Clicking yes on an old receipt cannot buy the new cart.

**How do you know the allergy check works?** There is a direct write test for each of the seven allergen labels. This bypasses the natural-language parser, which is exactly where a client could otherwise skip a search filter.

**Where is the AI?** The hosted planner uses catalogue vocabulary, explicit intent rules, conversation state, constrained retrieval, ranking and tool feedback. It runs without a paid model. There is an optional Gemini fallback for unmatched searches. Do not claim the live demo uses a trained custom model or a verified Gemini integration.

**What would you improve next?** Persistent production storage, more multilingual paraphrase tests, a stronger semantic parser for complex multi-item orders and an independent user-approval channel for third-party clients.

