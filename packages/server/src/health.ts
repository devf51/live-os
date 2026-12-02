import type { FastifyInstance } from 'fastify'
import { sql } from 'kysely'
import type { AppDeps } from './app.js'

const DB_DOWN = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'PROTOCOL_CONNECTION_LOST', 'ER_ACCESS_DENIED_ERROR', 'POOL_CLOSED'])

export function isDbDown(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && DB_DOWN.has(code)
}

export function registerHealth(app: FastifyInstance, deps: Pick<AppDeps, 'db' | 'ready'>): void {
  app.get('/health', async (_req, reply) => {
    if (deps.ready?.() === false) return reply.code(503).send({ code: 'db_unavailable' })
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        sql`select 1`.execute(deps.db),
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
