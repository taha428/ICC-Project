# POSCloud - Presentation Notes (CSC-490)

## 1. Introduction
POSCloud is a cloud-based Software as a Service (SaaS) Point of Sale system for small and medium businesses such as retail stores, cafes and pharmacies. Instead of installing software and running a server in the shop, the owner opens a web page, logs in, and everything (sales, stock, customers, staff, reports) is stored centrally in the cloud.

## 2. Problem statement
Traditional POS systems need local installation, server maintenance and manual backups. Small businesses do not have IT staff. Data is stuck on one computer and is lost if that computer fails.

## 3. Objectives
- Provide billing, inventory, customer, employee and reporting in one platform.
- Remove the need for the business to manage servers or databases.
- Control access by role (admin, manager, cashier).
- Keep stock accurate automatically after every sale.
- Make business data available anywhere through a browser.

## 4. Technologies used
HTML/CSS/JavaScript (frontend), Node.js + Express (backend), PostgreSQL (database), JWT + bcrypt (authentication), Vercel (hosting), Neon (managed cloud PostgreSQL), GitHub (source and deployment trigger).

## 5. System architecture

```
Browser (any device)
   |  HTTPS
   v
Vercel  --  static frontend + serverless API function (Express)
   |           - JWT login + role checks
   |           - sale + stock-update transaction
   |           - reports, health, audit log
   v
Neon managed PostgreSQL (cloud database)
```

Request flow for a sale: Cashier logs in -> API verifies identity and role -> app loads products from the database -> cashier adds items and takes payment -> API runs one database transaction (check stock, create sale, create sale items, reduce stock) -> receipt data returned and stored -> sale immediately appears in dashboard and reports.

## 6. Cloud services: proposal vs what is actually running

Be clear about this in the presentation. My proposal designed the system on AWS. The working demo runs on free-tier equivalents and each AWS service has a direct counterpart:

| AWS service in proposal | Role | What the demo actually uses |
|---|---|---|
| Amazon Cognito | Authentication, roles | Custom JWT login + bcrypt + role-based access (admin/manager/cashier) enforced on the server. Same concept; not Cognito itself. |
| Amazon RDS | Managed relational DB | Neon managed PostgreSQL. Same engine family (PostgreSQL) and the same managed-database idea; moving to RDS only needs a new `DATABASE_URL`. |
| Amazon EC2 | App server | Vercel serverless function running the Express app (no server to manage). |
| Amazon S3 | Files, invoices, backups | Receipts/invoices are stored as records in the database and can be reopened or downloaded. No object storage is implemented yet (listed as future work). |
| AWS Lambda | Automated stock updates | The stock update runs automatically inside the sale transaction on serverless functions (Vercel functions are Lambda-style). It is not an AWS Lambda trigger. |
| Amazon CloudWatch | Monitoring/logging | Structured JSON request logs (visible in Vercel logs), `/api/health` endpoint, System Monitor page with DB latency, request counts and an audit log. |
| Amazon QuickSight | BI dashboards | Built-in Dashboard and Reports pages (revenue, best sellers, inventory, employee performance, CSV export). |

Cloud concepts demonstrated:
- SaaS: users only use the app in a browser, the provider runs everything else.
- Managed database (DBaaS): backups, patching and availability handled by the provider.
- Serverless / Function-as-a-Service: the API scales per request with no server to manage.
- Elastic scalability: more traffic means more function instances automatically.
- Multi-tenant-ready access control: roles and authentication.
- Monitoring and observability: health check, logs, audit trail.
- CI/CD: pushing to GitHub triggers a new deployment automatically.
- Secrets management: database URL and JWT secret are environment variables, not in code.

## 7. Database and backend
Tables: `users`, `products`, `customers`, `sales`, `sale_items`, `audit_log`.
- Relations: sales -> users, sales -> customers, sale_items -> sales and products.
- Constraints: unique SKU and email, non-negative price and stock, valid role and payment method.
- The sale is one transaction with row locking, so two cashiers cannot oversell the same stock and a failed sale leaves stock unchanged.
- REST API with input validation, proper status codes (400/401/403/404/409) and error handling.
- Passwords are hashed with bcrypt, never stored in plain text.

## 8. Features and functionality
Sales and billing, receipts, inventory and low-stock alerts, restock, dashboard, customers, employees with roles, four reports with date filter and CSV export, system monitor, responsive design for desktop and mobile.

## 9. Deployment process
Code in GitHub -> Vercel imports the repo -> environment variables set (`DATABASE_URL`, `JWT_SECRET`) -> deploy -> tables and demo data created on first request -> verified through `/api/health` and a test sale.

## 10. Advantages and limitations
Advantages: no server maintenance, access anywhere, centralized data, role-based security, automatic stock, scalable, free-tier friendly.
Limitations (be honest): needs internet; demo uses Vercel + Neon instead of AWS; no real payment gateway (payment is recorded, not processed); no barcode scanner or thermal-printer integration; no product images or S3 storage; single business (no multi-branch yet); no automated backups configured by me beyond what the database provider offers.

## 11. Future improvements
Migrate to AWS (Cognito, RDS, EC2/Lambda, S3, CloudWatch, QuickSight) as designed in the proposal; S3 for product images and invoice PDFs; multi-branch support; subscription billing; payment gateway (JazzCash/Easypaisa/Stripe); barcode scanning; offline mode; email/SMS receipts; refunds and returns.

## 12. Live demo script (about 6-7 minutes)

Before you start: open the live URL, check `/api/health` shows ok, and open the app once so the first (cold start) request is already done.

1. (30s) Open the URL. Say: "This is POSCloud running on cloud servers, no local install." Open `/api/health` in a tab to show the live database status.
2. (30s) Log in as **cashier** (click the demo account). Point out the menu has only 5 items: role-based access.
3. (90s) **New Sale**: search "rice", add it, add milk from the Dairy category, change quantity with +/-. Add a 10% discount, choose Cash, type an amount too low and press Complete: show the error. Enter 10000, complete the sale, show the receipt and click Download.
4. (30s) **Inventory** (still cashier): note no add/edit buttons. Say the stock of rice dropped automatically.
5. (30s) Log out, log in as **manager**. Open **Dashboard**: revenue, chart, top products, low-stock alerts.
6. (60s) **Inventory**: add a new product, restock it. Go back to POS and show the new product is sellable.
7. (60s) **Reports**: show sales report, change the date range, open best sellers, inventory, employee performance, click Export CSV.
8. (30s) **System Monitor**: DB latency, requests served, audit log showing the sale and product actions. Say "this is our CloudWatch-style monitoring".
9. (30s) Log in as **admin**: open **Employees**, add a cashier, show you cannot delete yourself.
10. (30s) Show the architecture slide and the AWS mapping table; mention it is deployed from GitHub through Vercel and uses a managed cloud PostgreSQL database.
11. (optional) Open the site on your phone to show the responsive layout.

Backup plan: if the internet or the live site fails, run `npm start` locally and demo at http://localhost:3000, and show the screenshots in `docs/screenshots`.

## 13. Likely questions and answers

**Why SaaS?** The customer uses the software through a browser and the provider manages servers, OS, database and updates. That removes IT work for small shops.

**Which service model is this: IaaS, PaaS or SaaS?** The product is SaaS. I built it on PaaS/serverless platforms (Vercel and a managed database).

**Your proposal says AWS. Why is the demo on Vercel and Neon?** For the deadline I used free platforms that need no payment card. The architecture is the same: managed PostgreSQL, serverless compute, and each AWS service in the proposal has a counterpart (see the mapping table). Moving to AWS means changing the database URL and the authentication and hosting layers.

**Is Cognito used?** No. Authentication is built into the app with JWT and bcrypt, with the same role model. In the AWS version, Cognito would replace this.

**Is S3 or QuickSight used?** No. Reports and dashboards are built into the app, and receipts are stored in the database. S3 and QuickSight are part of the proposed AWS design and listed under future work.

**What makes it scalable?** The API runs as serverless functions that scale with requests, and the database is managed PostgreSQL that can be scaled up by the provider. The app server keeps no local state (login uses tokens), so many instances can run at once.

**How do you keep it secure?** Passwords hashed with bcrypt, JWT tokens that expire in 12 hours, role checks on the server (not only hidden buttons), input validation, parameterized SQL queries against SQL injection, HTTPS on the hosting platform, secrets in environment variables.

**How is stock kept correct if two cashiers sell the same item?** The sale runs in a database transaction that locks the product rows, checks stock, and either completes everything or nothing.

**What is serverless?** Code runs only when a request arrives and the provider handles servers and scaling. You pay (or use free tier) per use.

**What happens if the database goes down?** Managed databases have provider-side backups and availability. The health endpoint and System Monitor show database status. The app returns a clear error instead of crashing.

**How is data backed up?** By the managed database provider's built-in backup features. I have not configured my own backup jobs; S3 backups were proposed as an extension.

**What are the cloud benefits for the business?** No upfront hardware, pay-as-you-grow, access from anywhere, central data across branches, automatic updates.

**What would you do next?** Multi-branch support, payment gateway, S3 for images and PDF invoices, and the full AWS migration.

**Did you test it?** Yes: 48 automated API tests and 40 automated browser tests passed against a local run (details in the testing section of the README). See the note below about live testing.
