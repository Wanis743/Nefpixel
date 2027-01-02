# NEFPIXEL — Storefront + Commerce Operations System

A complete PC-hardware store for Algeria: the NEFPIXEL storefront, fully wired to a PostgreSQL
database (Supabase) and paired with an operations back office (KPI dashboard, orders with real
carrier tracking, CRM, catalog with automatic WebP image uploads, inventory ledger, promotions,
delivery zones, storefront content, legal pages, buying guides, reviews, newsletter, settings and
point-of-sale register, serial-unit warranty tracking, purchase orders and credit notes — 
owner-managed staff accounts with TOTP two-step verification).

Everything the storefront displays — products, categories, brands, hero slides, delivery fees,
promo codes, reviews, legal pages, buying guides, store name/logo/tagline, contact details,
announcement bar, payment methods and free-shipping threshold — is read from PostgreSQL. There is
no hardcoded catalog, brand or store setting left in the app. Both the storefront and the
operations workspace are trilingual — **English (default), French and Arabic with full RTL
layout**; the storefront default language is configurable in Settings.

Security, guest-only ordering and the threat model are documented in [`SECURITY.md`](SECURITY.md).

---

## 1. Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript 5.9, Vite 7, Tailwind CSS 4 (existing landing styles in `src/index.css`) |
| Routing / data | React Router 7, TanStack Query 5, `@supabase/supabase-js` 2 |
| Admin UI | Recharts (dashboard), Lucide icons, custom `.adm-*` design system in `src/features/admin/admin.css` |
| Database | PostgreSQL (Supabase) — schema, RLS, triggers, views and SECURITY DEFINER RPCs in `supabase/migrations/` |
| Local dev backend | `server/local-supabase.mjs`: a Supabase-compatible runtime (PGlite = PostgreSQL 19 WASM + Node HTTP) that speaks `/auth/v1` and `/rest/v1`, so the whole stack runs with one command |
| Fonts | Self-hosted Fontsource variable fonts (Inter, Manrope, Noto Sans Arabic) |

---

## 2. Quick start (local)

Requirements: Node.js 20+ (tested on 22) and npm.

```bash
npm install
npm run dev
```

* Storefront: <http://127.0.0.1:5173/>
* Operations system: <http://127.0.0.1:5173/admin/login>
* Local PostgreSQL-compatible API: <http://127.0.0.1:54321>

`npm run dev` starts the local database runtime (first start creates the schema and loads the demo
seed — it can take a minute or two on a slow disk), then Vite. Data persists in `.local-data/`.

### Local demo staff accounts

Shown as one-tap chips on the login page when running in dev mode on `127.0.0.1`:

| Role | Email | Password | Can access |
| --- | --- | --- | --- |
| Owner | `admin@nefpixel.dz` | `NefpixelAdmin!2026` | Everything, including Team & roles |
| Manager | `manager@nefpixel.dz` | `NefpixelManager!2026` | Orders, CRM, Catalog, Inventory, Promotions, Delivery, Storefront, Reviews, Newsletter, Settings (store tab) |
| Support | `support@nefpixel.dz` | `NefpixelSupport!2026` | Orders, CRM, Reviews, Newsletter |

These accounts only exist in the local runtime; they are never created on a hosted project.

### Resetting local data

```bash
NEFPIXEL_LOCAL_RESET=1 npm run dev     # bash / Git Bash / zsh
$env:NEFPIXEL_LOCAL_RESET="1"; npm run dev   # PowerShell
```

The previous database folder is moved aside first (then removed on a best-effort basis), and a
fresh schema + seed is created.

### Preview the production-style bundle locally

```bash
npm run build:local     # typecheck + build with the local runtime URL baked in
npm run preview:local   # serves dist/ on http://localhost:4173 with the local runtime
```

---

## 3. Using a hosted Supabase project (production)

The app is a standard Supabase client; nothing in the application code is specific to the local
runtime.
Shopper-facing data reads and guest RPCs use a separate non-persistent anonymous client; an
active staff session is never attached to storefront requests. The admin client remains isolated
for protected operations, and its session tokens are kept in tab-scoped `sessionStorage` (or
in-memory storage where browser storage is unavailable), not persistent `localStorage`.

1. **Create a project** at <https://supabase.com> (choose a region close to Algeria, e.g. EU).
2. **Run the migrations** in the SQL Editor (or with the Supabase CLI), in filename order:
* `supabase/migrations/20261221000000_nefpixel_core.sql` — enums, tables, indexes, views,
     triggers, RLS policies, grants and RPCs.
   * `supabase/migrations/20261222000000_nefpixel_security_hardening.sql` — guest-only sign-up
     lockdown, staff-only profiles, least-privilege grants, cost-price column hiding, rate
     limits, idempotent orders, non-sequential order numbers and input validation.
   * `supabase/migrations/20261223000000_nefpixel_expansion.sql` — store identity/legal fields,
     logo, default language, legal pages and buying guides tables, real order tracking (carrier,
     tracking number, shipped/delivered stamps, customer-facing event notes), owner-only staff
     management RPC, and the public `media` storage bucket with manager-only write policies.
   * `supabase/migrations/20261223043123_restrict_inventory_reads_and_stock_writes.sql` — manager-only
     inventory ledger reads and audited stock changes.
   * `supabase/migrations/20261223043208_enforce_aal2_for_staff_with_mfa.sql` — require AAL2 for
     staff accounts with a verified TOTP factor (the mandatory-MFA migration enforces verified enrollment for every staff role).
   * `supabase/migrations/20261223043328_index_uncovered_foreign_keys.sql` — supporting FK indexes.
   * `supabase/migrations/20261223043400_support_dashboard_and_product_access.sql` — manager-only
     dashboard/product access and a label-only product lookup for review moderation.
   * `supabase/migrations/20261223050000_enforce_mfa_and_narrow_guest_rpcs.sql` — mandatory TOTP +
     AAL2 for every staff role, authenticated-role revocation from guest RPCs, forced RLS on the
     private rate-limit table, and calendar-independent order references.
   * All remaining files in `supabase/migrations/` are applied **in filename order** after the core
     migrations above (`20261225090000` onward): storefront ops expansion, landing-page controls,
     variants, price tiers, bundles and the unified stock engine, serial-unit registry, POS shifts,
     purchase orders and landed cost, credit notes and stamp duty, delivery/search analytics,
     photo-review upload tickets, Q&A lookup, newsletter campaigns and double opt-in, Meta CAPI and
     marketing settings, client error logs, backup export RPCs, catalog bulk/CSV operations, saved
     carts, trade-in requests, in-store service add-ons, prebuilt upgrade options and financing
     details. Run `npm run deploy:backend` to apply them to a hosted project from one command.
   * `supabase/seed.sql` *(optional, recommended for a first deploy)* — the NEFPIXEL catalog (1,078
     products, 17 categories, 100 brands — including ASUS, MSI, AMD, Intel, Acer, Lenovo, HP, Dell,
     Apple, Gigabyte, ASRock, Sapphire, Palit, Zotac, PNY, PowerColor, Inno3D, Colorful, Galax,
     Manli, Corsair, Kingston, Crucial, Lexar, Samsung, Western Digital, Seagate, SanDisk, Toshiba,
     Kioxia, ADATA, G.Skill, Patriot, TeamGroup, Logitech, Razer, HyperX, SteelSeries, Redragon,
     Attack Shark, Aula, Ajazz, Keychron, Royal Kludge, A4Tech, AOC, BenQ, Philips, ViewSonic, LG,
     Xiaomi, Honor, Huawei, DeepCool, Arctic, Thermalright, Cooler Master, Thermaltake, Seasonic,
     Be Quiet!, FSP, Antec, Xigmatek, Cougar, Aerocool, Gamdias, Montech, Noctua, ID-Cooling,
     Tenda, Mercusys, D-Link, Netis, Edifier, Marvo, Kisonli, Somic, Genius, APC, Eaton, CyberPower,
     Tecnoware, Ugreen, Anker, Baseus, Orico, Boya and more),
     delivery network (69 wilayas, 1,541 municipalities), store settings, hero slides, 5 legal
     pages, 5 buying guides, promo codes (`WELCOME5`, `FROST25`), 12 demo customers, 20 demo orders,
     reviews and newsletter subscribers. Skip it if you want to start from an empty store and build
     the catalog from the admin UI.
3. **Create `.env.local`** from `.env.example` and fill in:

   ```ini
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_ANON_PUBLIC_KEY
   SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY   # server-side only, never prefix with VITE_
   ```

4. **Create the first owner account:**

   ```bash
   npm run setup:admin -- --email owner@yourstore.dz --password "A-Unique-Passphrase-2026!" --name "Store Owner"
   ```

   The script creates (or finds) the Auth user through the Admin API with the
   `app_metadata.nefpixel_role` marker and upserts its `profiles` row with the requested role.
   After that, the owner creates and manages every other staff account from **Staff** in the
   operations system (see the hosted notes below). Passwords must be 14–128 characters with mixed case, a digit and a symbol. Public
   sign-up must stay disabled: customers order as guests and never get an account.

5. **Deploy the `staff-admin` Edge Function** (owner-only staff management):

   ```bash
   SUPABASE_ACCESS_TOKEN=... npx supabase functions deploy staff-admin --project-ref YOUR_REF
   ```

   The function verifies the caller JWT with GoTrue, requires an active `owner` profile and uses
   the auto-injected `SUPABASE_SERVICE_ROLE_KEY` to create/update/delete auth users. The service
   role key never reaches the browser.

6. **Run or deploy:**
   * `npm run dev` — when `.env.local` points to a hosted URL, `npm run dev` skips the local
     runtime and Vite talks to your hosted project.
   * `npm run build` → deploy `dist/` to any static host (Netlify, Vercel, Cloudflare Pages, Nginx,
     Supabase Storage + CDN…). Configure a SPA fallback rewrite of all paths to `/index.html` so
     `/admin/*` deep links work.
   * In **Authentication → URL Configuration**, set your site URL. Public sign-up is not needed
     for staff; customers check out as guests.

### Hosted Supabase project

The production database is the hosted Supabase project `zclwdwelaoyzkmdrsygk` (region `eu-west-3`,
Postgres 17). When `.env.local` points to it, `npm run dev` talks to that project directly.

* Schema migrations, the seed catalog and content are applied (1,078 products with per-product
  WebP images, 17 categories, 100 brands, 69 wilayas, 1,541 municipalities, 5 legal pages, 5 buying
  guides, 20 demo orders, 12 customers, 12 reviews, 2
  promo codes, 3 hero slides, 7 subscribers, `private` rate-limit/validation helpers, deferred
  staff-signup guard, idempotent `place_order` and a customer-safe tracking timeline).
* The `staff-admin` Edge Function is deployed and the `media` storage bucket exists (public read,
  manager-only writes, 2 MB limit, WebP/PNG/JPEG/AVIF only).
* Three staff accounts exist: `admin@nefpixel.dz` (owner), `manager@nefpixel.dz` (manager),
  `support@nefpixel.dz` (support). Their passwords were rotated to unique strong values (they no
  longer match the local demo passwords above) and each carries `app_metadata.nefpixel_role`.
  Only the owner can create, reset, disable or delete staff accounts, from **Staff** in the admin
  shell. The sign-in screen forces every staff member to enroll a TOTP authenticator before any
  staff profile or privileged data is loaded; every subsequent sign-in and database role check
  requires a verified TOTP factor and AAL2.
* Hosted Auth settings: public sign-up **disabled**, anonymous/phone providers off, JWT expiry 1h,
  refresh-token rotation on. Staff passwords are 14–128 characters with mixed case/digit/symbol
  rules in staff provisioning. Leaked-password protection (HaveIBeenPwned) requires Supabase Pro+.
  The hardening, support-permissions and mandatory-MFA migrations are applied on the hosted database
  (`landing_config`, `order_items.serials`, `tax_enabled`, `rma_requests`,
  `price_alerts`, strict `get_dashboard_metrics` grants were verified live via PostgREST).
* **SQL migrations and Edge Functions** (`staff-admin`, `newsletter-send`, `capi-events`): all
  migrations in `supabase/migrations/` and the Edge Functions are applied on the hosted project
  (`npm run deploy:backend` or the SQL Editor keeps it up to date). The frontend tolerates missing
  optional columns by falling back to base behaviour until SQL is applied. Every staff member must
  enrol a verified TOTP authenticator (the sign-in screen walks them through QR enrollment on first
  login and elevates to AAL2 via a 6-digit code challenge). The **owner** account can additionally
  enable an **owner-only temporary 2FA skip** on the MFA screen (`set_owner_mfa_skip`): off by default,
  server-enforced owner role check, clamped to 1–24 hours, audit-logged in `admin_audit_log`, and
  shown with a countdown banner and **End 2FA skip & sign out** button. Manager, admin and support
  accounts never bypass TOTP/AAL2.
* **Live production site:** https://nefpixel.vercel.app (Vercel project
  `wanis743s-projects/nefpixel`). Git integration (`Wanis743/Nefpixel`, branch `main`) auto-deploys
  production on push. Preview builds refuse to connect to the production Supabase database. `.vercelignore` keeps `.env.local`,
  `supabase/`, `scripts/`, `server/` and local data out of uploads. Use git push (not `vercel deploy`
  CLI, which fails with `fetch failed` on large asset trees). Supabase Auth `site_url` / redirect
  allow-list point to this domain.
* `npm run build` outputs `dist/`, which can be deployed to any static host
  with an SPA fallback. Security headers/CSP are provided in `public/_headers` (Netlify/Cloudflare
  Pages) and `vercel.json` (Vercel).
* To go back to the offline local runtime, remove or rename `.env.local` and run `npm run dev`.
* Never commit Supabase personal access tokens (`sbp_...`) or service-role keys; keep them in
  environment variables or GitHub Actions secrets only.

### Notes for hosted Supabase

* **Account model (guest-only):** shoppers never create an account. Checkout is guest-only and
  writes only to `customers` / `orders`; order tracking uses the order number and phone. Staff
  accounts (`owner` / `admin` / `manager` / `support`) are created by the owner in **Staff**
  (through the `staff-admin` Edge Function) or bootstrapped with `setup:admin`. The hardening
  migration adds a deferred `AFTER INSERT` constraint trigger on `auth.users` that rejects any
  user without a service-role `app_metadata.nefpixel_role` marker, removes the `customer` role,
  and makes `profiles` staff-only. Local runtime also returns `403` for `/auth/v1/signup` and
  emulates the `staff-admin` function and the `media` storage endpoints.
* **Security model:** the anon key is public by design. Row Level Security is enabled on every
  table; `anon` gets read-only access to active catalog data, approved reviews, active
  wilayas/cities and public store settings, with column-level grants hiding `cost_price`,
  low-stock thresholds and review moderation metadata. All writes go through validated
  `SECURITY DEFINER` RPCs with `search_path = ''`; prices, stock, promo codes, delivery fees and
  staff roles are enforced server-side. See [`SECURITY.md`](SECURITY.md) for the full threat model.
* **Roles:** `owner` > `admin` > `manager` > `support`. Staff permissions are enforced in the UI
  (`RequireStaff`, `RoleGate`, sidebar filtering), in the database (`is_staff()`, `is_manager()`,
  `is_admin()`, `is_owner()`) and in the `staff-admin` Edge Function. **Only the owner can manage
  staff accounts** (create, role, active/disabled, password reset, delete); nobody can demote or
  deactivate themselves, and the last active owner is protected.
* **Abuse controls:** DB-level rate limits per IP and per IP+phone for orders, tracking, promo
  validation, newsletter and reviews; bounded payloads/quantities; generic promo failures;
  idempotency keys for checkout retries; random non-sequential order references; order tracking
  returns only customer-facing event notes and never the full address, customer name or internal
  notes. Media uploads are re-encoded to WebP client-side and the bucket only accepts image MIME
  types up to 2 MB from active managers.
* **Staff sign-in:** `/admin/login` is a single quiet card (no marketing panel), staff-only, with
  no sign-up link, generic errors, Caps Lock warning, password visibility, mandatory TOTP
  enrollment on first access and a TOTP challenge at every subsequent sign-in (AAL2), auto-lock
  after 20 minutes of inactivity and cached admin data cleared on sign-out. Local runtime locks an
  account/IP after 5 failed password attempts for 15 minutes;
  hosted Supabase Auth applies its own IP rate limits.
* **Loading states:** storefront and admin use layout-matched skeleton placeholders (hero, tiles,
  product cards, KPI strip, charts, tables, forms, drawers) instead of spinners.
* **Payments:** no payment gateway is integrated. COD, CIB, Edahabia and bank transfer are
  switches in **Settings → Payment methods**. Online methods create an *unpaid* order and the
  team confirms payment manually from the order drawer (Unpaid → Paid → Refunded).
* **Images are WebP everywhere.** Every picture shipped with the site is WebP: the 1,078
  transparent-background product photos at `/p/<product-id>.webp` (up to 900 px, WebP quality 86
  with alpha, small sources never upscaled; `public/p/`), the 18 category tiles (`/0.webp`–`/17.webp`),
  the hero banner (`/banner.webp`) and the favicons (`/favicon.webp`, `/favicon-180.webp`, with the
  vector `favicon.svg` kept for browsers that prefer it). Product photos are encoded with
  `npm run images` (Bing Images transparent filter + cut-out, report in
  `scripts/data/image-report.json`); `npm run images -- --requality` re-downloads every recorded
  source and re-encodes it with the high-fidelity profile (`--size=900 --quality=86
  --alpha-quality=90`, add `--dry-run` to preview) while keeping the existing file when a source
  is unreachable. In the admin catalog (products, gallery, categories, brand logos, hero banners
  and store logo) you can drop any PNG, JPG, WebP or AVIF file: the browser trims plain
  white/transparent borders for product shots, resizes (product 1000 px, banner 1920 px, logo
  640 px), encodes it to WebP at near-lossless quality (0.94 / 0.92 / 0.95, see the before/after
  size readout) and uploads it to the public `media` bucket under `products/`, `categories/`,
  `brands/`, `hero/` or `store/`. Pasted HTTPS URLs still work. Storefront image and link URLs
  are validated to `http(s)` or local paths.
* **Auth email confirmation:** `setup:admin` creates users with `email_confirm: true`, so the
  owner can sign in immediately.

---

## 4. What is in the system

### 4.1 Storefront (`/`)

* Trilingual **EN / FR / AR** with RTL support. **English is the default** for first-time visitors
  (configurable in Settings → Default storefront language); an explicit choice persists in
  `localStorage`. Cart, wishlist, compare list, recently viewed items and delivery address also
  persist locally and are sanitised against live data.
* **Homepage** assembled from the database: announcement bar, hero carousel (`hero_slides` +
  product), category tiles (featured categories), the rebuilt catalog, brand strip, recently
  viewed, buying guides (`buying_guides` table) and custom-PC builder entry point.
* **Rebuilt catalog:** sidebar filters (category list with counts, brand select with counts, price
  range, use case, customer rating, in-stock switch), 7 sort modes, active-filter chips, result
  counter, richer product cards (discount/new badges, rating, low-stock hint) and “Show more”
  pagination. Filters collapse into a toggle on mobile.
* **Product panel:** localized description and specs, main photo + gallery thumbnails, stock
  status with low-stock hint, warranty/SKU, live delivery fee for the selected wilaya, approved
  customer reviews with rating summary, review submission (moderated before publication) and
  related products.
* **Custom PC builder:** 8 component slots (CPU, motherboard, RAM, storage, PSU, case, cooling,
  GPU) with basic compatibility checks (AM5 socket, cooler warning) and out-of-stock detection.
* **Cart, wishlist, compare, recently viewed** panels; compare includes a spec table.
* **Checkout (guest only):** no account is created or required. Wilaya/municipality from the
  database, home delivery or relay pickup (only where the wilaya supports it), server-validated
  promo code, payment method chosen from the enabled methods, live summary, idempotent order
  placement through the `place_order` RPC and a receipt with the order number. Phone numbers are
  normalised to one canonical local format.
* **Real order tracking** at `/track` (also reachable from the header, footer and the receipt,
  which prefill the last order saved on the device): order number + phone, 5-step progress
  stepper with dates, estimated delivery window from the wilaya, carrier + tracking number (with
  copy button), payment summary, items and totals, customer-facing timeline, help contacts and
  auto-refresh every 35 seconds. The public RPC never returns the full address, customer name or
  internal staff notes.
* **Legal pages** at `/legal/<slug>` (privacy, terms, shipping, returns, cookies by default):
  rendered in the storefront design language from the `legal_pages` table, with a sticky page
  switcher, a safe markdown renderer and the company identity block (legal name, address, email,
  phone, RC, NIF, AI, support hours) taken from Settings. Links are generated in the footer.
* **Newsletter** sign-up in the footer (`subscribe_newsletter` RPC, case-insensitive uniqueness,
  rate-limited).
* **Delivery, support and order-tracking panels**; contact channels, payment methods and legal line
  come from settings. External links and image URLs are validated before rendering.

### 4.2 Operations system (`/admin`)

**Languages.** The workspace is trilingual — English (default), French and Arabic (RTL) — covering
every page, drawer, confirm dialog, toast, validation message, status badge, CSV header and the
printed invoice (which opens with the matching `lang` / `dir`). Staff switch language from the
select in the top bar or from the three-button switch on the sign-in card; the choice is stored per
device in `localStorage` (`np-admin-lang`) and is independent from the storefront language
(`np-lang`). Arabic switches the whole workspace to right-to-left (sidebar, top bar, tables,
drawers, off-canvas menu) with a self-hosted Noto Sans Arabic fallback and zero letter-spacing;
numbers, dates and currency follow the active locale (`en-GB` / `fr-DZ` / `ar-DZ`).

| Page | What it does |
| --- | --- |
| **Dashboard** | Net revenue, net orders, AOV, new customers with period deltas; pulse cards; revenue trend & status charts; top products, top customers, low-stock list; revenue by wilaya; recent orders. **Plus courier/COD & search intelligence**: delivery success %, return %, confirmation %, average shipping-to-delivery days, unremitted COD value, breakdowns by carrier and wilaya, and top zero-result shopper searches. Ranges 7 / 30 / 90 days. |
| **Orders** | Filter by status / payment / search, pagination, CSV export, bulk actions; order drawer with customer, delivery, variant labels, totals (incl. stamp duty and refunded amounts), carrier + tracking number, customer-facing notes, status timeline, printable Facture/Devis/Reçu, and **Refunds & credit notes (Avoir)** — partial or full numbered `AV-` credit notes with tax split, optional stock restock, and reprintable Avoir documents. Cancel/return restores exact variant/component stock once. |
| **CRM** | Customers with lifetime value, order counts and last order (from `customer_stats`); 360° drawer with lifecycle status, tags, internal notes, interaction log, order history; add/edit customer. |
| **Catalog** | Products, categories and brands tabs; **variants** (label, options JSON, SKU, barcode, GTIN, price, compare-at, cost, stock, image, active toggle), **quantity price tiers** (B2B/bulk thresholds) and **bundle/kit builder** (component picker with live kit-availability derivation); GTIN/EAN, barcode and MPN fields; **bulk tools** (select rows or all filtered, bulk status/category/featured, percentage or fixed price changes, bulk stock adjustments with ledger entries, CSV export of filtered/selected rows, and **CSV import** with template download, client preview and per-row atomic server commit reporting); | search + category/brand/status/stock filters + 6 sort modes; create/edit/duplicate (as draft)/delete with validation, English-first localized fields, specs, use cases, featured/new flags, opening stock. **Image uploads** (main photo, gallery up to 6, category tile, brand logo) are trimmed/resized and converted to WebP automatically, then stored in the `media` bucket. Storefront paginates 24 cards at a time and uses Lenis smooth scrolling (disabled for `prefers-reduced-motion`). |
| **Inventory** | **Stock & ledger** tab (stock levels, value KPIs, reason-coded adjustments, movement ledger) and **Serial numbers (warranty units)** tab — receive serials into stock (optionally incrementing stock and syncing variant stock), track unit lifecycle (`in_stock` → `sold` → `in_rma` / `returned` / `scrapped`), search by serial/SKU/phone, and see linked orders, RMA references and warranty expiry dates. |
| **Point of sale (POS)** | Counter register (`/admin/pos`, staff + manager access): barcode/SKU/name scan box (Enter adds exact matches, variant picker for option-tracked items), cart with quantity controls, walk-in or named customer, cash / CIB / Edahabia / bank transfer payment, discount, cash tendered & change calculator, **80 mm thermal receipt** (and A4 receipt fallback), and **cash-drawer shift reconciliation** (opening float, expected cash by tender type, counted cash, variance on close). |
| **Promotions** | Percent or fixed-amount codes, scope (entire catalog / category / product), minimum order, usage limits, start/end dates, status; redemption and discount-given KPIs. Codes are re-validated server-side at checkout. |
| **Delivery** | 69 wilayas with home fee, relay availability/fee, delivery days, active flag and municipality management (add/delete). |
| **Storefront content** | Three tabs: **Hero slides** (featured product, eyebrow, theme, uploaded banner, order, visibility), **Legal pages** (slug, localized title/summary/body with lightweight markdown, order, published flag, delete) and **Buying guides** (localized title/text, linked category, order, visibility). |
| **Reviews** | Moderation queue (pending / approved / rejected / all), approve/reject/delete, photo-review thumbnails (shopper photos uploaded via server-issued one-time tickets into `reviews/`); only approved reviews are public. |
| **Newsletter** | Three tabs: **Subscribers** (confirmed/unconfirmed badges, copy confirm link for unconfirmed sign-ups, status filters, unsubscribe/resubscribe, CSV export), **Campaigns** (create/edit localized FR/EN/AR subjects & bodies, CTA label/URL, audience segment by language and sign-up source, live recipient count, HTML preview, save draft / schedule / send now / cancel / continue sending, per-campaign deliveries table, pump worker button), and **Email settings & outbox** (Resend API key saved server-side into `private.newsletter_config` and never returned to browser, sender address/name, reply-to, public site origin, live vs log mode, double opt-in toggle, test email, and rendered HTML email outbox preview). |
| **Settings** | Tabs: **Store identity**, **Legal & company details**, **Delivery, pickup & payments** (including **stamp duty / timbre fiscal** toggle, minimum threshold, rate % or fixed amount, cap — cash/COD only), **Landing page** product tabs, **Marketing & tracking** (Meta Pixel ID, Meta Conversions API toggle + secret CAPI token saved in `private.integration_secrets`, test CAPI event + last server event status, GA4 ID, Google Ads ID & conversion label, TikTok Pixel ID, Snapchat Pixel ID — loaded on storefront only, never on `/admin`), and **System & backups** (PostgreSQL/schema feature health, email log/live mode, cron schedule flag, last recorded DB backup details, and deduplicated redacted **client browser error log** with stack trace viewer & resolve action). |
| **Staff** (owner only) | Staff accounts created and managed by the owner: KPI strip, role guide, search/status filters, create account drawer (name, email, role, generated 18-character password with copy), inline role/active editing, password reset (revokes sessions), delete. Backed by the `staff-admin` Edge Function. |

#### Operations UI rules

The back office follows a deliberately restrained visual system so it does not drift into generic
"cookie-cutter admin template" styling. Keep these rules when adding pages:

* **Colour carries meaning only.** Surfaces are white / `#f6f6f8`, text is ink `#101014`, and the
  single brand accent (`#ee2367`) is reserved for active navigation, focus, links and the primary
  chart series. Green, amber and red are used for status only — no decorative rainbow tiles, no
  violet/blue "dashboard" accents, no gradients or glows.
* **Numbers over decoration.** KPI metrics live in one hairline-divided strip with sentence-case
  labels and tabular numerals. No icons inside metric cards, no pastel icon squares, no gradient
  fills, no drop shadows on cards.
* **Quiet components.** Cards use 14px radii and 1px borders, buttons 9px radii, status tags 6px
  radii (no pill badges), filters are tab or segmented controls, and headings do not carry
  decorative icons. Motion is limited to short colour/border transitions; charts render without
  draw-in animation.
* **Charts that read.** One flat line/area for revenue, a sorted horizontal bar list for orders by
  status (instead of a multi-slice donut), single-colour bars for wilaya revenue and sign-ups.
* **Staff sign-in** is one quiet card on a light grey page: logo + “Staff”, a short heading, email,
  password and a single ink button — no marketing panel, hero copy, chips or icon tiles.
* **Account** (topbar) requires the current password to change a password, signs out other
  sessions after a password change, and displays authenticator status. Staff cannot remove their
  own required TOTP factor from the UI; account recovery must be coordinated with the project owner.
* **Multilingual copy.** English source strings are the keys. Wrap new copy in `t("…")` from
  `src/features/admin/i18n.tsx` (`{name}` placeholders filled from the second argument; use
  `tPlural()` for counts), then add the French and Arabic entries to
  `src/features/admin/locale/fr.ts` and `ar.ts` — a missing entry falls back to English rather than
  a raw key. Use `adminLang()` / `adminLocale()` for numbers, dates, money and `timeAgo`, and
  `adminDir()` when generating markup outside React (e.g. the invoice). Status/role/option label
  maps in `status.ts` are wrapped in `labelMap()` so they translate at read time. Static module-level
  arrays keep plain English labels and are translated where they render (`t(item.label)`).
  CSS uses logical properties (`inset-inline-start`, `margin-inline-end`, `text-align: start`) so
  RTL works without extra rules; directional icons get `className="adm-flip-rtl"`.

The storefront landing page keeps its original NEFPIXEL design language and is intentionally not
affected by these admin-only rules (`src/features/admin/`).


### 4.3 Order lifecycle

`pending → confirmed → processing → shipped → delivered`

* Cancel is allowed from `pending`, `confirmed` and `processing`.
* `shipped → returned` and `delivered → returned` are allowed; cancel/return restore stock and
  record an inventory movement.
* Terminal states (`delivered`, `cancelled`, `returned`) cannot be reopened; cancelled/returned
  orders cannot be marked paid.
* Order numbers use `NP-####-XXXXXXXXXX` (a random numeric segment plus 40 random bits; no calendar-derived prefix).
* Each status change records an internal `note` (staff timeline) and a customer-facing
  `customer_note` (tracking page). Shipped/delivered orders stamp `shipped_at` / `delivered_at`;
  carrier and tracking number are saved from the order drawer and shown on `/track`.
* Cancel/return restore stock and record an inventory movement; the tracking page shows a
  terminal banner for cancelled/returned orders.

---

## 5. Commerce, merchandising & marketing modules

### Catalog, merchandising & conversion
* **Variants, quantity tiers and bundles** — `product_variants`, `product_price_tiers`, `product_bundle_items`.
  Variant lines use cart key `productId__variantId` (persisted in `np-cart`), snapshot `variant_id`, `variant_label`
  and variant SKU onto `order_items`, and deduct/restore **exact variant stock atomically** (parent product stock
  is kept in sync as the sum of active variant stock). Bundle stock is derived from component stock
  (`min(floor(component_stock / qty_needed))`); ordering a kit deducts every component inside one database
  transaction and cancellation/return restores all components once (`restocked_qty` tracking prevents double restore).
  Quantity tiers apply automatically above `min_qty`; variant tier prices scale proportionally to the base tier ratio
  (identical formula in `private.tier_unit_price` and `src/lib/pricing.ts`).
* **Spec-facet filters** — socket (AM4/AM5/LGA1700/LGA1851…), RAM generation (DDR4/DDR5), VRAM, PSU wattage, capacity
  and monitor refresh rate, computed with live counts (`src/lib/specFacets.ts`) and persisted in URL query parameters
  (`?socket=AM5&w=750,850`) alongside category/brand/price filters.
* **Fuzzy multilingual search** (`src/lib/search.ts`) — NFD accent/diacritic folding, French ligature and Arabic
  letter folding, curated PC-hardware synonyms (`cgv` ↔ `gpu`/`geforce`, `proc` ↔ `cpu`/`processeur`, `carte mère` ↔
  `motherboard`, etc.), bounded edit-distance typo tolerance for 3+ character tokens, keyboard-navigable header
  autocomplete (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`), and debounced search analytics logging including
  zero-result queries for admin demand insights.
* **Photo reviews & Q&A answer notifications** — shoppers attach up to 4 photos (resized to WebP ≤ 2 MB client-side)
  using server-minted **one-time upload tickets** (`request_review_upload_tickets` -> `consume_upload_ticket`), so
  anonymous users can never overwrite existing media objects and `submit_review` rejects external image hosts.
  Asking a question stores its id in `np-qa-asked`; an on-site watcher polls `get_questions_by_ids` and shows a toast
  when staff answers it, and shoppers can also look up all their questions/answers by Algerian phone number
  (`/product/:slug` Q&A section). Phone numbers and author names are never returned by `get_questions_by_ids`.
* **Serial warranty lookup & Avoir downloads on `/track`** — shoppers can check warranty status (`active`, `expired`,
  `in_rma`) and RMA reference/status by serial number + purchase phone (`lookup_serial_warranty` — phone mismatch
  returns a generic error without leaking customer identity), and fetch any issued credit notes
  (`get_guest_credit_notes`) to print them.
* **Cart cross-sell, tier hints and variant-aware share/save links** — cart drawer suggests complementary in-stock
  items, shows next quantity-tier upsell hints, and `/build?cart=uuid.variantUuid.qty,uuid2.qty` links preserve variants
  alongside legacy `uuid.qty` links; saved carts in the database also store `variant_id`.

### International SEO & ad tracking
* **Canonical language URLs**: unprefixed URLs (`/`, `/product/...`, `/c/...`) render **English**; `/fr/...` renders
  French (`lang="fr" dir="ltr"`); `/ar/...` renders Arabic (`lang="ar" dir="rtl"`). `/en/...` redirects to unprefixed.
  Language is derived from the URL path, so `canonical`, `hreflang` (`en`, `fr`, `ar`, `x-default`) and the rendered
  page always agree.
* **Server-side rendered pages**:
  * `api/catalog-page.ts` renders SSR HTML + `CollectionPage`/`ItemList`/`BreadcrumbList` JSON-LD for `/c/:slug`,
    `/brand/:slug`, `/fr`, `/ar` (plus `/fr/c/:slug` etc.), with hreflang links and canonical URLs.
  * `api/product-page.ts` now renders SSR body HTML, localized canonicals/hreflang, `gtin8/12/13/14`, `mpn`,
    `PreOrder` availability and `AggregateOffer` offers for multi-variant products (`/fr/product/:slug`, `/ar/product/:slug` too).
  * `api/guide-page.ts` supports `?lang=fr|ar` with SSR body, localized JSON-LD `inLanguage` and hreflang.
  * `/sitemap.xml` (`api/sitemap.ts`) includes category pages, brand pages and FR/AR alternates via `xhtml:link`.
  * **Google Merchant Center RSS feed** at `/google-merchant.xml` (or `/google-feed.xml`, `api/google-feed.ts`) with GTIN/MPN/brand/availability and variant `item_group_id` rows — plus the existing Meta CSV feed `/meta-catalog.csv`.
* **Multi-pixel + Meta Conversions API** — `src/lib/metaPixel.ts` fans out `PageView`, `ViewContent`, `AddToCart`,
  `InitiateCheckout`, `Lead` and `Purchase` to Meta Pixel, TikTok Pixel, Google Analytics 4, Google Ads and Snapchat
  Pixel (only IDs entered in **Settings → Marketing & tracking** are loaded, and never on `/admin` paths). Meta CAPI
  mirroring to the `capi-events` Edge Function uses the **same `event_id`** for browser/server deduplication; guest
  checkout passes `_fbp`/`_fbc` cookies only after the database supports them. PostgreSQL also fires an
  optional best-effort `pg_net` Purchase webhook to `capi-events` (authenticated by `x-internal-secret`) so server
  attribution survives ad blockers once `meta_capi_enabled` and a CAPI token are set.

### Newsletter campaigns & email delivery
* Edge Function `newsletter-send` (`supabase/functions/newsletter-send/index.ts`, shared core
  `supabase/functions/_shared/emailCore.mjs` also used by the local runtime):
  * Sends via **Resend API** when `enabled` is true and a Resend key is saved; otherwise runs in safe **log mode**
    and stores rendered HTML in the email outbox for admin inspection without external delivery.
  * **Double opt-in**: new subscribers get a tokenised `/newsletter-confirm?token=...` link (auto-sent via `pg_net`
    to the Edge Function when `pg_net` is available; admins can also copy confirm links or prepare confirmation sends).
  * Only `status = 'subscribed'` and `confirmed` subscribers receive campaigns; unsubscribed and unconfirmed
    addresses are excluded at SQL queue time and per-recipient unsubscribe links use secure tokens.
  * Background worker modes (`batch` for a specific campaign, `auto` for scheduled/due campaigns + retry pump),
    concurrency-safe batch claiming (`FOR UPDATE SKIP LOCKED`), per-recipient retries up to 3 attempts, and
    auto-completion of campaign status. Optional `pg_cron` job (`nefpixel-newsletter-pump`, every 2 minutes)
    schedules itself when `pg_cron` + `pg_net` extensions are present; staff can also pump batches directly from
    the **Newsletter → Campaigns** tab using their manager JWT.
  * **Out of scope by design**: online payment gateways, courier API integrations, transactional
    order emails/SMS and automated abandoned-cart recovery are intentionally not enabled.

### Purchasing, counter sales, finance & accounting
* **Serial-unit lifecycle** — `serial_units` enforces unique case-normalized serial numbers across the store,
  ties sold units to `order_id`/`order_item_id`/customer phone and computes `warranty_expires_at`; RMA requests flip
  linked serials to `in_rma` with `rma_id` linkage. Receiving serials in Inventory can increment product or variant stock.
* **Purchase orders & landed cost** — `purchase_orders` and `purchase_order_items` (manager-only) support DZD/USD/EUR
  currencies with exchange rates, proportional shipping + customs/transit cost allocation into DZD landed unit costs,
  partial receiving (`ordered` → `partially_received` → `received`), **last landed cost** or **weighted average cost**
  updates, `product_cost_history` audit rows, serial capture on receipt, supplier invoice reference entry
  (`match_status`: `missing_invoice` / `matched`), and printable supplier POs.
* **Credit notes (Avoir) & partial refunds** — `credit_notes` with sequential `AV-YYYY-NNNNN` numbers. Issuing a
  credit note (`admin_create_credit_note`) records refunded TTC (plus proportional HT/tax and stamp-duty portions),
  optionally restocks specific quantities via inventory ledger entries, updates `orders.refunded_amount`, transitions
  `payment_status` to `refunded` only when fully refunded, and produces a printable A4/RTL `Avoir` document.
* **Stamp duty (timbre fiscal)** — `private.timbre_for` and `timbreFor` apply a configurable duty (fixed or % capped)
  to COD/cash orders above a minimum total; amount is snapshotted on `orders.timbre_amount` and printed on Facture,
  Reçu, 80 mm thermal receipts and Avoirs. CIB/Edahabia/bank transfer orders are exempt.
* **Accounting export** (`admin_accounting_export`, **Finance** page card) — generates period CSVs for an external
  accountant: sales journal (HT, TVA, TTC), Avoir credit notes, expenses, and a VAT/G50 preparation summary.

### Reliability, backups, monitoring & tests

| Script / workflow | What it does |
| --- | --- |
| `npm run test:unit` (`vitest`) | Unit tests across `tests/unit/` covering tier/variant/bundle pricing & timbre parity, barcode/label/proforma rendering and FPS/prebuilt helpers, fuzzy search, spec facets & power parsing, locale/browse/share URL round-trips and injection rejection, A4/Avoir/thermal document HTML escaping, security/URL validators, Product JSON-LD and backup digests. |
| `npm run test:db` | 357 PostgreSQL assertions in PGlite: RLS, column/table grants, staff-only signup guard, owner-only MFA skip clamp/role/audit isolation, variants/bundles stock deduction & idempotent restore, serial lifecycle & RMA linkage, POS shift math, PO partial receiving/landed costs/over-receipt protection, credit notes & timbre, analytics role gates, upload ticket one-time use & MIME/size checks, newsletter consent/retries/log mode, CAPI secret isolation, error redaction, bulk/CSV per-row atomicity, trade-ins & promo offers, service pricing, prebuilt upgrades, reservations, delivery details and backup export privileges. |
| `npm run test:e2e` (`puppeteer-core`) | 11 end-to-end browser flows (`tests/e2e/run.mjs`) against a fresh isolated local Supabase runtime and a freshly built SPA served over HTTP: home SEO head, `/fr` & `/ar` RTL/hreflang, category/brand landing routes + JSON-LD, typo autocomplete + keyboard navigation, variant checkout deducting real DB variant stock, newsletter double opt-in confirm page, `/track` variant items + Avoir tools, admin login + POS shift/scan/80 mm receipt/close, Catalog bulk/edit + Settings Marketing/System + Newsletter tabs, trade-in submission & offer promo generation, `/alerts` lookup, `/financement` proforma print, `/compare`, `/gallery`, barcode sticker labels and COD manifest printing. Accepts `--only <regex>` to filter scenarios; failure screenshots are saved to `.local-data/e2e-screenshots/`. |
| `.github/workflows/ci.yml` | Runs `typecheck` → `test:unit` → `test:db` → `build` → `test:e2e` on every push to `main` and pull request (Ubuntu runner Chrome via `PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome`). |
| `npm run backup` (`scripts/backup-db.mjs`) | Exports all `public.*` tables via service-role-only RPCs in true Kahn topological FK order, computes order-independent SHA-256 per-table digests, writes a compressed `.npbackup.jsonl.gz` + `.sha256` sidecar (optional GPG AES-256 with `BACKUP_GPG_PASSPHRASE`), **restores it into a fresh PGlite database running all migrations** and verifies row counts, content digests, reset identity sequences and FK referential integrity. Records success/failure in `private.backup_runs` (shown in Settings → System & backups). Local backups go to gitignored `.local-data/backups/` — **never commit backups (they contain customer PII)**. |
| `.github/workflows/backup.yml` | Daily 02:17 UTC + manual backup on GitHub's runners, uploads the verified archive as a private Actions artifact (30-day retention) and optionally syncs off-site to S3/Cloudflare R2 (`BACKUP_S3_*` vars/secrets). Needs GitHub secrets `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (already configured). |
| `npm run backup:verify` | Standalone restore-verification of the newest (or `--file <path>`) local backup archive. |
| `npm run uptime:check` & `.github/workflows/uptime.yml` | Every 15 minutes checks storefront HTML, `sitemap.xml`, an SSR product page + JSON-LD, Supabase REST `store_settings` and (non-fatal warning until deployed) `capi-events` health; sends Telegram alert (`TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`) on critical failure. |
| Error monitoring | `src/lib/errorReporter.ts` (global `error`/`unhandledrejection` + React `ErrorBoundary`) posts to `/api/client-error.ts` (`api/client-error.ts` → rate-limited `report_client_error` RPC). Messages/stacks are stripped of tokens/passwords, URL query strings and paths deduplicated by fingerprint; staff review/resolve them in Settings → System & backups. |
| Preview DB isolation | `vite.config.ts` fails a Vercel **Preview** build (`VERCEL_ENV=preview`) if `VITE_SUPABASE_URL` points to the production project `zclwdwelaoyzkmdrsygk.supabase.co`, unless `VITE_ALLOW_PROD_DB_ON_PREVIEW=true` is explicitly set. Run `node scripts/setup-staging-env.mjs --url https://<staging-ref>.supabase.co --anon <anon-key>` to point Vercel Preview env vars at a staging project without touching Production env vars. |

### Hosted backend deployment

```bash
# 1. Add a Supabase Personal Access Token (https://supabase.com/dashboard/account/tokens)
#    to .env.local (gitignored — never commit it):
#    SUPABASE_ACCESS_TOKEN=sbp_your_token_here

# 2. Apply hosted SQL migrations, reload the PostgREST schema cache, apply Auth password/JWT
#    settings, deploy the newsletter-send and capi-events Edge Functions, and run a verified
#    production backup:
npm run deploy:backend
```


### Trade-ins, bank financing & fulfillment services

These modules run on `20270102100000_credit_conso_enum.sql` and `20270102101000_tradeins_services_financing.sql` and are live on hosted Supabase. Online payment gateways, courier API integrations and automated customer messaging/recovery remain out of scope.

#### Storefront pages (also localized under `/fr` and `/ar`)
| Route | What it does |
| --- | --- |
| `/reprise` | **Trade-in portal**: shopper describes item (category, exact brand/model, condition grade, age, defects) and uploads up to 4 photos (WebP ≤2 MB via ticketed `tradein/` Storage paths); receives a `TRD-YYMMDD-XXXXXX` reference. Second box lets them track status and view/copy their single-use **buyback promo code** once a manager issues it (plus a manual WhatsApp link to discuss with staff). |
| `/financement` | **Crédit à la consommation simulator & bank proforma**: preloads a product (`?product=<slug>`) or custom catalog lines, chooses bank (`CPA`, `BDL`, `BEA`, `CNEP`…), down payment (0–40%), duration (6–36 months), indicative annual margin and insurance rates (`store_settings.finance_margin_percent` / `finance_insurance_percent`, editable in Settings → Delivery). Computes actuarial schedule with exact last-payment rounding and prints an A4 bank-ready **Proforma + amortization table + bank document checklist** (`src/lib/financeDoc.ts`, NIF/NIS/RC header). Linked from checkout for shoppers who prefer bank credit over COD. |
| `/alerts` | **On-site stock / price alert lookup** (`noindex`): shopper enters the phone number they used for restock or price-drop subscriptions (`restock_notifications` and `price_alerts`) and sees which products are **available now** or hit target price, with one-click add-to-cart — no SMS/email needed. |
| `/compare` | **Shareable product comparison URL** (`/compare?items=slug1,slug2,slug3`, `noindex` so combinations aren't crawled): side-by-side spec table via `compareRowsForProducts`, live search to add/remove up to 4 products, copy share link and printable comparison sheet. Existing compare drawer links into it. |
| `/gallery` | **Customer PC builds gallery** (indexable, linked in sitemap and footer): displays approved reviews that staff feature via the **Gallery** toggle in Reviews and that include photos, with linked component cards and add-to-cart. A `CustomerBuildsStrip` also appears on Home when at least one featured build exists. |

#### Product and cart options
* **Condition grading** (`products.condition_grade`: `new` / `open_box` / `refurbished` / `used`): editable in Catalog → Edit and shown as a badge on product pages with warranty months. Existing products default to `new` (unchanged).
* **Prebuilt PC upgrade configurator** (`product_upgrade_options`): staff/managers add per-product upgrade rows in Catalog → Edit (`PrebuiltUpgradesEditor`) with slot label (RAM, SSD…), label, `price_delta` and an optional linked component product. On a prebuilt product page shoppers select at most one option per slot; unit price shown includes deltas; cart lines encode `productId__u_<optionIds>` (`splitCartLineKey` in `src/lib/prebuilt.ts`) and checkout sends `upgrade_option_ids` so **the server recomputes `price_delta` from `product_upgrade_options`** (never trusting client amounts), snapshots `selected_upgrades` (with component SKU for assembly picklist) and appends the summary onto `variant_label` (so invoices, `/track`, admin drawers and PDFs show it automatically).
* **Paid in-store services ("Prestations")**: `service_catalog` seeded with PC assembly (2,500 DA), Windows 11 + drivers (1,500 DA), BIOS update (1,000 DA), stress-test report (1,000 DA) and extended warranty (5,000 DA) — editable in Settings → Delivery. Shoppers select optional services at checkout (also selectable on admin manual orders via ManualOrderForm). Server prices them from `service_catalog` into `order_service_lines` and `orders.services_total`, adds them to `orders.total` (and timbre base for COD) and appends them to printable A4/80 mm documents (`services_total` row in Facture / line items). Services never touch product stock.
* **COD delivery details for Algeria**: checkout and admin manual orders accept **landmark / point de repère**, preferred **delivery window** (`morning` / `afternoon` / `call_before`), **parcel count**, **fragile** flag and for COD the **"l'appoint" cash amount prepared by the customer** (`cash_tendered` — validated server-side on storefront orders to be ≥ order total; UI shows change due). Editable later in the Orders drawer (`OrderFulfillmentPanel`) with one-click **Copy courier text** (formatted WhatsApp-ready note for the driver).
* **Staff-only assembly photos** on orders (`orders.assembly_photos`): uploaded by staff into Storage `media` under `assembly/<order_id>/` (Storage policy requires `is_staff()` and `assembly` folder; local runtime matches) via `OrderFulfillmentPanel`. Never returned by `track_order` — hidden from public customer tracking.

#### Counter, labels and back-office tools
* **Offline bank financing tag (`credit_conso`)**: `payment_method` enum value `credit_conso` usable **only in admin/manual orders** (rejected by storefront `place_order`). Order drawer finance card (`admin_set_order_finance_details`, manager-only, audit-logged) sets payment method, bank and financing dossier reference.
* **Phone stock reservations**: "New reservation (hold stock)" button in Orders creates a `pending` hold order (`is_reservation = true`, `reservation_hours` 24/48/72) that **holds stock** and auto-expires via `reservation_expires_at` in `expire_stale_pending_orders_core` (normal pending orders keep `pending_order_expiry_hours`). Staff convert by clicking Confirm or release via Cancel. Reservation badge shown in the fulfillment panel.
* **Code 128B barcodes & printable labels** (`src/lib/barcode.ts` — canonical 107-pattern table verified against ISO spec and modulo-103 vectors, `src/lib/shippingLabels.ts` — pure HTML/CSS/SVG with restrictive CSP):
  * **10×15 cm parcel labels** (1 page per parcel, multi-parcel expands to `Colis 1/N`) with big COD amount, recipient/landmark, Code128 barcode of tracking or order number — printable per order from Orders drawer and in batch from **Delivery → Batch dispatch labels & COD manifest**.
  * **A4 landscape courier COD manifest** per carrier/status selection with barcodes, per-parcel COD, total parcels, total COD and **driver signature & stamp boxes**.
  * **Shelf barcode sticker printing** from Catalog bulk bar (A4 3×8 sticker grid, 63.5×38 mm labels, factory barcode preferred with SKU fallback) — complements POS barcode scanning.
* **Trade-ins admin page** (`/admin/trade-ins`, sidebar link): list/filter requests by status, view customer photos, open detail drawer. Staff update status/notes; managers set buyback offer in DZD and click **Save & generate promo code** -> inserts a **single-use `fixed` promotion** (`max_uses = 1`, `discount_value = offer_amount`, code `TRD-XXXXXXXX`, audit-logged in `admin_audit_log`) and links a manual WhatsApp message to send the customer.
* **Stock velocity stockout forecast** on Dashboard (`StockVelocityCard`, manager-only `get_stock_velocity_forecast`): predicts days of stock remaining and suggested reorder quantities from real confirmed/processing/shipped/delivered sales over 14/30/90 days vs horizon (+7/+14/+30 days).
* **Smarter PC Builder & Game FPS tab** (`BuildPanel.tsx` + `GameFpsTab.tsx`):
  * Socket (AM4/AM5/LGA…) and DDR generation cross-filtering per slot with auto-replacement of selections made incompatible (toggleable "Hide incompatible" checkbox), PSU headroom bar (estimated draw vs PSU watts), and **Budget auto-composer** ("Auto-composer" button builds a balanced CPU/GPU/RAM/PSU combination around target budget DZD).
  * **"Par jeu & FPS" tab**: shopper picks games (Valorant, CS2, Fortnite, GTA V, PUBG, Warzone, FC 26, Cyberpunk, GTA VI estimate), resolution (1080p/1440p/4K), target FPS and optional max budget; offline GPU/CPU performance scoring (`src/lib/fpsEstimator.ts`) estimates per-game FPS and proposes up to 3 balanced in-stock builds with **Customize parts** (loads into slots) and **Add full build** buttons.
* **Review helpfulness votes & filters**: `vote_review_helpful` (`👍 Utile`) deduplicates per hashed client IP (`private.review_helpful_votes` stores `md5(ip)`, no raw IP) and rate-limits per IP; product review list adds star filter, "With photos" filter and helpful/newest sort. `is_verified` (pre-existing "Achat vérifié" tag) and `helpful_count`/`featured_in_gallery` are granted `SELECT` to `anon`.

---

## 6. Project structure

```
supabase/
  migrations/20261221000000_nefpixel_core.sql   schema, RLS, triggers, views, RPCs
  migrations/20261222000000_nefpixel_security_hardening.sql   guest-only guard, rate limits, grants, idempotency
  migrations/20261223000000_nefpixel_expansion.sql            settings/legal/tracking/storage/staff
  migrations/20261223043123_restrict_inventory_reads_and_stock_writes.sql
  migrations/20261223043208_enforce_aal2_for_staff_with_mfa.sql
  migrations/20261223043328_index_uncovered_foreign_keys.sql
  migrations/20261223043400_support_dashboard_and_product_access.sql
  migrations/...                              further migrations applied in timestamp order
  functions/staff-admin/index.ts              owner-only staff management Edge Function
  functions/newsletter-send/index.ts          newsletter confirmation & campaign sender
  functions/capi-events/index.ts              Meta Conversions API server relay
  seed.sql                                    generated catalog & demo data
  local/auth_bootstrap.sql                    dev-only auth schema for the local runtime
server/
  local-supabase.mjs                          local Supabase-compatible runtime (PGlite + HTTP + storage + staff-admin emulation)
scripts/
  dev.mjs                                     local runtime + Vite (or hosted if .env.local)
  preview.mjs                                 local runtime + vite preview
  build-local.mjs                             typecheck + build against local runtime
  generate-seed.mjs                           regenerates supabase/seed.sql (+ sync-catalog.sql with --sync)
  catalog-brand-range.mjs                     extended brand assortment and category copy
  catalog-algeria.mjs                         Algeria best-seller catalog entries
  catalog-popular-brands.mjs                  popular component/peripheral brands (50 brands, 486 products)
  content-seed.mjs                            seeded legal pages + buying guides (EN/FR/AR)
  test-db.mjs                                 357 database/RLS/RPC assertions on in-memory PGlite
  deploy-backend.mjs                          hosted SQL, Edge Function, Auth settings & backup deploy (`npm run deploy:backend`)
  backup-db.mjs / verify-backup.mjs           logical backup + PGlite restore verification
  setup-admin.mjs                             hosted Supabase staff/owner bootstrap
  data/regions.json                           69 wilayas + 1,541 municipalities (source data)
src/
  lib/          supabase client, types, row mappers, storefront API, admin API, formatting
  components/   Logo, Toast, CategoryIcon, ErrorBoundary, SetupRequired
  features/storefront/   StorefrontContext, StorefrontShell, Header, Home, Footer, TrackPage, LegalPage, panels, parts
  features/admin/        AdminAuth, AdminLayout, ui, status, i18n, LanguageSwitch, locale/fr + ar, pages/*, admin.css
  index.css     original landing styles + storefront application layer
public/         category images, banner, favicon, p/ (per-product transparent photos)
```

### Database objects (high level)

* **Tables:** `profiles`, `categories`, `brands`, `products`, `product_reviews`, `wilayas`,
  `cities`, `customers`, `customer_interactions`, `promotions`, `store_settings`, `hero_slides`,
  `newsletter_subscribers`, `orders`, `order_items`, `order_events`, `inventory_movements`,
  `legal_pages`, `buying_guides`.
* **Views:** `customer_stats`, `product_sales_stats` (both `security_invoker`).
* **Key RPCs:** `validate_promotion`, `place_order`, `track_order`, `subscribe_newsletter`,
  `submit_review`, `get_bestseller_ids`, `get_dashboard_metrics`, `admin_update_order_status`,
  `admin_set_order_tracking`, `admin_update_payment_status`, `admin_adjust_stock`,
  `admin_set_staff_role`.
* **Triggers:** `updated_at` maintenance, profile creation on `auth.users` insert, opening-stock
  inventory movement on product insert.

The seed generator (`scripts/generate-seed.mjs`) creates deterministic UUIDs for demo rows and
reconciles the inventory ledger with product stock. `npm run catalog:sync` also writes
`supabase/sync-catalog.sql` (categories, brands, products keeping live stock, legal pages, buying
guides, new settings columns) for applying catalog/content updates to a hosted database.

---

## 7. Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the local runtime + Vite dev server (skips the runtime if `.env.local` targets a hosted project) |
| `npm run dev:supabase` | Vite only — expects `.env.local` to point at a running Supabase (hosted or local) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:unit` | Runs Vitest unit tests (`tests/unit/`) |
| `npm run test:db` | Runs 357 in-memory PostgreSQL assertions covering RLS, checkout, promo rules, stock, permissions, MFA assurance, staff access, tracking, trade-ins, services, serials, POS, finance and order lifecycle |
| `npm run test:e2e` | Runs 11 Puppeteer browser scenarios against an isolated local runtime |
| `npm run deploy:backend` | Applies SQL migrations to hosted Supabase, deploys Edge Functions, applies Auth settings and runs a verified backup (requires `SUPABASE_ACCESS_TOKEN`) |
| `npm run build` | Typecheck + production build (`dist/`) |
| `npm run build:local` | Typecheck + build with the local runtime credentials baked in |
| `npm run preview:local` | Serve the `build:local` output with the local runtime on port 4173 |
| `npm run seed:generate` | Regenerate `supabase/seed.sql` |
| `npm run setup:admin -- --email … --password … [--name …] [--role owner\|admin\|manager\|support]` | Create/update a hosted Supabase staff account |

Admin pages are lazy-loaded, so the storefront bundle does not include the dashboard charts.

---

## 8. Verification

Run the checks locally with:

```bash
npm run check       # typecheck + unit tests + production build + database assertions
npm run test:e2e    # browser scenarios against an isolated local Supabase runtime
```

CI (`.github/workflows/ci.yml`) runs typecheck, unit tests, database assertions, a production build
and the browser suite on every push to `main` and pull request. `npm run backup` performs a logical
backup and restores it into a fresh PostgreSQL instance to verify row counts, checksums and foreign
keys before reporting success.

### Local runtime limitations

The bundled runtime (`server/local-supabase.mjs`) exists for offline development and tests. It
implements the subset of PostgREST/Auth used by this app (filters, ordering, pagination, upserts,
RPCs, JWT sessions, RLS via role switching). It does not implement embedded selects
(`select=*,relation(...)`), Realtime or email delivery — none of which the app uses. Storage
(`/storage/v1` for the public `media` bucket) and the `staff-admin` function are emulated locally
against `.local-data/storage`; use a hosted Supabase project for production.

## Security

Staff access requires a verified authenticator-app TOTP factor and an AAL2 session. The sign-in screen enforces TOTP enrollment at AAL1 before any staff profile or data loads, then verifies a 6-digit TOTP code to obtain an AAL2 session. An owner-only temporary 2FA break-glass skip is available on the MFA login screen (`set_owner_mfa_skip`): off by default, server-verified against `profiles.role = 'owner'`, clamped to 1–24 hours, audit-logged in `admin_audit_log`, and endable early from the admin banner. The `staff-admin` Edge Function rejects browser origins unless they exactly match the comma-separated `STAFF_ADMIN_ALLOWED_ORIGINS` secret. Configure that secret with the production storefront origin (and any explicitly trusted preview origins) before deploying the function; an empty allowlist is intentionally fail-closed.

Hosted Supabase Auth still needs its dashboard password controls enabled separately: set a 14-character minimum, require uppercase, lowercase, digits and symbols, enable leaked-password protection when available, and require current-password/reauthentication for password changes. These settings are not included in SQL migrations. TOTP enrollment itself runs through GoTrue (`mfa.enroll` + `challengeAndVerify`) which is permitted from AAL1 and upgrades the session to AAL2, so applying strict AAL2 migrations does not lock out unenrolled staff — it requires them to complete enrollment on next login.
