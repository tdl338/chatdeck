#!/usr/bin/env node
// T174: the launch argv never has the start prompt right after a variadic Claude flag (--tools, --disallowedTools, --mcp-config...),
// which would swallow the prompt as a tool name. Stubbed hc, temp home, no live claude.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { existsSync, mkdirSync, symlinkSync, readFileSync, writeFileSync } from 'node:fs'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = (name, fn) => { try { fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' })
const VARIADIC = ['--tools', '--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools', '--add-dir', '--mcp-config', '--betas', '--plugin-dir', '--file']
const lastRun = () => { const c = w.callArgs().filter((x) => x[0] === 'run').pop(); return c.slice(c.indexOf('claude') + 1) }
// A33: the lead starts only once the scope round is done, and a full member only with --reason (test-enforce covers both)
{ const f = join(w.dir, 'team.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), scopeSkipped: { at: 'x', by: 'test', words: 'test' } })) }
const prompts = { p1: 'PROMPT-ONE do the thing', p2: 'PROMPT-TWO do the thing', p3: 'PROMPT-THREE do the thing' }
const noSwallow = (argv, prompt) => {
  const i = argv.findIndex((x) => x.includes(prompt)); assert.ok(i > 0, 'prompt is in the argv: ' + argv.join(' ').slice(0, 300))
  assert.equal(i, argv.length - 1, 'prompt is last')
  assert.ok(!VARIADIC.includes(argv[i - 1]), 'prompt follows variadic flag ' + argv[i - 1])
  for (const a of argv) assert.ok(!VARIADIC.includes(a), 'a bare variadic flag ' + a + ' is in the argv')
}
t('--deny start: --disallowedTools is one token and the prompt is last', () => {
  const r = w.as(lead, 'start', 'd1', '--reason', 'test', prompts.p1, '--role', 'implementer', '--deny', 'Edit,MultiEdit,NotebookEdit'); assert.equal(r.status, 0, r.stderr + r.stdout)
  const a = lastRun(); noSwallow(a, prompts.p1); assert.ok(a.includes('--disallowedTools=Edit,MultiEdit,NotebookEdit'))
})
t('a plain lean start: --tools is one token and the prompt is last', () => {
  const r = w.as(lead, 'start', 'd2', '--reason', 'test', prompts.p2, '--role', 'implementer'); assert.equal(r.status, 0, r.stderr + r.stdout)
  const a = lastRun(); noSwallow(a, prompts.p2); assert.ok(a.some((x) => x.startsWith('--tools=')))
})
t('a start with --all-tools and --deny still ends with the prompt', () => {
  const r = w.as(lead, 'start', 'd3', '--reason', 'test', prompts.p3, '--role', 'implementer', '--all-tools', '--deny', 'Edit'); assert.equal(r.status, 0, r.stderr + r.stdout)
  noSwallow(lastRun(), prompts.p3)
})
if (!process.exitCode) process.stdout.write('launchargv: ' + passed + ' tests passed\n')
