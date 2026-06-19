# Bonafide Shopify — Setup & Testing Guide

This is a custom Shopify embedded app that handles the full workflow for selling steaks by weight: price-per-pound configuration, B2B order entry, PDF invoice generation, and Gmail-based invoice delivery. It also includes a Shopify POS UI extension for weekend retail sales.

---

## Table of Contents

1. [Prerequisites](#1-prerequisites)
2. [Clone and Install](#2-clone-and-install)
3. [Create a Shopify Dev Store and App](#3-create-a-shopify-dev-store-and-app)
4. [Set Up Google OAuth for Gmail](#4-set-up-google-oauth-for-gmail)
5. [Configure Environment Variables](#5-configure-environment-variables)
6. [Initialize the Database](#6-initialize-the-database)
7. [Run the Development Server](#7-run-the-development-server)
8. [Feature Walkthrough — What to Test](#8-feature-walkthrough--what-to-test)
9. [Shopify POS Extension](#9-shopify-pos-extension)
10. [Production Deployment](#10-production-deployment)
11. [Switching to PostgreSQL](#11-switching-to-postgresql)

---

## 1. Prerequisites

Install these before starting:

| Tool | Version | Install |
|---|---|---|
| Node.js | 18.20 or higher | [nodejs.org](https://nodejs.org) |
| npm | Comes with Node | — |
| Shopify CLI | 4.x | `npm install -g @shopify/cli@4` |
| Git | Any recent | [git-scm.com](https://git-scm.com) |

You also need:
- A **Shopify Partner account** (free): [partners.shopify.com](https://partners.shopify.com)
- A **Google account** you'll use for sending invoices (or a dedicated Gmail account for the business)

Verify your Node version:
```bash
node --version   # should print v18.x or v20.x
```

---

## 2. Clone and Install

```bash
git clone https://github.com/chrisjannenga/bonafide-shopify.git
cd bonafide-shopify
npm install
```

`npm install` also installs the POS extension workspace (`extensions/sell-by-weight-pos`).

---

## 3. Create a Shopify Dev Store and App

### 3a. Create a development store

1. Log into [partners.shopify.com](https://partners.shopify.com)
2. Go to **Stores** → **Add store** → **Create development store**
3. Choose **"Start with test data"** — this pre-populates products and customers
4. Give it a name, e.g. `bonafide-dev`
5. Click **Create development store**

### 3b. Create a Shopify app

1. In Partners Dashboard, go to **Apps** → **Create app** → **Create app manually**
2. Name it `Bonafide` (or anything)
3. On the app page, go to **API credentials**
4. Note the **API key** and **API secret key** — you'll put these in `.env`
5. You do **not** need to fill in any URLs yet — the Shopify CLI handles that automatically when you run `npm run dev`

---

## 4. Set Up Google OAuth for Gmail

This enables staff to send PDF invoices from their Gmail accounts. Skip this section if you just want to test order creation and PDF preview without email sending.

### 4a. Create a Google Cloud project

1. Go to [console.cloud.google.com](https://console.cloud.google.com)
2. Click the project dropdown at the top → **New Project**
3. Name it `Bonafide Shopify`, click **Create**

### 4b. Enable the Gmail API

1. In the left menu, go to **APIs & Services** → **Library**
2. Search for **Gmail API**, click it, click **Enable**

### 4c. Configure the OAuth consent screen

1. Go to **APIs & Services** → **OAuth consent screen**
2. Choose **External** → **Create**
3. Fill in:
   - App name: `Bonafide Invoice`
   - User support email: your email
   - Developer contact email: your email
4. Click **Save and Continue** through all steps (no scopes needed here yet)
5. On the final screen, click **Back to Dashboard**
6. Click **Publish App** → **Confirm** (this avoids the 7-day review for internal use)

### 4d. Create OAuth credentials

1. Go to **APIs & Services** → **Credentials** → **Create Credentials** → **OAuth client ID**
2. Application type: **Web application**
3. Name: `Bonafide Local Dev`
4. Under **Authorized redirect URIs**, click **Add URI** and enter:
   ```
   https://YOUR_TUNNEL_URL/auth/google/callback
   ```
   **You don't know the tunnel URL yet** — come back and fill this in after step 7 when you have the Cloudflare tunnel URL. For now, put a placeholder like `https://example.trycloudflare.com/auth/google/callback`.
5. Click **Create**
6. Copy the **Client ID** and **Client Secret** — you'll put these in `.env`

> **Note:** After getting your tunnel URL in Step 7, you must update this redirect URI in Google Cloud Console or Gmail auth will fail with `redirect_uri_mismatch`.

---

## 5. Configure Environment Variables

Copy the example file:
```bash
cp .env.example .env
```

Open `.env` and fill in each value:

```env
# ── Shopify ────────────────────────────────────────────────────────────────────
SHOPIFY_API_KEY=your_api_key_from_partners_dashboard
SHOPIFY_API_SECRET=your_api_secret_from_partners_dashboard

# Set by Shopify CLI automatically on dev — leave as-is for now
SHOPIFY_APP_URL=https://your-tunnel-url.trycloudflare.com

SCOPES=read_orders,write_orders,read_draft_orders,write_draft_orders,read_products,write_products,read_customers,write_customers,read_price_rules,write_price_rules

# ── Database ───────────────────────────────────────────────────────────────────
DATABASE_URL="file:./prisma/dev.db"

# ── Encryption key (required for Gmail token storage) ─────────────────────────
# Generate with: openssl rand -hex 32
ENCRYPTION_KEY=paste_64_hex_characters_here

# ── Google OAuth ───────────────────────────────────────────────────────────────
GOOGLE_CLIENT_ID=your_client_id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your_client_secret
GOOGLE_REDIRECT_URI=https://your-tunnel-url.trycloudflare.com/auth/google/callback

NODE_ENV=development
PORT=3000
```

**Generate the encryption key now:**
```bash
openssl rand -hex 32
```
Paste the output into `ENCRYPTION_KEY`. It should be 64 hex characters long. This encrypts Gmail OAuth tokens in the database — without it, the server will crash when you try to connect Gmail.

**Leave `SHOPIFY_APP_URL` and `GOOGLE_REDIRECT_URI` as placeholders for now** — the Shopify CLI updates these automatically when you run `npm run dev`.

---

## 6. Initialize the Database

Create the SQLite database and apply all migrations:
```bash
npx prisma migrate dev --name init
```

This creates `prisma/dev.db` with all the tables: `WeightOrder`, `WeightLineItem`, `Customer`, `ProductPriceConfig`, `StaffGmailAccount`, `InvoiceSettings`, and the Shopify session table.

To reset the database at any time (wipes all data):
```bash
npx prisma migrate reset
```

To view the database in a browser UI:
```bash
npx prisma studio
```

---

## 7. Run the Development Server

```bash
npm run dev
```

The Shopify CLI will:
1. Prompt you to **select your Partners organization** — choose your account
2. Prompt you to **select or create the app** — choose the app you created in step 3b
3. Prompt you to **select your dev store** — choose `bonafide-dev`
4. Start a **Cloudflare tunnel** and print the tunnel URL, e.g. `https://abc123.trycloudflare.com`
5. Automatically update `shopify.app.toml` and your `.env` with the tunnel URL
6. Open the app in your dev store browser window

**Important: After the tunnel URL appears, update these two places:**

1. In `.env`, set:
   ```
   GOOGLE_REDIRECT_URI=https://YOUR_TUNNEL_URL/auth/google/callback
   ```

2. In Google Cloud Console → OAuth credentials → add the same URI as an authorized redirect URI

> **Tunnel URL changes every time** you restart `npm run dev`. Each restart requires updating `GOOGLE_REDIRECT_URI` in both `.env` and Google Cloud Console, or Gmail OAuth will break. To avoid this, you can use a fixed tunnel — see the Cloudflare section in [Production Deployment](#10-production-deployment).

The app should open automatically in your dev store at `https://YOUR_TUNNEL_URL/app`. If it doesn't, navigate to **Apps** in your Shopify admin and click **Bonafide**.

---

## 8. Feature Walkthrough — What to Test

Follow these steps in order — each builds on the previous.

### Step 1: Configure product prices

**Where:** Apps → Bonafide → Products (in the app nav)
**URL:** `/app/products`

1. Click **Sync Products from Shopify** to pull your dev store's products
2. For each product/variant you want to sell by weight, click **Edit** and set:
   - **Price per unit** (e.g. `16.99`)
   - **Unit** (LB is typical for steaks)
   - Toggle **Active** on
3. Click **Save**

**What you should see:** The product list shows your variants with price and unit configured. These prices are the defaults used when creating orders.

### Step 2: Add invoice settings (optional but recommended for PDF testing)

**Where:** Apps → Bonafide → Settings
**URL:** `/app/settings`

Fill in:
- Business name (e.g. `Bonafide Meats`)
- Address, phone, website
- Invoice prefix (e.g. `BON-` — invoices will be numbered `BON-1000`, `BON-1001`, etc.)
- Upload a logo URL if you have one
- Choose an accent color for the PDF header

Click **Save Settings**.

### Step 3: Create a customer

**Where:** Apps → Bonafide → Customers → New Customer
**URL:** `/app/customers/new`

1. Search for an existing Shopify customer or add a new one
2. Set type to **Restaurant**
3. Save

**What you should see:** Customer appears in the list with their name and email.

### Step 4: Create a weight-based order

**Where:** Apps → Bonafide → Orders → New Order
**URL:** `/app/orders/new`

1. **Search for the customer** — type their name, select from the dropdown
2. **Add a line item** — click "+ Add Line Item"
3. Select a product from the dropdown — price/unit fills in automatically
4. Enter a weight, e.g. `4.50`
5. Watch the **line total update in real time** (`4.50 × $16.99 = $76.46`)
6. Add more line items if you want
7. Set a tax rate if applicable (e.g. `8.5`)
8. Click **Save Draft**

**What you should see:**
- You're redirected to the order detail page
- Status shows **Draft** badge
- Line items table shows weight, price/lb, and total
- Shopify Admin → Draft Orders now has a new draft with `_weight` and `_price_per_unit` custom attributes on the line items

### Step 5: Edit the draft order

On the order detail page, click **Edit Order** (only visible on Draft orders).

1. Change a weight value
2. Click **Save Changes**

**What you should see:** Redirected back to detail page with updated totals.

### Step 6: Confirm the order

On the order detail page, click **Confirm Order**.

**What you should see:**
- Status changes to **Confirmed**
- Shopify Admin → Orders now has the order (converted from Draft Order)
- The **Send Invoice** and **Preview Invoice PDF** buttons appear

### Step 7: Preview the PDF invoice

On the confirmed order detail, click **Preview Invoice PDF**.

**What you should see:** A PDF opens in a new browser tab showing:
- Header with your business name and accent color
- Bill To section with customer name/email
- Line items table: Product | Weight | Unit | Price/lb | Total
- Subtotals, tax, grand total
- Footer with payment terms

If the PDF doesn't look right, go to Settings and update your invoice settings.

### Step 8: Connect Gmail (required for email sending)

**Where:** Apps → Bonafide → Settings → Email Accounts section
**URL:** `/app/settings`

1. Click **+ Connect Gmail Account**
2. A new browser tab opens with Google's OAuth consent screen
3. Sign in with the Gmail account you want to send invoices from
4. Click **Allow** to grant the `gmail.send` scope
5. You're redirected back to Settings
6. The connected account appears with a green badge

**What you should see:** The connected Gmail address is listed in the Email Accounts section.

> **If you get `redirect_uri_mismatch`:** Your tunnel URL in `.env` (`GOOGLE_REDIRECT_URI`) doesn't match what's in Google Cloud Console. Update the authorized redirect URI in Google Cloud Console to match your current tunnel URL exactly.

### Step 9: Send an invoice

1. Navigate to the confirmed order detail
2. Click **Send Invoice**
3. Select the Gmail account to send from
4. Optionally add a custom message
5. Click **Send Invoice**

**What you should see:**
- Redirected back to the order detail
- Status changes to **Invoice Sent**
- A banner shows when it was sent and from which email
- The customer's inbox receives an email with the PDF attached

### Step 10: Mark as Paid

On an Invoice Sent order, click **Mark as Paid**.

**What you should see:** Status changes to **Paid**.

> Orders also auto-transition to **Paid** via Shopify webhook when payment is received through Shopify Checkout, and to **Cancelled** when cancelled in Shopify.

### Step 11: Try the bulk invoice send

1. Go to **Orders**
2. Create and confirm two or three orders for different customers
3. In the orders list, check the boxes next to two confirmed orders
4. Click **Send Invoices (2)** in the bulk actions bar
5. Select a Gmail account, optionally add a message
6. Click **Send Invoices**

**What you should see:** A results summary showing each order as Sent or Failed.

### Step 12: Check Analytics

**Where:** Apps → Bonafide → Analytics
**URL:** `/app/analytics`

**What you should see:**
- Total revenue and order count for the last 30 days
- Revenue by product table (product name, revenue, weight sold, avg $/unit)
- Revenue by customer table (customer name, revenue, order count, last order date)

Change the date range and click **Apply** to filter.

### Step 13: Filter and paginate the orders list

**Where:** Apps → Bonafide → Orders

1. Click the **Confirmed** tab — only confirmed orders show
2. Enter a date range and click **Apply Filters**
3. Click **Clear** to reset
4. Search by customer name
5. If you have more than 25 orders, pagination appears at the bottom

---

## 9. Shopify POS Extension

The POS extension ("Sell by Weight" tile) is for weekend retail sales at the register. It reads from the same product price configs you set in Step 1 above.

### Testing in the POS simulator

1. In Shopify Admin, go to **Point of Sale** → **Home**
2. The **Sell by Weight** tile should appear on the home grid
3. Tap it → a modal opens with:
   - A product selector (populated from your configured products)
   - A weight entry field
   - Live price calculation
4. Enter a weight and tap **Add to Cart**
5. The item appears in the cart with the calculated price

### On a physical POS device

1. Install **Shopify POS** from the App Store or Play Store
2. Log in with your dev store credentials
3. Go to **More** → **App extensions** or the home tile grid
4. The **Sell by Weight** tile should appear

The extension fetches product prices from `/api/pos-products` — this is an unauthenticated endpoint that returns active price configurations.

---

## 10. Production Deployment

### Option A: Fly.io (recommended)

1. Install the Fly CLI: `curl -L https://fly.io/install.sh | sh`
2. Login: `fly auth login`
3. From the project directory: `fly launch` — accepts the defaults
4. Set environment variables:
   ```bash
   fly secrets set SHOPIFY_API_KEY=xxx SHOPIFY_API_SECRET=xxx
   fly secrets set DATABASE_URL="postgresql://..."
   fly secrets set ENCRYPTION_KEY=xxx
   fly secrets set GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=xxx GOOGLE_REDIRECT_URI=https://your-app.fly.dev/auth/google/callback
   fly secrets set SHOPIFY_APP_URL=https://your-app.fly.dev
   fly secrets set NODE_ENV=production
   ```
5. Deploy: `fly deploy`
6. Run migrations: `fly ssh console -C "npx prisma migrate deploy"`

### Option B: Railway

1. Install Railway CLI: `npm install -g @railway/cli`
2. `railway login` → `railway init` → `railway up`
3. Add environment variables in the Railway dashboard
4. Add a PostgreSQL plugin in Railway, copy the `DATABASE_URL`

### After deploying

1. Update `shopify.app.toml` with your production URL
2. Run `shopify app deploy` to push the app config to Shopify Partners
3. Update your Google Cloud OAuth redirect URI to the production URL
4. Update `SHOPIFY_APP_URL` and `GOOGLE_REDIRECT_URI` in your production environment variables

---

## 11. Switching to PostgreSQL

The app uses SQLite for local development (the `file:./prisma/dev.db` connection string). For production, switch to PostgreSQL:

### Step 1: Update `prisma/schema.prisma`

```prisma
datasource db {
  provider = "postgresql"   // change from "sqlite"
  url      = env("DATABASE_URL")
}
```

### Step 2: Update `DATABASE_URL`

In production `.env` or your platform's environment variables:
```
DATABASE_URL="postgresql://user:password@host:5432/dbname?schema=public"
```

### Step 3: Create a migration for PostgreSQL

```bash
npx prisma migrate dev --name postgres-init
```

### Step 4: Deploy migrations in production

```bash
npx prisma migrate deploy
```

> **SQLite limitations to be aware of:**
> - The `contains` filter in the orders customer search is case-sensitive on SQLite (it's case-insensitive on PostgreSQL)
> - SQLite doesn't support concurrent writes well — fine for dev, not for production with multiple users

---

## Troubleshooting

**App shows a blank white screen / "Something went wrong"**
- Check the terminal running `npm run dev` for error messages
- The most common cause is a missing or incorrect `.env` variable

**"Invalid encrypted data" error when connecting Gmail**
- Your `ENCRYPTION_KEY` is either missing or changed since tokens were last saved
- Clear the StaffGmailAccount table: `npx prisma studio` → delete records → reconnect

**PDF preview shows a blank page or crashes**
- Make sure `@react-pdf/renderer` is not excluded from SSR — check `vite.config.ts` has `ssr: { noExternal: ["@react-pdf/renderer"] }`
- Check that your invoice settings have at least a business name

**"redirect_uri_mismatch" on Gmail OAuth**
- Your Cloudflare tunnel URL changed (it changes on every `npm run dev` restart)
- Update `GOOGLE_REDIRECT_URI` in `.env` to match the new tunnel URL
- Update the authorized redirect URI in Google Cloud Console

**Shopify API rate limiting (429 errors)**
- The Shopify Admin API allows 2 requests/second in burst mode
- If you see 429s when creating many orders quickly, add a short delay between requests
- The `@shopify/shopify-api` client handles retries automatically for most cases

**Draft orders don't appear in Shopify**
- Verify the `write_draft_orders` scope is in your `.env` `SCOPES` value
- Check the terminal for GraphQL userErrors in the order creation response

**POS extension products don't load**
- The `/api/pos-products` endpoint returns active products — make sure at least one product is marked active in `/app/products`
- Check that `SHOPIFY_APP_URL` is set correctly in `.env`
