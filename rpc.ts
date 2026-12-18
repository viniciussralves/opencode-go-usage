import { Rpc } from "@opencode/plugin/rpc"

const meter = {
  type: "object",
  properties: {
    percent: { type: "number" },
    status: { type: "string" },
    resetsAt: {
      anyOf: [{ type: "number" }, { type: "null" }],
    },
  },
  required: ["percent", "status", "resetsAt"],
  additionalProperties: false,
} as const

const meters = {
  type: "object",
  properties: {
    rolling: meter,
    weekly: meter,
    monthly: meter,
  },
  required: ["rolling", "weekly", "monthly"],
  additionalProperties: false,
} as const

const free = {
  type: "object",
  properties: {
    requestsToday: { type: "number" },
    resetAt: { type: "number" },
    limitReached: { type: "boolean" },
    lastLimitAt: {
      anyOf: [{ type: "number" }, { type: "null" }],
    },
  },
  required: ["requestsToday", "resetAt", "limitReached", "lastLimitAt"],
  additionalProperties: false,
} as const

export const QuotaRpc = Rpc.define({
  id: "go-usage",
  methods: {
    get: {
      input: {
        type: "object",
        properties: {
          refresh: { type: "boolean" },
        },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          connected: { type: "boolean" },
          plan: { type: "string" },
          error: { type: "string" },
          fetchedAt: { type: "number" },
          meters: {
            anyOf: [meters, { type: "null" }],
          },
          free: {
            anyOf: [free, { type: "null" }],
          },
        },
        required: ["connected", "plan", "error", "fetchedAt", "meters", "free"],
        additionalProperties: false,
      },
    },
  },
  events: {},
} as const)

export type QuotaRpcDefinition = typeof QuotaRpc
