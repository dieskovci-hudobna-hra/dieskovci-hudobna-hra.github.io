import { describe, expect, it } from 'vitest'
import { earliestYear, fromCsv, identify, type Row, sameSong, toCsv } from './skladby.ts'

describe('rozpoznanie súboru', () => {
  it.each([
    ['1985 - Interpret - Názov.mp3', {}, ['Interpret', 'Názov', '1985']],
    ['Elán - Voda, čo ma drží nad vodou.mp3', {}, ['Elán', 'Voda, čo ma drží nad vodou', '']],
    ['album/03. ABBA - Dancing Queen.mp3', {}, ['ABBA', 'Dancing Queen', '']],
    ['07 Toto - Africa.flac', {}, ['Toto', 'Africa', '']],
    ['Nena - 99 Luftballons.mp3', {}, ['Nena', '99 Luftballons', '']],
    ['2 Unlimited - No Limit.mp3', {}, ['2 Unlimited', 'No Limit', '']],
    ['Queen_-_Bohemian_Rhapsody_(Official_Video_Remastered).mp3', {}, ['Queen', 'Bohemian Rhapsody', '']],
    ['track01.mp3', { TITLE: 'Hey Jude - Remastered 2015', ARTIST: 'The Beatles', DATE: '1968-08-26' }, ['The Beatles', 'Hey Jude', '1968']],
    ['x.mp3', { title: 'Imagine', artist: 'John Lennon', date: '2010', originalyear: '1971' }, ['John Lennon', 'Imagine', '1971']],
    ['1971 - John Lennon - Imagine.mp3', { title: 'zle', artist: 'zle', date: '2010' }, ['John Lennon', 'Imagine', '1971']],
    ['nahravka.mp3', {}, ['', 'nahravka', '']],
  ])('%s', (file, tags, expected) => {
    const { artist, title, year } = identify(file, tags as Record<string, string>)
    expect([artist, title, year]).toEqual(expected)
  })
})

describe('spárovanie so skladbou v hre', () => {
  it.each([
    ['Rolling Stones', 'Satisfaction', 'The Rolling Stones', "(I Can't Get No) Satisfaction", true],
    ['elan', 'voda co ma drzi nad vodou', 'Elán', 'Voda, čo ma drží nad vodou', true],
    ['Outkast', 'Hey Ya', 'OutKast', 'Hey Ya!', true],
    ['Luis Fonsi feat. Daddy Yankee', 'Despacito (feat. Daddy Yankee)', 'Luis Fonsi', 'Despacito', true],
    ['Britney Spears', 'Baby One More Time', 'Britney Spears', '...Baby One More Time', true],
    ['Aha', 'Take on me', 'a-ha', 'Take On Me', true],
    ['Queen', 'Radio Ga Ga', 'Queen', 'Bohemian Rhapsody', false],
    ['Adele', 'Hello', 'Lionel Richie', 'Hello', false],
    ['', '', 'Adele', 'Hello', false],
  ])('%s - %s / %s - %s: %s', (a1, t1, a2, t2, expected) => {
    expect(sameSong({ artist: a1, title: t1 }, { artist: a2, title: t2 })).toBe(expected)
  })
})

it('z MusicBrainz berie najstarší rok správnej skladby', () => {
  const recording = (score: number, title: string, artist: string, date?: string) =>
    ({ score, title, 'artist-credit': [{ name: artist }], 'first-release-date': date })
  const song = { artist: 'Toto', title: 'Africa' }
  expect(earliestYear([
    recording(100, 'Africa', 'Toto', '1998-05-01'),
    recording(100, 'Africa', 'Toto', '1982'),
    recording(100, 'Africa', 'Toto'),
    recording(100, 'Africa', 'Weezer', '1970'),
    recording(40, 'Africa', 'Toto', '1950'),
  ], song)).toBe(1982)
  expect(earliestYear([], song)).toBeNull()
})

describe('zoznam', () => {
  const rows: Row[] = [
    { subor: 'a;b.mp3', interpret: 'Simon & "G"', nazov: 'Čo\nje', rok: '1970', zaciatok: '12', stav: 'ok', poznamka: '' },
    { subor: 'b.mp3', interpret: 'ABBA', nazov: 'SOS', rok: '', zaciatok: '0', stav: 'skontroluj', poznamka: 'x' },
  ]
  it('sa po uložení načíta rovnaký', () => expect(fromCsv(toCsv(rows))).toEqual(rows))
  it('znesie čiarky a iné poradie stĺpcov z tabuľkového editora', () => {
    const text = 'stav,subor,interpret,nazov,rok,zaciatok,poznamka\nok,"a,b.mp3",ABBA,SOS,1975,3,\n'
    expect(fromCsv(text)[0]).toMatchObject({ subor: 'a,b.mp3', stav: 'ok', rok: '1975' })
  })
  it('upozorní na chýbajúci stĺpec', () => expect(() => fromCsv('subor;rok\n')).toThrow('interpret'))
})
