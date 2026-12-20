#!/usr/bin/env node
// Tests that Claude Code's bookkeeping records and API-run blocks are known and ignored (not logged as unhandled).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const home = mkdtempSync(join(tmpdir(), 'chatdeck-transcript-test-'))
process.env.HERDR_APP_HOME = home
delete process.env.CHATDECK_HEAL // set inside a fix session, where logging is off and this test would prove nothing
const { readTranscript } = await import('../mods/chatdeck/bin/transcript.mjs')
const { logFile } = await import('../mods/chatdeck/bin/unhandled.mjs')

const f = join(home, 's.jsonl')
const rec = (o) => JSON.stringify(o)
const logged = () => (existsSync(logFile()) ? readFileSync(logFile(), 'utf8') : '')
const asst = (block) => rec({ type: 'assistant', uuid: 'a1', timestamp: '2026-12-08T10:00:00Z', message: { role: 'assistant', content: [block] } })
const user = rec({ type: 'user', uuid: 'u1', timestamp: '2026-12-08T10:00:01Z', message: { role: 'user', content: 'hello' } })

// one case per item: [name, line]
const cases = [
  ['api-request', rec({ type: 'api-request', sessionId: 's1', id: 'r1', timestamp: '2026-12-08T10:00:00Z', version: '2.1', querySource: 'repl', shapeHash: 'abc', params: { model: 'x' } })],
  ['tools-used', rec({ type: 'tools-used', tools: ['Bash'], sessionId: 's1' })],
  ['server_tool_use', asst({ type: 'server_tool_use', id: 'x', name: 'advisor', input: {}, caller: 'c' })],
  ['advisor_tool_result', asst({ type: 'advisor_tool_result', tool_use_id: 'x', content: [] })],
  ['artifact-autoreact-ledger', rec({ type: 'artifact-autoreact-ledger', v: 1, sessionId: 's1', accountUuid: 'a', artifacts: [] })],
  ['permission-mode', rec({ type: 'permission-mode', permissionMode: 'default', sessionId: 's1' })],
  ['pr-link', rec({ type: 'pr-link', sessionId: 's1', prNumber: 1, prUrl: 'https://example.com/pr/1', prRepository: 'o/r', timestamp: '2026-12-08T10:00:00Z' })],
  ['session-owner', rec({ type: 'session-owner', accountUuid: 'a', organizationUuid: 'o', via: 'cli', sessionId: 's1' })],
  ['atis-latch', rec({ type: 'atis-latch', atis: true, sessionId: 's1' })],
  ['api-request-route', rec({ type: 'api-request-route', provider: 'firstParty', credential: 'oauth', sessionId: 's1' })],
  ['last-prompt', rec({ type: 'last-prompt', lastPrompt: 'hello', leafUuid: 'u1', sessionId: 's1' })],
  ['mode', rec({ type: 'mode', mode: 'normal', sessionId: 's1' })],
  ['queue-operation', rec({ type: 'queue-operation', operation: 'enqueue', timestamp: '2026-12-08T10:00:00Z', sessionId: 's1', content: 'next thing' })],
  ['api-request-blob', rec({ type: 'api-request-blob', sessionId: 's1', hash: 'h', message: {} })],
  ['isolation-latch', rec({ type: 'isolation-latch', side: 'main', sessionId: 's1' })],
  ['api-request-shape', rec({ type: 'api-request-shape', sessionId: 's1', shapeHash: 'abc', timestamp: '2026-12-08T10:00:00Z', version: '2.1', shape: {} })],
  ['file-history-delta', rec({ type: 'file-history-delta', messageId: 'm1', snapshotMessageId: 'm0', trackingPath: 'a.txt', backup: 'b', timestamp: '2026-12-08T10:00:00Z' })],
  ['call-started', rec({ type: 'call-started', sessionId: 's1', timestamp: '2026-12-18T19:01:00Z', toolUseId: 't1', name: 'Bash', input: {}, promptUuid: 'p', lastRowUuid: 'l' })],
  ['cost-state', rec({ type: 'cost-state', sessionId: 's1', totalCostUSD: 1.5, totalAPIDuration: 10, totalAPIDurationWithoutRetries: 9, totalToolDuration: 3, totalLinesAdded: 4, totalLinesRemoved: 1 })],
]
for (const [name, line] of cases) {
  writeFileSync(f, [line, user].join('\n') + '\n')
  const out = JSON.parse(readTranscript([f]))
  assert.equal(out.items.length, 1, name) // adds nothing to the chat
  assert.equal(out.items[0].text, 'hello', name)
  assert.ok(!logged().includes(name), name + ' logged as unknown')
}
// control: a record type nobody knows is still logged, so the checks above can fail
writeFileSync(f, rec({ type: 'brand-new-record', timestamp: '2026-12-08T10:00:02Z' }) + '\n')
readTranscript([f])
assert.ok(/brand-new-record/.test(logged()))
// tools that were logged as unknown now have a label and are not logged
for (const [name, input] of [['TaskStop', { task_id: 'b1' }], ['ToolSearch', { query: 'select:X' }], ['bash', { command: 'ls' }], ['bash_placeholder', {}], ['Skill', { skill: 'x' }], ['Monitor', { command: 'c', description: 'd', timeout_ms: 1 }]]) {
  writeFileSync(f, [asst({ type: 'tool_use', id: 'tu_' + name, name, input }), user].join('\n') + '\n')
  const out = JSON.parse(readTranscript([f]))
  assert.ok(out.items.length >= 1, name)
  assert.ok(!logged().includes('"' + name + '"') && !logged().includes('\t' + name), name + ' logged as unknown')
}
console.log(cases.length + 1 + ' passed')
