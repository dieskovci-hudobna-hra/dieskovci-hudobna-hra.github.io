import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { fuzzystrmatch } from '@electric-sql/pglite/contrib/fuzzystrmatch'
import { beforeAll, describe, expect, it } from 'vitest'

const db = new PGlite({ extensions: { fuzzystrmatch } })

beforeAll(async () => {
  for (const path of ['./stub.sql', '../migrations/0001_letokruhy.sql']) {
    await db.exec(readFileSync(new URL(path, import.meta.url), 'utf8'))
  }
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
    ['Hello', 'Help!', false],
    ['Vodka', 'Voda', false],
    ['...', 'Voda', false],
  ])('názov %s / %s: %s', async (guess, truth, expected) => {
    expect(await value('select private.title_matches($1, $2)', guess, truth)).toBe(expected)
  })
})
