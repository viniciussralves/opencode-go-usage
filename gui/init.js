const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const format = require("./format");

const CONSOLE_URL = "https://opencode.ai/console/go";
// Matches tui.tsx; keep the server free-scan cache (FREE_CACHE_TTL_MS) slightly above this interval.
const POLL_MS = 60000;

const HEADING = Object.freeze({ size: 13, weight: "semibold", lineHeight: 18, color: "text-strong" });
const BODY = Object.freeze({ size: 13, lineHeight: 18, color: "text-base" });
const MUTED = Object.freeze({ size: 11, lineHeight: 15, color: "text-weak" });
const ROW = Object.freeze({ w: "full", align: "center", justify: "between", gap: 8 });
const TRACK = Object.freeze({ w: "full", h: 6, radius: 3, fill: "surface-3", clip: true });
const ERROR_BOX = Object.freeze({
  w: "full",
  px: 10,
  py: 8,
  radius: 6,
  border: "border-base",
  fill: "surface-1",
});
const SUBSCRIPTION_BOX = Object.freeze({
  w: "full",
  gap: 2,
  px: 10,
  py: 8,
  radius: 6,
  border: "border-weak",
  fill: "surface-1",
});

function own(object, key) {
  return object !== null && typeof object === "object" && Object.prototype.hasOwnProperty.call(object, key);
}

function unwrapRpc(response) {
  const json = response && response.json;
  if (json === null || typeof json !== "object") return null;
  if (own(json, "output")) return json.output;
  if (own(json, "data") && json.data !== null && typeof json.data === "object" && own(json.data, "output")) {
    return json.data.output;
  }
  return json;
}

function errorMessage(response, fallback) {
  const json = response && response.json;
  if (json !== null && typeof json === "object") {
    if (typeof json.message === "string" && json.message !== "") return json.message;
    if (json.data !== null && typeof json.data === "object" && typeof json.data.message === "string") {
      return json.data.message;
    }
  }
  if (response && typeof response.error === "string" && response.error !== "") return response.error;
  if (response && typeof response.status === "number" && response.status > 0) return `HTTP ${response.status}`;
  return fallback;
}

module.exports = plugin.defineWindow((ctx) => {
  const I18n = ctx.GetService("I18n");
  const Server = ctx.GetService("Server");
  const Dialog = ctx.GetService("Dialog");
  const System = ctx.GetService("System");

  const changed = ctx.CreateSignal();

  let disposed = false;
  let generation = 0;
  let loading = false;
  let error = null;
  let quota = null;

  async function load(refresh) {
    const run = ++generation;
    loading = true;
    changed.Fire();
    let failure = null;
    try {
      const response = await Server.RpcAsync("go-usage", "get", { refresh: refresh === true });
      if (disposed || run !== generation) return;
      if (!response || !response.ok) {
        failure = errorMessage(response, "request failed");
      } else {
        const output = unwrapRpc(response);
        if (
          output === null ||
          typeof output !== "object" ||
          typeof output.connected !== "boolean" ||
          (output.meters !== null && (typeof output.meters !== "object" || output.meters === null)) ||
          !format.isValidFree(output.free)
        ) {
          failure = "invalid response";
        } else {
          quota = output;
        }
      }
    } catch (reason) {
      if (disposed || run !== generation) return;
      failure = reason && reason.message ? String(reason.message) : String(reason);
    } finally {
      if (!disposed && run === generation) {
        error = failure;
        loading = false;
        changed.Fire();
      }
    }
  }

  function triggerRefresh() {
    void load(true);
  }

  function meterRow(meter, label, key) {
    const percent = format.clampPercent(meter.percent);
    const fill = percent / 100;
    return ui.col({ key, w: "full", gap: 3 }, [
      ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
        ui.text(label, BODY),
        ui.text(format.formatPercent(percent), { ...BODY, mono: true, tabular: true }),
      ]),
      ui.row(TRACK, [
        ui.box({ h: 6, grow: fill, fill: format.meterColor(percent) }),
        ui.spacer({ grow: 1 - fill }),
      ]),
      ui.text(
        `${I18n.T("resets")} ${format.formatReset(meter.resetsAt, I18n)} · ${format.statusLabel(I18n, meter.status)}`,
        MUTED
      ),
    ]);
  }

  function contentNode(view, context) {
    const version = `${changed.Version()}:${I18n.Locale().id}`;
    return view.Memo(context.memoKey, version, () => {
      const value = quota;
      const requestError = error !== null ? `${I18n.T("error")}: ${error}` : "";
      const quotaError = value !== null && !value.connected ? value.error || I18n.T("notConnected") : "";
      const message = requestError || quotaError;
      const children = [];

      if (loading) {
        children.push(
          ui.row({ key: "go-loading", w: "full", align: "center", gap: 8 }, [
            ui.loader({ size: 14 }),
            ui.text(I18n.T("loading"), { ...BODY, color: "text-weak" }),
          ])
        );
      }

      if (message !== "") {
        children.push(
          ui.col({ key: "go-error", ...ERROR_BOX }, [
            ui.text(message, { size: 12, lineHeight: 16, color: "text-base", wrap: true, w: "full" }),
          ])
        );
      }

      if (value !== null && value.meters !== null && value.meters !== undefined) {
        const meters = value.meters;
        const items = [
          meterRow(meters.rolling, I18n.T("rolling"), "go-rolling"),
          meterRow(meters.weekly, I18n.T("weekly"), "go-weekly"),
          meterRow(meters.monthly, I18n.T("monthly"), "go-monthly"),
        ];
        if (format.worstPercent(value) >= 100) {
          items.push(
            ui.text(I18n.T("limitReached"), {
              key: "go-limit",
              size: 12,
              lineHeight: 16,
              color: "status-danger",
              wrap: true,
              w: "full",
            })
          );
        }
        children.push(ui.col({ key: "go-meters", w: "full", gap: 12 }, items));

        const subscription = format.formatSubscription(I18n, meters.monthly.resetsAt);
        if (subscription !== null) {
          children.push(
            ui.col({ key: "go-subscription", ...SUBSCRIPTION_BOX }, [
              ui.text(I18n.T("subscription"), { size: 11, lineHeight: 15, color: "text-weak" }),
              ui.text(subscription, { ...BODY, color: "text-base", tabular: true }),
            ])
          );
        }
      }

      const free = value !== null ? value.free : null;
      if (free !== null && free !== undefined) {
        const freeCount =
          free.requestsToday === 1
            ? I18n.T("freeRequest", { count: free.requestsToday })
            : I18n.T("freeRequests", { count: free.requestsToday });
        const freeStatus = free.limitReached ? `${freeCount} · ${I18n.T("freeLimitReached")}` : freeCount;
        children.push(
          ui.col({ key: "go-free", ...SUBSCRIPTION_BOX }, [
            ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
              ui.text(I18n.T("free"), { size: 11, lineHeight: 15, color: "text-weak" }),
              ui.text(I18n.T("freeResets", { when: format.formatReset(free.resetAt, I18n) }), {
                size: 11,
                lineHeight: 15,
                color: "text-weak",
                tabular: true,
              }),
            ]),
            ui.text(freeStatus, {
              ...BODY,
              color: free.limitReached ? "status-danger" : "text-base",
            }),
            ui.text(I18n.T("freeNote"), { size: 10, lineHeight: 14, color: "text-weak", wrap: true }),
          ])
        );
      }

      const updated = value !== null && typeof value.fetchedAt === "number"
        ? `${I18n.T("updated")} ${I18n.Date(value.fetchedAt, "time")}`
        : "";

      const actions = [
        ui.button({
          key: "go-refresh",
          text: I18n.T("refresh"),
          size: "small",
          variant: "ghost",
          loading,
          onPress: triggerRefresh,
        }),
        ui.button({
          key: "go-console",
          text: I18n.T("console"),
          size: "small",
          variant: "ghost",
          onPress: () => System.OpenExternal(CONSOLE_URL),
        }),
      ];

      children.push(
        ui.col({ key: "go-footer", w: "full", gap: 8, pt: 2 }, [
          ui.divider(),
          ui.row({ ...ROW, align: "start" }, [
            ui.text(updated, { ...MUTED, shrink: true, minW: 0, truncate: true }),
            ui.row({ gap: 6, align: "center", shrink: false }, actions),
          ]),
        ])
      );

      return ui.col({ key: context.rootKey, w: "full", gap: 12 }, children);
    });
  }

  function renderMenu(view) {
    return ui.col(
      { key: "go-menu", w: "full", gap: 12, px: 8, pt: 4, pb: 8 },
      [
        ui.text(I18n.T("title"), HEADING),
        contentNode(view, { memoKey: "go-usage-menu", rootKey: "go-menu-body" }),
      ]
    );
  }

  function renderDialog(view) {
    return ui.col({ key: "go-dialog", w: "full" }, [
      ui.dialogHeader({
        title: I18n.T("title"),
        closeLabel: I18n.T("close"),
        wrapTitle: false,
      }),
      ui.col({ key: "go-dialog-body", w: "full", gap: 12, px: 16, pb: 16 }, [
        contentNode(view, { memoKey: "go-usage-dialog", rootKey: "go-dialog-content" }),
      ]),
    ]);
  }

  function pillView() {
    const value = quota;
    if (value === null) {
      if (error !== null) {
        return {
          label: I18n.T("unavailable"),
          icon: "status",
          tone: "warning",
          title: `${I18n.T("error")}: ${error}`,
        };
      }
      return { label: I18n.T("loadingShort"), icon: "status", title: I18n.T("pillTitle") };
    }
    if (value.meters === null || value.meters === undefined) {
      return {
        label: I18n.T("unavailable"),
        icon: "status",
        tone: "warning",
        title: value.error || I18n.T("notConnected"),
      };
    }
    const worst = format.worstPercent(value);
    return {
      label: `${I18n.T("go")} ${format.formatPercent(worst)}`,
      icon: "status",
      tone: worst >= 90 ? "danger" : worst >= 70 ? "warning" : undefined,
      title: I18n.T("pillTitle"),
    };
  }

  ctx.AddComposerPill({
    id: "go",
    order: 20,
    show: pillView,
    renderMenu,
  });

  let commandReg = null;
  let dialogReg = null;

  function registerDialogAndCommand() {
    if (commandReg !== null) commandReg.Withdraw();
    if (dialogReg !== null) dialogReg.Withdraw();

    dialogReg = ctx.AddDialog({
      id: "usage",
      title: I18n.T("title"),
      size: "normal",
      render: renderDialog,
    });

    commandReg = ctx.AddCommand({
      id: "show",
      title: I18n.T("command"),
      group: I18n.T("group"),
      keywords: "go usage quota limits cotas limite",
      slash: { name: "quota" },
      run: () => {
        Dialog.Open("usage");
        void load(true);
      },
    });
  }

  registerDialogAndCommand();
  I18n.Changed.Connect(() => registerDialogAndCommand());

  const timer = setInterval(() => {
    if (!disposed && !loading) void load(false);
  }, POLL_MS);

  ctx.Disposing.Connect(() => {
    disposed = true;
    generation++;
    clearInterval(timer);
  });

  void load(false);
});
