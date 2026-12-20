// API list prices, read from prices.json (the data file: tiers and prices are kept there, with the source and the date they were checked). costreport.mjs (team cost), stats.mjs (team stats) and tokens.mjs read it. Estimates: a subscription is not billed per token.
// $ per million tokens: input, output, cache read. Cache writes: 1.25x input (5-minute cache), 2x input (1-hour).
// A model with an "over" block (Haiku 5.5) is priced by prompt length: a request over over.tokens pays the over prices.
import { readFileSync } from 'node:fs'
export const PRICE_DATA = JSON.parse(readFileSync(new URL('./prices.json', import.meta.url), 'utf8'))
export const PRICES = Object.fromEntries(Object.entries(PRICE_DATA.models).map(([k, v]) => [k, [v.in, v.out, v.cacheRead]]))
const keyOf = (model) => { const m = String(model || '').replace(/^claude-/, ''); return Object.keys(PRICES).sort((a, b) => b.length - a.length).find((k) => m.startsWith(k)) || null }
/** The tier a model has by prompt length: { tokens, in, out, cacheRead } for the prices over the line, or null. */
export const tierOf = (model) => { const k = keyOf(model); return k && PRICE_DATA.models[k].over ? PRICE_DATA.models[k].over : null }
/** [input, output, cache read] for a model; with promptTokens (a request's whole prompt) the over-tier prices when it is over the line. */
export const priceOf = (model, promptTokens) => {
  const k = keyOf(model); if (!k) return null
  const o = PRICE_DATA.models[k].over
  return o && promptTokens != null && promptTokens > o.tokens ? [o.in, o.out, o.cacheRead] : PRICES[k]
}

/** Dollars for one assistant message's usage at a model's list prices (null: model not in the table). Cache writes: 1.25x input (5-minute cache), 2x input (1-hour). */
export function usageCost(model, u, flat = false) { // flat: at the model's first-tier prices whatever the prompt size (what a request over the line would have cost under it)
  const prompt = (u.input || 0) + (u.cacheRead || 0) + (u.cacheWrite5 || 0) + (u.cacheWrite1h || 0), p = priceOf(model, flat ? null : prompt); if (!p) return null
  return ((u.input || 0) * p[0] + (u.output || 0) * p[1] + (u.cacheRead || 0) * p[2] + (u.cacheWrite5 || 0) * p[0] * 1.25 + (u.cacheWrite1h || 0) * p[0] * 2) / 1e6
}
