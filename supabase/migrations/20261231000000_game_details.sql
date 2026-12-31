-- Data for the game details window and for searching by regional titles.

begin;

-- Titles used in other regions, e.g. the German or Polish name.
alter table public.deals
  add column alt_titles text[] not null default '{}';

create table public.game_details (
  game_id text primary key references public.deals (game_id) on delete cascade,
  store_ids jsonb not null default '{}',   -- region -> PlayStation Store product ID
  trailers text[] not null default '{}',
  screenshots text[] not null default '{}'
);

alter table public.game_details enable row level security;

create policy "Anyone can view game details"
  on public.game_details for select to anon, authenticated using (true);

revoke all on public.game_details from anon, authenticated;
grant select on public.game_details to anon, authenticated;
grant all on public.game_details to service_role;

-- Saves one batch and returns the number of new or changed rows.
create function public.save_details(rows jsonb)
returns integer
language sql
set search_path = ''
as $$
  with saved as (
    insert into public.game_details as d (game_id, store_ids, trailers, screenshots)
    select game_id, store_ids, trailers, screenshots
    from jsonb_to_recordset(rows) as r (
      game_id text, store_ids jsonb, trailers text[], screenshots text[]
    )
    on conflict (game_id) do update set
      store_ids = excluded.store_ids,
      trailers = excluded.trailers,
      screenshots = excluded.screenshots
    where (d.store_ids, d.trailers, d.screenshots)
      is distinct from (excluded.store_ids, excluded.trailers, excluded.screenshots)
    returning 1
  )
  select count(*)::integer from saved;
$$;

revoke execute on function public.save_details(jsonb)
  from public, anon, authenticated;
grant execute on function public.save_details(jsonb) to service_role;

commit;
