function clampPercent(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function formatPercent(value) {
  return `${Math.round(clampPercent(value))}%`;
}

function formatReset(resetsAt, I18n, now) {
  if (resetsAt === null || resetsAt === undefined || !Number.isFinite(resetsAt)) {
    return I18n.T("resetNoDate");
  }
  const diff = resetsAt - (now === undefined ? Date.now() : now);
  if (diff <= 0) return I18n.T("resetNow");
  const minutes = Math.ceil(diff / 60000);
  if (minutes < 60) return I18n.T("resetMinutes", { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest > 0
      ? I18n.T("resetHoursMinutes", { hours, minutes: rest })
      : I18n.T("resetHours", { hours });
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours > 0
    ? I18n.T("resetDaysHours", { days, hours: restHours })
    : I18n.T("resetDays", { days });
}

function formatSubscription(I18n, resetsAt, now) {
  if (resetsAt === null || resetsAt === undefined || !Number.isFinite(resetsAt)) return null;
  const date = I18n.Date(resetsAt, "monthDayYear");
  const current = now === undefined ? Date.now() : now;
  if (resetsAt - current <= 0) return I18n.T("subscriptionExpired", { date });
  return I18n.T("subscriptionExpires", { date, when: formatReset(resetsAt, I18n, current) });
}

function isValidFree(free) {
  if (free === null || free === undefined) return true;
  if (typeof free !== "object" || Array.isArray(free)) return false;
  if (typeof free.requestsToday !== "number" || !Number.isFinite(free.requestsToday) || free.requestsToday < 0) {
    return false;
  }
  if (typeof free.resetAt !== "number" || !Number.isFinite(free.resetAt)) return false;
  if (typeof free.limitReached !== "boolean") return false;
  if (
    free.lastLimitAt !== null &&
    (typeof free.lastLimitAt !== "number" || !Number.isFinite(free.lastLimitAt))
  ) {
    return false;
  }
  return true;
}

function worstPercent(quota) {
  if (!quota || !quota.meters) return 0;
  const meters = quota.meters;
  if (!meters.rolling || !meters.weekly || !meters.monthly) return 0;
  return Math.max(
    clampPercent(meters.rolling.percent),
    clampPercent(meters.weekly.percent),
    clampPercent(meters.monthly.percent)
  );
}

function meterColor(percent) {
  const value = clampPercent(percent);
  if (value >= 90) return "status-danger";
  if (value >= 70) return "status-warning";
  return "status-success";
}

function statusLabel(I18n, status) {
  if (status === "rate-limited") return I18n.T("limited");
  return status || "—";
}

module.exports = {
  clampPercent,
  formatPercent,
  formatReset,
  formatSubscription,
  isValidFree,
  worstPercent,
  meterColor,
  statusLabel,
};
