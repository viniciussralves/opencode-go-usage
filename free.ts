import type { Context } from "@opencode/plugin"
import type { FreeUsage } from "./shared"

export const FREE_MODEL_PROVIDER = "opencode"
export const MAX_FREE_SESSIONS = 50
const MAX_FREE_PAGES = 5
const SESSION_PAGE_SIZE = 100
const FREE_LIMIT_ERROR_TYPES = new Set(["provider.free-limit", "provider.go-active"])

export function isFreeModelId(id: string): boolean {
  return id === "big-pickle" || id.endsWith("-free")
}

export function nextUtcResetAt(now: number): number {
  const date = new Date(now)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
}

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

function isPromotionFree(promotion: unknown, now: number): boolean {
  if (!promotion || typeof promotion !== "object") return false
  const entry = promotion as { factor?: unknown; until?: unknown }
  if (entry.factor !== 0) return false
  if (typeof entry.until !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.until)) return false
  return utcDay(now) < entry.until
}

function extractList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (value && typeof value === "object" && Array.isArray((value as { data?: unknown }).data)) {
    return (value as { data: unknown[] }).data
  }
  return []
}

export function selectFreeModelIds(result: unknown, now = Date.now()): Set<string> {
  const ids = new Set<string>()
  for (const item of extractList(result)) {
    if (!item || typeof item !== "object") continue
    const model = item as {
      id?: unknown
      providerID?: unknown
      cost?: unknown
      experimental?: { promotion?: unknown }
    }
    if (model.providerID !== FREE_MODEL_PROVIDER || typeof model.id !== "string") continue
    const costs = Array.isArray(model.cost) ? model.cost : model.cost ? [model.cost] : []
    const zeroCost =
      costs.length > 0 &&
      costs.every((cost) => {
        if (!cost || typeof cost !== "object") return false
        const entry = cost as { input?: unknown; output?: unknown }
        return entry.input === 0 && entry.output === 0
      })
    const promotion = model.experimental && typeof model.experimental === "object" ? model.experimental.promotion : undefined
    const free = zeroCost || isPromotionFree(promotion, now) || isFreeModelId(model.id)
    if (free) ids.add(model.id)
  }
  return ids
}

async function resolveFreeModels(ctx: Context, now: number): Promise<Set<string>> {
  try {
    return selectFreeModelIds(await ctx.model.list(), now)
  } catch {
    return new Set()
  }
}

export interface FreeMessageOptions {
  start: number
  minCreated?: number
  freeModels: ReadonlySet<string>
}

export interface FreeMessageCounts {
  requests: number
  limitReached: boolean
  lastLimitAt: number | null
}

export function countFreeMessages(messages: unknown, options: FreeMessageOptions): FreeMessageCounts {
  const minCreated = options.minCreated ?? 0
  let requests = 0
  let limitReached = false
  let lastLimitAt: number | null = null

  for (const raw of extractList(messages)) {
    if (!raw || typeof raw !== "object") continue
    const message = raw as {
      type?: unknown
      model?: { id?: unknown; providerID?: unknown }
      time?: { created?: unknown }
      error?: { type?: unknown }
    }
    if (message.type !== "assistant") continue
    const rawCreated = message.time?.created
    const created = typeof rawCreated === "number" && Number.isFinite(rawCreated) ? rawCreated : 0
    if (created < options.start || created < minCreated) continue
    const model = message.model
    const id = model?.id
    const isFree =
      model?.providerID === FREE_MODEL_PROVIDER &&
      typeof id === "string" &&
      (options.freeModels.has(id) || isFreeModelId(id))
    if (!isFree) continue
    const errorType = typeof message.error?.type === "string" ? message.error.type : null
    if (errorType !== null && FREE_LIMIT_ERROR_TYPES.has(errorType)) {
      limitReached = true
      if (lastLimitAt === null || created > lastLimitAt) lastLimitAt = created
    } else {
      requests++
    }
  }

  return { requests, limitReached, lastLimitAt }
}

export async function fetchFreeUsage(
  ctx: Context,
  signal?: AbortSignal,
  now = Date.now()
): Promise<FreeUsage | null> {
  try {
    if (signal?.aborted) return null
    const resetAt = nextUtcResetAt(now)
    const start = resetAt - 86_400_000
    const freeModels = await resolveFreeModels(ctx, now)
    if (signal?.aborted) return null

    let requestsToday = 0
    let limitReached = false
    let lastLimitAt: number | null = null
    let scanned = 0
    let cursor: string | undefined

    for (let pageIndex = 0; pageIndex < MAX_FREE_PAGES && scanned < MAX_FREE_SESSIONS; pageIndex++) {
      if (signal?.aborted) return null
      const page = await ctx.session.list({
        limit: SESSION_PAGE_SIZE,
        order: "desc",
        ...(cursor ? { cursor } : {}),
      })
      const items = extractList(page)
      let reachedOlder = false

      for (const item of items) {
        if (signal?.aborted) return null
        if (scanned >= MAX_FREE_SESSIONS) break
        if (!item || typeof item !== "object") continue
        const session = item as {
          id?: unknown
          fork?: unknown
          time?: { created?: unknown; updated?: unknown }
        }
        const rawUpdated = session.time?.updated ?? session.time?.created
        const updated = typeof rawUpdated === "number" && Number.isFinite(rawUpdated) ? rawUpdated : 0
        if (updated < start) {
          reachedOlder = true
          continue
        }
        if (typeof session.id !== "string" || session.id === "") continue
        scanned++

        let messages: unknown
        try {
          messages = await ctx.session.context({ sessionID: session.id })
        } catch {
          continue
        }
        if (signal?.aborted) return null

        // Forked sessions copy the parent's messages with their original timestamps; skip that copied history.
        const rawForkCreated = session.fork ? session.time?.created : undefined
        const minCreated =
          typeof rawForkCreated === "number" && Number.isFinite(rawForkCreated) ? rawForkCreated : 0
        const counts = countFreeMessages(messages, { start, minCreated, freeModels })
        requestsToday += counts.requests
        if (counts.limitReached) {
          limitReached = true
          if (counts.lastLimitAt !== null && (lastLimitAt === null || counts.lastLimitAt > lastLimitAt)) {
            lastLimitAt = counts.lastLimitAt
          }
        }
      }

      if (reachedOlder) break
      const next = page && typeof page === "object" ? (page as { cursor?: { next?: unknown } }).cursor?.next : undefined
      if (typeof next !== "string" || next === "") break
      cursor = next
    }

    if (signal?.aborted) return null
    return { requestsToday, resetAt, limitReached, lastLimitAt }
  } catch {
    return null
  }
}
