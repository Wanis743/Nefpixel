-- Index foreign-key columns used in joins, policy checks and operational lookups.
create index if not exists buying_guides_category_id_idx on public.buying_guides (category_id);
create index if not exists customer_interactions_created_by_idx on public.customer_interactions (created_by);
create index if not exists customers_city_id_idx on public.customers (city_id);
create index if not exists hero_slides_product_id_idx on public.hero_slides (product_id);
create index if not exists inventory_movements_created_by_idx on public.inventory_movements (created_by);
create index if not exists inventory_movements_order_id_idx on public.inventory_movements (order_id);
create index if not exists order_events_created_by_idx on public.order_events (created_by);
create index if not exists orders_city_id_idx on public.orders (city_id);
create index if not exists orders_promotion_id_idx on public.orders (promotion_id);
create index if not exists product_reviews_moderated_by_idx on public.product_reviews (moderated_by);
create index if not exists promotions_category_id_idx on public.promotions (category_id);
create index if not exists promotions_product_id_idx on public.promotions (product_id);
