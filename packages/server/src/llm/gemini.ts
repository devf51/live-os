import type { LlmClient, LlmResult } from './llm.js'
import { buildSystem } from './prompt.js'

export const FALLBACK_QUESTION = 'ขอโทษนะ ไม่แน่ใจว่าหมายถึงอะไร ช่วยบอกอีกทีได้ไหม?'

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object' as const, properties, required })
const name = { type: 'string', minLength: 1, maxLength: 100 }
const dt = { type: 'string', description: 'ISO 8601 datetime with +07:00 offset' }
const kind = { type: 'string', enum: ['income', 'expense'] }
// Hand-written (not z.toJSONSchema): zod's output drops required on preprocessed dates and inlines huge regexes.
// The server re-validates with actionSchema; test/gemini.test.ts guards against drift.
const action = {
  oneOf: [
    obj({ type: { const: 'add_transaction' }, kind, amountSatang: { type: 'integer', minimum: 1, description: 'baht x 100' }, category: { ...name, description: "exact name from the user's list" }, occurredAt: dt, note: { type: 'string', maxLength: 255 } },
      ['type', 'kind', 'amountSatang', 'category', 'occurredAt']),
    obj({ type: { const: 'add_event' }, title: name, kind: { type: 'string', enum: ['class', 'appointment'] }, startsAt: dt, endsAt: dt, repeatWeekly: { type: 'boolean' }, leadMinutes: { type: 'integer', minimum: 0, maximum: 10080 } },
      ['type', 'title', 'kind', 'startsAt']),
    obj({ type: { const: 'add_task' }, title: name, priority: { type: 'integer', enum: [1, 2, 3, 4], description: '1 highest, default 3' }, dueAt: dt }, ['type', 'title', 'priority']),
    obj({ type: { const: 'log_habit' }, name: { ...name, description: "exact name from the user's habits" }, day: { type: 'string', description: 'YYYY-MM-DD, omit for today' } }, ['type', 'name']),
    obj({ type: { const: 'add_category' }, name, kind }, ['type', 'name', 'kind']),
    obj({ type: { const: 'query_month' }, month: { type: 'string', description: 'YYYY-MM' } }, ['type', 'month']),
  ],
}
export const TOOL = {
  name: 'record',
  description: 'Return the parsed result: kind "actions" (with actions), "ask" (with question) or "chat" (with reply).',
  input_schema: obj({ kind: { type: 'string', enum: ['actions', 'ask', 'chat'] }, actions: { type: 'array', items: action, minItems: 1, maxItems: 20 }, question: { type: 'string' }, reply: { type: 'string' } }, ['kind']),
}

type Turn = { role: 'user' | 'assistant'; content: string }
/** History is context only: merge same-role neighbours, start with a user turn, DROP a dangling trailing user turn (never merge it into the current text), skip empty turns. */
export function toMessages(recent: { role: 'user' | 'bot'; text: string }[], text: string): Turn[] {
  const out: Turn[] = []
  for (const m of recent) {
    if (!m.text.trim()) continue // the API rejects empty content
    const role = m.role === 'bot' ? 'assistant' : 'user'
    const last = out.at(-1)
    if (last?.role === role) last.content += `\n${m.text}`
    else if (last || role === 'user') out.push({ role, content: m.text })
  }
  if (out.at(-1)?.role === 'user') out.pop()
  out.push({ role: 'user', content: text })
  return out
}

/** Gemini rejects this schema as "too many states" with bounds, and has no oneOf/const: send anyOf + single-value enum, no bounds. The server re-validates with actionSchema anyway. */
const BOUNDS = new Set(['minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems'])
export function toGeminiSchema(n: unknown): unknown {
  if (Array.isArray(n)) return n.map(toGeminiSchema)
  if (!n || typeof n !== 'object') return n
  return Object.fromEntries(Object.entries(n).filter(([k]) => !BOUNDS.has(k)).map(([k, v]) => (k === 'oneOf' ? ['anyOf', toGeminiSchema(v)] : k === 'const' ? ['enum', [v]] : [k, toGeminiSchema(v)])))
}

export class GeminiLlm implements LlmClient {
  private apiKey: string
  private model: string
  private timeoutMs: number
  private fetch: typeof fetch
  constructor(o: { apiKey: string; model?: string; timeoutMs?: number; fetch?: typeof fetch }) {
    this.apiKey = o.apiKey
    this.model = o.model || 'gemini-2.5-flash'
    this.timeoutMs = o.timeoutMs ?? 15_000
    this.fetch = o.fetch ?? fetch
  }

  // API errors propagate (with .status, never the key): handleMessage turns them into the apology + a sanitised log event. No retries, so a slow call is not billed twice.
  async interpret(input: Parameters<LlmClient['interpret']>[0]): Promise<LlmResult> {
    const res = await this.fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
      signal: AbortSignal.timeout(this.timeoutMs),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildSystem(input.nowIso, input.context) }] },
        contents: toMessages(input.recent, input.text).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        tools: [{ functionDeclarations: [{ name: TOOL.name, description: TOOL.description, parametersJsonSchema: toGeminiSchema(TOOL.input_schema) }] }],
        toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [TOOL.name] } },
      }),
    })
    if (!res.ok) throw Object.assign(new Error(`Gemini API ${res.status}`), { status: res.status })
    const cand = ((await res.json()) as { candidates?: { finishReason?: string; content?: { parts?: { functionCall?: { name?: string; args?: unknown } }[] } }[] })?.candidates?.[0]
    if (cand?.finishReason !== 'STOP') return { kind: 'ask', question: FALLBACK_QUESTION } // MAX_TOKENS/SAFETY/etc: output may be partial
    const parts = Array.isArray(cand.content?.parts) ? cand.content.parts : []
    const inp = parts.find((p) => p?.functionCall?.name === TOOL.name)?.functionCall?.args as { kind?: unknown } | null | undefined
    if (inp && typeof inp === 'object' && (inp.kind === 'actions' || inp.kind === 'ask' || inp.kind === 'chat')) return inp as LlmResult // handleMessage validates the rest
    return { kind: 'ask', question: FALLBACK_QUESTION }
  }
}
