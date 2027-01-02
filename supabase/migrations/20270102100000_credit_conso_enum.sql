-- Adds offline bank consumer-credit payment tag (admin/manual orders only).
-- Single statement in its own file so PostgreSQL commits the enum value before later files reference it.
alter type public.payment_method add value if not exists 'credit_conso';
