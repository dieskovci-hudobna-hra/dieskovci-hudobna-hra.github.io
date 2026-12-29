-- Časový limit na hádanie, výsledok, ktorý sa po 15 sekundách prepne sám,
-- a ďalšia pesnička iba na ťuknutie hráča na ťahu.
--
-- Spúšťa sa po 0003_vymena_pesnicky.sql. Skladby ani rozohrané hry nemaže
-- a dá sa bezpečne spustiť aj opakovane.
--
-- Databáza časovač nemá. Keď čas uplynie, mobily zavolajú finish_phase.

alter table public.rooms
  add column if not exists guess_seconds int not null default 90
    check (guess_seconds between 15 and 600);

-- prázdny čas znamená, že fáza časovač nemá (ťah začal ešte pred touto zmenou)
alter table private.rounds
  add column if not exists guess_end  timestamptz,
  add column if not exists reveal_end timestamptz;

alter table private.players alter column chips set default 2;

-- Výsledok, ktorý hráči vidia práve teraz, časovač dostane. Keby totiž hráč
-- na ťahu medzitým odišiel, nemal by hru kto posunúť ďalej.
update private.rounds r set reveal_end = clock_timestamp() + interval '15 seconds'
from public.rooms m
where m.id = r.room_id and m.round_no = r.round_no and m.status = 'revealed'
  and r.reveal_end is null;

-- začne ťah hráča, ktorý sedí za p_after_seat
create or replace function private.begin_turn(p_room uuid, p_after_seat int) returns void
language plpgsql set search_path = '' as $$
declare
  v_player  uuid;
  v_song    uuid;
  v_round   int;
  v_seconds int;
begin
  select id into v_player from private.players
  where room_id = p_room and not has_left
  order by seat <= p_after_seat, seat limit 1;

  v_song := private.draw_song(p_room);
  if v_song is null then
    update public.rooms set status = 'finished', version = version + 1 where id = p_room;
    return;
  end if;

  update public.rooms
  set status = 'placing', round_no = round_no + 1, version = version + 1
  where id = p_room returning round_no, guess_seconds into v_round, v_seconds;
  insert into private.rounds (room_id, round_no, song_id, player_id, guess_end)
  values (p_room, v_round, v_song, v_player, clock_timestamp() + make_interval(secs => v_seconds));
end $$;

create or replace function private.settle(p_room uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_room   public.rooms;
  v_round  private.rounds;
  v_song   public.songs;
  v_low    int;
  v_high   int;
  v_winner uuid;
  v_artist boolean;
  v_title  boolean;
begin
  select * into v_room from public.rooms where id = p_room;
  select * into v_round from private.rounds
  where room_id = p_room and round_no = v_room.round_no;
  select * into v_song from public.songs where id = v_round.song_id;

  -- Správne je každé miesto, pri ktorom roky na osi stále neklesajú.
  -- Pri rovnakom roku teda platí miesto pred aj za.
  select count(*) filter (where s.year < v_song.year), count(*) filter (where s.year <= v_song.year)
  into v_low, v_high
  from private.cards c join public.songs s on s.id = c.song_id
  where c.player_id = v_round.player_id;

  if v_round.position between v_low and v_high then
    v_winner := v_round.player_id;
  else
    select player_id into v_winner from private.challenges
    where room_id = p_room and round_no = v_room.round_no
      and position between v_low and v_high
    order by placed_at limit 1;
    -- kto oponoval správne, tomu sa žetón vráti
    update private.players p set chips = chips + 1
    from private.challenges c
    where c.player_id = p.id and c.room_id = p_room and c.round_no = v_room.round_no
      and c.position between v_low and v_high;
  end if;

  v_artist := private.artist_matches(v_round.artist_guess, v_song.artist);
  v_title := private.title_matches(v_round.title_guess, v_song.title);
  -- interpret a názov napísané v opačných políčkach
  if private.artist_matches(v_round.title_guess, v_song.artist)
     and private.title_matches(v_round.artist_guess, v_song.title) then
    v_artist := true;
    v_title := true;
  end if;

  update private.rounds set winner_id = v_winner,
    artist_ok = v_artist, title_ok = v_title, named = v_artist and v_title,
    reveal_end = clock_timestamp() + interval '15 seconds'
  where room_id = p_room and round_no = v_room.round_no;
  if v_artist and v_title then
    update private.players set chips = chips + 1 where id = v_round.player_id;
  end if;
  if v_winner is not null then
    insert into private.cards (player_id, song_id, round_no)
    values (v_winner, v_song.id, v_room.round_no);
  end if;

  update public.rooms set
    version = version + 1,
    status = case when (select count(*) from private.cards where player_id = v_winner)
                       >= v_room.target then 'finished' else 'revealed' end
  where id = p_room;
end $$;

create or replace function public.start_game(p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me   private.players := private.lock_player(p_token);
  v_room public.rooms;
begin
  select * into v_room from public.rooms where id = v_me.room_id;
  if not v_me.is_host then
    perform private.fail('Hru spúšťa ten, kto ju založil.');
  end if;
  if v_room.status <> 'lobby' then
    return; -- dvojité ťuknutie
  end if;
  if (select count(*) from public.songs where active)
     < v_room.target + (select count(*) from private.players where room_id = v_room.id) then
    perform private.fail('V zozname je málo skladieb na túto hru.');
  end if;

  update private.players set chips = 2 where room_id = v_room.id;
  perform private.deal_first_card(p) from private.players p where p.room_id = v_room.id;
  perform private.begin_turn(v_room.id, 0);
end $$;

-- zakladateľ v čakárni nastaví, koľko sekúnd je najviac na hádanie
create or replace function public.set_guess_time(p_token uuid, p_seconds int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me private.players := private.lock_player(p_token);
begin
  if not v_me.is_host then
    perform private.fail('Čas na hádanie nastavuje ten, kto hru založil.');
  end if;
  if not exists (select 1 from public.rooms where id = v_me.room_id and status = 'lobby') then
    return; -- hra sa medzitým začala
  end if;
  if p_seconds is null or p_seconds not between 15 and 600 then
    perform private.fail('Čas na hádanie musí byť od 15 do 600 sekúnd.');
  end if;
  update public.rooms set guess_seconds = p_seconds, version = version + 1
  where id = v_me.room_id;
end $$;

-- Ďalej púšťa iba hráč na ťahu, aby si stihol pozrieť, kam kartička patrila.
-- p_round je ťah, ktorý práve vidí; dve ťuknutia tak neposunú hru o dva.
create or replace function public.next_turn(p_token uuid, p_round int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me     private.players := private.lock_player(p_token);
  v_active uuid;
begin
  select r.player_id into v_active
  from public.rooms m
  join private.rounds r on r.room_id = m.id and r.round_no = m.round_no
  where m.id = v_me.room_id and m.status = 'revealed' and m.round_no = p_round;
  if not found then
    return;
  end if;
  if v_active <> v_me.id then
    perform private.fail('Ďalej to pustí hráč na ťahu.');
  end if;
  perform private.begin_turn(v_me.room_id, v_me.seat);
end $$;

-- Mobily ju zavolajú, keď čas fázy uplynie. Kto príde druhý, priskoro
-- alebo s iným ťahom, nič nezmení.
create or replace function public.finish_phase(p_token uuid, p_round int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  -- mobil hráča na ťahu ešte stihne poslať miesto, ktoré má vybraté
  c_reserve constant interval := '1 second';
  v_me    private.players := private.lock_player(p_token);
  v_room  public.rooms;
  v_round private.rounds;
begin
  select * into v_room from public.rooms where id = v_me.room_id;
  select * into v_round from private.rounds
  where room_id = v_room.id and round_no = v_room.round_no;
  if v_room.round_no is distinct from p_round then
    return;
  end if;

  if (v_room.status = 'placing' and clock_timestamp() >= v_round.guess_end + c_reserve)
     or (v_room.status = 'challenging' and clock_timestamp() >= v_round.challenge_end) then
    perform private.settle(v_room.id);
  elsif v_room.status = 'revealed' and clock_timestamp() >= v_round.reveal_end then
    perform private.begin_turn(v_room.id,
      (select seat from private.players where id = v_round.player_id));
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
  v_end   timestamptz;
  v_ms    int;
begin
  select * into v_room from public.rooms where code = upper(btrim(p_code));
  if not found then
    return null;
  end if;
  v_open := v_room.status in ('revealed', 'finished');

  select * into v_round from private.rounds
  where room_id = v_room.id and round_no = v_room.round_no;
  select * into v_song from public.songs where id = v_round.song_id;
  -- dĺžky sú rovnaké ako v begin_turn, place_card a settle
  case v_room.status
    when 'placing' then
      v_end := v_round.guess_end;
      v_ms := v_room.guess_seconds * 1000;
    when 'challenging' then
      v_end := v_round.challenge_end;
      v_ms := 20000;
    when 'revealed' then
      v_end := v_round.reveal_end;
      v_ms := 15000;
    else null;
  end case;
  select * into v_me from private.players
  where token = p_token and room_id = v_room.id and not has_left;

  return jsonb_build_object(
    'id', v_room.id,
    'code', v_room.code,
    'status', v_room.status,
    'round', v_room.round_no,
    'target', v_room.target,
    'guessSeconds', v_room.guess_seconds,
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
      -- koľko ostáva do konca fázy a ako dlho celá trvá
      'endsIn', case when v_end is not null then greatest(0,
        ceil(extract(epoch from v_end - clock_timestamp()) * 1000))::int end,
      'phaseMs', case when v_end is not null then v_ms end,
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
revoke execute on function public.set_guess_time(uuid, int), public.finish_phase(uuid, int) from public, anon;
grant execute on function public.set_guess_time(uuid, int), public.finish_phase(uuid, int) to authenticated;
