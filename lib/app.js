'use strict';
const express = require('express');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./db');

const TAX_RATE = Number(process.env.TAX_RATE ?? 0.05);
const TZ = process.env.APP_TZ || 'Asia/Karachi';
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
if (!process.env.JWT_SECRET && (process.env.VERCEL || process.env.NODE_ENV === 'production')) {
  throw new Error('JWT_SECRET environment variable must be set in production');
}
const startedAt = Date.now();
const stats = { requests: 0, errors: 0 };

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));

// ---- security headers + structured request logging (CloudWatch-style) ----
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (req.path.startsWith('/api')) {
    stats.requests++;
    const t0 = Date.now();
    res.on('finish', () => {
      if (res.statusCode >= 500) stats.errors++;
      if (process.env.NODE_ENV !== 'test') {
        console.log(JSON.stringify({ t: new Date().toISOString(), method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - t0 }));
      }
    });
  }
  next();
});

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);

// ---- validation helpers ----
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const toInt = (v) => (Number.isInteger(Number(v)) ? Number(v) : NaN);
const toNum = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// make sure DB is ready before any API call (works for serverless cold starts)
app.use('/api', wrap(async (req, res, next) => { await db.init(); next(); }));

// ---- auth ----
function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (e) {
    res.status(401).json({ error: 'Session expired. Please log in again.' });
  }
}
const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'You do not have permission to do this' });

async function audit(userId, action, detail) {
  try { await db.query('INSERT INTO audit_log (user_id, action, detail) VALUES ($1,$2,$3)', [userId || null, action, detail || null]); } catch (_) { /* non-fatal */ }
}

// ---- public ----
app.get('/api/health', wrap(async (req, res) => {
  const t0 = Date.now();
  await db.query('SELECT 1');
  res.json({ status: 'ok', database: db.dbInfo(), db_latency_ms: Date.now() - t0, uptime_s: Math.round((Date.now() - startedAt) / 1000), time: new Date().toISOString() });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const email = str(req.body.email).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!isEmail(email) || !password) throw bad('Enter a valid email and password');
  const r = await db.query('SELECT * FROM users WHERE email=$1', [email]);
  const u = r.rows[0];
  if (!u || !u.active || !bcrypt.compareSync(password, u.password_hash)) throw new HttpError(401, 'Invalid email or password');
  const token = jwt.sign({ id: u.id, name: u.name, email: u.email, role: u.role }, JWT_SECRET, { expiresIn: '12h' });
  await audit(u.id, 'LOGIN', u.email);
  res.json({ token, user: { id: u.id, name: u.name, email: u.email, role: u.role }, tax_rate: TAX_RATE });
}));

app.use('/api', (req, res, next) => (req.path === '/health' || req.path === '/auth/login' ? next() : auth(req, res, next)));

app.get('/api/auth/me', wrap(async (req, res) => {
  const r = await db.query('SELECT id,name,email,role,active FROM users WHERE id=$1', [req.user.id]);
  if (!r.rows[0] || !r.rows[0].active) throw new HttpError(401, 'Account disabled');
  res.json({ user: r.rows[0], tax_rate: TAX_RATE });
}));

// ---- products ----
const PRODUCT_COLS = 'id,name,sku,category,price::float8 AS price,stock,reorder_level,active';

app.get('/api/products', wrap(async (req, res) => {
  const r = await db.query(`SELECT ${PRODUCT_COLS} FROM products WHERE active=TRUE ORDER BY category, name`);
  res.json(r.rows);
}));

function validateProduct(b, partial) {
  const out = {};
  const name = str(b.name), sku = str(b.sku).toUpperCase(), category = str(b.category) || 'General';
  const price = toNum(b.price), stock = toInt(b.stock), rl = toInt(b.reorder_level ?? 5);
  if (!name) throw bad('Product name is required');
  if (!sku) throw bad('SKU is required');
  if (!(price >= 0)) throw bad('Price must be a number 0 or more');
  if (!partial && !(stock >= 0)) throw bad('Stock must be a whole number 0 or more');
  if (!(rl >= 0)) throw bad('Reorder level must be a whole number 0 or more');
  Object.assign(out, { name, sku, category, price: round2(price), stock, reorder_level: rl });
  return out;
}

app.post('/api/products', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const p = validateProduct(req.body, false);
  try {
    const r = await db.query(
      `INSERT INTO products (name,sku,category,price,stock,reorder_level) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${PRODUCT_COLS}`,
      [p.name, p.sku, p.category, p.price, p.stock, p.reorder_level]
    );
    await audit(req.user.id, 'PRODUCT_CREATE', p.sku);
    res.status(201).json(r.rows[0]);
  } catch (e) {
    if (/unique|duplicate/i.test(e.message)) throw new HttpError(409, 'A product with this SKU already exists');
    throw e;
  }
}));

app.put('/api/products/:id', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const id = toInt(req.params.id);
  const p = validateProduct({ ...req.body, stock: req.body.stock ?? 0 }, true);
  try {
    const r = await db.query(
      `UPDATE products SET name=$1, sku=$2, category=$3, price=$4, reorder_level=$5 WHERE id=$6 AND active=TRUE RETURNING ${PRODUCT_COLS}`,
      [p.name, p.sku, p.category, p.price, p.reorder_level, id]
    );
    if (!r.rows[0]) throw new HttpError(404, 'Product not found');
    await audit(req.user.id, 'PRODUCT_UPDATE', p.sku);
    res.json(r.rows[0]);
  } catch (e) {
    if (/unique|duplicate/i.test(e.message)) throw new HttpError(409, 'A product with this SKU already exists');
    throw e;
  }
}));

app.post('/api/products/:id/restock', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const id = toInt(req.params.id);
  const qty = toInt(req.body.qty);
  if (!(qty > 0)) throw bad('Restock quantity must be a whole number greater than 0');
  const r = await db.query(`UPDATE products SET stock = stock + $1 WHERE id=$2 AND active=TRUE RETURNING ${PRODUCT_COLS}`, [qty, id]);
  if (!r.rows[0]) throw new HttpError(404, 'Product not found');
  await audit(req.user.id, 'RESTOCK', `${r.rows[0].sku} +${qty}`);
  res.json(r.rows[0]);
}));

app.delete('/api/products/:id', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const id = toInt(req.params.id);
  const used = await db.query('SELECT 1 FROM sale_items WHERE product_id=$1 LIMIT 1', [id]);
  let r;
  if (used.rows.length) r = await db.query('UPDATE products SET active=FALSE WHERE id=$1 RETURNING sku', [id]);
  else r = await db.query('DELETE FROM products WHERE id=$1 RETURNING sku', [id]);
  if (!r.rows[0]) throw new HttpError(404, 'Product not found');
  await audit(req.user.id, 'PRODUCT_DELETE', r.rows[0].sku);
  res.json({ ok: true });
}));

// ---- customers ----
function validateCustomer(b) {
  const name = str(b.name), phone = str(b.phone), email = str(b.email).toLowerCase();
  if (!name) throw bad('Customer name is required');
  if (phone && !/^[0-9+\-\s()]{6,20}$/.test(phone)) throw bad('Enter a valid phone number');
  if (email && !isEmail(email)) throw bad('Enter a valid email address');
  return { name, phone: phone || null, email: email || null };
}
app.get('/api/customers', wrap(async (req, res) => {
  const r = await db.query(`
    SELECT c.id, c.name, c.phone, c.email,
           COUNT(s.id)::int AS orders, COALESCE(SUM(s.total),0)::float8 AS total_spent
    FROM customers c LEFT JOIN sales s ON s.customer_id = c.id
    GROUP BY c.id ORDER BY c.name`);
  res.json(r.rows);
}));
app.post('/api/customers', wrap(async (req, res) => {
  const c = validateCustomer(req.body);
  const r = await db.query('INSERT INTO customers (name,phone,email) VALUES ($1,$2,$3) RETURNING id,name,phone,email', [c.name, c.phone, c.email]);
  res.status(201).json(r.rows[0]);
}));
app.put('/api/customers/:id', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const c = validateCustomer(req.body);
  const r = await db.query('UPDATE customers SET name=$1, phone=$2, email=$3 WHERE id=$4 RETURNING id,name,phone,email', [c.name, c.phone, c.email, toInt(req.params.id)]);
  if (!r.rows[0]) throw new HttpError(404, 'Customer not found');
  res.json(r.rows[0]);
}));
app.delete('/api/customers/:id', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const r = await db.query('DELETE FROM customers WHERE id=$1 RETURNING id', [toInt(req.params.id)]);
  if (!r.rows[0]) throw new HttpError(404, 'Customer not found');
  res.json({ ok: true });
}));

// ---- employees (admin only) ----
const ROLES = ['admin', 'manager', 'cashier'];
app.get('/api/employees', requireRole('admin'), wrap(async (req, res) => {
  const r = await db.query(`
    SELECT u.id,u.name,u.email,u.role,u.active,
           COUNT(s.id)::int AS sales_count, COALESCE(SUM(s.total),0)::float8 AS sales_total
    FROM users u LEFT JOIN sales s ON s.user_id=u.id
    GROUP BY u.id ORDER BY u.id`);
  res.json(r.rows);
}));
app.post('/api/employees', requireRole('admin'), wrap(async (req, res) => {
  const name = str(req.body.name), email = str(req.body.email).toLowerCase(), role = str(req.body.role);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!name) throw bad('Name is required');
  if (!isEmail(email)) throw bad('Enter a valid email address');
  if (!ROLES.includes(role)) throw bad('Role must be admin, manager or cashier');
  if (password.length < 6) throw bad('Password must be at least 6 characters');
  try {
    const r = await db.query('INSERT INTO users (name,email,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id,name,email,role,active', [name, email, bcrypt.hashSync(password, 8), role]);
    await audit(req.user.id, 'EMPLOYEE_CREATE', email);
    res.status(201).json(r.rows[0]);
  } catch (e) {
    if (/unique|duplicate/i.test(e.message)) throw new HttpError(409, 'An employee with this email already exists');
    throw e;
  }
}));
app.put('/api/employees/:id', requireRole('admin'), wrap(async (req, res) => {
  const id = toInt(req.params.id);
  const name = str(req.body.name), role = str(req.body.role);
  const active = req.body.active !== false;
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!name) throw bad('Name is required');
  if (!ROLES.includes(role)) throw bad('Role must be admin, manager or cashier');
  if (password && password.length < 6) throw bad('Password must be at least 6 characters');
  if (id === req.user.id && (!active || role !== 'admin')) throw bad('You cannot disable or demote your own account');
  const r = await db.query(
    `UPDATE users SET name=$1, role=$2, active=$3${password ? ', password_hash=$5' : ''} WHERE id=$4 RETURNING id,name,email,role,active`,
    password ? [name, role, active, id, bcrypt.hashSync(password, 8)] : [name, role, active, id]
  );
  if (!r.rows[0]) throw new HttpError(404, 'Employee not found');
  await audit(req.user.id, 'EMPLOYEE_UPDATE', r.rows[0].email);
  res.json(r.rows[0]);
}));
app.delete('/api/employees/:id', requireRole('admin'), wrap(async (req, res) => {
  const id = toInt(req.params.id);
  if (id === req.user.id) throw bad('You cannot delete your own account');
  const used = await db.query('SELECT 1 FROM sales WHERE user_id=$1 LIMIT 1', [id]);
  let r;
  if (used.rows.length) r = await db.query('UPDATE users SET active=FALSE WHERE id=$1 RETURNING email', [id]);
  else r = await db.query('DELETE FROM users WHERE id=$1 RETURNING email', [id]);
  if (!r.rows[0]) throw new HttpError(404, 'Employee not found');
  await audit(req.user.id, 'EMPLOYEE_REMOVE', r.rows[0].email);
  res.json({ ok: true, deactivated: used.rows.length > 0 });
}));

// ---- sales ----
app.post('/api/sales', wrap(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) throw bad('Cart is empty');
  if (items.length > 100) throw bad('Too many line items');
  const method = str(req.body.payment_method);
  if (!['cash', 'card', 'online'].includes(method)) throw bad('Choose a payment method');
  const customerId = req.body.customer_id ? toInt(req.body.customer_id) : null;
  if (req.body.customer_id && !(customerId > 0)) throw bad('Invalid customer');

  // merge duplicate product lines
  const wanted = new Map();
  for (const it of items) {
    const pid = toInt(it.product_id), qty = toInt(it.qty);
    if (!(pid > 0) || !(qty > 0) || qty > 10000) throw bad('Each item needs a valid product and quantity');
    wanted.set(pid, (wanted.get(pid) || 0) + qty);
  }

  const discType = str(req.body.discount_type) || 'amount';
  const discVal = req.body.discount_value === undefined || req.body.discount_value === '' ? 0 : toNum(req.body.discount_value);
  if (!(discVal >= 0)) throw bad('Discount must be 0 or more');
  if (!['amount', 'percent'].includes(discType)) throw bad('Invalid discount type');
  if (discType === 'percent' && discVal > 100) throw bad('Percent discount cannot exceed 100');

  const sale = await db.tx(async (q) => {
    if (customerId) {
      const c = await q('SELECT id FROM customers WHERE id=$1', [customerId]);
      if (!c.rows[0]) throw bad('Customer not found');
    }
    const lines = [];
    let subtotal = 0;
    for (const [pid, qty] of wanted) {
      const pr = await q('SELECT id,name,price::float8 AS price,stock FROM products WHERE id=$1 AND active=TRUE FOR UPDATE', [pid]);
      const p = pr.rows[0];
      if (!p) throw bad(`Product #${pid} not found`);
      if (p.stock < qty) throw new HttpError(409, `Insufficient stock for "${p.name}" (available: ${p.stock})`);
      const lineTotal = round2(p.price * qty);
      subtotal += lineTotal;
      lines.push({ pid, name: p.name, qty, unit: p.price, lineTotal });
    }
    subtotal = round2(subtotal);
    let discount = discType === 'percent' ? round2((subtotal * discVal) / 100) : round2(discVal);
    if (discount > subtotal) throw bad('Discount cannot exceed the subtotal');
    const taxable = subtotal - discount;
    const tax = round2(taxable * TAX_RATE);
    const total = round2(taxable + tax);
    let paid = req.body.amount_paid === undefined || req.body.amount_paid === '' ? total : toNum(req.body.amount_paid);
    if (!(paid >= 0)) throw bad('Invalid amount paid');
    if (method === 'cash' && paid < total) throw bad(`Cash received (${paid}) is less than the total (${total})`);
    if (method !== 'cash') paid = total;

    const ins = await q(
      `INSERT INTO sales (invoice_no,user_id,customer_id,subtotal,discount,tax,total,payment_method,amount_paid)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      ['TMP-' + Math.random().toString(36).slice(2), req.user.id, customerId, subtotal, discount, tax, total, method, paid]
    );
    const saleId = ins.rows[0].id;
    await q(`UPDATE sales SET invoice_no = 'INV-' || LPAD(id::text, 6, '0') WHERE id=$1`, [saleId]);
    for (const l of lines) {
      await q('INSERT INTO sale_items (sale_id,product_id,name,qty,unit_price,line_total) VALUES ($1,$2,$3,$4,$5,$6)', [saleId, l.pid, l.name, l.qty, l.unit, l.lineTotal]);
      // automatic inventory update (the "Lambda" step of the workflow)
      await q('UPDATE products SET stock = stock - $1 WHERE id=$2', [l.qty, l.pid]);
    }
    return saleId;
  });
  await audit(req.user.id, 'SALE', `sale #${sale}`);
  res.status(201).json(await loadReceipt(sale));
}));

async function loadReceipt(id) {
  const s = await db.query(
    `SELECT s.id, s.invoice_no, s.subtotal::float8 AS subtotal, s.discount::float8 AS discount, s.tax::float8 AS tax,
            s.total::float8 AS total, s.payment_method, s.amount_paid::float8 AS amount_paid, s.created_at,
            u.name AS cashier, c.name AS customer
     FROM sales s LEFT JOIN users u ON u.id=s.user_id LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=$1`, [id]);
  if (!s.rows[0]) return null;
  const items = await db.query('SELECT name, qty, unit_price::float8 AS unit_price, line_total::float8 AS line_total FROM sale_items WHERE sale_id=$1 ORDER BY id', [id]);
  const sale = s.rows[0];
  sale.change = Math.max(0, round2(sale.amount_paid - sale.total));
  return { ...sale, items: items.rows, tax_rate: TAX_RATE };
}

app.get('/api/sales', wrap(async (req, res) => {
  const mine = req.user.role === 'cashier';
  const r = await db.query(
    `SELECT s.id, s.invoice_no, s.total::float8 AS total, s.payment_method, s.created_at, u.name AS cashier, c.name AS customer,
            (SELECT COALESCE(SUM(qty),0)::int FROM sale_items WHERE sale_id=s.id) AS items
     FROM sales s LEFT JOIN users u ON u.id=s.user_id LEFT JOIN customers c ON c.id=s.customer_id
     ${mine ? 'WHERE s.user_id=$1' : ''} ORDER BY s.id DESC LIMIT 200`, mine ? [req.user.id] : []);
  res.json(r.rows);
}));

app.get('/api/sales/:id', wrap(async (req, res) => {
  const rec = await loadReceipt(toInt(req.params.id));
  if (!rec) throw new HttpError(404, 'Sale not found');
  res.json(rec);
}));

// ---- dashboard & reports ----
const DAY = `to_char(s.created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD')`;
const TODAY = `to_char(NOW() AT TIME ZONE '${TZ}', 'YYYY-MM-DD')`;

function range(req) {
  const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  const from = ok(req.query.from) ? req.query.from : '1970-01-01';
  const to = ok(req.query.to) ? req.query.to : '2999-12-31';
  return [from, to];
}

app.get('/api/dashboard', requireRole('admin', 'manager', 'cashier'), wrap(async (req, res) => {
  const t = await db.query(`SELECT COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS revenue FROM sales s WHERE ${DAY} = ${TODAY}`);
  const all = await db.query('SELECT COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS revenue FROM sales');
  const low = await db.query('SELECT COUNT(*)::int AS n FROM products WHERE active=TRUE AND stock <= reorder_level');
  const prod = await db.query('SELECT COUNT(*)::int AS n, COALESCE(SUM(stock*price),0)::float8 AS value FROM products WHERE active=TRUE');
  const cust = await db.query('SELECT COUNT(*)::int AS n FROM customers');
  const daily = await db.query(`
    SELECT ${DAY} AS day, COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS revenue
    FROM sales s WHERE s.created_at >= NOW() - INTERVAL '7 days' GROUP BY 1 ORDER BY 1`);
  const top = await db.query(`
    SELECT name, SUM(qty)::int AS qty, SUM(line_total)::float8 AS revenue FROM sale_items GROUP BY name ORDER BY qty DESC, name LIMIT 5`);
  const recent = await db.query(`
    SELECT s.id, s.invoice_no, s.total::float8 AS total, s.payment_method, s.created_at, u.name AS cashier
    FROM sales s LEFT JOIN users u ON u.id=s.user_id ORDER BY s.id DESC LIMIT 6`);
  const lowList = await db.query('SELECT id,name,sku,stock,reorder_level FROM products WHERE active=TRUE AND stock <= reorder_level ORDER BY stock LIMIT 8');
  res.json({
    today: t.rows[0], all_time: all.rows[0], low_stock: low.rows[0].n, products: prod.rows[0], customers: cust.rows[0].n,
    daily: daily.rows, top_products: top.rows, recent_sales: recent.rows, low_stock_items: lowList.rows,
  });
}));

app.get('/api/reports/sales', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const [from, to] = range(req);
  const daily = await db.query(`
    SELECT ${DAY} AS day, COUNT(*)::int AS orders, COALESCE(SUM(subtotal),0)::float8 AS subtotal,
           COALESCE(SUM(discount),0)::float8 AS discount, COALESCE(SUM(tax),0)::float8 AS tax, COALESCE(SUM(total),0)::float8 AS revenue
    FROM sales s WHERE ${DAY} BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`, [from, to]);
  const pay = await db.query(`
    SELECT payment_method, COUNT(*)::int AS orders, COALESCE(SUM(total),0)::float8 AS revenue
    FROM sales s WHERE ${DAY} BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 3 DESC`, [from, to]);
  const totals = daily.rows.reduce((a, d) => ({ orders: a.orders + d.orders, revenue: round2(a.revenue + d.revenue), tax: round2(a.tax + d.tax), discount: round2(a.discount + d.discount) }), { orders: 0, revenue: 0, tax: 0, discount: 0 });
  res.json({ from, to, totals, daily: daily.rows, payment_methods: pay.rows });
}));

app.get('/api/reports/best-sellers', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const [from, to] = range(req);
  const r = await db.query(`
    SELECT i.name, SUM(i.qty)::int AS qty, SUM(i.line_total)::float8 AS revenue
    FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE ${DAY} BETWEEN $1 AND $2
    GROUP BY i.name ORDER BY qty DESC, i.name LIMIT 15`, [from, to]);
  res.json(r.rows);
}));

app.get('/api/reports/inventory', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const r = await db.query(`
    SELECT id,name,sku,category,stock,reorder_level,price::float8 AS price, (stock*price)::float8 AS value,
           CASE WHEN stock = 0 THEN 'out' WHEN stock <= reorder_level THEN 'low' ELSE 'ok' END AS status
    FROM products WHERE active=TRUE ORDER BY CASE WHEN stock=0 THEN 0 WHEN stock <= reorder_level THEN 1 ELSE 2 END, name`);
  res.json({ items: r.rows, total_value: round2(r.rows.reduce((a, p) => a + p.value, 0)) });
}));

app.get('/api/reports/employees', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const [from, to] = range(req);
  const r = await db.query(`
    SELECT u.id, u.name, u.role, COUNT(s.id)::int AS orders, COALESCE(SUM(s.total),0)::float8 AS revenue,
           COALESCE(AVG(s.total),0)::float8 AS avg_order
    FROM users u LEFT JOIN sales s ON s.user_id=u.id AND ${DAY} BETWEEN $1 AND $2
    WHERE u.active=TRUE GROUP BY u.id ORDER BY revenue DESC, u.name`, [from, to]);
  res.json(r.rows);
}));

// ---- system monitor (CloudWatch-style view) ----
app.get('/api/system', requireRole('admin', 'manager'), wrap(async (req, res) => {
  const t0 = Date.now();
  await db.query('SELECT 1');
  const counts = await db.query(`SELECT (SELECT COUNT(*) FROM users)::int AS users, (SELECT COUNT(*) FROM products)::int AS products,
    (SELECT COUNT(*) FROM customers)::int AS customers, (SELECT COUNT(*) FROM sales)::int AS sales`);
  const log = await db.query(`SELECT a.id, a.action, a.detail, a.created_at, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 25`);
  res.json({
    status: 'ok', database: db.dbInfo(), db_latency_ms: Date.now() - t0, uptime_s: Math.round((Date.now() - startedAt) / 1000),
    requests_served: stats.requests, server_errors: stats.errors, node: process.version,
    region: process.env.VERCEL_REGION || process.env.AWS_REGION || 'local', platform: process.env.VERCEL ? 'Vercel (serverless)' : 'Node.js server',
    records: counts.rows[0], audit: log.rows,
  });
}));

// ---- 404 for unknown API routes, static frontend, error handler ----
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  const status = err.status || 500;
  if (status >= 500) console.error(JSON.stringify({ t: new Date().toISOString(), level: 'error', path: req.path, message: err.message }));
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server' : err.message });
});

module.exports = app;
