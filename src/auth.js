// Signup and login. Passwords are salted and hashed with scrypt; only a hash of each token is stored.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import * as R from './rules.js';

const scrypt = promisify(crypto.scrypt);
const Account = mongoose.model('Account', new mongoose.Schema(
  { email: { type: String, unique: true }, password: String, address: String, user: mongoose.Schema.Types.ObjectId }));
const Credentials = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(8).max(100) });
const Signup = Credentials.extend({
  address: z.string().trim().min(5).max(200), city: z.string(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string()).default([]), budget: z.coerce.number().positive().default(500) });

const newToken = () => {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: crypto.createHash('sha256').update(token).digest('hex') };
};
const hashPassword = async (password, salt = crypto.randomBytes(16).toString('hex')) =>
  `${salt}:${(await scrypt(password, salt, 64)).toString('hex')}`;
const matches = async (password, stored) =>
  crypto.timingSafeEqual(Buffer.from(await hashPassword(password, stored.split(':')[0])), Buffer.from(stored));
const attempts = new Map(); // login throttle, kept in memory

export function authRoutes(User) {
  const router = express.Router();
  router.post('/signup', async (req, res) => {
    let data, state;
    try {
      data = Signup.parse(req.body);
      state = R.newState(data);
    } catch (e) {
      return res.status(400).json({ error: e.issues?.map((i) => `${i.path}: ${i.message}`).join(', ') ?? e.message });
    }
    if (await Account.exists({ email: data.email })) return res.status(409).json({ error: 'email already registered' });
    const { token, tokenHash } = newToken();
    const user = await User.create({ tokenHash, state, conf: null });
    try {
      await Account.create({ email: data.email, password: await hashPassword(data.password), address: data.address, user: user._id });
    } catch {
      await User.deleteOne({ _id: user._id });
      return res.status(409).json({ error: 'could not create the account' });
    }
    res.status(201).json({ token });
  });
  router.post('/login', async (req, res) => {
    const parsed = Credentials.safeParse(req.body);
    if (!parsed.success) return res.status(401).json({ error: 'wrong email or password' });
    const { email, password } = parsed.data;
    const recent = (attempts.get(email) ?? []).filter((t) => Date.now() - t < 900000);
    if (recent.length >= 5) return res.status(429).json({ error: 'too many attempts, try again later' });
    const account = await Account.findOne({ email });
    if (!account || !(await matches(password, account.password))) {
      attempts.set(email, [...recent, Date.now()]);
      return res.status(401).json({ error: 'wrong email or password' });
    }
    attempts.delete(email);
    const { token, tokenHash } = newToken(); // logging in again replaces the old token
    await User.updateOne({ _id: account.user }, { tokenHash });
    res.json({ token });
  });
  return router;
}
