import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from './supabase'

export interface Song {
  artist: string
  title: string
  year: number
}

export interface Card extends Song {
  /** ťah, v ktorom kartička pribudla; 0 je začiatočná */
  round: number
}

export interface Player {
  id: string
  name: string
  host: boolean
  left: boolean
  chips: number
  timeline: Card[]
}

export interface Result extends Song {
  /** komu pripadla kartička */
  winner: string | null
  artistGuess: string
  titleGuess: string
  artistOk: boolean
  titleOk: boolean
  /** odpoveď uznala hra alebo spoluhráč, hráč na ťahu dostal žetón */
  named: boolean
  approvedBy: string | null
}

/** Miesto na osi (position) je počet kartičiek pred ním. */
export interface Turn {
  /** hráč na ťahu */
  player: string
  audio: string
  /** zvýši sa, keď niekto pustí pesničku znova */
  plays: number
  /** null, kým hráč nepotvrdí polohu alebo ak sa ťah preskočil */
  position: number | null
  /** koľko milisekúnd ostáva do konca fázy: hádania, oponovania alebo prezerania výsledku */
  endsIn: number | null
  /** ako dlho trvá celá fáza */
  phaseMs: number | null
  challenges: { player: string; position: number }[]
  /** hráči, ktorí ešte môžu oponovať */
  waiting: string[]
  /** hráči, ktorým sa pesnička nenačítala; keď to potvrdia všetci, vymení sa */
  reported: string[]
  /** null, kým sa skladba neodhalí */
  result: Result | null
}

export interface GameState {
  id: string
  code: string
  status: 'lobby' | 'placing' | 'challenging' | 'revealed' | 'finished'
  round: number
  target: number
  /** najviac sekúnd na hádanie */
  guessSeconds: number
  version: number
  turn: Turn | null
  players: Player[]
  /** null, ak je zariadenie iba reproduktor */
  me: { id: string; host: boolean; responded: boolean } | null
}

/** Čo robí hráč na ťahu, kým háda. Ostatní to vidia naživo, nikdy však to, čo píše. */
export interface Activity {
  round: number
  /** kam práve dáva kartičku; null, kým je mimo osi */
  position: number | null
  typing: boolean
}

interface Seat {
  code: string
  /** chýba, ak je zariadenie iba reproduktor */
  token?: string
}

/** Hláška z pravidiel hry, na rozdiel od výpadku spojenia. */
class RuleError extends Error {}

const STORAGE_KEY = 'letokruhy'
const POLL_MS = 3000

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (!error) return data as T
  if (error.code === 'P0001') throw new RuleError(error.message)
  console.error(fn, error)
  throw new Error('Spojenie s hrou zlyhalo. Skontroluj internet a skús to znova.')
}

class Game {
  state = $state.raw<GameState | null>(null)
  /** kým sa po otvorení stránky obnovuje rozohraná hra */
  restoring = $state(true)
  restoreError = $state('')
  /** koniec fázy v čase performance.now(), hodiny mobilov sa totiž líšia */
  deadline = $state(0)
  activity = $state.raw<Activity | null>(null)

  #seat: Seat | null = null
  #channel: RealtimeChannel | null = null
  #live = false
  #poll: ReturnType<typeof setInterval> | undefined
  #finish: ReturnType<typeof setTimeout> | undefined
  #wakeLock: WakeLockSentinel | undefined
  #doing: Activity | null = null
  #telling: ReturnType<typeof setTimeout> | undefined

  /** Vráti hráča do rozohranej hry, napríklad po obnovení stránky. */
  restore = async () => {
    this.restoring = true
    this.restoreError = ''
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved) await this.#enter(JSON.parse(saved) as Seat)
    } catch (e) {
      // pri výpadku internetu si miesto v hre necháme, inak už hra neexistuje
      if (e instanceof RuleError) localStorage.removeItem(STORAGE_KEY)
      else this.restoreError = (e as Error).message
    } finally {
      this.restoring = false
    }
  }

  async create(name: string, target: number) {
    await this.#enter(await rpc<Seat>('create_room', { p_name: name, p_target: target }))
  }

  async join(code: string, name: string) {
    await this.#enter(await rpc<Seat>('join_room', { p_code: code, p_name: name }))
  }

  /** Zariadenie, ktoré iba prehráva hudbu. */
  async joinAsSpeaker(code: string) {
    await this.#enter({ code })
  }

  /** Zakladateľ v čakárni nastaví, koľko sekúnd je najviac na hádanie. */
  setGuessTime = (seconds: number) => this.#act('set_guess_time', { p_seconds: seconds })
  start = () => this.#act('start_game')
  playAgain = () => this.#act('play_again')
  place = (position: number, artist: string, title: string) =>
    this.#actInRound('place_card', { p_position: position, p_artist: artist, p_title: title })
  /** null znamená, že hráč neoponuje */
  challenge = (position: number | null) => this.#actInRound('challenge', { p_position: position })
  skip = () => this.#actInRound('skip_turn')
  /** Hráč na ťahu dá žetón za inú pesničku. */
  swap = () => this.#actInRound('swap_song')
  report = () => this.#actInRound('report_song')
  /** Spoluhráč uzná odpoveď, ktorú hra neuznala. */
  approve = () => this.#actInRound('approve_answer')
  /** Ďalej púšťa iba hráč na ťahu, inak sa ťah po chvíli prepne sám. */
  next = () => this.#actInRound('next_turn')
  replay = () => this.#actInRound('replay_song')

  /** Hráč na ťahu ukáže ostatným, čo práve robí. */
  share(position: number | null, typing: boolean) {
    if (!this.state) return
    this.#doing = { round: this.state.round, position, typing }
    // pri ťahaní sa miesto mení rýchlo, stačí niekoľko správ za sekundu
    this.#telling ??= setTimeout(() => {
      this.#telling = undefined
      this.#tell()
    }, 120)
  }

  #tell() {
    const doing = this.#doing
    if (!this.#live || !doing || this.state?.status !== 'placing' || doing.round !== this.state.round) return
    void this.#channel?.send({ type: 'broadcast', event: 'activity', payload: doing })
  }

  #watch({ round, position, typing }: Partial<Activity> = {}) {
    if (typeof round !== 'number') return
    this.activity = { round, position: Number.isInteger(position) ? position! : null, typing: typing === true }
  }

  async leave() {
    const token = this.#seat?.token
    this.#close()
    localStorage.removeItem(STORAGE_KEY)
    // Ak to zlyhá, ostatní môžu hráča preskočiť.
    if (token) await rpc('leave_room', { p_token: token }).catch(() => {})
  }

  #actInRound(fn: string, args: Record<string, unknown> = {}) {
    return this.#act(fn, { p_round: this.state?.round, ...args })
  }

  async #act(fn: string, args: Record<string, unknown> = {}) {
    try {
      await rpc(fn, { p_token: this.#seat?.token, ...args })
    } finally {
      // aj po odmietnutí, stav na mobile bol vtedy zrejme zastaraný
      await this.#refreshQuietly()
    }
  }

  async #enter(seat: Seat) {
    this.#close()
    this.#seat = seat
    try {
      await this.#refresh()
    } catch (e) {
      this.#close()
      throw e
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seat))

    // Zmena riadku miestnosti je iba signál, samotný stav si vypýtame funkciou.
    const id = this.state!.id
    this.#channel = supabase
      .channel(`room-${id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${id}` },
        () => void this.#refreshQuietly(),
      )
      .on('broadcast', { event: 'activity' }, ({ payload }) => this.#watch(payload))
      .subscribe((status) => {
        this.#live = status === 'SUBSCRIBED'
        if (this.#live) void this.#refreshQuietly()
      })

    // Keď živé spojenie vypadne, stav sa aspoň pravidelne načíta.
    this.#poll = setInterval(() => {
      if (!this.#live && !document.hidden) void this.#refreshQuietly()
      this.#tell() // aj pre toho, kto sa medzitým pripojil alebo odomkol mobil
    }, POLL_MS)
    document.addEventListener('visibilitychange', this.#wake)
    void this.#keepScreenOn()
  }

  #close() {
    clearInterval(this.#poll)
    clearTimeout(this.#finish)
    clearTimeout(this.#telling)
    this.#telling = undefined
    this.#doing = null
    this.activity = null
    document.removeEventListener('visibilitychange', this.#wake)
    if (this.#channel) void supabase.removeChannel(this.#channel)
    void this.#wakeLock?.release()
    this.#wakeLock = undefined
    this.#channel = null
    this.#seat = null
    this.#live = false
    this.state = null
  }

  /** Mobil po odomknutí mohol zmeny zmeškať. */
  #wake = () => {
    if (document.hidden) return
    void this.#refreshQuietly()
    void this.#keepScreenOn()
  }

  async #keepScreenOn() {
    try {
      this.#wakeLock = await navigator.wakeLock?.request('screen')
    } catch {
      // šetrenie batérie to môže zakázať, hra funguje aj tak
    }
  }

  async #refresh() {
    const seat = this.#seat
    if (!seat) return
    const next = await rpc<GameState | null>('get_state', {
      p_code: seat.code,
      p_token: seat.token ?? null,
    })
    if (seat !== this.#seat) return
    if (!next || (seat.token && !next.me)) {
      this.#close()
      localStorage.removeItem(STORAGE_KEY)
      throw new RuleError('Hru s týmto kódom sme nenašli.')
    }
    // odpovede môžu prísť v inom poradí, než sme sa pýtali
    if (this.state && next.version < this.state.version) return
    this.state = next
    this.#scheduleFinish(next)
  }

  async #refreshQuietly() {
    try {
      await this.#refresh()
    } catch {
      // skúsi sa znova pri ďalšej zmene alebo o chvíľu
    }
  }

  /** Databáza sama časovač nemá, koniec fázy jej oznámia mobily. */
  #scheduleFinish(state: GameState) {
    clearTimeout(this.#finish)
    if (state.turn?.endsIn == null) return
    this.deadline = performance.now() + state.turn.endsIn
    if (!state.me) return
    // mobil hráča na ťahu ešte stihne odoslať miesto, ktoré má vybraté
    const grace = state.status === 'placing' ? 1200 : 100
    this.#finish = setTimeout(async () => {
      try {
        await this.#actInRound('finish_phase')
      } catch {
        this.#finish = setTimeout(() => void this.#refreshQuietly(), 2000)
      }
    }, state.turn.endsIn + grace + Math.random() * 400)
  }
}

export const game = new Game()
