-- Compact price history with a 12-month limit.
--
-- Before: one row (about 185 bytes) per price change, plus one for every price
-- that never changed. Now: one row per game and region, created on the first
-- change, and 8 bytes for each further change. At most one entry per day.
--
-- The lowest price ever lives in prices.lowest_price, so it survives the limit.

begin;

alter table public.price_history rename to price_history_old;

create table public.price_history (
  game_id text not null,
  region text not null,
  days date[] not null,
  cents integer[] not null,  -- cents[i] is the price from days[i] on
  primary key (game_id, region),
  check (cardinality(days) = cardinality(cents))
);

-- Keep only real price changes, and the last price of each day.
insert into public.price_history (game_id, region, days, cents)
select game_id, region, array_agg(day order by day), array_agg(cents order by day)
from (
  select distinct on (game_id, region, recorded_at::date)
    game_id, region, recorded_at::date as day, (price * 100)::integer as cents
  from public.price_history_old
  order by game_id, region, recorded_at::date, recorded_at desc
) daily
group by game_id, region
having count(distinct cents) > 1;

-- Not used any more. Kept, without public access, until it is dropped by hand.
revoke all on public.price_history_old from anon, authenticated;

alter table public.price_history enable row level security;
create policy "Anyone can view price history"
  on public.price_history for select to anon, authenticated using (true);
revoke all on public.price_history from anon, authenticated;
grant select on public.price_history to anon, authenticated;
grant all on public.price_history to service_role;

create or replace function public.save_prices(rows jsonb, seen_at timestamptz)
returns integer
language sql
set search_path = ''
as $$
  with incoming as (
    select *
    from jsonb_to_recordset(rows) as r (
      game_id text, region text, currency text,
      base_price numeric(10, 2), price numeric(10, 2)
    )
  ),
  changed as (
    select
      i.*,
      p.price as old_price,
      p.changed_at as old_changed_at,
      p.lowest_price as old_lowest,
      p.lowest_at as old_lowest_at,
      h.days as old_days,
      h.cents as old_cents
    from incoming i
    left join public.prices p using (game_id, region)
    left join public.price_history h using (game_id, region)
    where p.game_id is null
      or (p.base_price, p.price) is distinct from (i.base_price, i.price)
  ),
  logged as (
    insert into public.price_history (game_id, region, days, cents)
    select c.game_id, c.region, entries.days, entries.cents
    from changed c
    cross join lateral (
      select
        array_agg(day order by day) as days,
        array_agg(amount order by day) as cents
      from (
        select day, amount
        from unnest(
          coalesce(c.old_days, array[c.old_changed_at::date]),
          coalesce(c.old_cents, array[(c.old_price * 100)::integer])
        ) as past (day, amount)
        where day < seen_at::date and day >= seen_at::date - 365
        union all
        select seen_at::date, (c.price * 100)::integer
      ) kept
    ) entries
    -- A new price, or a game that came back to the store at another price
    where coalesce(
      c.old_price * 100, c.old_cents[cardinality(c.old_cents)]
    ) <> c.price * 100
    on conflict (game_id, region) do update set
      days = excluded.days,
      cents = excluded.cents
  ),
  saved as (
    insert into public.prices (
      game_id, region, currency, base_price, price,
      lowest_price, lowest_at, changed_at
    )
    select
      c.game_id, c.region, c.currency, c.base_price, c.price,
      least(c.price, low.price),
      case when low.price <= c.price then low.at else seen_at end,
      case when c.old_price = c.price then c.old_changed_at else seen_at end
    from changed c
    left join lateral (
      select amount / 100.0 as price, day::timestamptz as at
      from unnest(c.old_days, c.old_cents) as past (day, amount)
      where c.old_price is null
      union all
      select c.old_lowest, c.old_lowest_at where c.old_price is not null
      order by 1, 2
      limit 1
    ) low on true
    on conflict (game_id, region) do update set
      currency = excluded.currency,
      base_price = excluded.base_price,
      price = excluded.price,
      lowest_price = excluded.lowest_price,
      lowest_at = excluded.lowest_at,
      changed_at = excluded.changed_at
    returning 1
  )
  select count(*)::integer from saved;
$$;

create or replace function public.delete_old_deals(cutoff timestamptz)
returns void
language sql
set search_path = ''
as $$
  delete from public.deals d
  where d.last_seen < cutoff
    and not exists (
      select 1 from public.wishlists w where w.game_id = d.game_id
    );

  delete from public.prices p
  using public.deals d
  where d.game_id = p.game_id
    and not (d.prices ? p.region);

  -- No price change for a year: the current price is still in prices.
  delete from public.price_history h
  where h.days[cardinality(h.days)] < cutoff::date - 365;
$$;

commit;
