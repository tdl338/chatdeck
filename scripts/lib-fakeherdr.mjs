// Shared by the B (resumability) tests: a temp Chatdeck home with the session's env stripped, a stateful fake `hc` (Herdr's
// CLI), and a temp git repository with a member worktree. Nothing here touches the real team folder or a live terminal.
//   const w = makeWorld({ team: 'chatdeck', members: ['lead', 'worker'] })
//   w.team(...args) runs team.mjs as the person; w.as('t2', ...args) as the terminal t2.
// The fake hc keeps its terminals in <home>/herdr-state.json: `run` makes a new terminal (labels and cwd from the flags, the
// program's argv kept in `argv`), `kill` removes it (so `get` then answers nothing, the case that matters for resume), `ls`/`get`
// answer from the state, a command named in FAKE_HC_FAIL (send,run) fails as Herdr does for a terminal waiting on a prompt, with FAKE_HC_ENDS what `run` starts ends at once, everything else is logged and answered {}. Every call is appended to <home>/hc-calls.log.
import './lib-nowindows.mjs' // first: on Windows nothing after this runs
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, realpathSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
export const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const REAL_APP = resolve(userInfo().homedir, '.config', 'herdr-app')

const FAKE_HC = `#!/usr/bin/env node
const fs = require('fs'); const st = process.env.FAKE_HERDR_STATE, lg = process.env.FAKE_HERDR_LOG
const a = process.argv.slice(2); fs.appendFileSync(lg, a.join(' ').replace(/\\n/g, ' ') + '\\n'); fs.appendFileSync(lg + '.jsonl', JSON.stringify(a) + '\\n')
const S = () => { try { return JSON.parse(fs.readFileSync(st, 'utf8')) } catch { return { n: 10, terminals: [] } } }
const W = (s) => fs.writeFileSync(st, JSON.stringify(s))
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const cmd = a[0], s = S()
if ((process.env.FAKE_HC_FAIL || '').split(',').includes(cmd)) { process.stderr.write('the terminal is waiting on a prompt\\n'); process.exit(1) }
if (cmd === 'ls') say({ terminals: s.terminals.map((t) => ({ address: t.address, name: t.name, state: t.state, status: t.status, cwd: t.cwd })) })
else if (cmd === 'get') { const t = s.terminals.find((x) => x.address === a[1]); if (t) say({ terminal: t, ...t }); else { process.stderr.write('no such terminal\\n'); process.exit(1) } }
else if (cmd === 'kill') { s.terminals = s.terminals.filter((x) => x.address !== a[1]); W(s); say({}) }
else if (cmd === 'label') { const t = s.terminals.find((x) => x.address === a[1]); if (t) { for (const kv of a.slice(2)) { const [k, ...v] = kv.split('='); t.labels = t.labels || {}; t.labels[k] = v.join('=') } W(s) } say({}) }
else if (cmd === 'run') {
  const labels = {}; let cwd = null, name = null, i = 1
  for (; i < a.length && a[i] !== '--'; i++) { if (a[i] === '--label') { const [k, ...v] = a[++i].split('='); labels[k] = v.join('=') } else if (a[i] === '--cwd') cwd = a[++i]; else if (a[i] === '--name') name = a[++i] }
  const argv = a.slice(i + 1); s.n++; const address = 't' + s.n
  s.terminals.push({ address, name, state: process.env.FAKE_HC_ENDS ? 'finished' : 'live', status: 'idle', labels, cwd, argv }); W(s); say({ address, terminal: { address } })
} else say({})
`
/** For tests that do not need a whole world but spawn code that may call hc: puts the fake hc first on PATH of THIS process (and so of
 *  every child that inherits process.env), points it at <dir>, and drops the session's HC_ variables (a live HC_TERMINAL_ID
 *  would make the code ask the real Herdr about the developer's own terminal). Returns the env additions. */
export function useFakeHc(dir) {
  mkdirSync(dir, { recursive: true })
  const fakeBin = join(dir, 'fakebin'); mkdirSync(fakeBin, { recursive: true })
  writeFileSync(join(fakeBin, 'hc'), FAKE_HC); chmodSync(join(fakeBin, 'hc'), 0o755)
  for (const k of Object.keys(process.env)) if (/^HC_/.test(k)) delete process.env[k]
  const add = { PATH: fakeBin + ':' + process.env.PATH, FAKE_HERDR_STATE: join(dir, 'herdr-state.json'), FAKE_HERDR_LOG: join(dir, 'hc-calls.log') }
  Object.assign(process.env, add); return add
}
export function makeWorld({ team = 'chatdeck', members = [] } = {}) {
  for (const k of Object.keys(process.env)) if (/^(CHATDECK|HC|HERDR)_/.test(k)) delete process.env[k]
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'resume-')))
  const app = join(home, '.config', 'herdr-app')
  if (resolve(app) === REAL_APP) throw new Error('refusing to run against the real Chatdeck folder')
  // Modules imported after this (dynamically) read HOME from the environment: they must see the temp folder, never the real one.
  process.env.HERDR_APP_HOME = app
  const fakeBin = join(home, 'bin'); mkdirSync(fakeBin, { recursive: true })
  writeFileSync(join(fakeBin, 'hc'), FAKE_HC); chmodSync(join(fakeBin, 'hc'), 0o755)
  const stateFile = join(home, 'herdr-state.json'), logFile = join(home, 'hc-calls.log')
  const env = { ...process.env, HERDR_APP_HOME: app, PATH: fakeBin + ':' + process.env.PATH, FAKE_HERDR_STATE: stateFile, FAKE_HERDR_LOG: logFile, CHATDECK_NO_WATCHDOG: '1', CHATDECK_NO_HELPER: '1', CHATDECK_NO_TOOLS: '1', CHATDECK_JEV: 'off', CHATDECK_COUNT_TOKENS: 'off', ANTHROPIC_API_KEY: '', CHATDECK_ANTHROPIC_KEY: '', CHATDECK_RESUME_GAP_S: '0', CHATDECK_SPAWN_WAIT_MS: '0' }
  const dir = join(app, 'chatdeck-data', 'teams', team)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'team.json'), JSON.stringify({ id: team, name: 'Test team', goal: 'test', cwd: home, started: '2026-12-11T00:00:00Z' }))
  const state = () => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) } catch { return { n: 10, terminals: [] } } }
  const w = {
    home, app, dir, teamId: team, env,
    run: (e, ...args) => spawnSync('node', [join(BIN, 'team.mjs'), ...args, '--team', team], { encoding: 'utf8', cwd: home, env: e }),
    callArgs: () => existsSync(logFile + '.jsonl') ? readFileSync(logFile + '.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [],
    state, calls: () => existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean) : [],
    writeState: (s) => writeFileSync(stateFile, JSON.stringify(s)),
    board: () => JSON.parse(readFileSync(join(dir, 'board.json'), 'utf8')),
    log: () => existsSync(join(dir, 'log.jsonl')) ? readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [],
    terminal: (address) => state().terminals.find((t) => t.address === address),
    /** A live member terminal in the fake Herdr. */
    addMember(name, { role = 'implementer', cwd = home, session = null, model = 'sonnet', effort = 'medium', life = null, starter = null } = {}) {
      const s = state(); s.n = (s.n || 10) + 1; const address = 't' + s.n
      const labels = { team, role, 'chatdeck.name': name, 'chatdeck.model': model, 'chatdeck.effort': effort, 'chatdeck.gate': '1', ...(session ? { 'chatdeck.session': session } : {}), ...(life ? { life } : {}), ...(starter ? { 'chatdeck.starter': starter } : {}) }
      s.terminals.push({ address, name: team + '-' + name, state: 'live', status: 'idle', labels, cwd }); w.writeState(s); return address
    },
  }
  w.team = (...args) => w.run(env, ...args)
  w.as = (address, ...args) => w.run({ ...env, HC_TERMINAL_ID: address }, ...args)
  return w
}
/** A git repository at <home>/repo with one commit and a worktree <home>/repo/.claude/worktrees/<name> on branch <branch>. */
export function makeRepo(w, name = 'worker', branch = 'work/' + name) {
  const g = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
  const repo = join(w.home, 'repo'); mkdirSync(repo, { recursive: true })
  g(repo, 'init', '-q', '-b', 'main'); writeFileSync(join(repo, 'a.txt'), 'one\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'base')
  const wt = join(repo, '.claude', 'worktrees', name); mkdirSync(dirname(wt), { recursive: true })
  g(repo, 'worktree', 'add', '-q', '-b', branch, wt, 'main')
  writeFileSync(join(w.dir, 'worktrees.json'), JSON.stringify({ [name]: { path: wt, root: repo } }))
  return { repo, wt, g, base: g(repo, 'rev-parse', 'main') }
}
