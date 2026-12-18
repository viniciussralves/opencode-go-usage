import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import vm from "node:vm"

// gui/format.js is CommonJS loaded by the Psychoscript host; this package is ESM, so evaluate it without require().
function loadFormat() {
  const source = readFileSync(new URL("../gui/format.js", import.meta.url), "utf8")
  const module = { exports: {} }
  vm.runInNewContext(source, { module, exports: module.exports })
  return module.exports
}

const format = loadFormat()

test("isValidFree accepts absent, null and well-formed free usage", () => {
  assert.equal(format.isValidFree(undefined), true)
  assert.equal(format.isValidFree(null), true)
  assert.equal(
    format.isValidFree({ requestsToday: 0, resetAt: 1000, limitReached: false, lastLimitAt: null }),
    true
  )
  assert.equal(
    format.isValidFree({ requestsToday: 4, resetAt: 1000, limitReached: true, lastLimitAt: 900 }),
    true
  )
})

test("isValidFree rejects malformed free usage", () => {
  assert.equal(format.isValidFree("free"), false)
  assert.equal(format.isValidFree([]), false)
  assert.equal(
    format.isValidFree({ requestsToday: -1, resetAt: 1000, limitReached: false, lastLimitAt: null }),
    false
  )
  assert.equal(
    format.isValidFree({ requestsToday: Number.NaN, resetAt: 1000, limitReached: false, lastLimitAt: null }),
    false
  )
  assert.equal(
    format.isValidFree({ requestsToday: 1, resetAt: "2026-12-19", limitReached: false, lastLimitAt: null }),
    false
  )
  assert.equal(
    format.isValidFree({ requestsToday: 1, resetAt: 1000, limitReached: "no", lastLimitAt: null }),
    false
  )
  assert.equal(
    format.isValidFree({ requestsToday: 1, resetAt: 1000, limitReached: false, lastLimitAt: "900" }),
    false
  )
})

test("existing GUI formatters keep working", () => {
  assert.equal(format.formatPercent(16.4), "16%")
  assert.equal(format.formatReset(null, { T: (key: string) => key }), "resetNoDate")
  assert.equal(
    format.worstPercent({
      meters: {
        rolling: { percent: 95 },
        weekly: { percent: 10 },
        monthly: { percent: 20 },
      },
    }),
    95
  )
})
