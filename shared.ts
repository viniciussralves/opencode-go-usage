export interface Meter {
  percent: number
  status: string
  resetsAt: number | null
}

export interface Meters {
  rolling: Meter
  weekly: Meter
  monthly: Meter
}

export interface FreeUsage {
  requestsToday: number
  resetAt: number
  limitReached: boolean
  lastLimitAt: number | null
}

export interface QuotaResult {
  connected: boolean
  plan: string
  error: string
  fetchedAt: number
  meters: Meters | null
  free: FreeUsage | null
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

export function formatPercent(value: number): string {
  return `${Math.round(clampPercent(value))}%`
}

export function formatReset(resetsAt: number | null, now = Date.now()): string {
  if (resetsAt === null || !Number.isFinite(resetsAt)) return "sem data de reset"
  const diff = resetsAt - now
  if (diff <= 0) return "agora"
  const minutes = Math.ceil(diff / 60_000)
  if (minutes < 60) return `em ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    const rest = minutes % 60
    return rest > 0 ? `em ${hours}h ${rest}min` : `em ${hours}h`
  }
  const days = Math.floor(hours / 24)
  const restHours = hours % 24
  return restHours > 0 ? `em ${days}d ${restHours}h` : `em ${days}d`
}

export function meterBar(percent: number, width = 20): string {
  const filled = Math.round((clampPercent(percent) / 100) * width)
  return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled))
}

export function statusLabel(status: string): string {
  switch (status) {
    case "ok":
      return "ok"
    case "rate-limited":
      return "limite atingido"
    default:
      return status || "desconhecido"
  }
}

export function worstPercent(result: QuotaResult | undefined): number {
  if (!result?.meters) return 0
  return Math.max(result.meters.rolling.percent, result.meters.weekly.percent, result.meters.monthly.percent)
}

function meterLine(label: string, meter: Meter): string {
  return `${label.padEnd(8)} ${meterBar(meter.percent)} ${formatPercent(meter.percent)} · ${statusLabel(meter.status)} · reseta ${formatReset(meter.resetsAt)}`
}

export function formatSubscription(resetsAt: number | null, now = Date.now()): string {
  if (resetsAt === null || !Number.isFinite(resetsAt)) return "sem data de vencimento"
  const date = new Date(resetsAt).toLocaleDateString("pt-BR")
  if (resetsAt - now <= 0) return `venceu em ${date}`
  return `vence em ${date} (${formatReset(resetsAt, now)})`
}

export function formatFreeUsage(free: FreeUsage | null | undefined, now = Date.now()): string | null {
  if (!free) return null
  const resets = formatReset(free.resetAt, now)
  const count = free.requestsToday === 1 ? "1 chamada" : `${free.requestsToday} chamadas`
  if (free.limitReached) return `Free (hoje): ${count} · limite diário atingido · reseta ${resets}`
  return `Free (hoje): ${count} · reseta ${resets}`
}

export function formatQuotaText(result: QuotaResult | undefined): string {
  if (!result) return "OpenCode Go: carregando…"
  const free = formatFreeUsage(result.free)
  if (!result.connected) {
    const head = `OpenCode Go: não conectado.\n${result.error || "Conecte sua conta em /connect."}`
    return free ? `${head}\n\n${free}` : head
  }
  if (!result.meters) {
    const head = `OpenCode Go: sem dados.\n${result.error || "Tente novamente."}`
    return free ? `${head}\n\n${free}` : head
  }

  const lines = [
    "OpenCode Go — uso atual",
    "",
    meterLine("5 horas", result.meters.rolling),
    meterLine("Semana", result.meters.weekly),
    meterLine("Mês", result.meters.monthly),
    "",
    `Assinatura: ${formatSubscription(result.meters.monthly.resetsAt)}`,
  ]
  if (free) lines.push(free)
  lines.push("")
  if (result.error) lines.push(`Aviso: ${result.error}`, "")
  lines.push(`Atualizado: ${new Date(result.fetchedAt).toLocaleString("pt-BR")}`)
  return lines.join("\n")
}
