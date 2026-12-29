-- Lock down public access to deals, wishlists and the cleanup function.
--
-- Before running: the SUPABASE_KEY secret used by the scraper must be a
-- service_role / sb_secret_ key. With an anon / sb_publishable_ key the scraper
-- will no longer be able to write.

begin;

-- deals: everyone can read, only the scraper (service_role) can write.
alter table public.deals enable row level security;

create policy "Anyone can view deals"
  on public.deals for select
  to anon, authenticated
  using (true);

revoke all on public.deals from anon, authenticated;
grant select on public.deals to anon, authenticated;

-- wishlists: signed-in users only. Existing RLS policies limit them to own rows.
revoke all on public.wishlists from anon, authenticated;
grant select, insert, delete on public.wishlists to authenticated;

alter table public.wishlists
  alter column user_id set not null,
  alter column game_id set not null;

-- Same behaviour as before, but a NULL in wishlists can no longer turn the
-- cleanup off (NOT IN with a NULL matches nothing).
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
$$;

revoke execute on function public.delete_old_deals(timestamptz)
  from public, anon, authenticated;
grant execute on function public.delete_old_deals(timestamptz) to service_role;

-- Duplicate of deals_game_id_key, which the wishlists foreign key uses.
alter table public.deals drop constraint unique_game_id;

commit;
