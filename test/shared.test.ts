import assert from "node:assert/strict"
import { test } from "node:test"
import {
  formatFreeUsage,
  formatQuotaText,
  formatReset,
  formatSubscription,
  worstPercent,
} from "../shared.ts"
import type { FreeUsage, QuotaResult } from "../shared.ts"

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0)

function free(overrides: Partial<FreeUsage> = {}): FreeUsage {
  return {
    requestsToday: 2,
    resetAt: NOW + 3_600_000,
    limitReached: false,
    lastLimitAt: null,
    ...overrides,
  }
}

function quota(overrides: Partial<QuotaResult> = {}): QuotaResult {
  return {
    connected: true,
    plan: "OpenCode Go",
    error: "",
    fetchedAt: NOW,
    meters: {
      rolling: { percent: 30, status: "ok", resetsAt: NOW + 7_200_000 },
      weekly: { percent: 50, status: "ok", resetsAt: NOW + 86_400_000 },
      monthly: { percent: 20, status: "ok", resetsAt: NOW + 10 * 86_400_000 },
    },
    free: free(),
    ...overrides,
  }
}

test("formatFreeUsage formats normal, singular and limit-reached states", () => {
  assert.equal(
    formatFreeUsage(free(), NOW),
    "Free (hoje): 2 chamadas · reseta em 1h"
  )
  assert.equal(
    formatFreeUsage(free({ requestsToday: 1 }), NOW),
    "Free (hoje): 1 chamada · reseta em 1h"
  )
  assert.equal(
    formatFreeUsage(free({ requestsToday: 3, limitReached: true }), NOW),
    "Free (hoje): 3 chamadas · limite diário atingido · reseta em 1h"
  )
  assert.equal(formatFreeUsage(null, NOW), null)
  assert.equal(formatFreeUsage(undefined, NOW), null)
})

test("formatQuotaText keeps the free section when connected without meters", () => {
  const text = formatQuotaText(
    quota({ meters: null, error: "falha temporária", free: free({ resetAt: Date.now() + 86_400_000 }) })
  )
  assert.match(text, /OpenCode Go: sem dados/)
  assert.match(text, /falha temporária/)
  assert.match(text, /Free \(hoje\): 2 chamadas · reseta em /)
})

test("formatQuotaText includes the free section when disconnected and omits it when absent", () => {
  const disconnected = formatQuotaText(
    quota({ connected: false, meters: null, error: "sem conta", free: free({ resetAt: Date.now() + 86_400_000 }) })
  )
  assert.match(disconnected, /não conectado/)
  assert.match(disconnected, /Free \(hoje\): 2 chamadas/)

  const withoutFree = formatQuotaText(quota({ free: null }))
  assert.doesNotMatch(withoutFree, /Free \(hoje\)/)
  assert.match(withoutFree, /5 horas/)
  assert.match(withoutFree, /Semana/)
  assert.match(withoutFree, /Mês/)
  assert.match(withoutFree, /Assinatura:/)
})

test("formatQuotaText handles loading", () => {
  assert.equal(formatQuotaText(undefined), "OpenCode Go: carregando…")
})

test("formatReset and formatSubscription keep their edge-case behavior", () => {
  assert.equal(formatReset(null, NOW), "sem data de reset")
  assert.equal(formatReset(NOW, NOW), "agora")
  assert.equal(formatReset(NOW + 90_000, NOW), "em 2 min")
  assert.equal(formatReset(NOW + 3_600_000, NOW), "em 1h")
  assert.equal(formatReset(NOW + 90_000_000, NOW), "em 1d 1h")
  assert.match(formatSubscription(null, NOW), /sem data de vencimento/)
  assert.match(formatSubscription(NOW - 1000, NOW), /venceu em/)
  assert.match(formatSubscription(NOW + 86_400_000, NOW), /vence em .*em 1d/)
})

test("worstPercent picks the highest meter", () => {
  assert.equal(worstPercent(undefined), 0)
  assert.equal(worstPercent(quota()), 50)
  assert.equal(
    worstPercent(
      quota({
        meters: {
          rolling: { percent: 150, status: "ok", resetsAt: null },
          weekly: { percent: 10, status: "ok", resetsAt: null },
          monthly: { percent: -5, status: "ok", resetsAt: null },
        },
      })
    ),
    150
  )
})
