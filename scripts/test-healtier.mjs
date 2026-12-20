#!/usr/bin/env node
// Tests for self-heal risk tiers (bin/healtier.mjs): fixture branches for each class, the local-only auto-merge, and the tier_install switch.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const T = await import(pathToFileURL(join(ROOT, 'mods/chatdeck/bin/healtier.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { process.stderr.write('FAIL ' + name + '\n' + (e.stack || e) + '\n'); process.exitCode = 1 } }
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'healtier-')))
const g = (a, o = {}) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8', ...o })
const sh = (...a) => { const r = g(a); if (r.status !== 0) throw new Error(a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
const put = (f, s) => { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), s) }
const KNOWN = (tools, rest = '') => `// known\nexport const KNOWN_RECORDS = new Set(['a', 'b'])\nexport const KNOWN_TOOLS = new Set([${tools.map((x) => `'${x}'`).join(', ')}]) // tools\n${rest}export function handledNow(k) { return KNOWN_TOOLS.has(k) }\n`
sh('init', '-q', '-b', 'main'); sh('config', 'user.email', 'a@b.c'); sh('config', 'user.name', 'T')
put('mods/chatdeck/bin/known.mjs', KNOWN(['Read', 'Edit'])); put('CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- one\n'); put('scripts/test-x.mjs', 'console.log(1)\n'); put('mods/chatdeck/bin/transcript.mjs', 'export const a = 1\n'); put('mods/chatdeck/bin/taskgate.mjs', 'export const g = 1\n')
sh('add', '-A'); sh('commit', '-q', '-m', 'base')
const branch = (name, edit) => { sh('checkout', '-q', '-b', name, 'main'); edit(); sh('add', '-A'); sh('commit', '-q', '--allow-empty', '-m', name); sh('checkout', '-q', 'main') }
const addTool = (tools = ['Read', 'Edit', 'NewTool']) => put('mods/chatdeck/bin/known.mjs', KNOWN(tools))
const addTest = () => put('scripts/test-x.mjs', 'console.log(1)\nconsole.log(2)\n'), addLog = () => put('CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- one\n- two\n')
const low = () => { addTool(); addTest(); addLog() }
branch('heal/low', low)
branch('heal/remove-name', () => { addTool(['Read']); addTest(); addLog() })
branch('heal/logic-in-known', () => { put('mods/chatdeck/bin/known.mjs', KNOWN(['Read', 'Edit', 'N'], 'export const x = 2\n')); addTest(); addLog() })
branch('heal/other-file', () => { low(); put('mods/chatdeck/bin/transcript.mjs', 'export const a = 2\n') })
branch('heal/no-test', () => { addTool(); addLog() })
branch('heal/no-changelog', () => { addTool(); addTest() })
branch('heal/test-edited', () => { addTool(); put('scripts/test-x.mjs', 'console.log(3)\n'); addLog() })
branch('heal/gate', () => { low(); put('mods/chatdeck/bin/taskgate.mjs', 'export const g = 2\n') })
branch('heal/set-with-code', () => { put('mods/chatdeck/bin/known.mjs', KNOWN(['Read', 'Edit'].concat(["x'); evil('"]))); addTest(); addLog() })
branch('heal/empty', () => {})
const tier = (b) => T.classifyBranch((a, o) => g(a, o), 'main', b)

await t('LOW: only names added to known.mjs, with a test and a changelog line', () => { const r = tier('heal/low'); assert.equal(r.tier, 'LOW', r.why); assert.match(r.why, /only adds names/) })
await t('MEDIUM: a name removed, other code in known.mjs, another file, no test, no changelog line, an edited test line', () => {
  for (const [b, re] of [['remove-name', /removed from KNOWN_TOOLS: Edit/], ['logic-in-known', /outside its name lists/], ['other-file', /changes mods\/chatdeck\/bin\/transcript\.mjs/], ['no-test', /no test added/], ['no-changelog', /no changelog line/], ['test-edited', /lines removed or changed/]]) {
    const r = tier('heal/' + b); assert.equal(r.tier, 'MEDIUM', b + ': ' + r.why); assert.match(r.why, re, b)
  }
})
await t('a set holding anything but plain names is not LOW', () => { const r = tier('heal/set-with-code'); assert.notEqual(r.tier, 'LOW', r.why) })
await t('HIGH: the gate (or heal, team code, install, release, hooks), even next to a LOW change', () => { const r = tier('heal/gate'); assert.equal(r.tier, 'HIGH'); assert.match(r.why, /taskgate/) })
await t('an empty branch is flagged empty and never merged', () => { assert.equal(tier('heal/empty').empty, true) })
await t('knownSets: comments, double quotes and several sets', () => {
  assert.equal(T.onlyAddsNames('const A = new Set(["a", // x\n "b"])\nconst B = new Set([])\n', 'const A = new Set(["a", "b", "c"])\nconst B = new Set([\'z\'])\n'), null)
  assert.match(T.onlyAddsNames('const A = new Set(["a"])\n', 'const A = new Set([])\n'), /removed/)
  assert.match(T.onlyAddsNames('const A = new Set(["a"])\n', 'const A = new Set(["a"])\nconst B = new Set([])\n'), /outside|new set/)
})
await t('auto-merge: only heal/auto moves, no checkout is touched, there is no remote, a second branch stacks, repeating does nothing', () => {
  const mainBefore = sh('rev-parse', 'main'), headBefore = sh('rev-parse', 'HEAD'), statusBefore = sh('status', '--porcelain')
  const m = T.mergeIntoAuto((a, o) => g(a, o), 'main', 'heal/low', { name: 'Bot', email: 'bot@x.y' })
  assert.ok(m.ok, m.why); assert.equal(sh('rev-parse', 'heal/auto'), m.sha)
  assert.equal(sh('rev-parse', 'main'), mainBefore); assert.equal(sh('rev-parse', 'HEAD'), headBefore); assert.equal(sh('status', '--porcelain'), statusBefore)
  assert.match(sh('show', 'heal/auto:mods/chatdeck/bin/known.mjs'), /NewTool/); assert.equal(sh('remote'), '')
  assert.equal(sh('log', '-1', '--format=%an <%ae>', 'heal/auto'), 'Bot <bot@x.y>'); assert.match(sh('log', '-1', '--format=%s', 'heal/auto'), /Auto-merge heal\/low/)
  const again = T.mergeIntoAuto((a, o) => g(a, o), 'main', 'heal/low'); assert.ok(again.ok && again.already); assert.equal(sh('rev-parse', 'heal/auto'), m.sha)
})
await t('auto-merge refuses a conflict (leaves heal/auto alone) and anything not a heal branch', () => {
  branch('heal/low2', () => { put('mods/chatdeck/bin/known.mjs', KNOWN(['Read', 'Edit', 'Other'])); addTest(); addLog() })
  const before = sh('rev-parse', 'heal/auto'), r = T.mergeIntoAuto((a, o) => g(a, o), 'main', 'heal/low2')
  assert.equal(r.ok, false); assert.match(r.why, /conflict/); assert.equal(sh('rev-parse', 'heal/auto'), before)
  for (const b of ['main', 'heal/auto', 'feat/x']) assert.equal(T.mergeIntoAuto((a, o) => g(a, o), 'main', b).ok, false, b)
  assert.equal(sh('rev-parse', 'main'), sh('rev-parse', 'main'))
})
await t('tier_install is off by default and takes on/off; tier_merge is on', () => {
  const home = mkdtempSync(join(tmpdir(), 'healtier-home-')), env = { ...process.env, HERDR_APP_HOME: home, CHATDECK_HEAL_DIR: join(home, 'chatdeck-data', 'heal'), CHATDECK_DEVELOPER: '1', CHATDECK_HEAL_QUIET: '1' }
  const run = (...a) => spawnSync('node', [join(ROOT, 'mods/chatdeck/bin/heal.mjs'), ...a], { encoding: 'utf8', env })
  const cfg = () => JSON.parse(readFileSync(join(home, 'chatdeck-data', 'heal', 'config.json'), 'utf8'))
  assert.match(run('set', 'tier_install=on').stdout, /Set tier_install/); assert.equal(cfg().tier_install, true)
  run('set', 'tier_install=off'); assert.equal(cfg().tier_install, false); assert.match(run('set', 'tier_install=maybe').stdout, /needs a boolean/)
  return import(pathToFileURL(join(ROOT, 'mods/chatdeck/bin/heal.mjs')).href).then((H) => { assert.equal(H.DEFAULTS.tier_install, false); assert.equal(H.DEFAULTS.tier_merge, true) })
})
console.log(passed + ' passed')
