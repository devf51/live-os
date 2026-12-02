import { buildApp } from './app.js'
import { AnthropicLlm } from './llm/anthropic.js'
import { createDb, migrate } from './db/client.js'
import { seedDefaultCategories } from './ledger/ledger.js'
import { WebPushSender } from './push/push.js'
import { startScheduler } from './reminders/scheduler.js'
import { retryUntil } from './boot.js'
import { isDbDown } from './health.js'

const { OWNER_PASSWORD_HASH, SESSION_SECRET, DATABASE_URL, PORT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env
if (!OWNER_PASSWORD_HASH || !SESSION_SECRET || !DATABASE_URL || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) {
  console.error('Missing env: OWNER_PASSWORD_HASH, SESSION_SECRET, DATABASE_URL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are required (npm run vapid -w packages/server generates the VAPID ones)')
  process.exit(1)
}

const db = createDb(DATABASE_URL)
let ready = false
let bootCode: 'db_unavailable' | 'migration_failed' = 'db_unavailable'
let closing = false

let sender: WebPushSender
try {
  sender = new WebPushSender({ publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY, subject: VAPID_SUBJECT })
} catch (e) {
  console.error(e instanceof Error ? e.message : 'Invalid VAPID configuration')
  process.exit(1)
}
const { ANTHROPIC_API_KEY, ANTHROPIC_MODEL } = process.env
const llm = ANTHROPIC_API_KEY ? new AnthropicLlm({ apiKey: ANTHROPIC_API_KEY, model: ANTHROPIC_MODEL }) : undefined
if (!llm) console.warn('ANTHROPIC_API_KEY is not set: POST /chat will answer 503 until it is configured')
const app = buildApp({
  llm,
  log: (event, detail) => console.warn(JSON.stringify({ event, ...detail })), // already sanitised in chat.ts; Fastify's own logger stays off
  db,
  sender,
  vapidPublicKey: VAPID_PUBLIC_KEY,
  ownerPasswordHash: OWNER_PASSWORD_HASH,
  sessionSecret: SESSION_SECRET,
  ready: () => ready,
  notReadyCode: () => bootCode,
})
await app.listen({ port: Number(PORT ?? 3000), host: '0.0.0.0' })
let scheduler: ReturnType<typeof startScheduler> | undefined
// listen first so /health can say "db down" instead of the whole server being unreachable
void retryUntil(async () => { await migrate(db); await seedDefaultCategories(db) }, {
  delayMs: 2000,
  onError: (e) => {
    // connection trouble vs. a migration/seed that fails against a reachable db: the page says which; the full message stays in this log
    bootCode = isDbDown(e) ? 'db_unavailable' : 'migration_failed'
    console.error(`db not ready (${bootCode}):`, e instanceof Error ? e.message : e)
  },
  stopped: () => closing,
}).then((ok) => {
  if (!ok || closing) return // migrate can finish after SIGTERM: do not start a scheduler on a closing pool
  ready = true
  scheduler = startScheduler({ db, sender, now: () => new Date() })
})
const shutdown = async () => {
  if (closing) return
  closing = true
  try {
    await scheduler?.stop() // let an in-flight tick finish its UPDATE before the pool closes
    await app.close()
    await db.destroy()
    process.exit(0)
  } catch (e) {
    console.error('shutdown failed:', e instanceof Error ? e.message : e)
    process.exit(1)
  }
}
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
