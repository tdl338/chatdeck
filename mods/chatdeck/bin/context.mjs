// How full a conversation is, from the status JSON Claude Code gives (bin/statusline.mjs keeps it). PURE.
export const DEFAULT_WINDOW = 200000      // only when the status JSON gives no window size
/** A member's real context from its status JSON: { tokens, window, source: 'member' } or null. tokens = input + cache reads + cache writes of the last request. */
export function memberContext(bridge) {
  const cw = bridge && bridge.context_window, u = cw && cw.current_usage
  if (!u) return null
  const tokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
  const window = Number(cw.context_window_size) > 0 ? Number(cw.context_window_size) : DEFAULT_WINDOW
  return { tokens, window, source: 'member' }
}
