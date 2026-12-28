// Shared by the render tests: loads Chatdeck's view modules in node with stubs for the three packages Herdr provides at run time
// (gpui-kit, gpui-base, herdr). Builders (div, h_flex, svg ...) record every method call and child, so a test asserts on the tree.
//   const { load, host, find, findAll, texts, called } = await stubUi()
//   host.set({ shared: { 'chatdeck.mode': 'coord' }, terminals: [...] })   // what herdr's shared()/terminals()/spaces()/layout()/settings() answer
//   const { Rail } = await load('rail.js'); const tree = render...
// Tree helpers: find(tree, id) the first node whose .id(...) is id; calls(node, 'bg') the argument lists of a method; texts(node) every string child;
// has(node, pred) any node; any non-view child (a theme object passed as a child) is reported by texts().bad.
import { register } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { readdirSync, readFileSync } from 'node:fs'

const BUILDER = `
const make = () => {
  const rec = { calls: [], children: [] }
  const p = new Proxy({}, { get(_t, k) {
    if (k === '__rec') return rec
    if (typeof k === 'symbol') return undefined
    if (k === 'child') return (...a) => { rec.calls.push(['child']); rec.children.push(...a); return p }
    if (k === 'children') return (arr) => { rec.calls.push(['children']); rec.children.push(...arr); return p }
    if (k === 'when') return (cond, fn) => { rec.calls.push(['when', cond]); return cond ? fn(p) : p }
    // Herdr refuses a view whose colour or id isn't a text, so a test must too.
    return (...a) => { if (['id', 'bg', 'text_color', 'border_color'].includes(k) && a[0] !== undefined && typeof a[0] !== 'string') throw new Error(k + ': expected a string, got ' + typeof a[0] + ' (' + String(a[0]) + ')'); rec.calls.push([k, ...a]); return p }
  } })
  return p
}
`
// herdr's functions answer from globalThis.__HOST (see host.set); theme answers '#<name>' for any colour name.
const HERDR_FN = (n) => `export const ${n} = (...a) => { const h = globalThis.__HOST || {}; if (n_ === 'shared') return (h.shared || {})[a[0]]; return typeof h['${n}'] === 'function' ? h['${n}'](...a) : (h['${n}'] ?? ${['terminals', 'spaces', 'agents', 'panes'].includes(n) ? '[]' : 'undefined'}) };`.replace(/n_/g, JSON.stringify(n))
const THEME = `export const theme = () => new Proxy({}, { get: (_t, k) => (typeof k === 'string' ? '#' + k : undefined) });`

export async function stubUi() {
  const libDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'lib')
  const names = { 'gpui-kit': new Set(), 'gpui-base': new Set(), herdr: new Set() }
  for (const f of [...readdirSync(libDir).filter((x) => x.endsWith('.js')).map((x) => join(libDir, x)), join(libDir, '..', '..', 'chatdeck-toast', 'main.js')]) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*["'](gpui-kit|gpui-base|herdr)["']/g)) for (const n of m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) names[m[2]].add(n)
  }
  const stubFor = (pkg) => [...names[pkg]].map((n) => {
    if (pkg === 'herdr') return n === 'theme' ? THEME : HERDR_FN(n)
    if (n === 'View') return 'export class View {}'
    if (['InputState', 'TextareaState'].includes(n)) return 'export class ' + n + ' { static new(o) { let v = ""; return { value: () => v, set_value(x) { v = x }, placeholder: o?.placeholder } } }'
    if (n === 'PathBuilder') return 'const pb = () => new Proxy({}, { get: (_t, k) => (k === "build" ? () => "path" : () => pb()) }); export const PathBuilder = { stroke: pb, fill: pb }'
    if (n === 'ScrollHandle') return 'export class ScrollHandle { static new() { return { scroll_to_item() {} } } }'
    if (n === 'SliderState') return 'export class SliderState { static new(o) { return { value: () => o.value, on() {} } } }'
    if (n === 'Input' || n === 'Textarea' || /^Slider/.test(n)) return 'export const ' + n + ' = { new: () => make() };'
    if (n === 'TextView') return 'export const TextView = { markdown: () => make(), html: () => make() };'
    return 'export const ' + n + ' = () => make();'
  }).join('\n')
  const STUBS = { 'gpui-kit': BUILDER + stubFor('gpui-kit'), 'gpui-base': BUILDER + stubFor('gpui-base'), herdr: BUILDER + stubFor('herdr') }
  register('data:text/javascript,' + encodeURIComponent(`
const STUBS = ${JSON.stringify(STUBS)};
export async function resolve(spec, ctx, next) { if (spec in STUBS) return { url: 'stub:' + spec, shortCircuit: true }; return next(spec, ctx) }
export async function load(url, ctx, next) { if (url.startsWith('stub:')) return { format: 'module', source: STUBS[url.slice(5)], shortCircuit: true }; return next(url, ctx) }`))
  const host = { set: (h) => { globalThis.__HOST = h } }
  const load = (file) => import(pathToFileURL(join(libDir, file)).href)
  const kids = (n) => (n && n.__rec ? n.__rec.children : [])
  const walk = (n, fn) => { if (n && n.__rec) { if (fn(n) === true) return true; for (const c of n.__rec.children) if (walk(c, fn)) return true } return false }
  const calls = (n, name) => n.__rec.calls.filter((c) => c[0] === name).map((c) => c.slice(1))
  const find = (tree, id) => { let r = null; walk(tree, (n) => { if (calls(n, 'id').some((a) => a[0] === id)) { r = n; return true } }); return r }
  const has = (tree, pred) => walk(tree, pred)
  const texts = (x, out = [], bad = []) => {
    if (typeof x === 'string') out.push(x)
    else if (x && x.__rec) for (const c of x.__rec.children) texts(c, out, bad)
    else if (x !== null && x !== undefined && typeof x !== 'number' && typeof x !== 'boolean') bad.push(x)
    return { out, bad }
  }
  return { load, host, find, has, calls, kids, texts }
}
