import express from 'express';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { genie } from './genie.js';

// ---- data: adjust field names ONLY here ----
const read = f => JSON.parse(fs.readFileSync(`${process.env.DATA_DIR || 'data'}/${f}.json`));
const pick = (o, ...k) => o[k.find(x => o[x] !== undefined)];
const low = v => String(v ?? '').toLowerCase().trim();
const list = v => v == null ? null : (Array.isArray(v) ? v : String(v).split(/[,;|]/)).map(low).filter(x => x && x !== 'none');
const yes = v => v === true || ['true','yes','1'].includes(low(v));
const restaurants = read('restaurants').map(r => ({ id: String(pick(r,'id','restaurant_id')), name: r.name, city: r.city,
  cuisine: String(pick(r,'cuisine','cuisines')), rating: Number(r.rating), lat: Number(pick(r,'lat','latitude')), lng: Number(pick(r,'lng','lon','longitude')),
  open: pick(r,'is_open','open') === undefined ? true : yes(pick(r,'is_open','open')) }));
const dishes = read('dishes').map(d => { const v = pick(d,'veg_type','veg','is_veg','diet','food_type'); return {
  id: String(pick(d,'id','dish_id')), rid: String(pick(d,'restaurant_id','restaurantId')), name: d.name, price: Number(d.price),
  diet: ['veg','vegetarian'].includes(low(v)) || yes(v) ? 'veg' : low(v).startsWith('egg') ? 'egg' : 'nonveg',
  jain: yes(pick(d,'jain','jain_friendly','is_jain')), spice: pick(d,'spice_level','spice'),
  allergens: list(d.allergens), prep: Number(pick(d,'prep_minutes','prep_time','prep_time_min','prep_mins') ?? 30) }; });

// ---- storage ----
const FILE = process.env.DB_FILE || 'db.json';
const db = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE)) : { users: {}, orders: {} };
const save = () => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(db)); fs.renameSync(FILE + '.tmp', FILE); };
const uid = () => crypto.randomUUID();
const hash = (p, s) => crypto.scryptSync(p, s, 32).toString('hex');
const Profile = z.object({ diet: z.enum(['veg','jain','eggetarian','nonveg']), allergens: z.array(z.string()).default([]),
  city: z.string(), budget: z.number().positive(), address: z.string().default(''), lat: z.number().optional(), lng: z.number().optional() });
function createUser(profile, extra = {}) {
  const token = uid() + uid();
  db.users[token] = { id: uid(), profile: Profile.parse(profile), cart: [], preview: null, ...extra };
  save(); return token;
}

// ---- guardrails: enforced in code, unknown data is treated as unsafe ----
function unsafe(dish, p) {
  if (p.allergens.length) {
    if (dish.allergens === null) return 'allergen information missing';
    const hit = p.allergens.map(low).find(a => dish.allergens.some(x => x.replace(/s$/,'') === a.replace(/s$/,'')));
    if (hit) return `contains allergen: ${hit}`;
  }
  if (p.diet === 'jain' && !(dish.jain && dish.diet === 'veg')) return 'not Jain-friendly';
  if (p.diet === 'veg' && dish.diet !== 'veg') return 'not vegetarian';
  if (p.diet === 'eggetarian' && dish.diet === 'nonveg') return 'non-vegetarian';
  return null;
}
const rest = id => restaurants.find(r => r.id === id);
function eta(r, dish, p) {
  const near = restaurants.filter(x => low(x.city) === low(p.city));
  const avg = k => near.reduce((s,x) => s + x[k], 0) / near.length;
  const lat = p.lat ?? avg('lat'), lng = p.lng ?? avg('lng');
  const km = Math.hypot(r.lat - lat, (r.lng - lng) * Math.cos(lat * Math.PI / 180)) * 111;
  return Math.round((dish?.prep ?? 25) + (Number.isFinite(km) ? km * 3 : 15));
}
const FLOW = ['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'];
const status = o => o.cancelled ? 'CANCELLED' : FLOW[Math.min(4, Math.floor((Date.now() - o.at) / 30000))];
function cartView(u) {
  const items = u.cart.map(i => { const d = dishes.find(x => x.id === i.dish_id); return { dish_id: d.id, name: d.name, qty: i.qty, price: d.price, total: d.price * i.qty }; });
  const total = items.reduce((s,i) => s + i.total, 0);
  return { items, total, over_budget: total > u.profile.budget };
}
const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const ownOrder = (u, id) => { const o = db.orders[id]; need(o && o.user === u.id, 'Order not found'); return o; };

// ---- tools (restaurant descriptions are never returned, so injected text cannot reach the model) ----
export const tools = {
  search_restaurants: [{ cuisine: z.string().optional(), query: z.string().optional(), veg_only: z.boolean().optional(), max_price: z.number().optional(), min_rating: z.number().optional(), max_eta: z.number().optional() },
    { results: z.array(z.any()) }, (u,a) => ({ results: restaurants.filter(r => r.open && low(r.city) === low(u.profile.city)
      && (!a.cuisine || low(r.cuisine).includes(low(a.cuisine))) && (!a.min_rating || r.rating >= a.min_rating))
      .map(r => ({ restaurant_id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating,
        matches: dishes.filter(d => d.rid === r.id && !unsafe(d, u.profile) && (!a.veg_only || d.diet === 'veg')
          && (!a.max_price || d.price <= a.max_price) && (!a.query || low(d.name).includes(low(a.query)))
          && (!a.max_eta || eta(r,d,u.profile) <= a.max_eta))
          .slice(0,5).map(d => ({ dish_id: d.id, name: d.name, price: d.price, spice: d.spice, eta_min: eta(r,d,u.profile) })) }))
      .filter(r => r.matches.length).sort((x,y) => y.rating - x.rating).slice(0,10) })],
  get_menu: [{ restaurant_id: z.string() }, { dishes: z.array(z.any()) }, (u,a) => { need(rest(a.restaurant_id), 'Restaurant not found');
    return { dishes: dishes.filter(d => d.rid === a.restaurant_id && !unsafe(d,u.profile)).map(({ rid, ...d }) => d) }; }],
  add_to_cart: [{ dish_id: z.string(), qty: z.number().int().min(0).max(50) }, { items: z.array(z.any()), total: z.number(), over_budget: z.boolean() }, (u,a) => {
    const d = dishes.find(x => x.id === a.dish_id); need(d, 'Dish not found');
    if (a.qty > 0) {
      need(!unsafe(d,u.profile), `Blocked: ${unsafe(d,u.profile)}`);
      need(rest(d.rid)?.open && low(rest(d.rid).city) === low(u.profile.city), 'Restaurant is closed or not in your city');
      need(u.cart.every(i => dishes.find(x => x.id === i.dish_id).rid === d.rid), 'Cart has another restaurant. Remove those items first (qty 0).');
    }
    u.cart = u.cart.filter(i => i.dish_id !== d.id); if (a.qty) u.cart.push({ dish_id: d.id, qty: a.qty });
    u.preview = null; return cartView(u); }],
  view_cart: [{}, { items: z.array(z.any()), total: z.number(), over_budget: z.boolean() }, u => cartView(u)],
  preview_order: [{}, { confirmation_id: z.string(), expires_in_sec: z.number(), needs_high_value_confirmation: z.boolean(), cart: z.any() }, u => {
    need(u.cart.length, 'Cart is empty'); const cart = cartView(u);
    u.preview = { id: uid(), expires: Date.now() + 300000, cart };
    return { confirmation_id: u.preview.id, expires_in_sec: 300, needs_high_value_confirmation: cart.total > 2000, cart }; }],
  place_order: [{ confirmation_id: z.string(), confirm_high_value: z.boolean().optional() }, { order_id: z.string(), status: z.string() }, (u,a) => {
    const p = u.preview; need(p && p.id === a.confirmation_id && p.expires > Date.now(), 'Invalid or expired confirmation id. Call preview_order.');
    need(p.cart.total <= 2000 || a.confirm_high_value, 'Above ₹2000: ask the user again, then set confirm_high_value');
    for (const i of u.cart) { const d = dishes.find(x => x.id === i.dish_id); need(!unsafe(d,u.profile) && rest(d.rid).open, 'Cart is no longer valid'); }
    const id = uid(); db.orders[id] = { user: u.id, at: Date.now(), cart: p.cart };
    u.cart = []; u.preview = null; return { order_id: id, status: 'PLACED' }; }],
  track_order: [{ order_id: z.string() }, { order_id: z.string(), status: z.string() }, (u,a) => ({ order_id: a.order_id, status: status(ownOrder(u,a.order_id)) })],
  cancel_order: [{ order_id: z.string() }, { order_id: z.string(), status: z.string() }, (u,a) => { const o = ownOrder(u,a.order_id);
    need(['PLACED','ACCEPTED'].includes(status(o)), 'Too late to cancel'); o.cancelled = true; return { order_id: a.order_id, status: 'CANCELLED' }; }]
};
export function run(token, name, args = {}) { const out = tools[name][2](db.users[token], args); save(); return out; }
export { createUser };

// ---- HTTP ----
export const app = express(); app.use(express.json());
const bad = (res, e, code = 400) => res.status(code).json({ error: e.message });
app.use(express.static('public'));
app.post('/api/eval/token', (q,res) => { try { res.json({ token: createUser(q.body) }); } catch (e) { bad(res,e); } });
app.post('/api/signup', (q,res) => { try {
  const { email, password, profile } = q.body; need(email && password?.length >= 8, 'Email and 8+ character password required');
  need(!Object.values(db.users).some(u => u.email === low(email)), 'Email already registered');
  const salt = uid(); res.json({ token: createUser(profile, { email: low(email), salt, pass: hash(password,salt) }) });
} catch (e) { bad(res,e); } });
app.post('/api/login', (q,res) => { const { email, password } = q.body;
  const f = Object.entries(db.users).find(([,u]) => u.email === low(email));
  if (!f || f[1].pass !== hash(String(password), f[1].salt)) return bad(res, new Error('Wrong email or password'), 401);
  res.json({ token: f[0] }); });
app.all('/mcp', async (req,res) => {
  const token = req.headers.authorization?.replace(/^Bearer /,'');
  if (!Object.hasOwn(db.users, token ?? '')) return bad(res, new Error('Unauthorized'), 401);
  if (req.method !== 'POST') return res.status(405).end();
  const server = new McpServer({ name: 'twiggy', version: '1.0.0' });
  for (const [name, [inputSchema, outputSchema]] of Object.entries(tools))
    server.registerTool(name, { description: name.replaceAll('_',' '), inputSchema, outputSchema }, async args => {
      try { const out = run(token,name,args); return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out }; }
      catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
    });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport); await transport.handleRequest(req,res,req.body);
});
genie(app, db, run);
if (process.env.NODE_ENV !== 'test') app.listen(process.env.PORT || 3000, () => console.log('Listening'));
