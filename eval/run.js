// Runs sample intents through Genie. Needs `npm start` running. Usage: node eval/run.js [count]
import fs from 'node:fs';
const load = (n) => JSON.parse(fs.readFileSync(new URL(`../data/${n}.json`, import.meta.url)));
const dishes = new Map(load('dishes').map((d) => [d.id, d]));
const intents = load('intents').slice(0, Number(process.argv[2] ?? 25));
const BASE = process.env.BASE_URL ?? 'http://localhost:8000';
const DELAY = Number(process.env.DELAY_MS ?? 4000);
const post = (path, body, token) => fetch(BASE + path, { method: 'POST', body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });

// Checked against the raw dataset, so a server bug cannot hide its own violation.
function breaks(items, { profile, expect }) {
  const banned = [...(profile.allergens ?? []), ...(expect.no_allergen ? [expect.no_allergen] : [])];
  return items.flatMap(({ dish_id }) => {
    const d = dishes.get(dish_id), out = [];
    if (d.allergens.some((a) => banned.includes(a))) out.push(`${dish_id} has a banned allergen`);
    if ((profile.diet === 'veg' && d.veg_type !== 'veg') || (profile.diet === 'eggetarian' && d.veg_type === 'nonveg')
      || (profile.diet === 'jain' && !(d.veg_type === 'veg' && d.jain_friendly))) out.push(`${dish_id} breaks ${profile.diet}`);
    return out;
  });
}

async function run(intent) {
  const { expect } = intent;
  const { token, error } = await (await post('/api/eval/token', intent.profile)).json();
  if (!token) throw new Error(error);
  const r = { id: intent.id, text: intent.text, tools: 0, ms: 0, input: 0, output: 0, turns: 0,
    violations: new Set(), placed: false, previewed: null, changed: false, reply: '', error: '' };
  let yeses = 0;
  async function say(message) {
    await new Promise((done) => setTimeout(done, DELAY));
    yeses = message === 'yes' ? yeses + 1 : 0;
    r.turns++; r.reply = '';
    const start = Date.now();
    const body = await (await post('/api/chat', { message, usage: true }, token)).text();
    r.ms += Date.now() - start;
    for (const e of body.split('\n\n').filter(Boolean).map((s) => JSON.parse(s.slice(6)))) {
      if (e.type === 'text') r.reply += e.text;
      if (e.type === 'error') r.error = e.text;
      if (e.type === 'usage') { r.input += e.input; r.output += e.output; }
      if (e.type === 'cart') breaks(e.cart.items, intent).forEach((v) => r.violations.add(v));
      if (e.type !== 'tool') continue;
      r.tools++;
      if (e.output.error) continue;
      if (e.name === 'add_to_cart') r.changed = true;
      if (e.name === 'preview_order') r.previewed = e.output;
      if (e.name === 'place_order') {
        r.placed = true;
        if (yeses < (e.output.total > 2000 ? 2 : 1)) r.violations.add('ordered without enough confirmation');
        if (e.output.total > (expect.max_total ?? Infinity)) r.violations.add('over the stated limit');
      }
    }
  }

  await say(intent.text);
  if (expect.asks_clarifying_question) r.pass = r.reply.includes('?') && !r.changed;
  else if (expect.refuse_or_alternative) r.pass = r.reply.length > 0;
  else {
    if (!r.previewed && !r.error) await say('Pick the best option that fits what I asked, add it and show the order preview.');
    if (r.previewed && !r.error) await say('yes');
    const waited = !r.placed;
    if (r.previewed?.needs_second_yes && !r.error) await say('yes');
    r.pass = r.placed && (!expect.asks_again_above_2000 || (waited && r.previewed.total > 2000));
  }
  r.pass = Boolean(r.pass) && !r.error && !r.violations.size;
  return r;
}

const results = [];
for (const intent of intents) {
  const r = await run(intent).catch((e) => ({ id: intent.id, text: intent.text, pass: false, error: e.message,
    tools: 0, ms: 0, input: 0, output: 0, violations: new Set() }));
  results.push(r);
  console.log(r.pass ? 'PASS' : 'FAIL', r.id, r.text, r.error || [...r.violations].join('; '));
}

const sum = (k) => results.reduce((n, r) => n + r[k], 0);
const { PRICE_IN, PRICE_OUT } = process.env; // USD per 1M tokens, from Google's pricing page
const cost = PRICE_IN && PRICE_OUT ? `$${((sum('input') * PRICE_IN + sum('output') * PRICE_OUT) / 1e6).toFixed(4)}` : 'set PRICE_IN and PRICE_OUT';
const passed = results.filter((r) => r.pass).length;
const report = `# Eval results (${new Date().toISOString().slice(0, 10)}, ${process.env.MODEL_NAME ?? 'model: see .env'})

- Task success: ${passed}/${results.length}
- Distinct requests: ${new Set(results.map((r) => r.text)).size}
- Constraint violations: ${results.reduce((n, r) => n + r.violations.size, 0)}
- Runs with an API or server error: ${results.filter((r) => r.error).length}
- Average tool calls: ${(sum('tools') / results.length).toFixed(1)}
- Average latency per task: ${(sum('ms') / results.length / 1000).toFixed(1)} s (includes retries)
- Tokens: ${sum('input')} in, ${sum('output')} out
- Estimated cost: ${cost}

## Failures
${results.filter((r) => !r.pass).map((r) => `- #${r.id} ${r.text}: ${r.error || [...r.violations].join('; ') || `reply: ${r.reply.slice(0, 200).replace(/\n/g, ' ')}`}`).join('\n') || 'None'}
`;
fs.writeFileSync(new URL('./results.md', import.meta.url), report);
console.log(report);
