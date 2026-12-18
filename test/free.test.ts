import assert from "node:assert/strict"
import { test } from "node:test"
import {
  countFreeMessages,
  fetchFreeUsage,
  isFreeModelId,
  MAX_FREE_SESSIONS,
  nextUtcResetAt,
  selectFreeModelIds,
} from "../free.ts"

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0)
const START = Date.UTC(2026, 11, 18, 0, 0, 0)

function assistant(modelID: string, providerID: string, created: number, errorType?: string) {
  return {
    type: "assistant",
    model: { id: modelID, providerID },
    time: { created },
    ...(errorType ? { error: { type: errorType } } : {}),
  }
}

function makeCtx(options: {
  models?: unknown
  modelList?: () => Promise<unknown>
  sessions?: Array<{ id: string; fork?: unknown; time?: { created?: number; updated?: number } }>
  contexts?: Record<string, unknown>
  list?: (input: unknown) => Promise<unknown>
  onContext?: (sessionID: string) => void
}) {
  const calls = { modelList: 0, sessionList: 0, context: [] as string[] }
  const ctx = {
    model: {
      list: async () => {
        calls.modelList++
        if (options.modelList) return options.modelList()
        return options.models ?? { data: [] }
      },
    },
    session: {
      list: async (input: unknown) => {
        calls.sessionList++
        if (options.list) return options.list(input)
        return { data: options.sessions ?? [], cursor: {} }
      },
      context: async ({ sessionID }: { sessionID: string }) => {
        calls.context.push(sessionID)
        options.onContext?.(sessionID)
        const value = options.contexts?.[sessionID]
        if (value instanceof Error) throw value
        return value ?? { data: [] }
      },
    },
  }
  return { ctx: ctx as never, calls }
}

test("isFreeModelId recognizes -free models and big-pickle", () => {
  assert.equal(isFreeModelId("deepseek-v4.1-flash-free"), true)
  assert.equal(isFreeModelId("big-pickle"), true)
  assert.equal(isFreeModelId("deepseek-v4.1-flash"), false)
})

test("nextUtcResetAt returns the next UTC midnight, including year rollover", () => {
  assert.equal(nextUtcResetAt(NOW), Date.UTC(2026, 11, 19, 0, 0, 0))
  assert.equal(nextUtcResetAt(Date.UTC(2026, 11, 31, 23, 59, 59)), Date.UTC(2027, 0, 1, 0, 0, 0))
})

test("selectFreeModelIds detects zero-cost, heuristic and active promotion models for provider opencode", () => {
  const ids = selectFreeModelIds(
    {
      data: [
        { id: "free-a", providerID: "opencode", cost: [{ input: 0, output: 0 }] },
        { id: "paid", providerID: "opencode", cost: [{ input: 1, output: 2 }] },
        { id: "deepseek-x-free", providerID: "opencode", cost: [{ input: 1, output: 2 }] },
        { id: "free-go", providerID: "opencode-go", cost: [{ input: 0, output: 0 }] },
        {
          id: "promo-active",
          providerID: "opencode",
          cost: [{ input: 1, output: 1 }],
          experimental: { promotion: { factor: 0, until: "2026-12-19" } },
        },
        {
          id: "promo-expired",
          providerID: "opencode",
          cost: [{ input: 1, output: 1 }],
          experimental: { promotion: { factor: 0, until: "2026-12-18" } },
        },
      ],
    },
    NOW
  )
  assert.deepEqual([...ids].sort(), ["deepseek-x-free", "free-a", "promo-active"])
})

test("selectFreeModelIds also accepts a plain array and ignores invalid entries", () => {
  const ids = selectFreeModelIds(
    [null, 1, { id: "free-array", providerID: "opencode", cost: [{ input: 0, output: 0 }] }],
    NOW
  )
  assert.deepEqual([...ids], ["free-array"])
})

test("countFreeMessages counts assistant free calls, treats limit refusals separately and skips old/other messages", () => {
  const counts = countFreeMessages(
    {
      data: [
        assistant("deepseek-v4.1-flash-free", "opencode", START + 100),
        assistant("big-pickle", "opencode", START + 200),
        assistant("custom-free", "opencode", START + 300),
        assistant("deepseek-v4.1-flash-free", "opencode-go", START + 350),
        assistant("paid", "opencode", START + 360),
        { type: "user", model: { id: "deepseek-v4.1-flash-free", providerID: "opencode" }, time: { created: START + 370 } },
        assistant("deepseek-v4.1-flash-free", "opencode", START - 1),
        assistant("deepseek-v4.1-flash-free", "opencode", START + 400, "provider.free-limit"),
        assistant("deepseek-v4.1-flash-free", "opencode", START + 500, "provider.go-active"),
        assistant("deepseek-v4.1-flash-free", "opencode", START + 600, "aborted"),
      ],
    },
    { start: START, freeModels: new Set(["custom-free"]) }
  )
  assert.deepEqual(counts, { requests: 4, limitReached: true, lastLimitAt: START + 500 })
})

test("countFreeMessages skips messages created before minCreated (copied fork history)", () => {
  const counts = countFreeMessages(
    [
      assistant("deepseek-v4.1-flash-free", "opencode", START + 100),
      assistant("deepseek-v4.1-flash-free", "opencode", START + 200, "provider.free-limit"),
      assistant("deepseek-v4.1-flash-free", "opencode", START + 900),
    ],
    { start: START, minCreated: START + 500, freeModels: new Set() }
  )
  assert.deepEqual(counts, { requests: 1, limitReached: false, lastLimitAt: null })
})

test("fetchFreeUsage aggregates sessions, detects both free-limit error types and stops at older sessions", async () => {
  const { ctx, calls } = makeCtx({
    sessions: [
      { id: "s1", time: { created: START + 1, updated: START + 1000 } },
      { id: "s2", time: { created: START + 1, updated: START + 500 } },
      { id: "s3", time: { created: START - 100, updated: START - 1 } },
    ],
    contexts: {
      s1: {
        data: [
          assistant("deepseek-v4.1-flash-free", "opencode", START + 10),
          assistant("deepseek-v4.1-flash-free", "opencode", START + 20),
          assistant("deepseek-v4.1-flash-free", "opencode", START + 30, "provider.free-limit"),
        ],
      },
      s2: {
        data: [
          assistant("deepseek-v4.1-flash-free", "opencode", START + 40, "provider.go-active"),
          assistant("deepseek-v4.1-flash-free", "opencode", START + 50, "aborted"),
          assistant("deepseek-v4.1-flash", "opencode-go", START + 60),
        ],
      },
      s3: { data: [assistant("deepseek-v4.1-flash-free", "opencode", START + 70)] },
    },
  })

  const result = await fetchFreeUsage(ctx, undefined, NOW)
  assert.deepEqual(result, {
    requestsToday: 3,
    resetAt: Date.UTC(2026, 11, 19, 0, 0, 0),
    limitReached: true,
    lastLimitAt: START + 40,
  })
  assert.deepEqual(calls.context, ["s1", "s2"])
})

test("fetchFreeUsage skips copied messages in forked sessions but counts new ones", async () => {
  const { ctx } = makeCtx({
    sessions: [
      { id: "forked", fork: { sessionID: "parent" }, time: { created: START + 500, updated: START + 900 } },
      { id: "normal", time: { created: START + 1, updated: START + 400 } },
    ],
    contexts: {
      forked: {
        data: [
          assistant("deepseek-v4.1-flash-free", "opencode", START + 100),
          assistant("deepseek-v4.1-flash-free", "opencode", START + 200, "provider.free-limit"),
          assistant("deepseek-v4.1-flash-free", "opencode", START + 600),
        ],
      },
      normal: { data: [assistant("deepseek-v4.1-flash-free", "opencode", START + 300)] },
    },
  })

  const result = await fetchFreeUsage(ctx, undefined, NOW)
  assert.deepEqual(result, {
    requestsToday: 2,
    resetAt: Date.UTC(2026, 11, 19, 0, 0, 0),
    limitReached: false,
    lastLimitAt: null,
  })
})

test("fetchFreeUsage follows pagination cursors", async () => {
  const pages = [
    {
      data: [{ id: "s1", time: { created: START + 1, updated: START + 300 } }],
      cursor: { next: "page-2" },
    },
    {
      data: [{ id: "s2", time: { created: START + 1, updated: START + 200 } }],
      cursor: {},
    },
  ]
  const inputs: unknown[] = []
  const { ctx } = makeCtx({
    list: async (input) => {
      inputs.push(input)
      return pages.shift()
    },
    contexts: {
      s1: { data: [assistant("deepseek-v4.1-flash-free", "opencode", START + 10)] },
      s2: { data: [assistant("deepseek-v4.1-flash-free", "opencode", START + 20)] },
    },
  })

  const result = await fetchFreeUsage(ctx, undefined, NOW)
  assert.equal(result?.requestsToday, 2)
  assert.equal(inputs.length, 2)
  assert.deepEqual(inputs[0], { limit: 100, order: "desc" })
  assert.deepEqual(inputs[1], { limit: 100, order: "desc", cursor: "page-2" })
})

test("fetchFreeUsage falls back to the free model heuristic when the model list fails", async () => {
  const { ctx } = makeCtx({
    modelList: async () => {
      throw new Error("model list unavailable")
    },
    sessions: [{ id: "s1", time: { created: START + 1, updated: START + 300 } }],
    contexts: {
      s1: {
        data: [
          assistant("deepseek-v4.1-flash-free", "opencode", START + 10),
          assistant("custom-zero", "opencode", START + 20),
        ],
      },
    },
  })

  const result = await fetchFreeUsage(ctx, undefined, NOW)
  assert.equal(result?.requestsToday, 1)
})

test("fetchFreeUsage uses zero-cost models from the catalog", async () => {
  const { ctx } = makeCtx({
    models: {
      data: [{ id: "custom-zero", providerID: "opencode", cost: [{ input: 0, output: 0 }] }],
    },
    sessions: [{ id: "s1", time: { created: START + 1, updated: START + 300 } }],
    contexts: {
      s1: {
        data: [
          assistant("custom-zero", "opencode", START + 10),
          assistant("paid", "opencode", START + 20),
        ],
      },
    },
  })

  const result = await fetchFreeUsage(ctx, undefined, NOW)
  assert.equal(result?.requestsToday, 1)
})

test("fetchFreeUsage returns null when aborted before or during the scan", async () => {
  const preAborted = new AbortController()
  preAborted.abort()
  const first = makeCtx({ sessions: [] })
  assert.equal(await fetchFreeUsage(first.ctx, preAborted.signal, NOW), null)
  assert.equal(first.calls.modelList, 0)

  const midScan = new AbortController()
  const second = makeCtx({
    sessions: [{ id: "s1", time: { created: START + 1, updated: START + 300 } }],
    onContext: () => midScan.abort(),
    contexts: { s1: { data: [assistant("deepseek-v4.1-flash-free", "opencode", START + 10)] } },
  })
  assert.equal(await fetchFreeUsage(second.ctx, midScan.signal, NOW), null)
  assert.deepEqual(second.calls.context, ["s1"])
})

test("fetchFreeUsage caps the number of scanned sessions", async () => {
  const sessions = Array.from({ length: MAX_FREE_SESSIONS + 5 }, (_, index) => ({
    id: `s${index}`,
    time: { created: START + 1, updated: START + 1000 - index },
  }))
  const contexts: Record<string, unknown> = {}
  for (const session of sessions) {
    contexts[session.id] = { data: [assistant("deepseek-v4.1-flash-free", "opencode", START + 10)] }
  }
  const { ctx, calls } = makeCtx({ sessions, contexts })

  const result = await fetchFreeUsage(ctx, undefined, NOW)
  assert.equal(result?.requestsToday, MAX_FREE_SESSIONS)
  assert.equal(calls.context.length, MAX_FREE_SESSIONS)
})
