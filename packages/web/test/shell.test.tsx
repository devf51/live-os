// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/App'
import { Settings } from '../src/pages/Settings'
import { needsIosInstall } from '../src/push'
import * as push from '../src/push'

vi.mock('../src/push', async (orig) => ({ ...(await orig<typeof push>()), enablePush: vi.fn(async () => 'ok' as const) }))

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status })
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/chat/messages')) return json(200, [])
    return json(200, { ok: true })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36'

it('needsIosInstall', () => {
  expect(needsIosInstall(IPHONE, false)).toBe(true)
  expect(needsIosInstall(ANDROID, false)).toBe(false)
  expect(needsIosInstall(IPHONE, true)).toBe(false)
})

it('shows chat with only a settings button, no login', async () => {
  render(<App />)
  expect(await screen.findByRole('log', { name: 'บทสนทนา' })).toBeTruthy()
  expect(screen.queryByLabelText('รหัสผ่าน')).toBeNull()
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(screen.getByRole('button', { name: 'ตั้งค่า' })).toBeTruthy()
})

it('settings button calls enablePush', async () => {
  render(<Settings />)
  await userEvent.click(screen.getByRole('button', { name: 'เปิดการแจ้งเตือน' }))
  await waitFor(() => expect(push.enablePush).toHaveBeenCalled())
  expect(await screen.findByText('เปิดการแจ้งเตือนแล้ว')).toBeTruthy()
})

it('server unreachable shows the outage overlay with retry, not endless loading', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
  render(<App />)
  expect(await screen.findByText('ต่อเซิร์ฟเวอร์ไม่ได้')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'ลองใหม่เดี๋ยวนี้' })).toBeTruthy()
})
