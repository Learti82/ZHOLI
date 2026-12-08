-- Run after the shim + migrations. Raises an exception on any failure.
\set ON_ERROR_STOP on
insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-00000000000c');

do $$
declare r uuid; v int;
begin
  r := public.create_room('ABCDEF', '00000000-0000-0000-0000-00000000000a', 'Ana');
  perform public.join_room('ABCDEF', '00000000-0000-0000-0000-00000000000b', 'Besi');
  perform public.join_room('ABCDEF', '00000000-0000-0000-0000-00000000000b', 'Besi2'); -- rejoin keeps seat
  assert (select count(*) from public.room_players where room_id = r) = 2, 'two players';
  assert (select nickname from public.room_players where player_id = '00000000-0000-0000-0000-00000000000b') = 'Besi2';
  assert public.begin_start(r, '00000000-0000-0000-0000-00000000000b') = false, 'non-host cannot start';
  assert public.begin_start(r, '00000000-0000-0000-0000-00000000000a') = true, 'host starts';
  begin
    perform public.join_room('ABCDEF', '00000000-0000-0000-0000-00000000000c', 'Cimi');
    raise exception 'join after start should fail';
  exception when others then
    assert sqlerrm = 'ROOM_STARTED', sqlerrm;
  end;
  v := public.commit_game_state(r, 0, '{"secret":"deck"}', '{"status":"playing"}',
    '[{"player_id":"00000000-0000-0000-0000-00000000000a","cards":["AS#0"],"drawn_card":null},
      {"player_id":"00000000-0000-0000-0000-00000000000b","cards":["KH#1"],"drawn_card":"KH#1"}]', now());
  assert v = 1, 'first commit';
  assert public.commit_game_state(r, 0, '{}', '{}', '[]', null) = -1, 'double create rejected';
  assert public.commit_game_state(r, 5, '{}', '{}', '[]', null) = -1, 'stale version rejected';
  v := public.commit_game_state(r, 1, '{"secret":"deck2"}', '{"status":"match_over"}',
    '[{"player_id":"00000000-0000-0000-0000-00000000000a","cards":[],"drawn_card":null}]', null);
  assert v = 2, 'second commit';
  assert (select status from public.rooms where id = r) = 'finished';
end $$;

-- RLS as player A
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
do $$ begin
  assert (select count(*) from public.rooms) = 1, 'A sees room';
  assert (select count(*) from public.games) = 1, 'A sees game';
  assert (select count(*) from public.hands) = 1, 'A sees only own hand';
  assert (select cards from public.hands) = '[]'::jsonb;
end $$;
do $$ begin
  perform * from public.game_secrets;
  raise exception 'secrets must not be readable';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  update public.games set version = 99;
  raise exception 'writes must be denied';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.commit_game_state(gen_random_uuid(), 0, '{}', '{}', '[]', null);
  raise exception 'rpc must be denied';
exception when insufficient_privilege then null;
end $$;

-- Outsider C sees nothing
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);
do $$ begin
  assert (select count(*) from public.rooms) = 0, 'outsider sees no room';
  assert (select count(*) from public.games) = 0, 'outsider sees no game';
  assert (select count(*) from public.hands) = 0, 'outsider sees no hands';
end $$;
reset role;

-- leave_room host handover (new lobby)
do $$
declare r uuid;
begin
  r := public.create_room('GHJKLM', '00000000-0000-0000-0000-00000000000a', 'Ana');
  perform public.join_room('GHJKLM', '00000000-0000-0000-0000-00000000000c', 'Cimi');
  perform public.leave_room(r, '00000000-0000-0000-0000-00000000000a');
  assert (select host_id from public.rooms where id = r) = '00000000-0000-0000-0000-00000000000c', 'host handed over';
  perform public.leave_room(r, '00000000-0000-0000-0000-00000000000c');
  assert not exists (select 1 from public.rooms where id = r), 'empty room deleted';
end $$;
select 'ALL SQL TESTS PASSED';
