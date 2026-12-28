import { readdirSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { fuzzystrmatch } from '@electric-sql/pglite/contrib/fuzzystrmatch'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** Čistá databáza so všetkými migráciami v poradí, v akom sa spúšťajú v Supabase. */
export async function createDatabase() {
  const db = new PGlite({ extensions: { fuzzystrmatch } })
  await db.exec(read('./stub.sql'))
  for (const file of readdirSync(new URL('../migrations', import.meta.url)).sort()) {
    await db.exec(read(`../migrations/${file}`))
  }
  return db
}
