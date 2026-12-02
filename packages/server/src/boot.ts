/** Runs fn until it succeeds (true) or stopped() turns true (false). */
export async function retryUntil(
  fn: () => Promise<void>,
  o: { delayMs: number; onError: (e: unknown) => void; stopped: () => boolean },
): Promise<boolean> {
  while (!o.stopped()) {
    try { await fn(); return true } catch (e) { o.onError(e) }
    await new Promise((r) => setTimeout(r, o.delayMs))
  }
  return false
}
