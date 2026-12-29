import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import * as R from './rules.js';
import { chat } from './agent.js';
import { authRoutes } from './auth.js';

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export const User = mongoose.model('User', new mongoose.Schema(
  { tokenHash: { type: String, unique: true }, state: Object, conf: Object },
  { minimize: false, optimisticConcurrency: true }));
export const Order = mongoose.model('Order', new mongoose.Schema(
  { user: { type: mongoose.Schema.Types.ObjectId, index: true }, items: Array, total: Number, cancelled: Boolean },
  { timestamps: true }));

const str = z.string(), num = z.number(), bool = z.boolean();
const diet = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);
const dish = z.object({ dish_id: str, name: str, price: num, spice: num, rating: num, eta_min: num, allergens: z.array(str) });
const restaurant = { restaurant_id: str, name: str, rating: num, dishes: z.array(dish) };
const cart = { items: z.array(z.object({ dish_id: str, name: str, quantity: num, price: num })), total: num, eta_min: num.nullable(), over_budget: bool };
const order = { order_id: str, status: str, total: num };
const extra = { also_avoid: z.array(str).optional(), also_diet: diet.optional() };

const save = (u) => { u.markModified('state'); u.markModified('conf'); return u.save(); };
const orderOut = (o) => ({ order_id: String(o._id), total: o.total,
  status: o.cancelled ? 'CANCELLED' : STAGES[Math.min(4, Math.floor((Date.now() - o.createdAt) / 30000))] });
const findOrder = async (u, id) => {
  const o = mongoose.isValidObjectId(id) && await Order.findOne({ _id: id, user: u._id });
  if (!o) throw new Error('order not found');
  return o;
};

function build(userId) {
  const server = new McpServer({ name: 'twiggy', version: '1.0.0' });
  const tool = (name, description, inputSchema, outputSchema, run) =>
    server.registerTool(name, { description, inputSchema, outputSchema }, async (args) => {
      const data = await run(await User.findById(userId), args);
      return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
    });

  tool('search_restaurants', 'Open restaurants with dishes safe for the user. query matches dish or restaurant NAMES only, so never put words like spicy in it. Spice is 1-5: for spicy requests always keep min_spice 3 and never offer milder dishes.',
    { query: str.optional(), cuisine: str.optional(), max_price: num.optional(), min_rating: num.optional(),
      max_eta_min: num.optional(), min_spice: num.optional(), max_spice: num.optional(), ...extra },
    { restaurants: z.array(z.object(restaurant)) }, (u, a) => R.search(u.state, a));
  tool('get_menu', 'Safe dishes of one restaurant.', { restaurant_id: str }, restaurant,
    (u, a) => R.getMenu(u.state, a.restaurant_id));
  tool('add_to_cart', 'SET a dish quantity (0 removes). Pass any allergy, diet or price limit the user said.',
    { dish_id: str, quantity: z.number().int().min(0).max(20).optional(), replace_cart: bool.optional(),
      max_total: num.positive().optional(), ...extra }, cart,
    async (u, a) => {
      u.conf = null; // any change voids the preview
      try { R.setItem(u.state, a); } finally { await save(u); }
      return R.view(u.state);
    });
  tool('view_cart', 'Current cart.', {}, cart, (u) => R.view(u.state));
  tool('preview_order', 'Price the cart and get a confirmation id. Show it and wait for the user to say yes.', {},
    { ...cart, confirmation_id: str, expires_in_s: num, needs_second_yes: bool },
    async (u) => {
      R.check(u.state);
      u.conf = { id: crypto.randomUUID(), expires: Date.now() + 600000, cart: JSON.stringify(u.state.cart) };
      await save(u);
      const v = R.view(u.state);
      return { ...v, confirmation_id: u.conf.id, expires_in_s: 600, needs_second_yes: v.total > 2000 };
    });
  tool('place_order', 'Place the previewed order, only after the user says yes.',
    { confirmation_id: str, high_value_confirmed: bool.optional() }, order,
    async (u, a) => {
      const c = u.conf;
      if (!c || c.id !== a.confirmation_id || Date.now() > c.expires || c.cart !== JSON.stringify(u.state.cart))
        throw new Error('invalid or expired confirmation id; call preview_order');
      R.check(u.state);
      const { items, total } = R.view(u.state);
      if (total > 2000 && !a.high_value_confirmed) throw new Error('above 2000: ask the user to confirm again');
      u.conf = null;
      R.reset(u.state);
      await save(u); // version check: a confirmation id can be used only once
      return orderOut(await Order.create({ user: u._id, items, total, cancelled: false }));
    });
  tool('track_order', 'Status of your order.', { order_id: str }, order,
    async (u, a) => orderOut(await findOrder(u, a.order_id)));
  tool('cancel_order', 'Cancel an order not yet being prepared.', { order_id: str }, order,
    async (u, a) => {
      const o = await findOrder(u, a.order_id);
      if (!['PLACED', 'ACCEPTED'].includes(orderOut(o).status)) throw new Error('too late to cancel');
      o.cancelled = true;
      await o.save();
      return orderOut(o);
    });
  return server;
}

export const app = express();
app.use(express.json());
app.use(express.static(fileURLToPath(new URL('../client/dist', import.meta.url))));
app.post('/api/chat', chat);
app.use('/api/auth', authRoutes(User));
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const Profile = z.object({ diet, allergens: z.array(str).default([]), city: str, budget: num.positive().default(500) });

app.post('/api/eval/token', async (req, res) => {
  let state;
  try { state = R.newState(Profile.parse(req.body)); } catch (e) { return res.status(400).json({ error: e.message }); }
  const token = crypto.randomBytes(32).toString('base64url');
  await User.create({ tokenHash: hash(token), state, conf: null });
  res.json({ token });
});
app.post('/mcp', async (req, res) => {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  const user = token && await User.findOne({ tokenHash: hash(token) });
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  const server = build(user._id);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all('/mcp', (req, res) => res.status(405).end());

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await mongoose.connect(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/twiggy');
  const listener = app.listen(process.env.PORT ?? 8000, () => console.log('Twiggy MCP ready at /mcp')); listener.keepAliveTimeout = listener.headersTimeout = 120000;
}
