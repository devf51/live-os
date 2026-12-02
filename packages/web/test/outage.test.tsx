// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { api, ApiError, classify, OUTAGE_EVENT, type Outage } from '../src/api'

const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status })
afterEach(() => vi.unstubAllGlobals())

it('classify', () => {
  expect(classify(401, { error: 'unauthorized' })).toBeNull()
  expect(classify(400)).toBeNull()
  expect(classify(404)).toBeNull()
  expect(classify(503, { code: 'db_unavailable' })).toBe('db')
  expect(classify(500, { code: 'server_error', ref: 'ab12' })).toBe('server')
  expect(classify(502)).toBe('network')
  expect(classify(504)).toBe('network')
  expect(classify(500)).toBe('network')
  expect(classify(503, { error: 'ยังไม่ได้ตั้งค่า' })).toBeNull()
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
  vi.stubGlobal('fetch', vi.fn(async () => json(503, { error: 'ยังไม่ได้ตั้งค่า' })))
  const c = capture()
  const e = (await api('/chat').catch((x) => x)) as ApiError
  c.off()
  expect(e).toBeInstanceOf(ApiError)
  expect(e.status).toBe(503)
  expect(e.body.error).toBe('ยังไม่ได้ตั้งค่า')
  expect(c.seen).toHaveLength(0)
})
