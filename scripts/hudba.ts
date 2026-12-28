// Pripraví ukážky z vlastných hudobných súborov a nahrá ich do hry.
//
//   npm run hudba          prezrie priečinok hudba/ a pripraví hudba/zoznam.csv
//   npm run hudba:nahraj   nahrá riadky, ktoré majú v zozname stav "ok"
//
// Beží iba u teba v počítači, tajný kľúč číta zo súboru .env.hudba.

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createClient } from '@supabase/supabase-js'
import { type DbSong, earliestYear, fromCsv, identify, type Row, sameSong, toCsv } from './skladby.ts'

const FOLDER = process.env.HUDBA_PRIECINOK ?? 'hudba'
const LIST = join(FOLDER, 'zoznam.csv')
const CLIP_SECONDS = 35
/** začiatok názvu súboru pri skúšobných skladbách bez hudby */
const NO_MUSIC = 'skuska-'

const run = promisify(execFile)
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const { SUPABASE_URL = '', SUPABASE_SECRET_KEY = '' } = process.env
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  stop('Doplň SUPABASE_URL a SUPABASE_SECRET_KEY do súboru .env.hudba.')
}
if (SUPABASE_SECRET_KEY.startsWith('sb_publishable_')) {
  stop('V .env.hudba je verejný kľúč. Treba tajný, začína sa na sb_secret_.')
}
const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
const clips = supabase.storage.from('snippets')

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}

async function loadSongs() {
  const songs: DbSong[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('songs').select('id, artist, title, year, audio_path').order('id').range(from, from + 999)
    if (error) stop(`Zoznam skladieb sa nepodarilo načítať: ${error.message}`)
    songs.push(...data)
    if (data.length < 1000) return songs
  }
}

const readList = async () => (existsSync(LIST) ? fromCsv(await readFile(LIST, 'utf8')) : [])

/** Cez dočasný súbor, aby prerušenie zoznam nepokazilo. */
async function saveList(rows: Row[]) {
  await writeFile(`${LIST}.tmp`, toCsv(rows))
  await rename(`${LIST}.tmp`, LIST)
}

async function probe(path: string) {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration:format_tags:stream_tags', '-of', 'json', path,
  ])
  const { format = {}, streams = [] } = JSON.parse(stdout)
  return { seconds: Number(format.duration) || 0, tags: { ...streams[0]?.tags, ...format.tags } }
}

/** Rok z MusicBrainz; null, ak skladbu nepozná, undefined, ak služba neodpovedá. */
async function lookUpYear(song: { artist: string; title: string }) {
  const quote = (text: string) => `"${text.replace(/["\\]/g, ' ')}"`
  const params = new URLSearchParams({
    query: `recording:${quote(song.title)} AND artist:${quote(song.artist)}`, fmt: 'json', limit: '50',
  })
  for (let attempt = 0; attempt < 2; attempt++) {
    await sleep(1100) // služba povoľuje jednu otázku za sekundu
    try {
      const response = await fetch(`https://musicbrainz.org/ws/2/recording?${params}`, {
        headers: { 'user-agent': 'music-quiz-script/1.0' },
        signal: AbortSignal.timeout(10_000),
      })
      if (response.ok) return earliestYear((await response.json()).recordings, song)
    } catch {
      // skúsi sa ešte raz
    }
  }
  return undefined
}

function reportMissing(songs: DbSong[]) {
  const missing = songs.filter((s) => s.audio_path.startsWith(NO_MUSIC))
  if (!missing.length) return
  console.log(`\nBez hudby je v hre ešte ${missing.length} skladieb:`)
  for (const s of missing) console.log(`  ${s.artist} - ${s.title}`)
}

async function prepare() {
  await mkdir(FOLDER, { recursive: true })
  const rows = await readList()
  const songs = await loadSongs()
  const known = new Set(rows.map((r) => r.subor))
  const files = (await readdir(FOLDER, { recursive: true }))
    .filter((f) => /\.(mp3|m4a|flac|wav|ogg|opus)$/i.test(f) && !known.has(f))
    .sort()

  let online = true
  for (const file of files) {
    const row: Row = { subor: file, interpret: '', nazov: '', rok: '', zaciatok: '0', stav: 'skontroluj', poznamka: '' }
    rows.push(row)
    try {
      const { seconds, tags } = await probe(join(FOLDER, file))
      const song = identify(file, tags)
      Object.assign(row, { interpret: song.artist, nazov: song.title, rok: song.year })
      // úvod skladby býva dlhý, po štvrtine už zvyčajne znie to známe
      row.zaciatok = String(Math.floor(Math.max(0, Math.min(seconds / 4, seconds - CLIP_SECONDS))))

      const existing = songs.find((s) => sameSong(s, song))
      if (existing) {
        const hasMusic = !existing.audio_path.startsWith(NO_MUSIC)
        Object.assign(row, {
          interpret: existing.artist, nazov: existing.title, rok: String(existing.year),
          stav: hasMusic ? 'vynechaj' : 'ok',
          poznamka: hasMusic ? 'v hre už hudbu má' : 'už je v hre, doplní sa hudba',
        })
      } else if (!song.artist || !song.title) {
        row.poznamka = 'doplň interpreta, názov a rok'
      } else {
        const year = online ? await lookUpYear(song) : undefined
        if (year === undefined) {
          online = false // ďalšie skladby už na nefunkčnú službu nečakajú
          row.poznamka = 'rok sa nedal overiť, MusicBrainz neodpovedá'
        } else if (year === null) {
          row.poznamka = 'MusicBrainz skladbu nepozná, over rok'
        } else if (String(year) === song.year) {
          Object.assign(row, { stav: 'ok', poznamka: 'rok sedí s MusicBrainz' })
        } else {
          row.poznamka = `v súbore je rok ${song.year || 'prázdny'}, MusicBrainz uvádza ${year}`
          row.rok = String(year)
        }
      }
    } catch {
      row.poznamka = 'súbor sa nedá prečítať, asi je poškodený'
    }
    console.log(`${row.stav.padEnd(11)} ${row.interpret} - ${row.nazov} (${row.rok || '?'}) ${row.poznamka}`)
  }
  if (rows.length) await saveList(rows)

  const count = (state: string) => rows.filter((r) => r.stav === state).length
  if (!rows.length) console.log(`V priečinku ${FOLDER}/ nie sú žiadne hudobné súbory.`)
  else {
    console.log(`\n${LIST}: pripravené ${count('ok')}, na kontrolu ${count('skontroluj')}, nahraté ${count('nahrate')}.`)
    if (count('skontroluj')) console.log('Skontrolované riadky prepíš v stĺpci stav na "ok".')
    if (count('ok')) console.log('Nahráš ich príkazom: npm run hudba:nahraj')
  }
  reportMissing(songs)
}

async function cut(source: string, start: number, target: string) {
  const { seconds } = await probe(source)
  if (start >= seconds) throw new Error(`začiatok ${start} s je za koncom súboru`)
  const length = Math.min(CLIP_SECONDS, seconds - start)
  await run('ffmpeg', [
    '-v', 'error', '-y', '-ss', String(start), '-t', String(length), '-i', source,
    // zjednotená hlasitosť a jemný nábeh aj koniec
    '-af', `loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=in:d=0.3,afade=t=out:st=${Math.max(0, length - 1.5)}:d=1.5`,
    // bez obalu a značiek, prezradili by názov
    '-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1', '-bitexact', '-id3v2_version', '0',
    '-ar', '44100', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '128k', target,
  ])
}

async function upload() {
  const rows = await readList()
  const songs = await loadSongs()
  const ready = rows.filter((r) => r.stav.toLowerCase() === 'ok')
  if (!ready.length) stop('V zozname nie je žiadny riadok so stavom "ok". Najprv spusti: npm run hudba')

  const temp = await mkdtemp(join(tmpdir(), 'letokruhy-'))
  let failed = 0
  try {
    for (const [i, row] of ready.entries()) {
      const label = `${i + 1}/${ready.length} ${row.interpret} - ${row.nazov}`
      try {
        const year = Number(row.rok)
        const start = Number(row.zaciatok.replace(',', '.') || 0)
        if (!row.interpret || !row.nazov) throw new Error('chýba interpret alebo názov')
        if (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear()) throw new Error('rok nie je platný')
        if (!(start >= 0)) throw new Error('začiatok musí byť počet sekúnd')

        const clip = join(temp, 'ukazka.mp3')
        await cut(join(FOLDER, row.subor), start, clip)

        const values = { artist: row.interpret, title: row.nazov, year, audio_path: `${randomUUID()}.mp3` }
        const sent = await clips.upload(values.audio_path, await readFile(clip), { contentType: 'audio/mpeg' })
        if (sent.error) throw sent.error

        const existing = songs.find((s) => sameSong(s, values))
        const saved = existing
          ? await supabase.from('songs').update(values).eq('id', existing.id).select().single()
          : await supabase.from('songs').insert(values).select().single()
        if (saved.error) {
          await clips.remove([values.audio_path]) // ukážka bez skladby by len zaberala miesto
          throw saved.error
        }
        if (existing) {
          if (!existing.audio_path.startsWith(NO_MUSIC)) await clips.remove([existing.audio_path])
          Object.assign(existing, values)
        } else songs.push(saved.data)

        Object.assign(row, { stav: 'nahrate', poznamka: '' })
        console.log(`${label}: nahraté`)
      } catch (e) {
        failed++
        row.poznamka = `chyba: ${(e as Error).message.trim().split('\n').at(-1)}`
        console.error(`${label}: ${row.poznamka}`)
      }
      await saveList(rows) // po každej skladbe, prerušené nahrávanie sa dá dokončiť
    }
  } finally {
    await rm(temp, { recursive: true })
  }
  console.log(`\nNahraté: ${ready.length - failed}, s chybou: ${failed}.`)
  reportMissing(songs)
  if (failed) process.exitCode = 1
}

await (process.argv[2] === 'nahraj' ? upload() : prepare())
