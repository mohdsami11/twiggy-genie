# Architecture

```mermaid
flowchart LR
  UI[React chat and cart] -->|SSE| Agent[Genie agent]
  Agent --> Gemini
  Agent -->|MCP with user token| MCP[MCP server /mcp]
  External[Other MCP clients] --> MCP
  MCP --> Rules[rules.js]
  MCP --> DB[(MongoDB)]
  Rules --> Data[Dataset JSON]
```

| File | Role |
| --- | --- |
| `src/rules.js` | Search, cart, ETA and guardrails, with no framework code |
| `src/server.js` | Express, MongoDB models, the eight MCP tools, confirmation and order status |
| `src/agent.js` | Gemini tool-calling loop, streaming and retries |
| `src/gate.js` | Decides whether the user has approved an order |
| `src/auth.js` | Signup and login |

Genie has no private shortcut to the data: it calls the same MCP tools as any other client.

## Why the confirmation ID lives in code

A prompt is a request to the model, not a guarantee. `preview_order` creates an ID tied to the exact cart, valid for 10 minutes. `place_order` checks the ID, the expiry and the cart, then rechecks safety. Any `add_to_cart` voids it, and database version checking stops it being used twice.

The ID proves a preview happened, not that a person agreed. Genie therefore adds a second gate: the model's `place_order` call goes through only after the user's own "yes" (two for orders above ₹2,000). The code fills in the ID and the high-value flag, ignoring the model's values. An external client gets the ID check and the high-value flag, but its own approval screen has to involve the human.

## Guardrails

- Allergies and diet are filtered in search and menus, then checked again at add, preview and order.
- Allergies and diets mentioned in chat only tighten the rules, until an order is placed.
- An allergen the dataset does not label is refused, because safety cannot be checked. Protection depends on the dataset's labels being right.
- Restaurant descriptions are never loaded, so instructions hidden in them cannot reach the model. Names are shortened to 80 characters.
- A spoken price limit blocks the preview if exceeded. The default profile budget only raises a warning.

## Ask or act

The agent asks one question when a request is ambiguous and otherwise searches straight away. This part relies on the prompt. Safety and ordering rules do not.

## Data

- `Account`: email, salted scrypt password hash, address.
- `User`: token hash, profile, cart and pending confirmation.
- `Order`: user, items, total, cancelled flag, timestamps.

Order status is calculated from the time since placement (30 seconds per stage), so no background job is needed. The catalogue is read from JSON into memory, since it does not change.

## A failure and the fix

For "something spicy", the model searched for the word "spicy" in dish names, got no results, then offered mild dishes. The `search_restaurants` description now says that the query matches names only and that spicy requests keep a minimum spice of 3. On retrying, every suggestion was spice 4.
