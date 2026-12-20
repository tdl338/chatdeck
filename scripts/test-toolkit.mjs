#!/usr/bin/env node
// Tests for the tool registry's logic (mods/chatdeck/bin/toolkit.mjs). No Herdr needed: node scripts/test-toolkit.mjs
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as tk from '../mods/chatdeck/bin/toolkit.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let passed = 0
const t = (name, fn) => { try { fn(); passed++ } catch (e) { process.stderr.write('FAIL ' + name + '\n' + (e.stack || e) + '\n'); process.exitCode = 1 } }

// ---- expressions
t('arithmetic and precedence', () => { assert.equal(tk.evalExpr('1 + 2 * 3', {}), 7); assert.equal(tk.evalExpr('(1 + 2) * 3', {}), 9); assert.equal(tk.evalExpr('100 - level', { level: 43 }), 57); assert.equal(tk.evalExpr('-2 + 5', {}), 3) })
t('comparison and logic', () => { assert.equal(tk.evalExpr('a <= b.c && !d', { a: 1, b: { c: 2 }, d: false }), true); assert.equal(tk.evalExpr('a == "x" || b', { a: 'y', b: 0 }), 0) })
t('paths and indexes', () => { assert.equal(tk.evalExpr('procs[1].gb', { procs: [{ gb: 1 }, { gb: 2.5 }] }), 2.5); assert.equal(tk.evalExpr('a.b.c', { a: {} }), null) })
t('null never compares true, division by zero is null', () => { assert.equal(tk.evalExpr('missing <= 5', {}), false); assert.equal(tk.evalExpr('1 / 0', {}), null); assert.equal(tk.evalExpr('missing + 1', {}), null) })
t('no way out of the scope: prototype keys are not paths', () => { assert.equal(tk.evalExpr('constructor', {}), null); assert.equal(tk.evalExpr('__proto__.x', {}), null); assert.equal(tk.evalExpr('toString', {}), null) })
t('no calls, assignment or statements', () => { for (const bad of ['alert(1)', 'a = 1', 'a; b', 'process.exit()', 'a.b()', '`x`', '1 +', '((1)', 'a ? b : c']) assert.equal(tk.tryEval(bad, { a: 1 }), undefined, bad) })
t('an enormous or deeply nested expression is refused', () => { assert.equal(tk.tryEval('1+'.repeat(200) + '1', {}), undefined); assert.equal(tk.tryEval('('.repeat(60) + '1' + ')'.repeat(60), {}), undefined) })
t('templates', () => { assert.equal(tk.template('{name} · {pid}', { name: 'java', pid: 7 }), 'java · 7'); assert.equal(tk.template('{a.b} GB', { a: { b: 2.567 } }), '2.57 GB'); assert.equal(tk.template('x{nope}y', {}), 'xy') })

// ---- trust: paths, ids, commands
t('safeRel', () => { for (const ok of ['memguard/status.json', 'a/b.json']) assert.ok(tk.safeRel(ok)); for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'C:\\x', 'a\0b', '', null, 'a/..']) assert.ok(!tk.safeRel(bad), String(bad)) })
t('manifest validation', () => {
  const good = { id: 'ok-tool', title: 'T', status: 'ok-tool/status.json' }
  assert.ok(tk.validateManifest(good).ok); assert.ok(tk.validateManifest({ ...good, id: 'a'.repeat(23) }).ok)
  for (const [name, m] of [['bad id', { ...good, id: 'Bad Id' }], ['long id', { ...good, id: 'a'.repeat(40) }], ['id too long for a terminal name', { ...good, id: 'a'.repeat(24) }], ['terminal name too long', { ...good, terminal: 'a'.repeat(33) }], ['path escape', { ...good, status: '../../etc/passwd' }], ['no title', { ...good, title: '' }],
    ['run not strings', { ...good, run: ['x', 3] }], ['bad state rule', { ...good, state: [{ when: 'a(', is: 'bad' }] }], ['unknown state', { ...good, state: [{ when: 'a', is: 'purple' }] }],
    ['unknown section', { ...good, sections: [{ type: 'script' }] }], ['action without run', { ...good, actions: [{ label: 'x' }] }], ['terminal injection', { ...good, terminal: 'a b; rm -rf' }]])
    assert.ok(!tk.validateManifest(m).ok, name)
  assert.ok(!tk.validateManifest(null).ok)
})
t('only {mod} and {tool} are expanded, and never from status data', () => {
  assert.deepEqual(tk.expandRun(['python3', '{mod}/bin/x.py', '{tool}/y', '{status.name}', '{evil}'], { mod: '/M', tool: '/T' }), ['python3', '/M/bin/x.py', '/T/y', '{status.name}', '{evil}'])
  const m = { id: 'x', title: 'X', status: 'x/s.json', actions: [{ label: 'Go', run: ['echo', '{mod}'] }] }
  const v = tk.view(m, { at: 100, mod: '$(rm -rf ~)' }, 100)
  assert.deepEqual(v.actions, [{ i: 0, label: 'Go', confirm: true }]) // the view carries an index and a label, never the command
  assert.ok(!JSON.stringify(v).includes('echo'))
})
t('platforms', () => { assert.ok(tk.supportedHere({ platforms: ['darwin'] }, 'darwin')); assert.ok(!tk.supportedHere({ platforms: ['darwin'] }, 'linux')); assert.ok(tk.supportedHere({}, 'win32')) })

// ---- the shipped memguard manifest, against a realistic status
const memguard = JSON.parse(readFileSync(join(root, 'mods/chatdeck/tools/memguard/tool.json'), 'utf8'))
const status = (over = {}) => ({ at: 1000, level: 43, dry_run: false, pressure: { kill_below: 18, warn_below: 30 }, floor_gb: 0.5,
  procs: [{ pid: 1, name: 'java', gb: 2.7, class: 'java', cap: 8 }, { pid: 2, name: 'Slack', gb: 0.4, class: null, cap: null }, { pid: 3, name: 'node', gb: 0.5, class: 'node', cap: 6 }, { pid: 4, name: 'git', gb: 0.1, class: 'tools', cap: 3 }],
  history: [58, 52, 47, 31, 25, 12, 40, 43], kills: [{ t: 900, name: 'awk', gb: 3.4, reason: 'over its tools cap of 3 GB', dry_run: false }, { t: 950, name: 'java', gb: 9, reason: 'memory pressure', dry_run: true }], ...over })
t('memguard manifest is valid', () => { const r = tk.validateManifest(memguard, 'memguard'); assert.ok(r.ok, r.errors.join('; ')) })
t('memguard: healthy', () => {
  const v = tk.view(memguard, status(), 1002)
  assert.equal(v.state, 'ok'); assert.equal(v.chip.value, '45% free'); assert.equal(v.chip.label, 'Memory') // 43 rounded to the nearest 5
  assert.equal(v.wide, true)
  const bars = v.sections.filter((s) => s.type === 'bars')
  assert.deepEqual(bars[0].rows.map((r) => r.name), ['java · 1', 'node · 3', 'git · 4']) // agent processes, biggest first; Slack is not one
  assert.equal(Math.round(bars[0].rows[0].pct), 34); assert.equal(bars[0].rows[0].text, '2.7 of 8 GB')
  assert.equal(bars.length, 1) // only agent processes: nothing about the user's own apps (Slack here)
  assert.deepEqual(v.sections.filter((s) => s.side === 'right').map((s) => s.type), ['bars', 'events'])
  assert.deepEqual(v.sections.filter((s) => s.side === 'left').map((s) => s.type), ['chart'])
  const ev = v.sections.find((s) => s.type === 'events').rows
  assert.equal(ev[0].title, 'Would stop java'); assert.equal(ev[0].dry, true); assert.equal(ev[1].title, 'awk') // newest first
})
t('lists: limit, "+N more", popover limit, hidden-in-popover sections', () => {
  const procs = Array.from({ length: 7 }, (_, i) => ({ pid: i, name: 'java', gb: 7 - i, class: 'java', cap: 8 })).concat([{ pid: 90, name: 'Docker', gb: 4, class: null, cap: null }])
  const v = tk.view(memguard, status({ procs, kills: Array.from({ length: 5 }, (_, i) => ({ t: i, name: 'x' + i, gb: 1, dry_run: false })) }), 1001)
  const [agents, stopped] = [v.sections[1], v.sections[2]]
  assert.equal(agents.rows.length, 4); assert.equal(agents.more, 3); assert.equal(agents.plimit, 3) // the hub shows 4 and "+3 more"; the popover will show 3
  assert.equal(agents.rows[0].value, 7) // biggest first
  assert.equal(agents.popover, true)
  assert.equal(stopped.rows.length, 3); assert.equal(stopped.more, 2); assert.equal(stopped.plimit, 2)
})
t('a real kill record (git, empty cmd and chain) is listed as Stopped', () => {
  const rec = { t: 1797623529.9, when: '2026-12-18 14:52:09', pid: 32978, name: 'git', class: 'tools', gb: 4.35, reason: 'over its tools cap of 3.0 GB', cap_gb: 3.0, level: 46, cmd: '', path: '/Library/Developer/CommandLineTools/usr/bin/git', chain: [], dry_run: false }
  const ev = tk.view(memguard, status({ kills: [rec] }), 1001).sections.find((s) => s.type === 'events')
  assert.equal(ev.rows.length, 1); assert.equal(ev.rows[0].title, 'git'); assert.equal(ev.rows[0].value, '4.35 GB'); assert.equal(ev.rows[0].dry, false)
})
t('chart: headline, bands, points', () => {
  const v = tk.view(memguard, status(), 1002), c = v.sections.find((s) => s.type === 'chart')
  assert.deepEqual(c.points, [58, 52, 47, 31, 25, 12, 40, 43]); assert.equal(c.head.text, '43%'); assert.equal(c.head.label, 'free')
  assert.deepEqual(c.bands, [{ at: 18, state: 'bad' }, { at: 30, state: 'warn' }]) // sorted, evaluated against the status
  assert.equal(c.caption, 'warn at 30% · stop at 18%'); assert.equal(c.min, 0); assert.equal(c.max, 100)
})
t('chart: garbage in the history is dropped, and no history is an empty chart', () => {
  const c = (h) => tk.view(memguard, status({ history: h }), 1002).sections.find((s) => s.type === 'chart')
  assert.deepEqual(c([1, 'x', null, NaN, 3, {}, Infinity]).points, [1, 3]); assert.deepEqual(c('no').points, []); assert.deepEqual(c(undefined).points, [])
  assert.equal(c(Array.from({ length: 500 }, (_, i) => i)).points.length, 200) // at most 200 points
})
t('memguard: empty lists use their template text', () => {
  const v = tk.view(memguard, status({ procs: [], kills: [] }), 1001)
  assert.equal(v.sections.filter((s) => s.type === 'bars')[0].empty, 'None running')
  assert.equal(v.sections.find((s) => s.type === 'events').empty, 'Nothing')
})
t('memguard: states', () => {
  assert.equal(tk.view(memguard, status({ level: 25 }), 1001).state, 'warn')
  assert.equal(tk.view(memguard, status({ level: 12 }), 1001).state, 'bad')
  assert.equal(tk.view(memguard, status({ dry_run: true }), 1001).state, 'dry-run')
  assert.equal(tk.view(memguard, status({ level: 12, dry_run: true }), 1001).state, 'bad') // first matching rule wins
})
t('memguard: stale heartbeat wins and says stopped', () => { const v = tk.view(memguard, status(), 1000 + 16); assert.equal(v.state, 'stale'); assert.equal(v.chip.value, 'stopped'); assert.equal(v.note, 'Stopped'); assert.equal(Math.round(v.age), 16) })
t('memguard: no status means off, and no crash', () => { const v = tk.view(memguard, null); assert.equal(v.state, 'off'); assert.equal(v.chip, null) })
t('memguard: actions follow the mode', () => {
  assert.deepEqual(tk.view(memguard, status(), 1001).actions.map((a) => a.label), ['Switch to dry run'])
  assert.deepEqual(tk.view(memguard, status({ dry_run: true }), 1001).actions.map((a) => a.label), ['Enforce again'])
})
t('a status with garbage in it does not throw', () => { for (const s of [{}, { at: 'x' }, { at: 1, level: 'high', procs: 'no', kills: 5 }, { at: 1, procs: [null, 3, {}] }, []]) assert.doesNotThrow(() => tk.view(memguard, s, 2)) })

// ---- a second tool, unlike memguard: no run, rows and text sections, a bad expression, a custom stale limit
const other = { id: 'lane', title: 'Heavy lane', status: 'lane/status.json', stale_after_s: 5,
  chip: { label: 'Lane', value: 'running', format: '{value} running' }, state: [{ when: 'queued > 2', is: 'warn' }],
  sections: [{ type: 'rows', title: 'Now', rows: [{ k: 'Holder', v: '{holder.cmd}' }, { k: 'Queued', v: '{queued}' }] }, { type: 'text', text: 'Slot {slot}', when: 'slot != null' }, { type: 'meter', label: 'Bad', value: 'a +' }] }
t('second tool: rows, text, conditional section, broken expression survives', () => {
  assert.ok(tk.validateManifest(other).ok)
  const v = tk.view(other, { at: 10, running: 1, queued: 3, holder: { cmd: 'mvn test' }, slot: 0 }, 11)
  assert.equal(v.state, 'warn'); assert.equal(v.chip.value, '1 running')
  assert.deepEqual(v.sections[0].rows, [{ k: 'Holder', v: 'mvn test' }, { k: 'Queued', v: '3' }])
  assert.equal(v.sections[1].text, 'Slot 0'); assert.equal(v.sections[2].pct, null) // the broken meter shows nothing, the rest still renders
  assert.equal(tk.view(other, { at: 10, running: 0, queued: 0 }, 11).sections.some((s) => s.type === 'text'), false) // `when` hides it
  assert.equal(tk.view(other, { at: 10, running: 1 }, 16).state, 'stale') // 6 s > its own limit of 5
})

// ---- ordering for the bar
t('sorting, planning and the worst state', () => {
  const mk = (id, state) => ({ id, title: id, state })
  const list = [mk('d', 'ok'), mk('b', 'warn'), mk('a', 'bad'), mk('e', 'off'), mk('c', 'stale'), mk('f', 'dry-run')]
  assert.deepEqual(tk.sortTools(list).map((x) => x.id), ['a', 'c', 'b', 'f', 'd', 'e'])
  const p = tk.barPlan(list, 3); assert.deepEqual(p.shown.map((x) => x.id), ['a', 'c', 'b']); assert.equal(p.more, 2) // off is never in the bar
  assert.equal(tk.worst(list), 'bad'); assert.equal(tk.worst([mk('x', 'ok'), mk('y', 'off')]), 'ok'); assert.equal(tk.worst([]), 'off')
})
t('redraw key ignores the heartbeat age', () => { const a = tk.view(memguard, status(), 1001), b = tk.view(memguard, status(), 1003); assert.notEqual(a.age, b.age); assert.equal(tk.keyOf(a), tk.keyOf(b)) })

t('an events section can name a tone per row; without one the row has none', () => {
  const m = { id: 'x', title: 'X', status: 'x/s.json', sections: [{ type: 'events', list: 'l', tone: 'tone', title_text: '{n}' }, { type: 'events', list: 'l', title_text: '{n}' }] }
  const v = tk.view(m, { at: 1000, l: [{ n: 'a', tone: 'warn' }] }, 1001)
  assert.equal(v.sections[0].rows[0].tone, 'warn'); assert.equal(v.sections[1].rows[0].tone, '')
})

t('developer must be a boolean', () => { assert.equal(tk.validateManifest({ id: 'x', title: 'X', status: 'x/s.json', developer: 'yes' }).ok, false); assert.equal(tk.validateManifest({ id: 'x', title: 'X', status: 'x/s.json', developer: true }).ok, true) })

process.stdout.write(passed + ' tests passed' + (process.exitCode ? ', some FAILED' : '') + '\n')
