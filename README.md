# Twiggy Genie

Order food from any MCP-capable assistant, or from Genie, Twiggy's own web chat. Built with MongoDB, Express, React, Node, the official MCP TypeScript SDK and Gemini.

## Run locally

You need Node 22.9+, MongoDB and a Gemini API key.

1. Copy `restaurants.json`, `dishes.json` and `intents.json` from the competition dataset into `data/`.
2. `cp .env.example .env` and fill it in.
3. `npm install`
4. `npm start` (API and MCP server on port 8000)
5. In a second terminal, `npm run client`, then open http://localhost:5173

For a single-server build, run `npm run build` and then `npm start`.

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Key used by Genie |
| `GEMINI_MODEL` | Model ID. Evals used `gemini-3.5-flash-lite` |
| `MONGODB_URI` | MongoDB connection string |
| `ENFORCE_HOURS` | Set to `1` to also enforce opening hours (`is_open` is always enforced) |

## Get a test token

```
curl -X POST http://localhost:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

This creates a fresh user and returns `{"token":"..."}`. Signed-in users can also use **Copy MCP token** in the web app.

## Connect an MCP client

- Endpoint: `http://localhost:8000/mcp` (Streamable HTTP)
- Header: `Authorization: Bearer <token>`
- With Inspector: `npx @modelcontextprotocol/inspector`

| Tool | What it does |
| --- | --- |
| `search_restaurants` | Open restaurants with dishes safe for the user |
| `get_menu` | Safe dishes from one restaurant |
| `add_to_cart` | Sets a dish quantity (0 removes it) |
| `view_cart` | Shows the cart |
| `preview_order` | Prices the cart and returns a confirmation ID |
| `place_order` | Needs a valid confirmation ID |
| `track_order` | Order status |
| `cancel_order` | Cancels before preparation starts |

## Tests and evals

`npm test` runs an end-to-end MCP check with in-memory stand-ins for MongoDB.

With `npm start` running: `node eval/run.js 25`. The report is written to `eval/results.md`.

Run of 2026-12-24 on `gemini-3.5-flash-lite`:

| Measure | Result |
| --- | --- |
| Passed automated checks | 25/25 |
| Distinct requests | 13 |
| Constraint violations | 0 |
| API or server errors | 0 |
| Average tool calls | 4.6 |
| Average latency per task | 20.1 s |
| Tokens (in / out) | 347,638 / 5,167 |
| Estimated cost at paid-tier prices | $0.1172 |

These checks are lenient, so 25/25 is not a measure of overall accuracy:

- "Refuse or alternative" tasks pass on any reply that breaks no rule.
- Clarifying-question tasks need only a question mark and an unchanged cart.
- "Make it two" runs without an earlier cart, so multi-turn editing is not really tested.

## Known limits

- Delivery time assumes the user is at the city centre, with 3 minutes of travel per km.
- Chat history and the login limit are held in memory and reset on restart.
- No profile editing after signup, and no live tracking pushed into the chat.
- An external MCP client cannot prove that a human said yes. See `ARCHITECTURE.md`.

## Bonus: voice ordering

In Chrome, press Speak, check the text and press Send. Tick "Read replies aloud" to hear answers.
