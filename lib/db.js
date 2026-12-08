'use strict';
/**
 * Database layer.
 *  - Production / cloud:  DATABASE_URL set  -> managed PostgreSQL (Neon / Amazon RDS) via `pg`
 *  - Local development:   no DATABASE_URL   -> embedded PostgreSQL (PGlite), same SQL dialect
 */
const bcrypt = require('bcryptjs');

let mode = 'postgres';
let pool = null;
let lite = null;
let readyPromise = null;

function usingCloudDb() {
  return !!process.env.DATABASE_URL;
}

async function connect() {
  if (usingCloudDb()) {
    const { Pool } = require('pg');
    const needsSsl = !/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: needsSsl ? { rejectUnauthorized: false } : false,
      max: 5,
    });
    mode = 'postgres';
  } else {
    const { PGlite } = require('@electric-sql/pglite');
    // In-memory by default; set PGLITE_DIR to persist locally between restarts.
    lite = new PGlite(process.env.PGLITE_DIR || undefined);
    mode = 'pglite';
  }
}

async function query(text, params = []) {
  if (mode === 'pglite') {
    const r = await lite.query(text, params);
    return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
  }
  const r = await pool.query(text, params);
  return { rows: r.rows, rowCount: r.rowCount };
}

/** Run fn(q) inside a transaction. q(text, params) behaves like query(). */
async function tx(fn) {
  if (mode === 'pglite') {
    return lite.transaction(async (t) => {
      const q = async (text, params = []) => {
        const r = await t.query(text, params);
        return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
      };
      return fn(q);
    });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const q = async (text, params = []) => {
      const r = await client.query(text, params);
      return { rows: r.rows, rowCount: r.rowCount };
    };
    const out = await fn(q);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  } finally {
    client.release();
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','manager','cashier')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'General',
  price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  reorder_level INTEGER NOT NULL DEFAULT 5 CHECK (reorder_level >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY,
  invoice_no TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id),
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  subtotal NUMERIC(12,2) NOT NULL,
  discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax NUMERIC(12,2) NOT NULL DEFAULT 0,
  total NUMERIC(12,2) NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','card','online')),
  amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS sale_items (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price NUMERIC(12,2) NOT NULL,
  line_total NUMERIC(12,2) NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);
CREATE INDEX IF NOT EXISTS idx_items_sale ON sale_items(sale_id);
`;

async function seed() {
  const u = await query('SELECT COUNT(*)::int AS n FROM users');
  if (u.rows[0].n === 0) {
    const users = [
      ['Admin User', 'admin@poscloud.com', 'admin123', 'admin'],
      ['Sara Manager', 'manager@poscloud.com', 'manager123', 'manager'],
      ['Ali Cashier', 'cashier@poscloud.com', 'cashier123', 'cashier'],
    ];
    for (const [name, email, pw, role] of users) {
      await query(
        'INSERT INTO users (name,email,password_hash,role) VALUES ($1,$2,$3,$4)',
        [name, email, bcrypt.hashSync(pw, 8), role]
      );
    }
  }
  const p = await query('SELECT COUNT(*)::int AS n FROM products');
  if (p.rows[0].n === 0) {
    const products = [
      ['Basmati Rice 5kg', 'GRC-001', 'Grocery', 1850, 40, 10],
      ['Cooking Oil 1L', 'GRC-002', 'Grocery', 620, 60, 15],
      ['Sugar 1kg', 'GRC-003', 'Grocery', 160, 80, 20],
      ['Tea Pack 475g', 'GRC-004', 'Grocery', 780, 35, 10],
      ['Milk 1L', 'DRY-001', 'Dairy', 280, 50, 15],
      ['Yogurt 500g', 'DRY-002', 'Dairy', 190, 30, 10],
      ['Cold Drink 1.5L', 'BEV-001', 'Beverages', 220, 70, 20],
      ['Mineral Water 1.5L', 'BEV-002', 'Beverages', 110, 90, 25],
      ['Chicken Burger', 'CAF-001', 'Cafe', 550, 25, 8],
      ['Cappuccino', 'CAF-002', 'Cafe', 420, 40, 10],
      ['Paracetamol 500mg (10)', 'PHM-001', 'Pharmacy', 45, 100, 30],
      ['Hand Sanitizer 100ml', 'PHM-002', 'Pharmacy', 250, 4, 8],
      ['Notebook A4', 'STN-001', 'Stationery', 180, 55, 15],
      ['Ball Pen (Pack of 10)', 'STN-002', 'Stationery', 150, 3, 10],
    ];
    for (const [name, sku, cat, price, stock, rl] of products) {
      await query(
        'INSERT INTO products (name,sku,category,price,stock,reorder_level) VALUES ($1,$2,$3,$4,$5,$6)',
        [name, sku, cat, price, stock, rl]
      );
    }
  }
  const c = await query('SELECT COUNT(*)::int AS n FROM customers');
  if (c.rows[0].n === 0) {
    const customers = [
      ['Walk-in Customer', null, null],
      ['Ahmed Khan', '0300-1234567', 'ahmed@example.com'],
      ['Fatima Noor', '0321-7654321', 'fatima@example.com'],
      ['Usman Traders', '021-3456789', 'usman.traders@example.com'],
    ];
    for (const [name, phone, email] of customers) {
      await query('INSERT INTO customers (name,phone,email) VALUES ($1,$2,$3)', [name, phone, email]);
    }
  }
}

/** Connect, create tables and seed demo data once per process (serverless cold start safe). */
function init() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await connect();
      // Run each statement separately for driver compatibility.
      const stmts = SCHEMA.split(';').map((s) => s.trim()).filter(Boolean);
      for (const s of stmts) await query(s);
      await seed();
    })().catch((e) => {
      readyPromise = null; // allow retry on next request
      throw e;
    });
  }
  return readyPromise;
}

function dbInfo() {
  return mode === 'pglite' ? 'Embedded PostgreSQL (local dev)' : 'Managed PostgreSQL (cloud)';
}

module.exports = { init, query, tx, dbInfo };
