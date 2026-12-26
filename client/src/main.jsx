import { useState } from 'react';
import { createRoot } from 'react-dom/client';

const post = (url, body, token) => fetch(url, { method: 'POST', body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });

function App() {
  const [token, setToken] = useState(sessionStorage.getItem('token') ?? '');
  const [mode, setMode] = useState('login');
  const [log, setLog] = useState([]);
  const [cart, setCart] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [listening, setListening] = useState(false);
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  function listen() { // speech fills the box; the user checks it and presses Send, so a misheard "yes" cannot order
    window.speechSynthesis?.cancel();
    const r = new Recognition();
    r.lang = 'en-IN';
    r.onresult = (e) => setText(e.results[0][0].transcript);
    r.onerror = (e) => setLog((l) => [...l, { type: 'error', text: `Microphone: ${e.error}` }]);
    r.onend = () => setListening(false);
    setListening(true);
    r.start();
  }
  const [error, setError] = useState('');

  async function start(e) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (mode === 'signup') f.allergens = f.allergens.split(',');
    const data = await (await post(`/api/auth/${mode}`, f)).json();
    if (!data.token) return setError(data.error);
    sessionStorage.setItem('token', data.token);
    setToken(data.token);
  }
  const logout = () => { sessionStorage.clear(); location.reload(); };
  async function send(e) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setLog((l) => [...l, { type: 'user', text }]);
    setText('');
    let reply = '';
    try {
      const reader = (await post('/api/chat', { message: text }, token)).body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        const events = (buffer + r.value).split('\n\n');
        buffer = events.pop();
        for (const ev of events.map((s) => JSON.parse(s.slice(6)))) {
          if (ev.type === 'text') reply += ev.text;
          if (ev.type === 'cart') setCart(ev.cart);
          else setLog((l) => ev.type === 'text' && l.at(-1)?.type === 'text'
            ? [...l.slice(0, -1), { type: 'text', text: l.at(-1).text + ev.text }] : [...l, ev]);
        }
      }
    } catch (err) { setLog((l) => [...l, { type: 'error', text: err.message }]); }
    if (speak && reply && window.speechSynthesis) {
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(reply.replace(/[*#]/g, '').replaceAll('₹', 'rupees ')));
    }
    setBusy(false);
  }

  if (!token) return (
    <form onSubmit={start} key={mode}>
      <h1>Twiggy Genie</h1>
      <p><input name="email" type="email" placeholder="email" required /></p>
      <p><input name="password" type="password" placeholder="password (8+ characters)" minLength="8" required /></p>
      {mode === 'signup' && <>
        <p><input name="address" placeholder="delivery address" minLength="5" required /></p>
        <p><input name="city" defaultValue="Bengaluru" required /></p>
        <p><select name="diet">{['veg', 'jain', 'eggetarian', 'nonveg'].map((d) => <option key={d}>{d}</option>)}</select></p>
        <p><input name="allergens" placeholder="allergies, e.g. peanut, dairy" /></p>
        <p><input name="budget" type="number" min="1" defaultValue="500" /></p>
      </>}
      <button>{mode === 'signup' ? 'Sign up' : 'Log in'}</button>
      <button type="button" onClick={() => { setMode(mode === 'signup' ? 'login' : 'signup'); setError(''); }}>
        {mode === 'signup' ? 'I have an account' : 'Create an account'}
      </button>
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
          {Recognition && <button type="button" onClick={listen} disabled={busy || listening}>{listening ? 'Listening…' : '🎤 Speak'}</button>}
          <label><input type="checkbox" checked={speak} onChange={(e) => { setSpeak(e.target.checked); if (!e.target.checked) window.speechSynthesis?.cancel(); }} /> Read replies aloud</label>
        </form>
      </section>
      <aside>
        <button onClick={logout}>Log out</button>
        <button onClick={() => navigator.clipboard.writeText(token)}>Copy MCP token</button>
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
