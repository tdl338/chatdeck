#!/usr/bin/env node
// What the Skills window shows and does (specs/skills-window.md; lib/skills.js draws it). It asks Claude Code's own plugin commands and prints
// one line of JSON.   node skills.mjs list | on | off | update | remove | add   ['{"id":"name@list"}']   or   search '{"q":"words"}'
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { stopTree, quoted, isMain, answer, WIN } from './program.mjs'
import { readJson } from './store.mjs'
import { recover } from './nightshift.mjs'
import { runningFile } from './nightstate.mjs'

const ID = /^[\w.-]+@[\w.-]+$/
const OWN = new Set(['chatdeck-team', 'team-digest', 'design-board', 'improvement-round'])
export const OFFICIAL = 'claude-plugins-official'; const OFFICIAL_REPO = 'anthropics/claude-plugins-official'
/** Read before they were put here (2026-12-26); read a new one the same way before adding it. */
export const SUGGESTED = [
  { name: 'mattpocock-skills', by: 'Matt Pocock', what: 'Helps you plan before building: it questions your idea, writes specs, tests and reviews. A few of its skills write to GitHub issues, only when you type them yourself.' },
  { name: 'frontend-design', by: 'Anthropic', what: 'Makes pages and screens look designed, not generic.' },
  { name: 'skill-creator', by: 'Anthropic', what: 'Helps you make and test skills of your own. Its tests start Claude, which uses some of your allowance.' },
].map((x) => ({ id: x.name + '@' + OFFICIAL, ...x }))
/** Runs `claude plugin …`; before: options that come ahead of the word plugin. { ok, out, err } */
export function claudePlugin(args, env = process.env, claude = ['claude'], ms = 120000, before = []) {
  return new Promise((done) => {
    let out = '', err = ''
    const c = spawn(quoted(claude[0]), [...claude.slice(1), ...before, 'plugin', ...args].map(quoted), { cwd: homedir(), env, shell: WIN, windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] })
    c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { err += d })
    const late = setTimeout(() => { err = 'It took too long.'; stopTree(c) }, ms), end = (r) => { clearTimeout(late); done(r) } // cleared, or it would keep this program open
    c.on('error', (e) => end({ ok: false, out, err: e.message, missing: e.code === 'ENOENT' })); c.on('close', (code) => end({ ok: code === 0, out, err }))
  })
}
/** What `claude plugin details` says is inside, or null when it can't be read: then the window says so rather than "nothing". */
export function inside(text) {
  const n = (name) => { const m = new RegExp('^\\s*' + name + ' \\((\\d+)\\)', 'm').exec(text); return m ? Number(m[1]) : null }
  const x = { skills: n('Skills'), agents: n('Agents'), hooks: n('Hooks'), servers: n('MCP servers'), helpers: n('LSP servers') }
  if (Object.values(x).some((v) => v == null)) return null
  const cost = /Always-on:\s*~?<?\s*([\d.,]+)(k?)\s*tok/i.exec(text), what = /^\s*Description:\s*(.+)$/m.exec(text)
  return { ...x, version: /^\S+ (\S+)\s*$/m.exec(text.trimStart().split('\n')[0])?.[1] ?? null, tokens: cost ? Math.round(Number(cost[1].replace(/,/g, '')) * (cost[2] ? 1000 : 1)) : null, what: what ? what[1].trim() : '' }
}
/** Where a plugin comes from decides what can be done with it here. */
export const kindOf = (p) => (p.scope === 'user' ? 'yours' : p.scope === 'synced' ? 'account' : p.scope === 'managed' ? 'managed' : 'project')
/** Single skills in the skills folder: only shown. */
export function singles(env = process.env) {
  const dir = join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills'); let names = []; try { names = readdirSync(dir).sort() } catch {}
  return names.flatMap((n) => {
    let head; try { head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(join(dir, n, 'SKILL.md'), 'utf8'))?.[1] ?? '' } catch { return [] }
    const at = (k) => (new RegExp('^' + k + ':[ \\t]*(?:[>|][-+]?[ \\t]*\\r?\\n[ \\t]+)?(.+)$', 'm').exec(head)?.[1] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2')
    return [{ name: at('name') || n, what: at('description'), own: OWN.has(n) }]
  })
}
const nightOn = (env) => { try { recover(env) } catch {} return Boolean(readJson(runningFile(env))) }
async function installed(env, claude) {
  const r = await claudePlugin(['list', '--json'], env, claude, 60000); let l = null; try { l = JSON.parse(r.out) } catch {}
  if (!r.ok || !Array.isArray(l)) return { why: r.missing || /not recognized|not found/i.test(r.err) ? 'Claude Code wasn\'t found on this computer.' : 'Claude Code couldn\'t list its plugins. ' + firstLine(r.err || r.out) }
  return { list: l.filter((p) => ID.test(p?.id ?? '') && !p.id.endsWith('@builtin')).map((p) => ({ id: p.id, name: p.id.split('@')[0], from: p.id.split('@')[1], version: p.version || '', path: p.installPath || '', on: Boolean(p.enabled), kind: kindOf(p), unused: Boolean(p.noteDetails?.some((x) => /shadowed/.test(x.type))), needs: Boolean(p.hasUserConfig), broken: Boolean(p.errors?.length) })) }
}
const firstLine = (s) => String(s).replace(/\u001b\[[\d;]*m/g, '').trim().split('\n').pop().replace(/^[×✘✖]\s*/, '').slice(0, 240)
const RISK = ['hooks', 'servers', 'helpers']
/** What is inside an installed plugin. Asked by its id, Claude Code describes the newest one on the list, which may not be the installed one yet; asked for its
 *  folder, it describes the installed one, without what only the list says about it. The same version: the first. Else the installed one, with the higher of the
 *  two for what starts by itself or connects: rather a warning too many. here: only what is known about the installed one. */
async function look(p, env, claude) {
  const read = async (args, before) => { const d = await claudePlugin(args, env, claude, 30000, before); return d.ok ? inside(d.out) : null }
  const [listed, here] = await Promise.all([read(['details', p.id]), p.path ? read(['details', p.name + '@inline'], ['--plugin-dir', p.path]) : null])
  if (!here || (listed && listed.version === p.version)) return { here: listed, shown: listed }
  return { here, shown: { ...here, ...Object.fromEntries(RISK.map((k) => [k, Math.max(here[k], listed?.[k] ?? 0)])) } }
}
/** Everything in the window: { night, plugins, singles } or with why when the plugins can't be read. */
export async function list(env = process.env, claude = ['claude']) {
  const r = await installed(env, claude), out = { night: nightOn(env), plugins: r.list || [], suggested: r.list ? SUGGESTED.filter((x) => !r.list.some((p) => p.name === x.name)) : [], singles: singles(env), ...(r.why ? { why: r.why } : {}) }
  const todo = out.plugins.filter((p) => !p.unused); await Promise.all([1, 2, 3, 4].map(async () => { for (let p; (p = todo.shift());) { p.inside = (await look(p, env, claude)).shown; delete p.path } }))
  out.plugins.sort((a, b) => a.name.localeCompare(b.name)); return out
}
/** Makes sure the official list is there and is really Anthropic's. null when it is, or why not. */
async function official(env, claude) {
  const find = async () => { const r = await claudePlugin(['marketplace', 'list', '--json'], env, claude, 60000); try { return JSON.parse(r.out).find((x) => x.name === OFFICIAL) || null } catch { return undefined } }
  let m = await find(); if (m === null) { const r = await claudePlugin(['marketplace', 'add', OFFICIAL_REPO], env, claude); m = await find(); if (!m) return 'Couldn\'t fetch the official list. ' + firstLine(r.err || r.out) }
  if (!m) return 'Claude Code isn\'t there or couldn\'t say which lists it has.'
  return m.source === 'github' && m.repo === OFFICIAL_REPO ? null : 'The list called ' + OFFICIAL + ' on this computer isn\'t Anthropic\'s, so Chatdeck doesn\'t use it.'
}
async function offered(env, claude) {
  const why = await official(env, claude); if (why) return { why }
  // Claude Code also mixes in a much wider directory (anthropic-plugin-directory, thousands of entries); only the official list counts here.
  const r = await claudePlugin(['list', '--available', '--json'], env, claude, 60000); try { return { list: JSON.parse(r.out).available.filter((x) => x.marketplaceName === OFFICIAL && ID.test(x.pluginId) && x.pluginId === x.name + '@' + OFFICIAL) } } catch { return { why: 'The official list couldn\'t be read. ' + firstLine(r.err) } }
}
/** Who is behind an entry: the GitHub account it is fetched from. What the list keeps itself: Anthropic's own, or added to the list for someone else. */
export function maker(source) {
  if (typeof source === 'string') return source.startsWith('./plugins/') ? 'Anthropic\'s own collection' : 'Kept in Anthropic\'s list'
  const g = /github\.com[/:]([\w.-]+)\//.exec(source?.url || '')?.[1] || /^([\w.-]+)\//.exec(source?.repo || '')?.[1]; return g ? 'From ' + g + ' on GitHub' : 'Maker not given'
}
/** Entries with all the words, the best first: the name itself, then words in the name, then how many people have it. */
export function found(all, q, max = 20) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8); if (!words.length) return { hits: [], total: 0 }
  const rank = (x) => { const n = x.name.toLowerCase(); return n === words.join('-') ? 3 : words.every((w) => n.includes(w)) ? 2 : words.some((w) => n.includes(w)) ? 1 : 0 }
  const l = all.filter((x) => { const t = (x.name + ' ' + (x.description || '')).toLowerCase(); return words.every((w) => t.includes(w)) }).map((x) => ({ x, r: rank(x) })).sort((a, b) => b.r - a.r || (b.x.installCount || 0) - (a.x.installCount || 0) || a.x.name.localeCompare(b.x.name))
  return { total: l.length, hits: l.slice(0, max).map(({ x }) => ({ id: x.pluginId, name: x.name, what: String(x.description || '').replace(/\s+/g, ' ').replace(/^(.{260})\S*\s.*$/, '$1…'), by: maker(x.source), count: x.installCount || null })) }
}
export async function search(q, env = process.env, claude = ['claude']) { const r = await offered(env, claude); return r.why ? { ok: false, why: r.why } : { ok: true, of: r.list.length, ...found(r.list, q) } }
/** Installs one plugin from the official list and switches it off at once, with anything it brought along. What can't be switched off is removed again. */
export async function add(id, env = process.env, claude = ['claude']) {
  if (nightOn(env)) return { ok: false, why: 'A Night Shift is running. You can add plugins when it has ended.' }
  if (!ID.test(id ?? '') || !id.endsWith('@' + OFFICIAL)) return { ok: false, why: 'Chatdeck only installs from the official list.' }
  const [o, before] = await Promise.all([offered(env, claude), installed(env, claude)]); if (o.why || before.why) return { ok: false, why: o.why || before.why }
  if (before.list.some((x) => x.id === id)) return { ok: false, why: 'You already have it.' }
  const e = o.list.find((x) => x.pluginId === id); if (!e) return { ok: false, why: 'It isn\'t in the official list any more.' }
  const own = 'It wants to run a command of its own to install. Chatdeck doesn\'t allow that.'; if (e.source?.source === 'command') return { ok: false, why: own }
  const run = (...a) => claudePlugin(a, env, claude, 180000), r = await run('install', id, '--scope', 'user', '--json'); let x = null; try { x = JSON.parse(r.out.trim().split('\n')[0]) } catch {}
  const fresh = async () => { const l = (await installed(env, claude)).list; return l && l.filter((p) => p.kind === 'yours' && !before.list.some((b) => b.id === p.id && b.kind === 'yours')) }
  let l = await fresh(); for (const p of l || [{ id }]) await run('disable', p.id, '--scope', 'user'); l = await fresh()
  if (r.ok && x?.outcome === 'ok' && l?.some((p) => p.id === id) && l.every((p) => !p.on)) return { ok: true, id, also: l.filter((p) => p.id !== id).map((p) => p.name) }
  for (const p of l || [{ id }]) await run('uninstall', p.id, '--scope', 'user'); l = await fresh()
  return { ok: false, why: (x?.shownCommand ? own : r.ok ? 'It couldn\'t be switched off after installing.' : 'It couldn\'t be installed. ' + firstLine(x?.message || r.err || r.out)) + (l?.length === 0 ? '' : ' Check under Plugins whether ' + (l || [{ name: id.split('@')[0] }]).map((p) => p.name).join(', ') + ' is still there, and remove it.') }
}
/** Does one thing to one installed plugin, then looks whether it really happened. */
export async function change(word, id, env = process.env, claude = ['claude']) {
  if (nightOn(env)) return { ok: false, why: 'A Night Shift is running. You can change plugins when it has ended.' }
  const before = await installed(env, claude); if (before.why) return { ok: false, why: before.why }
  const p = before.list.find((x) => x.id === id && ['yours', 'account'].includes(x.kind) && !x.unused); if (!p) return { ok: false, why: 'That plugin isn\'t installed, or can\'t be changed here.' }
  if (p.kind === 'account' && !['on', 'off'].includes(word)) return { ok: false, why: 'This plugin comes from your Claude account. It is updated and removed there.' }
  const run = (...a) => claudePlugin(a, env, claude), scope = p.kind === 'yours' ? ['--scope', 'user'] : []
  // The same plugin can also come from the Claude account. Only one is used: when this one goes, that one takes its place.
  const twin = (l) => l.some((x) => x.name === p.name && x.id !== id && x.on && !x.unused)
  if (word === 'on' || word === 'off') {
    const r = await run(word === 'on' ? 'enable' : 'disable', id, ...scope), l = (await installed(env, claude)).list || [], q = l.find((x) => x.id === id && x.kind === p.kind)
    return q && q.on === (word === 'on') ? { ok: true, twin: word === 'off' && twin(l) } : { ok: false, why: 'It couldn\'t be switched ' + word + '. ' + firstLine(r.err || r.out) }
  }
  if (word === 'remove') { const r = await run('uninstall', id, ...scope), q = await installed(env, claude); return q.list && !q.list.some((x) => x.id === id && x.kind === 'yours') ? { ok: true, twin: twin(q.list) } : { ok: false, why: 'It couldn\'t be removed. ' + firstLine(r.err || r.out) } }
  if (word === 'update') {
    const was = (await look(p, env, claude)).here, m = await run('marketplace', 'update', p.from), r = await run('update', id, ...scope, '--json'); let x = null; try { x = JSON.parse(r.out.trim().split('\n').pop()) } catch {}
    if (!r.ok || x?.outcome !== 'ok') return { ok: false, why: 'It couldn\'t be updated. ' + (x?.shownCommand ? 'It wants to run a command of its own; Chatdeck doesn\'t allow that.' : firstLine(x?.message || r.err || r.out)) }
    if (x.updateOutcome === 'up_to_date') return m.ok ? { ok: true, same: true, version: x.newVersion } : { ok: false, why: 'Couldn\'t look for a newer version. ' + firstLine(m.err || m.out) }
    // An update may bring programs or connections that weren't there when it was turned on.
    const q = (await installed(env, claude)).list?.find((y) => y.id === id && y.kind === 'yours'), is = q && (await look(q, env, claude)).shown; return { ok: true, version: x.newVersion, more: !is || RISK.some((k) => is[k] > (was?.[k] ?? 0)) }
  }
  return { ok: false, why: 'Unknown word.' }
}
if (isMain(import.meta.url)) answer((w, o) => (w === 'list' ? list() : w === 'search' ? search(o.q) : w === 'add' ? add(o.id) : change(w, o.id)))
