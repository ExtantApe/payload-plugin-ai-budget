import type { AiProvider } from './types.js'

// A status is a number, or a string made only of digits ('402'). Anything else has no status.
const statusOf = (v: unknown): number | undefined => (typeof v === 'number' ? v : typeof v === 'string' && /^[0-9]+$/.test(v) ? Number(v) : undefined)

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)

/**
 * Anthropic's Messages API answers, and batch result entries, read by shape (`usage` and `model`), so no SDK is needed.
 * A batch create or a stream object has no usage yet: record the results with `recordUsage` when they arrive.
 * Running out of credit is read from the HTTP status (`status` or `statusCode`) and the error type in the response body, never from the message alone:
 * a 402, a 4xx whose type is `billing_error`, or a 400 `invalid_request_error` whose message says the credit balance is too low.
 * Everything else (a 5xx, a network error, no readable status, a thrown value that isn't an object) is an ordinary error.
 */
export const anthropicProvider: AiProvider = {
  name: 'anthropic',
  usageOf: (answer) => {
    // A batch result entry carries its message inside: { result: { type: 'succeeded', message } }.
    const entry = answer as { result?: { message?: unknown } } | null
    const a = (entry && typeof entry === 'object' && entry.result?.message ? entry.result.message : answer) as { model?: unknown; usage?: Record<string, unknown> } | null
    if (!a || typeof a !== 'object' || !a.usage || typeof a.model !== 'string') return null
    // Counts that aren't there aren't zero: an answer without input and output counts is unpriced.
    if (typeof a.usage.input_tokens !== 'number' || typeof a.usage.output_tokens !== 'number') return null
    return {
      model: a.model,
      inputTokens: num(a.usage.input_tokens),
      outputTokens: num(a.usage.output_tokens),
      cacheWriteTokens: num(a.usage.cache_creation_input_tokens),
      cacheReadTokens: num(a.usage.cache_read_input_tokens),
    }
  },
  isNoCredit: (error) => {
    if (!error || typeof error !== 'object') return false
    // The provider's SDK puts the status on `status`, the AI SDK's APICallError on `statusCode`.
    // The response body, { type: 'error', error: { type, message } }, is on `error` or, in the AI SDK, on `data`.
    type Body = { error?: { type?: unknown; message?: unknown } | null; type?: unknown; message?: unknown } | null
    const e = error as { status?: unknown; statusCode?: unknown; error?: Body; data?: Body }
    const status = statusOf(e.status) ?? statusOf(e.statusCode)
    // A number, or a string of digits such as '402', counts as a status. `status` is used when it reads as one,
    // otherwise `statusCode` is read, so { status: 'payment', statusCode: 402 } reads as a 402. Any number from 400 up
    // to 499 passes the range check below, including NaN and a fraction such as 403.5, and then needs a 402 or a
    // billing body to count. That errs safe: an odd number can pause. A string that isn't only digits ('402x',
    // ' 402', '-402') is no status. No status means the provider never answered. A 5xx is the provider's own
    // trouble, whatever it says about billing.
    if (typeof status !== 'number' || status < 400 || status > 499) return false
    if (status === 402) return true
    const body = e.error && typeof e.error === 'object' ? e.error : e.data && typeof e.data === 'object' ? e.data : null
    const inner = body?.error && typeof body.error === 'object' ? body.error : body
    if (inner?.type === 'billing_error') return true
    // Prepaid credits used up: a 400 invalid_request_error. The message only narrows it, and only the body's message counts.
    return status === 400 && inner?.type === 'invalid_request_error' && typeof inner.message === 'string' && /credit balance is too low/i.test(inner.message)
  },
}
