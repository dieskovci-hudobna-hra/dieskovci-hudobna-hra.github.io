import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { createDatabase } from './database.ts'

let db: PGlite

beforeAll(async () => {
  db = await createDatabase()
})

const value = async (query: string, ...args: unknown[]) =>
  Object.values((await db.query<Record<string, unknown>>(query, args)).rows[0]!)[0]

describe('uznanie interpreta a názvu', () => {
  it.each([
    ['muller', 'Richard Müller', true],
    ['Richard Muler', 'Richard Müller', true],
    ['elan', 'Elán', true],
    ['Beatles', 'The Beatles', true],
    ['simon and garfunkel', 'Simon & Garfunkel', true],
    ['Eminem', 'Eminem feat. Rihanna', true],
    ['britny spirs', 'Britney Spears', true],
    ['koldplay', 'Coldplay', true],
    ['Aha', 'a-ha', true],
    ['rolling stouns', 'The Rolling Stones', true],
    ['ed sheran', 'Ed Sheeran', true],
    ['guns n roses', "Guns N' Roses", true],
    ['Eagles', 'The Beatles', false],
    ['ABBA', 'a-ha', false],
    ['Queen', 'Prince', false],
    ['', 'Queen', false],
    [null, 'Queen', false],
  ])('interpret %s / %s: %s', async (guess, truth, expected) => {
    expect(await value('select private.artist_matches($1, $2)', guess, truth)).toBe(expected)
  })

  it.each([
    ['voda co ma drzi nad vodou', 'Voda, čo ma drží nad vodou', true],
    ['Satisfaction', "(I Can't Get No) Satisfaction", true],
    ['i cant get no satisfaction', "(I Can't Get No) Satisfaction", true],
    ['Bohemian rapsody', 'Bohemian Rhapsody - Remastered 2011', true],
    ['baby one more time', '...Baby One More Time', true],
    ['bejby one more tajm', '...Baby One More Time', true],
    ['living on a prayer', "Livin' on a Prayer", true],
    ['beleive', 'Believe', true],
    ['hey ya', 'Hey Ya!', true],
    ['Dancing Queen', 'Killer Queen', false],
    ['Hello', 'Help!', false],
    ['Vodka', 'Voda', false],
    ['...', 'Voda', false],
  ])('názov %s / %s: %s', async (guess, truth, expected) => {
    expect(await value('select private.title_matches($1, $2)', guess, truth)).toBe(expected)
  })
})
