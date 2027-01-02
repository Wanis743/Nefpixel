// Integration tests for the PostgreSQL schema, RLS, grants and RPCs using embedded Postgres.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const db = new PGlite();
await db.exec(read("supabase/local/auth_bootstrap.sql"));
const migrations = fs
  .readdirSync(path.join(root, "supabase/migrations"))
  .filter((name) => name.endsWith(".sql"))
  .sort();
for (const file of migrations) await db.exec(read(`supabase/migrations/${file}`));
await db.exec(read("supabase/seed.sql"));

const OWNER_ID = "90000000-0000-4000-8000-000000000001";
const MANAGER_ID = "90000000-0000-4000-8000-000000000002";
const SUPPORT_ID = "90000000-0000-4000-8000-000000000003";
const ADMIN_ID = "90000000-0000-4000-8000-000000000004";
const NOBODY_ID = "90000000-0000-4000-8000-000000000099";

await db.query(
  `insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
    ($1, 'owner@nefpixel.test', '{"full_name":"Owner"}', '{"nefpixel_role":"owner"}'),
    ($2, 'manager@nefpixel.test', '{"full_name":"Manager"}', '{"nefpixel_role":"manager"}'),
    ($3, 'support@nefpixel.test', '{"full_name":"Support"}', '{"nefpixel_role":"support"}'),
    ($4, 'admin@nefpixel.test', '{"full_name":"Admin"}', '{"nefpixel_role":"admin"}')`,
  [OWNER_ID, MANAGER_ID, SUPPORT_ID, ADMIN_ID],
);

await db.query(
  "insert into auth.mfa_factors (user_id, factor_type, status) values ($1, 'totp', 'verified'), ($2, 'totp', 'verified'), ($3, 'totp', 'verified'), ($4, 'totp', 'verified')",
  [OWNER_ID, MANAGER_ID, SUPPORT_ID, ADMIN_ID],
);

let passed = 0;
let failed = 0;
function check(name, cond, extra = "") {
  if (cond) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failed++;
    console.error(`FAIL  ${name} ${extra}`);
  }
}
async function asRole(role, sub, fn, extraClaims = {}) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    const baseClaims = role === 'authenticated' && sub ? { aal: 'aal2' } : {};
    if (sub) {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub, role, ...baseClaims, ...extraClaims }),
      ]);
    } else {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ role, ...extraClaims }),
      ]);
    }
    return fn(tx);
  });
}
async function expectFail(name, fn) {
  try {
    await fn();
    check(name, false, "expected failure");
  } catch (e) {
    check(name, true);
    if (process.env.DEBUG_SQL) console.log("     ->", e.message);
  }
}
const rpc = async (tx, fn, args = {}) => {
  const meta = await tx.query(
    `select p.proname, p.proargnames,
            array(select format_type(t, null) from unnest(p.proargtypes::oid[]) t) as types
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = $1 limit 1`,
    [fn],
  );
  if (!meta.rows.length) throw new Error(`Unknown function ${fn}`);
  const names = meta.rows[0].proargnames || [];
  const types = meta.rows[0].types || [];
  const params = [];
  const casts = [];
  names.forEach((name, i) => {
    if (!(name in args)) return;
    const value = args[name];
    params.push(Array.isArray(value) ? value : (typeof value === "object" && value !== null ? JSON.stringify(value) : value));
    casts.push(`${name} => $${params.length}::${types[i]}`);
  });
  const res = await tx.query(`select public.${fn}(${casts.join(", ")}) as result`, params);
  return res.rows[0]?.result;
};

console.log("Account model & sign-up lockdown");
const profiles = await db.query("select email, role from public.profiles order by email");
check(
  "staff profiles are created from service metadata",
  profiles.rows.length === 4 && profiles.rows.every((p) => ["owner", "admin", "manager", "support"].includes(p.role)),
  JSON.stringify(profiles.rows),
);
await expectFail("public signup without service metadata is blocked", () =>
  db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ('90000000-0000-4000-8000-000000000010','guest@nefpixel.test','{}')",
  ),
);
await expectFail("user_metadata cannot self-assign a staff role", () =>
  db.query(
    `insert into auth.users (id, email, raw_user_meta_data) values
      ('90000000-0000-4000-8000-000000000011','guest2@nefpixel.test','{"nefpixel_role":"owner"}')`,
  ),
);
await expectFail("customer role can no longer be assigned", () =>
  asRole("authenticated", OWNER_ID, (tx) =>
    rpc(tx, "admin_set_staff_role", { p_profile_id: SUPPORT_ID, p_role: "customer", p_is_active: true }),
  ),
);

console.log("Public storefront access & column minimisation");
const SAFE_PRODUCT_COLUMNS =
  "id, sku, slug, name, brand_id, category_id, short_description, description, specs, price, compare_at_price, stock, image_url, gallery, use_cases, status, is_featured, is_new, warranty_months, weight_grams, sort_order, created_at, updated_at, attributes, preorder_enabled, preorder_eta_days, preorder_deposit";
const publicView = await asRole("anon", null, async (tx) => {
  const products = await tx.query(`select ${SAFE_PRODUCT_COLUMNS} from public.products`);
  const categories = await tx.query("select id from public.categories");
  const settings = await tx.query("select * from public.store_settings");
  const reviews = await tx.query("select id, product_id, author_name, rating, title, body, status, is_verified, created_at from public.product_reviews");
  const best = await tx.query("select public.get_bestseller_ids(4) as ids");
  return {
    products: products.rows.length,
    categories: categories.rows.length,
    settings: settings.rows[0],
    reviews: reviews.rows.length,
    best: best.rows[0].ids,
  };
});
const CATALOG_SIZE = 1078;
check("anon reads all active products (safe columns)", publicView.products === CATALOG_SIZE);
check("anon reads 17 categories", publicView.categories === 17);
check("anon reads store settings", publicView.settings?.store_name === "NEFPIXEL");
check("store defaults to English", publicView.settings?.default_lang === "en");

console.log("Content tables & storage grants");
const contentView = await asRole("anon", null, async (tx) => {
  const legal = await tx.query("select slug, title, body from public.legal_pages where is_active");
  const guides = await tx.query("select id, title, body from public.buying_guides where is_active");
  return { legal: legal.rows.length, guides: guides.rows.length, legalSlugs: legal.rows.map((r) => r.slug) };
});
check("anon reads published legal pages", contentView.legal === 5 && contentView.legalSlugs.includes("privacy"), JSON.stringify(contentView));
check("anon reads buying guides", contentView.guides === 5);
await expectFail("anon cannot write legal pages", () =>
  asRole("anon", null, (tx) => tx.query("insert into public.legal_pages (slug, title) values ('x', '{}'::jsonb)")),
);
await expectFail("support cannot edit legal pages", () =>
  asRole("authenticated", SUPPORT_ID, (tx) => tx.query("update public.legal_pages set sort_order = 99 where slug = 'privacy' returning id")),
);
const managerLegal = await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.legal_pages set summary = summary where slug = 'privacy' returning slug"),
);
check("manager can edit legal pages", managerLegal.rows.length === 1);
await expectFail("anon cannot write buying guides", () =>
  asRole("anon", null, (tx) => tx.query("insert into public.buying_guides (title) values ('{}'::jsonb)")),
);
check("anon reads approved reviews (safe columns)", publicView.reviews > 0);
check("bestseller RPC returns product ids", Array.isArray(publicView.best) && publicView.best.length === 4);

await expectFail("anon cannot read product cost prices", () =>
  asRole("anon", null, (tx) => tx.query("select cost_price from public.products limit 1")),
);
await expectFail("anon cannot select * from products", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.products limit 1")),
);
await expectFail("anon cannot read review customer_id", () =>
  asRole("anon", null, (tx) => tx.query("select customer_id from public.product_reviews limit 1")),
);
await expectFail("anon cannot read customers", () => asRole("anon", null, (tx) => tx.query("select * from public.customers")));
await expectFail("anon cannot read orders", () => asRole("anon", null, (tx) => tx.query("select * from public.orders")));
await expectFail("anon cannot read promotions", () => asRole("anon", null, (tx) => tx.query("select * from public.promotions")));
await expectFail("anon cannot read profiles", () => asRole("anon", null, (tx) => tx.query("select * from public.profiles")));
await expectFail("anon cannot update products", () => asRole("anon", null, (tx) => tx.query("update public.products set price=1")));
await expectFail("anon cannot read newsletter", () => asRole("anon", null, (tx) => tx.query("select * from public.newsletter_subscribers")));
await expectFail("anon cannot call dashboard RPC", () => asRole("anon", null, (tx) => rpc(tx, "get_dashboard_metrics", { p_days: 30 })));
await expectFail("anon cannot read private rate limits", () =>
  asRole("anon", null, (tx) => tx.query("select * from private.rate_limits")),
);

// A signed-in auth user without a staff profile gets nothing (no public policy applies).
const nobodyView = await asRole("authenticated", NOBODY_ID, async (tx) => {
  const products = await tx.query("select id from public.products");
  const customers = await tx.query("select id from public.customers");
  const ownProfiles = await tx.query("select id from public.profiles");
  return { products: products.rows.length, customers: customers.rows.length, profiles: ownProfiles.rows.length };
});
check("non-staff auth user sees no catalog", nobodyView.products === 0);
check("non-staff auth user sees no customers", nobodyView.customers === 0);
check("non-staff auth user sees no profiles", nobodyView.profiles === 0);
await expectFail("non-staff auth user cannot call dashboard RPC", () =>
  asRole("authenticated", NOBODY_ID, (tx) => rpc(tx, "get_dashboard_metrics", { p_days: 30 })),
);

// Draft products are visible to managers only; support receives product labels via a limited RPC.
await db.query("update public.products set status='draft' where sku='NP-1001'");
const hidden = await asRole("anon", null, async (tx) => (await tx.query("select count(*)::int c from public.products")).rows[0].c);
check("draft product hidden from anon", hidden === CATALOG_SIZE - 1);
const supportProductCount = await asRole("authenticated", SUPPORT_ID, async (tx) => (await tx.query("select count(*)::int c from public.products")).rows[0].c);
check("support cannot read full product rows", supportProductCount === 0);
const managerProductCount = await asRole("authenticated", MANAGER_ID, async (tx) => (await tx.query("select count(*)::int c from public.products")).rows[0].c);
check("manager can read draft and active products", managerProductCount === CATALOG_SIZE);
const supportProductNames = await asRole("authenticated", SUPPORT_ID, (tx) =>
  tx.query("select id, name from public.get_review_product_names()"),
);
check("support can read only review product labels", supportProductNames.rows.length === CATALOG_SIZE && Object.keys(supportProductNames.rows[0] ?? {}).sort().join(",") === "id,name");
await db.query("update public.products set status='active' where sku='NP-1001'");

console.log("Promo validation");
const promo = await asRole("anon", null, async (tx) => {
  const vx = (await tx.query("select id, price from public.products where sku='NP-1001'")).rows[0];
  const valid = await rpc(tx, "validate_promotion", { p_code: "welcome5", p_items: [{ product_id: vx.id, quantity: 1 }] });
  const bad = await rpc(tx, "validate_promotion", { p_code: "NOPE", p_items: [{ product_id: vx.id, quantity: 1 }] });
  const wrongScope = await rpc(tx, "validate_promotion", { p_code: "FROST25", p_items: [{ product_id: vx.id, quantity: 1 }] });
  return { valid, bad, wrongScope };
});
check("WELCOME5 computes 5% discount", promo.valid.valid === true && Number(promo.valid.discount_total) === 17495);
check("unknown promo rejected", promo.bad.valid === false);
check("product-scoped promo rejected for other product", promo.wrongScope.valid === false);
check(
  "promo failures use a generic message (no code oracle)",
  promo.bad.message === promo.wrongScope.message && /invalid or not applicable/i.test(promo.bad.message),
  JSON.stringify(promo),
);

console.log("Guest checkout");
const algiersCity = await db.query("select id from public.cities where wilaya_code='16' and name_fr='Bab Ezzouar'");
const cityId = Number(algiersCity.rows[0].id);
const customerPayload = {
  full_name: "Test Buyer",
  phone: "+213550112233",
  email: "test.buyer@example.dz",
  wilaya_code: "16",
  city_id: cityId,
  address: "10 Rue de Test, Bab Ezzouar",
};
const orderKey = "test-idempotency-key-0001";
const orderPayload = {
  customer: customerPayload,
  delivery: { method: "home" },
  items: [
    { product_id: "30000000-0000-4000-8000-000000000001", quantity: 1 },
    { product_id: "30000000-0000-4000-8000-000000000001", quantity: 1 },
    { product_id: "30000000-0000-4000-8000-000000000005", quantity: 2 },
  ],
  promo_code: "WELCOME5",
  payment_method: "cod",
  notes: "Call on arrival",
  idempotency_key: orderKey,
};
const beforeStock = Number((await db.query("select stock from public.products where sku='NP-1001'")).rows[0].stock);
const placed = await asRole("anon", null, (tx) => rpc(tx, "place_order", { p_payload: orderPayload }));
const expectedSubtotal = 349900 * 2 + 28900 * 2;
check("order number uses random non-sequential reference", /^NP-\d{4}-[A-F0-9]{10}$/.test(placed.order_number), JSON.stringify(placed));
check("subtotal computed server-side", Number(placed.subtotal) === expectedSubtotal);
check("promo discount computed server-side", Number(placed.discount_total) === Math.round(expectedSubtotal * 0.05 * 100) / 100);
check("home delivery fee applied", Number(placed.delivery_fee) === 500);
check("total = subtotal - discount + delivery", Number(placed.total) === expectedSubtotal - Number(placed.discount_total) + 500);
check("new guest CRM customer created", Boolean(placed.customer_id));
const storedCustomer = await db.query("select phone from public.customers where id=$1", [placed.customer_id]);
check("phone stored in canonical local format", storedCustomer.rows[0]?.phone === "0550112233", JSON.stringify(storedCustomer.rows));
const afterStock = Number((await db.query("select stock from public.products where sku='NP-1001'")).rows[0].stock);
check("stock decremented by 2", afterStock === beforeStock - 2);
const eventCount = Number((await db.query("select count(*)::int c from public.order_events where order_id=$1", [placed.order_id])).rows[0].c);
check("initial order event recorded", eventCount === 1);
const promoUsed = Number((await db.query("select used_count from public.promotions where code='WELCOME5'")).rows[0].used_count);
check("promo usage incremented", promoUsed === 3);

const replayed = await asRole("anon", null, (tx) => rpc(tx, "place_order", { p_payload: orderPayload }));
const afterReplayStock = Number((await db.query("select stock from public.products where sku='NP-1001'")).rows[0].stock);
const promoUsedAfterReplay = Number((await db.query("select used_count from public.promotions where code='WELCOME5'")).rows[0].used_count);
check("idempotent replay returns the same order", replayed.order_number === placed.order_number && replayed.replayed === true, JSON.stringify(replayed));
check("idempotent replay does not decrement stock again", afterReplayStock === afterStock);
check("idempotent replay does not consume promo again", promoUsedAfterReplay === promoUsed);
await expectFail("idempotency key cannot be reused with another phone", () =>
  asRole("anon", null, (tx) =>
    rpc(tx, "place_order", {
      p_payload: { ...orderPayload, customer: { ...customerPayload, phone: "0550112299" } },
    }),
  ),
);

const tracked = await asRole("anon", null, (tx) =>
  rpc(tx, "track_order", { p_order_number: placed.order_number, p_phone: "0550112233" }),
);
check("track_order accepts local phone and returns items + events", tracked?.items?.length === 2 && tracked?.events?.length === 1);
check(
  "track_order exposes only the customer-facing note, never address/name/internal notes",
  tracked.customer_name === undefined &&
    tracked.address === undefined &&
    tracked.events[0].note === "Order placed. We will contact you to confirm." &&
    tracked.delivery_days_min > 0 &&
    tracked.delivery_days_max >= tracked.delivery_days_min &&
    tracked.carrier === "" &&
    tracked.tracking_number === "",
  JSON.stringify(tracked),
);
const trackedWrong = await asRole("anon", null, (tx) =>
  rpc(tx, "track_order", { p_order_number: placed.order_number, p_phone: "0559999999" }),
);
check("track_order rejects wrong phone", trackedWrong === null);

const badPayload = (phone, patch = {}) => ({
  customer: { ...customerPayload, phone, ...(patch.customer || {}) },
  delivery: { method: "home", ...(patch.delivery || {}) },
  items: patch.items || [{ product_id: "30000000-0000-4000-8000-000000000001", quantity: 1 }],
  payment_method: patch.payment_method || "cod",
  ...(patch.extra || {}),
});
await expectFail("invalid phone rejected", () =>
  asRole("anon", null, (tx) => rpc(tx, "place_order", { p_payload: badPayload("123") })),
);
await expectFail("relay unavailable rejected", () =>
  asRole("anon", null, (tx) =>
    rpc(tx, "place_order", {
      p_payload: badPayload("0550112234", { customer: { wilaya_code: "15", city_id: 1 }, delivery: { method: "relay" } }),
    }),
  ),
);
await expectFail("wrong municipality rejected", () =>
  asRole("anon", null, (tx) =>
    rpc(tx, "place_order", { p_payload: badPayload("0550112235", { customer: { wilaya_code: "31" } }) }),
  ),
);
await expectFail("out-of-stock product rejected", () =>
  asRole("anon", null, (tx) =>
    rpc(tx, "place_order", {
      p_payload: badPayload("0550112236", { items: [{ product_id: "30000000-0000-4000-8000-000000000014", quantity: 1 }] }),
    }),
  ),
);
await expectFail("invalid promo rejected at checkout", () =>
  asRole("anon", null, (tx) =>
    rpc(tx, "place_order", { p_payload: { ...badPayload("0550112237"), promo_code: "FROST25" } }),
  ),
);
await expectFail("unexpected payload fields rejected", () =>
  asRole("anon", null, (tx) =>
    rpc(tx, "place_order", { p_payload: badPayload("0550112238", { extra: { total: 1 } }) }),
  ),
);
await expectFail("oversized customer name rejected", () =>
  asRole("anon", null, (tx) =>
    rpc(tx, "place_order", { p_payload: badPayload("0550112239", { customer: { full_name: "A".repeat(200) } }) }),
  ),
);
await expectFail("excessive quantity rejected", () =>
  asRole("anon", null, (tx) =>
    rpc(tx, "place_order", {
      p_payload: badPayload("0550112240", { items: [{ product_id: "30000000-0000-4000-8000-000000000001", quantity: 51 }] }),
    }),
  ),
);
await expectFail("malformed product id rejected cleanly", () =>
  asRole("anon", null, (tx) =>
    rpc(tx, "place_order", {
      p_payload: badPayload("0550112241", { items: [{ product_id: "not-a-uuid", quantity: 1 }] }),
    }),
  ),
);

console.log("Newsletter & reviews");
const sub1 = await asRole("anon", null, (tx) => rpc(tx, "subscribe_newsletter", { p_email: "NEWS@Example.dz", p_locale: "en", p_source: "footer" }));
const sub2 = await asRole("anon", null, (tx) => rpc(tx, "subscribe_newsletter", { p_email: "news@example.dz", p_locale: "fr", p_source: "checkout" }));
check("newsletter RPC subscribes", sub1.subscribed === true && sub2.subscribed === true);
const subCount = Number((await db.query("select count(*)::int c from public.newsletter_subscribers where lower(email)='news@example.dz'")).rows[0].c);
check("newsletter email is case-insensitively unique", subCount === 1);
const review = await asRole("anon", null, (tx) =>
  rpc(tx, "submit_review", {
    p_product_id: "30000000-0000-4000-8000-000000000001",
    p_author_name: "Test Buyer",
    p_rating: 5,
    p_title: "Great",
    p_body: "Really good machine, quiet and fast.",
  }),
);
check("review submitted as pending", review.status === "pending");

console.log("Staff permissions & RPCs");
await expectFail("support cannot read sensitive dashboard metrics", () =>
  asRole("authenticated", SUPPORT_ID, (tx) => rpc(tx, "get_dashboard_metrics", { p_days: 30 })),
);
const dashManager = await asRole("authenticated", MANAGER_ID, (tx) => rpc(tx, "get_dashboard_metrics", { p_days: 30 }));
check("manager can read dashboard metrics", typeof dashManager?.current?.revenue === "number" && Array.isArray(dashManager?.revenue_series));
check("dashboard series has 30 points", dashManager.revenue_series.length === 30);
check("top products populated", dashManager.top_products.length > 0);
check("recent orders populated", dashManager.recent_orders.length > 0);

await expectFail("support cannot adjust stock", () =>
  asRole("authenticated", SUPPORT_ID, (tx) =>
    rpc(tx, "admin_adjust_stock", { p_product_id: "30000000-0000-4000-8000-000000000001", p_delta: 5, p_reason: "restock", p_note: "test" }),
  ),
);
const adjusted = await asRole("authenticated", MANAGER_ID, (tx) =>
  rpc(tx, "admin_adjust_stock", { p_product_id: "30000000-0000-4000-8000-000000000001", p_delta: 5, p_reason: "restock", p_note: "test" }),
);
check("manager can adjust stock", adjusted.stock === afterStock + 5);
await expectFail("stock cannot go negative", () =>
  asRole("authenticated", MANAGER_ID, (tx) =>
    rpc(tx, "admin_adjust_stock", { p_product_id: "30000000-0000-4000-8000-000000000001", p_delta: -99999, p_reason: "damage", p_note: "test" }),
  ),
);
const supportUpdate = await asRole("authenticated", SUPPORT_ID, (tx) => tx.query("update public.products set price=1 where sku='NP-1001' returning id"));
check("support cannot update products via REST", supportUpdate.rows.length === 0);
const managerUpdate = await asRole("authenticated", MANAGER_ID, (tx) => tx.query("update public.products set price=price where sku='NP-1001' returning id"));
check("manager can update products", managerUpdate.rows.length === 1);
await expectFail("manager cannot update stock through direct REST UPDATE", () =>
  asRole("authenticated", MANAGER_ID, (tx) => tx.query("update public.products set stock=stock+1 where sku='NP-1001' returning id")),
);
await expectFail("managers cannot bypass order workflow via direct UPDATE", () =>
  asRole("authenticated", MANAGER_ID, (tx) => tx.query("update public.orders set total=1 where id=$1 returning id", [placed.order_id])),
);
await expectFail("support cannot promote staff", () =>
  asRole("authenticated", SUPPORT_ID, (tx) =>
    rpc(tx, "admin_set_staff_role", { p_profile_id: SUPPORT_ID, p_role: "admin", p_is_active: true }),
  ),
);
await expectFail("admin cannot grant admin role (owner only)", () =>
  asRole("authenticated", ADMIN_ID, (tx) =>
    rpc(tx, "admin_set_staff_role", { p_profile_id: SUPPORT_ID, p_role: "admin", p_is_active: true }),
  ),
);
await expectFail("admin cannot manage staff accounts at all (owner only)", () =>
  asRole("authenticated", ADMIN_ID, (tx) =>
    rpc(tx, "admin_set_staff_role", { p_profile_id: SUPPORT_ID, p_role: "manager", p_is_active: true }),
  ),
);
const adminDenied = await asRole("authenticated", ADMIN_ID, async (tx) => {
  const rows = await tx.query("select role from public.profiles where id = $1", [SUPPORT_ID]);
  return rows.rows[0]?.role;
});
check("admin cannot change roles directly through profiles", adminDenied === "support");
await expectFail("owner cannot demote self", () =>
  asRole("authenticated", OWNER_ID, (tx) =>
    rpc(tx, "admin_set_staff_role", { p_profile_id: OWNER_ID, p_role: "admin", p_is_active: true }),
  ),
);
const promoted = await asRole("authenticated", OWNER_ID, (tx) =>
  rpc(tx, "admin_set_staff_role", { p_profile_id: SUPPORT_ID, p_role: "manager", p_is_active: true }),
);
check("owner can change roles", promoted.role === "manager");
await asRole("authenticated", OWNER_ID, (tx) =>
  rpc(tx, "admin_set_staff_role", { p_profile_id: SUPPORT_ID, p_role: "support", p_is_active: true }),
);

console.log("Order lifecycle");
const confirm = await asRole("authenticated", SUPPORT_ID, (tx) =>
  rpc(tx, "admin_update_order_status", {
    p_order_id: placed.order_id,
    p_status: "confirmed",
    p_note: "Confirmed",
    p_customer_note: "We will call you before delivery.",
  }),
);
check("pending -> confirmed", confirm.status === "confirmed");
const confirmEvents = await db.query("select note, customer_note from public.order_events where order_id = $1 order by id", [placed.order_id]);
const confirmEvent = confirmEvents.rows[confirmEvents.rows.length - 1];
check(
  "status change keeps internal note separate from customer note",
  confirmEvent.note === "Confirmed" && confirmEvent.customer_note === "We will call you before delivery.",
  JSON.stringify(confirmEvent),
);
const tracking = await asRole("authenticated", SUPPORT_ID, (tx) =>
  rpc(tx, "admin_set_order_tracking", { p_order_id: placed.order_id, p_carrier: "Yalidine", p_tracking_number: "YAL-123456" }),
);
check("staff can set carrier and tracking number", tracking.carrier === "Yalidine" && tracking.tracking_number === "YAL-123456");
const trackedAfter = await asRole("anon", null, (tx) =>
  rpc(tx, "track_order", { p_order_number: placed.order_number, p_phone: "0550112233" }),
);
check(
  "track_order returns carrier, tracking number and customer timeline",
  trackedAfter.carrier === "Yalidine" &&
    trackedAfter.tracking_number === "YAL-123456" &&
    trackedAfter.events.some((e) => e.note === "We will call you before delivery.") &&
    !trackedAfter.events.some((e) => e.note === "Confirmed"),
  JSON.stringify(trackedAfter.events),
);
await expectFail("confirmed -> delivered skipped transition rejected", () =>
  asRole("authenticated", SUPPORT_ID, (tx) =>
    rpc(tx, "admin_update_order_status", { p_order_id: placed.order_id, p_status: "delivered", p_note: "" }),
  ),
);
const cancel = await asRole("authenticated", SUPPORT_ID, (tx) =>
  rpc(tx, "admin_update_order_status", { p_order_id: placed.order_id, p_status: "cancelled", p_note: "Test cancel" }),
);
check("confirmed -> cancelled", cancel.status === "cancelled");
const restored = Number((await db.query("select stock from public.products where sku='NP-1001'")).rows[0].stock);
check("cancellation restores stock", restored === afterStock + 5 + 2);
await expectFail("terminal order cannot reopen", () =>
  asRole("authenticated", OWNER_ID, (tx) =>
    rpc(tx, "admin_update_order_status", { p_order_id: placed.order_id, p_status: "pending", p_note: "" }),
  ),
);
await expectFail("cancelled order cannot be marked paid", () =>
  asRole("authenticated", SUPPORT_ID, (tx) =>
    rpc(tx, "admin_update_payment_status", { p_order_id: placed.order_id, p_payment_status: "paid" }),
  ),
);

console.log("MFA assurance enforcement");
const managerAal1 = await asRole(
  "authenticated", MANAGER_ID,
  (tx) => tx.query("select public.is_manager() as allowed"),
  { aal: "aal1" },
);
check("verified TOTP factor requires AAL2", managerAal1.rows[0]?.allowed === false);
const managerAal2 = await asRole(
  "authenticated", MANAGER_ID,
  (tx) => tx.query("select public.is_manager() as allowed"),
  { aal: "aal2" },
);
check("verified TOTP and AAL2 retain manager access", managerAal2.rows[0]?.allowed === true);
await db.query("delete from auth.mfa_factors where user_id = $1", [SUPPORT_ID]);
const supportWithoutFactor = await asRole(
  "authenticated", SUPPORT_ID,
  (tx) => tx.query("select public.is_staff() as allowed"),
  { aal: "aal2" },
);
check("staff without verified TOTP is denied even with AAL2 claim", supportWithoutFactor.rows[0]?.allowed === false);
await expectFail("authenticated cannot invoke guest-only checkout RPC", () =>
  asRole("authenticated", MANAGER_ID, (tx) => rpc(tx, "place_order", { p_payload: {} })),
);

console.log("Storefront & ops expansion (attributes, profit, COD risk, guest cancel, restock, audit)");
const asAnonIp = (ip, fn) =>
  db.transaction(async (tx) => {
    await tx.exec("set local role anon");
    await tx.query("select set_config('request.headers', $1, true)", [JSON.stringify({ "x-forwarded-for": ip })]);
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "anon" })]);
    return fn(tx);
  });
async function placeGuestOrder(phone, ip, idemKey, qty = 1) {
  const payload = {
    customer: { ...customerPayload, phone },
    delivery: { method: "home" },
    items: [{ product_id: "30000000-0000-4000-8000-000000000001", quantity: qty }],
    promo_code: null,
    payment_method: "cod",
    notes: "",
    idempotency_key: idemKey,
  };
  return asAnonIp(ip, (tx) => rpc(tx, "place_order", { p_payload: payload }));
}

// Structured attributes derived from specs + explicit column grants
const cpuAttrs = await db.query(
  "select p.attributes from public.products p join public.categories c on c.id = p.category_id where c.slug = 'processeurs' and p.attributes->>'socket' is not null limit 1",
);
check("CPU attributes derived socket", ["AM5", "AM4", "LGA1700", "LGA1851"].includes(cpuAttrs.rows[0]?.attributes?.socket), JSON.stringify(cpuAttrs.rows[0]));
const psuAttrs = await db.query(
  "select p.attributes from public.products p join public.categories c on c.id = p.category_id where c.slug = 'alimentations' limit 1",
);
check("PSU attributes derived rated watts", Number(psuAttrs.rows[0]?.attributes?.powerW) >= 200, JSON.stringify(psuAttrs.rows[0]));
await expectFail("anon cannot update attributes", () =>
  asRole("anon", null, (tx) => tx.query("update public.products set attributes = '{}'::jsonb where sku = 'NP-1001'")),
);
const mgrAttr = await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.products set attributes = attributes || '{\"socket\":\"AM5\"}'::jsonb where sku = 'NP-1001' returning id"),
);
check("manager can update product attributes column", mgrAttr.rows.length === 1);

// Guest self-cancellation restores stock once and blocks non-owners / non-pending orders
const stockBeforeCancel = Number((await db.query("select stock from public.products where id='30000000-0000-4000-8000-000000000001'")).rows[0].stock);
const cancelOrder = await placeGuestOrder("0551234567", "203.0.113.44", "cancel-test-idem-0001", 2);
const stockDuringCancel = Number((await db.query("select stock from public.products where id='30000000-0000-4000-8000-000000000001'")).rows[0].stock);
check("guest cancel test order reserves stock", stockDuringCancel === stockBeforeCancel - 2);
const wrongCancel = await asAnonIp("203.0.113.45", (tx) =>
  rpc(tx, "cancel_guest_order", { p_order_number: cancelOrder.order_number, p_phone: "0599999999" }),
);
check("wrong phone cannot cancel guest order", wrongCancel.ok === false);
const goodCancel = await asAnonIp("203.0.113.44", (tx) =>
  rpc(tx, "cancel_guest_order", { p_order_number: cancelOrder.order_number, p_phone: "+213551234567" }),
);
const stockAfterCancel = Number((await db.query("select stock from public.products where id='30000000-0000-4000-8000-000000000001'")).rows[0].stock);
check("guest self-cancel succeeds and restores stock", goodCancel.ok === true && stockAfterCancel === stockBeforeCancel, JSON.stringify({ goodCancel, stockBeforeCancel, stockAfterCancel }));
const secondCancel = await asAnonIp("203.0.113.44", (tx) =>
  rpc(tx, "cancel_guest_order", { p_order_number: cancelOrder.order_number, p_phone: "0551234567" }),
);
const stockAfterSecondCancel = Number((await db.query("select stock from public.products where id='30000000-0000-4000-8000-000000000001'")).rows[0].stock);
check("cancelling twice never double-restores stock", secondCancel.ok === false && stockAfterSecondCancel === stockBeforeCancel);
await expectFail("authenticated staff token cannot call guest cancel RPC", () =>
  asRole("authenticated", SUPPORT_ID, (tx) =>
    rpc(tx, "cancel_guest_order", { p_order_number: cancelOrder.order_number, p_phone: "0551234567" }),
  ),
);

// COD risk tier escalation from 2 cancelled orders
const riskPhone = "0552223344";
const ro1 = await placeGuestOrder(riskPhone, "203.0.113.60", "risk-order-key-00001", 1);
await asRole("authenticated", MANAGER_ID, (tx) =>
  rpc(tx, "admin_update_order_status", { p_order_id: ro1.order_id, p_status: "cancelled", p_note: "", p_customer_note: "" }),
);
const ro2 = await placeGuestOrder(riskPhone, "203.0.113.60", "risk-order-key-00002", 1);
await asAnonIp("203.0.113.60", (tx) => rpc(tx, "cancel_guest_order", { p_order_number: ro2.order_number, p_phone: riskPhone }));
const ro3 = await placeGuestOrder(riskPhone, "203.0.113.60", "risk-order-key-00003", 1);
const ro3Row = await db.query("select cod_risk_level, cod_prior_cancelled, cod_prior_orders from public.orders where id = $1", [ro3.order_id]);
check("third order for repeat canceller flagged high COD risk", ro3Row.rows[0]?.cod_risk_level === "high" && Number(ro3Row.rows[0]?.cod_prior_cancelled) === 2, JSON.stringify(ro3Row.rows[0]));
const ro3Track = await asAnonIp("203.0.113.61", (tx) => rpc(tx, "track_order", { p_order_number: ro3.order_number, p_phone: riskPhone }));
check("track_order does not expose COD risk fields to guests", ro3Track && !("cod_risk_level" in ro3Track));
const codStats = await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("select * from public.get_customer_cod_stats() where phone = $1", [riskPhone]),
);
check("staff reads COD stats with high risk tier", codStats.rows[0]?.risk_level === "high");
await expectFail("anon cannot call customer COD stats RPC", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.get_customer_cod_stats()")),
);

// Immutable unit_cost snapshot & profit dashboard fields
const unitCostAtOrder = Number(
  (await db.query("select unit_cost from public.order_items where order_id = $1 limit 1", [ro3.order_id])).rows[0]?.unit_cost,
);
check("order_items captured positive unit_cost snapshot", unitCostAtOrder > 0, unitCostAtOrder);
await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.products set cost_price = cost_price + 50000 where id = '30000000-0000-4000-8000-000000000001' returning id"),
);
const unitCostAfter = Number(
  (await db.query("select unit_cost from public.order_items where order_id = $1 limit 1", [ro3.order_id])).rows[0]?.unit_cost,
);
check("later cost_price edits never rewrite historical unit_cost", unitCostAfter === unitCostAtOrder);
await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.products set cost_price = cost_price - 50000 where id = '30000000-0000-4000-8000-000000000001' returning id"),
);
const dashProfit = await asRole("authenticated", MANAGER_ID, (tx) => rpc(tx, "get_dashboard_metrics", { p_days: 30 }));
check("dashboard metrics include profit and margin_pct", Number.isFinite(Number(dashProfit.current?.profit)) && Number(dashProfit.current?.margin_pct) > 0 && Number(dashProfit.current?.margin_pct) < 100, JSON.stringify(dashProfit.current));

// Audit log triggers, severity warning on big price drops, manager-only RLS
const auditBeforeStock = Number((await db.query("select count(*) as n from public.admin_audit_log")).rows[0].n);
await db.query("update public.products set stock = stock + 1 where sku = 'NP-1001'");
await db.query("update public.products set stock = stock - 1 where sku = 'NP-1001'");
const auditAfterStock = Number((await db.query("select count(*) as n from public.admin_audit_log")).rows[0].n);
check("stock-only changes are not duplicated into audit log", auditBeforeStock === auditAfterStock);
await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.products set price = 100000 where sku = 'NP-1001' returning id"),
);
const warnAudit = await db.query(
  "select action, entity_table, severity, actor_id, changes->'price'->>'to' as new_price from public.admin_audit_log order by id desc limit 1",
);
check(">50% price drop writes warning audit row with actor", warnAudit.rows[0]?.severity === "warning" && warnAudit.rows[0]?.actor_id === MANAGER_ID && Number(warnAudit.rows[0]?.new_price) === 100000, JSON.stringify(warnAudit.rows[0]));
await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.products set price = 349900 where sku = 'NP-1001' returning id"),
);
const supportAuditCount = await asRole("authenticated", SUPPORT_ID, (tx) =>
  tx.query("select count(*)::int as n from public.admin_audit_log"),
);
check("support role is denied rows in admin audit log by RLS", Number(supportAuditCount.rows[0]?.n) === 0);
await expectFail("anon cannot read admin audit log", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.admin_audit_log")),
);
await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.store_settings set contact_phone = '0550000999' where id = 1 returning id"),
);
await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.store_settings set contact_phone = '' where id = 1 returning id"),
);

// Back-in-stock alerts (guest-only RPC, deduplicated pending requests, staff management)
await db.query("update public.products set stock = 0 where id = '30000000-0000-4000-8000-000000000005'");
const outProductId = "30000000-0000-4000-8000-000000000005";
const ra1 = await asAnonIp("203.0.113.80", (tx) => rpc(tx, "request_restock_alert", { p_product_id: outProductId, p_phone: "0556677889" }));
const ra2 = await asAnonIp("203.0.113.80", (tx) => rpc(tx, "request_restock_alert", { p_product_id: outProductId, p_phone: "0556677889" }));
check("restock alert registers once then deduplicates", ra1.ok === true && ra1.already_registered === false && ra2.already_registered === true, JSON.stringify({ ra1, ra2 }));
await expectFail("anon cannot select restock phone numbers directly", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.restock_notifications")),
);
await expectFail("authenticated token cannot call guest restock RPC", () =>
  asRole("authenticated", SUPPORT_ID, (tx) => rpc(tx, "request_restock_alert", { p_product_id: outProductId, p_phone: "0556677889" })),
);
const staffRestock = await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("select id from public.restock_notifications where phone = $1", ["0556677889"]),
);
check("staff can read pending restock requests via RLS", staffRestock.rows.length === 1);
const markedRestock = await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("select public.admin_mark_restock_notified($1::uuid[]) as r", [[staffRestock.rows[0].id]]),
);
check("staff can mark restock alerts as notified", Number(markedRestock.rows[0]?.r?.updated) === 1);
await db.query("update public.products set stock = 12 where id = '30000000-0000-4000-8000-000000000005'");

console.log("Manual POS orders, verified reviews, RMA & serials, auto-expiry, suppliers");
const PID_A = "30000000-0000-4000-8000-000000000001";
const PID_B = "30000000-0000-4000-8000-000000000005";

// 1. Manual staff order creation
await expectFail("anon cannot create manual POS orders", () =>
  asRole("anon", null, (tx) => rpc(tx, "admin_create_order", { p_order: {} })),
);
const manualPayload = {
  customer: { full_name: "Phone Buyer", phone: "0551113333", wilaya_code: "16", address: "12 Rue Didouche" },
  delivery: { method: "home" },
  items: [{ product_id: PID_A, quantity: 2 }],
  payment_method: "cod",
  payment_status: "paid",
  source: "walk-in",
  status: "confirmed",
  notes: "POS sale",
  delivery_fee_override: 0,
};
const stockBeforePos = Number((await db.query("select stock from public.products where id=$1", [PID_A])).rows[0].stock);
const posOrder = await asRole("authenticated", MANAGER_ID, (tx) => rpc(tx, "admin_create_order", { p_order: manualPayload }));
const stockAfterPos = Number((await db.query("select stock from public.products where id=$1", [PID_A])).rows[0].stock);
check("staff creates walk-in POS order with server prices & fee override", /^NP-/.test(posOrder.order_number) && Number(posOrder.subtotal) > 0 && Number(posOrder.delivery_fee) === 0 && posOrder.status === "confirmed", JSON.stringify(posOrder));
check("POS order decrements stock by exact quantity", stockAfterPos === stockBeforePos - 2);
const posMeta = await db.query("select source, payment_status, (select product_brand from order_items where order_id=o.id limit 1) as brand, (select unit_cost from order_items where order_id=o.id limit 1) as cost from orders o where id=$1", [posOrder.order_id]);
check("POS order records admin source, walk-in channel, paid status, brand and cost snapshot", posMeta.rows[0]?.source === "admin" && posOrder.channel === "walk-in" && posMeta.rows[0]?.payment_status === "paid" && Number(posMeta.rows[0]?.cost) > 0 && Boolean(posMeta.rows[0]?.brand), JSON.stringify({ meta: posMeta.rows[0], ch: posOrder.channel }));
await expectFail("manual order rejects quantity exceeding stock", () =>
  asRole("authenticated", MANAGER_ID, (tx) =>
    rpc(tx, "admin_create_order", { p_order: { ...manualPayload, items: [{ product_id: PID_A, quantity: 999999 }] } }),
  ),
);
await expectFail("manual order rejects storefront source spoofing", () =>
  asRole("authenticated", MANAGER_ID, (tx) =>
    rpc(tx, "admin_create_order", { p_order: { ...manualPayload, source: "storefront" } }),
  ),
);

// 2. Verified purchase reviews
const seedOrder = await db.query("select order_number, customer_phone from public.orders where id = '50000000-0000-4000-8000-000000000001'");
const seedOrderNumber = seedOrder.rows[0].order_number;
const seedOrderPhone = seedOrder.rows[0].customer_phone;
const vReview = await asAnonIp("203.0.114.10", (tx) =>
  rpc(tx, "submit_review", { p_product_id: PID_A, p_author_name: "Karim B.", p_rating: 5, p_title: "Solid", p_body: "Excellent machine, runs everything smoothly.", p_order_number: seedOrderNumber, p_phone: seedOrderPhone }),
);
check("review with matching delivered order is verified", vReview.is_verified === true, JSON.stringify(vReview));
await expectFail("second verified review for same order item is rejected", () =>
  asAnonIp("203.0.114.11", (tx) =>
    rpc(tx, "submit_review", { p_product_id: PID_A, p_author_name: "Karim B.", p_rating: 5, p_title: "Again", p_body: "Trying to post a duplicate verified review.", p_order_number: seedOrderNumber, p_phone: seedOrderPhone }),
  ),
);
await expectFail("unverified order or wrong phone review rejected", () =>
  asAnonIp("203.0.114.12", (tx) =>
    rpc(tx, "submit_review", { p_product_id: PID_A, p_author_name: "Imposter", p_rating: 1, p_title: "Fake", p_body: "Trying to fake a verified purchase review.", p_order_number: seedOrderNumber, p_phone: "0599999999" }),
  ),
);
const plainReview = await asAnonIp("203.0.114.13", (tx) =>
  rpc(tx, "submit_review", { p_product_id: PID_A, p_author_name: "Guest Viewer", p_rating: 4, p_title: "Looks good", p_body: "Nice design without buying here." }),
);
check("legacy unverified review without order info still works", plainReview.is_verified === false && plainReview.status === "pending");

// 3. RMA & serials
const itemRow = await db.query("select id from public.order_items where order_id = '50000000-0000-4000-8000-000000000001' and product_id = $1 limit 1", [PID_A]);
const itemId = Number(itemRow.rows[0].id);
const serialRes = await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("select public.admin_set_item_serials($1::bigint, $2::text[]) as s", [itemId, ["SN-001", "SN-001", " SN-002 "]]),
);
check("staff sets cleaned deduplicated item serials via RPC", JSON.stringify(serialRes.rows[0].s) === JSON.stringify(["SN-001", "SN-002"]), JSON.stringify(serialRes.rows[0]));

const rma1 = await asAnonIp("203.0.114.20", (tx) =>
  rpc(tx, "request_rma", { p_order_number: seedOrderNumber, p_phone: seedOrderPhone, p_order_item_id: itemId, p_reason: "Fan makes loud noise after two months of use." }),
);
check("guest submits RMA request on delivered order item", rma1.ok === true && String(rma1.reference).startsWith("RMA-"), JSON.stringify(rma1));
await expectFail("RMA request on non-delivered order is rejected", () =>
  asAnonIp("203.0.114.21", (tx) =>
    rpc(tx, "request_rma", { p_order_number: posOrder.order_number, p_phone: "0551113333", p_order_item_id: itemId, p_reason: "Trying on non delivered order" }),
  ),
);
await expectFail("anon cannot select rma_requests table directly", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.rma_requests")),
);
const trackRmaOk = await asAnonIp("203.0.114.22", (tx) => rpc(tx, "track_rma", { p_order_number: seedOrderNumber, p_phone: seedOrderPhone }));
const trackRmaBad = await asAnonIp("203.0.114.23", (tx) => rpc(tx, "track_rma", { p_order_number: seedOrderNumber, p_phone: "0599999999" }));
check("track_rma returns own RMAs only to matching phone", Array.isArray(trackRmaOk) && trackRmaOk.length >= 1 && Array.isArray(trackRmaBad) && trackRmaBad.length === 0);
const rmaId = (await db.query("select id from public.rma_requests where reference = $1", [rma1.reference])).rows[0].id;
await asRole("authenticated", MANAGER_ID, (tx) =>
  rpc(tx, "admin_update_rma_status", { p_id: rmaId, p_status: "received", p_customer_note: "Bring it to the shop or send via courier.", p_internal_note: "Checked box on arrival" }),
);
const trackRmaAfter = await asAnonIp("203.0.114.24", (tx) => rpc(tx, "track_rma", { p_order_number: seedOrderNumber, p_phone: seedOrderPhone }));
check("customer sees updated RMA status and staff note", trackRmaAfter.some(r => r.reference === rma1.reference && r.status === "received" && r.customer_note.includes("courier")));
await expectFail("admin_update_rma_status rejects unknown status", () =>
  asRole("authenticated", MANAGER_ID, (tx) => rpc(tx, "admin_update_rma_status", { p_id: rmaId, p_status: "bogus" })),
);
const trackedItemIds = await asAnonIp("203.0.114.25", (tx) => rpc(tx, "track_order", { p_order_number: seedOrderNumber, p_phone: seedOrderPhone }));
check("track_order items expose item id for review/RMA UI", trackedItemIds && trackedItemIds.items.length > 0 && "id" in trackedItemIds.items[0]);

// 4. Auto-expiry of stale pending orders
const stockBeforeStale = Number((await db.query("select stock from public.products where id=$1", [PID_A])).rows[0].stock);
const staleOrder = await placeGuestOrder("0557776665", "203.0.114.30", "stale-order-idem-00001", 2);
const freshPending = await placeGuestOrder("0557776666", "203.0.114.31", "fresh-order-idem-0001", 1);
await db.query("update public.orders set created_at = now() - interval '4 days' where id = $1", [staleOrder.order_id]);
await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.store_settings set pending_order_expiry_hours = 48 where id = 1 returning id"),
);
const expiredCount = await asRole("authenticated", MANAGER_ID, (tx) => rpc(tx, "admin_expire_stale_orders"));
const staleRow = await db.query("select status from public.orders where id = $1", [staleOrder.order_id]);
const freshRow = await db.query("select status from public.orders where id = $1", [freshPending.order_id]);
const stockAfterExpiry = Number((await db.query("select stock from public.products where id=$1", [PID_A])).rows[0].stock);
check("expiry sweep cancels only stale pending orders and restores their stock", expiredCount >= 1 && staleRow.rows[0]?.status === "cancelled" && freshRow.rows[0]?.status === "pending" && stockAfterExpiry === stockBeforeStale - 1, JSON.stringify({ expiredCount, stockBeforeStale, stockAfterExpiry, stale: staleRow.rows[0], fresh: freshRow.rows[0] }));
await expectFail("anon cannot trigger staff expiry sweep RPC", () =>
  asRole("anon", null, (tx) => tx.query("select public.admin_expire_stale_orders()")),
);

// 5. Suppliers CRUD & product supplier_id grants
const supInsert = await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("insert into public.suppliers (name, phone, lead_time_days) values ('Test Supplier DZ', '0551000000', 5) returning id"),
);
const supId = supInsert.rows[0]?.id;
check("manager creates supplier", Boolean(supId));
await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.products set supplier_id = $1 where id = $2 returning id", [supId, PID_B]),
);
const supCheck = await db.query("select supplier_id from public.products where id = $1", [PID_B]);
check("manager assigns supplier_id to product via REST", supCheck.rows[0]?.supplier_id === supId);
await expectFail("anon cannot read suppliers table", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.suppliers")),
);
await expectFail("anon cannot update supplier_id on products", () =>
  asRole("anon", null, (tx) => tx.query("update public.products set supplier_id = null")),
);
const supSupport = await asRole("authenticated", SUPPORT_ID, (tx) => tx.query("select count(*)::int as n from public.suppliers"));
check("support role cannot read suppliers via manager policy", Number(supSupport.rows[0]?.n) === 0);
await asRole("authenticated", MANAGER_ID, (tx) => tx.query("delete from public.suppliers where id = $1", [supId]));

const CITY16 = Number((await db.query("select id from public.cities where wilaya_code = '16' order by name_fr limit 1")).rows[0].id);
console.log("Guide slugs, pickup, pre-orders, Q&A, price alerts, saved carts, invoices, promo limits, finance, COD remittance, unsubscribe");
const asMgr = (fn) => asRole("authenticated", MANAGER_ID, fn);
const asSupport = (fn) => asRole("authenticated", SUPPORT_ID, fn);
const asSup = asSupport;
const runAnon = (ip, fn) =>
  db.transaction(async (tx) => {
    await tx.exec("set local role anon");
    await tx.query("select set_config('request.headers', $1, true)", [JSON.stringify({ "x-forwarded-for": ip })]);
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "anon" })]);
    return fn(tx);
  });

// Guides slugs
const guideSlugs = await db.query("select count(*)::int as total, count(distinct slug)::int as uniq, count(*) filter (where slug is null or slug = '')::int as empty from public.buying_guides");
check("all seeded guides have unique non-empty slugs", guideSlugs.rows[0].total === guideSlugs.rows[0].uniq && guideSlugs.rows[0].empty === 0, JSON.stringify(guideSlugs.rows[0]));
const gInsert = await db.query("insert into public.buying_guides (title, body, sort_order, is_active) values ('{\"en\":\"Custom GPU Guide\",\"fr\":\"Guide GPU\",\"ar\":\"دليل\"}', '{\"en\":\"Body\",\"fr\":\"Corps\",\"ar\":\"نص\"}'::jsonb, 99, true) returning id, slug");
check("guide insert without slug auto-generates slug", typeof gInsert.rows[0].slug === "string" && gInsert.rows[0].slug.startsWith("custom-gpu-guide"), JSON.stringify(gInsert.rows[0]));

// Pickup delivery
const pickupOrder = await runAnon("203.0.113.201", (tx) =>
  rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Pickup Buyer", phone: "0552220001", wilaya_code: "16" },
      delivery: { method: "pickup" },
      items: [{ product_id: PID_B, quantity: 1 }],
      payment_method: "cod",
      notes: "",
      idempotency_key: "pickup-test-000000000001",
    },
  }),
);
const pickupRow = (await db.query("select delivery_method, delivery_fee, city_id, address from public.orders where id = $1", [pickupOrder.order_id])).rows[0];
check("guest pickup order places with 0 delivery fee and pickup address", pickupRow.delivery_method === "pickup" && Number(pickupRow.delivery_fee) === 0 && Boolean(pickupRow.city_id) && pickupRow.address.startsWith("Retrait en magasin"), JSON.stringify(pickupRow));

await db.query("update public.store_settings set pickup_enabled = false where id = 1");
await expectFail("pickup orders rejected when pickup_enabled=false", () =>
  runAnon("203.0.113.202", (tx) =>
    rpc(tx, "place_order", {
      p_payload: {
        customer: { full_name: "Pickup Buyer2", phone: "0552220002", wilaya_code: "16" },
        delivery: { method: "pickup" },
        items: [{ product_id: PID_B, quantity: 1 }],
        payment_method: "cod",
        idempotency_key: "pickup-test-000000000002",
      },
    }),
  ),
);
await db.query("update public.store_settings set pickup_enabled = true where id = 1");

// Pre-orders: stock untouched on buy and on cancel
const preorderPid = "30000000-0000-4000-8000-000000000020";
await db.query("update public.products set stock = 0, preorder_enabled = true, preorder_eta_days = 14, preorder_deposit = 5000 where id = $1", [preorderPid]);
const preOrder = await runAnon("203.0.113.203", (tx) =>
  rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "PreOrder Buyer", phone: "0552220003", wilaya_code: "16" },
      delivery: { method: "pickup" },
      items: [{ product_id: preorderPid, quantity: 2 }],
      payment_method: "cod",
      idempotency_key: "preorder-test-000000000001",
    },
  }),
);
const preItem = (await db.query("select is_preorder, preorder_eta_days, unit_cost from public.order_items where order_id = $1", [preOrder.order_id])).rows[0];
const stockAfterPre = (await db.query("select stock from public.products where id = $1", [preorderPid])).rows[0].stock;
check("pre-order line flagged is_preorder with ETA and does not deduct stock", preItem.is_preorder === true && preItem.preorder_eta_days === 14 && stockAfterPre === 0, JSON.stringify({ preItem, stockAfterPre }));

await asMgr((tx) => rpc(tx, "admin_update_order_status", { p_order_id: preOrder.order_id, p_status: "confirmed" }));
await asMgr((tx) => rpc(tx, "admin_update_order_status", { p_order_id: preOrder.order_id, p_status: "cancelled" }));
const stockAfterPreCancel = (await db.query("select stock from public.products where id = $1", [preorderPid])).rows[0].stock;
check("cancelling pre-order does not create phantom stock", stockAfterPreCancel === 0, String(stockAfterPreCancel));

// Mixed bag: in-stock + pre-order; cancel restores only in-stock item
await db.query("update public.products set stock = 5 where id = $1", [PID_B]);
const mixedOrder = await runAnon("203.0.113.204", (tx) =>
  rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Mixed Buyer", phone: "0552220004", wilaya_code: "16" },
      delivery: { method: "pickup" },
      items: [{ product_id: PID_B, quantity: 2 }, { product_id: preorderPid, quantity: 1 }],
      payment_method: "cod",
      idempotency_key: "mixed-test-0000000000001",
    },
  }),
);
const stockMixedBefore = (await db.query("select stock from public.products where id = $1", [PID_B])).rows[0].stock;
await asMgr((tx) => rpc(tx, "admin_update_order_status", { p_order_id: mixedOrder.order_id, p_status: "cancelled" }));
const stockMixedAfter = (await db.query("select stock from public.products where id = $1", [PID_B])).rows[0].stock;
const stockPreMixedAfter = (await db.query("select stock from public.products where id = $1", [preorderPid])).rows[0].stock;
check("mixed order deducts/restores only non-preorder stock", stockMixedBefore === 3 && stockMixedAfter === 5 && stockPreMixedAfter === 0, JSON.stringify({ stockMixedBefore, stockMixedAfter, stockPreMixedAfter }));

// Product Q&A
await expectFail("anon cannot select product_questions table directly", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.product_questions")),
);
const qRes = await runAnon("203.0.113.205", (tx) => rpc(tx, "submit_product_question", { p_product_id: PID_B, p_author_name: "Karim", p_question: "Est-ce compatible avec une alimentation 650W ?", p_phone: "0552220005" }));
check("guest question submitted in pending status", Boolean(qRes.id));
const qPublicBefore = await runAnon("203.0.113.206", (tx) => rpc(tx, "get_product_questions", { p_product_id: PID_B }));
check("unanswered pending question hidden from public Q&A", !qPublicBefore.some((q) => q.id === qRes.id));
await expectFail("anon cannot answer questions", () =>
  asRole("anon", null, (tx) => rpc(tx, "admin_answer_question", { p_question_id: qRes.id, p_answer: "Oui" })),
);
await asMgr((tx) => rpc(tx, "admin_answer_question", { p_question_id: qRes.id, p_answer: "Oui, 650W suffisent largement.", p_status: "answered" }));
const qPublicAfter = await runAnon("203.0.113.207", (tx) => rpc(tx, "get_product_questions", { p_product_id: PID_B }));
const pubQ = qPublicAfter.find((q) => q.id === qRes.id);
check("answered question appears publicly without phone number", Boolean(pubQ) && pubQ.answer.startsWith("Oui") && !("phone" in pubQ), JSON.stringify(pubQ));

// Price alerts
await expectFail("price alert target above current price rejected", () =>
  runAnon("203.0.113.208", (tx) => rpc(tx, "request_price_alert", { p_product_id: PID_B, p_phone: "0552220006", p_target_price: 999999999 })),
);
const curBPrice = Number((await db.query("select price from public.products where id = $1", [PID_B])).rows[0].price);
await runAnon("203.0.113.209", (tx) => rpc(tx, "request_price_alert", { p_product_id: PID_B, p_phone: "0552220006", p_target_price: Math.round(curBPrice * 0.8) }));
await runAnon("203.0.113.210", (tx) => rpc(tx, "request_price_alert", { p_product_id: PID_B, p_phone: "0552220006", p_target_price: Math.round(curBPrice * 0.75) }));
const paCount = (await db.query("select count(*)::int as n from public.price_alerts where product_id = $1 and phone = '0552220006' and status = 'active'", [PID_B])).rows[0].n;
check("duplicate active price alert upserts instead of duplicating", paCount === 1);
await expectFail("anon cannot call admin_list_price_alerts", () =>
  asRole("anon", null, (tx) => rpc(tx, "admin_list_price_alerts", {})),
);
const paListBefore = await asMgr((tx) => rpc(tx, "admin_list_price_alerts", { p_status: "active" }));
check("price alert is_target_reached false before drop", paListBefore.find((a) => a.id) && !paListBefore.find((a) => a.phone === "0552220006")?.is_target_reached);
await db.query("update public.products set price = $2 where id = $1", [PID_B, Math.round(curBPrice * 0.7)]);
const paListAfter = await asMgr((tx) => rpc(tx, "admin_list_price_alerts", { p_status: "active" }));
const paRow = paListAfter.find((a) => a.phone === "0552220006");
check("price alert is_target_reached true once price drops below target", paRow?.is_target_reached === true, JSON.stringify(paRow));
await asMgr((tx) => rpc(tx, "admin_mark_price_alerts_notified", { p_ids: `{${paRow.id}}` }));
const paStatus = (await db.query("select status from public.price_alerts where id = $1", [paRow.id])).rows[0].status;
check("admin marks price alert as notified", paStatus === "notified");
await db.query("update public.products set price = $2 where id = $1", [PID_B, curBPrice]);

// Saved carts & auto-conversion
const sc = await runAnon("203.0.113.211", (tx) => rpc(tx, "save_cart_snapshot", { p_phone: "0552220007", p_customer_name: "Saved Shopper", p_items: [{ product_id: PID_B, quantity: 2, unit_price: 1 }] }));
check("save_cart_snapshot computes server-side subtotal and returns recovery path", sc.subtotal === curBPrice * 2 && sc.cart_path.startsWith("/build?saved="), JSON.stringify(sc));
const scGet = await runAnon("203.0.113.212", (tx) => rpc(tx, "get_saved_cart", { p_token: sc.token }));
check("get_saved_cart returns items by unguessable token", scGet.found === true && scGet.items[0].quantity === 2 && scGet.items[0].id === PID_B, JSON.stringify(scGet));
await runAnon("203.0.113.213", (tx) =>
  rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Saved Shopper", phone: "0552220007", wilaya_code: "16" },
      delivery: { method: "pickup" },
      items: [{ product_id: PID_B, quantity: 1 }],
      payment_method: "cod",
      idempotency_key: "saved-convert-000000001",
    },
  }),
);
const scConv = (await db.query("select status from public.saved_carts where token = $1", [sc.token])).rows[0].status;
check("saved cart auto-marks converted after matching phone order", scConv === "converted", scConv);

// Fiscal invoices: numbering, immutability, docs, tax math, no cost leak
const invOrder = await runAnon("203.0.113.214", (tx) =>
  rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Invoice Buyer", phone: "0552220008", wilaya_code: "16", city_id: CITY16, address: "1 Rue Invoice" },
      delivery: { method: "home" },
      items: [{ product_id: PID_B, quantity: 2 }],
      payment_method: "cod",
      idempotency_key: "invoice-test-00000000001",
    },
  }),
);
const docPending = await runAnon("203.0.113.215", (tx) => rpc(tx, "get_guest_invoice", { p_order_number: invOrder.order_number, p_phone: "0552220008" }));
check("pending order guest document is a Devis quote with validity date", docPending.doc_type === "quote" && docPending.doc_number.startsWith("DEV-") && Boolean(docPending.valid_until), JSON.stringify(docPending.doc_type));
await expectFail("get_guest_invoice rejects wrong phone", () =>
  runAnon("203.0.113.216", (tx) => rpc(tx, "get_guest_invoice", { p_order_number: invOrder.order_number, p_phone: "0559999998" })),
);
await asMgr((tx) => rpc(tx, "admin_update_order_status", { p_order_id: invOrder.order_id, p_status: "confirmed" }));
const invNumAfterConfirm = (await db.query("select invoice_number from public.orders where id = $1", [invOrder.order_id])).rows[0].invoice_number;
check("order confirmation auto-issues sequential FA- invoice number", Boolean(invNumAfterConfirm) && invNumAfterConfirm.startsWith("FA-"), String(invNumAfterConfirm));
await expectFail("issued invoice_number is immutable", () =>
  db.query("update public.orders set invoice_number = 'FA-FORGED' where id = $1", [invOrder.order_id]),
);
await expectFail("unpaid order cannot print payment receipt", () =>
  runAnon("203.0.113.217", (tx) => rpc(tx, "get_guest_invoice", { p_order_number: invOrder.order_number, p_phone: "0552220008", p_doc_type: "receipt" })),
);
await db.query("update public.orders set payment_status = 'paid' where id = $1", [invOrder.order_id]);
await db.query("update public.store_settings set tax_enabled = true, tax_rate_percent = 19, rc_number = 'RC16/00-123', nif_number = '001616123456789' where id = 1");
const docTax = await runAnon("203.0.113.218", (tx) => rpc(tx, "get_guest_invoice", { p_order_number: invOrder.order_number, p_phone: "0552220008", p_doc_type: "receipt" }));
check("paid receipt available with REC- prefix and tax math balances", docTax.doc_type === "receipt" && docTax.doc_number.startsWith("REC-") && Math.abs(Number(docTax.totals.tax_base) + Number(docTax.totals.tax_amount) - Number(docTax.totals.total)) <= 0.05, JSON.stringify(docTax.totals));
check("guest document never leaks unit_cost or cost_price", !JSON.stringify(docTax).includes("unit_cost") && !JSON.stringify(docTax).includes("cost_price") && docTax.store.rc_number === "RC16/00-123");
await db.query("update public.store_settings set tax_enabled = false where id = 1");

// Promo per-customer, first-order-only, and cancellation rollback of used_count
await db.query("insert into public.promotions (code, name, discount_type, discount_value, min_order_total, status, starts_at, scope, max_uses_per_customer) values ('ONCEPERCUST', 'Once per customer', 'percent', 10, 0, 'active', now() - interval '1 hour', 'all', 1)");
const promoPreview1 = await runAnon("203.0.113.220", (tx) => rpc(tx, "validate_promotion", { p_code: "ONCEPERCUST", p_items: [{ product_id: PID_B, quantity: 1 }], p_phone: "0552220010" }));
check("validate_promotion accepts first use for fresh phone", promoPreview1.valid === true, JSON.stringify(promoPreview1));
const pOrd1 = await runAnon("203.0.113.221", (tx) =>
  rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Promo User", phone: "0552220010", wilaya_code: "16", city_id: CITY16, address: "10 Rue Promo" },
      delivery: { method: "home" }, items: [{ product_id: PID_B, quantity: 1 }], promo_code: "ONCEPERCUST", payment_method: "cod", idempotency_key: "promo-once-000000000001",
    },
  }),
);
const promoPreview2 = await runAnon("203.0.113.222", (tx) => rpc(tx, "validate_promotion", { p_code: "ONCEPERCUST", p_items: [{ product_id: PID_B, quantity: 1 }], p_phone: "0552220010" }));
check("validate_promotion rejects second use on same phone", promoPreview2.valid === false, JSON.stringify(promoPreview2));
await expectFail("place_order blocks repeat phone usage of capped promo", () =>
  runAnon("203.0.113.223", (tx) =>
    rpc(tx, "place_order", {
      p_payload: {
        customer: { full_name: "Promo User", phone: "0552220010", wilaya_code: "16", city_id: CITY16, address: "10 Rue Promo" },
        delivery: { method: "home" }, items: [{ product_id: PID_B, quantity: 1 }], promo_code: "ONCEPERCUST", payment_method: "cod", idempotency_key: "promo-once-000000000002",
      },
    }),
  ),
);
const usedAfter1 = (await db.query("select used_count from public.promotions where code = 'ONCEPERCUST'")).rows[0].used_count;
await asMgr((tx) => rpc(tx, "admin_update_order_status", { p_order_id: pOrd1.order_id, p_status: "cancelled" }));
const usedAfterCancel = (await db.query("select used_count from public.promotions where code = 'ONCEPERCUST'")).rows[0].used_count;
const redCountAfterCancel = (await db.query("select count(*)::int as n from public.promotion_redemptions where order_id = $1", [pOrd1.order_id])).rows[0].n;
check("cancelling promo order rolls back used_count and redemption ledger", usedAfter1 === 1 && usedAfterCancel === 0 && redCountAfterCancel === 0, JSON.stringify({ usedAfter1, usedAfterCancel, redCountAfterCancel }));
await runAnon("203.0.113.224", (tx) =>
  rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Promo User", phone: "0552220010", wilaya_code: "16", city_id: CITY16, address: "10 Rue Promo" },
      delivery: { method: "home" }, items: [{ product_id: PID_B, quantity: 1 }], promo_code: "ONCEPERCUST", payment_method: "cod", idempotency_key: "promo-once-000000000003",
    },
  }),
);
check("customer can reuse promo after their earlier order was cancelled", true);

await db.query("insert into public.promotions (code, name, discount_type, discount_value, min_order_total, status, starts_at, scope, first_order_only) values ('FIRSTONLY', 'First order only', 'percent', 5, 0, 'active', now() - interval '1 hour', 'all', true)");
await expectFail("first_order_only promo rejected for phone with prior orders", () =>
  runAnon("203.0.113.225", (tx) =>
    rpc(tx, "place_order", {
      p_payload: {
        customer: { full_name: "Promo User", phone: "0552220010", wilaya_code: "16", city_id: CITY16, address: "10 Rue Promo" },
        delivery: { method: "home" }, items: [{ product_id: PID_B, quantity: 1 }], promo_code: "FIRSTONLY", payment_method: "cod", idempotency_key: "promo-first-00000000001",
      },
    }),
  ),
);
await runAnon("203.0.113.226", (tx) =>
  rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Brand New Buyer", phone: "0552220011", wilaya_code: "16", city_id: CITY16, address: "11 Rue New" },
      delivery: { method: "home" }, items: [{ product_id: PID_B, quantity: 1 }], promo_code: "FIRSTONLY", payment_method: "cod", idempotency_key: "promo-first-00000000002",
    },
  }),
);
check("first_order_only promo accepted for brand-new phone", true);

// Expenses, Finance report & role gates
await expectFail("anon cannot read expenses table", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.expenses")),
);
await expectFail("support role denied get_finance_report (manager+ only)", () =>
  asSup((tx) => rpc(tx, "get_finance_report", { p_months: 3 })),
);
await asMgr((tx) => tx.query("insert into public.expenses (expense_date, category, label, amount) values (current_date, 'ads', 'Meta ads test', 25000), (current_date, 'rent', 'Local rent', 60000)"));
await expectFail("expense amount must be positive", () =>
  asMgr((tx) => tx.query("insert into public.expenses (category, label, amount) values ('other', 'bad', -5)")),
);
const fin = await asMgr((tx) => rpc(tx, "get_finance_report", { p_months: 3 }));
const curMonth = new Date().toISOString().slice(0, 7);
const finCur = fin.rows.find((r) => r.month === curMonth);
check("get_finance_report returns monthly P&L with expenses and net profit", fin.rows.length === 3 && Number(finCur.expenses) >= 85000 && Math.abs(Number(finCur.gross_profit) - Number(finCur.expenses) - Number(finCur.net_profit)) <= 2, JSON.stringify(finCur));

// COD remittance reconciliation
await db.query("update public.products set stock = 50 where id = $1", [PID_B]);
await expectFail("support role denied admin_cod_summary", () =>
  asSup((tx) => rpc(tx, "admin_cod_summary")),
);
const codMan = await asMgr((tx) =>
  rpc(tx, "admin_create_order", {
    p_order: {
      customer: { full_name: "COD Remit Buyer", phone: "0552220012", wilaya_code: "16", address: "12 Rue COD" },
      delivery: { method: "home" }, items: [{ product_id: PID_B, quantity: 1 }], payment_method: "cod", payment_status: "unpaid", source: "phone", status: "confirmed", notes: "",
    },
  }),
);
await db.query("update public.orders set carrier = 'YalidineTest' where id = $1", [codMan.order_id]);
await asMgr((tx) => rpc(tx, "admin_update_order_status", { p_order_id: codMan.order_id, p_status: "processing" }));
await asMgr((tx) => rpc(tx, "admin_update_order_status", { p_order_id: codMan.order_id, p_status: "shipped" }));
await asMgr((tx) => rpc(tx, "admin_update_order_status", { p_order_id: codMan.order_id, p_status: "delivered" }));
const codSummary = await asMgr((tx) => rpc(tx, "admin_cod_summary"));
check("unremitted delivered COD order appears in courier summary", codSummary.by_carrier.some((c) => c.carrier === "YalidineTest"), JSON.stringify(codSummary.by_carrier));
const rem = await asMgr((tx) => rpc(tx, "admin_create_remittance", { p_carrier: "YalidineTest", p_order_ids: `{${codMan.order_id}}`, p_reference: "YAL-TEST-1", p_fees: 0 }));
check("remittance batch links order and sets expected_total", Number(rem.expected_total) > 0);
const recOk = await asMgr((tx) => rpc(tx, "admin_record_remittance_receipt", { p_remittance_id: rem.id, p_received_amount: Number(rem.expected_total), p_fees: 0 }));
check("exact remittance receipt marks batch reconciled", recOk.status === "reconciled", JSON.stringify(recOk));
const recBad = await asMgr((tx) => rpc(tx, "admin_record_remittance_receipt", { p_remittance_id: rem.id, p_received_amount: 100, p_fees: 0 }));
check("short remittance receipt flags discrepancy", recBad.status === "discrepancy");
await asMgr((tx) => rpc(tx, "admin_cancel_remittance", { p_remittance_id: rem.id }));
const orderUnlinked = (await db.query("select remittance_id from public.orders where id = $1", [codMan.order_id])).rows[0].remittance_id;
check("cancelling remittance unlinks orders", orderUnlinked === null);

// Newsletter unsubscribe RPC
const nlIns = await db.query("insert into public.newsletter_subscribers (email, locale, status) values ('unsub-test@nefpixel.test', 'fr', 'subscribed') returning unsubscribe_token");
const nlToken = nlIns.rows[0].unsubscribe_token;
const unRes = await runAnon("203.0.113.227", (tx) => rpc(tx, "unsubscribe_newsletter", { p_token: nlToken }));
const nlStatus = (await db.query("select status from public.newsletter_subscribers where unsubscribe_token = $1", [nlToken])).rows[0].status;
check("token newsletter unsubscribe works anonymously", unRes.ok === true && nlStatus === "unsubscribed", JSON.stringify({ unRes, nlStatus }));


console.log("Owner temporary 24h MFA skip (owner-only, clamped, audited, reversible)");
const ownerAal1Skip = (fn) => asRole("authenticated", OWNER_ID, fn, { aal: "aal1" });
const managerAal1Skip = (fn) => asRole("authenticated", MANAGER_ID, fn, { aal: "aal1" });

check("owner AAL1 without skip is still denied by is_staff()", (await ownerAal1Skip((tx) => tx.query("select public.is_staff() as ok"))).rows[0].ok === false);
await expectFail("manager cannot enable owner MFA skip", () =>
  managerAal1Skip((tx) => rpc(tx, "set_owner_mfa_skip", { p_hours: 24 })),
);
await expectFail("anon cannot call set_owner_mfa_skip", () =>
  asRole("anon", null, (tx) => rpc(tx, "set_owner_mfa_skip", { p_hours: 24 })),
);
await expectFail("anon cannot call get_owner_mfa_skip", () =>
  asRole("anon", null, (tx) => rpc(tx, "get_owner_mfa_skip", {})),
);

const skipExp24 = await ownerAal1Skip((tx) => rpc(tx, "set_owner_mfa_skip", { p_hours: 24 }));
check("owner can enable temp skip during AAL1 session", typeof skipExp24 === "string" || skipExp24 instanceof Date, String(skipExp24));
const skipOwnerCheck = (await ownerAal1Skip((tx) => tx.query("select public.is_staff() as a, public.is_owner() as b"))).rows[0];
check("owner AAL1 passes is_staff and is_owner during active skip", skipOwnerCheck.a === true && skipOwnerCheck.b === true);
check("manager AAL1 is STILL denied while owner skip is active", (await managerAal1Skip((tx) => tx.query("select public.is_staff() as ok"))).rows[0].ok === false);

const skipExpHuge = await ownerAal1Skip((tx) => rpc(tx, "set_owner_mfa_skip", { p_hours: 5000 }));
const skipHoursDiff = (new Date(skipExpHuge).getTime() - Date.now()) / 3600_000;
check("skip duration is clamped to max 24 hours even if 5000 requested", skipHoursDiff > 23.9 && skipHoursDiff <= 24.05, String(skipHoursDiff));

const skipAuditRow = await db.query("select action, severity, entity_table from public.admin_audit_log where entity_table = 'security_policy' and entity_id = 'owner_mfa_skip' order by id desc limit 1");
check("skip activation wrote audit log row", skipAuditRow.rows[0]?.action === "update" && skipAuditRow.rows[0]?.severity === "warning", JSON.stringify(skipAuditRow.rows[0]));

await ownerAal1Skip((tx) => rpc(tx, "set_owner_mfa_skip", { p_hours: 0 }));
check("owner can end skip early -> AAL1 denied again", (await ownerAal1Skip((tx) => tx.query("select public.is_staff() as ok"))).rows[0].ok === false);
const skipStatusAfter = await ownerAal1Skip((tx) => rpc(tx, "get_owner_mfa_skip", {}));
check("get_owner_mfa_skip returns null after skip ended", skipStatusAfter === null, String(skipStatusAfter));

// Earlier MFA tests delete SUPPORT_ID's factor intentionally; ensure support has a verified factor for platform tests.
await db.query(
  "insert into auth.mfa_factors (user_id, factor_type, status) values ($1, 'totp', 'verified') on conflict do nothing",
  [SUPPORT_ID],
);

console.log("Variants, tiers, bundles & unified stock engine");
const resetRates = () => db.query("delete from private.rate_limits");
const asMgrRpc = (fn, args = {}) => asRole("authenticated", MANAGER_ID, (tx) => rpc(tx, fn, args));
const asSupRpc = (fn, args = {}) => asRole("authenticated", SUPPORT_ID, (tx) => rpc(tx, fn, args));
const asOwnerRpc = (fn, args = {}) => asRole("authenticated", OWNER_ID, (tx) => rpc(tx, fn, args));

// Ensure clean candidate products dedicated to these tests (non-bundle, no variants yet).
const baseProducts = (await db.query(
  "select p.id, p.sku, p.price, p.stock, b.name as brand_name, c.slug as cat_slug from public.products p join public.brands b on b.id=p.brand_id join public.categories c on c.id=p.category_id where p.status='active' and p.price > 1000 order by p.price asc limit 40",
)).rows;
const TEST_PROD_VAR = baseProducts[0].id;
await db.query("update public.products set price = 5000, compare_at_price = 6000 where id = $1", [TEST_PROD_VAR]);
const TEST_PROD_B = baseProducts[1].id;
const TEST_PROD_C = baseProducts[2].id;
const TEST_PROD_BUNDLE = baseProducts[3].id;
const TEST_PROD_COMP1 = baseProducts[4].id;
const TEST_PROD_COMP2 = baseProducts[5].id;
const TEST_PROD_SERIAL = baseProducts[6].id;
const TEST_PROD_PO = baseProducts[7].id;
const CITY_16 = (await db.query("select id from public.cities where wilaya_code = '16' limit 1")).rows[0].id;

await expectFail("support cannot save variants (manager-only)", () =>
  asSupRpc("admin_save_product_variants", { p_product_id: TEST_PROD_VAR, p_variants: [{ label: "X", sku: "SUP-VAR-X", price: 100, stock: 1 }] }),
);
await expectFail("anon cannot save variants", () =>
  asRole("anon", null, (tx) => rpc(tx, "admin_save_product_variants", { p_product_id: TEST_PROD_VAR, p_variants: [] })),
);

const varSave = await asMgrRpc("admin_save_product_variants", {
  p_product_id: TEST_PROD_VAR,
  p_variants: [
    { label: "AZERTY · Noir", options: { Layout: "AZERTY", Color: "Noir" }, sku: "KB-TEST-AZ-BK", price: 5000, stock: 10, cost_price: 3500 },
    { label: "QWERTY · Blanc", options: { Layout: "QWERTY", Color: "Blanc" }, sku: "KB-TEST-QW-WH", price: 5200, stock: 15, cost_price: 3500 },
  ],
});
check("saving variants syncs parent product stock to active variant sum (25)", Number(varSave.stock) === 25 && varSave.variants.length === 2, JSON.stringify(varSave.stock));
const VAR_AZ = (await db.query("select id from public.product_variants where sku = 'KB-TEST-AZ-BK'")).rows[0].id;
const VAR_QW = (await db.query("select id from public.product_variants where sku = 'KB-TEST-QW-WH'")).rows[0].id;

await expectFail("anon table select of variant cost_price is denied", () =>
  asRole("anon", null, (tx) => tx.query("select cost_price from public.product_variants limit 1")),
);
const anonVars = await asRole("anon", null, (tx) => tx.query("select id, label, price, stock from public.product_variants where is_active = true limit 5"));
check("anon can read variant display columns on active products", anonVars.rows.length >= 2);

// Archive one variant -> parent stock reflects only active variants.
await asMgrRpc("admin_save_product_variants", {
  p_product_id: TEST_PROD_VAR,
  p_variants: [
    { id: VAR_AZ, label: "AZERTY · Noir", sku: "KB-TEST-AZ-BK", price: 5000, stock: 10, cost_price: 3500, is_active: true },
    { id: VAR_QW, label: "QWERTY · Blanc", sku: "KB-TEST-QW-WH", price: 5200, stock: 15, cost_price: 3500, is_active: false },
  ],
});
const pStockAfterArchive = Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_VAR])).rows[0].stock);
check("deactivating a variant updates parent stock to active sum (10)", pStockAfterArchive === 10, String(pStockAfterArchive));
await asMgrRpc("admin_save_product_variants", {
  p_product_id: TEST_PROD_VAR,
  p_variants: [
    { id: VAR_AZ, label: "AZERTY · Noir", sku: "KB-TEST-AZ-BK", price: 5000, stock: 10, cost_price: 3500, is_active: true },
    { id: VAR_QW, label: "QWERTY · Blanc", sku: "KB-TEST-QW-WH", price: 5200, stock: 15, cost_price: 3500, is_active: true },
  ],
});

await expectFail("variant-tracked product without variant_id is rejected at checkout", async () => {
  await resetRates();
  await asAnonIp("203.0.113.31", (tx) => rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Variant Buyer", phone: "0555000111", wilaya_code: "16", city_id: CITY_16, address: "10 rue Didouche Mourad" },
      delivery: { method: "home" }, items: [{ product_id: TEST_PROD_VAR, quantity: 1 }], payment_method: "cod",
    },
  }));
});
await expectFail("checkout quantity above variant stock is rejected", async () => {
  await resetRates();
  await asAnonIp("203.0.113.32", (tx) => rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Variant Buyer", phone: "0555000112", wilaya_code: "16", city_id: CITY_16, address: "10 rue Didouche Mourad" },
      delivery: { method: "home" }, items: [{ product_id: TEST_PROD_VAR, variant_id: VAR_AZ, quantity: 12 }], payment_method: "cod",
    },
  }));
});
await expectFail("storefront rejects staff unit_price_override tampering", async () => {
  await resetRates();
  await asAnonIp("203.0.113.33", (tx) => rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Variant Buyer", phone: "0555000113", wilaya_code: "16", city_id: CITY_16, address: "10 rue Didouche Mourad" },
      delivery: { method: "home" }, items: [{ product_id: TEST_PROD_VAR, variant_id: VAR_AZ, quantity: 1, unit_price_override: 1 }], payment_method: "cod",
    },
  }));
});

// Price tiers: min 3 at 4500 DZD.
await asMgrRpc("admin_save_price_tiers", { p_product_id: TEST_PROD_VAR, p_tiers: [{ min_qty: 3, unit_price: 4500 }] });
const anonTierRows = await asRole("anon", null, (tx) => tx.query("select min_qty, unit_price from public.product_price_tiers where product_id = $1", [TEST_PROD_VAR]));
check("anon can SELECT public product_price_tiers without hitting is_staff permission error", anonTierRows.rows.length === 1 && Number(anonTierRows.rows[0].unit_price) === 4500, JSON.stringify(anonTierRows.rows));

const orderTier2 = await asAnonIp("203.0.113.34", (tx) => rpc(tx, "place_order", {
  p_payload: {
    customer: { full_name: "Tier Buyer", phone: "0555000114", wilaya_code: "16", city_id: CITY_16, address: "10 rue Didouche Mourad" },
    delivery: { method: "home" }, items: [{ product_id: TEST_PROD_VAR, variant_id: VAR_AZ, quantity: 2 }], payment_method: "cod",
  },
}));
const unitTier2 = Number((await db.query("select unit_price from public.order_items where order_id=$1", [orderTier2.order_id])).rows[0].unit_price);
check("quantity 2 below tier threshold uses variant price (5000)", unitTier2 === 5000, String(unitTier2));
await asMgrRpc("admin_update_order_status", { p_order_id: orderTier2.order_id, p_status: "cancelled", p_note: "cleanup tier2 order" });
const stockAfterTier2Cancel = Number((await db.query("select stock from public.product_variants where id=$1", [VAR_AZ])).rows[0].stock);
check("cancelling a variant order via staff status restores variant stock to 10", stockAfterTier2Cancel === 10, String(stockAfterTier2Cancel));

await resetRates();
const orderVar = await asAnonIp("203.0.113.35", (tx) => rpc(tx, "place_order", {
  p_payload: {
    customer: { full_name: "Variant Buyer Two", phone: "0555000115", wilaya_code: "16", city_id: CITY_16, address: "10 rue Didouche Mourad" },
    delivery: { method: "home" }, items: [{ product_id: TEST_PROD_VAR, variant_id: VAR_AZ, quantity: 3 }], payment_method: "cod",
  },
}));
const varAfterOrder = Number((await db.query("select stock from public.product_variants where id=$1", [VAR_AZ])).rows[0].stock);
const parentAfterOrder = Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_VAR])).rows[0].stock);
const oiVar = (await db.query("select unit_price, variant_label, product_sku, restocked_qty from public.order_items where order_id=$1", [orderVar.order_id])).rows[0];
check("variant order applies tier price at qty 3 (4500) and deducts variant stock (10->7)", Number(oiVar.unit_price) === 4500 && varAfterOrder === 7 && parentAfterOrder === 22, JSON.stringify({ oiVar, varAfterOrder, parentAfterOrder }));
check("variant label and variant SKU snapshotted on order_items", oiVar.variant_label === "AZERTY · Noir" && oiVar.product_sku === "KB-TEST-AZ-BK", JSON.stringify(oiVar));

// Guest self-cancel restores variant stock and is idempotent.
const guestCancel1 = await asAnonIp("203.0.113.36", (tx) => rpc(tx, "cancel_guest_order", { p_order_number: orderVar.order_number, p_phone: "0555000115" }));
const guestCancel2 = await asAnonIp("203.0.113.36", (tx) => rpc(tx, "cancel_guest_order", { p_order_number: orderVar.order_number, p_phone: "0555000115" }));
const varAfterCancel = Number((await db.query("select stock from public.product_variants where id=$1", [VAR_AZ])).rows[0].stock);
check("guest self-cancel restores variant stock once (idempotent)", guestCancel1.ok === true && guestCancel2.ok === false && varAfterCancel === 10, String(varAfterCancel));

// Bundles: derived stock from components and atomic component deduction/restore.
const comp1Stock0 = 20, comp2Stock0 = 50;
await db.query("update public.products set stock = $1 where id = $2", [comp1Stock0, TEST_PROD_COMP1]);
await db.query("update public.products set stock = $1 where id = $2", [comp2Stock0, TEST_PROD_COMP2]);
await asMgrRpc("admin_save_bundle_items", {
  p_product_id: TEST_PROD_BUNDLE,
  p_items: [{ product_id: TEST_PROD_COMP1, quantity: 1 }, { product_id: TEST_PROD_COMP2, quantity: 2 }],
  p_is_bundle: true,
});
const bundleDerivedStock = Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_BUNDLE])).rows[0].stock);
check("bundle stock derived from components = min(20/1, 50/2) = 20", bundleDerivedStock === 20, String(bundleDerivedStock));

await expectFail("nested bundle creation rejected (component that is a bundle)", () =>
  asMgrRpc("admin_save_bundle_items", { p_product_id: TEST_PROD_BUNDLE, p_items: [{ product_id: TEST_PROD_BUNDLE, quantity: 1 }], p_is_bundle: true }),
);
await expectFail("a bundle cannot be added as component to another bundle", () =>
  asMgrRpc("admin_save_bundle_items", { p_product_id: TEST_PROD_B, p_items: [{ product_id: TEST_PROD_BUNDLE, quantity: 1 }], p_is_bundle: true }),
);

await resetRates();
const bundleOrder = await asAnonIp("203.0.113.37", (tx) => rpc(tx, "place_order", {
  p_payload: {
    customer: { full_name: "Bundle Buyer", phone: "0555000116", wilaya_code: "16", city_id: CITY_16, address: "22 rue Sidi Yahia" },
    delivery: { method: "home" }, items: [{ product_id: TEST_PROD_BUNDLE, quantity: 3 }], payment_method: "cod",
  },
}));
const compStocksAfter = (await db.query("select stock from public.products where id in ($1,$2) order by id", [TEST_PROD_COMP1, TEST_PROD_COMP2])).rows.map((r) => Number(r.stock));
const bundleStockAfter3 = Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_BUNDLE])).rows[0].stock);
check("ordering 3 bundles deducts 3 comp1 and 6 comp2 units", compStocksAfter.includes(comp1Stock0 - 3) && compStocksAfter.includes(comp2Stock0 - 6), JSON.stringify(compStocksAfter));
check("bundle availability recomputes after component deduction", bundleStockAfter3 === 17, String(bundleStockAfter3));

const staffCancelBundle = await asMgrRpc("admin_update_order_status", { p_order_id: bundleOrder.order_id, p_status: "cancelled", p_note: "test bundle cancel" });
const compBeforeNoop = (await db.query("select stock from public.products where id in ($1,$2) order by id", [TEST_PROD_COMP1, TEST_PROD_COMP2])).rows.map((r) => Number(r.stock));
await asMgrRpc("admin_update_order_status", { p_order_id: bundleOrder.order_id, p_status: "cancelled", p_note: "repeat noop" });
const compAfterNoop = (await db.query("select stock from public.products where id in ($1,$2) order by id", [TEST_PROD_COMP1, TEST_PROD_COMP2])).rows.map((r) => Number(r.stock));
check("repeat cancel is a no-op and never restores bundle component stock twice", JSON.stringify(compBeforeNoop) === JSON.stringify(compAfterNoop));
await expectFail("terminal cancelled bundle order cannot move to processing", () =>
  asMgrRpc("admin_update_order_status", { p_order_id: bundleOrder.order_id, p_status: "processing" }),
);
const compStocksRestored = (await db.query("select stock from public.products where id in ($1,$2) order by id", [TEST_PROD_COMP1, TEST_PROD_COMP2])).rows.map((r) => Number(r.stock));
check("cancelling bundle order restores component stock and bundle stock", compStocksRestored.includes(comp1Stock0) && compStocksRestored.includes(comp2Stock0) && staffCancelBundle.status === "cancelled", JSON.stringify(compStocksRestored));

console.log("Serial units, lifecycle & guest warranty lookup");
await expectFail("support cannot receive serials (manager-only)", () =>
  asSupRpc("admin_receive_serials", { p_product_id: TEST_PROD_SERIAL, p_variant_id: null, p_serials: ["SUP-SN-01"], p_adjust_stock: true }),
);
const serialStockBefore = Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_SERIAL])).rows[0].stock);
await asMgrRpc("admin_receive_serials", { p_product_id: TEST_PROD_SERIAL, p_variant_id: null, p_serials: ["SN-GPU-0001", "SN-GPU-0002", "SN-GPU-0003"], p_adjust_stock: true, p_note: "Test receipt" });
const serialStockAfter = Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_SERIAL])).rows[0].stock);
check("receiving 3 serials increments stock by 3 and writes serial_units", serialStockAfter === serialStockBefore + 3 && Number((await db.query("select count(*) from public.serial_units where product_id=$1", [TEST_PROD_SERIAL])).rows[0].count) === 3);
await expectFail("duplicate serial numbers (case-insensitive) are rejected", () =>
  asMgrRpc("admin_receive_serials", { p_product_id: TEST_PROD_SERIAL, p_variant_id: null, p_serials: ["sn-gpu-0001"], p_adjust_stock: true }),
);
await expectFail("serial with internal space is rejected", () =>
  asMgrRpc("admin_receive_serials", { p_product_id: TEST_PROD_SERIAL, p_variant_id: null, p_serials: ["SN HAS SPACE"], p_adjust_stock: true }),
);

// Sell one serialized unit via manual order.
const serialOrder = await asMgrRpc("admin_create_order", {
  p_order: {
    customer: { full_name: "Serial Buyer", phone: "0555666777", wilaya_code: "16", address: "7 rue des Frères Bouadou" },
    delivery: { method: "home" }, items: [{ product_id: TEST_PROD_SERIAL, quantity: 1 }], payment_method: "cod", payment_status: "paid", source: "phone",
  },
});
const serialOiId = Number((await db.query("select id from public.order_items where order_id=$1", [serialOrder.order_id])).rows[0].id);
const setSerRet = await asSupRpc("admin_set_item_serials", { p_order_item_id: serialOiId, p_serials: ["SN-GPU-0001"] });
check("staff links pre-received serial to order item and gets cleaned array", JSON.stringify(setSerRet) === JSON.stringify(["SN-GPU-0001"]));
const linkedSerial = (await db.query("select status, customer_phone, warranty_expires_at from public.serial_units where serial_norm='SN-GPU-0001'")).rows[0];
check("linked serial becomes sold with customer phone and warranty expiry", linkedSerial.status === "sold" && linkedSerial.customer_phone === "0555666777" && linkedSerial.warranty_expires_at !== null);

await expectFail("assigning same serial to another order item is rejected", async () => {
  const o2 = await asMgrRpc("admin_create_order", {
    p_order: {
      customer: { full_name: "Other Buyer", phone: "0555666888", wilaya_code: "16", address: "7 rue des Frères Bouadou" },
      delivery: { method: "home" }, items: [{ product_id: TEST_PROD_SERIAL, quantity: 1 }], payment_method: "cod", source: "phone",
    },
  });
  const oi2 = Number((await db.query("select id from public.order_items where order_id=$1", [o2.order_id])).rows[0].id);
  await asMgrRpc("admin_set_item_serials", { p_order_item_id: oi2, p_serials: ["SN-GPU-0001"] });
});

await expectFail("serial warranty lookup with wrong phone returns generic failure (no leak)", () =>
  asAnonIp("203.0.113.40", (tx) => rpc(tx, "lookup_serial_warranty", { p_serial: "SN-GPU-0001", p_phone: "0555999999" })),
);
await resetRates();
const warr = await asAnonIp("203.0.113.41", (tx) => rpc(tx, "lookup_serial_warranty", { p_serial: "sn-gpu-0001", p_phone: "0555666777" }));
check("guest warranty lookup returns active warranty without customer name/address", warr.found === true && warr.warranty_status === "active" && warr.customer_name === undefined && warr.address === undefined, JSON.stringify(warr));

// RMA updates serial status -> in_rma reflected in warranty lookup.
for (const st of ["confirmed", "processing", "shipped", "delivered"]) {
  await asSupRpc("admin_update_order_status", { p_order_id: serialOrder.order_id, p_status: st, p_note: "", p_customer_note: "" });
}
await resetRates();
const rmaForSerial = await asAnonIp("203.0.113.42", (tx) => rpc(tx, "request_rma", { p_order_number: serialOrder.order_number, p_phone: "0555666777", p_order_item_id: serialOiId, p_reason: "Serial-linked GPU RMA reason test" }));
const serialAfterRma = (await db.query("select status, rma_id from public.serial_units where serial_norm='SN-GPU-0001'")).rows[0];
check("creating RMA flips serial status to in_rma and links rma_id", serialAfterRma.status === "in_rma" && serialAfterRma.rma_id !== null && rmaForSerial.ok === true);
await resetRates();
const warrInRma = await asAnonIp("203.0.113.43", (tx) => rpc(tx, "lookup_serial_warranty", { p_serial: "SN-GPU-0001", p_phone: "0555666777" }));
check("warranty lookup reports in_rma status and RMA reference", warrInRma.warranty_status === "in_rma" && warrInRma.rma?.reference === rmaForSerial.reference, JSON.stringify(warrInRma));

console.log("POS counter sales & cash-drawer shift reconciliation");
const posBefore = Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_B])).rows[0].stock);
const shiftOpen = await asSupRpc("admin_open_shift", { p_opening_float: 10000 });
check("support (cashier) can open a cash shift", shiftOpen.open === true && Number(shiftOpen.shift.opening_float) === 10000);
await expectFail("opening a second shift while one is open is rejected", () => asSupRpc("admin_open_shift", { p_opening_float: 100 }));
const posPrice = Number((await db.query("select price from public.products where id=$1", [TEST_PROD_B])).rows[0].price);
const posSale1 = await asSupRpc("admin_pos_create_order", {
  p_order: { items: [{ product_id: TEST_PROD_B, quantity: 2 }], payment_method: "cod", payment_status: "paid", status: "delivered" },
});
check("POS order creates delivered paid order linked to open shift", posSale1.is_pos === true && posSale1.status === "delivered" && posSale1.pos_shift_id === shiftOpen.shift.id);
check("POS order deducted stock", Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_B])).rows[0].stock) === posBefore - 2);
const shiftCur = await asSupRpc("admin_get_current_shift");
check("shift summary computes expected cash = float + cash sales", Number(shiftCur.summary.expected_cash) === 10000 + Number(posSale1.total), JSON.stringify(shiftCur.summary));
const shiftClosed = await asSupRpc("admin_close_shift", { p_shift_id: shiftOpen.shift.id, p_counted_cash: Number(shiftCur.summary.expected_cash) - 50, p_notes: "Short 50 DA test" });
check("closing shift computes variance against counted cash", Number(shiftClosed.shift.variance) === -50 && shiftClosed.open === false);

console.log("Purchase orders, landed cost, cost history & invoice matching");
const testSupplierId = (await db.query("insert into public.suppliers (name, phone) values ('Unit Test Supplier DZ', '0555000777') returning id")).rows[0].id;
await expectFail("support cannot list purchase orders (manager-only)", () => asSupRpc("admin_list_purchase_orders", {}));
const poId = await asMgrRpc("admin_save_purchase_order", {
  p_po: {
    supplier_id: testSupplierId, currency: "USD", exchange_rate: 200, shipping_cost: 100, other_costs: 0,
    items: [{ product_id: TEST_PROD_PO, quantity_ordered: 10, unit_cost: 50 }],
  },
});
check("PO created with generated PO- number", String((await db.query("select po_number from public.purchase_orders where id=$1", [poId])).rows[0].po_number).startsWith("PO-"));
await asMgrRpc("admin_set_purchase_order_status", { p_po_id: poId, p_status: "ordered" });
const poDetail = await asMgrRpc("admin_get_purchase_order", { p_po_id: poId });
const poLineId = poDetail.items[0].id;
const poStock0 = Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_PO])).rows[0].stock);

// Over-receiving rejected atomically (no partial changes).
await expectFail("receiving more than ordered on PO rejected", () =>
  asMgrRpc("admin_receive_purchase_order", { p_po_id: poId, p_receipts: [{ po_item_id: poLineId, qty: 11 }], p_cost_mode: "last" }),
);
// Partial receipt: 4 units at landed 50 * 1.2 * 200 = 12,000 DZD + 4 serials.
const poRec1 = await asMgrRpc("admin_receive_purchase_order", {
  p_po_id: poId, p_receipts: [{ po_item_id: poLineId, qty: 4, serials: ["SN-PO-TEST-1", "SN-PO-TEST-2", "SN-PO-TEST-3", "SN-PO-TEST-4"] }], p_cost_mode: "last",
});
check("partial PO receipt sets partially_received and stock +4", poRec1.po.status === "partially_received" && Number(poRec1.items[0].quantity_received) === 4);
check("landed cost from PO shipping allocation updates cost_price (12,000 DZD)", Number(poRec1.items[0].current_cost_price) === 12000, String(poRec1.items[0].current_cost_price));
check("PO receipt registers serial numbers as in_stock serial_units", Number((await db.query("select count(*) from public.serial_units where product_id=$1 and notes like 'Received on PO%'", [TEST_PROD_PO])).rows[0].count) === 4);
await expectFail("cannot cancel PO after stock has been received", () => asMgrRpc("admin_set_purchase_order_status", { p_po_id: poId, p_status: "cancelled" }));

// Finish remaining 6 with weighted cost mode -> status received.
const poRec2 = await asMgrRpc("admin_receive_purchase_order", {
  p_po_id: poId, p_receipts: [{ po_item_id: poLineId, qty: 6 }], p_cost_mode: "weighted",
});
check("final PO receipt sets status received", poRec2.po.status === "received" && Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_PO])).rows[0].stock) === poStock0 + 10);

const poListMissingInv = await asMgrRpc("admin_list_purchase_orders", { p_status: "received" });
check("received PO without supplier invoice ref flags missing_invoice", poListMissingInv.find((x) => x.id === poId)?.match_status === "missing_invoice");
await asMgrRpc("admin_save_purchase_order", { p_po: { id: poId, supplier_invoice_ref: "FAC-SUP-888" } });
const poListMatched = await asMgrRpc("admin_list_purchase_orders", { p_status: "received" });
check("recording supplier invoice ref marks PO matched without altering items", poListMatched.find((x) => x.id === poId)?.match_status === "matched");
const costHist = await asMgrRpc("admin_get_cost_history", { p_product_id: TEST_PROD_PO });
check("PO receipts write cost history rows", costHist.filter((h) => h.source === "po").length >= 2, String(costHist.length));

console.log("Credit notes (Avoir), partial refunds, stamp duty (timbre) & accounting export");
await db.query("update public.store_settings set timbre_enabled = true, timbre_threshold = 1000, timbre_rate_percent = 0, timbre_fixed_amount = 50, timbre_max_amount = 0 where id = 1");
await resetRates();
const timbreOrder = await asAnonIp("203.0.113.50", (tx) => rpc(tx, "place_order", {
  p_payload: {
    customer: { full_name: "Timbre Buyer", phone: "0555777001", wilaya_code: "16", city_id: CITY_16, address: "1 boulevard Mohamed V" },
    delivery: { method: "home" }, items: [{ product_id: TEST_PROD_COMP2, quantity: 1 }], payment_method: "cod",
  },
}));
const timbreStored = Number((await db.query("select timbre_amount from public.orders where id=$1", [timbreOrder.order_id])).rows[0].timbre_amount);
const comp2Price = Number((await db.query("select price from public.products where id=$1", [TEST_PROD_COMP2])).rows[0].price);
const expectedTimbre = (Number(timbreOrder.subtotal) + Number(timbreOrder.delivery_fee)) >= 1000 ? 50 : 0;
check("timbre fiscal applies on eligible COD totals above threshold", timbreStored === expectedTimbre, JSON.stringify({ timbreStored, expectedTimbre }));

await asSupRpc("admin_update_payment_status", { p_order_id: timbreOrder.order_id, p_payment_status: "paid" });
const cn1 = await asSupRpc("admin_create_credit_note", { p_order_id: timbreOrder.order_id, p_amount_ttc: 300, p_reason: "Defective accessory partial refund", p_restock: false });
check("partial credit note keeps payment_status paid and sets refunded_amount", Number(cn1.totals.refunded_amount) === 300 && cn1.doc_type === "credit_note" && cn1.doc_number.startsWith("AV-"), JSON.stringify({ num: cn1.doc_number }));
check("partial credit note document math (tax_base + tax + timbre = total TTC)", Math.abs(Number(cn1.totals.tax_base) + Number(cn1.totals.tax_amount) + Number(cn1.totals.timbre_amount) - Number(cn1.totals.total)) < 0.05, JSON.stringify(cn1.totals));
await expectFail("credit note exceeding remaining refundable balance is rejected", () =>
  asMgrRpc("admin_create_credit_note", { p_order_id: timbreOrder.order_id, p_amount_ttc: 99999999, p_reason: "too much" }),
);

const fullRemaining = await asMgrRpc("admin_create_credit_note", { p_order_id: timbreOrder.order_id, p_amount_ttc: Number(timbreOrder.total) - 300, p_reason: "Full remaining refund" });
const orderAfterFullRefund = (await db.query("select payment_status, refunded_amount from public.orders where id=$1", [timbreOrder.order_id])).rows[0];
check("refunding remaining balance transitions order payment_status to refunded", orderAfterFullRefund.payment_status === "refunded" && Number(orderAfterFullRefund.refunded_amount) === Number(timbreOrder.total));

const guestCns = await asAnonIp("203.0.113.51", (tx) => rpc(tx, "get_guest_credit_notes", { p_order_number: timbreOrder.order_number, p_phone: "0555777001" }));
check("guest can fetch their credit note documents on tracking flow", Array.isArray(guestCns) && guestCns.length === 2 && guestCns.every((d) => d.doc_type === "credit_note"));
await expectFail("guest credit notes with wrong phone rejected", () =>
  asAnonIp("203.0.113.52", (tx) => rpc(tx, "get_guest_credit_notes", { p_order_number: timbreOrder.order_number, p_phone: "0555000009" })),
);
await db.query("update public.store_settings set timbre_enabled = false where id = 1");

const todayStr = new Date().toISOString().slice(0, 10);
const accExport = await asMgrRpc("admin_accounting_export", { p_from: todayStr, p_to: todayStr });
check("accounting export returns invoices, credit notes, summary and expenses for manager", Array.isArray(accExport.invoices) && accExport.credit_notes.length >= 2 && accExport.summary.credit_ttc_total >= Number(timbreOrder.total));
await expectFail("support cannot run accounting export (manager-only)", () => asSupRpc("admin_accounting_export", { p_from: todayStr, p_to: todayStr }));

console.log("Delivery/COD analytics & zero-result search analytics");
const delivAnalytics = await asMgrRpc("get_delivery_analytics", { p_days: 30 });
check("delivery analytics returns summary, carrier, wilaya and risk breakdowns for manager", delivAnalytics.summary && Array.isArray(delivAnalytics.by_carrier) && Array.isArray(delivAnalytics.by_wilaya) && delivAnalytics.summary.total_orders > 0);
await expectFail("support cannot access delivery analytics (manager-only)", () => asSupRpc("get_delivery_analytics", { p_days: 30 }));

await resetRates();
await asAnonIp("203.0.113.60", (tx) => rpc(tx, "log_search_query", { p_query: "Carte Mère Écran Inexistant", p_results_count: 0, p_lang: "fr" }));
await asAnonIp("203.0.113.60", (tx) => rpc(tx, "log_search_query", { p_query: "RTX 5090", p_results_count: 5, p_lang: "fr" }));
const searchStats = await asMgrRpc("admin_search_analytics", { p_days: 7 });
check("search analytics aggregates zero-result queries with accent-folded grouping", searchStats.top_zero_queries.some((q) => q.normalized === "carte mere ecran inexistant") && searchStats.top_queries.some((q) => q.normalized === "rtx 5090"));
await expectFail("anon cannot read search_logs directly", () => asRole("anon", null, (tx) => tx.query("select count(*) from public.search_logs")));

console.log("Photo reviews, upload tickets & on-site Q&A answer notifications");
await resetRates();
const tickets = await asAnonIp("203.0.113.61", (tx) => rpc(tx, "request_review_upload_tickets", { p_files: [{ name: "../../evil.jpg", type: "image/jpeg", size: 50000 }] }));
check("upload tickets mint server-side reviews/<yyyyMM>/<uuid>.jpg paths", Array.isArray(tickets.paths) && tickets.paths.length === 1 && /^reviews\/[0-9]{6}\/[0-9a-f-]{36}\.jpg$/.test(tickets.paths[0]), JSON.stringify(tickets));
await expectFail("upload tickets reject non-image MIME types", async () => {
  await resetRates();
  await asAnonIp("203.0.113.62", (tx) => rpc(tx, "request_review_upload_tickets", { p_files: [{ name: "x.svg", type: "image/svg+xml", size: 1000 }] }));
});
await expectFail("upload tickets reject files over 2 MB", async () => {
  await resetRates();
  await asAnonIp("203.0.113.63", (tx) => rpc(tx, "request_review_upload_tickets", { p_files: [{ name: "big.png", type: "image/png", size: 5000000 }] }));
});

// consume_upload_ticket one-time semantics verified directly.
const consumed1 = await asAnonIp("203.0.113.64", (tx) => rpc(tx, "consume_upload_ticket", { p_bucket: "media", p_name: tickets.paths[0] }));
const consumed2 = await asAnonIp("203.0.113.64", (tx) => rpc(tx, "consume_upload_ticket", { p_bucket: "media", p_name: tickets.paths[0] }));
check("one-time upload ticket consumes once and rejects replay", consumed1 === true && consumed2 === false, JSON.stringify({ consumed1, consumed2 }));

const reviewUrl = "https://zclwdwelaoyzkmdrsygk.supabase.co/storage/v1/object/public/media/" + tickets.paths[0];
await resetRates();
const photoReview = await asAnonIp("203.0.113.65", (tx) => rpc(tx, "submit_review", {
  p_product_id: TEST_PROD_B, p_author_name: "Sami", p_rating: 5, p_title: "Super", p_body: "Excellent produit, tres solide.", p_images: [reviewUrl],
}));
check("submit_review accepts ticketed media URLs", Boolean(photoReview.id));
await expectFail("submit_review rejects arbitrary external image URLs", async () => {
  await resetRates();
  await asAnonIp("203.0.113.66", (tx) => rpc(tx, "submit_review", {
    p_product_id: TEST_PROD_B, p_author_name: "Sami", p_rating: 5, p_title: "Hack", p_body: "External image URL attempt test.", p_images: ["https://evil.example.com/steal.png"],
  }));
});

await resetRates();
const qa1 = await asAnonIp("203.0.113.67", (tx) => rpc(tx, "submit_product_question", { p_product_id: TEST_PROD_B, p_author_name: "Karim", p_question: "Est-ce que ce modele existe en noir?", p_phone: "0555121212" }));
await asMgrRpc("admin_answer_question", { p_question_id: qa1.id, p_answer: "Oui, disponible en noir.", p_status: "answered" });
const qaByIds = await asAnonIp("203.0.113.68", (tx) => rpc(tx, "get_questions_by_ids", { p_ids: [qa1.id] }));
check("question author polls by stored question id and sees answer (no phone/name leaked)", qaByIds.length === 1 && qaByIds[0].answer === "Oui, disponible en noir." && qaByIds[0].phone === undefined);
const qaByPhone = await asAnonIp("203.0.113.69", (tx) => rpc(tx, "get_my_questions_by_phone", { p_phone: "0555121212" }));
check("question lookup by phone returns that phone's answered questions with product slug", qaByPhone.some((q) => q.id === qa1.id && q.product_slug));
await expectFail("Q&A phone lookup rejects malformed phone numbers", () =>
  asAnonIp("203.0.113.70", (tx) => rpc(tx, "get_my_questions_by_phone", { p_phone: "123" })),
);

console.log("Newsletter campaigns, double opt-in, consent filtering, retries & outbox");
await asMgrRpc("admin_save_email_settings", {
  p_settings: { enabled: false, api_key: "re_test_key_1234567890abcdef", from_name: "NEFPIXEL Test", from_email: "newsletter@nefpixel.dz", double_opt_in: true, site_origin: "https://nefpixel.vercel.app" },
});
await expectFail("support cannot modify email settings (manager-only)", () =>
  asSupRpc("admin_save_email_settings", { p_settings: { enabled: true } }),
);
const emailSettingsRead = await asMgrRpc("admin_get_email_settings");
check("email settings never return raw Resend API key (has_api_key flag only)", emailSettingsRead.has_api_key === true && emailSettingsRead.api_key === undefined && emailSettingsRead.mode === "log");

await resetRates();
const subNew = await asAnonIp("203.0.113.80", (tx) => rpc(tx, "subscribe_newsletter", { p_email: "double-opt@nefpixel.test", p_locale: "fr", p_source: "footer" }));
check("double opt-in subscriber starts unconfirmed requiring confirmation", subNew.requires_confirmation === true && subNew.subscribed === false);

const confirmDelivery = await asMgrRpc("admin_prepare_confirm_delivery", { p_email: "double-opt@nefpixel.test" });
check("confirmation email contains confirm token link and branded HTML", confirmDelivery.confirm_url.includes("/newsletter-confirm?token=") && confirmDelivery.body_html.includes("newsletter-confirm?token="));
await asMgrRpc("admin_complete_campaign_delivery", { p_delivery_id: confirmDelivery.id, p_success: true, p_provider_id: "LOG:confirm", p_body_html: confirmDelivery.body_html });

const campUnconfirmedId = (await asMgrRpc("admin_save_campaign", {
  p_campaign: { title: "Consent Filter Campaign", subjects: { en: "Hello" }, bodies: { en: "Before confirm, should NOT receive" }, segment: { locale: "all" } },
})).id;
const recCountBeforeConfirm = await asMgrRpc("admin_count_campaign_recipients", { p_segment: { locale: "all" } });
const directUnconfirmedCount = Number((await db.query("select count(*) from public.newsletter_subscribers where email='double-opt@nefpixel.test' and confirmed and status='subscribed'")).rows[0].count);
check("unconfirmed subscriber is not counted as subscribed recipient", directUnconfirmedCount === 0 && recCountBeforeConfirm > 0);

// Confirm via token -> becomes subscribed & eligible.
const confirmTokenRow = (await db.query("select confirm_token from public.newsletter_subscribers where email='double-opt@nefpixel.test'")).rows[0];
const confOk = await asAnonIp("203.0.113.81", (tx) => rpc(tx, "confirm_newsletter", { p_token: confirmTokenRow.confirm_token }));
const confRepeat = await asAnonIp("203.0.113.81", (tx) => rpc(tx, "confirm_newsletter", { p_token: confirmTokenRow.confirm_token }));
check("confirm_newsletter confirms subscriber and is idempotent on repeat click", confOk.ok === true && confRepeat.ok === true);

// Unsubscribed user excluded from campaigns.
const unsubIns = await db.query("insert into public.newsletter_subscribers (email, locale, status, confirmed) values ('no-send@nefpixel.test', 'fr', 'unsubscribed', false) returning id");
const campRow = await asMgrRpc("admin_save_campaign", {
  p_campaign: {
    title: "Batch Pipeline Test", subjects: { fr: "Soldes FR", en: "Deals EN", ar: "عروض" },
    bodies: { fr: "Bonjour **ami**", en: "Hello **friend**" }, cta_labels: { fr: "Voir" }, cta_url: "/",
    segment: { locale: "all", source: "all" },
  },
});
await expectFail("support cannot start campaign (manager-only)", () => asSupRpc("admin_start_campaign", { p_campaign_id: campRow.id }));
const startedCamp = await asMgrRpc("admin_start_campaign", { p_campaign_id: campRow.id });
check("starting campaign in log mode queues only confirmed subscribed recipients", startedCamp.mode === "log" && startedCamp.queued > 0);

const queuedCountCheck = Number((await db.query("select count(*) from public.newsletter_deliveries where campaign_id=$1 and status='queued'", [campRow.id])).rows[0].count);
check("no delivery row queued for unsubscribed email", Number((await db.query("select count(*) from public.newsletter_deliveries where campaign_id=$1 and email='no-send@nefpixel.test'", [campRow.id])).rows[0].count) === 0 && queuedCountCheck === startedCamp.queued);

const batch1 = await asMgrRpc("admin_claim_campaign_batch", { p_campaign_id: campRow.id, p_limit: 2 });
check("claiming batch transitions rows to sending and renders body HTML with unsubscribe link", batch1.deliveries.length === Math.min(2, startedCamp.queued) && batch1.deliveries.every((d) => d.body_html.includes("unsubscribe?token=")));
// Simulate retryable failure on first delivery (attempts 1 < 3 -> re-queued), success on second.
await asMgrRpc("admin_complete_campaign_delivery", { p_delivery_id: batch1.deliveries[0].id, p_success: false, p_error: "SMTP timeout", p_body_html: batch1.deliveries[0].body_html });
await asMgrRpc("admin_complete_campaign_delivery", { p_delivery_id: batch1.deliveries[1].id, p_success: true, p_provider_id: "msg-1", p_body_html: batch1.deliveries[1].body_html });
const retriedStatus = (await db.query("select status from public.newsletter_deliveries where id=$1", [batch1.deliveries[0].id])).rows[0].status;
check("transient failure re-queues delivery for retry instead of failing permanently", retriedStatus === "queued");

// Pump remaining until campaign sent.
for (let iter = 0; iter < 50; iter++) {
  const b = await asMgrRpc("admin_claim_campaign_batch", { p_campaign_id: campRow.id, p_limit: 50 });
  if (!b.deliveries.length) break;
  for (const d of b.deliveries) {
    await asMgrRpc("admin_complete_campaign_delivery", { p_delivery_id: d.id, p_success: true, p_provider_id: "LOG:p", p_body_html: d.body_html });
  }
}
const finishedCamp = (await db.query("select status, failed_count from public.newsletter_campaigns where id=$1", [campRow.id])).rows[0];
check("campaign auto-completes to sent with 0 failed after retries succeed", finishedCamp.status === "sent" && Number(finishedCamp.failed_count) === 0, JSON.stringify(finishedCamp));
const outbox = await asMgrRpc("admin_list_email_outbox", { p_limit: 20 });
check("log-mode emails stored in outbox for admin HTML preview", outbox.length > 0 && outbox.some((o) => o.body_html.includes("<html")));

// Double opt-in off restores immediate subscription.
await asMgrRpc("admin_save_email_settings", { p_settings: { double_opt_in: false } });
await resetRates();
const subOff = await asAnonIp("203.0.113.82", (tx) => rpc(tx, "subscribe_newsletter", { p_email: "instant@nefpixel.test", p_locale: "en" }));
check("turning double opt-in off subscribes immediately without confirmation", subOff.requires_confirmation === false && subOff.subscribed === true);
await asMgrRpc("admin_save_email_settings", { p_settings: { enabled: false, clear_api_key: true } });

console.log("Marketing CAPI config, secret isolation, client CAPI auth & client error logs");
await asMgrRpc("admin_save_marketing_config", {
  p_config: { meta_pixel_id: "123456789012345", meta_capi_enabled: true, ga4_id: "G-ABC12345", tiktok_pixel_id: "ABCDEFGHIJ12" },
  p_capi_token: "EAAGsecretCapiToken1234567890abcdef",
});
const integStatus = await asMgrRpc("admin_get_integration_status");
check("CAPI status exposes has_capi_token boolean and never raw token", integStatus.has_capi_token === true && !JSON.stringify(integStatus).includes("EAAGsecretCapiToken"));
const settingsPublic = await asRole("anon", null, (tx) => tx.query("select marketing_config from public.store_settings where id=1"));
check("store_settings marketing_config readable by anon but contains no CAPI token", settingsPublic.rows[0].marketing_config.meta_pixel_id === "123456789012345" && !JSON.stringify(settingsPublic.rows[0]).includes("EAAGsecret"));

await resetRates();
const capiAuthOk = await asAnonIp("203.0.113.90", (tx) => rpc(tx, "authorize_capi_client_event", { p_event_name: "AddToCart" }));
check("authorize_capi_client_event authorizes whitelisted event when token configured", capiAuthOk.enabled === true && capiAuthOk.pixel_id === "123456789012345");
await expectFail("authorize_capi_client_event rejects non-whitelisted event names", () =>
  asAnonIp("203.0.113.91", (tx) => rpc(tx, "authorize_capi_client_event", { p_event_name: "ArbitraryCustomEvent" })),
);
await expectFail("anon cannot read edge_get_capi_config service RPC", () =>
  asRole("anon", null, (tx) => rpc(tx, "edge_get_capi_config", {})),
);
await expectFail("authenticated manager cannot read service_role-only edge_get_email_config via RPC grant", () =>
  asMgrRpc("edge_get_email_config", {}),
);

await resetRates();
await asAnonIp("203.0.113.92", (tx) => rpc(tx, "report_client_error", {
  p_payload: { message: "TypeError: password=secret123 failed", stack: "Error at https://nefpixel.vercel.app/x?token=abc\n at line 2", route: "/track?order=NP-1234-ABC", kind: "error" },
}));
await asAnonIp("203.0.113.92", (tx) => rpc(tx, "report_client_error", {
  p_payload: { message: "TypeError: password=secret123 failed", stack: "Error at https://nefpixel.vercel.app/x?token=abc\n at line 2", route: "/track?other=1", kind: "error" },
}));
const errRows = await asMgrRpc("admin_list_client_errors", { p_unresolved_only: true, p_limit: 10 });
check("client error reports redact secrets, strip query params and deduplicate occurrences", errRows.length >= 1 && !JSON.stringify(errRows[0]).includes("secret123") && Number(errRows[0].occurrences) >= 2, JSON.stringify(errRows[0]?.message));
await expectFail("anon cannot read client_error_logs directly", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.client_error_logs")),
);
await expectFail("anon cannot run service_role backup manifest", () => asRole("anon", null, (tx) => rpc(tx, "admin_backup_manifest", {})));

console.log("Catalog bulk updates, bulk stock ledger & CSV import per-row atomicity");
await expectFail("support cannot bulk-update products (manager-only)", () =>
  asSupRpc("admin_bulk_update_products", { p_ids: [TEST_PROD_B], p_patch: { is_featured: true } }),
);
const bulkPriceBefore = Number((await db.query("select price from public.products where id=$1", [TEST_PROD_B])).rows[0].price);
const bulkUpd = await asMgrRpc("admin_bulk_update_products", { p_ids: [TEST_PROD_B, TEST_PROD_C], p_patch: { price_percent_delta: 10, is_featured: true } });
const bulkPriceAfter = Number((await db.query("select price from public.products where id=$1", [TEST_PROD_B])).rows[0].price);
check("bulk price_percent_delta applies rounded percentage change to selected products", bulkUpd.updated === 2 && bulkPriceAfter === Math.max(1, Math.round(bulkPriceBefore * 1.1)), JSON.stringify({ bulkPriceBefore, bulkPriceAfter }));
await expectFail("bulk update rejects mixing percentage and fixed price changes", () =>
  asMgrRpc("admin_bulk_update_products", { p_ids: [TEST_PROD_B], p_patch: { price_percent_delta: 5, price_delta: 100 } }),
);

const stockBeforeBulk = Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_B])).rows[0].stock);
const bulkAdj = await asMgrRpc("admin_bulk_adjust_stock", { p_adjustments: [{ product_id: TEST_PROD_B, delta: 7 }], p_reason: "restock", p_note: "Bulk test restock" });
check("bulk stock adjustment writes ledger movement and updates stock", bulkAdj.adjusted === 1 && Number((await db.query("select stock from public.products where id=$1", [TEST_PROD_B])).rows[0].stock) === stockBeforeBulk + 7 && Number((await db.query("select count(*) from public.inventory_movements where product_id=$1 and note='Bulk test restock'", [TEST_PROD_B])).rows[0].count) === 1);

const importRes = await asMgrRpc("admin_import_products", {
  p_rows: [
    { sku: "CSV-UNIT-001", name: "Clavier Test Import AZERTY", brand: baseProducts[0].brand_name, category: baseProducts[0].cat_slug, price: 4200, stock: 6, status: "active" },
    { sku: "CSV-BAD-ROW", name: "Produit Sans Marque Inconnue", brand: "MarqueQuiNexistePasXYZ", category: baseProducts[0].cat_slug, price: 1000 },
  ],
});
check("CSV import commits valid row and rolls back invalid row independently with per-row error", importRes.created === 1 && importRes.failed === 1 && importRes.errors[0].sku === "CSV-BAD-ROW", JSON.stringify(importRes));
const reimportRes = await asMgrRpc("admin_import_products", {
  p_rows: [{ sku: "csv-unit-001", name: "Clavier Test Import AZERTY", brand: baseProducts[0].brand_name, category: baseProducts[0].cat_slug, price: 4500, stock: 9, status: "active" }],
});
check("re-importing same SKU updates existing product instead of duplicating (case-insensitive)", reimportRes.updated === 1 && reimportRes.created === 0 && Number((await db.query("select count(*) from public.products where lower(sku)='csv-unit-001'")).rows[0].count) === 1);

// POS scan: exact variant SKU returns that variant row; base SKU on variant product expands to active variants.
const scanByVarSku = await asSupRpc("admin_pos_scan", { p_code: "KB-TEST-AZ-BK" });
check("admin_pos_scan by exact variant SKU returns single variant row with variant_id and exact_code_match",
  scanByVarSku.length === 1 && scanByVarSku[0].variant_id === VAR_AZ && scanByVarSku[0].exact_code_match === true,
  JSON.stringify(scanByVarSku));
const baseSkuForPos = (await db.query("select sku from public.products where id = $1", [TEST_PROD_VAR])).rows[0].sku;
const scanByBaseSku = await asSupRpc("admin_pos_scan", { p_code: baseSkuForPos });
check("admin_pos_scan by base SKU on variant product returns its active variants for picker",
  scanByBaseSku.length === 2 && scanByBaseSku.every((r) => r.variant_id && !r.exact_code_match),
  JSON.stringify(scanByBaseSku.map((r) => ({ v: r.variant_id, ex: r.exact_code_match }))));

const health = await asMgrRpc("admin_get_system_health");
check("system health reports schema features, email log mode and backup status slot", health.schema_features.product_variants === true && health.schema_features.purchase_orders === true && ["log", "live"].includes(health.email_mode));


console.log("Condition grades, product UPDATE grants, prebuilt upgrades, paid services, delivery extras, credit conso, reservations");
const SAMPLE_PROD = (await db.query("select p.id, p.price, p.sku from public.products p where p.status='active' and p.price > 5000 and not exists (select 1 from public.product_variants v where v.product_id = p.id) and not exists (select 1 from public.product_bundle_items b where b.bundle_product_id = p.id) limit 1")).rows[0];
const SAMPLE_PROD_ID = SAMPLE_PROD.id;

// Direct column UPDATE on products for gtin/mpn/barcode/condition_grade via manager (RLS + grants regression).
await asRole("authenticated", MANAGER_ID, (tx) =>
  tx.query("update public.products set gtin = $1, mpn = $2, barcode = $3, condition_grade = $4 where id = $5", ["4710009990011", "MPN-TEST-X", "3700000099001", "open_box", SAMPLE_PROD_ID]),
);
const prodCond = (await db.query("select gtin, mpn, barcode, condition_grade from public.products where id=$1", [SAMPLE_PROD_ID])).rows[0];
check("manager direct UPDATE of products gtin/mpn/barcode/condition_grade succeeds (column grants + RLS)", prodCond.gtin === "4710009990011" && prodCond.mpn === "MPN-TEST-X" && prodCond.condition_grade === "open_box");
await asRole("authenticated", SUPPORT_ID, (tx) => tx.query("update public.products set condition_grade = 'used' where id = $1", [SAMPLE_PROD_ID]));
check("support UPDATE of products is filtered to 0 rows by manager-only RLS", (await db.query("select condition_grade from public.products where id=$1", [SAMPLE_PROD_ID])).rows[0].condition_grade === "open_box");
const anonCondSel = await asRole("anon", null, (tx) => tx.query("select condition_grade from public.products where id = $1", [SAMPLE_PROD_ID]));
check("anon can SELECT products condition_grade", anonCondSel.rows[0].condition_grade === "open_box");

// Prebuilt upgrades CRUD + server-side pricing in place_order.
const upgSaved = await asMgrRpc("admin_save_prebuilt_upgrades", {
  p_product_id: SAMPLE_PROD_ID,
  p_options: [
    { slot_label: "RAM", label: "32 Go DDR5", price_delta: 4500, is_default: true, sort_order: 0, is_active: true },
    { slot_label: "Stockage", label: "1 To NVMe", price_delta: 6000, sort_order: 1, is_active: true },
  ],
});
const OPT_RAM = upgSaved.find((u) => u.slot_label === "RAM").id;
const OPT_SSD = upgSaved.find((u) => u.slot_label === "Stockage").id;
const anonUpgs = await asRole("anon", null, (tx) => tx.query("select id, label, price_delta from public.product_upgrade_options where product_id = $1 and is_active = true", [SAMPLE_PROD_ID]));
check("anon can read active product_upgrade_options without is_staff permission error", anonUpgs.rows.length === 2);
await expectFail("support cannot save prebuilt upgrades (manager-only)", () =>
  asSupRpc("admin_save_prebuilt_upgrades", { p_product_id: SAMPLE_PROD_ID, p_options: [] }),
);

const uPrice0 = Number(SAMPLE_PROD.price);
await resetRates();
const upgOrder = await asAnonIp("203.0.113.101", (tx) => rpc(tx, "place_order", {
  p_payload: {
    customer: { full_name: "Upgrades Buyer", phone: "0555100101", wilaya_code: "16", city_id: CITY_16, address: "5 rue des Pins, Alger" },
    delivery: { method: "home" },
    items: [{ product_id: SAMPLE_PROD_ID, quantity: 2, upgrade_option_ids: [OPT_SSD, OPT_RAM] }],
    payment_method: "cod",
  },
}));
const upgOi = (await db.query("select unit_price, line_total, variant_label, selected_upgrades from public.order_items where order_id = $1", [upgOrder.order_id])).rows[0];
check("prebuilt upgrade_option_ids adds server-side price_delta to unit price (base + 4500 + 6000)", Number(upgOi.unit_price) === uPrice0 + 10500 && Number(upgOi.line_total) === (uPrice0 + 10500) * 2, JSON.stringify(upgOi));
check("prebuilt upgrades snapshotted into variant_label and selected_upgrades with component SKUs", upgOi.variant_label.includes("RAM: 32 Go DDR5") && upgOi.variant_label.includes("Stockage: 1 To NVMe") && upgOi.selected_upgrades.length === 2, upgOi.variant_label);
await resetRates();
await expectFail("invalid / foreign upgrade_option_ids rejected at checkout (no price tampering)", () =>
  asAnonIp("203.0.113.102", (tx) => rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Tamper Buyer", phone: "0555100102", wilaya_code: "16", city_id: CITY_16, address: "5 rue des Pins, Alger" },
      delivery: { method: "home" }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1, upgrade_option_ids: ["00000000-0000-4000-8000-000000000999"] }], payment_method: "cod",
    },
  })),
);

console.log("Paid services pricing, order lines and A4 document totals");
await resetRates();
const svcOrder = await asAnonIp("203.0.113.103", (tx) => rpc(tx, "place_order", {
  p_payload: {
    customer: { full_name: "Services Buyer", phone: "0555100103", wilaya_code: "16", city_id: CITY_16, address: "9 rue Larbi Ben M'hidi, Alger" },
    delivery: { method: "home" },
    items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }],
    services: ["assembly", "bios"],
    payment_method: "cod",
  },
}));
const svcRow = (await db.query("select subtotal, services_total, delivery_fee, total from public.orders where id=$1", [svcOrder.order_id])).rows[0];
check("place_order services (assembly 2500 + bios 1000) computes services_total 3500 and includes in total", Number(svcRow.services_total) === 3500 && Number(svcRow.total) === Number(svcRow.subtotal) + 3500 + Number(svcRow.delivery_fee), JSON.stringify(svcRow));
const svcLines = await db.query("select service_code, unit_price from public.order_service_lines where order_id=$1 order by service_code", [svcOrder.order_id]);
check("order_service_lines stores snapshot rows for assembly and bios", svcLines.rows.length === 2 && svcLines.rows[0].service_code === "assembly");
await expectFail("anon cannot read order_service_lines directly (staff only)", () =>
  asRole("anon", null, (tx) => tx.query("select * from public.order_service_lines")),
);
const svcDoc = await asSupRpc("admin_get_order_document", { p_order_id: svcOrder.order_id, p_doc_type: "invoice" });
check("invoice document includes service rows in items and services_total in totals", svcDoc.items.some((i) => i.sku === "SERVICE" || i.is_service === true) && Number(svcDoc.totals.services_total) === 3500, JSON.stringify({ count: svcDoc.items.length }));
await resetRates();
await expectFail("unknown service code in place_order is rejected", () =>
  asAnonIp("203.0.113.104", (tx) => rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Bad Svc", phone: "0555100104", wilaya_code: "16", city_id: CITY_16, address: "9 rue Larbi, Alger" },
      delivery: { method: "home" }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }], services: ["nonexistent_service_x"], payment_method: "cod",
    },
  })),
);

console.log("Delivery micro-fields & COD l'appoint cash tendered validation");
await resetRates();
const cashOrder = await asAnonIp("203.0.113.105", (tx) => rpc(tx, "place_order", {
  p_payload: {
    customer: { full_name: "Cash Tender Buyer", phone: "0555100105", wilaya_code: "16", city_id: CITY_16, address: "15 rue Franklin Roosevelt, Alger" },
    delivery: { method: "home", landmark: "En face de la boulangerie El Baraka", time_slot: "afternoon", parcel_count: 2, fragile: true, cash_tendered: Number(svcRow.total) + 2000 },
    items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }],
    services: ["assembly"],
    payment_method: "cod",
  },
}));
const cashRow = (await db.query("select delivery_landmark, delivery_time_slot, cash_tendered, parcel_count, is_fragile from public.orders where id=$1", [cashOrder.order_id])).rows[0];
check("delivery landmark, time_slot, parcel_count, fragile and COD cash_tendered persisted", cashRow.delivery_landmark.includes("El Baraka") && cashRow.delivery_time_slot === "afternoon" && Number(cashRow.cash_tendered) === Number(svcRow.total) + 2000 && cashRow.parcel_count === 2 && cashRow.is_fragile === true, JSON.stringify(cashRow));
await resetRates();
await expectFail("storefront COD cash_tendered below order total is rejected", () =>
  asAnonIp("203.0.113.106", (tx) => rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Low Cash", phone: "0555100106", wilaya_code: "16", city_id: CITY_16, address: "15 rue Franklin, Alger" },
      delivery: { method: "home", cash_tendered: 10 }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }], payment_method: "cod",
    },
  })),
);
await resetRates();
await expectFail("invalid delivery time_slot is rejected", () =>
  asAnonIp("203.0.113.107", (tx) => rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Bad Slot", phone: "0555100107", wilaya_code: "16", city_id: CITY_16, address: "15 rue Franklin, Alger" },
      delivery: { method: "home", time_slot: "midnight" }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }], payment_method: "cod",
    },
  })),
);
const exUpd = await asSupRpc("admin_update_order_delivery_extras", { p_order_id: cashOrder.order_id, p_delivery: { landmark: "Rue Didouche, pharmacie au coin", time_slot: "morning", parcel_count: 3, fragile: true } });
check("staff can update order delivery extras via RPC", exUpd.time_slot === "morning" && Number(exUpd.parcel_count) === 3 && exUpd.landmark.includes("pharmacie"));

console.log("Credit conso admin-only payment method, finance details & audit");
await resetRates();
await expectFail("storefront place_order rejects credit_conso online payment method", () =>
  asAnonIp("203.0.113.108", (tx) => rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Credit Attempt", phone: "0555100108", wilaya_code: "16", city_id: CITY_16, address: "20 rue des Credit, Alger" },
      delivery: { method: "home" }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }], payment_method: "credit_conso",
    },
  })),
);
const ccOrder = await asMgrRpc("admin_create_order", {
  p_order: {
    customer: { full_name: "Credit Client", phone: "0555100109", wilaya_code: "16", address: "21 avenue Credit Alger" },
    delivery: { method: "home" }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }], payment_method: "credit_conso", source: "phone",
  },
});
check("admin_create_order accepts credit_conso payment method", ccOrder.payment_method === "credit_conso");
const finUpd = await asMgrRpc("admin_set_order_finance_details", { p_order_id: ccOrder.order_id, p_payment_method: "credit_conso", p_bank: "CPA", p_dossier_ref: "DOSS-CC-2027-01" });
check("manager sets credit_conso finance bank and dossier ref", finUpd.payment_method === "credit_conso" && finUpd.finance_bank === "CPA" && finUpd.finance_dossier_ref === "DOSS-CC-2027-01");
const finAudit = await db.query("select count(*)::int as n from public.admin_audit_log where entity_id=$1 and entity_table='orders'", [ccOrder.order_id]);
check("finance details change is recorded in admin_audit_log", finAudit.rows[0].n >= 1);
await expectFail("support cannot set finance payment details (manager-only)", () =>
  asSupRpc("admin_set_order_finance_details", { p_order_id: ccOrder.order_id, p_payment_method: "cod" }),
);

console.log("Phone reservations and expiry engine");
const stockBeforeRes = Number((await db.query("select stock from public.products where id=$1", [SAMPLE_PROD_ID])).rows[0].stock);
const resOrder = await asSupRpc("admin_create_order", {
  p_order: {
    customer: { full_name: "Reserve Client", phone: "0555100110", wilaya_code: "16", address: "3 rue Reserver Alger" },
    delivery: { method: "home" }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }], payment_method: "cod", is_reservation: true, reservation_hours: 24,
  },
});
const resDb = (await db.query("select is_reservation, reservation_expires_at, status from public.orders where id=$1", [resOrder.order_id])).rows[0];
const stockAfterRes = Number((await db.query("select stock from public.products where id=$1", [SAMPLE_PROD_ID])).rows[0].stock);
check("reservation creates pending order holding stock with ~24h expiry", resDb.is_reservation === true && resDb.status === "pending" && stockAfterRes === stockBeforeRes - 1 && (new Date(resDb.reservation_expires_at).getTime() - Date.now()) > 23 * 3600 * 1000);
// Expire only reservation by moving reservation_expires_at into the past; normal pending order remains untouched.
await db.query("update public.orders set reservation_expires_at = now() - interval '1 minute' where id = $1", [resOrder.order_id]);
const normalPending = await asMgrRpc("admin_create_order", {
  p_order: { customer: { full_name: "Normal Pending", phone: "0555100111", wilaya_code: "16", address: "4 rue Normal Alger" }, delivery: { method: "home" }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }], payment_method: "cod", status: "pending", source: "phone" },
});
const expRes = await asRole("service_role", null, async (tx) => {
  await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "service_role" })]);
  return rpc(tx, "expire_stale_pending_orders_core", { p_limit: 50 });
});
const resAfterExp = (await db.query("select status from public.orders where id=$1", [resOrder.order_id])).rows[0].status;
const normAfterExp = (await db.query("select status from public.orders where id=$1", [normalPending.order_id])).rows[0].status;
check("expiry engine expires overdue reservations but NOT fresh normal pending orders, restoring stock", expRes >= 1 && resAfterExp === "cancelled" && normAfterExp === "pending" && Number((await db.query("select stock from public.products where id=$1", [SAMPLE_PROD_ID])).rows[0].stock) === stockBeforeRes - 1);

console.log("Trade-in ticketed photos, request lifecycle & offer promo codes");
await resetRates();
const tiTickets = await asAnonIp("203.0.113.111", (tx) => rpc(tx, "request_tradein_upload_tickets", { p_files: [{ name: "gpu.jpg", type: "image/jpeg", size: 80000 }] }));
check("trade-in upload tickets mint tradein/YYYYMM/uuid.jpg paths", Array.isArray(tiTickets.paths) && /^tradein\/[0-9]{6}\/[0-9a-f-]{36}\.jpg$/.test(tiTickets.paths[0]), JSON.stringify(tiTickets));
const tiConsume1 = await asAnonIp("203.0.113.112", (tx) => rpc(tx, "consume_upload_ticket", { p_bucket: "media", p_name: tiTickets.paths[0] }));
const tiConsume2 = await asAnonIp("203.0.113.112", (tx) => rpc(tx, "consume_upload_ticket", { p_bucket: "media", p_name: tiTickets.paths[0] }));
check("trade-in upload tickets consume once via shared ticket function (tradein/ regex allowed)", tiConsume1 === true && tiConsume2 === false);
const tiUrl = "https://zclwdwelaoyzkmdrsygk.supabase.co/storage/v1/object/public/media/" + tiTickets.paths[0];
await resetRates();
const tiSub = await asAnonIp("203.0.113.113", (tx) => rpc(tx, "submit_trade_in_request", {
  p_payload: { full_name: "Karim Trade", phone: "0555223344", item_type: "gpu", brand_model: "RTX 3060 Ti 8GB", condition_grade: "used_working", age_text: "2 ans", defects: "Boite absente", images: [tiUrl] },
}));
check("guest submits trade-in request with reference TRD-", tiSub.ok === true && tiSub.reference.startsWith("TRD-"));
await resetRates();
await expectFail("trade-in submit rejects external non-ticketed photo URLs", () =>
  asAnonIp("203.0.113.114", (tx) => rpc(tx, "submit_trade_in_request", {
    p_payload: { full_name: "Bad Img", phone: "0555223345", item_type: "gpu", brand_model: "RX 580", condition_grade: "used_working", images: ["https://evil.example.com/gpu.jpg"] },
  })),
);
await expectFail("trade-in lookup with wrong phone is denied without leaking details", () =>
  asAnonIp("203.0.113.115", (tx) => rpc(tx, "lookup_trade_in", { p_reference: tiSub.reference, p_phone: "0555999998" })),
);
const tiLook = await asAnonIp("203.0.113.116", (tx) => rpc(tx, "lookup_trade_in", { p_reference: tiSub.reference, p_phone: "0555223344" }));
check("trade-in owner lookup returns status/offer fields without internal_note", tiLook.reference === tiSub.reference && tiLook.status === "submitted" && tiLook.internal_note === undefined);

await expectFail("support cannot set trade-in offer amount (manager-only)", () =>
  asSupRpc("admin_update_trade_in", { p_id: tiSub.id, p_offer_amount: 20000 }),
);
const tiStaffStatus = await asSupRpc("admin_update_trade_in", { p_id: tiSub.id, p_status: "reviewing" });
check("support can move trade-in status to reviewing", tiStaffStatus.status === "reviewing");

const tiOffer = await asMgrRpc("admin_update_trade_in", { p_id: tiSub.id, p_offer_amount: 35000, p_issue_promo: true, p_customer_note: "Offre de reprise 35 000 DA" });
check("manager sets offer and issues single-use fixed promo code for buyback value", tiOffer.status === "offered" && Number(tiOffer.offer_amount) === 35000 && String(tiOffer.offer_promo_code).startsWith("TRD-"), JSON.stringify({ code: tiOffer.offer_promo_code }));

// Redeem generated buyback promo code at storefront checkout (single use).
await resetRates();
const tiRedeem = await asAnonIp("203.0.113.117", (tx) => rpc(tx, "place_order", {
  p_payload: {
    customer: { full_name: "Trade Upgrade Buyer", phone: "0555223344", wilaya_code: "16", city_id: CITY_16, address: "8 rue Upgrade Alger" },
    delivery: { method: "home" }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }], promo_code: tiOffer.offer_promo_code, payment_method: "cod",
  },
}));
check("trade-in promo code redeems fixed discount at checkout (capped at subtotal)", Number(tiRedeem.discount_total) === Math.min(35000, uPrice0), JSON.stringify(tiRedeem));
await resetRates();
await expectFail("single-use trade-in promo code cannot be redeemed twice", () =>
  asAnonIp("203.0.113.118", (tx) => rpc(tx, "place_order", {
    p_payload: {
      customer: { full_name: "Trade Upgrade Buyer", phone: "0555223344", wilaya_code: "16", city_id: CITY_16, address: "8 rue Upgrade Alger" },
      delivery: { method: "home" }, items: [{ product_id: SAMPLE_PROD_ID, quantity: 1 }], promo_code: tiOffer.offer_promo_code, payment_method: "cod",
    },
  })),
);
await expectFail("anon cannot SELECT trade_in_requests table directly", () =>
  asRole("anon", null, (tx) => tx.query("select count(*) from public.trade_in_requests")),
);

console.log("Review helpful votes, verified grant, gallery flag, on-site alerts & velocity forecast");
const anonRevGrant = await asRole("anon", null, (tx) => tx.query("select is_verified, helpful_count, featured_in_gallery from public.product_reviews limit 1"));
check("anon can SELECT is_verified, helpful_count and featured_in_gallery on product_reviews", anonRevGrant.rows.length >= 1 && anonRevGrant.rows[0].helpful_count !== undefined);
const revVoteId = (await db.query("select id, helpful_count from public.product_reviews where status='approved' limit 1")).rows[0];
const v1 = await asAnonIp("203.0.113.121", (tx) => rpc(tx, "vote_review_helpful", { p_review_id: revVoteId.id }));
const v2 = await asAnonIp("203.0.113.121", (tx) => rpc(tx, "vote_review_helpful", { p_review_id: revVoteId.id }));
const v3 = await asAnonIp("203.0.113.122", (tx) => rpc(tx, "vote_review_helpful", { p_review_id: revVoteId.id }));
check("review helpful vote deduplicates per IP hash and counts distinct voters", v1.voted === true && Number(v1.helpful_count) === Number(revVoteId.helpful_count) + 1 && v2.voted === false && Number(v2.helpful_count) === Number(v1.helpful_count) && Number(v3.helpful_count) === Number(v1.helpful_count) + 1);

const noPhotoRev = (await db.query("select id from public.product_reviews where jsonb_array_length(coalesce(images, '[]'::jsonb)) = 0 limit 1")).rows[0]?.id;
if (noPhotoRev) {
  await expectFail("review without photos cannot be featured in customer gallery", () =>
    asSupRpc("admin_set_review_gallery_featured", { p_review_id: noPhotoRev, p_featured: true }),
  );
}
await db.query("update public.product_reviews set status = 'approved' where id = $1", [photoReview.id]).catch(() => undefined);
const photoRevId = (await db.query("select id from public.product_reviews where jsonb_array_length(coalesce(images, '[]'::jsonb)) > 0 limit 1")).rows[0]?.id;
if (photoRevId) {
  const gf = await asSupRpc("admin_set_review_gallery_featured", { p_review_id: photoRevId, p_featured: true });
  check("review with photos can be toggled into customer builds gallery by staff", gf.featured_in_gallery === true);
}

// Alerts phone lookup over restock_notifications and price_alerts.
const AL_PROD_1 = (await db.query("select id from public.products where status='active' limit 1")).rows[0].id;
const AL_PROD_2 = (await db.query("select id from public.products where status='active' and price > 5000 limit 1 offset 3")).rows[0].id;
await db.query("delete from public.restock_notifications where phone = '0555887766'");
await db.query("delete from public.price_alerts where phone = '0555887766'");
await db.query("insert into public.restock_notifications (product_id, phone, status) values ($1, '0555887766', 'pending')", [AL_PROD_1]);
await db.query("insert into public.price_alerts (product_id, phone, reference_price, target_price, status) values ($1, '0555887766', 100000, 90000, 'active')", [AL_PROD_2]);
await resetRates();
const myAlerts = await asAnonIp("203.0.113.123", (tx) => rpc(tx, "get_my_alerts", { p_phone: "+213 555 88 77 66" }));
check("get_my_alerts finds subscriber restock & price-drop alerts by phone with is_ready flags and no phone leak", myAlerts.length === 2 && myAlerts.some((a) => a.kind === "restock") && myAlerts.some((a) => a.kind === "price_drop" && a.reference_price === 100000) && myAlerts.every((a) => a.phone === undefined), JSON.stringify(myAlerts).slice(0, 180));
await expectFail("get_my_alerts rejects malformed phone numbers", () =>
  asAnonIp("203.0.113.124", (tx) => rpc(tx, "get_my_alerts", { p_phone: "12" })),
);

// Finance margin settings grants
const finRatesSel = await asRole("anon", null, (tx) => tx.query("select finance_margin_percent, finance_insurance_percent from public.store_settings where id = 1"));
check("anon can SELECT finance margin and insurance rates", finRatesSel.rows[0].finance_margin_percent !== undefined);
await asRole("authenticated", MANAGER_ID, (tx) => tx.query("update public.store_settings set finance_margin_percent = 9.25 where id = 1"));
check("manager can UPDATE finance_margin_percent on store_settings (column update grant)", Number((await db.query("select finance_margin_percent from public.store_settings where id=1")).rows[0].finance_margin_percent) === 9.25);

// Stock velocity forecast
await expectFail("support cannot read stock velocity forecast (manager-only)", () => asSupRpc("get_stock_velocity_forecast", { p_days: 30 }));
const forecast = await asMgrRpc("get_stock_velocity_forecast", { p_days: 30, p_horizon_days: 14 });
check("manager stock velocity forecast returns computed daily velocity & suggested reorder quantities", Array.isArray(forecast.items) && forecast.items.length > 0 && forecast.items.every((i) => i.avg_daily > 0 && i.suggested_order_qty >= 0), JSON.stringify(forecast.items[0]));

console.log(`\n${passed} passed, ${failed} failed`);
await db.close();
process.exit(failed ? 1 : 0);
