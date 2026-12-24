// End-to-end MCP test. MongoDB is replaced by arrays so it runs anywhere.
import assert from 'node:assert';
import mongoose from 'mongoose';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { app, User, Order } from '../src/server.js';

const users = [];
User.create = async (d) => users.push({ ...d, _id: users.length, markModified() {}, async save() {} });
User.findOne = async (q) => users.find((u) => u.tokenHash === q.tokenHash);
User.findById = async (id) => users[id];
Order.create = async (d) => ({ ...d, _id: new mongoose.Types.ObjectId(), createdAt: Date.now() });

const http = app.listen(0);
const base = `http://127.0.0.1:${http.address().port}`;
const { token } = await (await fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' }) })).json();
const client = new Client({ name: 'smoke', version: '1' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
const call = (name, args = {}) => client.callTool({ name, arguments: args });

assert.equal((await client.listTools()).tools.length, 8);
assert((await call('search_restaurants', { max_price: 300 })).structuredContent.restaurants.length);
assert(!(await call('add_to_cart', { dish_id: 'D0001' })).isError);
const { confirmation_id } = (await call('preview_order')).structuredContent;
assert((await call('place_order', { confirmation_id: 'fake' })).isError);
assert.equal((await call('place_order', { confirmation_id })).structuredContent.status, 'PLACED');
assert((await call('place_order', { confirmation_id })).isError);
assert.equal((await fetch(`${base}/mcp`, { method: 'POST' })).status, 401);
console.log('ALL PASS');
await client.close();
http.close();
