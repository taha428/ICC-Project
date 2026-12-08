'use strict';
// Browser end-to-end test (needs: npm i -D playwright, and a running server on BASE_URL)
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const SHOTS = process.env.SHOTS_DIR || null;
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('PASS  ' + name); } else { fail++; console.log('FAIL  ' + name + (extra ? ' -> ' + extra : '')); } };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  const page = await ctx.newPage();
  const consoleErrors = [];
  // Ignore the browser's log lines for intentional 4xx API responses (our negative tests trigger them).
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: false }); };

  await page.goto(BASE);
  await page.waitForSelector('#loginForm');
  await shot('01-login');

  // wrong login
  await page.fill('#email', 'admin@poscloud.com'); await page.fill('#password', 'bad');
  await page.click('#loginBtn');
  await page.waitForSelector('#loginErr:not(.hidden)');
  ok('wrong password shows error', /invalid/i.test(await page.textContent('#loginErr')));

  // demo-fill + login as admin
  await page.click('[data-fill^="admin"]');
  await page.click('#loginBtn');
  await page.waitForSelector('.kpis');
  ok('admin lands on dashboard', /Dashboard/.test(await page.textContent('h1')));
  const navCount = await page.locator('.nav a').count();
  ok('admin sees all 8 menu items', navCount === 8, String(navCount));
  await shot('02-dashboard');

  // POS: add products, discount, cash, checkout
  await page.click('a[data-nav="pos"]');
  await page.waitForSelector('.pcard');
  await page.fill('#posSearch', 'rice');
  ok('POS search filters products', (await page.locator('.pcard').count()) === 1);
  await page.click('.pcard');
  await page.click('[data-inc]');
  ok('cart qty increments to 2', (await page.textContent('.qty span')) === '2');
  await page.fill('#posSearch', '');
  await page.click('[data-cat="Dairy"]');
  await page.click('.pcard >> nth=0');
  await page.click('[data-cat="All"]');
  await page.fill('#discVal', '10');
  ok('totals update live', /Rs/.test(await page.textContent('.totals .grand')));
  await page.fill('#amtPaid', '1');
  await page.click('#checkout');
  await page.waitForSelector('#posErr:not(.hidden)');
  ok('insufficient cash blocked with message', /less than the total/i.test(await page.textContent('#posErr')));
  await page.fill('#amtPaid', '10000');
  await shot('03-pos-cart');
  await page.click('#checkout');
  await page.waitForSelector('.receipt');
  const rec = await page.textContent('.receipt');
  ok('receipt shown with invoice number', /INV-\d{6}/.test(rec));
  await shot('04-receipt');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dlRec')]);
  ok('receipt downloads', /INV-\d{6}\.txt/.test(dl.suggestedFilename()));
  await page.click('[data-close]');
  ok('cart cleared after sale', (await page.locator('.cart-line').count()) === 0);

  // Sales history
  await page.click('a[data-nav="sales"]');
  await page.waitForSelector('#tb tr');
  ok('sale appears in history', (await page.locator('#tb tr').count()) >= 1 && /INV-/.test(await page.textContent('#tb')));
  await page.click('[data-view]');
  await page.waitForSelector('.receipt');
  ok('receipt re-opens from history', true);
  await page.click('[data-close]');
  await page.fill('#q', 'zzzz');
  ok('history search with no match', /No sales found/.test(await page.textContent('#tb')));

  // Inventory CRUD
  await page.click('a[data-nav="inventory"]');
  await page.waitForSelector('#tb tr');
  await shot('05-inventory');
  await page.click('#addP');
  await page.fill('#f_name', 'UI Test Item'); await page.fill('#f_sku', 'ui-1'); await page.fill('#f_price', '-5'); await page.fill('#f_stock', '7');
  await page.click('#fs');
  await page.waitForSelector('#fe:not(.hidden)');
  ok('negative price rejected in form', /price/i.test(await page.textContent('#fe')));
  await page.fill('#f_price', '250');
  await page.click('#fs');
  await page.waitForSelector('text=UI Test Item');
  ok('product added', true);
  const row = page.locator('tr', { hasText: 'UI-1' });
  await row.locator('[data-restock]').click();
  await page.fill('#r_qty', '5'); await page.click('#rs');
  await page.waitForFunction(() => /12/.test(([...document.querySelectorAll('#tb tr')].find((r) => r.textContent.includes('UI-1')) || {}).textContent || ''));
  ok('restock updates stock to 12', true);
  await page.locator('tr', { hasText: 'UI-1' }).locator('[data-edit]').click();
  await page.fill('#f_name', 'UI Test Item Edited'); await page.click('#fs');
  await page.waitForSelector('text=UI Test Item Edited');
  ok('product edited', true);
  await page.locator('tr', { hasText: 'UI-1' }).locator('[data-del]').click();
  await page.click('#okBtn');
  await page.waitForFunction(() => !document.body.textContent.includes('UI Test Item Edited'));
  ok('product deleted with confirmation', true);

  // Customers
  await page.click('a[data-nav="customers"]');
  await page.waitForSelector('#tb tr');
  await page.click('#addC');
  await page.fill('#c_name', 'UI Customer'); await page.fill('#c_email', 'not-an-email'); await page.click('#cs');
  await page.waitForSelector('#fe:not(.hidden)');
  ok('invalid email rejected', /email/i.test(await page.textContent('#fe')));
  await page.fill('#c_email', 'ui@example.com'); await page.fill('#c_phone', '0300-5555555'); await page.click('#cs');
  await page.waitForSelector('text=UI Customer');
  ok('customer added', true);
  await page.fill('#q', 'UI Customer');
  ok('customer search works', (await page.locator('#tb tr').count()) === 1);
  await page.locator('[data-del]').first().click(); await page.click('#okBtn');
  await page.waitForFunction(() => !document.body.textContent.includes('UI Customer'));
  ok('customer deleted', true);

  // Employees
  await page.click('a[data-nav="employees"]');
  await page.waitForSelector('#tb tr');
  await shot('06-employees');
  await page.click('#addE');
  await page.fill('#e_name', 'UI Staff'); await page.fill('#e_email', 'uistaff@poscloud.com'); await page.fill('#e_pw', '12'); await page.click('#es');
  await page.waitForSelector('#fe:not(.hidden)');
  ok('short password rejected', /6 characters/.test(await page.textContent('#fe')));
  await page.fill('#e_pw', 'staff123'); await page.click('#es');
  await page.waitForSelector('text=UI Staff');
  ok('employee added', true);
  await page.locator('tr', { hasText: 'uistaff@' }).locator('[data-del]').click(); await page.click('#okBtn');
  await page.waitForFunction(() => !document.body.textContent.includes('uistaff@poscloud.com'));
  ok('employee removed', true);

  // Reports (all four tabs + date filter + csv)
  await page.click('a[data-nav="reports"]');
  await page.waitForSelector('.statgrid');
  await shot('07-reports');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.click('#csv')]);
  ok('sales report CSV export', csv.suggestedFilename() === 'sales-report.csv');
  for (const [tab, text] of [['best', 'Best sellers'], ['inventory', 'Stock levels'], ['employees', 'Employee performance']]) {
    await page.click(`[data-tab="${tab}"]`);
    await page.waitForSelector(`text=${text}`);
    ok('report tab: ' + tab, true);
  }
  await page.click('[data-tab="sales"]');
  await page.waitForSelector('#rfrom');
  await page.fill('#rfrom', '2000-01-01'); await page.fill('#rto', '2000-01-02');
  await page.waitForSelector('text=No sales in this period');
  ok('report date filter', true);

  // System monitor
  await page.click('a[data-nav="system"]');
  await page.waitForSelector('text=Audit log');
  ok('system monitor shows DB + audit log', /Database latency/.test(await page.textContent('#page')));
  await shot('08-system');

  // Logout and cashier role restrictions
  await page.click('#logoutBtn');
  await page.waitForSelector('#loginForm');
  await page.click('[data-fill^="cashier"]'); await page.click('#loginBtn');
  await page.waitForSelector('.kpis');
  ok('cashier sees only 5 menu items', (await page.locator('.nav a').count()) === 5);
  await page.goto(BASE + '/#/employees');
  await page.waitForSelector('.kpis');
  ok('cashier blocked from /employees (redirected)', /Dashboard/.test(await page.textContent('h1')));
  await page.click('a[data-nav="inventory"]');
  await page.waitForSelector('#tb tr');
  ok('cashier has no add/edit buttons in inventory', (await page.locator('#addP').count()) === 0 && (await page.locator('[data-edit]').count()) === 0);

  // session persists on reload
  await page.reload();
  await page.waitForSelector('.nav');
  ok('session persists after reload', (await page.locator('.nav a').count()) === 5);

  // Mobile layout
  const m = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true });
  const mp = await m.newPage();
  await mp.goto(BASE);
  await mp.fill('#email', 'manager@poscloud.com'); await mp.fill('#password', 'manager123'); await mp.click('#loginBtn');
  await mp.waitForSelector('.kpis');
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok('mobile: no horizontal page overflow', overflow <= 1, 'overflow=' + overflow);
  ok('mobile: sidebar hidden until menu tapped', !(await mp.locator('#sidebar.open').count()));
  await mp.click('#menuBtn');
  ok('mobile: hamburger opens menu', (await mp.locator('#sidebar.open').count()) === 1);
  await mp.click('a[data-nav="pos"]');
  await mp.waitForSelector('.pcard');
  await mp.screenshot({ path: SHOTS ? SHOTS + '/09-mobile-pos.png' : '/dev/null' });
  ok('mobile: POS usable', (await mp.locator('.pcard').count()) > 0);

  ok('no browser console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('UI TEST CRASH', e); process.exit(1); });
