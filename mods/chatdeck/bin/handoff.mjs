// B4: the resume brief. Built from the task record and the worktree, so a member that takes a task over (team task handoff), or one whose
// conversation is gone (team resume), starts from where the work stands: the task, its plan with ticks, the last checkpoints, the commits on the
// branch with their diffstat, the uncommitted work (or the newest snapshot of it), the last result and the latest messages.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { boardOf, readLog, planLines, lastCheckpoint } from './teamkit.mjs'
import * as WIP from './wip.mjs'

const git = (cwd, args) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return { code: r.status ?? 1, out: (r.stdout || '').trim() } }
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }

/** What the branch started from: the task's recorded base (B6), else the merge-base with the main line, else null. */
export function baseOf(cwd, task) {
  if (task && task.base && git(cwd, ['cat-file', '-e', task.base + '^{commit}']).code === 0) return task.base
  for (const ref of ['origin/main', 'origin/HEAD', 'main', 'master']) {
    if (git(cwd, ['rev-parse', '--verify', '--quiet', ref]).code !== 0) continue
    const mb = git(cwd, ['merge-base', 'HEAD', ref]); if (mb.code === 0 && mb.out) return mb.out
  }
  return null
}

/** { text, restored, snapshot } for a task whose work is in `cwd`. When the tree is clean and the newest snapshot was taken on this HEAD, it is
 *  put back first (restore: false to only report it). */
export function resumeBrief(teamId, task, { cwd, restore = true, member = '' } = {}) {
  const L = ['Resume brief for ' + task.id + ': ' + task.title + '  [' + task.status + (task.owner ? ', was ' + task.owner : '') + ']']
  if (task.brief) L.push('Brief: ' + task.brief)
  if (task.done_when && task.done_when.length) L.push('Done when:', ...task.done_when.map((x) => '  [ ] ' + x))
  if (task.spec) L.push('Spec: ' + task.spec)
  L.push(...planLines(task, 5, (() => { try { return boardOf(teamId).tasks } catch { return null } })()))
  const last = lastCheckpoint(task)
  L.push(last ? 'Carry on from the last checkpoint' + (last.next ? ': next is "' + last.next + '"' : '') + '.' : 'No checkpoint was recorded: start from the commits and the work in the tree below.')
  let restored = null, snapshot = null
  if (cwd && existsSync(cwd) && git(cwd, ['rev-parse', '--git-dir']).code === 0) {
    const branch = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).out, head = git(cwd, ['rev-parse', 'HEAD']).out, base = baseOf(cwd, task)
    L.push('Where: ' + cwd + ', branch ' + (branch === 'HEAD' ? '(detached)' : branch) + ', HEAD ' + head.slice(0, 9) + (base ? ', base ' + base.slice(0, 9) : ''))
    const range = base && base !== head ? base + '..HEAD' : null
    const commits = git(cwd, range ? ['log', '--format=%h %s', '-n', '15', range] : ['log', '--format=%h %s', '-n', '5']).out
    L.push((range ? 'Commits since the base:' : 'Latest commits:') + (commits ? '\n' + commits.split('\n').map((x) => '  ' + clip(x, 120)).join('\n') : ' none'))
    if (range) { const st = git(cwd, ['diff', '--stat', '--stat-width=100', range]).out.split('\n'); if (st.length && st[0]) L.push('Diffstat:\n' + st.slice(-16).map((x) => '  ' + x.trim()).join('\n')) }
    const snaps = WIP.list(cwd, { team: teamId, task: task.id }), newest = snaps[snaps.length - 1]
    if (!WIP.isDirty(cwd)) {
      if (newest && newest.parent === head && restore) {
        const r = WIP.restore(cwd, { team: teamId, task: task.id, n: newest.n, member }); restored = r
        L.push(r.ok ? 'Uncommitted work: the tree was clean, so snapshot #' + newest.n + ' (' + newest.at.slice(0, 16).replace('T', ' ') + ', ' + newest.why + ') was put back. Look at git status.' : 'Uncommitted work: snapshot #' + newest.n + ' could not be put back (' + r.error + '). Find it with team task wip ' + task.id + '.')
      } else if (newest) L.push('Uncommitted work: none in the tree. Newest snapshot #' + newest.n + ' (' + newest.at.slice(0, 16).replace('T', ' ') + ', ' + newest.why + ') was taken on ' + newest.parent.slice(0, 9) + (newest.parent === head ? '' : ', not on this HEAD') + ': team task restore ' + task.id + ' puts it back.')
      else L.push('Uncommitted work: none (the tree is clean, no snapshot).')
    } else {
      const st = git(cwd, ['status', '--short']).out.split('\n').filter(Boolean)
      L.push('Uncommitted work is in the tree (' + st.length + ' files): ' + st.slice(0, 12).map((x) => x.trim()).join(', ') + (st.length > 12 ? ', …' : '') + '. Review it with git diff before you build on it.')
    }
    snapshot = newest || null
  } else L.push('Where: no git folder is recorded for this task' + (cwd ? ' (' + cwd + ' is not a git folder)' : '') + '.')
  if (task.result) L.push('Last result: ' + clip(task.result, 400))
  if (task.notes) L.push('Notes (latest): ' + clip(String(task.notes).split('\n').slice(-6).join(' / '), 700))
  const msgs = readLog(teamId).filter((e) => (e.task === task.id || (e.kind === 'msg' && task.owner && (e.from === task.owner || e.to === task.owner))) && ['msg', 'task', 'fyi'].includes(e.kind) && e.text).slice(-5)
  if (msgs.length) L.push('Latest messages:', ...msgs.map((e) => '  ' + String(e.t || '').slice(5, 16).replace('T', ' ') + ' ' + e.from + ' → ' + e.to + ': ' + clip(e.text, 200)))
  return { text: L.join('\n'), restored, snapshot }
}
