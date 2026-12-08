-- Zholi online: initial schema.
-- Security model:
--   * Clients (anon/authenticated) can only SELECT, and only rows of rooms they are in.
--   * Every write goes through Next.js route handlers using the service role,
--     mostly via the SECURITY DEFINER functions below.
--   * game_secrets (deck order, all hands, RNG seed) has RLS enabled and no
--     policies, so it is readable only by the service role.

-- ───────────────────────── tables ─────────────────────────

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  host_id uuid not null,
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.room_players (
  room_id uuid not null references public.rooms (id) on delete cascade,
  player_id uuid not null references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 20),
  seat smallint not null check (seat between 0 and 5),
  joined_at timestamptz not null default now(),
  primary key (room_id, player_id),
  unique (room_id, seat)
);
create index room_players_player_idx on public.room_players (player_id);

-- Public projection of the game: hand counts, melds, discard top, scores, turn.
create table public.games (
  room_id uuid primary key references public.rooms (id) on delete cascade,
  version integer not null,
  public_state jsonb not null,
  deadline timestamptz,
  updated_at timestamptz not null default now()
);

-- One row per player; readable only by its owner.
create table public.hands (
  room_id uuid not null references public.games (room_id) on delete cascade,
  player_id uuid not null,
  cards jsonb not null,
  drawn_card text,
  version integer not null,
  primary key (room_id, player_id)
);

-- Full authoritative engine state. Service role only.
create table public.game_secrets (
  room_id uuid primary key references public.rooms (id) on delete cascade,
  version integer not null,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

-- ───────────────────────── RLS ─────────────────────────

create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.room_players rp
    where rp.room_id = p_room_id and rp.player_id = (select auth.uid())
  );
$$;

alter table public.rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.games enable row level security;
alter table public.hands enable row level security;
alter table public.game_secrets enable row level security;

create policy "members read room" on public.rooms
  for select to authenticated using (public.is_room_member(id));
create policy "members read players" on public.room_players
  for select to authenticated using (public.is_room_member(room_id));
create policy "members read game" on public.games
  for select to authenticated using (public.is_room_member(room_id));
create policy "owner reads hand" on public.hands
  for select to authenticated using (player_id = (select auth.uid()));
-- game_secrets: intentionally no policies.

revoke all on public.rooms, public.room_players, public.games, public.hands, public.game_secrets
  from anon, authenticated;
grant select on public.rooms, public.room_players, public.games, public.hands to authenticated;

-- ───────────────────────── lobby functions ─────────────────────────

create or replace function public.create_room(p_code text, p_host uuid, p_nickname text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room uuid;
begin
  -- Housekeeping so the free tier never fills up: drop rooms idle for 3 days.
  delete from public.rooms where updated_at < now() - interval '3 days';

  insert into public.rooms (code, host_id) values (p_code, p_host) returning id into v_room;
  insert into public.room_players (room_id, player_id, nickname, seat) values (v_room, p_host, p_nickname, 0);
  return v_room;
end;
$$;

create or replace function public.join_room(p_code text, p_player uuid, p_nickname text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.rooms;
  v_seat smallint;
begin
  select * into v_room from public.rooms where code = p_code for update;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  -- Re-joining (reconnect): keep the seat, refresh the nickname while in the lobby.
  if exists (select 1 from public.room_players where room_id = v_room.id and player_id = p_player) then
    if v_room.status = 'lobby' then
      update public.room_players set nickname = p_nickname where room_id = v_room.id and player_id = p_player;
      update public.rooms set updated_at = now() where id = v_room.id;
    end if;
    return v_room.id;
  end if;

  if v_room.status <> 'lobby' then
    raise exception 'ROOM_STARTED';
  end if;

  select s into v_seat
  from generate_series(0, 5) as s
  where s not in (select seat from public.room_players where room_id = v_room.id)
  order by s
  limit 1;
  if v_seat is null then
    raise exception 'ROOM_FULL';
  end if;

  insert into public.room_players (room_id, player_id, nickname, seat) values (v_room.id, p_player, p_nickname, v_seat);
  update public.rooms set updated_at = now() where id = v_room.id;
  return v_room.id;
end;
$$;

create or replace function public.leave_room(p_room uuid, p_player uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.rooms;
begin
  select * into v_room from public.rooms where id = p_room for update;
  if not found then
    return;
  end if;
  if v_room.status <> 'lobby' then
    raise exception 'ROOM_STARTED';
  end if;

  delete from public.room_players where room_id = p_room and player_id = p_player;

  if not exists (select 1 from public.room_players where room_id = p_room) then
    delete from public.rooms where id = p_room;
    return;
  end if;

  update public.rooms
  set host_id = case
        when host_id = p_player then
          (select player_id from public.room_players where room_id = p_room order by seat limit 1)
        else host_id
      end,
      updated_at = now()
  where id = p_room;
end;
$$;

-- Atomically flips a lobby to 'playing' so nobody can join while the game is created.
create or replace function public.begin_start(p_room uuid, p_host uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.rooms set status = 'playing', updated_at = now()
  where id = p_room and host_id = p_host and status = 'lobby';
  return found;
end;
$$;

-- ───────────────────────── game commit ─────────────────────────

-- Optimistic concurrency: writes the new state only if the stored version is
-- still p_expected_version (0 = create). Returns the new version or -1 on conflict.
create or replace function public.commit_game_state(
  p_room_id uuid,
  p_expected_version integer,
  p_state jsonb,
  p_public jsonb,
  p_hands jsonb,
  p_deadline timestamptz
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new integer := p_expected_version + 1;
begin
  if p_expected_version = 0 then
    insert into public.game_secrets (room_id, version, state)
    values (p_room_id, v_new, p_state)
    on conflict (room_id) do nothing;
    if not found then
      return -1;
    end if;
  else
    update public.game_secrets
    set state = p_state, version = v_new, updated_at = now()
    where room_id = p_room_id and version = p_expected_version;
    if not found then
      return -1;
    end if;
  end if;

  insert into public.games (room_id, version, public_state, deadline, updated_at)
  values (p_room_id, v_new, p_public, p_deadline, now())
  on conflict (room_id) do update
    set version = excluded.version,
        public_state = excluded.public_state,
        deadline = excluded.deadline,
        updated_at = now();

  insert into public.hands (room_id, player_id, cards, drawn_card, version)
  select p_room_id, h.player_id, h.cards, h.drawn_card, v_new
  from jsonb_to_recordset(p_hands) as h (player_id uuid, cards jsonb, drawn_card text)
  on conflict (room_id, player_id) do update
    set cards = excluded.cards, drawn_card = excluded.drawn_card, version = excluded.version;

  update public.rooms
  set status = case when p_public ->> 'status' = 'match_over' then 'finished' else 'playing' end,
      updated_at = now()
  where id = p_room_id;

  return v_new;
end;
$$;

revoke execute on function public.create_room(text, uuid, text) from public, anon, authenticated;
revoke execute on function public.join_room(text, uuid, text) from public, anon, authenticated;
revoke execute on function public.leave_room(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.begin_start(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.commit_game_state(uuid, integer, jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.create_room(text, uuid, text) to service_role;
grant execute on function public.join_room(text, uuid, text) to service_role;
grant execute on function public.leave_room(uuid, uuid) to service_role;
grant execute on function public.begin_start(uuid, uuid) to service_role;
grant execute on function public.commit_game_state(uuid, integer, jsonb, jsonb, jsonb, timestamptz) to service_role;

-- ───────────────────────── realtime ─────────────────────────
-- Clients subscribe to rooms + games and refetch on change. Realtime honours RLS.
alter publication supabase_realtime add table public.rooms, public.games;
