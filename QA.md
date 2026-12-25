# Verifying Twiggy Genie

[Latest checks](https://github.com/SamarMakkar30/twiggy-genie/actions/workflows/checks.yml) · [Intent results](test/results.json) · [Demo guide](WALKTHROUGH.md)

Test orders use a simulator. The automated browser and API suites use a temporary database. The live client creates its own isolated test user and cancels its order.

| Layer | What the checks exercise |
|---|---|
| Account and profile | Registration, wrong password, sign in and out, profile controls, diet, city, address, allergy aliases and budget |
| Catalogue | All 3,000 dishes across four diets, then a write for every listed allergen. The run allowed 7,436 writes and blocked 7,697. These are 15,133 attempts inside the test suite. |
| Conversation | Clarification, follow-up quantities, dish replacement, option selection, tighter budgets, unsupported restrictions and preferences from previous orders |
| Checkout | Review, rejection, edit invalidation, stale tab, cross-session and cross-user attempts, expiry, replay, concurrent placement and two approvals for ₹2,058 |
| Delivery | Order history, tracking, simulated stages, cancellation cutoff and server-sent updates |
| Browser | Menu search and back, all six shortcuts, text and keyboard send, tool trace, quantity buttons, decline, clear, reorder, mobile drawer, Escape and horizontal overflow |
| External client | SDK discovery, eight authenticated tools, dietary denial, invalid ID, successful preview and order, replay denial, tracking and cancellation |

## Reproduce

Use Node 24 and run the following commands from the repository root.

```sh
npm ci --ignore-scripts
npm test
npm run eval
npm install --no-save --ignore-scripts playwright@1.56.1
npx playwright install chromium
npm run browser
node test/remote.js https://twiggy-genie-gjn3.onrender.com
```

The browser suite checks widths of 320, 390, 768, 1024 and 1366 pixels. It saves screenshots in the ignored screenshots directory. The GitHub runner uses its installed Chrome and publishes these images as a short-lived artifact. On pushes to the main branch, the final step waits for the matching Render revision and tests the public MCP endpoint.

To replay the 40 sample requests on the deployed simulator, use `npm run eval -- --live`. This creates fresh simulated users and places only the explicitly scripted test orders. Expect higher latency over the network. Open the live app before running the command to allow for cold starts.

## What remains outside these checks

The browser tests exercise the speech toggle and microphone notice. Real dictation and audio playback depend on device support and permission. Viewport tests do not emulate a physical iPhone. Food restrictions depend on the supplied labels. No test establishes kitchen cross-contact safety. The public configuration runs the deterministic planner. Optional Gemini requests and competition-only prompts are outside this suite.
