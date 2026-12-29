import { supabase } from './supabase'

const STORAGE_KEY = 'letokruhy-zvuk'
/** Krátke ticho. Prehliadač dovolí púšťať hudbu, až keď prvý zvuk spustí ťuknutie. */
const SILENCE = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQQAAAAAAAAA'

class Sound {
  /** Hrá hudba na tomto zariadení? V jednej miestnosti má hrať iba jedno. */
  enabled = $state(localStorage.getItem(STORAGE_KEY) === '1')
  status = $state<'idle' | 'loading' | 'playing' | 'paused' | 'blocked' | 'failed'>('idle')

  /** koľko z ukážky už odznelo, od 0 do 1 */
  progress = $state(0)

  // jeden prvok na celú hru, povolenie od prehliadača platí iba preň
  #audio = new Audio()
  #path = ''
  #plays = 0
  #url = ''

  constructor() {
    this.#audio.addEventListener('playing', () => {
      if (this.#audio.src === this.#url) this.status = 'playing'
    })
    // zastaviť ju môže hráč, ale napríklad aj prichádzajúci hovor
    this.#audio.addEventListener('pause', () => {
      if (this.#audio.src === this.#url && !this.#audio.ended) this.status = 'paused'
    })
    this.#audio.addEventListener('timeupdate', () => {
      const { src, currentTime, duration } = this.#audio
      if (src === this.#url && duration > 0) this.progress = Math.min(1, currentTime / duration)
    })
    this.#audio.addEventListener('ended', () => {
      if (this.#audio.src !== this.#url) return
      this.status = 'idle'
      this.progress = 1
    })
  }

  /** Volať priamo z ťuknutia. */
  setEnabled(on: boolean) {
    this.enabled = on
    localStorage.setItem(STORAGE_KEY, on ? '1' : '0')
    if (on) this.unlock()
    else this.stop()
  }

  /** Volať priamo z ťuknutia. */
  unlock() {
    if (!this.enabled || this.#url) return
    this.#audio.src = SILENCE
    this.#audio.play().catch(() => {})
  }

  /** Pustí skladbu, ak práve táto ešte nehrala. */
  async sync(path: string, plays: number) {
    if (!this.enabled || (path === this.#path && plays === this.#plays)) return
    const sameSong = path === this.#path && this.#url
    this.#path = path
    this.#plays = plays
    if (!sameSong && !(await this.#load(path))) return
    await this.play()
  }

  /** Od začiatku; po zablokovaní prehliadačom volať z ťuknutia. */
  play = async () => {
    if (!this.#url) {
      if (!this.#path || !(await this.#load(this.#path))) return
    }
    this.#audio.currentTime = 0
    await this.resume()
  }

  /** Zastaví pesničku iba na tomto zariadení. */
  pause = () => this.#audio.pause()

  /** Pokračuje tam, kde sa pesnička zastavila. */
  resume = async () => {
    try {
      await this.#audio.play()
    } catch (e) {
      const { name } = e as DOMException
      if (name === 'NotAllowedError') this.status = 'blocked'
      else if (name !== 'AbortError') this.status = 'failed'
    }
  }

  stop() {
    this.#audio.pause()
    this.#release()
    this.#path = ''
    this.#plays = 0
    this.status = 'idle'
  }

  async #load(path: string) {
    this.#audio.pause()
    this.#release()
    this.status = 'loading'
    const { data } = await supabase.storage.from('snippets').download(path)
    if (path !== this.#path) return false // medzitým začala ďalšia skladba
    if (!data) {
      this.status = 'failed'
      return false
    }
    this.#url = URL.createObjectURL(data)
    this.#audio.src = this.#url
    return true
  }

  #release() {
    this.progress = 0
    if (this.#url) URL.revokeObjectURL(this.#url)
    this.#url = ''
  }
}

export const sound = new Sound()
