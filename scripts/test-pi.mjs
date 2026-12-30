// The chat reads a pi session log: messages, tool calls with their results, only the branch in use.
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { readTranscript } from '../mods/chatdeck/bin/transcript.mjs'

const dir = mkdtempSync(join(tmpdir(), 'cd-pi-'))
const log = join(dir, 's.jsonl')
const msg = (id, parentId, message) => ({ type: 'message', id, parentId, timestamp: '2026-01-01T00:00:00.000Z', message })
const rows = [
  { type: 'session', version: 3, id: 'abc', timestamp: '2026-01-01T00:00:00.000Z', cwd: '/x' },
  msg('u1', null, { role: 'user', content: 'fix it' }),
  msg('a0', 'u1', { role: 'assistant', content: [{ type: 'text', text: 'an abandoned reply' }], model: 'm/one' }),
  msg('a1', 'u1', { role: 'assistant', content: [{ type: 'toolCall', id: 't1', name: 'edit', arguments: { path: 'a/b/c.js', edits: [{ oldText: 'x', newText: 'y\nz' }] } }], model: 'm/two' }),
  msg('r1', 'a1', { role: 'toolResult', toolCallId: 't1', content: [{ type: 'text', text: 'done' }], isError: false }),
  msg('a2', 'r1', { role: 'assistant', content: [{ type: 'text', text: 'Fixed.' }], model: 'm/two' }),
]
writeFileSync(log, rows.map((r) => JSON.stringify(r)).join('\n') + '\n{"half')
try {
  const d = JSON.parse(readTranscript([log, '--turns', '5', '--cache', join(dir, 'cache')]))
  assert.equal(d.session, 'abc')
  assert.equal(d.model, 'm/two')
  assert.deepEqual(d.items.map((i) => i.k), ['user', 'tool', 'text'])
  const tool = d.items[1]
  assert.equal(tool.what, 'b/c.js'); assert.equal(tool.add, 2); assert.equal(tool.del, 1); assert.equal(tool.result, 'done')
  assert.equal(JSON.parse(readTranscript([log, '--have', String(d.size)])).same, true)
  assert.throws(() => rmSync(join(dir, 'cache')), 'no cache is written for pi')
  console.log('ok: pi transcript')
} finally { rmSync(dir, { recursive: true, force: true }) }
