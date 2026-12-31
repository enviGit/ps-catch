-- Start price tracking again. Until 2026-12-31 the scraper could swap the prices
-- of products with the same name, so the first days hold changes that never happened.

begin;

truncate public.price_history;

update public.prices
set lowest_price = price, lowest_at = now(), changed_at = now();

commit;
