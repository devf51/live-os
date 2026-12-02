import { expect, it, vi } from 'vitest'
import { retryUntil } from '../src/boot.js'

it('retries until fn succeeds', async () => {
  let n = 0
  const fn = vi.fn(async () => { if (++n < 3) throw new Error('down') })
  const onError = vi.fn()
  expect(await retryUntil(fn, { delayMs: 1, onError, stopped: () => false })).toBe(true)
  expect(fn).toHaveBeenCalledTimes(3)
  expect(onError).toHaveBeenCalledTimes(2)
})

it('returns false and stops calling fn once stopped', async () => {
  let stop = false
  const fn = vi.fn(async () => { stop = true; throw new Error('down') })
  expect(await retryUntil(fn, { delayMs: 1, onError: () => {}, stopped: () => stop })).toBe(false)
  expect(fn).toHaveBeenCalledTimes(1)
})
