import { useState } from 'react';
import { createRoot } from 'react-dom/client';

const post = (url, body, token) => fetch(url, { method: 'POST', body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });

function App() {
  const [token, setToken] = useState('');
  const [log, setLog] = useState([]);
  const [cart, setCart] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function start(e) { // temporary profile form until signup and login are built
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const data = await (await post('/api/eval/token', { ...f, allergens: f.allergens.split(',') })).json();
    data.token ? setToken(data.token) : setError(data.error);
  }
  async function send(e) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setLog((l) => [...l, { type: 'user', text }]);
    setText('');
    try {
      const reader = (await post('/api/chat', { message: text }, token)).body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        const events = (buffer + r.value).split('\n\n');
        buffer = events.pop();
        for (const ev of events.map((s) => JSON.parse(s.slice(6)))) {
          if (ev.type === 'cart') setCart(ev.cart);
          else setLog((l) => ev.type === 'text' && l.at(-1)?.type === 'text'
            ? [...l.slice(0, -1), { type: 'text', text: l.at(-1).text + ev.text }] : [...l, ev]);
        }
      }
    } catch (err) { setLog((l) => [...l, { type: 'error', text: err.message }]); }
    setBusy(false);
  }

  if (!token) return (
    <form onSubmit={start}>
      <h1>Twiggy Genie</h1>
      <select name="diet">{['veg', 'jain', 'eggetarian', 'nonveg'].map((d) => <option key={d}>{d}</option>)}</select>
      <input name="city" defaultValue="Bengaluru" />
      <input name="allergens" placeholder="allergies, e.g. peanut, dairy" />
      <button>Start</button>
      <p>{error}</p>
    </form>
  );
  return (
    <main>
      <section>
        {log.map((m, i) => m.type === 'tool'
          ? <details key={i}><summary>{m.name}{m.output?.error ? ' (refused)' : ''}</summary><pre>{JSON.stringify({ in: m.args, out: m.output }, null, 2)}</pre></details>
          : <p key={i} className={m.type}>{m.text}</p>)}
        <form onSubmit={send}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Something spicy under ₹300" />
          <button disabled={busy}>Send</button>
        </form>
      </section>
      <aside>
        <h3>Cart</h3>
        {cart?.items.length ? <>
          {cart.items.map((i) => <p key={i.dish_id}>{i.quantity} × {i.name} (₹{i.price})</p>)}
          <b>Total ₹{cart.total} · {cart.eta_min} min{cart.over_budget && ' · over budget'}</b>
        </> : <p>Empty</p>}
      </aside>
    </main>
  );
}
createRoot(document.getElementById('root')).render(<App />);
