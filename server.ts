import { Plugin } from "@opencode/plugin"
import type { Context } from "@opencode/plugin"
import { fetchFreeUsage } from "./free"
import { QuotaRpc } from "./rpc"
import { formatQuotaText } from "./shared"
import type { FreeUsage, Meter, QuotaResult } from "./shared"

const USAGE_URL = "https://opencode.ai/inference/go/v1/usage"
const CACHE_TTL_MS = 20_000
// Clients poll every 60s (gui/init.js and tui.tsx); keeping this above the poll interval lets a poll reuse the
// previous free scan instead of loading every session transcript again. Refresh bypasses it.
const FREE_CACHE_TTL_MS = 65_000
const REQUEST_TIMEOUT_MS = 15_000

let cache: { at: number; value: QuotaResult } | undefined
let freeCache: { at: number; value: FreeUsage } | undefined

function empty(error: string): QuotaResult {
  return {
    connected: false,
    plan: "OpenCode Go",
    error,
    fetchedAt: Date.now(),
    meters: null,
    free: null,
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

async function fetchQuota(ctx: Context, signal?: AbortSignal): Promise<QuotaResult> {
  if (signal?.aborted) return empty("Consulta de uso cancelada.")

  const connection = await ctx.integration.connection.active("opencode-go")
  if (!connection) {
    return empty("Nenhuma conta OpenCode Go conectada. Use /connect e selecione OpenCode.")
  }
  if (signal?.aborted) return empty("Consulta de uso cancelada.")

  const credential = await ctx.integration.connection.resolve(connection)
  if (!credential) return empty("Credencial do OpenCode Go indisponível.")
  if (credential.type !== "key") {
    return empty("A credencial do OpenCode Go não é uma API key. Conecte novamente usando uma chave.")
  }
  if (signal?.aborted) return empty("Consulta de uso cancelada.")

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  else signal?.addEventListener("abort", abort, { once: true })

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
      return empty(`Não foi possível consultar o uso: ${detail}`)
    }

    if (!body?.usage) return empty("Resposta inesperada do endpoint de uso do OpenCode Go.")

    return {
      connected: true,
      plan: "OpenCode Go",
      error: "",
      fetchedAt: Date.now(),
      meters: {
        rolling: parseMeter(body.usage.rolling),
        weekly: parseMeter(body.usage.weekly),
        monthly: parseMeter(body.usage.monthly),
      },
      free: null,
    }
  } catch (error) {
    if (signal?.aborted) return empty("Consulta de uso cancelada.")
    if (controller.signal.aborted) return empty("Tempo esgotado ao consultar o uso do OpenCode Go.")
    return empty(`Falha ao consultar o uso: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", abort)
  }
}

async function getFreeUsage(ctx: Context, force: boolean, signal?: AbortSignal): Promise<FreeUsage | null> {
  if (!force && freeCache && Date.now() - freeCache.at < FREE_CACHE_TTL_MS) return freeCache.value
  const free = await fetchFreeUsage(ctx, signal)
  if (signal?.aborted) return null
  if (free !== null) freeCache = { at: Date.now(), value: free }
  return free
}

async function fetchUsage(ctx: Context, force: boolean, signal?: AbortSignal): Promise<QuotaResult> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value
  if (signal?.aborted) return empty("Consulta de uso cancelada.")

  const [quota, free] = await Promise.all([fetchQuota(ctx, signal), getFreeUsage(ctx, force, signal)])
  const value: QuotaResult = { ...quota, free }
  if (!signal?.aborted) cache = { at: Date.now(), value }
  return value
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
