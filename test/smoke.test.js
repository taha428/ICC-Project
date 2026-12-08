'use strict';
process.env.NODE_ENV = 'test';
const http = require('http');
const app = require('../lib/app');
const db = require('../lib/db');

let base, passed = 0, failed = 0;
const results = [];

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch (_) { /* no body */ }
  return { status: res.status, json };
}
function check(name, cond, extra) {
  if (cond) { passed++; results.push('PASS  ' + name); }
  else { failed++; results.push('FAIL  ' + name + (extra ? '  -> ' + JSON.stringify(extra) : '')); }
}

(async () => {
  await db.init();
  const server = http.createServer(app).listen(0);
  base = 'http://127.0.0.1:' + server.address().port;

  let r = await call('GET', '/api/health');
  check('health endpoint ok', r.status === 200 && r.json.status === 'ok', r);

  r = await call('GET', '/api/products');
  check('products require login (401)', r.status === 401, r);

  r = await call('POST', '/api/auth/login', { email: 'admin@poscloud.com', password: 'wrong' });
  check('bad password rejected (401)', r.status === 401, r);
  r = await call('POST', '/api/auth/login', { email: 'nope', password: '' });
  check('invalid login input rejected (400)', r.status === 400, r);

  r = await call('POST', '/api/auth/login', { email: 'admin@poscloud.com', password: 'admin123' });
  check('admin login', r.status === 200 && r.json.token, r);
  const admin = r.json.token;
  r = await call('POST', '/api/auth/login', { email: 'manager@poscloud.com', password: 'manager123' });
  const manager = r.json.token;
  r = await call('POST', '/api/auth/login', { email: 'cashier@poscloud.com', password: 'cashier123' });
  check('cashier login', r.status === 200 && r.json.user.role === 'cashier', r);
  const cashier = r.json.token;

  r = await call('GET', '/api/products', null, cashier);
  check('list products', r.status === 200 && r.json.length >= 14, { n: r.json && r.json.length });
  const products = r.json;
  const rice = products.find((p) => p.sku === 'GRC-001');
  const oil = products.find((p) => p.sku === 'GRC-002');

  // role-based access
  r = await call('POST', '/api/products', { name: 'X', sku: 'X1', price: 5, stock: 1 }, cashier);
  check('cashier cannot create product (403)', r.status === 403, r);
  r = await call('GET', '/api/employees', null, manager);
  check('manager cannot list employees (403)', r.status === 403, r);
  r = await call('GET', '/api/reports/sales', null, cashier);
  check('cashier cannot view reports (403)', r.status === 403, r);

  // product CRUD
  r = await call('POST', '/api/products', { name: '', sku: 'T1', price: 5, stock: 1 }, manager);
  check('product validation: empty name (400)', r.status === 400, r);
  r = await call('POST', '/api/products', { name: 'Test Item', sku: 'tst-1', category: 'Test', price: 99.5, stock: 10, reorder_level: 2 }, manager);
  check('manager creates product', r.status === 201 && r.json.sku === 'TST-1', r);
  const tid = r.json.id;
  r = await call('POST', '/api/products', { name: 'Dup', sku: 'TST-1', price: 1, stock: 1 }, manager);
  check('duplicate SKU rejected (409)', r.status === 409, r);
  r = await call('PUT', '/api/products/' + tid, { name: 'Test Item 2', sku: 'TST-1', category: 'Test', price: 120, reorder_level: 3 }, manager);
  check('update product', r.status === 200 && r.json.price === 120 && r.json.name === 'Test Item 2', r);
  r = await call('POST', `/api/products/${tid}/restock`, { qty: 5 }, manager);
  check('restock adds stock', r.status === 200 && r.json.stock === 15, r);
  r = await call('POST', `/api/products/${tid}/restock`, { qty: -3 }, manager);
  check('restock rejects negative (400)', r.status === 400, r);

  // sale flow: stock deduction + totals
  const riceBefore = rice.stock;
  r = await call('POST', '/api/sales', { items: [{ product_id: rice.id, qty: 2 }, { product_id: oil.id, qty: 3 }], payment_method: 'cash', amount_paid: 10000, discount_type: 'percent', discount_value: 10 }, cashier);
  // subtotal = 2*1850 + 3*620 = 5560 ; discount 556 ; taxable 5004 ; tax 250.2 ; total 5254.2
  check('sale created with invoice no', r.status === 201 && /^INV-\d{6}$/.test(r.json.invoice_no), r);
  check('sale totals correct (subtotal/discount/tax/total)', r.json.subtotal === 5560 && r.json.discount === 556 && r.json.tax === 250.2 && r.json.total === 5254.2, r.json);
  check('change calculated', r.json.change === 4745.8, r.json.change);
  const saleId = r.json.id;
  r = await call('GET', '/api/products', null, cashier);
  check('stock auto-deducted after sale', r.json.find((p) => p.id === rice.id).stock === riceBefore - 2, r.json.find((p) => p.id === rice.id));

  r = await call('POST', '/api/sales', { items: [{ product_id: rice.id, qty: 99999 }], payment_method: 'card' }, cashier);
  check('oversell rejected (400/409)', r.status === 409 || r.status === 400, r);
  r = await call('POST', '/api/sales', { items: [], payment_method: 'cash' }, cashier);
  check('empty cart rejected (400)', r.status === 400, r);
  r = await call('POST', '/api/sales', { items: [{ product_id: oil.id, qty: 1 }], payment_method: 'cash', amount_paid: 1 }, cashier);
  check('insufficient cash rejected (400)', r.status === 400, r);
  r = await call('POST', '/api/sales', { items: [{ product_id: oil.id, qty: 1 }], payment_method: 'card', customer_id: 2 }, cashier);
  check('card sale with customer', r.status === 201 && r.json.customer === 'Ahmed Khan', r);

  // failed sale must not change stock (atomic)
  const before = (await call('GET', '/api/products', null, cashier)).json;
  await call('POST', '/api/sales', { items: [{ product_id: oil.id, qty: 1 }, { product_id: rice.id, qty: 99999 }], payment_method: 'card' }, cashier);
  const after = (await call('GET', '/api/products', null, cashier)).json;
  check('failed sale leaves stock untouched (transaction)', before.find((p) => p.id === oil.id).stock === after.find((p) => p.id === oil.id).stock);

  r = await call('GET', '/api/sales/' + saleId, null, cashier);
  check('receipt retrievable', r.status === 200 && r.json.items.length === 2, r);
  r = await call('GET', '/api/sales', null, cashier);
  check('sales history', r.status === 200 && r.json.length >= 2, r);

  // customers
  r = await call('POST', '/api/customers', { name: 'Test Cust', phone: '0300-1111111', email: 'bad-email' }, cashier);
  check('customer email validation (400)', r.status === 400, r);
  r = await call('POST', '/api/customers', { name: 'Test Cust', phone: '0300-1111111', email: 'tc@example.com' }, cashier);
  check('create customer', r.status === 201, r);
  const cid = r.json.id;
  r = await call('PUT', '/api/customers/' + cid, { name: 'Test Cust 2', phone: '0300-2222222', email: 'tc@example.com' }, manager);
  check('update customer', r.status === 200 && r.json.name === 'Test Cust 2', r);
  r = await call('DELETE', '/api/customers/' + cid, null, manager);
  check('delete customer', r.status === 200, r);
  r = await call('GET', '/api/customers', null, cashier);
  check('list customers with stats', r.status === 200 && r.json.some((c) => c.orders >= 1), r.json && r.json[1]);

  // employees
  r = await call('POST', '/api/employees', { name: 'New Cashier', email: 'new@poscloud.com', role: 'cashier', password: '123' }, admin);
  check('employee short password rejected (400)', r.status === 400, r);
  r = await call('POST', '/api/employees', { name: 'New Cashier', email: 'new@poscloud.com', role: 'cashier', password: 'secret1' }, admin);
  check('admin creates employee', r.status === 201, r);
  const eid = r.json.id;
  r = await call('POST', '/api/auth/login', { email: 'new@poscloud.com', password: 'secret1' });
  check('new employee can log in', r.status === 200, r);
  r = await call('PUT', '/api/employees/' + eid, { name: 'New Cashier', role: 'cashier', active: false }, admin);
  check('admin disables employee', r.status === 200 && r.json.active === false, r);
  r = await call('POST', '/api/auth/login', { email: 'new@poscloud.com', password: 'secret1' });
  check('disabled employee cannot log in (401)', r.status === 401, r);
  r = await call('DELETE', '/api/employees/' + eid, null, admin);
  check('admin deletes employee', r.status === 200, r);
  const me = (await call('GET', '/api/auth/me', null, admin)).json.user;
  r = await call('DELETE', '/api/employees/' + me.id, null, admin);
  check('admin cannot delete self (400)', r.status === 400, r);

  // dashboard + reports
  r = await call('GET', '/api/dashboard', null, manager);
  check('dashboard data', r.status === 200 && r.json.today.orders >= 2 && r.json.all_time.revenue > 0 && r.json.top_products.length > 0, r.json && r.json.today);
  r = await call('GET', '/api/reports/sales', null, manager);
  check('sales report', r.status === 200 && r.json.totals.orders >= 2 && r.json.daily.length >= 1, r);
  r = await call('GET', '/api/reports/sales?from=2000-01-01&to=2000-01-02', null, manager);
  check('sales report date filter (empty range)', r.status === 200 && r.json.totals.orders === 0, r);
  r = await call('GET', '/api/reports/best-sellers', null, manager);
  check('best sellers report', r.status === 200 && r.json[0].qty >= 1, r);
  r = await call('GET', '/api/reports/inventory', null, manager);
  check('inventory report with low stock', r.status === 200 && r.json.items.some((p) => p.status === 'low'), r.json && r.json.items && r.json.items.slice(0, 2));
  r = await call('GET', '/api/reports/employees', null, manager);
  check('employee performance report', r.status === 200 && r.json.some((e) => e.orders >= 1), r);
  r = await call('GET', '/api/system', null, manager);
  check('system monitor', r.status === 200 && r.json.audit.length > 0, r.json && Object.keys(r.json));

  r = await call('DELETE', '/api/products/' + tid, null, manager);
  check('delete product', r.status === 200, r);
  r = await call('GET', '/api/nope', null, admin);
  check('unknown API route 404', r.status === 404, r);

  server.close();
  console.log(results.join('\n'));
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); process.exit(1); });
