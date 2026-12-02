import Fastify, { type FastifyInstance } from 'fastify'
import cookie from '@fastify/cookie'
import type { Kysely } from 'kysely'
import type { Schema } from './db/schema.js'
import { authRoutes } from './auth/routes.js'
import { registerPushRoutes } from './push/routes.js'
import { registerChatRoutes } from './chat/routes.js'
import type { LlmClient } from './llm/llm.js'
import type { PushSender } from './push/push.js'
import { randomUUID } from 'node:crypto'
import { isDbDown, registerHealth } from './health.js'

export interface AppDeps {
  db: Kysely<Schema>
  ownerPasswordHash: string
  sessionSecret: string
  llm?: LlmClient
  log?: (event: string, detail: Record<string, unknown>) => void // chat log sink (details are pre-sanitised); default: Fastify logger
  sender: PushSender
  vapidPublicKey: string
  now?: () => Date
  notReadyCode?: () => 'db_unavailable' | 'migration_failed' // why we are not ready (default db_unavailable)
  ready?: () => boolean // false while the db is still being migrated: every route but /health answers 503
  secureCookie?: boolean // default: true unless NODE_ENV=test
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify()
  app.register(cookie)
  // The auth hook sits on the root instance, so any route registered anywhere
  // (later tasks: just `app.register(...)` here) is protected, 404s included.
  authRoutes(app, deps, deps.now ?? (() => new Date()), deps.secureCookie ?? process.env.NODE_ENV !== 'test')
  app.addHook('onRequest', async (req, reply) => {
    if (deps.ready?.() === false && req.url.split('?')[0] !== '/health') return reply.code(503).send({ code: deps.notReadyCode?.() ?? 'db_unavailable' })
  })
  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err.statusCode && err.statusCode < 500) return reply.send(err)
    if (isDbDown(err)) return reply.code(503).send({ code: 'db_unavailable' })
    const ref = randomUUID().slice(0, 8)
    console.error(`server_error ref=${ref}`, err)
    return reply.code(500).send({ code: 'server_error', ref })
  })
  registerHealth(app, deps)
  registerPushRoutes(app, deps)
  registerChatRoutes(app, deps)
  return app
}
