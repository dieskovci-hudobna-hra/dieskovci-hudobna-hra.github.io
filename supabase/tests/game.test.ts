import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase } from './database.ts'

let template: PGlite
let db: PGlite

/** Zavolá funkciu tak ako prehliadač prihlásenej rodiny. */
async function rpc(fn: string, ...args: unknown[]): Promise<any> {
  await db.exec('set role authenticated')
  try {
    const params = args.map((_, i) => `$${i + 1}`).join(', ')
    const { rows } = await db.query<{ r: any }>(`select public.${fn}(${params}) as r`, args)
    return rows[0]!.r
  } finally {
    await db.exec('reset role')
  }
}

async function addSongs(years: number[]) {
  for (const [i, year] of years.entries()) {
    await db.query('insert into songs (artist, title, year, audio_path) values ($1, $2, $3, $4)', [
      `Interpret ${i}`, `Skladba ${i}`, year, `${crypto.randomUUID()}.mp3`,
    ])
  }
}

/** Rozohraná hra Evy (zakladá a začína), Jana a Oly. */
async function startedGame(target = 5) {
  const eva = await rpc('create_room', 'Eva', target)
  const jano = await rpc('join_room', eva.code.toLowerCase(), ' Jano ')
  const ola = await rpc('join_room', eva.code, 'Oľa')
  await rpc('start_game', eva.token)
  const tokens: Record<string, string> = { Eva: eva.token, Jano: jano.token, 'Oľa': ola.token }
  const state = (name?: string) => rpc('get_state', eva.code, name ? tokens[name] : null)
  const player = async (name: string) => (await state()).players.find((p: any) => p.name === name)
  return {
    code: eva.code as string,
    state,
    player,
    act: (name: string, fn: string, ...args: unknown[]) => rpc(fn, tokens[name], ...args),
    giveChips: (name: string, chips: number) =>
      db.query('update private.players set chips = $1 where name = $2', [chips, name]),
    /** Bez žetónov sa neoponuje a ťah sa odhalí hneď. */
    noChips: () => db.query('update private.players set chips = 0'),
    /** Práve hraná skladba, ktorú hráči ešte nevidia. */
    secret: async (): Promise<{ artist: string; title: string; year: number }> =>
      (await db.query<any>(
        `select s.* from private.rounds r join songs s on s.id = r.song_id
         join rooms m on m.id = r.room_id and m.round_no = r.round_no`)).rows[0],
    /** Správne a nesprávne miesto na osi hráča, ktorý je na ťahu. */
    async spots() {
      const { turn, players } = await state()
      const years: number[] = players.find((p: any) => p.id === turn.player).timeline.map((c: any) => c.year)
      const { year } = await this.secret()
      const right = years.filter((y) => y < year).length
      return { right, wrong: right === 0 ? years.length : 0 }
    },
    expireChallenge: () =>
      db.exec(`update private.rounds set challenge_end = clock_timestamp() - interval '1 second'`),
    /** Meno hráča na ťahu. */
    async active(): Promise<string> {
      const { turn, players } = await state()
      return players.find((p: any) => p.id === turn.player).name
    },
    /** Nastaví, koľko sekúnd ostáva do konca všetkých fáz; záporné číslo znamená, že už skončili. */
    endIn: (seconds: number) =>
      db.query(`update private.rounds set guess_end = clock_timestamp() + make_interval(secs => $1),
        challenge_end = clock_timestamp() + make_interval(secs => $1),
        reveal_end = clock_timestamp() + make_interval(secs => $1)`, [seconds]),
  }
}

// Migrácia sa spustí raz, každý test potom dostane vlastnú čistú kópiu.
beforeAll(async () => {
  template = await createDatabase()
})

beforeEach(async () => {
  db = (await template.clone()) as PGlite
})

afterEach(() => db.close())

describe('miestnosť', () => {
  it('hráči sa pripoja kódom a mená sa neopakujú', async () => {
    const { code } = await rpc('create_room', 'Eva', 10)
    expect(code).toMatch(/^[A-HJ-NP-Z]{4}$/)
    await rpc('join_room', code, 'Jano')
    await expect(rpc('join_room', code, 'jano')).rejects.toThrow('Toto meno už v hre niekto má')
    await expect(rpc('join_room', code, '  ')).rejects.toThrow('Meno musí mať')
    await expect(rpc('join_room', 'IIII', 'Ola')).rejects.toThrow('nenašli')
    const state = await rpc('get_state', code)
    expect(state.players.map((p: any) => p.name)).toEqual(['Eva', 'Jano'])
    expect([state.me, state.turn]).toEqual([null, null])
  })

  it('spustiť ju môže iba zakladateľ a iba s dosť skladbami', async () => {
    const host = await rpc('create_room', 'Eva', 3)
    const guest = await rpc('join_room', host.code, 'Jano')
    await expect(rpc('start_game', guest.token)).rejects.toThrow('kto ju založil')
    await addSongs([1980, 1990, 2000, 2010])
    await expect(rpc('start_game', host.token)).rejects.toThrow('málo skladieb')
  })

  it('kto odíde z čakárne, uvoľní meno a zakladateľom je ďalší', async () => {
    const eva = await rpc('create_room', 'Eva', 3)
    await rpc('join_room', eva.code, 'Jano')
    await rpc('leave_room', eva.token)
    await rpc('join_room', eva.code, 'Eva')
    const { players } = await rpc('get_state', eva.code)
    expect(players.map((p: any) => [p.name, p.host])).toEqual([['Jano', true], ['Eva', false]])
  })
})

describe('ťah', () => {
  beforeEach(() => addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2)))

  it('každý začína jednou vlastnou kartičkou s rokom a dvoma žetónmi', async () => {
    const game = await startedGame()
    const { players, status } = await game.state()
    expect(status).toBe('placing')
    expect(players.map((p: any) => [p.timeline.length, p.chips])).toEqual([[1, 2], [1, 2], [1, 2]])
    expect(new Set(players.map((p: any) => p.timeline[0].title)).size).toBe(3)
  })

  it('hráči sa striedajú dookola', async () => {
    const game = await startedGame()
    const order = []
    for (let round = 1; round <= 4; round++) {
      const name = await game.active()
      order.push(name)
      await game.act('Eva', 'skip_turn', round)
      await game.act(name, 'next_turn', round)
      await game.act(name, 'next_turn', round) // druhé ťuknutie nič nepreskočí
    }
    expect(order).toEqual(['Eva', 'Jano', 'Oľa', 'Eva'])
  })

  it('ukladať môže iba hráč na ťahu, raz a na existujúce miesto', async () => {
    const game = await startedGame()
    await expect(game.act('Jano', 'place_card', 1, 0)).rejects.toThrow('nie si na ťahu')
    await expect(game.act('Eva', 'place_card', 1, 2)).rejects.toThrow('miesto')
    await expect(game.act('Eva', 'place_card', 1, -1)).rejects.toThrow('miesto')
    await expect(game.act('Eva', 'place_card', 1, null)).rejects.toThrow('miesto')
    await game.act('Eva', 'place_card', 1, 0)
    await expect(game.act('Eva', 'place_card', 1, 1)).rejects.toThrow('už skončil')
  })

  it('keď nikto nemá žetón, odhalí sa hneď a správna kartička ostane hráčovi', async () => {
    const game = await startedGame()
    await game.noChips()
    const { year } = await game.secret()
    await game.act('Eva', 'place_card', 1, (await game.spots()).right)
    const { status, turn } = await game.state()
    const eva = await game.player('Eva')
    expect(status).toBe('revealed')
    expect(turn.result).toMatchObject({ year, winner: eva.id, named: false })
    expect(eva.timeline.map((c: any) => c.year)).toContain(year)
  })

  it('nesprávna kartička bez oponenta prepadne', async () => {
    const game = await startedGame()
    await game.noChips()
    await game.act('Eva', 'place_card', 1, (await game.spots()).wrong)
    const { turn, players } = await game.state()
    expect(turn.result.winner).toBeNull()
    expect(players.map((p: any) => p.timeline.length)).toEqual([1, 1, 1])
  })

  it('za interpreta aj názov je žetón, aj keď miesto nesedí', async () => {
    const game = await startedGame()
    await game.noChips()
    const { artist, title } = await game.secret()
    await game.act('Eva', 'place_card', 1, (await game.spots()).wrong, artist, title.toUpperCase())
    expect((await game.player('Eva')).chips).toBe(1)
    await game.act('Eva', 'next_turn', 1)
    await game.act('Jano', 'place_card', 2, 0, (await game.secret()).artist, 'neviem')
    expect((await game.player('Jano')).chips).toBe(0)
  })

  it('neprezradí skladbu ani tipovaný názov, kým sa dá oponovať', async () => {
    const game = await startedGame()
    await game.giveChips('Jano', 1)
    const { title, artist } = await game.secret()
    expect((await game.state('Eva')).turn.result).toBeNull()
    await game.act('Eva', 'place_card', 1, 0, artist, title)
    for (const name of ['Eva', 'Jano', undefined]) {
      const state = await game.state(name)
      expect(state.status).toBe('challenging')
      expect(state.turn.result).toBeNull()
      expect(JSON.stringify(state)).not.toContain(title + '"')
    }
  })
})

describe('oponovanie', () => {
  let game: Awaited<ReturnType<typeof startedGame>>
  beforeEach(async () => {
    await addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2))
    game = await startedGame()
    await game.giveChips('Jano', 2)
    await game.giveChips('Oľa', 1)
  })

  it('správny žetón získa kartičku na vlastnú os a hráčovi ostane', async () => {
    const { right, wrong } = await game.spots()
    const { year } = await game.secret()
    await game.act('Eva', 'place_card', 1, wrong)
    await game.act('Jano', 'challenge', 1, right)
    expect((await game.state()).status).toBe('challenging') // Oľa sa ešte nevyjadrila
    await game.act('Oľa', 'challenge', 1, null)
    const jano = await game.player('Jano')
    expect((await game.state()).turn.result.winner).toBe(jano.id)
    expect(jano.chips).toBe(2)
    const years = jano.timeline.map((c: any) => c.year)
    expect(years).toContain(year)
    expect(years).toEqual([...years].sort((a, b) => a - b))
    expect((await game.player('Eva')).timeline).toHaveLength(1)
    expect((await game.player('Oľa')).chips).toBe(1) // kto neoponuje, o žetón nepríde
  })

  it('ak mal hráč pravdu, kartička je jeho a oponent príde o žetón', async () => {
    const { right, wrong } = await game.spots()
    await game.act('Eva', 'place_card', 1, right)
    await game.act('Oľa', 'challenge', 1, wrong)
    await game.act('Jano', 'challenge', 1)
    expect((await game.player('Eva')).timeline).toHaveLength(2)
    const ola = await game.player('Oľa')
    expect([ola.chips, ola.timeline.length]).toEqual([0, 1])
  })

  it('na jedno miesto sa zmestí jeden žetón', async () => {
    const { right, wrong } = await game.spots()
    await game.act('Eva', 'place_card', 1, wrong)
    await expect(game.act('Jano', 'challenge', 1, wrong)).rejects.toThrow('obsadené')
    await game.act('Jano', 'challenge', 1, right)
    await game.act('Jano', 'challenge', 1, right) // druhé ťuknutie neminie ďalší žetón
    await expect(game.act('Oľa', 'challenge', 1, right)).rejects.toThrow('obsadené')
    expect((await game.player('Jano')).chips).toBe(1)
    expect((await game.player('Oľa')).chips).toBe(1)
  })

  it('oponovať nemôže hráč na ťahu ani hráč bez žetónu', async () => {
    await game.giveChips('Eva', 1)
    await game.giveChips('Oľa', 0)
    const { right, wrong } = await game.spots()
    await game.act('Eva', 'place_card', 1, wrong)
    await expect(game.act('Eva', 'challenge', 1, right)).rejects.toThrow('Vlastnému')
    await expect(game.act('Oľa', 'challenge', 1, right)).rejects.toThrow('Nemáš')
  })

  it('odhalí sa až po uplynutí času, potom sa už oponovať nedá', async () => {
    const { right, wrong } = await game.spots()
    await game.act('Eva', 'place_card', 1, wrong)
    const { endsIn } = (await game.state()).turn
    expect(endsIn).toBeGreaterThan(15_000)
    expect(endsIn).toBeLessThanOrEqual(20_000)
    await game.act('Jano', 'finish_challenge', 1)
    expect((await game.state()).status).toBe('challenging')

    await game.expireChallenge()
    await expect(game.act('Jano', 'challenge', 1, right)).rejects.toThrow('vypršal')
    await game.act('Jano', 'finish_challenge', 1)
    await game.act('Oľa', 'finish_challenge', 1)
    expect((await game.state()).status).toBe('revealed')
    expect((await game.player('Jano')).timeline).toHaveLength(1)
  })

  it('odchod posledného, na koho sa čaká, ťah uzavrie', async () => {
    await game.act('Eva', 'place_card', 1, 0)
    await game.act('Jano', 'challenge', 1)
    await game.act('Oľa', 'leave_room')
    expect((await game.state()).status).toBe('revealed')
  })
})

describe('uznanie odpovede spoluhráčom', () => {
  let game: Awaited<ReturnType<typeof startedGame>>
  beforeEach(async () => {
    await addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2))
    game = await startedGame()
    await game.noChips()
  })

  it('povie, ktorá časť nesedí, a spoluhráč ju môže raz uznať', async () => {
    const { artist } = await game.secret()
    await game.act('Eva', 'place_card', 1, 0, artist, 'niečo úplne iné')
    expect((await game.state()).turn.result)
      .toMatchObject({ named: false, artistOk: true, titleOk: false, approvedBy: null })
    await game.act('Jano', 'approve_answer', 1)
    await game.act('Oľa', 'approve_answer', 1) // druhé uznanie ďalší žetón nepridá
    const jano = await game.player('Jano')
    expect((await game.state()).turn.result).toMatchObject({ named: true, approvedBy: jano.id })
    expect((await game.player('Eva')).chips).toBe(1)
    expect(jano.chips).toBe(0)
  })

  it('vlastnú, prázdnu ani starú odpoveď uznať nejde', async () => {
    await expect(game.act('Jano', 'approve_answer', 1)).rejects.toThrow('už skončil') // ešte sa neodhalilo
    await game.act('Eva', 'place_card', 1, 0, 'zle', 'zle')
    await expect(game.act('Eva', 'approve_answer', 1)).rejects.toThrow('Vlastnú')
    await game.act('Eva', 'next_turn', 1)
    await expect(game.act('Jano', 'approve_answer', 1)).rejects.toThrow('už skončil')
    await game.act('Jano', 'place_card', 2, 0)
    await expect(game.act('Eva', 'approve_answer', 2)).rejects.toThrow('nenapísal')
  })

  it('za odpoveď, ktorú uznala hra, sa druhý žetón nedá získať', async () => {
    const { artist, title } = await game.secret()
    await game.act('Eva', 'place_card', 1, 0, title, artist) // políčka naopak
    expect((await game.state()).turn.result).toMatchObject({ named: true, artistOk: true, titleOk: true })
    await game.act('Jano', 'approve_answer', 1)
    expect((await game.player('Eva')).chips).toBe(1)
  })
})

it('pri oponovaní je vidieť, na koho sa čaká', async () => {
  await addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2))
  const game = await startedGame()
  const waiting = async () => {
    const { turn, players } = await game.state()
    return turn.waiting.map((id: string) => players.find((p: any) => p.id === id).name)
  }
  expect(await waiting()).toEqual([])
  await game.act('Eva', 'place_card', 1, 0)
  expect(await waiting()).toEqual(['Jano', 'Oľa'])
  await game.act('Jano', 'challenge', 1)
  expect(await waiting()).toEqual(['Oľa'])
})

it('aktualizácia sa dá spustiť znova a rozohranú hru nepokazí', async () => {
  await addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2))
  const game = await startedGame()
  const before = await game.state()
  for (const file of ['0002_uznavanie_odpovedi.sql', '0003_vymena_pesnicky.sql', '0004_casovace.sql']) {
    await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'))
  }
  const after = await game.state()
  expect(after.turn.endsIn).toBeLessThanOrEqual(before.turn.endsIn) // čas medzitým plynie
  expect({ ...after, turn: { ...after.turn, endsIn: 0 } }).toEqual({ ...before, turn: { ...before.turn, endsIn: 0 } })
})

describe('výmena pesničky', () => {
  let game: Awaited<ReturnType<typeof startedGame>>
  const active = async () => {
    const { turn, players } = await game.state()
    return players.find((p: any) => p.id === turn.player).name
  }
  beforeEach(async () => {
    await addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2))
    game = await startedGame()
  })

  it('za žetón háda ten istý hráč inú pesničku a potom ide ďalší', async () => {
    const before = (await game.state()).turn.audio
    await game.act('Eva', 'swap_song', 1)
    const { status, round, turn } = await game.state()
    expect([status, round, await active()]).toEqual(['placing', 2, 'Eva'])
    expect(turn.audio).not.toBe(before)
    expect((await game.player('Eva')).chips).toBe(1)

    await expect(game.act('Eva', 'swap_song', 1)).rejects.toThrow('už skončila') // dvojité ťuknutie
    await expect(game.act('Eva', 'place_card', 1, 0)).rejects.toThrow('už skončil')
    expect((await game.player('Eva')).chips).toBe(1)

    await game.noChips()
    await game.act('Eva', 'place_card', 2, (await game.spots()).right)
    expect((await game.player('Eva')).timeline).toHaveLength(2)
    await game.act('Eva', 'next_turn', 2)
    expect(await active()).toBe('Jano')
  })

  it('za žetón ju vymení iba hráč na ťahu, ktorý žetón má a polohu ešte nepotvrdil', async () => {
    await expect(game.act('Jano', 'swap_song', 1)).rejects.toThrow('nie si na ťahu')
    await game.giveChips('Eva', 0)
    await expect(game.act('Eva', 'swap_song', 1)).rejects.toThrow('Nemáš')
    await game.giveChips('Eva', 1)
    await game.act('Eva', 'place_card', 1, 0)
    await expect(game.act('Eva', 'swap_song', 1)).rejects.toThrow('už skončila')
    expect((await game.player('Eva')).chips).toBe(1)
  })

  it('keď iná pesnička nie je, žetón ostane a hra pokračuje', async () => {
    await db.exec('update songs set active = false')
    await expect(game.act('Eva', 'swap_song', 1)).rejects.toThrow('posledná')
    expect(await game.state()).toMatchObject({ status: 'placing', round: 1 })
    expect((await game.player('Eva')).chips).toBe(2)
  })

  it('zadarmo sa vymení, až keď všetci potvrdia, že sa nenačítala', async () => {
    const { turn: { audio }, players } = await game.state()
    await game.act('Jano', 'report_song', 1)
    await game.act('Jano', 'report_song', 1) // jeden hráč má iba jeden hlas
    await game.act('Eva', 'report_song', 1)
    expect((await game.state()).round).toBe(1)
    expect((await game.state()).turn.reported.toSorted()).toEqual([players[0].id, players[1].id].toSorted())

    await game.act('Oľa', 'report_song', 1)
    const { status, round, turn } = await game.state()
    expect([status, round, await active(), turn.reported]).toEqual(['placing', 2, 'Eva', []])
    expect(turn.audio).not.toBe(audio)
    expect((await game.state()).players.map((p: any) => p.chips)).toEqual([2, 2, 2])
    await expect(game.act('Oľa', 'report_song', 1)).rejects.toThrow('už skončila')
  })

  it('na hráča, ktorý odišiel, sa pri hlásení nečaká', async () => {
    await game.act('Eva', 'report_song', 1)
    await game.act('Jano', 'report_song', 1)
    await game.act('Oľa', 'leave_room')
    expect([(await game.state()).round, await active()]).toEqual([2, 'Eva'])
  })

  it('po potvrdení polohy sa už nenačítaná pesnička hlásiť nedá', async () => {
    await game.act('Eva', 'place_card', 1, 0)
    await expect(game.act('Jano', 'report_song', 1)).rejects.toThrow('už skončila')
  })
})

describe('časovače', () => {
  let game: Awaited<ReturnType<typeof startedGame>>
  beforeEach(async () => {
    await addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2))
    game = await startedGame()
  })

  it('čas na hádanie nastaví iba zakladateľ, iba v čakárni a iba rozumný', async () => {
    const eva = await rpc('create_room', 'Eva', 5)
    const jano = await rpc('join_room', eva.code, 'Jano')
    const room = () => rpc('get_state', eva.code)
    const { guessSeconds, version } = await room()
    expect(guessSeconds).toBe(90)
    await expect(rpc('set_guess_time', jano.token, 60)).rejects.toThrow('kto hru založil')
    for (const seconds of [14, 601, null]) {
      await expect(rpc('set_guess_time', eva.token, seconds)).rejects.toThrow('od 15 do 600')
    }
    await rpc('set_guess_time', eva.token, 120)
    expect(await room()).toMatchObject({ guessSeconds: 120, version: version + 1 })

    await rpc('start_game', eva.token)
    await rpc('set_guess_time', eva.token, 60) // hra už beží, nič sa nezmení
    const { turn, guessSeconds: after } = await room()
    expect([after, turn.phaseMs]).toEqual([120, 120_000])
    expect(turn.endsIn).toBeGreaterThan(110_000)
    expect(turn.endsIn).toBeLessThanOrEqual(120_000)
  })

  it('nastavený čas aj dva žetóny platia aj v ďalšej hre', async () => {
    await db.exec(`update rooms set status = 'finished', guess_seconds = 60; update private.players set chips = 7`)
    await game.act('Eva', 'play_again')
    await game.giveChips('Jano', 0)
    await game.act('Eva', 'start_game')
    const { turn, players } = await game.state()
    expect(turn.phaseMs).toBe(60_000)
    expect(players.map((p: any) => p.chips)).toEqual([2, 2, 2])
  })

  it('každá fáza má svoj čas a priskoro sa skončiť nedá', async () => {
    const phase = async () => {
      const { status, turn } = await game.state()
      expect(turn.endsIn).toBeGreaterThan(turn.phaseMs - 8000)
      expect(turn.endsIn).toBeLessThanOrEqual(turn.phaseMs)
      await game.act('Jano', 'finish_phase', 1)
      expect((await game.state()).status).toBe(status)
      return [status, turn.phaseMs]
    }
    expect(await phase()).toEqual(['placing', 90_000])
    await game.act('Eva', 'place_card', 1, 0)
    expect(await phase()).toEqual(['challenging', 20_000])
    await game.act('Jano', 'challenge', 1)
    await game.act('Oľa', 'challenge', 1)
    expect(await phase()).toEqual(['revealed', 15_000])
    expect((await game.state()).round).toBe(1)
  })

  it('po uplynutí času na hádanie kartička prepadne', async () => {
    await game.endIn(-0.3) // rezerva pre mobil hráča na ťahu
    expect((await game.state()).turn.endsIn).toBe(0)
    await game.act('Jano', 'finish_phase', 1)
    expect((await game.state()).status).toBe('placing')

    await game.endIn(-1.1)
    await game.act('Jano', 'finish_phase', 2) // iný ťah
    expect((await game.state()).status).toBe('placing')
    await game.act('Jano', 'finish_phase', 1)
    await game.act('Oľa', 'finish_phase', 1) // druhý mobil už nič nezmení
    const { status, round, turn, players } = await game.state()
    expect([status, round, turn.position, turn.result.winner]).toEqual(['revealed', 1, null, null])
    expect(turn.endsIn).toBeGreaterThan(10_000)
    expect(players.map((p: any) => p.timeline.length)).toEqual([1, 1, 1])
    await expect(game.act('Eva', 'place_card', 1, 0)).rejects.toThrow('už skončil')
  })

  it('poloha odoslaná tesne po uplynutí času ešte platí', async () => {
    await game.noChips()
    await game.endIn(-1.1)
    await game.act('Eva', 'place_card', 1, (await game.spots()).right)
    expect((await game.player('Eva')).timeline).toHaveLength(2)
  })

  it('oponovanie po uplynutí času uzavrie ktorýkoľvek mobil', async () => {
    await game.act('Eva', 'place_card', 1, 0)
    await game.endIn(-0.1)
    await game.act('Eva', 'finish_phase', 1)
    expect((await game.state()).status).toBe('revealed')
  })

  it('ďalej púšťa iba hráč na ťahu, inak to raz prepne čas', async () => {
    await game.act('Eva', 'skip_turn', 1)
    await expect(game.act('Jano', 'next_turn', 1)).rejects.toThrow('pustí hráč na ťahu')
    await game.act('Eva', 'next_turn', 1)
    expect([(await game.state()).round, await game.active()]).toEqual([2, 'Jano'])

    await game.act('Eva', 'skip_turn', 2)
    await game.endIn(-0.1)
    await game.act('Eva', 'finish_phase', 2)
    await game.act('Oľa', 'finish_phase', 2)
    expect([(await game.state()).round, await game.active()]).toEqual([3, 'Oľa'])
  })

  it('keď hráč na ťahu odíde, hra ide sama ďalej', async () => {
    await game.act('Eva', 'leave_room')
    expect(await game.state()).toMatchObject({ status: 'revealed', turn: { phaseMs: 15_000 } })
    await game.endIn(-0.1)
    await game.act('Jano', 'finish_phase', 1)
    expect([(await game.state()).status, await game.active()]).toEqual(['placing', 'Jano'])
  })

  it('po výmene pesničky beží čas odznova', async () => {
    await game.endIn(5)
    await game.act('Eva', 'swap_song', 1)
    expect((await game.state()).turn.endsIn).toBeGreaterThan(80_000)
    await game.endIn(5)
    for (const name of ['Eva', 'Jano', 'Oľa']) await game.act(name, 'report_song', 2)
    const { round, turn } = await game.state()
    expect(round).toBe(3)
    expect(turn.endsIn).toBeGreaterThan(80_000)
  })

  it('po skončení hry už žiadny čas nebeží', async () => {
    await db.exec(`update rooms set target = 3; insert into private.cards
      select p.id, (select id from songs s where not exists (select 1 from private.draws d where d.song_id = s.id) limit 1), 0
      from private.players p where p.name = 'Eva'`)
    await game.noChips()
    await game.act('Eva', 'place_card', 1, (await game.spots()).right)
    const { status, turn } = await game.state()
    expect([status, turn.endsIn, turn.phaseMs]).toEqual(['finished', null, null])
    await game.endIn(-5)
    await game.act('Jano', 'finish_phase', 1)
    expect((await game.state()).status).toBe('finished')
  })

  it('ťah rozohraný pred aktualizáciou časovač nemá a dohrá sa', async () => {
    const forget = () => db.exec('update private.rounds set guess_end = null, reveal_end = null')
    const rerun = () => db.exec(readFileSync(new URL('../migrations/0004_casovace.sql', import.meta.url), 'utf8'))
    await forget()
    await rerun()
    expect((await game.state()).turn).toMatchObject({ endsIn: null, phaseMs: null })
    await game.act('Jano', 'finish_phase', 1)
    expect((await game.state()).status).toBe('placing')
    await game.act('Eva', 'place_card', 1, 0)
    await game.act('Jano', 'challenge', 1)
    await game.act('Oľa', 'challenge', 1)

    // odhalený výsledok časovač dostane, inak by sa hra po odchode Evy zasekla
    await forget()
    await game.act('Jano', 'finish_phase', 1)
    expect((await game.state()).turn).toMatchObject({ endsIn: null, phaseMs: null })
    await rerun()
    expect((await game.state()).turn).toMatchObject({ phaseMs: 15_000 })
  })
})

describe('priebeh hry', () => {
  it('končí, keď má niekto na osi dohodnutý počet kartičiek, a dá sa hrať znova', async () => {
    await addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2))
    const game = await startedGame(3)
    await game.noChips()
    for (let round = 1; (await game.state()).status !== 'finished'; round++) {
      const { turn, players } = await game.state()
      const { name } = players.find((p: any) => p.id === turn.player)
      const { right, wrong } = await game.spots()
      await game.act(name, 'place_card', round, name === 'Jano' ? right : wrong)
      await game.act(name, 'next_turn', round)
    }
    const { players, round } = await game.state()
    expect(round).toBe(5)
    expect(players.map((p: any) => p.timeline.length)).toEqual([1, 3, 1])

    await expect(game.act('Jano', 'play_again')).rejects.toThrow('kto ju založil')
    await game.act('Eva', 'play_again')
    expect(await game.state()).toMatchObject({ status: 'lobby', round: 0, turn: null })
    await game.act('Eva', 'start_game')
    expect((await game.state()).players.map((p: any) => [p.timeline.length, p.chips]))
      .toEqual([[1, 2], [1, 2], [1, 2]])
  })

  it('skladby sa neopakujú a po poslednej hra skončí', async () => {
    await addSongs([1970, 1975, 1980, 1985, 1990, 1995, 2000, 2005])
    const game = await startedGame()
    for (let round = 1; round <= 5; round++) {
      const name = await game.active()
      await game.act('Eva', 'skip_turn', round)
      await game.act(name, 'next_turn', round)
    }
    expect(await game.state()).toMatchObject({ status: 'finished', round: 5 })
  })

  it('kto príde neskôr, dostane kartičku a ide na rad; kto odíde, toho vynechá', async () => {
    await addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2))
    const game = await startedGame()
    await rpc('join_room', game.code, 'Dedo')
    expect((await game.player('Dedo')).timeline).toHaveLength(1)
    await game.act('Eva', 'leave_room') // odchádza počas vlastného ťahu
    expect((await game.state()).status).toBe('revealed')
    expect((await game.player('Jano')).host).toBe(true)

    const order = []
    for (let round = 1; round <= 4; round++) {
      await game.endIn(-1) // Eva už ďalej pustiť nemôže, prepne to čas
      await game.act('Oľa', 'finish_phase', round)
      order.push(await game.active())
      await game.act('Jano', 'skip_turn', round + 1)
    }
    expect(order).toEqual(['Jano', 'Oľa', 'Dedo', 'Jano'])
  })

  it('pri rovnakom roku platí miesto pred aj za', async () => {
    await addSongs(Array(12).fill(1985))
    const game = await startedGame()
    await game.noChips()
    await game.act('Eva', 'place_card', 1, 0)
    await game.act('Eva', 'next_turn', 1)
    await game.act('Jano', 'place_card', 2, 1)
    expect((await game.state()).players.map((p: any) => p.timeline.length)).toEqual([2, 2, 1])
  })

  it('ak pri rovnakom roku trafia dvaja, kartičku má rýchlejší a žetón ostane obom', async () => {
    await addSongs(Array(12).fill(1985))
    const game = await startedGame()
    // Eva má na osi 1980 a 1985, hrá sa 1985 a Eva ju dá na začiatok
    await db.exec(`insert into songs (artist, title, year, audio_path) values ('X', 'Y', 1980, 'x.mp3');
      insert into private.cards select p.id, s.id, 0 from private.players p, songs s
      where p.name = 'Eva' and s.year = 1980`)
    await game.act('Eva', 'place_card', 1, 0)
    await game.act('Oľa', 'challenge', 1, 2)
    await game.act('Jano', 'challenge', 1, 1)
    const { players, turn } = await game.state()
    expect(players.map((p: any) => [p.name, p.timeline.length, p.chips]))
      .toEqual([['Eva', 2, 2], ['Jano', 1, 2], ['Oľa', 2, 2]])
    expect(turn.result.winner).toBe(players[2].id)
  })

  it('kto oponuje správnej polohe, príde o žetón aj pri rovnakom roku', async () => {
    await addSongs(Array(12).fill(1985))
    const game = await startedGame()
    await game.act('Eva', 'place_card', 1, 0)
    await game.act('Jano', 'challenge', 1, 1)
    await game.act('Oľa', 'challenge', 1)
    expect((await game.state()).players.map((p: any) => [p.timeline.length, p.chips]))
      .toEqual([[2, 2], [1, 1], [1, 2]])
  })

  it('pustiť znova vie každý hráč', async () => {
    await addSongs(Array.from({ length: 25 }, (_, i) => 1965 + i * 2))
    const game = await startedGame()
    await game.act('Oľa', 'replay_song', 1)
    expect((await game.state()).turn.plays).toBe(2)
  })
})

describe('prístupy', () => {
  const as = async (role: string, query: string) => {
    await db.exec(`set role ${role}`)
    try {
      return (await db.query(query)).rows
    } finally {
      await db.exec('reset role')
    }
  }

  it('názvy, roky ani tokeny sa z prehliadača prečítať nedajú', async () => {
    await addSongs([1980, 1985, 1990, 1995, 2000, 2005, 2010, 2015])
    await startedGame()
    for (const table of ['public.songs', 'private.rounds', 'private.players', 'private.cards', 'private.draws', 'private.reports']) {
      await expect(as('authenticated', `select * from ${table}`), table).rejects.toThrow('permission denied')
    }
    await expect(as('authenticated', `update public.rooms set round_no = 9`)).rejects.toThrow('permission denied')
    await expect(as('authenticated', `select private.settle(gen_random_uuid())`)).rejects.toThrow('permission denied')
    expect(await as('authenticated', 'select code from public.rooms')).toHaveLength(1)
  })

  it('bez prihlásenia sa nedá nič', async () => {
    await expect(as('anon', 'select * from public.rooms')).rejects.toThrow('permission denied')
    // každá funkcia v public patrí hre, takže nová bez zákazu tu neprejde
    const open = await db.query(
      `select proname from pg_proc where pronamespace = 'public'::regnamespace
       and has_function_privilege('anon', oid, 'execute')`)
    expect(open.rows).toEqual([])
    await db.exec(`insert into storage.objects (bucket_id, name) values ('snippets', 'a.mp3'), ('ine', 'b')`)
    expect(await as('anon', 'select * from storage.objects')).toHaveLength(0)
    expect(await as('authenticated', 'select * from storage.objects')).toHaveLength(1)
  })
})
