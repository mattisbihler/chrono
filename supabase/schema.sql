create table if not exists public.cards (
  id text primary key,                        -- short UID used in ?id=<id>
  spotify_id text not null,
  title text not null,
  artists text[] not null,                    -- list of artists, e.g. ['Artist A', 'Artist B']
  playlist text not null,
  card_color text default '#1DB954',
  show_single_artist boolean not null default false,
  is_black_and_white boolean not null default false,

  -- Optional / nullable card metadata fields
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

create index if not exists idx_cards_spotify_id on public.cards (spotify_id);

alter table public.cards enable row level security;

create policy "Public read access"
on public.cards for select
to anon
using (true);

create policy "Public insert access"
on public.cards for insert
to anon
with check (true);

-- Direct UPDATE/DELETE are blocked by RLS; edits go through this owner-checked RPC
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
  p_estimated_earnings numeric
)
returns boolean
language plpgsql
security definer
as $$ begin update public.cards set title = p_title, artists = p_artists, card_color = p_card_color, show_single_artist = p_show_single_artist, is_black_and_white = p_is_black_and_white, release_date = p_release_date, song_length = p_song_length, shazam_searches = p_shazam_searches, spotify_streams = p_spotify_streams, units_sold = p_units_sold, peak_chart_position = p_peak_chart_position, song_word_count = p_song_word_count, estimated_earnings = p_estimated_earnings where id = p_id and session_id = p_session_id;    return found; end; $$;
