// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/App'
import { api, ApiError, classify, OUTAGE_EVENT, type Outage } from '../src/api'

const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status })
beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false })))
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('classify', () => {
  expect(classify(401, { error: 'unauthorized' })).toBeNull()
  expect(classify(400)).toBeNull()
  expect(classify(404)).toBeNull()
  expect(classify(503, { code: 'db_unavailable' })).toBe('db')
  expect(classify(500, { code: 'server_error', ref: 'ab12' })).toBe('server')
  expect(classify(502)).toBe('network')
  expect(classify(504)).toBe('network')
  expect(classify(500)).toBe('network')
  expect(classify(503, { code: 'llm_unconfigured', error: 'ยังไม่ได้ตั้งค่า' })).toBeNull()
  // Fastify's own answer while closing has an `error` field too but is a real outage
  expect(classify(503, { error: 'Service Unavailable' })).toBe('network')
})

function capture() {
  const seen: Outage[] = []
  const h = (e: Event) => seen.push((e as CustomEvent<Outage>).detail)
  window.addEventListener(OUTAGE_EVENT, h)
  return { seen, off: () => window.removeEventListener(OUTAGE_EVENT, h) }
}

it('fetch reject -> network outage event, error still thrown', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  const c = capture()
  await expect(api('/x')).rejects.toBeInstanceOf(TypeError)
  c.off()
  expect(c.seen).toHaveLength(1)
  expect(c.seen[0].layer).toBe('network')
})

it('db 503 -> db outage with status; ApiError still thrown', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json(503, { code: 'db_unavailable' })))
  const c = capture()
  await expect(api('/x')).rejects.toBeInstanceOf(ApiError)
  c.off()
  expect(c.seen[0]).toMatchObject({ layer: 'db', status: 503 })
})

it('LLM-not-configured 503 passes through with no outage event', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json(503, { code: 'llm_unconfigured', error: 'ยังไม่ได้ตั้งค่า' })))
  const c = capture()
  const e = (await api('/chat').catch((x) => x)) as ApiError
  c.off()
  expect(e).toBeInstanceOf(ApiError)
  expect(e.status).toBe(503)
  expect(e.body?.error).toBe('ยังไม่ได้ตั้งค่า')
  expect(c.seen).toHaveLength(0)
})

// ---- overlay in <App/> ----
type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>
const mock = (h: Handler) => { const f = vi.fn(async (url: string, init?: RequestInit) => h(url, init)); vi.stubGlobal('fetch', f); return f }
const healthCalls = (f: ReturnType<typeof mock>) => f.mock.calls.filter((c) => c[0] === '/health').length
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

it('startup fetch failure shows the network overlay', async () => {
  mock(() => { throw new TypeError('Failed to fetch') })
  render(<App />)
  expect(await screen.findByText('ต่อเซิร์ฟเวอร์ไม่ได้')).toBeTruthy()
})

it('db 503 mid-use shows the db overlay', async () => {
  mock((u) => u.startsWith('/chat/messages') ? json(503, { code: 'db_unavailable' }) : json(200, { ok: true }))
  render(<App />)
  expect(await screen.findByText(/ฐานข้อมูลต่อไม่ได้/)).toBeTruthy()
})

it('server_error shows ref, never polls /health, dismiss button closes it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const f = mock((u) => u.startsWith('/chat/messages') ? json(500, { code: 'server_error', ref: 'ab12cd34' }) : json(200, { ok: true }))
  render(<App />)
  expect(await screen.findByText(/ref ab12cd34/)).toBeTruthy()
  await tick(40_000)
  expect(healthCalls(f)).toBe(0)
  await userEvent.click(screen.getByRole('button', { name: 'กลับไปใช้ต่อ' }))
  expect(screen.queryByText(/ref ab12cd34/)).toBeNull()
})

it('polls /health with backoff 5s, 10s and closes itself once it answers 200', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  let down = true
  let healthStatus = 503
  const f = mock((u) => {
    if (u === '/health') return healthStatus === 200 ? json(200, { ok: true }) : json(503, { code: 'db_unavailable' })
    if (down) throw new TypeError('Failed to fetch')
    return u.startsWith('/chat/messages') ? json(200, []) : json(200, { ok: true })
  })
  render(<App />)
  await screen.findByText('ต่อเซิร์ฟเวอร์ไม่ได้')
  await tick(5000)
  expect(healthCalls(f)).toBe(1)
  expect(screen.getByText(/ฐานข้อมูลต่อไม่ได้/)).toBeTruthy() // layer follows what /health says
  await tick(5000)
  expect(healthCalls(f)).toBe(1) // next poll is 10s away
  await tick(5000)
  expect(healthCalls(f)).toBe(2)
  down = false
  healthStatus = 200
  await tick(20_000)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(await screen.findByRole('log', { name: 'บทสนทนา' })).toBeTruthy()
})

it('concurrent failures keep one overlay and do not restart the countdown', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const f = mock((u) => u === '/health' ? json(503, { code: 'db_unavailable' }) : (() => { throw new TypeError('x') })())
  render(<App />)
  await screen.findByText('ต่อเซิร์ฟเวอร์ไม่ได้')
  await tick(3000)
  await act(async () => { await api('/other').catch(() => {}) }) // second failure while the overlay is up
  await tick(2000)
  expect(healthCalls(f)).toBe(1) // 5s after the FIRST failure
})

it('keeps the typed message through an outage', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  let down = false
  mock((u, init) => {
    if (u === '/health') return json(200, { ok: true })
    if (down) throw new TypeError('Failed to fetch')
    if (u === '/chat' && init?.method === 'POST') { down = true; throw new TypeError('Failed to fetch') }
    return u.startsWith('/chat/messages') ? json(200, []) : json(200, { ok: true })
  })
  render(<App />)
  const box = await screen.findByPlaceholderText('พิมพ์เล่าให้ฟังได้เลย…')
  await userEvent.type(box, 'กินข้าว 50')
  await userEvent.click(screen.getByRole('button', { name: 'ส่ง' }))
  await screen.findByText('ต่อเซิร์ฟเวอร์ไม่ได้')
  down = false
  await tick(5000)
  expect(screen.queryByRole('button', { name: 'ลองใหม่เดี๋ยวนี้' })).toBeNull()
  expect((await screen.findByPlaceholderText('พิมพ์เล่าให้ฟังได้เลย…') as HTMLTextAreaElement).value).toBe('กินข้าว 50')
})

it('Chat reloads its messages once the outage clears (it was left on its error screen before)', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  let dbUp = false
  mock((u) => {
    if (u === '/health') return dbUp ? json(200, { ok: true }) : json(503, { code: 'db_unavailable' })
    if (u.startsWith('/chat/messages')) return dbUp ? json(200, []) : json(503, { code: 'db_unavailable' })
    return json(200, { ok: true })
  })
  render(<App />)
  await screen.findByText(/ฐานข้อมูลต่อไม่ได้/)
  dbUp = true
  await tick(5000)
  expect(await screen.findByRole('log', { name: 'บทสนทนา' })).toBeTruthy()
  expect(screen.queryByText(/โหลดข้อมูลไม่ได้/)).toBeNull()
})

it('a /health poll that hangs is aborted and the countdown restarts', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const f = mock((u, init) => {
    if (u !== '/health') throw new TypeError('x')
    return new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('timeout', 'TimeoutError'))))
  })
  render(<App />)
  await screen.findByText('ต่อเซิร์ฟเวอร์ไม่ได้')
  await tick(5000)
  expect(healthCalls(f)).toBe(1)
  await tick(5000) // the hung poll times out here
  await tick(10_000) // next poll after the 10s backoff
  expect(healthCalls(f)).toBe(2)
})
