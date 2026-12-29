-- Výmena pesničky počas ťahu: za žetón, alebo zadarmo, keď všetci potvrdia,
-- že sa nenačítala.
--
-- Spúšťa sa po 0002_uznavanie_odpovedi.sql. Skladby ani rozohrané hry nemaže
-- a dá sa bezpečne spustiť aj opakovane.
--
-- Nová pesnička dostane ďalšie round_no, na ťahu ostáva ten istý hráč. Vďaka tomu
-- sa oneskorené ťuknutie nikdy nevzťahuje na inú pesničku, než akú hráč počul.

create table if not exists private.reports (
  room_id   uuid not null,
  round_no  int  not null,
  player_id uuid not null references private.players on delete cascade,
  primary key (room_id, round_no, player_id),
  foreign key (room_id, round_no) references private.rounds on delete cascade
);
alter table private.reports enable row level security;

-- vymení pesničku, ak sa nenačítala nikomu, kto je ešte v hre
create or replace function private.swap_if_reported(p_room uuid) returns boolean
language plpgsql set search_path = '' as $$
declare
  v_round int;
  v_seat  int;
begin
  select m.round_no, p.seat into v_round, v_seat
  from public.rooms m
  join private.rounds r on r.room_id = m.id and r.round_no = m.round_no
  join private.players p on p.id = r.player_id
  where m.id = p_room and m.status = 'placing';
  if not found or exists (
    select 1 from private.players p
    where p.room_id = p_room and not p.has_left and not exists (
      select 1 from private.reports x
      where x.room_id = p_room and x.round_no = v_round and x.player_id = p.id)
  ) then
    return false;
  end if;
  perform private.begin_turn(p_room, v_seat - 1); -- na ťahu ostáva ten istý hráč
  return true;
end $$;

create or replace function public.report_song(p_token uuid, p_round int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me private.players := private.lock_player(p_token);
begin
  if not exists (select 1 from public.rooms
                 where id = v_me.room_id and status = 'placing' and round_no = p_round) then
    perform private.fail('Táto pesnička sa už skončila.');
  end if;
  insert into private.reports (room_id, round_no, player_id)
  values (v_me.room_id, p_round, v_me.id) on conflict do nothing;
  if not private.swap_if_reported(v_me.room_id) then
    perform private.touch(v_me.room_id);
  end if;
end $$;

-- hráč na ťahu zaplatí žetónom a háda inú pesničku
create or replace function public.swap_song(p_token uuid, p_round int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me     private.players := private.lock_player(p_token);
  v_room   public.rooms;
  v_active uuid;
begin
  select * into v_room from public.rooms where id = v_me.room_id;
  select player_id into v_active from private.rounds
  where room_id = v_room.id and round_no = v_room.round_no;
  if v_room.status <> 'placing' or v_room.round_no is distinct from p_round then
    perform private.fail('Táto pesnička sa už skončila.');
  end if;
  if v_active <> v_me.id then
    perform private.fail('Teraz nie si na ťahu.');
  end if;
  if v_me.chips < 1 then
    perform private.fail('Nemáš žiadny žetón.');
  end if;

  update private.players set chips = chips - 1 where id = v_me.id;
  perform private.begin_turn(v_room.id, v_me.seat - 1);
  if exists (select 1 from public.rooms where id = v_room.id and status = 'finished') then
    perform private.fail('Iná pesnička už nie je, toto je posledná.'); -- žetón sa vráti
  end if;
end $$;

-- Po odchode hráča môže hlásenie ostatných stačiť na výmenu.
create or replace function public.leave_room(p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me     private.players := private.lock_player(p_token);
  v_room   public.rooms;
  v_active uuid;
begin
  select * into v_room from public.rooms where id = v_me.room_id;
  if v_room.status = 'lobby' then
    delete from private.players where id = v_me.id;
  else
    update private.players set has_left = true, is_host = false where id = v_me.id;
  end if;

  if not exists (select 1 from private.players where room_id = v_room.id and not has_left) then
    delete from public.rooms where id = v_room.id;
    return;
  end if;
  if v_me.is_host then
    update private.players set is_host = true where id = (
      select id from private.players
      where room_id = v_room.id and not has_left order by seat limit 1);
  end if;

  select player_id into v_active from private.rounds
  where room_id = v_room.id and round_no = v_room.round_no;
  if (v_room.status = 'placing' and v_active = v_me.id)
     or (v_room.status = 'challenging' and not private.challenge_pending(v_room.id)) then
    perform private.settle(v_room.id);
  elsif not private.swap_if_reported(v_room.id) then
    perform private.touch(v_room.id);
  end if;
end $$;

create or replace function public.get_state(p_code text, p_token uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_room  public.rooms;
  v_round private.rounds;
  v_song  public.songs;
  v_me    private.players;
  v_open  boolean;
begin
  select * into v_room from public.rooms where code = upper(btrim(p_code));
  if not found then
    return null;
  end if;
  v_open := v_room.status in ('revealed', 'finished');

  select * into v_round from private.rounds
  where room_id = v_room.id and round_no = v_room.round_no;
  select * into v_song from public.songs where id = v_round.song_id;
  select * into v_me from private.players
  where token = p_token and room_id = v_room.id and not has_left;

  return jsonb_build_object(
    'id', v_room.id,
    'code', v_room.code,
    'status', v_room.status,
    'round', v_room.round_no,
    'target', v_room.target,
    'version', v_room.version,
    'me', case when v_me.id is not null then jsonb_build_object(
      'id', v_me.id,
      'host', v_me.is_host,
      'responded', exists (
        select 1 from private.challenges c where c.room_id = v_room.id
          and c.round_no = v_room.round_no and c.player_id = v_me.id)
    ) end,
    'turn', case when v_round.song_id is not null then jsonb_build_object(
      'player', v_round.player_id,
      'audio', v_song.audio_path,
      'plays', v_round.plays,
      'position', v_round.position,
      'endsIn', case when v_room.status = 'challenging' then greatest(0,
        ceil(extract(epoch from v_round.challenge_end - clock_timestamp()) * 1000))::int end,
      'challenges', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'player', c.player_id, 'position', c.position) order by c.placed_at), '[]'::jsonb)
        from private.challenges c
        where c.room_id = v_room.id and c.round_no = v_room.round_no
          and c.position is not null),
      -- na koho sa pri oponovaní ešte čaká
      'waiting', (
        select coalesce(jsonb_agg(p.id order by p.seat), '[]'::jsonb)
        from private.players p
        where v_room.status = 'challenging' and p.room_id = v_room.id
          and p.id <> v_round.player_id and not p.has_left and p.chips > 0
          and not exists (
            select 1 from private.challenges c where c.room_id = v_room.id
              and c.round_no = v_room.round_no and c.player_id = p.id)),
      -- komu sa pesnička nenačítala
      'reported', (
        select coalesce(jsonb_agg(r.player_id), '[]'::jsonb) from private.reports r
        where v_room.status = 'placing' and r.room_id = v_room.id and r.round_no = v_room.round_no),
      'result', case when v_open then jsonb_build_object(
        'artist', v_song.artist,
        'title', v_song.title,
        'year', v_song.year,
        'winner', v_round.winner_id,
        'named', v_round.named,
        'artistOk', v_round.artist_ok,
        'titleOk', v_round.title_ok,
        'approvedBy', v_round.approved_by,
        'artistGuess', coalesce(v_round.artist_guess, ''),
        'titleGuess', coalesce(v_round.title_guess, '')
      ) end
    ) end,
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'host', p.is_host,
        'left', p.has_left,
        'chips', p.chips,
        'timeline', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'artist', s.artist, 'title', s.title, 'year', s.year, 'round', c.round_no
          ) order by s.year, c.round_no), '[]'::jsonb)
          from private.cards c join public.songs s on s.id = c.song_id
          where c.player_id = p.id)
      ) order by p.seat), '[]'::jsonb)
      from private.players p where p.room_id = v_room.id
    )
  );
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.report_song(uuid, int), public.swap_song(uuid, int) from public, anon;
grant execute on function public.report_song(uuid, int), public.swap_song(uuid, int) to authenticated;
