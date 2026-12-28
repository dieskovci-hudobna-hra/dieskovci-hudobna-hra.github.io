-- Letokruhy: databáza a pravidlá hry
--
-- Priebeh ťahu (rooms.status):
--   placing      hráč na ťahu počúva a vyberá miesto na svojej osi
--   challenging  ostatní môžu chvíľu oponovať žetónom na inom mieste
--   revealed     skladba je odhalená, kartička má majiteľa alebo prepadla
--   finished     niekto má na osi dosť kartičiek alebo došli skladby
--
-- Celá rodina používa jeden prihlásený účet, takže čokoľvek, čo smie čítať
-- "authenticated", si vie pozrieť každý hráč. Preto:
--   * public.songs (názvy a roky) nesmie čítať nikto z prehliadača,
--   * public.rooms obsahuje iba neutajené údaje a slúži na synchronizáciu,
--   * zvyšok je v schéme private, ktorú API vôbec nevystavuje,
--   * hra sa ovláda iba funkciami nižšie.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- levenshtein(): preklepy v tipovanom interpretovi a názve
create extension if not exists fuzzystrmatch with schema extensions;

-- ---------------------------------------------------------------- tabuľky

create table public.songs (
  id         uuid primary key default gen_random_uuid(),
  artist     text not null check (artist <> ''),
  title      text not null check (title <> ''),
  year       int  not null check (year between 1900 and 2100),
  -- náhodný názov súboru v úložisku, nesmie prezradiť skladbu
  audio_path text not null unique,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.rooms (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  status     text not null default 'lobby' check
             (status in ('lobby', 'placing', 'challenging', 'revealed', 'finished')),
  round_no   int  not null default 0,
  -- koľko kartičiek na osi treba na výhru, vrátane začiatočnej
  target     int  not null default 10 check (target between 3 and 30),
  -- zvýši sa pri každej zmene; mobily podľa toho vedia, že si majú načítať stav
  version    int  not null default 0,
  created_at timestamptz not null default now()
);

create table private.players (
  id        uuid primary key default gen_random_uuid(),
  room_id   uuid not null references public.rooms on delete cascade,
  name      text not null check (char_length(name) between 1 and 20),
  -- pozná ho iba mobil daného hráča
  token     uuid not null unique default gen_random_uuid(),
  is_host   boolean not null default false,
  has_left  boolean not null default false,
  chips     int not null default 2 check (chips >= 0),
  -- určuje poradie ťahov
  seat      int generated always as identity
);
create unique index players_room_name on private.players (room_id, lower(name));

-- skladby, ktoré už v hre boli
create table private.draws (
  room_id uuid not null references public.rooms on delete cascade,
  song_id uuid not null references public.songs on delete cascade,
  primary key (room_id, song_id)
);

create table private.cards (
  player_id uuid not null references private.players on delete cascade,
  song_id   uuid not null references public.songs on delete cascade,
  -- 0 je začiatočná kartička
  round_no  int  not null,
  primary key (player_id, song_id)
);

-- Miesto na osi (position) je počet kartičiek pred ním: 0 je úplný začiatok.
create table private.rounds (
  room_id       uuid not null references public.rooms on delete cascade,
  round_no      int  not null,
  song_id       uuid not null references public.songs on delete cascade,
  player_id     uuid not null references private.players on delete cascade,
  position      int,
  artist_guess  text,
  title_guess   text,
  named         boolean,
  challenge_end timestamptz,
  winner_id     uuid references private.players on delete set null,
  -- každé "pustiť znova" číslo zvýši a reproduktory začnú odznova
  plays         int not null default 1,
  primary key (room_id, round_no)
);

create table private.challenges (
  room_id   uuid not null,
  round_no  int  not null,
  player_id uuid not null references private.players on delete cascade,
  -- null znamená, že hráč neoponuje
  position  int,
  placed_at timestamptz not null default clock_timestamp(),
  primary key (room_id, round_no, player_id),
  unique (room_id, round_no, position),
  foreign key (room_id, round_no) references private.rounds on delete cascade
);

-- --------------------------------------------------------------- prístupy

alter table public.songs       enable row level security;
alter table public.rooms       enable row level security;
alter table private.players    enable row level security;
alter table private.draws      enable row level security;
alter table private.cards      enable row level security;
alter table private.rounds     enable row level security;
alter table private.challenges enable row level security;

revoke all on public.songs, public.rooms from anon, authenticated;
grant select on public.rooms to authenticated;
-- skript na nahrávanie MP3 beží u teba doma s tajným kľúčom
grant select, insert, update, delete on public.songs to service_role;

create policy "rodina vidí miestnosti" on public.rooms
  for select to authenticated using (true);

alter publication supabase_realtime add table public.rooms;

-- súkromné úložisko ukážok
insert into storage.buckets (id, name, public)
values ('snippets', 'snippets', false)
on conflict (id) do nothing;

create policy "rodina prehráva ukážky" on storage.objects
  for select to authenticated using (bucket_id = 'snippets');

-- ------------------------------------------- uznanie interpreta a názvu

-- malé písmená bez diakritiky, medzier, interpunkcie a drobných slov
create function private.simplify(p_text text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_words text := lower(left(coalesce(p_text, ''), 80));
  v_short text;
begin
  v_words := translate(v_words, 'łøđß', 'lods');
  v_words := regexp_replace(normalize(v_words, NFD), '[\u0300-\u036f]', '', 'g');
  v_short := regexp_replace(v_words, '\m(the|a|an|and|feat|ft)\M', ' ', 'g');
  v_short := regexp_replace(v_short, '[^[:alnum:]]', '', 'g');
  -- skupina The The by inak ostala prázdna
  return case when v_short <> '' then v_short
         else regexp_replace(v_words, '[^[:alnum:]]', '', 'g') end;
end $$;

create function private.similar_text(p_guess text, p_truth text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_guess text := private.simplify(p_guess);
  v_truth text := private.simplify(p_truth);
begin
  if v_guess = '' or v_truth = '' then
    return false;
  end if;
  -- jeden preklep na každých päť znakov, pri krátkych slovách žiadny
  return extensions.levenshtein(v_guess, v_truth) <= char_length(v_truth) / 5;
end $$;

-- stačí aj priezvisko (Gott) a hlavný interpret bez hostí
create function private.artist_matches(p_guess text, p_artist text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_main text := regexp_replace(p_artist, '\s+\(?(feat|ft|featuring)\M.*$', '', 'i');
  v_last text := substring(v_main from '(\S{4,})$');
begin
  return private.similar_text(p_guess, p_artist)
      or private.similar_text(p_guess, v_main)
      or private.similar_text(p_guess, coalesce(v_last, ''));
end $$;

-- netreba dopĺňať časť v zátvorke ani dodatok za pomlčkou (- Live, - Remastered)
create function private.title_matches(p_guess text, p_title text) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  return private.similar_text(p_guess, p_title)
      or private.similar_text(p_guess, regexp_replace(p_title, '\([^)]*\)|\[[^]]*\]', ' ', 'g'))
      or private.similar_text(p_guess, regexp_replace(p_title, '\s+-\s+.*$', ''));
end $$;

-- ------------------------------------------------------- vnútorné funkcie

create function private.fail(message text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception '%', message using errcode = 'P0001';
end $$;

-- nájde hráča podľa tokenu a zamkne miestnosť, aby sa ťahy nepobili
create function private.lock_player(p_token uuid) returns private.players
language plpgsql set search_path = '' as $$
declare
  v_room   uuid;
  v_player private.players;
begin
  select room_id into v_room from private.players where token = p_token;
  perform 1 from public.rooms where id = v_room for update;
  -- až po získaní zámku, inak by počet žetónov mohol byť zastaraný
  select * into v_player from private.players where token = p_token and not has_left;
  if not found then
    perform private.fail('V tejto hre ťa nepoznáme. Pripoj sa znova.');
  end if;
  return v_player;
end $$;

create function private.touch(p_room uuid) returns void
language sql set search_path = '' as $$
  update public.rooms set version = version + 1 where id = p_room;
$$;

create function private.add_player(p_room uuid, p_name text, p_host boolean)
returns private.players
language plpgsql set search_path = '' as $$
declare
  v_name   text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_player private.players;
begin
  if char_length(v_name) not between 1 and 20 then
    perform private.fail('Meno musí mať 1 až 20 znakov.');
  end if;
  begin
    insert into private.players (room_id, name, is_host)
    values (p_room, v_name, p_host) returning * into v_player;
  exception when unique_violation then
    perform private.fail('Toto meno už v hre niekto má. Vyber si iné.');
  end;
  return v_player;
end $$;

-- vyžrebuje skladbu, ktorá v tejto hre ešte nebola; null, ak už žiadna nie je
create function private.draw_song(p_room uuid) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_song uuid;
begin
  select s.id into v_song
  from public.songs s
  where s.active and not exists (
    select 1 from private.draws d where d.room_id = p_room and d.song_id = s.id
  )
  order by random() limit 1;

  if v_song is not null then
    insert into private.draws (room_id, song_id) values (p_room, v_song);
  end if;
  return v_song;
end $$;

create function private.deal_first_card(p_player private.players) returns void
language plpgsql set search_path = '' as $$
declare
  v_song uuid := private.draw_song(p_player.room_id);
begin
  if v_song is not null then
    insert into private.cards (player_id, song_id, round_no)
    values (p_player.id, v_song, 0);
  end if;
end $$;

-- začne ťah hráča, ktorý sedí za p_after_seat
create function private.begin_turn(p_room uuid, p_after_seat int) returns void
language plpgsql set search_path = '' as $$
declare
  v_player uuid;
  v_song   uuid;
  v_round  int;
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
  where id = p_room returning round_no into v_round;
  insert into private.rounds (room_id, round_no, song_id, player_id)
  values (p_room, v_round, v_song, v_player);
end $$;

-- Má ešte niekto možnosť oponovať? Treba na to žetón.
create function private.challenge_pending(p_room uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1
    from public.rooms m
    join private.rounds r on r.room_id = m.id and r.round_no = m.round_no
    join private.players p on p.room_id = m.id
    where m.id = p_room and p.id <> r.player_id and not p.has_left and p.chips > 0
      and not exists (
        select 1 from private.challenges c
        where c.room_id = m.id and c.round_no = m.round_no and c.player_id = p.id)
  );
$$;

-- odhalí skladbu a pridelí kartičku aj žetón
create function private.settle(p_room uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_room   public.rooms;
  v_round  private.rounds;
  v_song   public.songs;
  v_low    int;
  v_high   int;
  v_winner uuid;
  v_named  boolean;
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

  v_named := private.artist_matches(v_round.artist_guess, v_song.artist)
         and private.title_matches(v_round.title_guess, v_song.title);

  update private.rounds set winner_id = v_winner, named = v_named
  where room_id = p_room and round_no = v_room.round_no;
  if v_named then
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

-- ------------------------------------------------- funkcie pre prehliadač

create function public.create_room(p_name text, p_target int default 10)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  -- bez I a O, ľahko sa mýlia s číslicami
  c_letters constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  v_code   text;
  v_room   uuid;
  v_player private.players;
begin
  if p_target is null or p_target not between 3 and 30 then
    perform private.fail('Počet kartičiek musí byť od 3 do 30.');
  end if;

  delete from public.rooms where created_at < now() - interval '2 days';

  loop
    select string_agg(substr(c_letters, 1 + floor(random() * 24)::int, 1), '')
      into v_code from generate_series(1, 4);
    insert into public.rooms (code, target) values (v_code, p_target)
      on conflict (code) do nothing returning id into v_room;
    exit when v_room is not null;
  end loop;

  v_player := private.add_player(v_room, p_name, true);
  return jsonb_build_object('code', v_code, 'token', v_player.token);
end $$;

create function public.join_room(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room   public.rooms;
  v_player private.players;
begin
  select * into v_room from public.rooms
  where code = upper(btrim(p_code)) for update;
  if not found then
    perform private.fail('Hru s týmto kódom sme nenašli.');
  end if;
  if v_room.status = 'finished' then
    perform private.fail('Táto hra sa už skončila.');
  end if;

  v_player := private.add_player(v_room.id, p_name, false);
  -- kto príde počas hry, dostane kartičku hneď a na ťah sa dostane ako posledný
  if v_room.status <> 'lobby' then
    perform private.deal_first_card(v_player);
  end if;

  perform private.touch(v_room.id);
  return jsonb_build_object('code', v_room.code, 'token', v_player.token);
end $$;

create function public.start_game(p_token uuid) returns void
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

  perform private.deal_first_card(p) from private.players p where p.room_id = v_room.id;
  perform private.begin_turn(v_room.id, 0);
end $$;

-- hráč na ťahu potvrdí miesto; interpret a názov sú nepovinné, za oboje je žetón
create function public.place_card(
  p_token uuid, p_round int, p_position int, p_artist text default '', p_title text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c_challenge_time constant interval := '20 seconds';
  v_me    private.players := private.lock_player(p_token);
  v_room  public.rooms;
  v_round private.rounds;
begin
  select * into v_room from public.rooms where id = v_me.room_id;
  select * into v_round from private.rounds
  where room_id = v_room.id and round_no = v_room.round_no;
  if v_room.status <> 'placing' or v_room.round_no is distinct from p_round then
    perform private.fail('Tento ťah sa už skončil.');
  end if;
  if v_round.player_id <> v_me.id then
    perform private.fail('Teraz nie si na ťahu.');
  end if;
  if p_position is null or p_position not between 0 and
     (select count(*) from private.cards where player_id = v_me.id) then
    perform private.fail('Také miesto na osi nie je.');
  end if;

  update private.rounds set
    position = p_position,
    artist_guess = left(btrim(p_artist), 80),
    title_guess = left(btrim(p_title), 80),
    challenge_end = clock_timestamp() + c_challenge_time
  where room_id = v_room.id and round_no = p_round;

  if private.challenge_pending(v_room.id) then
    update public.rooms set status = 'challenging', version = version + 1
    where id = v_room.id;
  else
    perform private.settle(v_room.id); -- nikto iný nemá žetón
  end if;
end $$;

-- položí žetón na iné miesto osi hráča na ťahu; bez miesta hráč neoponuje
create function public.challenge(p_token uuid, p_round int, p_position int default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me    private.players := private.lock_player(p_token);
  v_room  public.rooms;
  v_round private.rounds;
begin
  select * into v_room from public.rooms where id = v_me.room_id;
  select * into v_round from private.rounds
  where room_id = v_room.id and round_no = v_room.round_no;
  if v_room.status <> 'challenging' or v_room.round_no is distinct from p_round
     or clock_timestamp() > v_round.challenge_end then
    perform private.fail('Čas na oponovanie vypršal.');
  end if;
  if v_round.player_id = v_me.id then
    perform private.fail('Vlastnému ťahu sa oponovať nedá.');
  end if;
  if exists (select 1 from private.challenges
             where room_id = v_room.id and round_no = p_round and player_id = v_me.id) then
    return; -- dvojité ťuknutie
  end if;

  if p_position is not null then
    if v_me.chips < 1 then
      perform private.fail('Nemáš žiadny žetón.');
    end if;
    if p_position not between 0 and
       (select count(*) from private.cards where player_id = v_round.player_id) then
      perform private.fail('Také miesto na osi nie je.');
    end if;
    if p_position = v_round.position or exists (
      select 1 from private.challenges
      where room_id = v_room.id and round_no = p_round and position = p_position
    ) then
      perform private.fail('Toto miesto je už obsadené. Vyber iné.');
    end if;
    update private.players set chips = chips - 1 where id = v_me.id;
  end if;

  insert into private.challenges (room_id, round_no, player_id, position)
  values (v_room.id, p_round, v_me.id, p_position);

  if private.challenge_pending(v_room.id) then
    perform private.touch(v_room.id);
  else
    perform private.settle(v_room.id);
  end if;
end $$;

-- Mobily ju zavolajú po uplynutí času; kto príde druhý alebo priskoro, nič nezmení.
create function public.finish_challenge(p_token uuid, p_round int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me private.players := private.lock_player(p_token);
begin
  if exists (
    select 1 from public.rooms m
    join private.rounds r on r.room_id = m.id and r.round_no = m.round_no
    where m.id = v_me.room_id and m.status = 'challenging' and m.round_no = p_round
      and clock_timestamp() >= r.challenge_end
  ) then
    perform private.settle(v_me.room_id);
  end if;
end $$;

-- zakladateľ preskočí hráča, ktorý odišiel od stola
create function public.skip_turn(p_token uuid, p_round int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me private.players := private.lock_player(p_token);
begin
  if not v_me.is_host then
    perform private.fail('Preskočiť hráča môže iba ten, kto hru založil.');
  end if;
  if exists (select 1 from public.rooms
             where id = v_me.room_id and status = 'placing' and round_no = p_round) then
    perform private.settle(v_me.room_id);
  end if;
end $$;

-- p_round je ťah, ktorý hráč práve vidí; dve ťuknutia naraz tak neposunú hru o dva
create function public.next_turn(p_token uuid, p_round int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me private.players := private.lock_player(p_token);
  v_seat int;
begin
  select p.seat into v_seat
  from public.rooms m
  join private.rounds r on r.room_id = m.id and r.round_no = m.round_no
  join private.players p on p.id = r.player_id
  where m.id = v_me.room_id and m.status = 'revealed' and m.round_no = p_round;
  if found then
    perform private.begin_turn(v_me.room_id, v_seat);
  end if;
end $$;

create function public.replay_song(p_token uuid, p_round int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me private.players := private.lock_player(p_token);
begin
  update private.rounds r set plays = plays + 1
  from public.rooms m
  where m.id = v_me.room_id and r.room_id = m.id
    and r.round_no = m.round_no and m.round_no = p_round;
  if found then
    perform private.touch(v_me.room_id);
  end if;
end $$;

create function public.leave_room(p_token uuid) returns void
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
  else
    perform private.touch(v_room.id);
  end if;
end $$;

-- po skončení vráti rovnakých hráčov do čakárne
create function public.play_again(p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me private.players := private.lock_player(p_token);
begin
  if not v_me.is_host then
    perform private.fail('Novú hru spúšťa ten, kto ju založil.');
  end if;
  if not exists (select 1 from public.rooms where id = v_me.room_id and status = 'finished') then
    return;
  end if;
  delete from private.rounds where room_id = v_me.room_id;
  delete from private.draws where room_id = v_me.room_id;
  delete from private.cards c using private.players p
    where p.id = c.player_id and p.room_id = v_me.room_id;
  delete from private.players where room_id = v_me.room_id and has_left;
  update private.players set chips = default where room_id = v_me.room_id;
  update public.rooms set status = 'lobby', round_no = 0, version = version + 1
  where id = v_me.room_id;
end $$;

-- Všetko, čo smie zariadenie vidieť. Bez tokenu (reproduktor) chýba časť "me".
-- Skladba a tipovaný názov sa pridajú až po odhalení.
create function public.get_state(p_code text, p_token uuid default null)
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
      'result', case when v_open then jsonb_build_object(
        'artist', v_song.artist,
        'title', v_song.title,
        'year', v_song.year,
        'winner', v_round.winner_id,
        'named', v_round.named,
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

-- Funkcie sú štandardne spustiteľné pre každého, preto najprv všetko zakázať.
revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function
  public.create_room(text, int), public.join_room(text, text), public.start_game(uuid),
  public.place_card(uuid, int, int, text, text), public.challenge(uuid, int, int),
  public.finish_challenge(uuid, int), public.skip_turn(uuid, int),
  public.next_turn(uuid, int), public.replay_song(uuid, int), public.leave_room(uuid),
  public.play_again(uuid), public.get_state(text, uuid)
from public, anon;
grant execute on function
  public.create_room(text, int), public.join_room(text, text), public.start_game(uuid),
  public.place_card(uuid, int, int, text, text), public.challenge(uuid, int, int),
  public.finish_challenge(uuid, int), public.skip_turn(uuid, int),
  public.next_turn(uuid, int), public.replay_song(uuid, int), public.leave_room(uuid),
  public.play_again(uuid), public.get_state(text, uuid)
to authenticated;
