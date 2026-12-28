-- Voľnejšie uznávanie interpreta a názvu, uznanie odpovede spoluhráčom
-- a zoznam hráčov, na ktorých sa pri oponovaní čaká.
--
-- Spúšťa sa po 0001_letokruhy.sql. Skladby ani rozohrané hry nemaže
-- a dá sa bezpečne spustiť aj opakovane.

alter table private.rounds
  add column if not exists artist_ok   boolean,
  add column if not exists title_ok    boolean,
  add column if not exists approved_by uuid references private.players on delete set null;

-- Zjednotí zápis podľa sluchu: Koldplay = Coldplay, Britny = Britney.
create or replace function private.fold(p_text text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  -- pomlčky, bodky a apostrofy preč ešte pred drobnými slovami: a-ha je Aha, nie "a" a "ha"
  v_text text := private.simplify(regexp_replace(p_text, '[-–.''’`´]', '', 'g'));
begin
  v_text := replace(replace(replace(replace(v_text, 'ph', 'f'), 'th', 't'), 'wh', 'v'), 'x', 'ks');
  v_text := translate(v_text, 'yjwqcz', 'iivkks');
  v_text := replace(replace(replace(v_text, 'ei', 'i'), 'ie', 'i'), 'ea', 'e');
  return regexp_replace(v_text, '(.)\1+', '\1', 'g'); -- zdvojené písmená
end $$;

create or replace function private.similar_text(p_guess text, p_truth text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_guess text := private.fold(p_guess);
  v_truth text := private.fold(p_truth);
  v_size  int  := char_length(v_truth);
begin
  if v_guess = '' or v_truth = '' then
    return false;
  end if;
  -- Povolené preklepy. Pri krátkych slovách žiadne, inak by Hello prešlo ako Help.
  return extensions.levenshtein(v_guess, v_truth) <= case
    when v_size < 5 then 0
    when v_size < 8 then 1
    when v_size < 12 then 2
    else least(v_size / 4, 6)
  end;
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
    artist_ok = v_artist, title_ok = v_title, named = v_artist and v_title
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

-- Keď hra odpoveď neuzná, môže ju do začiatku ďalšieho ťahu uznať iný hráč.
create or replace function public.approve_answer(p_token uuid, p_round int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me    private.players := private.lock_player(p_token);
  v_room  public.rooms;
  v_round private.rounds;
begin
  select * into v_room from public.rooms where id = v_me.room_id;
  select * into v_round from private.rounds
  where room_id = v_room.id and round_no = v_room.round_no;
  if v_room.status <> 'revealed' or v_room.round_no is distinct from p_round then
    perform private.fail('Tento ťah sa už skončil.');
  end if;
  if v_round.player_id = v_me.id then
    perform private.fail('Vlastnú odpoveď si uznať nemôžeš.');
  end if;
  if coalesce(v_round.artist_guess, '') = '' and coalesce(v_round.title_guess, '') = '' then
    perform private.fail('Hráč na ťahu žiadnu odpoveď nenapísal.');
  end if;
  if v_round.named then
    return; -- už ju uznala hra alebo niekto rýchlejší
  end if;

  update private.rounds set named = true, approved_by = v_me.id
  where room_id = v_room.id and round_no = p_round;
  update private.players set chips = chips + 1 where id = v_round.player_id;
  perform private.touch(v_room.id);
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
revoke execute on function public.approve_answer(uuid, int) from public, anon;
grant execute on function public.approve_answer(uuid, int) to authenticated;
