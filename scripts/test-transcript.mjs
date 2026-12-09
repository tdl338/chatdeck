#!/usr/bin/env node
// Tests that Claude Code's bookkeeping records and API-run blocks are known and ignored (not logged as unhandled).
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
console.log(cases.length + 1 + ' passed')
