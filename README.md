# POSCloud - Cloud-Based (SaaS) Point of Sale & Business Management System

Course: Introduction to Cloud Computing (CSC-490), Bahria University Karachi Campus
Student: Taha Bilal (02-134231-104) | Instructor: Hadiqua Fazal

POSCloud is a multi-user, web-based POS for shops, cafes and pharmacies. Sales, inventory, customers, employees and reports all live in a cloud database and are used through the browser.

## Features (all implemented and tested)

| Proposal feature | What it does in the app |
|---|---|
| Sales & Billing | Product search/categories, cart, discount (% or Rs), cash/card/online payment, change calculation, 5% tax, invoice number, printable/downloadable receipt, sales history |
| Inventory Management | Add/edit/delete products, restock, low-stock alerts, **stock auto-deducted after every sale** (inside one database transaction) |
| Cloud Dashboard | Today's and total revenue, orders, stock value, 7-day revenue chart, top sellers, recent sales, low-stock alerts |
| Customer Management | Add/edit/delete customers, purchase count and total spent, attach a customer to a sale |
| Employee Management | Admin creates/edits/disables/removes staff; roles: **admin, manager, cashier** with server-enforced permissions |
| Reports & Analytics | Sales/revenue (date filter), best sellers, inventory valuation, employee performance, CSV export |
| Monitoring | System Monitor page: health, DB latency, request counters, audit log of actions |

## Tech stack

- Frontend: HTML, CSS, vanilla JavaScript single-page app (responsive, mobile menu)
- Backend: Node.js + Express REST API (`lib/app.js`)
- Database: PostgreSQL (managed cloud Postgres in production; embedded PostgreSQL for local runs)
- Auth: JWT bearer tokens + bcrypt password hashing + role-based access control
- Hosting: Vercel (serverless functions + static hosting) with Neon PostgreSQL

## Run locally (Mac, VS Code)

1. Install Node.js 18+ from nodejs.org.
2. Open this folder in VS Code, then open the terminal (Terminal > New Terminal).
3. Run:
   ```
   npm install
   npm start
   ```
4. Open http://localhost:3000

With no `DATABASE_URL` set, the app uses an embedded PostgreSQL database in memory and seeds demo data. Data resets on restart. To keep local data between restarts, run `PGLITE_DIR=./localdata npm start`.

### Demo logins

| Role | Email | Password |
|---|---|---|
| Admin | admin@poscloud.com | admin123 |
| Manager | manager@poscloud.com | manager123 |
| Cashier | cashier@poscloud.com | cashier123 |

(Demo passwords are for the demo only. Change them before real use.)

## Environment variables

| Name | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (Neon/RDS). If empty, embedded DB is used. |
| `JWT_SECRET` | Long random string used to sign login tokens. **Must be set in production.** |
| `TAX_RATE` | Optional, default `0.05` |
| `APP_TZ` | Optional, default `Asia/Karachi` (used for daily reports) |

Never commit real values. `.env` is in `.gitignore`.

## Tests

```
npm test                      # 48 API tests (runs against the embedded DB)
npm i -D playwright
npm start &                   # in another terminal
node test/ui.test.js          # 40 browser tests, incl. mobile layout
```

## Deploy to Vercel (step by step)

1. Create a GitHub repo and push this folder:
   ```
   git init && git add . && git commit -m "POSCloud"
   git branch -M main
   git remote add origin https://github.com/<your-username>/poscloud.git
   git push -u origin main
   ```
2. At vercel.com sign up with GitHub (free Hobby plan).
3. In Vercel: Storage / Marketplace > **Neon (Postgres)** > create a free database and connect it to the project. This adds `DATABASE_URL`. (Or create one at neon.tech and paste the connection string.)
4. **Add New > Project**, pick your repo. Under Environment Variables add `JWT_SECRET` (any long random string) and confirm `DATABASE_URL`.
5. Click **Deploy**. On the first request the app creates its tables and demo data automatically.
6. Verify: open `https://<your-app>.vercel.app/api/health` (should show `"status":"ok"`), then log in and make a sale.

## Project structure

```
poscloud/
  api/index.js        Vercel serverless entry (wraps the Express app)
  lib/app.js          All REST routes, validation, auth, RBAC, reports
  lib/db.js           Database layer, schema, seed data, transactions
  server.js           Local / traditional server entry
  public/             Frontend (index.html, styles.css, app.js)
  test/               API and browser tests
  docs/               Presentation notes + screenshots
  vercel.json         Routes /api/* to the serverless function
```
