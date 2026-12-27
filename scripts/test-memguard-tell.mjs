// memguard: captures chain/cmd before it kills, and tells the owning Chatdeck session (member FYI + lead FYI); other sessions get nothing.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
let n = 0
const SID = '11111111-2222-3333-4444-555555555555'

function scenario(label, { member }) {
  const home = mkdtempSync(join(tmpdir(), 'mg-tell-')), data = join(home, 'chatdeck-data'), dir = join(data, 'memguard')
  mkdirSync(dir, { recursive: true }); mkdirSync(join(data, 'sessions'), { recursive: true }); mkdirSync(join(data, 'teams', 'tm'), { recursive: true })
  writeFileSync(join(data, 'sessions', 'session-' + SID + '.json'), JSON.stringify({ terminal: 't9aa', session_id: SID }))
  writeFileSync(join(data, 'teams', 'tm', 'team.json'), JSON.stringify({ id: 'tm', lead: 't1ld' }))
  const hc = join(home, 'hc'), calls = join(home, 'calls.txt'), teamBin = join(home, 'team.mjs')
  const terms = { t9aa: member ? { terminal: { name: 'dev1', labels: { team: 'tm', 'chatdeck.name': 'dev1', role: 'developer' } } } : { terminal: { name: 'plain', labels: {} } }, t1ld: { terminal: { name: 'lead', labels: { team: 'tm', 'chatdeck.name': 'lead', role: 'lead' } } } }
  writeFileSync(join(home, 'terms.json'), JSON.stringify(terms))
  writeFileSync(hc, '#!/bin/sh\nnode -e "const t=require(process.argv[1]);console.log(JSON.stringify(t[process.argv[2]]||{}))" "' + join(home, 'terms.json') + '" "$2"\n'); chmodSync(hc, 0o755)
  writeFileSync(teamBin, 'import {appendFileSync} from "node:fs"; appendFileSync(' + JSON.stringify(calls) + ', JSON.stringify(process.argv.slice(2)) + "\\n")\n')
  const fake = join(home, 'claude'); writeFileSync(fake, '#!/bin/sh\nsleep 120\nwait\n'); chmodSync(fake, 0o755)
  const py = `
import os, subprocess, sys, time, importlib.util
spec = importlib.util.spec_from_file_location('mg', ${JSON.stringify(join(root, 'mods/chatdeck/bin/memguard.py'))}); mg = importlib.util.module_from_spec(spec); spec.loader.exec_module(mg)
parent = subprocess.Popen([${JSON.stringify(fake)}, '--session-id', '${SID}'])
time.sleep(1.0)
kid = subprocess.run(['/bin/ps', '-axo', 'pid=,ppid=,command='], capture_output=True, text=True).stdout
pid = [int(l.split()[0]) for l in kid.splitlines() if l.split()[1:2] == [str(parent.pid)]][0]
cfg = mg.load_cfg(); cfg['dry_run'] = False
fp = mg.footprint(pid)
tbl = mg.Table()  # empty: like a tool-class decision that never asked ps
print(mg.kill(pid, fp[1], 'git', 'tools', fp[0], 'over its tools cap of 3.0 GB', 3.0, 46, tbl, cfg))
for _ in range(100):
    if os.path.exists(${JSON.stringify(calls)}) and (not ${member ? 'True' : 'False'} or open(${JSON.stringify(calls)}).read().count('\\n') >= 2): break
    time.sleep(0.1)
time.sleep(0.5)
parent.kill()
`
  const r = spawnSync('python3', ['-I', '-c', py], { env: { PATH: process.env.PATH, HOME: process.env.HOME, HERDR_APP_HOME: home, CHATDECK_MEMGUARD_DIR: dir, CHATDECK_MEMGUARD_TELL: '1', CHATDECK_HC: hc, CHATDECK_TEAM_BIN: teamBin, CHATDECK_NODE: process.execPath }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const rec = JSON.parse(readFileSync(join(dir, 'kills.jsonl'), 'utf8').trim().split('\n').pop())
  const sent = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
  return { rec, sent }
}
if (process.platform !== 'darwin') { console.log('skipped: memguard.py runs on macOS only'); process.exit(0) }
const t = (name, f) => { try { f(); n++ } catch (e) { console.error('FAIL', name, '\n', e); process.exitCode = 1 } }

t('chain and cmd are captured before the kill, even when ps never saw the pid', () => {
  const { rec } = scenario('member', { member: true })
  assert.ok(rec.chain.length >= 2, JSON.stringify(rec.chain)); assert.match(rec.chain[0], /^\d+:/)
  assert.ok(rec.cmd.includes('sleep'), JSON.stringify(rec.cmd))
})
t('the owning member gets the reason and a hint, its lead an FYI', () => {
  const { sent } = scenario('member', { member: true })
  assert.equal(sent.length, 2, JSON.stringify(sent))
  const [m, l] = sent
  assert.deepEqual(m.slice(0, 2), ['send', 'dev1']); assert.ok(m.includes('--fyi')); assert.ok(!m.includes('--now')); assert.deepEqual(m.slice(m.indexOf('--team'), m.indexOf('--team') + 2), ['--team', 'tm'])
  const text = m[m.length - 1]; assert.match(text, /over its tools cap of 3\.0 GB/); assert.match(text, /For git/); assert.match(text, /sleep/)
  assert.deepEqual(l.slice(0, 2), ['send', 'lead']); assert.ok(l.includes('--fyi')); assert.match(l[l.length - 1], /dev1/)
})
t('a session Chatdeck does not run gets no message', () => {
  const { sent } = scenario('plain', { member: false })
  assert.deepEqual(sent, [])
})
console.log(n + ' tests passed')
