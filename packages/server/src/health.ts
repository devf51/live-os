import type { FastifyInstance } from 'fastify'
import { sql } from 'kysely'
import type { AppDeps } from './app.js'

const DB_DOWN = new Set([
  'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'PROTOCOL_CONNECTION_LOST', 'ER_ACCESS_DENIED_ERROR', 'POOL_CLOSED',
  'ECONNRESET', 'EHOSTUNREACH', 'EAI_AGAIN', 'EPIPE', 'ER_CON_COUNT_ERROR', 'ER_SERVER_SHUTDOWN', 'PROTOCOL_SEQUENCE_TIMEOUT',
])

export function isDbDown(err: unknown): boolean {
  const e = err as { code?: unknown; fatal?: unknown } | null
  // mysql2 marks a connection-level failure with fatal:true even for codes not listed above
  return e?.fatal === true || (typeof e?.code === 'string' && DB_DOWN.has(e.code))
}

const STUCK_MS = 10_000 // a probe still unanswered after this long no longer blocks a new one

export function registerHealth(app: FastifyInstance, deps: Pick<AppDeps, 'db' | 'ready' | 'notReadyCode'>): void {
  // One probe at a time: a db that accepts connections but never answers must not get a new pooled
  // connection per poll (each open tab polls), or the pool fills and every route hangs.
  let probeStartedAt = 0
  let probing = false
  app.get('/health', async (_req, reply) => {
    if (deps.ready?.() === false) return reply.code(503).send({ code: deps.notReadyCode?.() ?? 'db_unavailable' })
    if (probing && Date.now() - probeStartedAt < STUCK_MS) return reply.code(503).send({ code: 'db_unavailable' })
    probing = true
    probeStartedAt = Date.now()
    const probe = sql`select 1`.execute(deps.db)
    probe.then(() => { probing = false }, () => { probing = false })
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        probe,
        new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('health timeout'), { code: 'ETIMEDOUT' })), 2000) }),
      ])
      return { ok: true }
    } catch {
      return reply.code(503).send({ code: 'db_unavailable' })
    } finally {
      clearTimeout(timer)
    }
  })
}
