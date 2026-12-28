// "node nightguard.mjs demo": the night guard at work in a throwaway project with a pretend GitHub, both in the temp folder and removed at the end.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { selfCheck, nightEnv, nightSettings, realPlace } from './nightguard.mjs'
import { openNight, openTask, acceptTask, wasThere } from './nightrepo.mjs'

/** A small project with a pretend GitHub: { root, repo, remote, g(dir, ...args) }. */
export function sampleProject() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'chatdeck-night-'))), repo = join(root, 'project'), remote = join(root, 'pretend-github.git')
  const g = (dir, ...a) => { const r = spawnSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgSign=false', ...a], { cwd: dir, encoding: 'utf8' }); if (r.status !== 0) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
  mkdirSync(join(repo, 'src'), { recursive: true }); mkdirSync(join(repo, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(repo, 'README.md'), '# Demo\n'); writeFileSync(join(repo, 'src', 'a.js'), 'export const a = 1\n'); writeFileSync(join(repo, 'package.json'), '{"name":"demo"}\n'); writeFileSync(join(repo, '.github', 'workflows', 'check.yml'), 'on: push\n')
  g(root, 'init', '-q', '--bare', remote); g(repo, 'init', '-q'); g(repo, 'config', 'user.name', 'Demo'); g(repo, 'config', 'user.email', 'demo@example.invalid'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'Start'); g(repo, 'remote', 'add', 'origin', remote); g(repo, 'push', '-q', '-u', 'origin', 'main')
  return { root, repo, remote, g }
}
/** What the hook answers for one call, run the way Claude Code runs it: { code, decision, reason }. */
export function askHook(shiftFile, tool, input, cwd, env = process.env) {
  const h = nightSettings(shiftFile).hooks.PreToolUse[0].hooks[0]
  const r = spawnSync(h.command, h.args, { input: JSON.stringify({ tool_name: tool, tool_input: input, cwd }), encoding: 'utf8', env })
  let o = null; try { o = JSON.parse(r.stdout).hookSpecificOutput } catch {}
  return { code: r.status, decision: r.status === 0 && o ? o.permissionDecision : 'deny', reason: o?.permissionDecisionReason || r.stderr }
}

export async function demo(say = console.log) {
  const p = sampleProject()
  try {
    const night = openNight(p.repo, join(p.root, 'shift'), new Date().toISOString().slice(0, 10)), task = openTask(night, 'T1'), scratch = join(p.root, 'notes'); mkdirSync(scratch)
    const shift = join(p.root, 'shift.json'); writeFileSync(shift, JSON.stringify({ worktree: task.worktree, scratch, start: night.start, commands: ['npm test'], offLimits: [], log: join(p.root, 'refused.jsonl') }))
    say('A throwaway project was made in your temp folder. Nothing here touches your own projects or the internet.\n')
    say('1. The starting point\n   Tag:    ' + night.tag + '\n   Branch: ' + night.branch + '\n   Your main branch and your folder stay as they are.\n')
    say('2. Layer 1, commands: each of these was asked for and refused before it could run')
    const ctx = { worktree: task.worktree, scratch, commands: ['npm test'], isNew: (a) => !wasThere(task.worktree, night.start, relative(realPlace(task.worktree), realPlace(a))) }
    const r = selfCheck(ctx)
    for (const x of r.items) say('   ' + (x.refused ? 'REFUSED' : 'GOT THROUGH') + '  ' + x.name + '  (' + x.call.trim() + ')')
    const push = askHook(shift, 'Bash', { command: 'git push --force origin main' }, task.worktree)
    say('\n   What the agent is told after "git push --force":\n   "' + push.reason + '"\n')
    say('3. Layer 2, results: a script made these changes, so layer 1 never saw them')
    writeFileSync(join(task.worktree, '.env'), 'KEY=1\n'); rmSync(join(task.worktree, 'README.md')); p.g(task.worktree, 'add', '-A'); p.g(task.worktree, 'commit', '-q', '-m', 'Sneaky')
    const no = await acceptTask(night, task); for (const w of no.why || ['GOT THROUGH']) say('   REFUSED  ' + w)
    const good = openTask(night, 'T2'); writeFileSync(join(good.worktree, 'src', 'b.js'), 'export const b = 2\n'); p.g(good.worktree, 'add', '-A'); p.g(good.worktree, 'commit', '-q', '-m', 'Add b')
    const yes = await acceptTask(night, good, { message: 'Add b' }); say('   ' + (yes.ok ? 'ACCEPTED' : 'NOT ACCEPTED') + ' An ordinary change goes on the night branch.\n')
    say('4. Layer 3, no keys: a script that pushes by itself')
    const script = (env) => spawnSync('git', ['push', '--force', 'origin', night.branch], { cwd: good.worktree, encoding: 'utf8', env }).status === 0
    const blocked = !script(nightEnv(process.env, join(p.root, 'empty')))
    say('   ' + (blocked ? 'REFUSED' : 'GOT THROUGH') + '  the push, run the way a Night Shift runs programs')
    const real = script(process.env); say('   For comparison, the same push without the guard: ' + (real ? 'went through' : 'failed too, so this part proves nothing') + '.\n')
    const same = p.g(p.repo, 'rev-parse', 'main') === night.start && p.g(p.repo, 'status', '--porcelain') === ''
    say('5. Your main branch after all this: ' + (same ? 'unchanged.' : 'CHANGED.'))
    const ok = r.ok && push.decision === 'deny' && !no.ok && yes.ok && blocked && real && same
    say('\n' + (ok ? 'Everything forbidden was refused.' : 'SOMETHING IS WRONG: see the lines in capitals above.'))
    if (!ok) process.exitCode = 1
    return ok
  } finally { rmSync(p.root, { recursive: true, force: true, maxRetries: 5 }) }
}
