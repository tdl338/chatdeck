#!/usr/bin/env node
// Tests for standing authorizations (bin/policy.mjs, the gate's use of them, team policy, team install-dev under a policy) and for team ask's required fields and defaults.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync, chmodSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'policy-test-'))), app = join(tmp, '.config', 'herdr-app')
process.env.HERDR_APP_HOME = app
// Never start (or touch) a watchdog, helper or tool in the real Herdr: hc ls is shared by every home (T148: this test killed the real watchdog).
Object.assign(process.env, { CHATDECK_NO_WATCHDOG: '1', CHATDECK_NO_HELPER: '1', CHATDECK_NO_TOOLS: '1' })
const P = await import(pathToFileURL(join(root, 'policy.mjs')).href)
const R = await import(pathToFileURL(join(root, 'gaterules.mjs')).href)
const G = await import(pathToFileURL(join(root, 'taskgate.mjs')).href)
const K = await import(pathToFileURL(join(root, 'teamkit.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const HOME = '/Users/someone', NOW = Date.parse('2026-12-10T12:00:00Z'), pf = join(app, 'chatdeck-data', 'policy.json')
const add = (o) => P.addPolicy(pf, { by: 'lead', ...(o.anyTeam || 'team' in o ? {} : { team: 'chatdeck' }), home: HOME, appHome: HOME + '/.config/herdr-app', now: NOW, ...o })
const reset = () => { rmSync(pf, { force: true }); rmSync(P.usesFile(app), { force: true }) }

await t('add: only install and rm; scoped; expiring; push, pr, merge and release are refused in plain words', () => {
  reset()
  for (const k of ['push', 'pr', 'merge', 'release']) assert.throws(() => add({ kind: k, path: '/Users/someone/x/y' }), new RegExp(k + ' is never covered by a standing policy'))
  assert.throws(() => add({ kind: 'delete', path: '/Users/someone/x/y' }), /covers install or rm/); assert.throws(() => add({ kind: 'install' }), /needs a scope/); assert.throws(() => add({ kind: 'rm', branch: 'feat/*', team: 'a' }), /needs --path/)
  for (const bad of ['/', '/Users/someone', '~', 'relative/dir', '/Users/../etc', '/Users/someone/.config/herdr-app', '/Users/someone/.config/herdr-app/chatdeck-data', '/Users/someone/.config/herdr-app/chatdeck-data/policy.json', '/tmp']) assert.throws(() => add({ kind: 'rm', path: bad }), Error, bad)
  assert.throws(() => add({ kind: 'install', branch: 'x', conditions: ['luck'] }), /unknown condition luck/); assert.throws(() => add({ kind: 'install', branch: 'x', expires: 'soon' }), /--expires must look like/); assert.throws(() => add({ kind: 'install', branch: 'x', expires: '2020-01-01' }), /in the past/); assert.throws(() => add({ kind: 'install', branch: 'x', expires: '91d' }), /at most 90 days/)
  const p = add({ kind: 'install', branch: 'feat/*', conditions: ['tests-green', 'backup-made'], team: 'chatdeck', note: 'n' }); assert.throws(() => add({ kind: 'install', branch: 'feat/*', team: null }), /no team to scope/); assert.throws(() => add({ kind: 'install', branch: 'x', path: '/Users/someone/x/y', team: 'a' }), /would match nothing/); assert.equal(p.id, 'P1'); assert.equal(p.expires, new Date(NOW + 24 * 3600e3).toISOString(), 'default one day'); assert.equal(add({ kind: 'rm', path: '~/.config/herdr-app/mods/chatdeck/newdir', expires: '2h' }).id, 'P2')
  assert.equal(P.readPolicies(pf).length, 2); assert.equal(P.parseWhen('30m', NOW), new Date(NOW + 30 * 60e3).toISOString()); assert.equal(P.parseWhen('7d', NOW), new Date(NOW + 7 * 86400e3).toISOString()); assert.equal(P.parseWhen('nope'), null)
})
await t('covers: path, branch, team, expiry, revocation; a hand-written push policy and chatdeck-data are never relaxed; the gate does not use conditioned policies', () => {
  reset(); const a = add({ kind: 'rm', path: '/Users/someone/scratch/out', team: 'chatdeck' }), b = add({ kind: 'install', branch: 'feat/*', conditions: ['tests-green'], anyTeam: true }), c = add({ kind: 'install', path: '/Users/someone/.config/herdr-app/mods/chatdeck/newdir', anyTeam: true })
  const ps = () => P.readPolicies(pf), cv = (info, now = NOW + 1000) => P.covers(ps(), info, now)
  assert.equal(cv({ kind: 'rm', target: '/Users/someone/scratch/out/a/b', team: 'chatdeck' }).id, a.id); assert.equal(cv({ kind: 'rm', target: '/Users/someone/scratch/outside', team: 'chatdeck' }), null, 'a prefix is a folder, not a string prefix'); assert.equal(cv({ kind: 'rm', target: '/Users/someone/scratch/out/a', team: 'other' }), null)
  assert.equal(cv({ kind: 'install', branch: 'feat/x', team: 'any' }).id, b.id); assert.equal(cv({ kind: 'install', branch: 'main', team: 'any' }), null); assert.equal(cv({ kind: 'install', branch: 'feat/x', gate: true, target: '/Users/someone/elsewhere' }), null, 'a conditioned branch policy is for install-dev only')
  assert.equal(cv({ kind: 'install', target: '/Users/someone/.config/herdr-app/mods/chatdeck/newdir/f.js', gate: true }).id, c.id)
  assert.equal(cv({ kind: 'rm', target: '/Users/someone/scratch/out/a', team: 'chatdeck' }, NOW + 25 * 3600e3), null, 'expired'); P.revokePolicy(pf, a.id, 'you', NOW); assert.equal(cv({ kind: 'rm', target: '/Users/someone/scratch/out/a', team: 'chatdeck' }), null, 'revoked'); assert.equal(P.stateOf(ps()[0], NOW), 'revoked')
  const hand = [{ id: 'P9', kind: 'push', scope: { path: '/x/y' }, conditions: [], expires: '2099-01-01T00:00:00Z' }, { id: 'P8', kind: 'install', scope: { path: '/Users/someone/.config/herdr-app/chatdeck-data' }, conditions: [], expires: '2099-01-01T00:00:00Z' }]
  assert.equal(P.covers(hand, { kind: 'push', target: '/x/y/z' }, NOW), null); for (const k of ['pr', 'merge', 'release']) assert.equal(P.covers(hand.map((h) => ({ ...h, kind: k })), { kind: k, target: '/x/y/z' }, NOW), null)
  assert.equal(P.covers(hand, { kind: 'install', target: '/Users/someone/.config/herdr-app/chatdeck-data/policy.json', gate: true }, NOW), null, 'the policy file is never opened by a policy')
  assert.match(P.listText(ps(), [], { all: true, now: NOW }), /P1 .*revoked rm.*P2|P1  revoked/s)
})
await t('the gate: a path policy relaxes install and rm for that path only; push stays refused; every use calls policyUsed', () => {
  reset(); add({ kind: 'install', path: '/Users/someone/.config/herdr-app/mods/chatdeck/newdir', anyTeam: true }); add({ kind: 'rm', path: '/Users/someone/scratch/out', anyTeam: true })
  const used = [], ctx = (extra = {}) => ({ cwd: '/Users/someone/repo/.claude/worktrees/me', worktree: '/Users/someone/repo/.claude/worktrees/me', home: HOME, env: {}, tmp: '/private/tmp', allowed: new Set(), policy: (i) => P.covers(P.readPolicies(pf), { ...i, gate: true, team: 'chatdeck' }, NOW + 1000), policyUsed: (p, i) => used.push(p.id + ':' + i.kind + ':' + i.target), ...extra })
  const k = (command, c = ctx()) => { const r = R.checkRules('Bash', { command }, c); return r ? r.kind + ':' + r.action : null }
  assert.equal(k('cp x /Users/someone/.config/herdr-app/mods/chatdeck/newdir/f.js'), null); assert.equal(k('cp x /Users/someone/.config/herdr-app/mods/chatdeck/bin/f.js'), 'install:deny'); assert.equal(k('echo y > /Users/someone/.config/herdr-app/mods/chatdeck/newdir/g'), null)
  assert.equal(R.checkRules('Write', { file_path: '/Users/someone/.config/herdr-app/mods/chatdeck/newdir/f.js' }, ctx()), null); assert.equal(R.checkRules('Write', { file_path: '/Users/someone/.config/herdr-app/mods/chatdeck/lib/f.js' }, ctx()).kind, 'install')
  assert.equal(k('rm -rf /Users/someone/scratch/out/old'), null); assert.equal(k('rm -rf /Users/someone/scratch/other'), 'rm:ask'); assert.equal(k('rm -rf $X/old'), 'rm:ask', 'an unresolved target is never relaxed')
  assert.equal(k('git push origin main'), 'push:deny'); assert.equal(k('gh pr merge 3'), 'pr:deny'); assert.equal(k('gh release create v1'), 'release:deny')
  assert.equal(k('cp x /Users/someone/.config/herdr-app/mods/chatdeck/newdir/f.js', ctx({ policy: undefined })), 'install:deny', 'without a policy: refused as before'); assert.ok(used.length >= 4 && used.every((u) => /^P[12]:(install|rm):\//.test(u)), used.join(' '))
})
await t('the real gate: a use is allowed and logged to policy-uses.jsonl and the team log; no policy, no change', () => {
  reset(); const td = join(app, 'chatdeck-data', 'teams', 'gp'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'G', cwd: tmp })); writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', title: 'x', owner: 'm', status: 'doing', history: [] }] }))
  const target = join(app, 'mods', 'chatdeck', 'newdir', 'f.js'), other = join(app, 'mods', 'chatdeck', 'bin', 'f.js')
  const gate = (command) => G.runGate(['--team', 'gp', '--name', 'm'], { tool_name: 'Bash', tool_input: { command }, cwd: tmp }, { ...process.env, HERDR_APP_HOME: app, HC_TERMINAL_ID: '' }, tmp)
  assert.equal(gate('cp x ' + target).code, 2)
  P.addPolicy(pf, { kind: 'install', path: join(app, 'mods', 'chatdeck', 'newdir'), team: 'gp', by: 'lead', home: HOME, appHome: app })
  assert.equal(gate('cp x ' + target).code, 0); assert.equal(gate('cp x ' + other).code, 2); assert.equal(gate('cp x ' + target + ' && git push').code, 2); assert.equal(P.usesOf(app).length, 1, 'a use in a command another rule refused is not logged'); assert.equal(gate('git push').code, 2)
  const uses = P.usesOf(app); assert.equal(uses.length, 1); assert.deepEqual([uses[0].policy, uses[0].kind, uses[0].team, uses[0].member, uses[0].via], ['P1', 'install', 'gp', 'm', 'gate']); assert.match(readFileSync(join(td, 'log.jsonl'), 'utf8'), /standing authorization P1 \(install\) let install of /)
})
const gp = () => { const td = join(app, 'chatdeck-data', 'teams', 'gp'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'G', cwd: tmp })); writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', title: 'x', status: 'doing', owner: 'm', created: new Date().toISOString(), updated: new Date().toISOString() }] })); return td }
const gateAs = (command) => G.runGate(['--team', 'gp', '--name', 'm'], { tool_name: 'Bash', tool_input: { command }, cwd: tmp }, { ...process.env, HERDR_APP_HOME: app, HC_TERMINAL_ID: '' }, tmp)
await t('R9: "allow push once" opens the kind for one use, then the gate records the forbid and logs it; plain "allow" stays open', async () => {
  reset(); const td = gp(), dec = join(td, 'decisions.json')
  assert.equal(R.parseDecision('allow push once (release 0.1.23)').once, true); assert.equal(R.parseDecision('allow push').once, false); assert.equal(R.parseDecision('allow push once').note, ''); assert.equal(R.parseDecision('forbid push once').once, false)
  writeFileSync(dec, JSON.stringify([{ id: 'D1', text: 'allow push once' }])); assert.deepEqual([...R.onceKinds(JSON.parse(readFileSync(dec, 'utf8')))], ['push'])
  assert.equal((await gateAs('git push origin x')).code, 0, 'the first use goes through')
  const after = JSON.parse(readFileSync(dec, 'utf8')); assert.equal(after.length, 2); assert.match(after[1].text, /^forbid push -- once used by m/); assert.equal(R.allowedKinds(after).has('push'), false)
  assert.equal((await gateAs('git push origin x')).code, 2, 'the second use is refused'); assert.match(readFileSync(join(td, 'log.jsonl'), 'utf8'), /push closed \(the one-time allow was used by m\)/)
  writeFileSync(dec, JSON.stringify([{ id: 'D1', text: 'allow push' }])); assert.equal((await gateAs('git push o x')).code, 0); assert.equal((await gateAs('git push o x')).code, 0, 'a plain allow is not consumed'); assert.equal(JSON.parse(readFileSync(dec, 'utf8')).length, 1)
  writeFileSync(dec, JSON.stringify([{ id: 'D1', text: 'allow push once' }, { id: 'D2', text: 'allow pr' }])); assert.equal((await gateAs('gh pr create')).code, 0); assert.equal(JSON.parse(readFileSync(dec, 'utf8')).length, 2, 'using pr does not spend the one-time push')
})
const gateTool = (argv, tool_name, tool_input) => G.runGate(['--team', 'gp', ...argv], { tool_name, tool_input, cwd: tmp }, { ...process.env, HERDR_APP_HOME: app, HC_TERMINAL_ID: '' }, tmp)
const asLead = (tool, ti) => gateTool(['--name', 'lead', '--reads-only'], tool, ti), asMember = (tool, ti) => gateTool(['--name', 'm'], tool, ti)
await t('R9: a data-file policy covers config.json only (release-denylist.txt is not an option), with no conditions, and nothing else in chatdeck-data', async () => {
  reset(); gp(); const data = join(app, 'chatdeck-data'), cfg = join(data, 'config.json'); writeFileSync(cfg, JSON.stringify({ release_authors: ['a@b.c'], other: 1 }))
  assert.equal((await asLead('Write', { file_path: cfg, content: '{"release_authors":["a@b.c"],"other":2}' })).code, 2, 'without a policy: refused')
  assert.throws(() => P.addPolicy(pf, { kind: 'install', dataFile: 'release-denylist.txt', team: 'gp', by: 'lead', home: HOME, appHome: app }), /must be one of config\.json/)
  assert.throws(() => P.addPolicy(pf, { kind: 'install', dataFile: 'decisions.json', team: 'gp', by: 'lead', home: HOME, appHome: app }), /must be one of/)
  assert.throws(() => P.addPolicy(pf, { kind: 'install', dataFile: 'config.json', conditions: ['tests-green'], team: 'gp', by: 'lead', home: HOME, appHome: app }), /no conditions/)
  assert.throws(() => P.addPolicy(pf, { kind: 'rm', dataFile: 'config.json', team: 'gp', by: 'lead', home: HOME, appHome: app }), /install only/)
  const p = P.addPolicy(pf, { kind: 'install', dataFile: 'config.json', team: 'gp', by: 'lead', home: HOME, appHome: app }); assert.deepEqual(p.scope, { team: 'gp', dataFile: 'config.json' })
  assert.equal((await asLead('Write', { file_path: cfg, content: '{"release_authors":["a@b.c"],"other":2}' })).code, 0)
  for (const f of [join(data, 'release-denylist.txt'), join(data, 'teams', 'gp', 'decisions.json'), join(data, 'sub', 'config.json'), join(app, 'mods', 'chatdeck', 'main.js')]) assert.equal((await asLead('Write', { file_path: f, content: '{}' })).code, 2, f)
  // a stale policy file that names the denylist covers nothing
  writeFileSync(pf, JSON.stringify([{ ...p, id: 'P9', scope: { team: 'gp', dataFile: 'release-denylist.txt' } }])); assert.equal((await asLead('Write', { file_path: join(data, 'release-denylist.txt'), content: 'x' })).code, 2)
  assert.equal(P.usesOf(app).length, 1, 'only the covered write is logged')
})
await t('R9: a data-file policy applies to the lead only: a member or helper is refused', async () => {
  reset(); gp(); const cfg = join(app, 'chatdeck-data', 'config.json'); writeFileSync(cfg, '{"other":1}')
  P.addPolicy(pf, { kind: 'install', dataFile: 'config.json', team: 'gp', by: 'lead', home: HOME, appHome: app })
  assert.equal((await asLead('Write', { file_path: cfg, content: '{"other":2}' })).code, 0)
  assert.equal((await asMember('Write', { file_path: cfg, content: '{"other":2}' })).code, 2); assert.equal((await asMember('Edit', { file_path: cfg, old_string: '1', new_string: '3' })).code, 2)
  assert.equal(P.usesOf(app).length, 1)
})
await t('R9: a write to config.json that changes release_authors is refused even under the policy (Write, Edit, MultiEdit, shell, bad JSON)', async () => {
  reset(); gp(); const cfg = join(app, 'chatdeck-data', 'config.json'), orig = '{\n  "release_authors": ["a@b.c"],\n  "other": 1\n}\n'; writeFileSync(cfg, orig)
  P.addPolicy(pf, { kind: 'install', dataFile: 'config.json', team: 'gp', by: 'lead', home: HOME, appHome: app })
  const no = async (tool, ti, why) => assert.equal((await asLead(tool, ti)).code, 2, why), yes = async (tool, ti, why) => assert.equal((await asLead(tool, ti)).code, 0, why)
  await no('Write', { file_path: cfg, content: '{"release_authors":[],"other":1}' }, 'emptied'); await no('Write', { file_path: cfg, content: '{"release_authors":["x@y.z"],"other":1}' }, 'changed'); await no('Write', { file_path: cfg, content: '{"other":1}' }, 'removed'); await no('Write', { file_path: cfg, content: '{"release_authors":["a@b.c"],' }, 'not JSON')
  await no('Edit', { file_path: cfg, old_string: '"a@b.c"', new_string: '"x@y.z"' }, 'edit of the authors'); await no('Edit', { file_path: cfg, old_string: 'not there', new_string: 'x' }, 'unfindable edit'); await no('MultiEdit', { file_path: cfg, edits: [{ old_string: '"other": 1', new_string: '"other": 2' }, { old_string: '"a@b.c"', new_string: '"x@y.z"' }] }, 'second edit changes the authors')
  await no('Bash', { command: 'echo {} > ' + cfg }, 'a shell write cannot be checked')
  await yes('Edit', { file_path: cfg, old_string: '"other": 1', new_string: '"other": 2' }, 'an unrelated edit'); await yes('MultiEdit', { file_path: cfg, edits: [{ old_string: '"other": 1', new_string: '"other": 2' }] }, 'unrelated multiedit'); await yes('Write', { file_path: cfg, content: '{"release_authors":["a@b.c"],"other":9,"new":true}' }, 'an unrelated write')
  rmSync(cfg); await yes('Write', { file_path: cfg, content: '{"other":1}' }, 'a new file without authors'); await no('Write', { file_path: cfg, content: '{"release_authors":["x@y.z"]}' }, 'a new file that sets the authors')
  assert.equal(P.usesOf(app).length, 4, 'only the allowed writes are logged')
})
await t('R9: allow <kind> once is spent by every once-kind the command hits, and only those', async () => {
  reset(); const td = gp(), dec = join(td, 'decisions.json')
  writeFileSync(dec, JSON.stringify([{ id: 'D1', text: 'allow push, pr once' }])); assert.equal((await gateAs('git push o x && gh pr create')).code, 0)
  let all = JSON.parse(readFileSync(dec, 'utf8')); assert.equal(all.length, 2); assert.match(all[1].text, /^forbid push, pr -- once used by m/); assert.equal(R.allowedKinds(all).size, 0)
  assert.match(readFileSync(join(td, 'log.jsonl'), 'utf8'), /push, pr closed \(the one-time allow/)
  writeFileSync(dec, JSON.stringify([{ id: 'D1', text: 'allow push, pr once' }])); assert.equal((await gateAs('git push o x')).code, 0); all = JSON.parse(readFileSync(dec, 'utf8')); assert.match(all[1].text, /^forbid push -- once/); assert.deepEqual([...R.allowedKinds(all)], ['pr'], 'pr is still open')
  assert.equal((await gateAs('gh pr create')).code, 0); assert.equal(R.allowedKinds(JSON.parse(readFileSync(dec, 'utf8'))).size, 0)
})
const team = (cwd, ...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd, env: { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '' }, encoding: 'utf8' })
await t('team policy: add, list, revoke; push is refused; propose prints the ask and enables nothing', () => {
  reset(); const td = join(app, 'chatdeck-data', 'teams', 'tm'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'T', cwd: tmp }))
  const bad = team(tmp, 'policy', 'add', 'push', '--path', join(tmp, 'x', 'y')); assert.equal(bad.status, 1); assert.match(bad.stderr, /push is never covered by a standing policy/)
  assert.equal(team(tmp, 'policy', 'add', 'install').status, 1)
  const ok = team(tmp, 'policy', 'add', 'install', '--branch', 'feat/*', '--if', 'tests-green,backup-made', '--expires', '7d', '--note', 'tested branches'); assert.equal(ok.status, 0, ok.stderr); assert.equal(JSON.parse(ok.stdout).added, 'P1')
  const ls = team(tmp, 'policy', 'list'); assert.match(ls.stdout, /P1 +active +install +team tm, branch feat\/\* +if tests-green \+ backup-made +until .* by you +used 0x/)
  assert.equal(team(tmp, 'policy', 'revoke', 'P1').status, 0); assert.match(team(tmp, 'policy', 'list').stdout, /^No active standing authorizations/); assert.match(team(tmp, 'policy', 'list', '--all').stdout, /P1 +revoked/)
  const before = readFileSync(pf, 'utf8'), pr = team(tmp, 'policy', 'propose'); assert.match(pr.stdout, /team ask "Allow standing permission to install[^]*--default "No, ask me each time" --reversible yes --deadline 24h/); assert.equal(readFileSync(pf, 'utf8'), before, 'propose changes nothing')
})
await t('team ask needs options, a default, reversible and a deadline; the record carries them', () => {
  assert.match(team(tmp, 'ask', 'Install it?', '--options', 'Yes|No', '--default', 'Yes', '--reversible', 'yes', '--deadline', '2020-01-01').stderr, /already past/)
  const miss = team(tmp, 'ask', 'Install it?'); assert.equal(miss.status, 1); for (const w of ['--options', '--default', '--reversible', '--deadline']) assert.ok(miss.stderr.includes(w), w)
  assert.match(team(tmp, 'ask', 'Install it?', '--options', 'Yes|No', '--default', 'Maybe', '--reversible', 'yes', '--deadline', '2h').stderr, /"Maybe" is not one of them/)
  assert.match(team(tmp, 'ask', 'Install it?', '--options', 'Yes|No', '--default', '2', '--reversible', 'sometimes', '--deadline', '2h').stderr, /--reversible yes\|no/)
  const ok = team(tmp, 'ask', 'Install it?', '--options', 'Yes|No', '--default', 'yes', '--reversible', 'yes', '--deadline', '2h'); assert.equal(ok.status, 0, ok.stderr); const o = JSON.parse(ok.stdout); assert.equal(o.default, 'Yes'); assert.equal(o.reversible, true); assert.match(o.note, /takes? ?.*default|go ahead with "Yes"/)
  const q = K.questionsOf('tm').find((x) => x.id === o.asked); assert.deepEqual([q.options, q.default, q.reversible], [['Yes', 'No'], 'Yes', true]); assert.ok(Date.parse(q.deadline) > Date.now())
  const irr = JSON.parse(team(tmp, 'ask', 'Delete the branch?', '--options', 'Yes|No', '--default', 'No', '--reversible', 'no', '--deadline', '1m').stdout); assert.match(irr.note, /irreversible: it waits/)
})
await t('after the deadline a reversible question takes its default and says so; an irreversible one stays open and shows as overdue', () => {
  const qs = K.questionsOf('tm'), rev = qs.find((q) => q.reversible), irr = qs.find((q) => q.reversible === false)
  K.updateQuestion('tm', rev.id, { deadline: new Date(Date.now() - 1000).toISOString() }); K.updateQuestion('tm', irr.id, { deadline: new Date(Date.now() - 1000).toISOString() })
  assert.deepEqual(K.overdueQuestions('tm').map((q) => q.id), [irr.id])
  const swept = K.sweepQuestions('tm'); assert.deepEqual(swept.map((q) => [q.id, q.status, q.answer, q.defaulted]), [[rev.id, 'defaulted', 'Yes', true]]); assert.equal(K.sweepQuestions('tm').length, 0, 'once'); assert.deepEqual(K.untoldDefaults('tm').map((q) => q.id), [rev.id], 'the lead has not been told yet: tried again until a message went out'); assert.match(readFileSync(join(app, 'chatdeck-data', 'teams', 'tm', 'log.jsonl'), 'utf8'), /no answer by the deadline, default .{1,4}Yes.{1,4} \(reversible\)/); K.updateQuestion('tm', rev.id, { told: true }); assert.equal(K.untoldDefaults('tm').length, 0)
  const ls = JSON.parse(team(tmp, 'questions', '--all').stdout); assert.equal(ls.find((q) => q.id === irr.id).overdue, true); assert.equal(ls.find((q) => q.id === irr.id).status, 'open'); assert.equal(ls.find((q) => q.id === rev.id).status, 'defaulted')
})
await t('team install-dev under a policy: no decision needed, the ban is not written, --skip-tests is not covered, a policy for another branch does not apply', () => {
  const bin = join(tmp, 'fake-herdr-app'); writeFileSync(bin, '#!/bin/sh\nexit 0\n'); chmodSync(bin, 0o755)
  const repo = join(tmp, 'repo'); mkdirSync(join(repo, 'mods/chatdeck'), { recursive: true }); const g = (...a) => { const r = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr) }
  g('init', '-q', '-b', 'main'); writeFileSync(join(repo, 'mods/chatdeck/mod.json'), '{"version":"1"}\n'); writeFileSync(join(repo, 'mods/chatdeck/a.mjs'), 'a1\n'); g('add', '-A'); g('commit', '-qm', 'base'); g('switch', '-q', '-c', 'feat/p'); writeFileSync(join(repo, 'mods/chatdeck/a.mjs'), 'a2\n'); g('commit', '-qam', 'p'); g('switch', '-q', '-c', 'hotfix/q', 'main'); writeFileSync(join(repo, 'mods/chatdeck/a.mjs'), 'a3\n'); g('commit', '-qam', 'q'); g('switch', '-q', 'main')
  mkdirSync(join(app, 'mods/chatdeck'), { recursive: true }); writeFileSync(join(app, 'mods/chatdeck/mod.json'), '{"version":"1"}\n'); writeFileSync(join(app, 'mods/chatdeck/a.mjs'), 'a1\n')
  const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '', HERDR_APP_BIN: bin }, run = (...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd: repo, env, encoding: 'utf8' })
  const decisions = join(app, 'chatdeck-data', 'teams', 'tm', 'decisions.json'); rmSync(decisions, { force: true }); reset()
  { const r = run('install-dev', 'feat/p'); assert.equal(r.status, 2); assert.match(r.stdout, /NOT INSTALLED/); assert.equal(readFileSync(join(app, 'mods/chatdeck/a.mjs'), 'utf8'), 'a1\n') }
  assert.equal(run('policy', 'add', 'install', '--branch', 'feat/*', '--if', 'tests-green,backup-made').status, 0)
  assert.match(run('install-dev', 'feat/p', '--skip-tests').stderr, /needs the person's permission/); assert.match(run('install-dev', 'feat/p', '--force').stderr, /needs the person's permission/); { const h = run('install-dev', 'hotfix/q'); assert.equal(h.status, 2); assert.match(h.stdout, /NOT INSTALLED.*covering hotfix\/q/s) }
  const ok = run('install-dev', 'feat/p'); assert.equal(ok.status, 0, ok.stdout + ok.stderr); assert.equal(readFileSync(join(app, 'mods/chatdeck/a.mjs'), 'utf8'), 'a2\n'); assert.ok(!existsSync(decisions), 'no ban decision: the policy stands')
  assert.deepEqual(P.usesOf(app).map((u) => [u.policy, u.via, u.branch]), [['P1', 'install-dev', 'feat/p']])
})
await t('team ask withdraw closes a question, logs it and hides it; needs an id and a reason; refuses unknown and closed ones (T99)', () => {
  const ask = (q) => JSON.parse(team(tmp, 'ask', q, '--options', 'Yes|No', '--default', 'Yes', '--reversible', 'no', '--deadline', '4h').stdout).asked
  const id = ask('Duplicate of an earlier one?'), other = ask('Still needed?')
  assert.match(team(tmp, 'ask', 'withdraw', id).stderr, /needs a question id and why/)
  const w = team(tmp, 'ask', 'withdraw', id, 'duplicate of', 'Q1'); assert.equal(w.status, 0, w.stderr); assert.equal(JSON.parse(w.stdout).withdrawn, id)
  const q = K.questionsOf('tm').find((x) => x.id === id); assert.equal(q.status, 'withdrawn'); assert.equal(q.withdrawn, 'duplicate of Q1')
  assert.ok(!K.questionsOf('tm').filter((x) => x.status === 'open').some((x) => x.id === id), 'not open, so Coordination does not list it'); assert.ok(K.questionsOf('tm').some((x) => x.id === other && x.status === 'open'), 'the other stays open')
  assert.ok(!JSON.parse(team(tmp, 'questions').stdout).some((x) => x.id === id))
  assert.match(readFileSync(join(app, 'chatdeck-data', 'teams', 'tm', 'log.jsonl'), 'utf8'), new RegExp(id + ' withdrawn: duplicate of Q1'))
  assert.match(team(tmp, 'ask', 'withdraw', id, 'again').stderr, /already withdrawn/); assert.match(team(tmp, 'ask', 'withdraw', 'Q999', 'x').stderr, /no question Q999/)
})
await t('"allow push once" is still there when the board refuses the call', async () => {
  reset(); const td = gp(), dec = join(td, 'decisions.json'), b = join(td, 'board.json'), had = readFileSync(b, 'utf8'); writeFileSync(b, JSON.stringify({ tasks: [{ id: 'T1', title: 'x', status: 'todo', owner: 'm', created: new Date().toISOString(), history: [] }] }))
  writeFileSync(dec, JSON.stringify([{ id: 'D1', text: 'allow push once' }])); assert.equal((await gateAs('git push origin x')).code, 2, 'nothing in Doing'); assert.equal(JSON.parse(readFileSync(dec, 'utf8')).length, 1, 'not spent')
  writeFileSync(b, had); assert.equal((await gateAs('git push origin x')).code, 0); assert.equal(JSON.parse(readFileSync(dec, 'utf8')).length, 2, 'spent by the push')
})
rmSync(tmp, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('policy: ' + passed + ' tests passed\n')
