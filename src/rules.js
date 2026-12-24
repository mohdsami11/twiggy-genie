// Ordering rules and guardrails. No database or framework code here.
import fs from 'node:fs';

const read = (name, keys) => {
  const rows = JSON.parse(fs.readFileSync(new URL(`../data/${name}.json`, import.meta.url)));
  for (const row of rows) for (const k of keys.split(' ')) // missing data must never mean "safe"
    if (row[k] === undefined) throw new Error(`${name} ${row.id}: missing ${k}`);
  return rows;
};
const clean = (s) => String(s).replace(/\s+/g, ' ').slice(0, 80);
const ALIASES = { peanuts: 'peanut', groundnut: 'peanut', milk: 'dairy', lactose: 'dairy', eggs: 'egg', wheat: 'gluten',
  soya: 'soy', 'tree nuts': 'tree_nut', 'tree nut': 'tree_nut', cashew: 'tree_nut', almond: 'tree_nut', prawn: 'shellfish' };
const normalise = (list) => [...new Set(list.flatMap((item) => {
  const a = item.trim().toLowerCase();
  if (a === 'nuts') return ['peanut', 'tree_nut'];
  return a && a !== 'none' ? [ALIASES[a] ?? a] : [];
}))];

// Descriptions are never loaded, so injected instructions cannot reach a model.
const restaurants = new Map(read('restaurants', 'id name city cuisine lat lng rating open_hours is_open').map((r) => [r.id, {
  id: r.id, name: clean(r.name), city: r.city.toLowerCase(), cuisine: r.cuisine.toLowerCase(),
  lat: r.lat, lng: r.lng, rating: r.rating, open: r.is_open === true, hours: r.open_hours }]));
const dishes = new Map(read('dishes', 'id restaurant_id name veg_type jain_friendly spice_level allergens price prep_minutes rating')
  .map((d) => [d.id, { id: d.id, rid: d.restaurant_id, name: clean(d.name), price: d.price, spice: d.spice_level,
    prep: d.prep_minutes, rating: d.rating, kind: d.veg_type, jain: d.jain_friendly === true, allergens: normalise(d.allergens) }]));
const known = new Set([...dishes.values()].flatMap((d) => d.allergens));
const restrict = (list = []) => {
  const out = normalise(list);
  const unknown = out.filter((a) => !known.has(a));
  if (unknown.length) throw new Error(`cannot verify allergens: ${unknown}`);
  return out;
};

const centres = new Map();
for (const city of new Set([...restaurants.values()].map((r) => r.city))) {
  const all = [...restaurants.values()].filter((r) => r.city === city);
  const mean = (k) => all.reduce((sum, r) => sum + r[k], 0) / all.length;
  centres.set(city, { lat: mean('lat'), lng: mean('lng') });
}
// Assumption: the user is at the city centre and travel takes 3 min per km.
const eta = (r, prep, city) => {
  const c = centres.get(city);
  return Math.round(prep + 333 * Math.hypot(r.lat - c.lat, (r.lng - c.lng) * Math.cos(c.lat * Math.PI / 180)));
};
const isOpen = (r) => {
  if (!r.open || process.env.ENFORCE_HOURS !== '1') return r.open;
  const [start, end] = r.hours.split('-');
  const now = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata' }).slice(0, 5);
  return start < end ? now >= start && now < end : now >= start || now < end;
};
const allowed = (d, diet) => diet === 'nonveg' || (diet === 'eggetarian' ? ['veg', 'egg'].includes(d.kind)
  : d.kind === 'veg' && (diet !== 'jain' || d.jain));
const safe = (d, s) => !d.allergens.some((a) => s.avoid.includes(a)) && s.diets.every((x) => allowed(d, x));

export const reset = (s) => Object.assign(s, { cart: {}, rid: null, cap: null, avoid: [...s.allergies], diets: [s.diet] });
export const newState = ({ diet, allergens, city, budget }) => {
  if (!centres.has(city.toLowerCase())) throw new Error('unknown city');
  return reset({ diet, allergies: restrict(allergens), city: city.toLowerCase(), budget });
};

const menu = (s, r) => [...dishes.values()].filter((d) => d.rid === r.id && safe(d, s)).map((d) => ({
  dish_id: d.id, name: d.name, price: d.price, spice: d.spice, rating: d.rating,
  eta_min: eta(r, d.prep, s.city), allergens: d.allergens }));
const shape = (r, list) => ({ restaurant_id: r.id, name: r.name, rating: r.rating, dishes: list });

export function search(s, { query = '', cuisine = '', max_price = Infinity, min_rating = 0, max_eta_min = Infinity,
  min_spice = 1, max_spice = 5, also_avoid, also_diet }) {
  const t = { city: s.city, avoid: [...s.avoid, ...restrict(also_avoid)], diets: also_diet ? [...s.diets, also_diet] : s.diets };
  return { restaurants: [...restaurants.values()]
    .filter((r) => r.city === s.city && isOpen(r) && r.rating >= min_rating && r.cuisine.includes(cuisine.toLowerCase()))
    .sort((a, b) => b.rating - a.rating)
    .map((r) => shape(r, menu(t, r).filter((d) => `${r.name} ${d.name}`.toLowerCase().includes(query.toLowerCase())
      && d.price <= max_price && d.eta_min <= max_eta_min && d.spice >= min_spice && d.spice <= max_spice)
      .sort((a, b) => b.rating - a.rating).slice(0, 3)))
    .filter((r) => r.dishes.length).slice(0, 8) };
}
export function getMenu(s, id) {
  const r = restaurants.get(id);
  if (!r || r.city !== s.city) throw new Error('restaurant not found');
  return shape(r, menu(s, r));
}
export function view(s) {
  const items = Object.entries(s.cart).map(([id, quantity]) => ({ dish_id: id, name: dishes.get(id).name, quantity, price: dishes.get(id).price }));
  const total = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const prep = Math.max(...items.map((i) => dishes.get(i.dish_id).prep));
  return { items, total, eta_min: items.length ? eta(restaurants.get(s.rid), prep, s.city) : null,
    over_budget: total > (s.cap ?? s.budget) };
}
export function check(s) {
  if (!Object.keys(s.cart).length) throw new Error('cart is empty');
  if (!isOpen(restaurants.get(s.rid))) throw new Error('restaurant is closed');
  if (!Object.keys(s.cart).every((id) => safe(dishes.get(id), s))) throw new Error('cart has an item that breaks an allergy or diet');
  if (s.cap && view(s).total > s.cap) throw new Error(`total is above the user's limit of ${s.cap}`);
}
export function setItem(s, { dish_id, quantity = 1, also_avoid, also_diet, replace_cart, max_total }) {
  s.avoid = [...new Set([...s.avoid, ...restrict(also_avoid)])]; // restrictions only tighten
  if (also_diet && !s.diets.includes(also_diet)) s.diets.push(also_diet);
  s.cap = max_total ?? s.cap;
  const d = dishes.get(dish_id);
  if (!d) throw new Error('unknown dish');
  if (quantity === 0) return void delete s.cart[dish_id];
  const r = restaurants.get(d.rid);
  if (r.city !== s.city || !isOpen(r)) throw new Error('restaurant is closed or not in your city');
  if (!safe(d, s)) throw new Error('blocked: dish breaks an allergy or diet');
  if (s.rid !== r.id && Object.keys(s.cart).length) {
    if (!replace_cart) throw new Error('cart has another restaurant; ask the user before replace_cart=true');
    s.cart = {};
  }
  s.rid = r.id;
  s.cart[dish_id] = quantity;
}
