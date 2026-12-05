import { Show, createSignal } from "solid-js"
import {
  Command,
  ComposerPill,
  Plugin,
  createLatest,
} from "@opencode/plugin/gui"
import type { Context } from "@opencode/plugin/gui"
import { QuotaRpc } from "../rpc"
import { clampPercent, formatPercent, formatReset, worstPercent } from "../shared"
import type { Meter, QuotaResult } from "../shared"

const CONSOLE_URL = "https://opencode.ai/console/go"

const messages = {
  en: {
    title: "OpenCode Go usage",
    command: "OpenCode Go: usage and limits",
    group: "OpenCode",
    go: "Go",
    loadingShort: "Go …",
    unavailable: "Go —",
    pillTitle: "OpenCode Go usage",
    rolling: "5-hour limit",
    weekly: "Weekly limit",
    monthly: "Monthly limit",
    resets: "resets",
    limited: "limit reached",
    loading: "Loading usage…",
    notConnected: "No OpenCode Go account is connected.",
    error: "Could not read usage",
    limitReached: "A limit is reached. Go falls back to free models, or to Extra Usage when enabled.",
    refresh: "Refresh",
    console: "Open Console",
    close: "Close",
    updated: "Updated",
  },
  "pt-BR": {
    title: "Uso do OpenCode Go",
    command: "OpenCode Go: uso e limites",
    group: "OpenCode",
    go: "Go",
    loadingShort: "Go …",
    unavailable: "Go —",
    pillTitle: "Uso do OpenCode Go",
    rolling: "Limite de 5 horas",
    weekly: "Limite semanal",
    monthly: "Limite mensal",
    resets: "reseta",
    limited: "limite atingido",
    loading: "Carregando uso…",
    notConnected: "Nenhuma conta OpenCode Go conectada.",
    error: "Não foi possível ler o uso",
    limitReached: "Um limite foi atingido. O Go usa modelos grátis ou Extra Usage, se ativado.",
    refresh: "Atualizar",
    console: "Abrir Console",
    close: "Fechar",
    updated: "Atualizado",
  },
}

function theme(ctx: Context) {
  const dark = () => ctx.appearance.mode() === "dark"
  return {
    text: () => (dark() ? "#e5e7eb" : "#111827"),
    muted: () => (dark() ? "#9ca3af" : "#6b7280"),
    border: () => (dark() ? "#374151" : "#e5e7eb"),
    track: () => (dark() ? "#374151" : "#e5e7eb"),
    panel: () => (dark() ? "#1f2937" : "#f9fafb"),
  }
}

function statusText(ctx: Context, status: string): string {
  if (status === "rate-limited") return ctx.t("limited")
  return status || "—"
}

function barColor(percent: number): string {
  if (percent >= 90) return "#ef4444"
  if (percent >= 70) return "#f59e0b"
  return "#22c55e"
}

function MeterRow(props: { ctx: Context; label: string; meter: Meter }) {
  const palette = () => theme(props.ctx)
  const percent = () => clampPercent(props.meter.percent)

  return (
    <div>
      <div style={{ display: "flex", "align-items": "baseline", "justify-content": "space-between", gap: "8px" }}>
        <span style={{ color: palette().text() }}>{props.label}</span>
        <span
          style={{
            color: palette().text(),
            "font-family": props.ctx.appearance.font("mono"),
            "font-variant-numeric": "tabular-nums",
          }}
        >
          {formatPercent(percent())}
        </span>
      </div>
      <div
        style={{
          height: "6px",
          background: palette().track(),
          "border-radius": "999px",
          overflow: "hidden",
          "margin-top": "5px",
        }}
      >
        <div
          style={{
            width: `${percent()}%`,
            height: "100%",
            background: barColor(percent()),
            "border-radius": "999px",
            transition: "width 200ms ease",
          }}
        />
      </div>
      <div style={{ color: palette().muted(), "font-size": "11px", "margin-top": "4px" }}>
        {`${props.ctx.t("resets")} ${formatReset(props.meter.resetsAt)} · ${statusText(props.ctx, props.meter.status)}`}
      </div>
    </div>
  )
}

function QuotaView(props: {
  ctx: Context
  quota: QuotaResult | undefined
  loading: boolean
  error: unknown
  onRefresh: () => void
}) {
  const palette = () => theme(props.ctx)

  const errorText = () => {
    if (props.error) return `${props.ctx.t("error")}: ${String(props.error)}`
    if (props.quota && !props.quota.connected) return props.quota.error || props.ctx.t("notConnected")
    return ""
  }

  return (
    <div
      style={{
        display: "flex",
        "flex-direction": "column",
        gap: "14px",
        color: palette().text(),
        "font-size": "13px",
        "line-height": "1.4",
      }}
    >
      <Show when={props.loading}>
        <div style={{ display: "flex", "align-items": "center", gap: "8px", color: palette().muted() }}>
          <props.ctx.ui.Loader size="small" />
          <span>{props.ctx.t("loading")}</span>
        </div>
      </Show>

      <Show when={errorText()}>
        <div
          style={{
            padding: "8px 10px",
            border: `1px solid ${palette().border()}`,
            "border-radius": "6px",
            background: palette().panel(),
            color: palette().text(),
            "font-size": "12px",
          }}
        >
          {errorText()}
        </div>
      </Show>

      <Show when={props.quota?.meters}>
        {(meters) => (
          <div style={{ display: "flex", "flex-direction": "column", gap: "14px" }}>
            <MeterRow ctx={props.ctx} label={props.ctx.t("rolling")} meter={meters().rolling} />
            <MeterRow ctx={props.ctx} label={props.ctx.t("weekly")} meter={meters().weekly} />
            <MeterRow ctx={props.ctx} label={props.ctx.t("monthly")} meter={meters().monthly} />
            <Show when={worstPercent(props.quota) >= 100}>
              <div style={{ color: "#ef4444", "font-size": "12px" }}>{props.ctx.t("limitReached")}</div>
            </Show>
          </div>
        )}
      </Show>

      <div
        style={{
          display: "flex",
          "align-items": "center",
          "justify-content": "space-between",
          gap: "8px",
          "border-top": `1px solid ${palette().border()}`,
          "padding-top": "10px",
        }}
      >
        <span style={{ color: palette().muted(), "font-size": "11px" }}>
          {props.quota ? `${props.ctx.t("updated")} ${new Date(props.quota.fetchedAt).toLocaleTimeString()}` : ""}
        </span>
        <div style={{ display: "flex", gap: "6px" }}>
          <props.ctx.ui.Button size="small" variant="ghost" onClick={props.onRefresh} busy={props.loading}>
            {props.ctx.t("refresh")}
          </props.ctx.ui.Button>
          <props.ctx.ui.Button
            size="small"
            variant="ghost"
            onClick={() => props.ctx.system.openExternal(CONSOLE_URL)}
          >
            {props.ctx.t("console")}
          </props.ctx.ui.Button>
        </div>
      </div>
    </div>
  )
}

export default Plugin.define({
  i18n: messages,
  setup(ctx) {
    const [tick, setTick] = createSignal(0)

    const quota = createLatest(
      () => tick(),
      async (value, signal) => {
        const result = (await ctx.client.rpc(QuotaRpc).get({ refresh: value > 0 })) as QuotaResult
        if (signal.aborted) throw new Error("aborted")
        return result
      },
    )

    const refresh = () => setTick((value) => value + 1)
    const timer = setInterval(refresh, 60_000)

    const openDialog = () => {
      ctx.dialogs.open((dialog) => (
        <ctx.ui.Dialog
          title={ctx.t("title")}
          size="normal"
          footer={
            <ctx.ui.Button variant="contrast" onClick={dialog.close}>
              {ctx.t("close")}
            </ctx.ui.Button>
          }
        >
          <QuotaView
            ctx={ctx}
            quota={quota.latest}
            loading={quota.loading}
            error={quota.error}
            onRefresh={refresh}
          />
        </ctx.ui.Dialog>
      ))
    }

    ctx.add(ComposerPill, {
      id: "go",
      order: 20,
      show: () => {
        const value = quota.latest
        if (!value) {
          return { label: ctx.t("loadingShort"), icon: "status", title: ctx.t("pillTitle") }
        }
        if (!value.meters) {
          return {
            label: ctx.t("unavailable"),
            icon: "status",
            tone: "warning",
            title: value.error || ctx.t("notConnected"),
          }
        }
        const worst = Math.max(
          value.meters.rolling.percent,
          value.meters.weekly.percent,
          value.meters.monthly.percent,
        )
        return {
          label: `${ctx.t("go")} ${formatPercent(value.meters.monthly.percent)}`,
          icon: "status",
          tone: worst >= 90 ? "danger" : worst >= 70 ? "warning" : undefined,
          title: ctx.t("pillTitle"),
        }
      },
      menu: () => (
        <div style={{ padding: "12px", "min-width": "300px" }}>
          <div style={{ "font-weight": "600", color: theme(ctx).text(), "margin-bottom": "12px" }}>
            {ctx.t("title")}
          </div>
          <QuotaView
            ctx={ctx}
            quota={quota.latest}
            loading={quota.loading}
            error={quota.error}
            onRefresh={refresh}
          />
        </div>
      ),
    })

    ctx.add(Command, (): Command => ({
      id: "show",
      title: ctx.t("command"),
      group: ctx.t("group"),
      slash: { name: "quota" },
      run: openDialog,
    }))

    return () => clearInterval(timer)
  },
})
