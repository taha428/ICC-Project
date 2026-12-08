'use strict';
/* POSCloud front-end (vanilla JS single-page app) */

// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => { const v = Number(n || 0); const f = Number.isInteger(v) ? 0 : 2; return 'Rs ' + v.toLocaleString('en-PK', { minimumFractionDigits: f, maximumFractionDigits: 2 }); };
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const fmtDate = (d) => new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const store = {
  get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } },
};

const state = {
  token: store.get('pc_token'),
  user: null,
  taxRate: 0.05,
  products: [],
  customers: [],
  cart: [],            // [{id, qty}]
  cartCustomer: '',
  discType: 'percent',
  discVal: '',
  payMethod: 'cash',
  amountPaid: '',
  posSearch: '',
  posCat: 'All',
  reportTab: 'sales',
  reportFrom: '',
  reportTo: '',
};

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (_) { /* empty */ }
  if (res.status === 401 && state.token && path !== '/auth/login') {
    logout(true);
    throw new Error((data && data.error) || 'Session expired');
  }
  if (!res.ok) throw new Error((data && data.error) || 'Request failed (' + res.status + ')');
  return data;
}

// ---------- icons ----------
const ICON = {
  dashboard: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
  pos: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  sales: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6"/>',
  inventory: '<path d="M21 8l-9-5-9 5 9 5zM3 8v8l9 5 9-5V8M12 13v8"/>',
  customers: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-7 7-7s7 3 7 7M17 4a4 4 0 0 1 0 8M22 21c0-3-2-5-4-6"/>',
  employees: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V4h6v3M3 13h18"/>',
  reports: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  system: '<path d="M4 12h4l3-8 4 16 3-8h2"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24">${ICON[n]}</svg>`;

// ---------- navigation ----------
const NAV = [
  { id: 'dashboard', label: 'Dashboard', roles: ['admin', 'manager', 'cashier'] },
  { id: 'pos', label: 'New Sale (POS)', roles: ['admin', 'manager', 'cashier'] },
  { id: 'sales', label: 'Sales History', roles: ['admin', 'manager', 'cashier'] },
  { id: 'inventory', label: 'Inventory', roles: ['admin', 'manager', 'cashier'] },
  { id: 'customers', label: 'Customers', roles: ['admin', 'manager', 'cashier'] },
  { id: 'employees', label: 'Employees', roles: ['admin'] },
  { id: 'reports', label: 'Reports', roles: ['admin', 'manager'] },
  { id: 'system', label: 'System Monitor', roles: ['admin', 'manager'] },
];
const PAGES = {};
const currentRoute = () => (location.hash.replace('#/', '') || 'dashboard').split('?')[0];

function logout(expired) {
  state.token = null; state.user = null;
  store.del('pc_token');
  if (expired) toast('Session expired. Please log in again.', 'err');
  renderLogin();
}

// ---------- login ----------
function renderLogin() {
  $('#app').innerHTML = `
  <div class="login-wrap"><form class="login-card" id="loginForm" novalidate>
    <div class="brand"><span class="logo"><svg viewBox="0 0 32 32"><path d="M9 22a4.5 4.5 0 0 1 .9-8.9A7 7 0 0 1 23.4 14 4 4 0 0 1 23 22z"/></svg></span> POSCloud</div>
    <h2>Welcome back</h2>
    <div class="muted">Sign in to your cloud point of sale.</div>
    <label for="email">Email</label><input id="email" type="email" autocomplete="username" placeholder="you@business.com">
    <label for="password">Password</label><input id="password" type="password" autocomplete="current-password" placeholder="Your password">
    <div id="loginErr" class="error hidden"></div>
    <button class="btn block" style="margin-top:16px" id="loginBtn">Sign in</button>
    <div class="demo"><b>Demo accounts</b> (click to fill)
      <button type="button" data-fill="admin@poscloud.com|admin123">Admin: admin@poscloud.com</button>
      <button type="button" data-fill="manager@poscloud.com|manager123">Manager: manager@poscloud.com</button>
      <button type="button" data-fill="cashier@poscloud.com|cashier123">Cashier: cashier@poscloud.com</button>
    </div>
  </form></div>`;
  $('#loginForm').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fill]');
    if (!b) return;
    const [em, pw] = b.dataset.fill.split('|');
    $('#email').value = em; $('#password').value = pw;
  });
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#loginErr'); err.classList.add('hidden');
    const btn = $('#loginBtn'); btn.disabled = true; btn.textContent = 'Signing in...';
    try {
      const d = await api('/auth/login', { method: 'POST', body: { email: $('#email').value, password: $('#password').value } });
      state.token = d.token; state.user = d.user; state.taxRate = d.tax_rate;
      store.set('pc_token', d.token);
      location.hash = '#/dashboard';
      await boot();
    } catch (ex) {
      err.textContent = ex.message; err.classList.remove('hidden');
      btn.disabled = false; btn.textContent = 'Sign in';
    }
  });
}

// ---------- shell ----------
function renderShell() {
  const items = NAV.filter((n) => n.roles.includes(state.user.role));
  $('#app').innerHTML = `
  <div class="topbar"><button class="menu" id="menuBtn" aria-label="Menu">&#9776;</button><b>POSCloud</b></div>
  <div class="shell">
    <aside class="sidebar" id="sidebar">
      <div class="brand"><span class="logo"><svg viewBox="0 0 32 32"><path d="M9 22a4.5 4.5 0 0 1 .9-8.9A7 7 0 0 1 23.4 14 4 4 0 0 1 23 22z"/></svg></span> POSCloud</div>
      <nav class="nav">${items.map((n) => `<a href="#/${n.id}" data-nav="${n.id}">${icon(n.id)}${esc(n.label)}</a>`).join('')}</nav>
      <div class="userbox"><b>${esc(state.user.name)}</b><span class="badge">${esc(state.user.role)}</span>
        <div style="margin-top:10px"><button class="btn secondary sm" id="logoutBtn">Log out</button></div></div>
    </aside>
    <main class="main" id="page"></main>
  </div>`;
  $('#menuBtn').onclick = () => $('#sidebar').classList.toggle('open');
  $('#logoutBtn').onclick = () => logout(false);
  $('#sidebar').addEventListener('click', (e) => { if (e.target.closest('a')) $('#sidebar').classList.remove('open'); });
}

async function route() {
  if (!state.user) return;
  const id = currentRoute();
  const nav = NAV.find((n) => n.id === id && n.roles.includes(state.user.role));
  if (!nav) { location.hash = '#/dashboard'; return; }
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === id));
  const page = $('#page');
  page.innerHTML = '<div class="spin">Loading...</div>';
  try { await PAGES[id](page); }
  catch (e) { page.innerHTML = `<div class="card"><div class="error">${esc(e.message)}</div></div>`; }
}

async function boot() {
  if (!state.token) return renderLogin();
  try {
    if (!state.user) {
      const me = await api('/auth/me');
      state.user = me.user; state.taxRate = me.tax_rate;
    }
  } catch (_) { return renderLogin(); }
  renderShell();
  await route();
}
window.addEventListener('hashchange', route);

// ---------- modal ----------
function modal(html, { onMount } = {}) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="overlay" id="ov"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  const close = () => { root.innerHTML = ''; };
  $('#ov').addEventListener('mousedown', (e) => { if (e.target.id === 'ov') close(); });
  root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  if (onMount) onMount(root, close);
  return close;
}
function confirmBox(title, msg, okLabel = 'Delete') {
  return new Promise((resolve) => {
    modal(`<h2>${esc(title)}</h2><p class="muted">${esc(msg)}</p>
      <div class="foot"><button class="btn secondary" data-close>Cancel</button><button class="btn danger" id="okBtn">${esc(okLabel)}</button></div>`,
      { onMount: (root, close) => {
        $('#okBtn').onclick = () => { close(); resolve(true); };
        root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => resolve(false)));
        $('#ov').addEventListener('mousedown', (e) => { if (e.target.id === 'ov') resolve(false); });
      } });
  });
}

// ---------- receipt ----------
function receiptHtml(r) {
  return `<div class="receipt" id="print-area">
    <div class="c"><b style="font-size:16px">POSCloud Store</b><br>Cloud Point of Sale<br>Karachi, Pakistan</div><hr>
    <div class="ln"><span>Invoice</span><span>${esc(r.invoice_no)}</span></div>
    <div class="ln"><span>Date</span><span>${esc(fmtDate(r.created_at))}</span></div>
    <div class="ln"><span>Cashier</span><span>${esc(r.cashier || '-')}</span></div>
    <div class="ln"><span>Customer</span><span>${esc(r.customer || 'Walk-in')}</span></div><hr>
    ${r.items.map((i) => `<div><div>${esc(i.name)}</div><div class="ln"><span>${i.qty} x ${money(i.unit_price)}</span><span>${money(i.line_total)}</span></div></div>`).join('')}<hr>
    <div class="ln"><span>Subtotal</span><span>${money(r.subtotal)}</span></div>
    <div class="ln"><span>Discount</span><span>-${money(r.discount)}</span></div>
    <div class="ln"><span>Tax (${Math.round((r.tax_rate || 0) * 100)}%)</span><span>${money(r.tax)}</span></div>
    <div class="ln b"><span>TOTAL</span><span>${money(r.total)}</span></div><hr>
    <div class="ln"><span>Paid (${esc(r.payment_method)})</span><span>${money(r.amount_paid)}</span></div>
    <div class="ln"><span>Change</span><span>${money(r.change)}</span></div><hr>
    <div class="c">Thank you for shopping with us!</div></div>`;
}
function receiptText(r) {
  const L = [];
  L.push('POSCloud Store', 'Invoice: ' + r.invoice_no, 'Date: ' + fmtDate(r.created_at), 'Cashier: ' + (r.cashier || '-'), 'Customer: ' + (r.customer || 'Walk-in'), '----------------------------');
  r.items.forEach((i) => L.push(`${i.name}  ${i.qty} x ${i.unit_price} = ${i.line_total}`));
  L.push('----------------------------', 'Subtotal: ' + r.subtotal, 'Discount: -' + r.discount, 'Tax: ' + r.tax, 'TOTAL: ' + r.total, 'Paid (' + r.payment_method + '): ' + r.amount_paid, 'Change: ' + r.change);
  return L.join('\n');
}
function download(filename, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function showReceipt(r) {
  modal(`${receiptHtml(r)}<div class="foot">
    <button class="btn secondary" data-close>Close</button>
    <button class="btn secondary" id="dlRec">Download</button>
    <button class="btn" id="prRec">Print</button></div>`, {
    onMount: () => {
      $('#prRec').onclick = () => window.print();
      $('#dlRec').onclick = () => download(r.invoice_no + '.txt', receiptText(r));
    },
  });
}

// ---------- chart helpers ----------
function barChart(rows, valueKey, labelKey, fmt = (v) => v) {
  if (!rows.length) return '<div class="empty">No data yet</div>';
  const max = Math.max(...rows.map((r) => r[valueKey]), 1);
  return `<div class="bars">${rows.map((r) => `<div class="bar"><div class="v">${esc(fmt(r[valueKey]))}</div>
    <div class="fill" style="height:${Math.max(2, (r[valueKey] / max) * 82)}%"></div><div class="d">${esc(String(r[labelKey]).slice(5))}</div></div>`).join('')}</div>`;
}
function hBars(rows, valueKey, labelKey) {
  if (!rows.length) return '<div class="empty">No sales yet</div>';
  const max = Math.max(...rows.map((r) => r[valueKey]), 1);
  return rows.map((r) => `<div class="hbar"><span title="${esc(r[labelKey])}">${esc(r[labelKey])}</span>
    <div class="track"><i style="width:${(r[valueKey] / max) * 100}%"></i></div><span class="right">${r[valueKey]}</span></div>`).join('');
}

// ---------- DASHBOARD ----------
PAGES.dashboard = async (el) => {
  const d = await api('/dashboard');
  el.innerHTML = `
  <div class="page-head"><div><h1>Dashboard</h1><div class="muted">Live view of your business from the cloud database</div></div>
    <div class="actions"><a class="btn" href="#/pos">+ New Sale</a></div></div>
  <div class="kpis">
    <div class="card kpi"><div class="label">Today's revenue</div><div class="value">${money(d.today.revenue)}</div><div class="sub">${plural(d.today.orders, 'order')} today</div></div>
    <div class="card kpi"><div class="label">Total revenue</div><div class="value">${money(d.all_time.revenue)}</div><div class="sub">${plural(d.all_time.orders, 'order')} all time</div></div>
    <div class="card kpi"><div class="label">Products</div><div class="value">${d.products.n}</div><div class="sub">Stock value ${money(d.products.value)}</div></div>
    <div class="card kpi"><div class="label">Low stock items</div><div class="value" style="color:${d.low_stock ? 'var(--bad)' : 'var(--ok)'}">${d.low_stock}</div><div class="sub">${d.customers} customers</div></div>
  </div>
  <div class="grid2">
    <div class="card"><h3>Revenue - last 7 days</h3>${barChart(d.daily, 'revenue', 'day', (v) => Math.round(v))}</div>
    <div class="card"><h3>Top selling products</h3>${hBars(d.top_products, 'qty', 'name')}</div>
  </div>
  <div class="grid2 even">
    <div class="card"><h3>Recent sales</h3>${d.recent_sales.length ? `<div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Cashier</th><th class="num">Total</th></tr></thead><tbody>
      ${d.recent_sales.map((s) => `<tr><td><a href="#/sales" style="color:var(--brand-dark)">${esc(s.invoice_no)}</a><div class="muted" style="font-size:12px">${esc(fmtDate(s.created_at))}</div></td><td>${esc(s.cashier || '-')}</td><td class="num">${money(s.total)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No sales yet. Make your first sale!</div>'}</div>
    <div class="card"><h3>Low stock alerts</h3>${d.low_stock_items.length ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Stock</th><th class="num">Reorder at</th></tr></thead><tbody>
      ${d.low_stock_items.map((p) => `<tr><td>${esc(p.name)}<div class="muted" style="font-size:12px">${esc(p.sku)}</div></td><td class="num"><span class="badge ${p.stock === 0 ? 'out' : 'low'}">${p.stock}</span></td><td class="num">${p.reorder_level}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">All products are well stocked</div>'}</div>
  </div>`;
};

// ---------- POS ----------
async function loadProductsAndCustomers() {
  const [p, c] = await Promise.all([api('/products'), api('/customers')]);
  state.products = p; state.customers = c;
}
const cartCalc = () => {
  const lines = state.cart.map((l) => { const p = state.products.find((x) => x.id === l.id); return p ? { ...l, p, total: round2(p.price * l.qty) } : null; }).filter(Boolean);
  const subtotal = round2(lines.reduce((a, l) => a + l.total, 0));
  const dv = Number(state.discVal) || 0;
  let discount = state.discType === 'percent' ? round2((subtotal * dv) / 100) : round2(dv);
  discount = Math.min(Math.max(discount, 0), subtotal);
  const taxable = subtotal - discount;
  const tax = round2(taxable * state.taxRate);
  const total = round2(taxable + tax);
  return { lines, subtotal, discount, tax, total };
};

PAGES.pos = async (el) => {
  await loadProductsAndCustomers();
  state.cart = state.cart.filter((l) => state.products.some((p) => p.id === l.id));
  el.innerHTML = `
  <div class="page-head"><div><h1>New Sale</h1><div class="muted">Search products, build the cart and take payment</div></div></div>
  <div class="pos">
    <div>
      <div class="toolbar"><input type="search" id="posSearch" placeholder="Search by name or SKU..." value="${esc(state.posSearch)}"></div>
      <div class="chips" id="cats"></div>
      <div class="products" id="plist"></div>
    </div>
    <div class="card cart" id="cartBox"></div>
  </div>`;
  const drawProducts = () => {
    const cats = ['All', ...new Set(state.products.map((p) => p.category))];
    $('#cats').innerHTML = cats.map((c) => `<button class="chip ${c === state.posCat ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    const q = state.posSearch.toLowerCase();
    const list = state.products.filter((p) => (state.posCat === 'All' || p.category === state.posCat) && (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)));
    $('#plist').innerHTML = list.length ? list.map((p) => {
      const inCart = (state.cart.find((l) => l.id === p.id) || {}).qty || 0;
      const left = p.stock - inCart;
      return `<button class="pcard" data-add="${p.id}" ${left <= 0 ? 'disabled' : ''}><span class="n">${esc(p.name)}</span><span class="s">${esc(p.sku)} &middot; ${left <= 0 ? 'Out of stock' : left + ' in stock'}</span><span class="p">${money(p.price)}</span></button>`;
    }).join('') : '<div class="empty" style="grid-column:1/-1">No products match your search</div>';
  };
  const drawCart = () => {
    const c = cartCalc();
    const change = state.payMethod === 'cash' && state.amountPaid !== '' ? round2(Number(state.amountPaid) - c.total) : null;
    $('#cartBox').innerHTML = `
      <h3>Current order</h3>
      ${c.lines.length ? c.lines.map((l) => `<div class="cart-line"><div><div class="t">${esc(l.p.name)}</div><div class="muted" style="font-size:12px">${money(l.p.price)} each &middot; ${money(l.total)}</div></div>
        <div class="qty"><button data-dec="${l.id}" aria-label="Decrease">-</button><span>${l.qty}</span><button data-inc="${l.id}" aria-label="Increase">+</button></div>
        <button class="x" data-rm="${l.id}" aria-label="Remove">&times;</button></div>`).join('') : '<div class="empty">Cart is empty. Tap a product to add it.</div>'}
      <label for="cartCust">Customer</label>
      <div style="display:flex;gap:8px"><select id="cartCust"><option value="">Walk-in (no customer)</option>${state.customers.map((x) => `<option value="${x.id}" ${String(x.id) === String(state.cartCustomer) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        <button class="btn secondary sm" id="newCust" type="button">+ New</button></div>
      <div class="row"><div><label for="discVal">Discount</label><input id="discVal" type="number" min="0" step="any" inputmode="decimal" value="${esc(state.discVal)}" placeholder="0"></div>
        <div><label for="discType">Type</label><select id="discType"><option value="percent" ${state.discType === 'percent' ? 'selected' : ''}>Percent (%)</option><option value="amount" ${state.discType === 'amount' ? 'selected' : ''}>Amount (Rs)</option></select></div></div>
      <label>Payment method</label>
      <div class="paygroup">${['cash', 'card', 'online'].map((m) => `<button type="button" class="pay ${state.payMethod === m ? 'active' : ''}" data-pay="${m}">${m}</button>`).join('')}</div>
      ${state.payMethod === 'cash' ? `<label for="amtPaid">Cash received</label><input id="amtPaid" type="number" min="0" step="any" inputmode="decimal" value="${esc(state.amountPaid)}" placeholder="${c.total || 0}">` : ''}
      <div class="totals" style="margin-top:14px">
        <div><span>Subtotal</span><span>${money(c.subtotal)}</span></div>
        <div><span>Discount</span><span>-${money(c.discount)}</span></div>
        <div><span>Tax (${Math.round(state.taxRate * 100)}%)</span><span>${money(c.tax)}</span></div>
        <div class="grand"><span>Total</span><span>${money(c.total)}</span></div>
        ${change !== null ? `<div><span>Change</span><span style="color:${change < 0 ? 'var(--bad)' : 'var(--ok)'}">${change < 0 ? 'Short by ' + money(-change) : money(change)}</span></div>` : ''}
      </div>
      <div id="posErr" class="error hidden"></div>
      <div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;margin-top:14px">
        <button class="btn secondary" id="clearCart" type="button" ${c.lines.length ? '' : 'disabled'}>Clear</button>
        <button class="btn" id="checkout" type="button" ${c.lines.length ? '' : 'disabled'}>Complete sale</button></div>`;
  };
  drawProducts(); drawCart();

  $('#posSearch').addEventListener('input', (e) => { state.posSearch = e.target.value; drawProducts(); });
  $('#cats').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) { state.posCat = b.dataset.cat; drawProducts(); } });
  const addOne = (id) => {
    const p = state.products.find((x) => x.id === id); if (!p) return;
    const line = state.cart.find((l) => l.id === id);
    if ((line ? line.qty : 0) + 1 > p.stock) return toast('Only ' + p.stock + ' of "' + p.name + '" in stock', 'err');
    if (line) line.qty++; else state.cart.push({ id, qty: 1 });
    drawProducts(); drawCart();
  };
  $('#plist').addEventListener('click', (e) => { const b = e.target.closest('[data-add]'); if (b) addOne(Number(b.dataset.add)); });

  $('#cartBox').addEventListener('click', async (e) => {
    const t = e.target;
    const inc = t.closest('[data-inc]'), dec = t.closest('[data-dec]'), rm = t.closest('[data-rm]'), pay = t.closest('[data-pay]');
    if (inc) addOne(Number(inc.dataset.inc));
    else if (dec) {
      const l = state.cart.find((x) => x.id === Number(dec.dataset.dec));
      if (l) { l.qty--; if (l.qty <= 0) state.cart = state.cart.filter((x) => x !== l); drawProducts(); drawCart(); }
    } else if (rm) { state.cart = state.cart.filter((x) => x.id !== Number(rm.dataset.rm)); drawProducts(); drawCart(); }
    else if (pay) { state.payMethod = pay.dataset.pay; drawCart(); }
    else if (t.closest('#clearCart')) { state.cart = []; state.discVal = ''; state.amountPaid = ''; drawProducts(); drawCart(); }
    else if (t.closest('#newCust')) {
      customerForm(null, async (c) => { state.customers = await api('/customers'); state.cartCustomer = c.id; drawCart(); });
    } else if (t.closest('#checkout')) {
      const c = cartCalc();
      const btn = $('#checkout'); const err = $('#posErr'); err.classList.add('hidden');
      btn.disabled = true; btn.textContent = 'Processing...';
      try {
        const rec = await api('/sales', { method: 'POST', body: {
          items: state.cart.map((l) => ({ product_id: l.id, qty: l.qty })),
          customer_id: state.cartCustomer || null,
          discount_type: state.discType, discount_value: state.discVal === '' ? 0 : Number(state.discVal),
          payment_method: state.payMethod,
          amount_paid: state.payMethod === 'cash' ? (state.amountPaid === '' ? c.total : Number(state.amountPaid)) : c.total,
        } });
        state.cart = []; state.discVal = ''; state.amountPaid = ''; state.cartCustomer = '';
        toast('Sale ' + rec.invoice_no + ' completed', 'ok');
        await loadProductsAndCustomers();
        drawProducts(); drawCart(); showReceipt(rec);
      } catch (ex) {
        err.textContent = ex.message; err.classList.remove('hidden');
        btn.disabled = false; btn.textContent = 'Complete sale';
        await loadProductsAndCustomers(); drawProducts();
      }
    }
  });
  $('#cartBox').addEventListener('change', (e) => {
    if (e.target.id === 'cartCust') state.cartCustomer = e.target.value;
    if (e.target.id === 'discType') { state.discType = e.target.value; drawCart(); }
  });
  $('#cartBox').addEventListener('input', (e) => {
    if (e.target.id === 'discVal') { state.discVal = e.target.value; const pos = e.target.selectionStart; drawCart(); const n = $('#discVal'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) { /* number input */ } }
    if (e.target.id === 'amtPaid') { state.amountPaid = e.target.value; const pos = e.target.selectionStart; drawCart(); const n = $('#amtPaid'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) { /* number input */ } }
  });
};

// ---------- SALES HISTORY ----------
PAGES.sales = async (el) => {
  const rows = await api('/sales');
  el.innerHTML = `<div class="page-head"><div><h1>Sales History</h1><div class="muted">${state.user.role === 'cashier' ? 'Your recent sales' : 'All recent sales (latest 200)'}</div></div>
    <div class="actions"><a class="btn" href="#/pos">+ New Sale</a></div></div>
    <div class="card"><div class="toolbar"><input type="search" id="q" placeholder="Search invoice, customer or cashier..."></div>
    <div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Cashier</th><th class="num">Items</th><th>Payment</th><th class="num">Total</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const draw = () => {
    const q = $('#q').value.toLowerCase();
    const f = rows.filter((s) => !q || [s.invoice_no, s.customer, s.cashier].some((v) => (v || '').toLowerCase().includes(q)));
    $('#tb').innerHTML = f.length ? f.map((s) => `<tr><td><b>${esc(s.invoice_no)}</b></td><td>${esc(fmtDate(s.created_at))}</td><td>${esc(s.customer || 'Walk-in')}</td><td>${esc(s.cashier || '-')}</td><td class="num">${s.items}</td><td><span class="badge">${esc(s.payment_method)}</span></td><td class="num">${money(s.total)}</td><td class="right"><button class="btn secondary sm" data-view="${s.id}">Receipt</button></td></tr>`).join('') : '<tr><td colspan="8" class="empty">No sales found</td></tr>';
  };
  draw();
  $('#q').addEventListener('input', draw);
  $('#tb').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-view]'); if (!b) return;
    try { showReceipt(await api('/sales/' + b.dataset.view)); } catch (ex) { toast(ex.message, 'err'); }
  });
};

// ---------- INVENTORY ----------
const canManage = () => ['admin', 'manager'].includes(state.user.role);
function productForm(p, done) {
  const edit = !!p;
  modal(`<h2>${edit ? 'Edit product' : 'Add product'}</h2><form id="pf" novalidate>
    <label for="f_name">Name</label><input id="f_name" value="${esc(p?.name)}">
    <div class="row"><div><label for="f_sku">SKU</label><input id="f_sku" value="${esc(p?.sku)}"></div><div><label for="f_cat">Category</label><input id="f_cat" value="${esc(p?.category || 'General')}"></div></div>
    <div class="row"><div><label for="f_price">Price (Rs)</label><input id="f_price" type="number" min="0" step="0.01" value="${esc(p?.price)}"></div>
      ${edit ? '' : `<div><label for="f_stock">Opening stock</label><input id="f_stock" type="number" min="0" step="1" value="0"></div>`}</div>
    <label for="f_rl">Reorder level (low-stock alert)</label><input id="f_rl" type="number" min="0" step="1" value="${esc(p?.reorder_level ?? 5)}">
    <div id="fe" class="error hidden"></div>
    <div class="foot"><button type="button" class="btn secondary" data-close>Cancel</button><button class="btn" id="fs">${edit ? 'Save changes' : 'Add product'}</button></div></form>`, {
    onMount: (root, close) => {
      $('#pf').addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = { name: $('#f_name').value, sku: $('#f_sku').value, category: $('#f_cat').value, price: $('#f_price').value, reorder_level: $('#f_rl').value };
        if (!edit) body.stock = $('#f_stock').value;
        const btn = $('#fs'); btn.disabled = true;
        try {
          await api(edit ? '/products/' + p.id : '/products', { method: edit ? 'PUT' : 'POST', body });
          close(); toast(edit ? 'Product updated' : 'Product added', 'ok'); done();
        } catch (ex) { const fe = $('#fe'); fe.textContent = ex.message; fe.classList.remove('hidden'); btn.disabled = false; }
      });
    },
  });
}
function restockForm(p, done) {
  modal(`<h2>Restock</h2><div class="muted">${esc(p.name)} - currently ${p.stock} in stock</div><form id="rf" novalidate>
    <label for="r_qty">Quantity to add</label><input id="r_qty" type="number" min="1" step="1" value="10">
    <div id="fe" class="error hidden"></div>
    <div class="foot"><button type="button" class="btn secondary" data-close>Cancel</button><button class="btn" id="rs">Add stock</button></div></form>`, {
    onMount: (root, close) => {
      $('#rf').addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api('/products/' + p.id + '/restock', { method: 'POST', body: { qty: $('#r_qty').value } }); close(); toast('Stock updated', 'ok'); done(); }
        catch (ex) { const fe = $('#fe'); fe.textContent = ex.message; fe.classList.remove('hidden'); }
      });
    },
  });
}
PAGES.inventory = async (el) => {
  let rows = await api('/products');
  const cats = ['All', ...new Set(rows.map((p) => p.category))];
  el.innerHTML = `<div class="page-head"><div><h1>Inventory</h1><div class="muted">Stock updates automatically after every sale</div></div>
    <div class="actions">${canManage() ? '<button class="btn" id="addP">+ Add product</button>' : ''}</div></div>
    <div class="card"><div class="toolbar"><input type="search" id="q" placeholder="Search name or SKU..."><select id="cat">${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select></div>
    <div class="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th class="num">Price</th><th class="num">Stock</th><th>Status</th>${canManage() ? '<th></th>' : ''}</tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const draw = () => {
    const q = $('#q').value.toLowerCase(), c = $('#cat').value;
    const f = rows.filter((p) => (c === 'All' || p.category === c) && (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)));
    $('#tb').innerHTML = f.length ? f.map((p) => {
      const st = p.stock === 0 ? 'out' : p.stock <= p.reorder_level ? 'low' : 'ok';
      return `<tr><td><b>${esc(p.name)}</b><div class="muted" style="font-size:12px">${esc(p.sku)}</div></td><td>${esc(p.category)}</td><td class="num">${money(p.price)}</td><td class="num">${p.stock}</td>
        <td><span class="badge ${st}">${st === 'out' ? 'Out of stock' : st === 'low' ? 'Low stock' : 'In stock'}</span></td>
        ${canManage() ? `<td class="right" style="white-space:nowrap"><button class="btn secondary sm" data-restock="${p.id}">Restock</button> <button class="btn secondary sm" data-edit="${p.id}">Edit</button> <button class="btn danger sm" data-del="${p.id}">Delete</button></td>` : ''}</tr>`;
    }).join('') : `<tr><td colspan="6" class="empty">No products found</td></tr>`;
  };
  const reload = async () => { rows = await api('/products'); draw(); };
  draw();
  $('#q').addEventListener('input', draw); $('#cat').addEventListener('change', draw);
  if (canManage()) {
    $('#addP').onclick = () => productForm(null, reload);
    $('#tb').addEventListener('click', async (e) => {
      const r = e.target.closest('[data-restock]'), ed = e.target.closest('[data-edit]'), de = e.target.closest('[data-del]');
      if (r) restockForm(rows.find((p) => p.id === Number(r.dataset.restock)), reload);
      if (ed) productForm(rows.find((p) => p.id === Number(ed.dataset.edit)), reload);
      if (de) {
        const p = rows.find((x) => x.id === Number(de.dataset.del));
        if (await confirmBox('Delete product?', `"${p.name}" will be removed from your catalogue.`)) {
          try { await api('/products/' + p.id, { method: 'DELETE' }); toast('Product deleted', 'ok'); reload(); } catch (ex) { toast(ex.message, 'err'); }
        }
      }
    });
  }
};

// ---------- CUSTOMERS ----------
function customerForm(c, done) {
  const edit = !!c;
  modal(`<h2>${edit ? 'Edit customer' : 'Add customer'}</h2><form id="cf" novalidate>
    <label for="c_name">Name</label><input id="c_name" value="${esc(c?.name)}">
    <label for="c_phone">Phone</label><input id="c_phone" value="${esc(c?.phone)}" placeholder="0300-1234567">
    <label for="c_email">Email</label><input id="c_email" type="email" value="${esc(c?.email)}">
    <div id="fe" class="error hidden"></div>
    <div class="foot"><button type="button" class="btn secondary" data-close>Cancel</button><button class="btn" id="cs">${edit ? 'Save changes' : 'Add customer'}</button></div></form>`, {
    onMount: (root, close) => {
      $('#cf').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('#cs'); btn.disabled = true;
        try {
          const saved = await api(edit ? '/customers/' + c.id : '/customers', { method: edit ? 'PUT' : 'POST', body: { name: $('#c_name').value, phone: $('#c_phone').value, email: $('#c_email').value } });
          close(); toast(edit ? 'Customer updated' : 'Customer added', 'ok'); done(saved);
        } catch (ex) { const fe = $('#fe'); fe.textContent = ex.message; fe.classList.remove('hidden'); btn.disabled = false; }
      });
    },
  });
}
PAGES.customers = async (el) => {
  let rows = await api('/customers');
  el.innerHTML = `<div class="page-head"><div><h1>Customers</h1><div class="muted">Customer records and purchase history</div></div>
    <div class="actions"><button class="btn" id="addC">+ Add customer</button></div></div>
    <div class="card"><div class="toolbar"><input type="search" id="q" placeholder="Search customers..."></div>
    <div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th class="num">Orders</th><th class="num">Total spent</th>${canManage() ? '<th></th>' : ''}</tr></thead><tbody id="tb"></tbody></table></div></div>`;
  const draw = () => {
    const q = $('#q').value.toLowerCase();
    const f = rows.filter((c) => !q || [c.name, c.phone, c.email].some((v) => (v || '').toLowerCase().includes(q)));
    $('#tb').innerHTML = f.length ? f.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.phone || '-')}</td><td>${esc(c.email || '-')}</td><td class="num">${c.orders}</td><td class="num">${money(c.total_spent)}</td>
      ${canManage() ? `<td class="right" style="white-space:nowrap"><button class="btn secondary sm" data-edit="${c.id}">Edit</button> <button class="btn danger sm" data-del="${c.id}">Delete</button></td>` : ''}</tr>`).join('') : '<tr><td colspan="6" class="empty">No customers found</td></tr>';
  };
  const reload = async () => { rows = await api('/customers'); draw(); };
  draw();
  $('#q').addEventListener('input', draw);
  $('#addC').onclick = () => customerForm(null, reload);
  $('#tb').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]'), de = e.target.closest('[data-del]');
    if (ed) customerForm(rows.find((c) => c.id === Number(ed.dataset.edit)), reload);
    if (de) {
      const c = rows.find((x) => x.id === Number(de.dataset.del));
      if (await confirmBox('Delete customer?', `"${c.name}" will be removed. Past sales are kept.`)) {
        try { await api('/customers/' + c.id, { method: 'DELETE' }); toast('Customer deleted', 'ok'); reload(); } catch (ex) { toast(ex.message, 'err'); }
      }
    }
  });
};

// ---------- EMPLOYEES ----------
function employeeForm(u, done) {
  const edit = !!u;
  modal(`<h2>${edit ? 'Edit employee' : 'Add employee'}</h2><form id="ef" novalidate>
    <label for="e_name">Full name</label><input id="e_name" value="${esc(u?.name)}">
    <label for="e_email">Email (login)</label><input id="e_email" type="email" value="${esc(u?.email)}" ${edit ? 'disabled' : ''}>
    <div class="row"><div><label for="e_role">Role</label><select id="e_role">${['cashier', 'manager', 'admin'].map((r) => `<option value="${r}" ${u?.role === r ? 'selected' : ''}>${r[0].toUpperCase() + r.slice(1)}</option>`).join('')}</select></div>
      <div><label for="e_active">Status</label><select id="e_active"><option value="1" ${u?.active !== false ? 'selected' : ''}>Active</option><option value="0" ${u?.active === false ? 'selected' : ''}>Disabled</option></select></div></div>
    <label for="e_pw">${edit ? 'New password (leave blank to keep)' : 'Password (min 6 characters)'}</label><input id="e_pw" type="password" autocomplete="new-password">
    <div id="fe" class="error hidden"></div>
    <div class="foot"><button type="button" class="btn secondary" data-close>Cancel</button><button class="btn" id="es">${edit ? 'Save changes' : 'Add employee'}</button></div></form>`, {
    onMount: (root, close) => {
      $('#ef').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('#es'); btn.disabled = true;
        const body = { name: $('#e_name').value, role: $('#e_role').value, active: $('#e_active').value === '1', password: $('#e_pw').value };
        if (!edit) body.email = $('#e_email').value;
        try { await api(edit ? '/employees/' + u.id : '/employees', { method: edit ? 'PUT' : 'POST', body }); close(); toast(edit ? 'Employee updated' : 'Employee added', 'ok'); done(); }
        catch (ex) { const fe = $('#fe'); fe.textContent = ex.message; fe.classList.remove('hidden'); btn.disabled = false; }
      });
    },
  });
}
PAGES.employees = async (el) => {
  let rows = await api('/employees');
  el.innerHTML = `<div class="page-head"><div><h1>Employees</h1><div class="muted">Manage staff accounts and role-based access</div></div>
    <div class="actions"><button class="btn" id="addE">+ Add employee</button></div></div>
    <div class="card"><div class="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th class="num">Sales</th><th class="num">Revenue</th><th></th></tr></thead><tbody id="tb"></tbody></table></div></div>
    <div class="card" style="margin-top:16px"><h3>Role permissions</h3><div class="muted">
      <b>Admin</b>: everything, including employees. <b>Manager</b>: sales, inventory, customers, reports and system monitor. <b>Cashier</b>: create sales, view products, add customers, view own sales.</div></div>`;
  const draw = () => {
    $('#tb').innerHTML = rows.map((u) => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td><span class="badge">${esc(u.role)}</span></td>
      <td><span class="badge ${u.active ? 'ok' : 'out'}">${u.active ? 'Active' : 'Disabled'}</span></td><td class="num">${u.sales_count}</td><td class="num">${money(u.sales_total)}</td>
      <td class="right" style="white-space:nowrap"><button class="btn secondary sm" data-edit="${u.id}">Edit</button> ${u.id === state.user.id ? '' : `<button class="btn danger sm" data-del="${u.id}">Remove</button>`}</td></tr>`).join('');
  };
  const reload = async () => { rows = await api('/employees'); draw(); };
  draw();
  $('#addE').onclick = () => employeeForm(null, reload);
  $('#tb').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]'), de = e.target.closest('[data-del]');
    if (ed) employeeForm(rows.find((u) => u.id === Number(ed.dataset.edit)), reload);
    if (de) {
      const u = rows.find((x) => x.id === Number(de.dataset.del));
      if (await confirmBox('Remove employee?', `${u.name} will lose access. Employees with sales history are disabled instead of deleted.`, 'Remove')) {
        try { const r = await api('/employees/' + u.id, { method: 'DELETE' }); toast(r.deactivated ? 'Employee disabled (has sales history)' : 'Employee removed', 'ok'); reload(); } catch (ex) { toast(ex.message, 'err'); }
      }
    }
  });
};

// ---------- REPORTS ----------
function toCsv(headers, rows) {
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  return [headers.map(q).join(','), ...rows.map((r) => r.map(q).join(','))].join('\n');
}
PAGES.reports = async (el) => {
  const tabs = [['sales', 'Sales & revenue'], ['best', 'Best sellers'], ['inventory', 'Inventory'], ['employees', 'Employee performance']];
  el.innerHTML = `<div class="page-head"><div><h1>Reports & Analytics</h1><div class="muted">Business intelligence built from your cloud data</div></div></div>
    <div class="tabs">${tabs.map(([id, l]) => `<button class="chip ${state.reportTab === id ? 'active' : ''}" data-tab="${id}">${l}</button>`).join('')}</div>
    <div class="toolbar ${state.reportTab === 'inventory' ? 'hidden' : ''}" id="rf"><div><label style="margin:0 0 4px">From</label><input type="date" id="rfrom" value="${esc(state.reportFrom)}"></div>
      <div><label style="margin:0 0 4px">To</label><input type="date" id="rto" value="${esc(state.reportTo)}"></div>
      <div style="align-self:end"><button class="btn secondary" id="rclear">Clear dates</button></div></div>
    <div id="rbody"><div class="spin">Loading...</div></div>`;
  el.querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { state.reportTab = b.dataset.tab; PAGES.reports(el); } });
  $('#rfrom').onchange = (e) => { state.reportFrom = e.target.value; drawReport(); };
  $('#rto').onchange = (e) => { state.reportTo = e.target.value; drawReport(); };
  $('#rclear').onclick = () => { state.reportFrom = ''; state.reportTo = ''; $('#rfrom').value = ''; $('#rto').value = ''; drawReport(); };
  const qs = () => '?' + new URLSearchParams({ ...(state.reportFrom ? { from: state.reportFrom } : {}), ...(state.reportTo ? { to: state.reportTo } : {}) }).toString();
  async function drawReport() {
    const body = $('#rbody');
    try {
      if (state.reportTab === 'sales') {
        const r = await api('/reports/sales' + qs());
        body.innerHTML = `<div class="statgrid">
          <div class="card kpi"><div class="label">Orders</div><div class="value">${r.totals.orders}</div></div>
          <div class="card kpi"><div class="label">Revenue</div><div class="value">${money(r.totals.revenue)}</div></div>
          <div class="card kpi"><div class="label">Tax collected</div><div class="value">${money(r.totals.tax)}</div></div>
          <div class="card kpi"><div class="label">Discounts given</div><div class="value">${money(r.totals.discount)}</div></div></div>
          <div class="grid2"><div class="card"><div class="page-head" style="margin-bottom:0"><h3>Revenue by day</h3><button class="btn secondary sm" id="csv">Export CSV</button></div>${barChart(r.daily, 'revenue', 'day', (v) => Math.round(v))}</div>
          <div class="card"><h3>Payment methods</h3>${r.payment_methods.length ? `<table><thead><tr><th>Method</th><th class="num">Orders</th><th class="num">Revenue</th></tr></thead><tbody>${r.payment_methods.map((p) => `<tr><td><span class="badge">${esc(p.payment_method)}</span></td><td class="num">${p.orders}</td><td class="num">${money(p.revenue)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No data</div>'}</div></div>
          <div class="card"><h3>Daily breakdown</h3><div class="table-wrap"><table><thead><tr><th>Date</th><th class="num">Orders</th><th class="num">Subtotal</th><th class="num">Discount</th><th class="num">Tax</th><th class="num">Revenue</th></tr></thead><tbody>
          ${r.daily.length ? r.daily.map((d) => `<tr><td>${esc(d.day)}</td><td class="num">${d.orders}</td><td class="num">${money(d.subtotal)}</td><td class="num">${money(d.discount)}</td><td class="num">${money(d.tax)}</td><td class="num"><b>${money(d.revenue)}</b></td></tr>`).join('') : '<tr><td colspan="6" class="empty">No sales in this period</td></tr>'}</tbody></table></div></div>`;
        $('#csv').onclick = () => download('sales-report.csv', toCsv(['Date', 'Orders', 'Subtotal', 'Discount', 'Tax', 'Revenue'], r.daily.map((d) => [d.day, d.orders, d.subtotal, d.discount, d.tax, d.revenue])), 'text/csv');
      } else if (state.reportTab === 'best') {
        const r = await api('/reports/best-sellers' + qs());
        body.innerHTML = `<div class="grid2 even"><div class="card"><h3>Top products by units sold</h3>${hBars(r.slice(0, 10), 'qty', 'name')}</div>
          <div class="card"><div class="page-head" style="margin-bottom:0"><h3>Best sellers</h3><button class="btn secondary sm" id="csv">Export CSV</button></div><div class="table-wrap"><table><thead><tr><th>#</th><th>Product</th><th class="num">Units</th><th class="num">Revenue</th></tr></thead><tbody>
          ${r.length ? r.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.name)}</td><td class="num">${p.qty}</td><td class="num">${money(p.revenue)}</td></tr>`).join('') : '<tr><td colspan="4" class="empty">No sales in this period</td></tr>'}</tbody></table></div></div></div>`;
        $('#csv').onclick = () => download('best-sellers.csv', toCsv(['Product', 'Units', 'Revenue'], r.map((p) => [p.name, p.qty, p.revenue])), 'text/csv');
      } else if (state.reportTab === 'inventory') {
        const r = await api('/reports/inventory');
        body.innerHTML = `<div class="statgrid"><div class="card kpi"><div class="label">Inventory value</div><div class="value">${money(r.total_value)}</div></div>
          <div class="card kpi"><div class="label">Low stock</div><div class="value">${r.items.filter((i) => i.status === 'low').length}</div></div>
          <div class="card kpi"><div class="label">Out of stock</div><div class="value">${r.items.filter((i) => i.status === 'out').length}</div></div></div>
          <div class="card"><div class="page-head" style="margin-bottom:0"><h3>Stock levels</h3><button class="btn secondary sm" id="csv">Export CSV</button></div><div class="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th class="num">Stock</th><th class="num">Reorder at</th><th class="num">Value</th><th>Status</th></tr></thead><tbody>
          ${r.items.map((p) => `<tr><td>${esc(p.name)}<div class="muted" style="font-size:12px">${esc(p.sku)}</div></td><td>${esc(p.category)}</td><td class="num">${p.stock}</td><td class="num">${p.reorder_level}</td><td class="num">${money(p.value)}</td><td><span class="badge ${p.status}">${p.status === 'out' ? 'Out' : p.status === 'low' ? 'Low' : 'OK'}</span></td></tr>`).join('')}</tbody></table></div></div>`;
        $('#csv').onclick = () => download('inventory-report.csv', toCsv(['Product', 'SKU', 'Category', 'Stock', 'Reorder level', 'Value', 'Status'], r.items.map((p) => [p.name, p.sku, p.category, p.stock, p.reorder_level, p.value, p.status])), 'text/csv');
      } else {
        const r = await api('/reports/employees' + qs());
        body.innerHTML = `<div class="grid2 even"><div class="card"><h3>Revenue by employee</h3>${hBars(r.map((e) => ({ name: e.name, v: Math.round(e.revenue) })), 'v', 'name')}</div>
          <div class="card"><div class="page-head" style="margin-bottom:0"><h3>Employee performance</h3><button class="btn secondary sm" id="csv">Export CSV</button></div><div class="table-wrap"><table><thead><tr><th>Employee</th><th>Role</th><th class="num">Orders</th><th class="num">Revenue</th><th class="num">Avg order</th></tr></thead><tbody>
          ${r.map((e) => `<tr><td>${esc(e.name)}</td><td><span class="badge">${esc(e.role)}</span></td><td class="num">${e.orders}</td><td class="num">${money(e.revenue)}</td><td class="num">${money(e.avg_order)}</td></tr>`).join('')}</tbody></table></div></div></div>`;
        $('#csv').onclick = () => download('employee-performance.csv', toCsv(['Employee', 'Role', 'Orders', 'Revenue', 'Average order'], r.map((e) => [e.name, e.role, e.orders, e.revenue, e.avg_order])), 'text/csv');
      }
    } catch (ex) { body.innerHTML = `<div class="card"><div class="error">${esc(ex.message)}</div></div>`; }
  }
  drawReport();
};

// ---------- SYSTEM MONITOR ----------
PAGES.system = async (el) => {
  const s = await api('/system');
  const up = s.uptime_s < 120 ? s.uptime_s + ' s' : Math.round(s.uptime_s / 60) + ' min';
  el.innerHTML = `<div class="page-head"><div><h1>System Monitor</h1><div class="muted">Health, logging and audit trail (CloudWatch-style monitoring)</div></div>
    <div class="actions"><button class="btn secondary" id="refresh">Refresh</button></div></div>
    <div class="statgrid">
      <div class="card kpi"><div class="label">API status</div><div class="value" style="color:var(--ok)">${esc(s.status.toUpperCase())}</div><div class="sub">${esc(s.platform)}</div></div>
      <div class="card kpi"><div class="label">Database latency</div><div class="value">${s.db_latency_ms} ms</div><div class="sub">${esc(s.database)}</div></div>
      <div class="card kpi"><div class="label">Requests served</div><div class="value">${s.requests_served}</div><div class="sub">${s.server_errors} server errors</div></div>
      <div class="card kpi"><div class="label">Instance uptime</div><div class="value">${up}</div><div class="sub">Region: ${esc(s.region)}</div></div></div>
    <div class="grid2 even"><div class="card"><h3>Records in cloud database</h3><table><tbody>
      <tr><td>Users</td><td class="num">${s.records.users}</td></tr><tr><td>Products</td><td class="num">${s.records.products}</td></tr>
      <tr><td>Customers</td><td class="num">${s.records.customers}</td></tr><tr><td>Sales</td><td class="num">${s.records.sales}</td></tr></tbody></table>
      <div class="muted" style="margin-top:10px;font-size:13px">Runtime: Node ${esc(s.node)}. Health endpoint: <code>/api/health</code></div></div>
    <div class="card"><h3>Audit log (latest 25 events)</h3><div class="table-wrap" style="max-height:340px;overflow-y:auto"><table><thead><tr><th>Time</th><th>User</th><th>Action</th></tr></thead><tbody>
      ${s.audit.map((a) => `<tr><td style="white-space:nowrap">${esc(fmtDate(a.created_at))}</td><td>${esc(a.user_name || '-')}</td><td><span class="badge">${esc(a.action)}</span> <span class="muted">${esc(a.detail || '')}</span></td></tr>`).join('')}</tbody></table></div></div></div>`;
  $('#refresh').onclick = () => PAGES.system(el).catch((e) => toast(e.message, 'err'));
};

// ---------- start ----------
boot();
