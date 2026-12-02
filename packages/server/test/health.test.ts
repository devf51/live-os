import { describe, expect, it } from 'vitest'
import { Kysely, MysqlAdapter, MysqlIntrospector, MysqlQueryCompiler } from 'kysely'
import type { Schema } from '../src/db/schema.js'
import { buildApp } from '../src/app.js'
import { createDb } from '../src/db/client.js'
import { signSession } from '../src/auth/auth.js'
import { testPush } from './helpers/push.js'
import { testDb } from './helpers/testDb.js'

const SECRET = 'test-secret-test-secret'
const cookies = { session: signSession(SECRET, new Date()) }
// port 1 refuses connections: a real ECONNREFUSED without needing MySQL
const deadDb = () => createDb('mysql://root@127.0.0.1:1/none')
const mk = (extra: { ready?: () => boolean } = {}) =>
  buildApp({ db: deadDb(), ownerPasswordHash: 'x', sessionSecret: SECRET, ...testPush, ...extra })
const boom = (err: unknown) => {
  const app = mk()
  app.get('/boom', async () => { throw err })
  return app
}

describe('/health', () => {
  it('503 db_unavailable without a cookie when the db is down', async () => {
    const r = await mk().inject({ url: '/health' })
    expect(r.statusCode).toBe(503)
    expect(r.json()).toEqual({ code: 'db_unavailable' })
  })
  it.skipIf(!process.env.TEST_DATABASE_URL)('200 when the db is up', async () => {
    const app = buildApp({ db: await testDb(), ownerPasswordHash: 'x', sessionSecret: SECRET, ...testPush })
    const r = await app.inject({ url: '/health' })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual({ ok: true })
  })
})

describe('error handler', () => {
  it('db connection error -> 503 db_unavailable', async () => {
    const r = await boom(Object.assign(new Error('secret-host'), { code: 'ECONNREFUSED' })).inject({ url: '/boom', cookies })
    expect(r.statusCode).toBe(503)
    expect(r.json()).toEqual({ code: 'db_unavailable' })
  })
  it.each([
    ['ECONNRESET', { code: 'ECONNRESET' }],
    ['ER_SERVER_SHUTDOWN', { code: 'ER_SERVER_SHUTDOWN' }],
    ['a fatal mysql2 error', { fatal: true }],
  ])('%s (mysql restarted mid-use) -> 503 db_unavailable', async (_n, props) => {
    const r = await boom(Object.assign(new Error('x'), props)).inject({ url: '/boom', cookies })
    expect(r.statusCode).toBe(503)
    expect(r.json()).toEqual({ code: 'db_unavailable' })
  })
  it('other error -> 500 server_error with ref and no raw message', async () => {
    const r = await boom(new Error('secret-host')).inject({ url: '/boom', cookies })
    expect(r.statusCode).toBe(500)
    expect(r.json().code).toBe('server_error')
    expect(typeof r.json().ref).toBe('string')
    expect(r.body).not.toContain('secret-host')
  })
  it('4xx errors keep their status', async () => {
    const r = await boom(Object.assign(new Error('bad'), { statusCode: 400 })).inject({ url: '/boom', cookies })
    expect(r.statusCode).toBe(400)
  })
})

describe('ready gate, boot failure kind', () => {
  it('says migration_failed (not db_unavailable) when the db is reachable but setup failed', async () => {
    const app = buildApp({ db: deadDb(), ownerPasswordHash: 'x', sessionSecret: SECRET, ...testPush, ready: () => false, notReadyCode: () => 'migration_failed' })
    for (const req of [{ url: '/health' }, { url: '/chat/messages', cookies }]) {
      const r = await app.inject(req)
      expect(r.statusCode).toBe(503)
      expect(r.json()).toEqual({ code: 'migration_failed' })
    }
  })
})

describe('ready gate', () => {
  it('503 on routes and /health until ready', async () => {
    const app = mk({ ready: () => false })
    const a = await app.inject({ url: '/chat/messages', cookies })
    expect(a.statusCode).toBe(503)
    expect(a.json()).toEqual({ code: 'db_unavailable' })
    expect((await app.inject({ url: '/health' })).statusCode).toBe(503)
  })
})

describe('/health against a db that accepts the connection but never answers', () => {
  it('503s every time but sends only one probe at a time, so polling cannot fill the pool', async () => {
    let probes = 0
    const conn = { executeQuery: () => { probes++; return new Promise(() => {}) }, streamQuery: () => { throw new Error('unused') } }
    const driver = {
      init: async () => {}, acquireConnection: async () => conn, releaseConnection: async () => {}, destroy: async () => {},
      beginTransaction: async () => {}, commitTransaction: async () => {}, rollbackTransaction: async () => {},
    }
    const db = new Kysely<Schema>({
      dialect: {
        createAdapter: () => new MysqlAdapter(), createDriver: () => driver as never,
        createIntrospector: (d) => new MysqlIntrospector(d), createQueryCompiler: () => new MysqlQueryCompiler(),
      },
    })
    const app = buildApp({ db, ownerPasswordHash: 'x', sessionSecret: SECRET, ...testPush })
    for (let i = 0; i < 3; i++) {
      const r = await app.inject({ url: '/health' })
      expect(r.statusCode).toBe(503)
      expect(r.json()).toEqual({ code: 'db_unavailable' })
    }
    expect(probes).toBe(1)
  })
})
