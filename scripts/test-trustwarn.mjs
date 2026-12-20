#!/usr/bin/env node
// T145: team start --worktree warns about Claude Code's trust prompt only when the folder is not already trusted. With a trust policy
// that covers the team, autoTrust trusts the new worktree and the warning is left out. Temp home (HOME too), no real ~/.claude.json touched.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { makeWorld, makeRepo } from './lib-fakeherdr.mjs'
const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const P = await import(pathToFileURL(join(BIN, 'policy.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
const R = makeRepo(w, 'seed')
w.addMember('lead', { role: 'lead' })
// Its own HOME, so a trust written by the start goes to the temp folder and never to the real ~/.claude.json.
const env = { ...w.env, HOME: w.home }
writeFileSync(join(w.home, '.claude.json'), JSON.stringify({ numStartups: 1, projects: {} })) // Claude Code's config exists on a real machine; trust is written into it
const start = (name) => {
  const r = spawnSync('node', [join(BIN, 'team.mjs'), 'start', name, 'write notes for ' + name, '--role', 'implementer', '--model', 'sonnet', '--effort', 'low', '--worktree', '--cwd', R.repo, '--team', w.teamId], { encoding: 'utf8', cwd: w.home, env })
  assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout)
}
await t('without a trust policy the new worktree gets the trust warning', () => {
  const o = start('fresh1'); assert.match(o.warning || '', /asks once whether to trust it/, JSON.stringify(o))
})
await t('with a trust policy for the team the new worktree is trusted and the warning is left out', () => {
  P.addPolicy(P.policyFile(w.app), { kind: 'trust', team: w.teamId, by: 'lead' })
  const o = start('fresh2'); assert.equal(o.warning, undefined, JSON.stringify(o))
  const cj = join(w.home, '.claude.json')
  assert.ok(existsSync(cj), 'the trust went to the temp home'); const j = JSON.parse(readFileSync(cj, 'utf8'))
  assert.equal(j.projects[o.worktree]?.hasTrustDialogAccepted, true, 'the new worktree is trusted')
})
console.log('trustwarn: ' + passed + ' tests passed')
