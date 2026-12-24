# NEFPIXEL Security Model

NEFPIXEL is a **guest-only storefront** with a separate **staff-only operations workspace**. Shoppers never create an account: a guest order creates a CRM customer record and an order, nothing in `auth.users`. Only staff (`owner`, `admin`, `manager`, `support`) can authenticate.

This document maps the threats reviewed during the December 2026 hardening pass to the controls implemented in the repository, and lists the platform-level actions that must be completed in the Supabase dashboard.

---

## 1. Account model

| Actor | Can authenticate? | How they are represented |
| --- | --- | --- |
| Shopper | **No** | Guest order → `customers` + `orders` rows only. Tracking uses order number + phone. |
| Support | Yes | `auth.users` + `profiles.role = 'support'` |
| Manager | Yes | `profiles.role = 'manager'` |
| Admin | Yes | `profiles.role = 'admin'` |
| Owner | Yes | `profiles.role = 'owner'` |

Controls:

* `private.guard_staff_signup()` is a `BEFORE INSERT` trigger on `auth.users`. It rejects every new auth user unless `raw_app_meta_data->>'nefpixel_role'` is a valid staff role. `raw_app_meta_data` is writable only with the service-role Admin API; `user_metadata` supplied by an attacker is ignored.
* `handle_new_user()` only creates a `profiles` row for marked staff accounts.
* `profiles.role` no longer permits `customer`; legacy customer-role profiles are removed.
* `profiles` RLS only allows active staff (`public.is_staff()`) to read rows.
* **Staff accounts are created and managed by the owner only.** The `staff-admin` Edge Function (and its local runtime equivalent) verifies the caller JWT with GoTrue, requires an active `owner` profile, and only then talks to the GoTrue Admin API with the service-role key (which never reaches the browser). It supports list, create, role/status updates, password reset and delete; it blocks self-demotion, self-deletion and removing the last active owner, bans deactivated accounts in GoTrue, and revokes their sessions on password reset or deactivation.
* `admin_set_staff_role` (SQL) is also owner-only and kept for direct database administration; `scripts/setup-admin.mjs` remains the bootstrap path for the very first owner.
* Two-step verification is mandatory for every staff role. The sign-in screen requires each account to enrol a verified TOTP authenticator before the staff profile is loaded, then requires a 6-digit TOTP challenge (AAL2) at each sign-in. Database role helpers independently require both a verified TOTP factor and an AAL2 JWT; staff cannot remove their own factor from the UI.
* `scripts/setup-admin.mjs` sets `app_metadata.nefpixel_role`, requires 14–128 character passwords with mixed case, digits and symbols, and rejects trivial patterns.
* Local runtime: public `/auth/v1/signup`, `/otp`, `/magiclink`, `/recover` and `/invite` return `403 signup_disabled`; password sign-in is staff-only, timing-equalised for unknown emails, and locked after 5 failures per account/IP (25 per IP) for 15 minutes.
* Staff sessions use tab-scoped session storage rather than persistent local storage, auto-lock after 20 minutes of inactivity across tabs, and clear the React Query cache when signed out. Password changes require the current password and attempt to revoke other sessions.
* Order CSV export neutralizes spreadsheet formula prefixes in untrusted text fields; printed invoices HTML-escape all data, use an isolated popup and a restrictive document policy.
* The workspace language (`np-admin-lang` in `localStorage`) and the storefront language (`np-lang`) are per-device presentation preferences only. Translations never change authorisation, validation, pricing or RPC behaviour: the database stays the single source of truth and its checks run before any translated message is shown. RTL/Arabic text goes through the same escaping, length limits and control-character stripping as English (including the printed invoice, where every value is HTML-escaped).

**Hosted platform status:** public sign-up is disabled in Supabase Auth (`disable_signup: true`), anonymous/phone providers are off, and the database trigger remains the backstop.

---

## 2. OWASP Top 10:2025 mapping

| OWASP 2025 risk | Attack / abuse considered | Controls in this repo |
| --- | --- | --- |
| **A01 Broken Access Control** | IDOR on orders/customers, privilege escalation, reading cost prices, bypassing order workflow, unauthorized media uploads | RLS on every table; public policies are `to anon` only; storefront requests use a separate non-persistent anonymous client (never the signed-in staff token); staff reads require explicit role policies; least-privilege table/column grants; `cost_price`, low-stock thresholds, review moderation fields and `customer_id` excluded from anon; order status/payment/stock changes only through `SECURITY DEFINER` RPCs; direct `UPDATE` on `orders` removed; staff management is owner-only through the verified Edge Function; the `media` storage bucket is public-read with manager-only insert/update/delete policies and a 2 MB limit; manager/admin boundaries enforced in SQL. |
| **A02 Security Misconfiguration** | Over-broad grants, exposed `private` schema, permissive CORS/headers, stack traces, source maps | `private` schema revoked from `anon`/`authenticated`; all `PUBLIC` function execute revoked then re-granted explicitly; `search_path = ''` on every definer/trigger function; production build has no source maps; generic production error boundary; CSP, HSTS, `X-Frame-Options`, `nosniff`, Referrer-Policy, Permissions-Policy, COOP/CORP in `public/_headers`, `vercel.json` and Vite preview. |
| **A03 Supply Chain Failures** | Vulnerable npm packages, third-party scripts, CDN compromise | No third-party runtime scripts or CDNs; fonts self-hosted via Fontsource; `npm audit --omit=dev` clean at time of writing; lockfile committed. Re-run `npm audit` after dependency changes. |
| **A04 Cryptographic Failures** | Predictable order numbers, leaked secrets, weak password storage | Order references use a random four-digit segment plus 40 bits of `gen_random_uuid()` randomness (`NP-####-XXXXXXXXXX`) and no calendar-derived prefix; local runtime uses `scrypt` with per-password salts and `timingSafeEqual`; service-role key is server-side only (Edge Function secrets + `.env.local`) and never prefixed with `VITE_`; staff passwords are 14–128 characters with mixed case, digits and symbols; generated defaults are 18 characters; hosted traffic uses TLS/HSTS. |
| **A05 Injection** | SQL injection, stored/reflected XSS, CRLF/log injection, CSS/URL injection | All SQL uses static statements + bound parameters (PostgREST and local runtime); RPC input is parsed and length-limited; React JSX escaping everywhere (no `dangerouslySetInnerHTML`, `innerHTML`, `eval`; legal pages use a small safe markdown renderer and the printed invoice escapes every value); links/images validated through `safeHttpUrl` / `safeImageUrl` / `safeTelHref` / `safeMailto`; uploads are decoded and re-encoded to WebP client-side and restricted to image MIME types; control characters stripped from names, notes, reviews and newsletter fields. |
| **A06 Insecure Design** | Price/quantity tampering, promo stacking, replay/double orders, inventory hoarding, fake COD orders | Server recomputes every price, line total, discount, delivery fee and total from trusted tables; client-sent totals are ignored/rejected; max 25 lines, 50 units/line, 50 units/order; duplicate lines aggregated; row locks (`FOR UPDATE`) on products and promotions; idempotency key returns the original order on retry; per-IP and per-IP+phone rate limits; non-sequential tracking reference. |
| **A07 Authentication Failures** | Brute force, credential stuffing, user enumeration, session theft, shared-computer sessions | Staff-only accounts, no public sign-up, generic login errors, timing-equalised local sign-in, progressive lockout/rate limiting, CSP + no XSS sinks to reduce token theft, idle auto-lock + cache purge, tab-scoped session storage, mandatory fail-closed verified-TOTP/AAL2 checks for every staff role, session revocation on password reset/deactivation, PKCE-capable Supabase client, no session in URL. Leaked-password protection requires the Pro plan (see §4). |
| **A08 Data Integrity Failures** | Tampered orders, missing audit trail, untrusted client state | Inventory ledger + order events written transactionally; status transitions validated as a state machine; cancelled/returned orders restore stock; promo usage incremented under lock; idempotency prevents double stock decrement. |
| **A09 Logging & Alerting** | No visibility of auth abuse / validation failures | Local runtime tracks failed sign-ins and emits `429` with retry seconds; database rate-limit buckets (`private.rate_limits`) provide evidence of abuse. **Recommended:** ship Supabase Auth logs / Postgres logs to a monitor and alert on repeated failures, 429 spikes and unusual admin activity. Never log passwords, JWTs or full request bodies. |
| **A10 Mishandling Exceptional Conditions** | Raw DB errors, malformed JSON crashing flows, oversized payloads, negative quantities | Frontend `safeErrorMessage` maps unknown DB/network errors to generic copy; RPCs validate JSON types before casts and reject malformed UUIDs, unexpected keys, oversized payloads (>20 KB) and non-integer quantities with user-safe messages; local runtime caps bodies at 256 KB. |

---

## 3. Storefront-specific abuse controls

| Vector | Control |
| --- | --- |
| Promo-code brute force / code oracle | Generic failure message for unknown, inactive, expired, exhausted and out-of-scope codes; 20 validations/min/IP. |
| Order spam / fake COD / inventory hoarding | 20 order attempts/min/IP, 3 orders/10 min per IP+phone; bounded quantities; stock locked and decremented transactionally; phone normalised to one canonical `0X XX XX XX XX` form. |
| Order-tracking enumeration | Random 10-hex order suffix; order number **and** phone required; phone normalised; 40 lookups/min/IP and 20/10 min per IP+order (room for the 35-second auto-refresh); only the customer-facing `customer_note` is returned — full address, customer name and internal staff notes are **never** exposed. |
| Newsletter spam | 6/min/IP and 2/10 min per IP+email; strict email length/format; source allowlist. |
| Review spam / stored XSS | 3 reviews/10 min/IP; strict length limits; control characters stripped; reviews remain `pending` until staff moderation; only approved rows are public; rendered as text. |
| Cost-price scraping | `cost_price` and `low_stock_threshold` excluded from anon column grants; storefront selects an explicit safe column list; `SELECT *` as anon fails. |
| Duplicate order on retry | Client-generated idempotency key (`crypto.randomUUID()`), unique partial index on `orders.idempotency_key`, advisory lock + phone match check. |
| Clickjacking / tabnabbing | `frame-ancestors 'none'`, `X-Frame-Options: DENY`; external links use `rel="noopener noreferrer"`. |
| Token leakage via URL / third parties | `detectSessionInUrl: false`, no third-party scripts, no analytics, CSP `connect-src` restricted to the Supabase project. |

---

## 4. Hosted project status

The hosted project `zclwdwelaoyzkmdrsygk` was hardened on 2026-12-22 through the Supabase Management API:

1. **Hardening migration applied** — `20261222000000_nefpixel_security_hardening.sql` (after `20261221000000_nefpixel_core.sql`). Verified live: `cost_price` hidden from anon (`42501`), customers/orders/promotions/newsletter denied to anon, dashboard/stock RPCs denied to anon, idempotent `place_order` + tracking without address/name.
2. **Public sign-up disabled** — Auth config `disable_signup: true`; anonymous and phone providers off. Public `/auth/v1/signup` returns `422 signup_disabled`, and the deferred `nefpixel_guard_staff_signup` constraint trigger is the database backstop (a direct `auth.users` insert without a service-role `nefpixel_role` marker fails with `42501` at commit).
3. **Staff provisioning works** — hosted GoTrue inserts the `auth.users` row before writing `app_metadata`, so the guard is `AFTER INSERT ... DEFERRABLE INITIALLY DEFERRED` and re-reads the final row. `nefpixel_sync_staff_meta` creates/updates the matching `profiles` row when GoTrue writes `app_metadata` after INSERT; `admin_set_staff_role` updates the `nefpixel_role` marker alongside `profiles.role`. Admin API create with `app_metadata.nefpixel_role` succeeds and without it fails.
4. **Password security (hosted baseline)** — the hosted project previously had a 12-character minimum and no composition rules; the current security scan reports leaked-password protection disabled. The updated code requires 14–128 character mixed-case passwords with digits and symbols. Update hosted Auth settings to match, and enable leaked-password protection where the plan supports it.
5. **Sessions** — JWT expiry 3600 s, refresh-token rotation + reuse detection on.
6. **MFA (hosted baseline)** — TOTP enroll/verify is enabled. This local update changes staff access to mandatory verified TOTP plus AAL2 for every staff role; the new sign-in screen enrolls staff before loading their staff profile. Deploy the new sign-in flow first, have every staff member complete enrollment, and then apply the mandatory-MFA migration.
7. **Auth rate limits** — GoTrue defaults retained (email 2/h, token refresh 150/h, verify 30/h); database-side limits live in `private.enforce_rate_limit`.
8. **Inventory, MFA and indexing migrations:** applied inventory-ledger read restrictions, column-level product update grants that exclude direct stock writes, AAL2 checks for accounts with verified factors, and indexes for previously uncovered foreign keys.
9. **Support data minimisation and mandatory MFA (local follow-up):** pending migrations restrict dashboard metrics and product-table access to managers, expose a label-only product-name RPC for review moderation, require verified TOTP + AAL2 for every staff role, make storefront RPCs guest-only, and force RLS on the private rate-limit table. Deploy the new frontend first, enroll all staff, then apply `20261223043400_support_dashboard_and_product_access.sql` followed by `20261223050000_enforce_mfa_and_narrow_guest_rpcs.sql`.
10. **Expansion migration + Edge Function + Storage:** `20261223000000_nefpixel_expansion.sql` applied (store identity/legal fields, legal pages, buying guides, order tracking columns, customer-facing event notes, owner-only staff RPC, `media` bucket with manager-only write policies). `staff-admin` is owner-verified and uses a server-side service-role key; hosted media uploads are restricted to managers with public read-only delivery.
11. **Deployment & still manual:** production site is live at https://nefpixel.vercel.app with `vercel.json` headers/CSP, and Supabase Auth `site_url`/allow-list point to it. Set `STAFF_ADMIN_ALLOWED_ORIGINS=https://nefpixel.vercel.app` (add only exact trusted origins) before deploying the Edge Function. In hosted Auth, raise the password minimum to 14, require mixed case/digits/symbols, enable leaked-password protection when supported, and require current-password reauthentication for password changes. Configure log drains/alerting and backups/PITR, and rotate the service-role key if it was ever shared.

---

## 5. Verification

```bash
npm run test:db        # RLS, grants, signup guard, content tables, RPC validation, idempotency, MFA assurance and order lifecycle regression suite
npm run build          # typecheck + production build (hosted env)
npm run build:local    # local runtime bundle
npm run preview:local  # serve dist + local Postgres runtime
```

Local runtime smoke checks (against `http://127.0.0.1:54321`):

* `POST /auth/v1/signup` → `403 signup_disabled`
* `POST /rest/v1/rpc/place_order` twice with the same `idempotency_key` → same order number, stock decremented once
* `GET /rest/v1/products?select=cost_price` as anon → `403` (`42501`)
* 6 wrong staff passwords → `429 Too many sign-in attempts`

---

## 6. Research references

* OWASP Top 10:2025 — <https://owasp.org/Top10/2025/>
* OWASP Credential Stuffing Prevention Cheat Sheet — <https://cheatsheetseries.owasp.org/cheatsheets/Credential_Stuffing_Prevention_Cheat_Sheet.html>
* OWASP Business Logic Security Cheat Sheet — <https://cheatsheetseries.owasp.org/cheatsheets/Business_Logic_Security_Cheat_Sheet.html>
* OWASP Input Validation Cheat Sheet — <https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html>
* OWASP Cross Site Scripting Prevention Cheat Sheet — <https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html>
* OWASP Content Security Policy Cheat Sheet — <https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html>
* OWASP Denial of Service Cheat Sheet — <https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html>
* OWASP Logging Cheat Sheet — <https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html>
* Supabase Row Level Security docs — <https://supabase.com/docs/guides/database/postgres/row-level-security>
* Supabase Securing your API (grants, definer functions, default privileges) — <https://supabase.com/docs/guides/api/securing-your-api>
* Supabase User Sessions (JWT expiry, refresh rotation, reuse detection) — <https://supabase.com/docs/guides/auth/sessions>
* Supabase Auth Rate Limits — <https://supabase.com/docs/guides/auth/rate-limits>

## Mandatory staff verification and origin controls

All staff roles require a verified TOTP authenticator factor and an AAL2 session. The login flow requires enrollment before loading a staff profile. The `staff-admin` Edge Function accepts browser requests only from origins listed exactly in `STAFF_ADMIN_ALLOWED_ORIGINS`; keep the list limited to the production site and specifically trusted preview hosts. Requests without an Origin still require a verified owner JWT.

The storefront's guest-only RPCs are executable by `anon` but not `authenticated`, so staff sessions cannot reuse guest endpoints. Direct access to the rate-limit table is denied and RLS is forced on it.

Hosted Auth controls remain dashboard settings: configure a 14-character minimum, require mixed case, digits and symbols, enable leaked-password protection where available, and require recent authentication/current password for password changes.
