// Builds a throwaway database from supabase/migrations, so the checks always test the rules as they are in the repo.
// It runs inside Node (PGlite), with nothing to install. With TEST_DATABASE_URL set, as on GitHub, it uses that
// Postgres server instead. It never connects to the real Supabase project. What goes in it is build-database.js, which the
// demo page uses too.
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import pg from 'pg'
import { buildDatabase } from './build-database.js'

export { callAs, TODAY } from './build-database.js'

const here = (p) => new URL(p, import.meta.url)
const MIGRATIONS = here('../../supabase/migrations/')

// `options` are buildDatabase's: emailSafety and without2026.
export async function openDatabase(options = {}) {
  const url = process.env.TEST_DATABASE_URL
  let db
  if (url) {
    const name = `rules_${process.pid}_${Date.now()}`
    const admin = new pg.Client(url)
    await admin.connect()
    await admin.query(`create database ${name}`)
    const at = new URL(url)
    at.pathname = `/${name}`
    const connect = async () => { const c = new pg.Client(at.href); await c.connect(); return c }
    const client = await connect()
    db = {
      exec: (sql) => client.query(sql),
      query: (sql, args) => client.query(sql, args),
      connect,
      close: async () => { await client.end(); await admin.query(`drop database ${name} with (force)`); await admin.end() },
    }
  } else {
    const lite = await PGlite.create({ extensions: { pgcrypto } })
    db = { exec: (sql) => lite.exec(sql), query: (sql, args) => lite.query(sql, args), connect: null, close: () => lite.close() }
  }

  return buildDatabase(db, {
    stubs: readFileSync(here('./supabase-stubs.sql'), 'utf8'),
    migrations: readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).map((f) => [f, readFileSync(new URL(f, MIGRATIONS), 'utf8')]),
    ...options,
  })
}
