// Rozpoznávanie skladieb a práca so zoznamom. Bez siete a súborov, aby sa to dalo testovať.

export interface Row {
  subor: string
  interpret: string
  nazov: string
  rok: string
  /** od ktorej sekundy sa vystrihne ukážka */
  zaciatok: string
  stav: string
  poznamka: string
}

export interface DbSong {
  id: string
  artist: string
  title: string
  year: number
  audio_path: string
}

const COLUMNS = ['subor', 'interpret', 'nazov', 'rok', 'zaciatok', 'stav', 'poznamka'] as const

/** Iba písmená a číslice bez diakritiky a drobných slov. */
export function simplify(text: string) {
  const words = text
    .toLowerCase()
    .replace(/[-–.'’`´]/g, '') // a-ha je Aha, nie „a“ a „ha“
    .replace(/[łøđß]/g, (c) => ({ ł: 'l', ø: 'o', đ: 'd', ß: 's' })[c]!)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
  const letters = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '')
  return letters(words.replace(/\b(the|a|an|and|feat|ft)\b/g, ' ')) || letters(words)
}

const variants = (...texts: string[]) => new Set(texts.map(simplify).filter(Boolean))
const artistKeys = (artist: string) =>
  variants(artist, artist.replace(/\s+\(?(feat|ft|featuring)\b.*$/i, ''))
const titleKeys = (title: string) =>
  variants(title, title.replace(/\([^)]*\)|\[[^\]]*\]/g, ' '), title.replace(/\s+-\s+.*$/, ''))

export function sameSong(a: { artist: string; title: string }, b: { artist: string; title: string }) {
  return (
    !artistKeys(a.artist).isDisjointFrom(artistKeys(b.artist)) &&
    !titleKeys(a.title).isDisjointFrom(titleKeys(b.title))
  )
}

/** Dodatky z obchodov a videí, ktoré do názvu skladby nepatria. */
function cleanTitle(title: string) {
  const extra = '(?:remaster|official|lyric|video|audio|visuali[sz]er)'
  return title
    .replace(new RegExp(`\\s*[([][^)\\]]*${extra}[^)\\]]*[)\\]]`, 'gi'), '')
    .replace(new RegExp(`\\s+-\\s+[^-]*${extra}.*$`, 'i'), '')
    .trim()
}

const yearIn = (text = '') => /\b(19|20)\d{2}\b/.exec(text)?.[0] ?? ''

/** Údaje z názvu súboru („1985 - Interpret - Názov.mp3“) a z ID3 značiek. */
export function identify(fileName: string, rawTags: Record<string, string> = {}) {
  const tags = Object.fromEntries(Object.entries(rawTags).map(([k, v]) => [k.toLowerCase(), v.trim()]))
  let name = fileName.replace(/^.*[/\\]/, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim()

  const year = /^((?:19|20)\d{2})\s*[-–.]\s*(?=\S)/.exec(name)
  if (year) name = name.slice(year[0].length)
  else name = name.replace(/^(\d{1,3}\s*[.-]\s+|0\d\s+)/, '') // poradie na albume

  const parts = name.split(/\s+[-–]\s+/)
  const fromName = parts.length > 1 ? { artist: parts[0]!, title: parts.slice(1).join(' - ') } : null
  // kto si dal prácu s rokom v názve súboru, tomu veríme viac než značkám
  const tagged = tags.artist && tags.title ? { artist: tags.artist, title: tags.title } : null
  const song = (year ? (fromName ?? tagged) : (tagged ?? fromName)) ?? { artist: '', title: name }

  return {
    artist: song.artist.trim(),
    title: cleanTitle(song.title),
    year: year?.[1] ?? yearIn(tags.originalyear || tags.originaldate || tags.tdor || tags.tory || tags.date || tags.year),
  }
}

interface Recording {
  score: number
  title: string
  'first-release-date'?: string
  'artist-credit'?: { name: string }[]
}

/** Najstarší rok vydania spomedzi nahrávok, ktoré naozaj sedia. */
export function earliestYear(recordings: Recording[], song: { artist: string; title: string }) {
  const years = recordings
    .filter((r) => r.score >= 80 && sameSong(song, { artist: r['artist-credit']?.[0]?.name ?? '', title: r.title }))
    .map((r) => Number(yearIn(r['first-release-date'])))
    .filter(Boolean)
  return years.length ? Math.min(...years) : null
}

export function toCsv(rows: Row[]) {
  const cell = (value: string) => (/[";\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)
  const lines = [COLUMNS.join(';'), ...rows.map((row) => COLUMNS.map((c) => cell(row[c])).join(';'))]
  return '\ufeff' + lines.join('\r\n') + '\r\n' // BOM, aby Excel nepokazil diakritiku
}

export function fromCsv(text: string): Row[] {
  const body = text.replace(/^\ufeff/, '')
  // tabuľkový editor mohol pri ukladaní zmeniť oddeľovač
  const separator = /^[^\r\n]*?([;,\t])/.exec(body)?.[1] ?? ';'
  const table: string[][] = [['']]
  let quoted = false
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!
    const line = table.at(-1)!
    const append = (text: string) => (line[line.length - 1] = line.at(-1) + text)
    if (quoted) {
      if (c !== '"') append(c)
      else if (body[i + 1] === '"') append(body[++i]!)
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === separator) line.push('')
    else if (c === '\n') table.push([''])
    else if (c !== '\r') append(c)
  }
  const [header = [], ...lines] = table
  const missing = COLUMNS.filter((c) => !header.includes(c))
  if (missing.length) throw new Error(`V zozname chýbajú stĺpce: ${missing.join(', ')}`)
  return lines
    .filter((line) => line.some(Boolean))
    .map((line) => Object.fromEntries(COLUMNS.map((c) => [c, (line[header.indexOf(c)] ?? '').trim()])) as unknown as Row)
}
