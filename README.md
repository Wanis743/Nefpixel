# NEFPIXEL — Storefront + Commerce Operations System

A complete PC-hardware store for Algeria: the NEFPIXEL storefront, fully wired to a PostgreSQL
database (Supabase) and paired with an operations back office (KPI dashboard, orders with real
carrier tracking, CRM, catalog with automatic WebP image uploads, inventory ledger, promotions,
delivery zones, storefront content, legal pages, buying guides, reviews, newsletter, settings and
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

### Current hosted project (this workspace)

`.env.local` in this workspace is configured for the hosted Supabase project
`zclwdwelaoyzkmdrsygk` (region `eu-west-3`, Postgres 17), and `npm run dev` runs directly against it.

* The three core schema migrations, seed and December 2026 catalog/content sync are applied (1,078
  products with per-product WebP images, 17 categories, 100 brands, 69 wilayas, 1,541
  municipalities, 5 legal pages, 5 buying guides, 20 demo orders, 12 customers, 12 reviews, 2
  promo codes, 3 hero slides, 7 subscribers, `private` rate-limit/validation helpers, deferred
  staff-signup guard, idempotent `place_order`, customer-safe tracking timeline).
* The `staff-admin` Edge Function is deployed and the `media` storage bucket exists (public read,
  manager-only writes, 2 MB limit, WebP/PNG/JPEG/AVIF only).
* Three staff accounts exist: `admin@nefpixel.dz` (owner), `manager@nefpixel.dz` (manager),
  `support@nefpixel.dz` (support). Their passwords were rotated to unique strong values (they no
  longer match the local demo passwords above) and each carries `app_metadata.nefpixel_role`.
  Only the owner can create, reset, disable or delete staff accounts, from **Staff** in the admin
  shell. The sign-in screen forces every staff member to enroll a TOTP authenticator before any
  staff profile or privileged data is loaded; every subsequent sign-in and database role check
  requires a verified TOTP factor and AAL2.
* Hosted Auth settings: public sign-up **disabled**, anonymous/phone providers off, minimum
  password length was previously 12 with no composition rules. This local update enforces 14+
  characters and mixed case/digit/symbol rules in staff provisioning; update hosted Auth settings
  to match. The support-permissions and mandatory-MFA migrations are included in this local
  project and still need to be applied to the hosted database. Leaked-password protection was
  reported disabled by the hosted security scan and must be enabled in Auth settings when the
  plan supports it (Pro or above). The sign-in page now forces each staff member through TOTP
  enrollment before loading staff data. See [`SECURITY.md`](SECURITY.md) for the full checklist.
* **Live production site:** https://nefpixel.vercel.app (Vercel project
  `wanis743s-projects/nefpixel`). The build runs on Vercel with `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY` set for Production + Preview; `.vercelignore` keeps `.env.local`,
  `supabase/`, `scripts/`, `server/` and local data out of uploads. Redeploy with
  `npx vercel deploy --prod`. Supabase Auth `site_url` / redirect allow-list point to this domain.
* `dist/` is built against this project (`npm run build`) and can be deployed to any static host
  with an SPA fallback. Security headers/CSP are provided in `public/_headers` (Netlify/Cloudflare
  Pages) and `vercel.json` (Vercel).
* To go back to the offline local runtime, remove or rename `.env.local` and run `npm run dev`.
* The Supabase personal access token used to provision the project is not stored anywhere in the
  repository; revoke it in your Supabase account dashboard if it is no longer needed.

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
| **Dashboard** | Net revenue, net orders, AOV, new customers with period deltas; pulse cards (pending orders, open orders, low stock, unpaid balance, pending reviews, active products); revenue trend area chart; orders-by-status donut; top products, top customers, low-stock list; revenue by wilaya and new-customers bar charts; recent orders. Ranges 7 / 30 / 90 days, auto-refresh every 60 s. |
| **Orders** | Filter by status / payment / search, pagination, CSV export; order drawer with customer, delivery, items, totals, promo, note, payment actions, next-step workflow buttons with confirmation, **carrier + tracking number**, internal note **and customer-facing note** (shown on the tracking page), status timeline and a printable invoice. Cancel/return restores stock. |
| **CRM** | Customers with lifetime value, order counts and last order (from `customer_stats`); 360° drawer with lifecycle status, tags, internal notes, interaction log, order history; add/edit customer. |
| **Catalog** | Products, categories and brands tabs; search + category/brand/status/stock filters + 6 sort modes; create/edit/duplicate (as draft)/delete with validation, English-first localized fields, specs, use cases, featured/new flags, opening stock. **Image uploads** (main photo, gallery up to 6, category tile, brand logo) are trimmed/resized and converted to WebP automatically, then stored in the `media` bucket. Storefront paginates 24 cards at a time and uses Lenis smooth scrolling (disabled for `prefers-reduced-motion`). |
| **Inventory** | Stock levels vs. low-stock thresholds, retail/cost value KPIs, adjust stock with reason (restock, return, damage, correction) and a full movement ledger. |
| **Promotions** | Percent or fixed-amount codes, scope (entire catalog / category / product), minimum order, usage limits, start/end dates, status; redemption and discount-given KPIs. Codes are re-validated server-side at checkout. |
| **Delivery** | 69 wilayas with home fee, relay availability/fee, delivery days, active flag and municipality management (add/delete). |
| **Storefront content** | Three tabs: **Hero slides** (featured product, eyebrow, theme, uploaded banner, order, visibility), **Legal pages** (slug, localized title/summary/body with lightweight markdown, order, published flag, delete) and **Buying guides** (localized title/text, linked category, order, visibility). |
| **Reviews** | Moderation queue (pending / approved / rejected / all), approve/reject/delete; only approved reviews are public. |
| **Newsletter** | Subscribers with status filters, unsubscribe/resubscribe, delete, CSV export. |
| **Settings** | Store identity (name, uploaded logo, currency, default storefront language, localized tagline, contact channels/socials), **legal & company details** (legal name, legal email/phone, address, RC, NIF, AI, support hours), announcement bar, free-shipping threshold, payment method switches and storefront preview. All of it drives the storefront, legal pages, titles and favicon. |
| **Staff** (owner only) | Staff accounts created and managed by the owner: KPI strip, role guide, search/status filters, create account drawer (name, email, role, generated 18-character password with copy), inline role/active editing, password reset (revokes sessions), delete. Backed by the `staff-admin` Edge Function. |

### Operations UI rules

The back office follows a deliberately restrained visual system so it does not drift into generic
"AI dashboard" styling. Keep these rules when adding pages:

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

## 5. Project structure

```
supabase/
  migrations/20261221000000_nefpixel_core.sql   schema, RLS, triggers, views, RPCs
  migrations/20261222000000_nefpixel_security_hardening.sql   guest-only guard, rate limits, grants, idempotency
  migrations/20261223000000_nefpixel_expansion.sql            settings/legal/tracking/storage/staff
  migrations/20261223043123_restrict_inventory_reads_and_stock_writes.sql
  migrations/20261223043208_enforce_aal2_for_staff_with_mfa.sql
  migrations/20261223043328_index_uncovered_foreign_keys.sql
  migrations/20261223043400_support_dashboard_and_product_access.sql (pending hosted rollout)
  functions/staff-admin/index.ts              owner-only staff management Edge Function
  seed.sql                                    generated demo data
  local/auth_bootstrap.sql                    dev-only auth schema for the local runtime
server/
  local-supabase.mjs                          local Supabase-compatible runtime (PGlite + HTTP + storage + staff-admin emulation)
scripts/
  dev.mjs                                     local runtime + Vite (or hosted if .env.local)
  preview.mjs                                 local runtime + vite preview
  build-local.mjs                             typecheck + build against local runtime
  generate-seed.mjs                           regenerates supabase/seed.sql (+ sync-catalog.sql with --sync)
  catalog-algeria.mjs                         December 2026 Algeria best-seller catalog expansion
  catalog-algeria-2.mjs                       second expansion: 50 more Algeria-popular brands, 486 products
  content-seed.mjs                            seeded legal pages + buying guides (EN/FR/AR)
  test-db.mjs                                 91 database/RLS/RPC assertions on in-memory PGlite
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

## 6. Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the local runtime + Vite dev server (skips the runtime if `.env.local` targets a hosted project) |
| `npm run dev:supabase` | Vite only — expects `.env.local` to point at a running Supabase (hosted or local) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:db` | Runs the in-memory PostgreSQL regression suite for RLS, checkout, promo rules, stock, permissions, MFA assurance, staff access, tracking and order lifecycle |
| `npm run build` | Typecheck + production build (`dist/`) |
| `npm run build:local` | Typecheck + build with the local runtime credentials baked in |
| `npm run preview:local` | Serve the `build:local` output with the local runtime on port 4173 |
| `npm run seed:generate` | Regenerate `supabase/seed.sql` |
| `npm run setup:admin -- --email … --password … [--name …] [--role owner\|admin\|manager\|support]` | Create/update a hosted Supabase staff account |

Admin pages are lazy-loaded, so the storefront bundle does not include the dashboard charts.

---

## 7. Verification status

* The earlier December 2026 baseline recorded a clean typecheck, 91 database assertions and successful production/local builds.
* This working copy adds role-boundary, MFA assurance and direct-stock-write regression tests. Re-run `npm run check` after installing dependencies; results for this edited copy are not yet recorded here.
* Browser walkthroughs (headless Edge/Puppeteer) from the earlier baseline covered: storefront home/search/product/cart/
  checkout/promo/tracking/newsletter/FR-EN-AR; out-of-stock products; relay vs. home delivery;
  free-shipping threshold; admin login and every admin route; order workflow through delivery and
  payment; CRM notes/interactions/new customer; product/category/brand CRUD; stock adjustment and
  ledger; promotion CRUD with live storefront validation; delivery fee/municipality editing; hero
  slide CRUD reflected on the storefront; review approval reflected on the storefront; newsletter
  status changes and CSV export; store settings reflected on the storefront; role changes,
  deactivation and role-gate denials for support/manager; mobile (390 px) overflow checks on the
  storefront and every admin page.

### Local runtime limitations

The bundled runtime (`server/local-supabase.mjs`) exists for offline development and tests. It
implements the subset of PostgREST/Auth used by this app (filters, ordering, pagination, upserts,
RPCs, JWT sessions, RLS via role switching). It does not implement embedded selects
(`select=*,relation(...)`), Realtime or email delivery — none of which the app uses. Storage
(`/storage/v1` for the public `media` bucket) and the `staff-admin` function are emulated locally
against `.local-data/storage`; use a hosted Supabase project for production.

## Security

Staff access requires a verified authenticator-app TOTP factor and an AAL2 session. The sign-in code must be deployed before the enforcement migrations so every existing staff member can enroll; verify enrollment for all required accounts, then apply the migrations in order. The `staff-admin` Edge Function rejects browser origins unless they exactly match the comma-separated `STAFF_ADMIN_ALLOWED_ORIGINS` secret. Configure that secret with the production storefront origin (and any explicitly trusted preview origins) before deploying the function; an empty allowlist is intentionally fail-closed.

Hosted Supabase Auth still needs its dashboard password controls enabled separately: set a 14-character minimum, require uppercase, lowercase, digits and symbols, enable leaked-password protection when available, and require current-password/reauthentication for password changes. These settings are not included in SQL migrations. Deploy the new sign-in flow first and ensure every staff member has completed TOTP enrollment before applying the mandatory-MFA migration; otherwise staff without a verified factor will be denied by database role checks.
