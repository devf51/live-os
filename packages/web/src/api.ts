export const UNAUTHORIZED_EVENT = 'live-os:unauthorized'
export const OUTAGE_EVENT = 'live-os:outage'
export const RECOVERED_EVENT = 'live-os:recovered'

export type OutageLayer = 'network' | 'db' | 'migration' | 'server'
export interface Outage { layer: OutageLayer; status?: number; ref?: string; at: string }
type Body = { error?: string; code?: string; ref?: string }

export class ApiError extends Error {
  constructor(public status: number, public body?: Body) {
    super(`HTTP ${status}`)
  }
}

/** Our server always answers with a JSON `code`; a 5xx without one came from a proxy or a dead upstream. */
export function classify(status: number, body?: Body): OutageLayer | null {
  if (status < 500) return null
  if (body?.code === 'db_unavailable') return 'db'
  if (body?.code === 'migration_failed') return 'migration'
  if (body?.code === 'server_error') return 'server'
  if (body?.code === 'llm_unconfigured') return null // POST /chat without ANTHROPIC_API_KEY: the caller shows body.error
  return 'network'
}

const raise = (o: Omit<Outage, 'at'>) =>
  window.dispatchEvent(new CustomEvent<Outage>(OUTAGE_EVENT, { detail: { ...o, at: new Date().toISOString() } }))

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  let res: Response
  try {
    res = await fetch(path, { ...init, headers, credentials: 'include' })
  } catch (e) {
    raise({ layer: 'network' })
    throw e
  }
  if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  if (!res.ok) {
    const body: Body | undefined = await res.json().catch(() => undefined)
    const layer = classify(res.status, body)
    if (layer) raise({ layer, status: res.status, ref: body?.ref })
    throw new ApiError(res.status, body)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}
