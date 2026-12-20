-- Chrono database schema. Run it in the Supabase SQL Editor; it can be run again safely and
-- also upgrades a database created with an older version of this script, keeping all cards.
-- It runs as one transaction: if a statement fails, nothing is changed.
--
-- Access model (the site only uses the publishable/anon key):
--   - anyone can read a card by its ID, except session_id (column grants below)
--   - anyone can insert cards
--   - nobody can update or delete cards directly; edits go through
--     update_card_if_owner and set_card_data_for_session, which require the
--     cards' session_id
--   - session_id is a random UUID kept in the creator's browser and acts as the
--     edit secret, so it must never be readable through the API

begin;

create table if not exists public.cards (
  id text primary key,                        -- short UID used in ?id=<id>
  spotify_id text not null,
  title text not null,
  artists text[] not null,                    -- list of artists, e.g. ['Artist A', 'Artist B']
  playlist text not null,
  show_single_artist boolean not null default false,
  is_black_and_white boolean not null default false,

  -- Optional / nullable card metadata fields
  card_color text,
  release_date text,
  song_length text,
  shazam_searches bigint,
  spotify_streams bigint,
  units_sold bigint,
  peak_chart_position integer,
  song_word_count integer,
  estimated_earnings numeric,

  session_id text not null,                   -- unique per imported playlist in browser
  created_at timestamptz default now()
);

-- Which datapoints the card shows, and the datapoints the user added.
--   custom_data:   [{"key": "custom-...", "name": "Mood", "icon": "mood", "value": "Happy"}, ...]
--                  icon is a Material Symbols Sharp name (CUSTOM_DATA_ICONS in js/card-renderer.js)
--   selected_data: keys of the shown datapoints, built-in and custom, in display order;
--                  null on cards saved before this column existed: they show every non-null value
alter table public.cards add column if not exists custom_data jsonb;
alter table public.cards add column if not exists selected_data text[];

-- Anyone can insert cards, so keep both small.
alter table public.cards drop constraint if exists cards_custom_data_check;
alter table public.cards add constraint cards_custom_data_check check (
  case
    when custom_data is null then true
    when jsonb_typeof(custom_data) <> 'array' then false
    else jsonb_array_length(custom_data) <= 20 and octet_length(custom_data::text) <= 8192
  end
);
alter table public.cards drop constraint if exists cards_selected_data_check;
alter table public.cards add constraint cards_selected_data_check check (
  selected_data is null
  or (cardinality(selected_data) <= 32 and octet_length(selected_data::text) <= 2048)
);

create index if not exists idx_cards_spotify_id on public.cards (spotify_id);

-- Row-level security ---------------------------------------------------------

alter table public.cards enable row level security;

drop policy if exists "Public read access" on public.cards;
create policy "Public read access"
on public.cards for select
to anon
using (true);

drop policy if exists "Public insert access" on public.cards;
create policy "Public insert access"
on public.cards for insert
to anon
with check (true);

-- Privileges -----------------------------------------------------------------
-- Supabase grants every privilege on new tables to anon and authenticated.
-- Keep only what the site needs: insert, and select without session_id.

revoke all on public.cards from anon, authenticated;
grant insert on public.cards to anon;
grant select (
  id, spotify_id, title, artists, playlist, show_single_artist,
  is_black_and_white, card_color, release_date, song_length,
  shazam_searches, spotify_streams, units_sold, peak_chart_position,
  song_word_count, estimated_earnings, created_at, custom_data, selected_data
) on public.cards to anon;

-- Owner functions --------------------------------------------------------------
-- security definer: they run with the owner's rights and bypass RLS, so each one
-- filters on the caller-supplied session_id.

-- Dropped first: create or replace cannot change the returned columns.
drop function if exists public.get_cards_for_session(text);
create function public.get_cards_for_session(p_session_id text)
returns table (
  id text,
  spotify_id text,
  title text,
  artists text[],
  playlist text,
  show_single_artist boolean,
  is_black_and_white boolean,
  card_color text,
  release_date text,
  song_length text,
  shazam_searches bigint,
  spotify_streams bigint,
  units_sold bigint,
  peak_chart_position integer,
  song_word_count integer,
  estimated_earnings numeric,
  created_at timestamptz,
  custom_data jsonb,
  selected_data text[]
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id, c.spotify_id, c.title, c.artists, c.playlist,
         c.show_single_artist, c.is_black_and_white, c.card_color,
         c.release_date, c.song_length, c.shazam_searches,
         c.spotify_streams, c.units_sold, c.peak_chart_position,
         c.song_word_count, c.estimated_earnings, c.created_at,
         c.custom_data, c.selected_data
  from public.cards c
  where c.session_id = p_session_id;
$$;

revoke all on function public.get_cards_for_session(text) from public, authenticated;
grant execute on function public.get_cards_for_session(text) to anon;

-- Updates one card if p_session_id matches. Returns false when no card matched.
-- p_custom_data, p_selected_data and p_spotify_id (a new track for a card whose song is gone) are
-- optional, so an older version of the site can still call it; null keeps the stored value (send an
-- empty array to remove all custom data).
-- The versions without them are dropped, because two versions would make API calls ambiguous.
drop function if exists public.update_card_if_owner(
  text, text, text, text[], text, boolean, boolean, text, text,
  bigint, bigint, bigint, integer, integer, numeric
);
drop function if exists public.update_card_if_owner(
  text, text, text, text[], text, boolean, boolean, text, text,
  bigint, bigint, bigint, integer, integer, numeric, jsonb, text[]
);
create or replace function public.update_card_if_owner(
  p_id text,
  p_session_id text,
  p_title text,
  p_artists text[],
  p_card_color text,
  p_show_single_artist boolean,
  p_is_black_and_white boolean,
  p_release_date text,
  p_song_length text,
  p_shazam_searches bigint,
  p_spotify_streams bigint,
  p_units_sold bigint,
  p_peak_chart_position integer,
  p_song_word_count integer,
  p_estimated_earnings numeric,
  p_custom_data jsonb default null,
  p_selected_data text[] default null,
  p_spotify_id text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.cards
  set title = p_title,
      artists = p_artists,
      card_color = p_card_color,
      show_single_artist = p_show_single_artist,
      is_black_and_white = p_is_black_and_white,
      release_date = p_release_date,
      song_length = p_song_length,
      shazam_searches = p_shazam_searches,
      spotify_streams = p_spotify_streams,
      units_sold = p_units_sold,
      peak_chart_position = p_peak_chart_position,
      song_word_count = p_song_word_count,
      estimated_earnings = p_estimated_earnings,
      custom_data = coalesce(p_custom_data, custom_data),
      selected_data = coalesce(p_selected_data, selected_data),
      spotify_id = coalesce(p_spotify_id, spotify_id)
  where id = p_id
    and session_id = p_session_id;
  return found;
end;
$$;

revoke all on function public.update_card_if_owner(
  text, text, text, text[], text, boolean, boolean, text, text,
  bigint, bigint, bigint, integer, integer, numeric, jsonb, text[], text
) from public, authenticated;
grant execute on function public.update_card_if_owner(
  text, text, text, text[], text, boolean, boolean, text, text,
  bigint, bigint, bigint, integer, integer, numeric, jsonb, text[], text
) to anon;

-- Sets the shown datapoints of every card of a session (one playlist) at once, and removes custom
-- data whose key is not in p_custom_keys (datapoints the user deleted). Returns the number of cards.
create or replace function public.set_card_data_for_session(
  p_session_id text,
  p_selected_data text[],
  p_custom_keys text[]
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  updated integer;
begin
  update public.cards c
  set selected_data = p_selected_data,
      custom_data = case
        when c.custom_data is null then null
        else (
          select coalesce(jsonb_agg(entry.item order by entry.ord), '[]'::jsonb)
          from jsonb_array_elements(c.custom_data) with ordinality as entry(item, ord)
          where entry.item ->> 'key' = any (p_custom_keys)
        )
      end
  where c.session_id = p_session_id;
  get diagnostics updated = row_count;
  return updated;
end;
$$;

revoke all on function public.set_card_data_for_session(text, text[], text[]) from public, authenticated;
grant execute on function public.set_card_data_for_session(text, text[], text[]) to anon;

-- Makes the API notice the new columns and functions right away.
notify pgrst, 'reload schema';

commit;
