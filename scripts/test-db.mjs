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
    params.push(typeof value === "object" && value !== null ? JSON.stringify(value) : value);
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

console.log("Batch 3: manual POS orders, verified reviews, RMA & serials, auto-expiry, suppliers");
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
console.log("Batch 4: guides slugs, pickup, pre-orders, Q&A, price alerts, saved carts, invoices, promo limits, finance, COD remittance, unsubscribe");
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
  db.query("update public.orders set invoice_number = 'FA-HACK' where id = $1", [invOrder.order_id]),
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

console.log(`\n${passed} passed, ${failed} failed`);
await db.close();
process.exit(failed ? 1 : 0);
