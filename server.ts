import { Plugin } from "@opencode/plugin"
import type { Context } from "@opencode/plugin"
import { QuotaRpc } from "./rpc"
import { formatQuotaText } from "./shared"
import type { FreeUsage, Meter, QuotaResult } from "./shared"

const USAGE_URL = "https://opencode.ai/inference/go/v1/usage"
const CACHE_TTL_MS = 20_000
const REQUEST_TIMEOUT_MS = 15_000
const FREE_MODEL_PROVIDER = "opencode"
const MAX_FREE_SESSIONS = 50

let cache: { at: number; value: QuotaResult } | undefined

function empty(error: string, free: FreeUsage | null = null): QuotaResult {
  return {
    connected: false,
    plan: "OpenCode Go",
    error,
    fetchedAt: Date.now(),
    meters: null,
    free,
  }
}

function parseMeter(input: unknown): Meter {
  const value = (input ?? {}) as { percent?: unknown; status?: unknown; resetsAt?: unknown }
  const percent = typeof value.percent === "number" ? value.percent : 0
  const status = typeof value.status === "string" ? value.status : "unknown"

  let resetsAt: number | null = null
  if (typeof value.resetsAt === "number" && Number.isFinite(value.resetsAt)) {
    resetsAt = value.resetsAt
  } else if (typeof value.resetsAt === "string") {
    const parsed = Date.parse(value.resetsAt)
    if (Number.isFinite(parsed)) resetsAt = parsed
  }

  return {
    percent: Math.max(0, Math.min(100, percent)),
    status,
    resetsAt,
  }
}

function isFreeModelId(id: string): boolean {
  return id === "big-pickle" || id.endsWith("-free")
}

function nextUtcResetAt(now: number): number {
  const date = new Date(now)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
}

async function resolveFreeModels(ctx: Context): Promise<Set<string> | null> {
  try {
    const result = (await ctx.model.list()) as unknown
    const models = Array.isArray(result)
      ? result
      : result && typeof result === "object" && Array.isArray((result as { data?: unknown }).data)
        ? ((result as { data: unknown[] }).data as unknown[])
        : []
    const ids = new Set<string>()
    for (const item of models) {
      if (!item || typeof item !== "object") continue
      const model = item as {
        id?: unknown
        providerID?: unknown
        cost?: unknown
      }
      if (model.providerID !== FREE_MODEL_PROVIDER || typeof model.id !== "string") continue
      const costs = Array.isArray(model.cost) ? model.cost : model.cost ? [model.cost] : []
      const free =
        costs.length > 0
          ? costs.every((cost) => {
              if (!cost || typeof cost !== "object") return false
              const entry = cost as { input?: unknown; output?: unknown }
              return entry.input === 0 && entry.output === 0
            })
          : isFreeModelId(model.id)
      if (free) ids.add(model.id)
    }
    return ids.size > 0 ? ids : null
  } catch {
    return null
  }
}

async function fetchFreeUsage(ctx: Context, signal?: AbortSignal): Promise<FreeUsage | null> {
  try {
    const now = Date.now()
    const resetAt = nextUtcResetAt(now)
    const start = resetAt - 86_400_000
    const freeModels = await resolveFreeModels(ctx)

    let requestsToday = 0
    let limitReached = false
    let lastLimitAt: number | null = null
    let scanned = 0
    let cursor: string | undefined

    for (let pageIndex = 0; pageIndex < 5 && scanned < MAX_FREE_SESSIONS && !signal?.aborted; pageIndex++) {
      const page = (await ctx.session.list({
        limit: 100,
        order: "desc",
        ...(cursor ? { cursor } : {}),
      })) as unknown
      const items =
        page && typeof page === "object" && Array.isArray((page as { data?: unknown }).data)
          ? ((page as { data: unknown[] }).data as unknown[])
          : Array.isArray(page)
            ? page
            : []

      let reachedOlder = false
      for (const item of items) {
        if (signal?.aborted || scanned >= MAX_FREE_SESSIONS) break
        if (!item || typeof item !== "object") continue
        const session = item as {
          id?: unknown
          time?: { created?: unknown; updated?: unknown }
        }
        const updated =
          typeof session.time?.updated === "number"
            ? session.time.updated
            : typeof session.time?.created === "number"
              ? session.time.created
              : 0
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
        const list = Array.isArray(messages)
          ? messages
          : messages && typeof messages === "object" && Array.isArray((messages as { data?: unknown }).data)
            ? ((messages as { data: unknown[] }).data as unknown[])
            : []

        for (const raw of list) {
          if (!raw || typeof raw !== "object") continue
          const message = raw as {
            type?: unknown
            model?: { id?: unknown; providerID?: unknown }
            time?: { created?: unknown }
            error?: { type?: unknown }
          }
          if (message.type !== "assistant") continue
          const created = typeof message.time?.created === "number" ? message.time.created : 0
          if (created < start) continue
          const model = message.model
          const isFree =
            model?.providerID === FREE_MODEL_PROVIDER &&
            typeof model.id === "string" &&
            (freeModels ? freeModels.has(model.id) : isFreeModelId(model.id))
          if (!isFree) continue
          if (message.error?.type === "provider.free-limit") {
            limitReached = true
            if (lastLimitAt === null || created > lastLimitAt) lastLimitAt = created
          } else {
            requestsToday++
          }
        }
      }

      if (reachedOlder) break
      const next = page && typeof page === "object"
        ? ((page as { cursor?: { next?: unknown } }).cursor?.next)
        : undefined
      if (typeof next !== "string" || next === "") break
      cursor = next
    }

    return { requestsToday, resetAt, limitReached, lastLimitAt }
  } catch {
    return null
  }
}

async function fetchUsage(ctx: Context, force: boolean, signal?: AbortSignal): Promise<QuotaResult> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value

  const free = await fetchFreeUsage(ctx, signal)

  const connection = await ctx.integration.connection.active("opencode-go")
  if (!connection) {
    return empty("Nenhuma conta OpenCode Go conectada. Use /connect e selecione OpenCode.", free)
  }

  const credential = await ctx.integration.connection.resolve(connection)
  if (!credential) return empty("Credencial do OpenCode Go indisponível.", free)
  if (credential.type !== "key") {
    return empty("A credencial do OpenCode Go não é uma API key. Conecte novamente usando uma chave.", free)
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  const abort = () => controller.abort()
  signal?.addEventListener("abort", abort, { once: true })

  try {
    const response = await fetch(USAGE_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${credential.key}`,
        Accept: "application/json",
        "User-Agent": "opencode-go-usage/1.0",
      },
      signal: controller.signal,
    })

    const body = (await response.json().catch(() => undefined)) as
      | {
          usage?: {
            rolling?: unknown
            weekly?: unknown
            monthly?: unknown
          }
          error?: { message?: string }
          message?: string
        }
      | undefined

    if (!response.ok) {
      const detail = body?.error?.message ?? body?.message ?? `HTTP ${response.status}`
      return empty(`Não foi possível consultar o uso: ${detail}`, free)
    }

    if (!body?.usage) return empty("Resposta inesperada do endpoint de uso do OpenCode Go.", free)

    const value: QuotaResult = {
      connected: true,
      plan: "OpenCode Go",
      error: "",
      fetchedAt: Date.now(),
      meters: {
        rolling: parseMeter(body.usage.rolling),
        weekly: parseMeter(body.usage.weekly),
        monthly: parseMeter(body.usage.monthly),
      },
      free,
    }
    cache = { at: value.fetchedAt, value }
    return value
  } catch (error) {
    if (signal?.aborted) return empty("Consulta de uso cancelada.", free)
    if (controller.signal.aborted) return empty("Tempo esgotado ao consultar o uso do OpenCode Go.", free)
    return empty(`Falha ao consultar o uso: ${error instanceof Error ? error.message : String(error)}`, free)
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", abort)
  }
}

export default Plugin.define({
  id: "go-usage",
  async setup(ctx) {
    await ctx.rpc.register(QuotaRpc, {
      get: async (input, context) => {
        const refresh = (input as { refresh?: boolean }).refresh === true
        return fetchUsage(ctx, refresh, context.signal)
      },
    })

    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "quota",
        description: "OpenCode Go plan usage and limits",
      })
      editor.add({
        name: "get",
        description:
          "Read the current OpenCode Go usage for the 5-hour, weekly and monthly limits, including reset times, and today's local free-model usage.",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        options: { namespace: "quota", codemode: true },
        execute: async () => {
          const result = await fetchUsage(ctx, true)
          return { content: formatQuotaText(result) }
        },
      })
    })
  },
})
