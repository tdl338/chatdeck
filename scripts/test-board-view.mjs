#!/usr/bin/env node
// Renders the Board tab of the coordination view (lib/coord.js boardView) with stubs for the UI modules that Herdr
// provides at run time. Every child passed to a builder is checked: a theme object or any other non-view value
// passed as a child fails the test (that was a real bug: chip(t, label) passed the theme). Also checks the card
// chips (after, ask, stage), the details view, and an old-style task with none of the new fields.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { readdirSync, readFileSync } from 'node:fs'

// The stub modules, as source text. A builder records what it is given as children and returns itself for every method.
const BUILDER = `
const make = () => {
  const rec = { children: [] }
  const p = new Proxy({}, { get(_t, k) {
    if (k === '__rec') return rec
    if (k === 'child') return (...a) => { rec.children.push(...a); return p }
    if (k === 'children') return (arr) => { rec.children.push(...arr); return p }
    if (k === 'when') return (cond, fn) => (cond ? fn(p) : p)
    if (typeof k === 'symbol') return undefined
    return () => p
  } })
  return p
}
`
const THEME = `export const theme = new Proxy({}, { get: (_t, k) => (typeof k === 'string' && k !== '__rec' ? '#' + k : undefined) })`
// Every name the lib files import from the three packages becomes an export of its stub (a builder function, a class for View,
// the theme for herdr, or a no-op), so any module that loads in Herdr also loads here.
const libDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'lib')
const names = { 'gpui-kit': new Set(), 'gpui-base': new Set(), herdr: new Set() }
for (const f of readdirSync(libDir).filter((x) => x.endsWith('.js'))) {
  const src = readFileSync(join(libDir, f), 'utf8')
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*["'](gpui-kit|gpui-base|herdr)["']/g)) for (const n of m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) names[m[2]].add(n)
}
const stubFor = (pkg) => [...names[pkg]].map((n) => {
  if (pkg === 'herdr') return n === 'theme' ? THEME : 'export const ' + n + ' = () => undefined;'
  if (n === 'View') return 'export class View {}'
  if (n === 'InputState' || n === 'TextareaState' || n === 'PathBuilder') return 'export class ' + n + ' {}'
  if (n === 'Input' || n === 'Textarea') return 'export const ' + n + ' = { new: () => make() };'
  return 'export const ' + n + ' = () => make();'
}).join('\n')
const STUBS = { 'gpui-kit': BUILDER + stubFor('gpui-kit'), 'gpui-base': BUILDER + stubFor('gpui-base'), herdr: BUILDER + stubFor('herdr') }
const hook = `
const STUBS = ${JSON.stringify(STUBS)};
export async function resolve(spec, ctx, next) { if (spec in STUBS) return { url: 'stub:' + spec, shortCircuit: true }; return next(spec, ctx) }
export async function load(url, ctx, next) { if (url.startsWith('stub:')) return { format: 'module', source: STUBS[url.slice(5)], shortCircuit: true }; return next(url, ctx) }
`
register('data:text/javascript,' + encodeURIComponent(hook))

const { Coord } = await import(pathToFileURL(join(libDir, 'coord.js')).href)
const { theme } = await import('herdr')

// Everything a rendered tree says: the strings in it, and the children that are not views (which must not exist).
const texts = (x, out = [], bad = []) => {
  if (typeof x === 'string') out.push(x)
  else if (x && x.__rec) for (const c of x.__rec.children) texts(c, out, bad)
  else if (x !== null && x !== undefined && typeof x !== 'number' && typeof x !== 'boolean') bad.push(x)
  return { out, bad }
}
const render = (view, tasks, openId = null) => {
  const c = Object.create(Coord.prototype)
  Object.assign(c, { board: { tasks }, tab: 'board', taskFor: null, taskOpen: openId, taskIn: null, boardErr: null })
  const { out, bad } = texts(c.boardView(theme, []))
  assert.equal(bad.length, 0, 'a non-view child was passed to a builder: ' + String(bad[0]).slice(0, 80))
  return out
}

const rich = [
  { id: 'T0', title: 'Earlier', status: 'done', owner: null, after: null, history: [], updated: new Date().toISOString(), result: 'old result' },
  { id: 'T1', title: 'Rich task', status: 'todo', owner: null, after: 'T0', request: 'A1', stage: 'done', brief: 'Long brief text', done_when: ['npm test', 'node scripts/x.mjs'], spec: '/x/spec.md', notes: 'n', history: [], updated: new Date().toISOString() },
  { id: 'T2', title: 'Finished with fields', status: 'done', owner: null, after: null, history: [], updated: new Date().toISOString(), done: { summary: 'did it', commit: 'abc1234', files: ['a.mjs', 'b.mjs'], tests: 'test-x: 5 pass', unverified: 'the UI', risks: 'gate path' } },
]
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

t('the board renders for new and rich tasks, with after and ask chips and the stage', () => {
  const out = render(null, rich)
  assert.ok(out.includes('after T0'), 'after chip: ' + out.join(' | ').slice(0, 300))
  assert.ok(out.includes('ask A1'), 'ask chip')
  assert.ok(out.includes('done'), 'stage chip shows the stage')
  assert.ok(out.includes('Rich task'))
})

t('an old-style task (no new fields) renders without error', () => {
  const out = render(null, [{ id: 'T9', title: 'Old', status: 'todo', owner: null, after: null, history: [], updated: new Date().toISOString() }])
  assert.ok(out.includes('Old'))
  assert.ok(!out.some((s) => /^after |^ask /.test(s)))
})

t('the details view shows brief, done-when, spec, after, and the done fields', () => {
  const out = render(null, rich, 'T1')
  for (const want of ['Task details', 'Brief', 'Long brief text', 'Done when', '[ ] npm test', 'Spec', '/x/spec.md', 'Ask', 'A1', 'After', 'T0 (done)']) assert.ok(out.includes(want) || out.some((s) => s.includes(want)), 'missing in details: ' + want)
  const done = render(null, rich, 'T2')
  for (const want of ['Commit', 'abc1234', 'Files', 'a.mjs, b.mjs', 'Tests', 'test-x: 5 pass', 'Unverified', 'the UI', 'Risks', 'gate path']) assert.ok(done.some((s) => s.includes(want)), 'missing in done details: ' + want)
})

t('T220: subtasks nest under their parent card (n/m accepted, mini-rows), the header counts roots, old "T9 part:" rows nest too', () => {
  const now = new Date().toISOString(), base = { owner: null, after: null, history: [], updated: now }
  const tasks = [{ ...base, id: 'T9', title: 'Parent', status: 'doing', owner: 'dev' },
    { ...base, id: 'T10', title: 'Child one', status: 'done', parent: 'T9', root: 'T9', owner: 'ops' },
    { ...base, id: 'T11', title: 'Child two', status: 'doing', parent: 'T9', root: 'T9', step: 2 },
    { ...base, id: 'T12', title: 'T9 part: old helper part', status: 'review', owner: 'h1' }]
  const out = render(null, tasks)
  assert.ok(out.includes('1/3 accepted'), out.join('|'))
  assert.ok(out.includes('2. Child two') && out.includes('T12'), 'mini-rows with ids and step')
  assert.ok(out.some((x) => /^1 task \(\+3 sub\)/.test(x)), 'header counts roots: ' + out.find((x) => /task/.test(x)))
  assert.equal(out.filter((x) => x === 'Child one').length, 1, 'a nested child shows once, as its mini-row, not also as its own card')
})
t('T220: a large nested board (300 tasks) renders in linear time', () => {
  const now = new Date().toISOString(), tasks = []
  for (let i = 0; i < 60; i++) { tasks.push({ id: 'T' + (i * 5 + 1), title: 'Root ' + i, status: ['todo', 'doing', 'review', 'blocked', 'done'][i % 5], owner: 'dev', after: null, history: [], updated: now })
    for (let j = 2; j <= 5; j++) tasks.push({ id: 'T' + (i * 5 + j), title: 'Kid ' + i + '.' + j, status: 'doing', parent: 'T' + (i * 5 + 1), root: 'T' + (i * 5 + 1), owner: null, after: null, history: [], updated: now }) }
  const t0 = performance.now(); const out = render(null, tasks); const ms = performance.now() - t0
  assert.equal(out.filter((x) => /accepted$/.test(x)).length, 60)
  assert.ok(ms < 2000, 'rendered 300 tasks in ' + Math.round(ms) + ' ms')
  console.log('  300-task nested board rendered in ' + Math.round(ms) + ' ms (stub builders)')
})

await t('T220: the Graph labels a parent-owner -> child-owner edge with the child id (and step) with no messages yet, and shows "T9 · 1/2" under the owner', async () => {
  const kit = await import('gpui-kit'), chain = new Proxy({}, { get: (_t, k) => (k === 'build' ? () => ({}) : () => chain) })
  kit.PathBuilder.stroke = () => chain; globalThis.window = { ...(globalThis.window || {}), paint_path: () => kit.div() }
  const c = Object.create(Coord.prototype)
  const now = new Date().toISOString()
  Object.assign(c, { size: { width: 1000, height: 700 }, board: { tasks: [
    { id: 'T9', title: 'Parent', status: 'doing', owner: 'dev', history: [], updated: now },
    { id: 'T10', title: 'Docs', status: 'doing', owner: 'ops', parent: 'T9', root: 'T9', step: 2, history: [], updated: now },
    { id: 'T11', title: 'Done kid', status: 'done', owner: 'qa', parent: 'T9', root: 'T9', history: [], updated: now }] },
    pair: null, cardMenu: null, edgeCounts: () => [], statusText: () => 'idle', memberInfo: () => ({}), memberTip: () => '', longRun: () => null, resumable: () => [], stoppedNames: () => new Set(), teamId: () => 'tm', waitingOn: () => [] })
  const ms = [{ name: 'lead', role: 'lead', address: 't1', status: 'idle', model: 'opus', effort: 'high' }, ...['dev', 'ops', 'qa'].map((n, i) => ({ name: n, role: 'implementer', address: 't' + (i + 2), parent: 't1', status: 'idle', model: 'sonnet', effort: 'medium' }))]
  const { out, bad } = texts(c.graph(theme, ms))
  assert.equal(bad.length, 0, 'non-view child')
  assert.ok(out.includes('T10 · step 2'), 'edge label: ' + out.join('|'))
  assert.ok(!out.some((x) => /T11/.test(x)), 'an accepted child draws no edge')
  assert.ok(out.some((x) => /sonnet · medium · T9 · 1\/2/.test(x)), 'under dev: ' + out.filter((x) => /sonnet/.test(x)).join('|'))
})

console.log('board view: ' + passed + ' tests passed')
