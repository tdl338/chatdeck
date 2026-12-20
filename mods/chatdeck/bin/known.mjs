// What Chatdeck's transcript reader already handles. One place: transcript.mjs reports what is not here (unhandled.mjs), and self-heal
// (heal.mjs) closes the items that now are. A new record type, block type or tool label goes here.
export const KNOWN_RECORDS = new Set(['ai-title', 'system', 'file-history-snapshot', 'attachment', 'user', 'assistant', 'api-request', 'tools-used', 'artifact-autoreact-ledger', 'permission-mode', 'pr-link', 'session-owner', 'atis-latch', 'api-request-route', 'last-prompt', 'mode', 'queue-operation', 'api-request-blob', 'isolation-latch', 'api-request-shape', 'file-history-delta', 'call-started', 'cost-state'])
export const KNOWN_BLOCKS = new Set(['text', 'tool_use', 'tool_result', 'thinking', 'redacted_thinking', 'image', 'server_tool_use', 'advisor_tool_result'])
// Tools with a label in describe() (transcript.mjs); mcp__ tools are always expected. scripts/test-heal.mjs checks this list against the switch.
export const KNOWN_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', 'PowerShell', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'TodoWrite', 'AskUserQuestion', 'REPL', 'bash', 'bash_placeholder', 'TaskStop', 'ToolSearch', 'Skill', 'Monitor'])
// Is this logged thing handled by the code as it is now? (only kinds whose handling is a list here; others are never judged)
export function handledNow(kind, key) {
  if (kind === 'transcript-record') return KNOWN_RECORDS.has(key)
  if (kind === 'transcript-block') return KNOWN_BLOCKS.has(key)
  if (kind === 'tool-unknown') return KNOWN_TOOLS.has(key) || String(key).startsWith('mcp__')
  return false
}
