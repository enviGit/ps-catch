-- Numeric prices and price history.
--
-- prices         current price per game and region, plus the lowest one recorded
-- price_history  one row per price change; kept when a game leaves the store,
--                so there is no foreign key to deals

begin;

create table public.prices (
  game_id text not null references public.deals (game_id) on delete cascade,
  region text not null check (region in ('US', 'GB', 'DE', 'PL')),
  currency text not null,
  base_price numeric(10, 2) not null check (base_price >= 0),
  price numeric(10, 2) not null check (price >= 0),
  lowest_price numeric(10, 2) not null,
  lowest_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (game_id, region)
);

create table public.price_history (
  game_id text not null,
  region text not null,
  recorded_at timestamptz not null,
  base_price numeric(10, 2) not null,
  price numeric(10, 2) not null,
  primary key (game_id, region, recorded_at)
);

alter table public.prices enable row level security;
alter table public.price_history enable row level security;

create policy "Anyone can view prices"
  on public.prices for select to anon, authenticated using (true);
create policy "Anyone can view price history"
  on public.price_history for select to anon, authenticated using (true);

revoke all on public.prices, public.price_history from anon, authenticated;
grant select on public.prices, public.price_history to anon, authenticated;
grant all on public.prices, public.price_history to service_role;

-- Saves one batch. Only new or changed prices are written, so sending the same
-- batch again does nothing. Returns the number of changes.
create function public.save_prices(rows jsonb, seen_at timestamptz)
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
    select i.*
    from incoming i
    left join public.prices p using (game_id, region)
    where p.game_id is null
      or (p.base_price, p.price) is distinct from (i.base_price, i.price)
  ),
  logged as (
    insert into public.price_history (game_id, region, recorded_at, base_price, price)
    select game_id, region, seen_at, base_price, price
    from changed
    on conflict do nothing
  ),
  saved as (
    insert into public.prices (
      game_id, region, currency, base_price, price,
      lowest_price, lowest_at, changed_at
    )
    select
      c.game_id, c.region, c.currency, c.base_price, c.price,
      least(c.price, h.price),
      case when h.price <= c.price then h.recorded_at else seen_at end,
      seen_at
    from changed c
    left join lateral (
      select ph.price, ph.recorded_at
      from public.price_history ph
      where ph.game_id = c.game_id and ph.region = c.region
      order by ph.price, ph.recorded_at
      limit 1
    ) h on true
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

-- Also drop current prices for regions where a game is no longer sold.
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
$$;

revoke execute on function public.save_prices(jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.save_prices(jsonb, timestamptz) to service_role;

commit;
