// API list prices, in one table: costreport.mjs (team cost) and stats.mjs (team stats) both read it. Estimates: a subscription is not billed per token.
// $ per million tokens: input, output, cache read. Cache writes: 1.25x input (5-minute cache), 2x input (1-hour).
export const PRICES = {
  'opus-5-5': [4, 20, 0.2], 'opus-5': [5, 25, 0.5], 'opus-4': [5, 25, 0.5],
  'sonnet-5-5': [2, 10, 0.1], 'sonnet-5': [2, 10, 0.2], 'sonnet-4': [3, 15, 0.3],
  'haiku-5-5': [0.1, 0.5, 0.01], 'haiku-4': [1, 5, 0.1],
  'fable-5-2': [8, 40, 0.2], 'fable-5': [10, 50, 1],
}
export const priceOf = (model) => {
  const m = String(model || '').replace(/^claude-/, '')
  const key = Object.keys(PRICES).sort((a, b) => b.length - a.length).find((k) => m.startsWith(k))
  return key ? PRICES[key] : null
}

/** Dollars for one assistant message's usage at a model's list prices (null: model not in the table). Cache writes: 1.25x input (5-minute cache), 2x input (1-hour). */
export function usageCost(model, u) {
  const p = priceOf(model); if (!p) return null
  return ((u.input || 0) * p[0] + (u.output || 0) * p[1] + (u.cacheRead || 0) * p[2] + (u.cacheWrite5 || 0) * p[0] * 1.25 + (u.cacheWrite1h || 0) * p[0] * 2) / 1e6
}
