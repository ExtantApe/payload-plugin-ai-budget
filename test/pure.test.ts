import type { Config } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { aiBudgetPlugin, anthropicPrices, anthropicProvider, checkPrices, costOf } from '../src/index.js'
import { stateCollection, usageCollection } from '../src/collections.js'

// Pieces that need no database: price rules, how answers are read, start-up checks and the shape of what the plugin adds.
// Everything here is made up.
const table = (models: Record<string, object>) => ({ date: '2026-01-01', models }) as never
const manage = () => true
const caps = { month: 10, day: 2, jobs: { a: { run: 1, day: 1 }, b: {} } }
const plugin = (extra: Record<string, unknown> = {}) => aiBudgetPlugin({ caps, prices: anthropicPrices, provider: anthropicProvider, access: { manage }, onCreditsOut: async () => {}, ...extra } as never)
const run = (extra: Record<string, unknown> = {}, config: Config = {} as Config) => plugin(extra)(config) as Config

describe('costOf: how a call is priced (test audit 2026-12-20)', () => {
  const t = table({ 'm-1': { input: 1, output: 2 }, 'm-1-big': { input: 10, output: 20 }, full: { input: 1, output: 2, cacheWrite: 3, cacheRead: 0.5, batchFactor: 0.25, longContext: { over: 100, input: 5, output: 6 } } })

  it('uses the longest matching name for a dated model id', () => {
    expect(costOf({ model: 'm-1-big-20260101', inputTokens: 1, outputTokens: 1 }, t)).toEqual({ costMicros: 30, unknownModel: false })
    expect(costOf({ model: 'm-1-20260101', inputTokens: 1, outputTokens: 1 }, t)).toEqual({ costMicros: 3, unknownModel: false })
  })

  it('prices cache tokens at the input price when the table gives no cache price', () => {
    expect(costOf({ model: 'm-1', inputTokens: 0, outputTokens: 0, cacheWriteTokens: 4, cacheReadTokens: 6 }, t).costMicros).toBe(10)
  })

  it('uses a cache price when the table has one, and the batch factor only for a batch', () => {
    const u = { model: 'full', inputTokens: 10, outputTokens: 10, cacheWriteTokens: 10, cacheReadTokens: 10 }
    expect(costOf(u, t).costMicros).toBe(10 + 20 + 30 + 5)
    expect(costOf(u, t, { batch: true }).costMicros).toBe(17)
  })

  it('switches to the long-context price only above the line, counting cache tokens', () => {
    expect(costOf({ model: 'full', inputTokens: 100, outputTokens: 0 }, t).costMicros).toBe(100)
    expect(costOf({ model: 'full', inputTokens: 101, outputTokens: 0 }, t).costMicros).toBe(505)
    expect(costOf({ model: 'full', inputTokens: 50, outputTokens: 0, cacheReadTokens: 30, cacheWriteTokens: 21 }, t).costMicros).toBe(Math.ceil(50 * 5 + 21 * 3 + 30 * 0.5))
  })

  it('prices an unknown model at the dearest row, and says so', () => {
    expect(costOf({ model: 'nope', inputTokens: 1, outputTokens: 1 }, t)).toEqual({ costMicros: 30, unknownModel: true })
  })

  it('refuses a table with no models, and counts that are negative, missing or not numbers', () => {
    expect(() => costOf({ model: 'x', inputTokens: 1, outputTokens: 1 }, table({}))).toThrow(/no models/)
    for (const bad of [{ inputTokens: -1 }, { outputTokens: Infinity }, { outputTokens: NaN }, { cacheReadTokens: -1 }, { cacheWriteTokens: Infinity }, { inputTokens: '1' }]) {
      expect(() => costOf({ model: 'm-1', inputTokens: 1, outputTokens: 1, ...bad } as never, t)).toThrow(/finite/)
    }
    expect(() => costOf({ inputTokens: 1, outputTokens: 1 } as never, t)).toThrow(/finite/)
  })

  it('rounds up to a whole micro-dollar, and adds nothing for floating-point dust', () => {
    expect(costOf({ model: 'm-1', inputTokens: 1, outputTokens: 0 }, table({ 'm-1': { input: 0.1, output: 0 } })).costMicros).toBe(1)
    expect(costOf({ model: 'm-1', inputTokens: 3, outputTokens: 0 }, table({ 'm-1': { input: 0.1, output: 0 } })).costMicros).toBe(1)
    expect(costOf({ model: 'm-1', inputTokens: 0, outputTokens: 0 }, t).costMicros).toBe(0)
  })
})

describe('checkPrices: what a price table must hold', () => {
  it('accepts the shipped table', () => {
    expect(() => checkPrices(anthropicPrices)).not.toThrow()
  })
  it('wants a date and at least one model', () => {
    expect(() => checkPrices({ date: '', models: { a: { input: 1, output: 1 } } } as never)).toThrow(/dated price table/)
    expect(() => checkPrices(table({}))).toThrow(/dated price table/)
    expect(() => checkPrices(undefined as never)).toThrow(/dated price table/)
  })
  it('wants input and output prices that are numbers, 0 or more', () => {
    for (const p of [{ output: 1 }, { input: 1 }, { input: -1, output: 1 }, { input: 1, output: NaN }, { input: '1', output: 1 }]) expect(() => checkPrices(table({ m: p }))).toThrow(/"m" needs input and output/)
    expect(() => checkPrices(table({ m: { input: 0, output: 0 } }))).not.toThrow()
  })
  it('names the optional price that is wrong', () => {
    for (const k of ['cacheWrite', 'cacheRead', 'batchFactor']) expect(() => checkPrices(table({ m: { input: 1, output: 1, [k]: -1 } }))).toThrow(new RegExp(`"m".${k}`))
    expect(() => checkPrices(table({ m: { input: 1, output: 1, cacheRead: 0, batchFactor: 0 } }))).not.toThrow()
  })
  it('wants a long-context row with over, input and output', () => {
    for (const lc of [{ input: 1, output: 1 }, { over: 1, output: 1 }, { over: 1, input: 1 }, { over: -1, input: 1, output: 1 }]) expect(() => checkPrices(table({ m: { input: 1, output: 1, longContext: lc } }))).toThrow(/longContext/)
    expect(() => checkPrices(table({ m: { input: 1, output: 1, longContext: { over: 0, input: 1, output: 1 } } }))).not.toThrow()
  })
})

describe('anthropicProvider.usageOf: reading an answer by its shape', () => {
  const msg = { model: 'claude-x', usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 3, cache_read_input_tokens: 2 } }
  it('reads a message, with cache counts', () => {
    expect(anthropicProvider.usageOf(msg)).toEqual({ model: 'claude-x', inputTokens: 10, outputTokens: 5, cacheWriteTokens: 3, cacheReadTokens: 2 })
  })
  it('reads a batch result entry through its message', () => {
    expect(anthropicProvider.usageOf({ custom_id: 'a', result: { type: 'succeeded', message: msg } })).toMatchObject({ model: 'claude-x', inputTokens: 10 })
  })
  it('counts missing cache fields as 0, and bad cache counts as 0', () => {
    expect(anthropicProvider.usageOf({ model: 'm', usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: -4, cache_creation_input_tokens: 'x' } })).toMatchObject({ cacheWriteTokens: 0, cacheReadTokens: 0 })
  })
  it('gives nothing for an answer that carries no usage or no model, or lacks input or output counts', () => {
    for (const a of [null, undefined, 'text', 5, {}, { model: 'm' }, { usage: { input_tokens: 1, output_tokens: 1 } }, { model: 5, usage: { input_tokens: 1, output_tokens: 1 } }, { model: 'm', usage: { input_tokens: 1 } }, { model: 'm', usage: { output_tokens: 1 } }, { model: 'm', usage: { input_tokens: '1', output_tokens: 1 } }, { id: 'batch_1', processing_status: 'in_progress' }]) {
      expect(anthropicProvider.usageOf(a)).toBeNull()
    }
  })
  it('turns a negative or infinite token count into 0 rather than a negative cost', () => {
    expect(anthropicProvider.usageOf({ model: 'm', usage: { input_tokens: -5, output_tokens: Infinity } })).toMatchObject({ inputTokens: 0, outputTokens: 0 })
  })
})

describe('aiBudgetPlugin: start-up checks', () => {
  it('needs access.manage as a function', () => {
    expect(() => run({ access: {} })).toThrow(/access\.manage/)
    expect(() => run({ access: undefined })).toThrow(/access\.manage/)
    expect(() => run({ access: { manage: 'yes' } })).toThrow(/access\.manage/)
  })
  it('needs a provider with both functions', () => {
    for (const provider of [undefined, {}, { usageOf: () => null }, { isNoCredit: () => false }]) expect(() => run({ provider })).toThrow(/provider/)
  })
  it('needs caps that are numbers of dollars, 0 or more, with at least one job', () => {
    for (const c of [{ ...caps, month: -1 }, { ...caps, day: NaN }, { ...caps, month: '10' }]) expect(() => run({ caps: c })).toThrow(/caps\.month and caps\.day/)
    expect(() => run({ caps: { ...caps, jobs: {} } })).toThrow(/at least one job/)
    expect(() => run({ caps: { ...caps, jobs: undefined } })).toThrow(/at least one job/)
  })
  it('keeps a job’s run or day cap at or under the month cap, and not negative', () => {
    expect(() => run({ caps: { ...caps, jobs: { a: { run: 10.01 } } } })).toThrow(/caps\.jobs\["a"\]\.run/)
    expect(() => run({ caps: { ...caps, jobs: { a: { day: -1 } } } })).toThrow(/caps\.jobs\["a"\]\.day/)
    expect(() => run({ caps: { ...caps, jobs: { a: { run: 10, day: 10 } } } })).not.toThrow()
  })
  it('wants the probe job to be a listed job, not a prototype name', () => {
    expect(() => run({ probeJob: 'zzz' })).toThrow(/probeJob "zzz"/)
    expect(() => run({ probeJob: 'toString' })).toThrow(/probeJob "toString"/)
    expect(() => run({ probeJob: 'a' })).not.toThrow()
  })
  it('wants a sensible suggestion ceiling, and checks the price table', () => {
    expect(() => run({ maxSuggestionUSD: -1 })).toThrow(/maxSuggestionUSD/)
    expect(() => run({ maxSuggestionUSD: NaN })).toThrow(/maxSuggestionUSD/)
    expect(() => run({ prices: table({}) })).toThrow(/price table/)
  })
  it('warns when nobody would be told, and stays quiet when someone would', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    run({ onCreditsOut: undefined })
    expect(warn).toHaveBeenCalledTimes(1)
    run({ onCreditsOut: undefined, notify: ['u1'] })
    run()
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})

describe('aiBudgetPlugin: what it adds', () => {
  const base = () => ({ collections: [{ slug: 'users', fields: [] }], custom: { keep: 1 } }) as unknown as Config
  it('adds the ledger and the state after the site’s collections, and leaves its input alone', () => {
    const input = base()
    const out = run({}, input)
    expect(out.collections!.map((c) => c.slug)).toEqual(['users', 'ai-usage', 'ai-budget-state'])
    expect(input.collections).toHaveLength(1)
    expect((out.custom as Record<string, unknown>).keep).toBe(1)
    expect(run({}, {} as Config).collections!.map((c) => c.slug)).toEqual(['ai-usage', 'ai-budget-state'])
  })
  it('uses the site’s own slugs and admin group, and defaults them otherwise', () => {
    const out = run({ slugs: { usage: 'spend', state: 'spend-state' }, adminGroup: 'Money' })
    expect(out.collections!.map((c) => c.slug)).toEqual(['spend', 'spend-state'])
    expect(out.collections!.every((c) => c.admin?.group === 'Money')).toBe(true)
    expect(run().collections!.every((c) => c.admin?.group === 'AI Budget')).toBe(true)
    expect(run({ slugs: { usage: 'only-usage' } }).collections!.map((c) => c.slug)).toEqual(['only-usage', 'ai-budget-state'])
  })
  it('keeps the options on config.custom.aiBudget, with the suggestion ceiling defaulting to the monthly cap', () => {
    const o = (run().custom as { aiBudget: Record<string, unknown> }).aiBudget
    expect(o).toMatchObject({ usage: 'ai-usage', state: 'ai-budget-state', probeJob: undefined, notify: [], maxSuggestionUSD: 10 })
    expect((run({ maxSuggestionUSD: 0 }).custom as { aiBudget: Record<string, unknown> }).aiBudget.maxSuggestionUSD).toBe(0)
  })
  it('registers its notice kind after any the site already has', () => {
    const out = run({}, { custom: { notificationKinds: [{ owner: 'site', kinds: {} }] } } as unknown as Config)
    const kinds = (out.custom as { notificationKinds: { owner: string; kinds: Record<string, any> }[] }).notificationKinds // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(kinds.map((k) => k.owner)).toEqual(['site', 'ai-budget'])
    const k = kinds[1]!.kinds['ai-budget:credits-out']
    expect(k).toMatchObject({ priority: 'high', required: true })
    expect(k.text({ paused: 'translate' })).toContain('Paused: translate.')
  })
  it('writes the run-out email, and adds the auto-reload suggestion only when there is one', () => {
    const kinds = (run().custom as { notificationKinds: { kinds: Record<string, any> }[] }).notificationKinds // eslint-disable-line @typescript-eslint/no-explicit-any
    const email = kinds[0]!.kinds['ai-budget:credits-out'].email
    const plain = email({ paused: 'all jobs', lastMonth: '$4.00' })
    expect(plain.subject).toMatch(/paused/)
    expect(plain.text).toContain('Paused: all jobs.')
    expect(plain.text).toContain('Last month\'s AI spend, as a guide: $4.00.')
    expect(plain.text).not.toContain('third month')
    expect(email({ paused: 'x', lastMonth: '$1', suggest: '$20' }).text).toContain('A capped monthly auto-reload of $20 would cover it')
  })
})

describe('the collections', () => {
  const o = (manageAnswer: unknown) => ({ usage: 'u', state: 's', adminGroup: 'G', manage: async () => manageAnswer }) as never
  it('lets only an exact true read, and nobody write', async () => {
    for (const c of [usageCollection(o(true)), stateCollection(o(true))]) {
      expect(await (c.access!.read as never as (a: object) => Promise<boolean>)({})).toBe(true)
      for (const k of ['create', 'update', 'delete'] as const) expect(await (c.access![k] as never as () => boolean)()).toBe(false)
    }
    for (const bad of [false, 'yes', 1, { id: 1 }, undefined]) expect(await (usageCollection(o(bad)).access!.read as never as (a: object) => Promise<boolean>)({})).toBe(false)
  })
  it('has no timestamps on the ledger, and hides the state', () => {
    expect(usageCollection(o(true)).timestamps).toBe(false)
    expect(stateCollection(o(true)).admin?.hidden).toBe(true)
    expect(usageCollection(o(true)).indexes).toEqual([{ fields: ['job', 'at'] }, { fields: ['job', 'run'] }])
  })
})
