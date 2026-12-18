import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { QuotaRpc } from "./rpc"
import { formatPercent, formatQuotaText, worstPercent } from "./shared"
import type { QuotaResult } from "./shared"

export default Plugin.define({
  id: "go-usage.tui",
  setup(context) {
    const [quota, setQuota] = createSignal<QuotaResult | undefined>()
    const rpc = context.client.rpc(QuotaRpc)
    let disposed = false

    const load = async (refresh = false) => {
      try {
        const result = (await rpc.get({ refresh })) as QuotaResult
        if (!disposed) setQuota(result)
      } catch (error) {
        if (!disposed) {
          setQuota({
            connected: false,
            plan: "OpenCode Go",
            error: error instanceof Error ? error.message : String(error),
            fetchedAt: Date.now(),
            meters: null,
            free: null,
          })
        }
      }
    }

    void load()
    // Matches gui/init.js; keep the server free-scan cache (FREE_CACHE_TTL_MS) slightly above this interval.
    const timer = setInterval(() => void load(), 60_000)

    const label = () => {
      const value = quota()
      if (!value) return "Go …"
      if (!value.meters) return "Go —"
      return `Go ${formatPercent(value.meters.monthly.percent)} · 5h ${formatPercent(value.meters.rolling.percent)} · 7d ${formatPercent(value.meters.weekly.percent)}`
    }

    const color = () => {
      const worst = worstPercent(quota())
      if (worst >= 90) return context.theme.text.feedback?.error?.base ?? context.theme.text.base
      if (worst >= 70) return context.theme.text.feedback?.warning?.base ?? context.theme.text.base
      return context.theme.text.muted
    }

    context.ui.slot({
      append: "prompt.footer.status",
      render: () => <text fg={color()}>{label()}</text>,
    })

    context.ui.slot({
      append: "home.footer.status",
      render: () => <text fg={color()}>{label()}</text>,
    })

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "go-usage.show",
          title: "OpenCode Go: uso e limites",
          group: "OpenCode",
          palette: true,
          slash: { name: "go-quota", aliases: ["quota"] },
          run: async () => {
            await load(true)
            await context.ui.dialog.alert({
              title: "OpenCode Go — uso e limites",
              message: formatQuotaText(quota()),
            })
          },
        },
      ],
      bindings: ["go-usage.show"],
    }))

    return () => {
      disposed = true
      clearInterval(timer)
    }
  },
})
