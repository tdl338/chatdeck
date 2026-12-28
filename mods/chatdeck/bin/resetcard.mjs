// What the Reset List card shows (specs/reset-shift.md, section 1): how much of the 5-hour limit is used, and the projects worked in since it began.
import { statSync, readdirSync } from 'node:fs'
import { join, basename } from 'node:path'
import { git, mainBranch } from './nightrepo.mjs'
import { nightHome, limitsNow, weekFull, runningFile, settingsOf, saveSettings } from './nightstate.mjs'
import { dataHome, readJson, writeJson } from './store.mjs'
import { lookList, FILE } from './resetlist.mjs'
import { projectOf } from './project.mjs'

const HOURS5 = 5 * 3600000
/** What a shift, which starts from the last commit on main, wouldn't have. */
function unsaved(tops) {
  const out = { main: null, files: 0, branch: null }
  for (const top of tops) {
    try {
      out.main = mainBranch(top); const on = git(top, ['branch', '--show-current']).out.trim(), files = git(top, ['status', '--porcelain']).out.split('\n').filter(Boolean).length
      if (on !== out.main && (files || git(top, ['rev-list', '--count', 'refs/heads/' + out.main + '..HEAD'], { ok: true }).out.trim() !== '0')) out.branch = on || 'no branch'; else out.files += files
    } catch {}
  }
  return out
}
/** o: { who: [{ addr, name }], view: the address on screen, auto }. auto: Chatdeck looks by itself, and `show` says whether to speak up, once per 5 hours. */
export function look(o, profiles, env = process.env, now = Date.now()) {
  const { five, week } = limitsNow(env, now), from = five ? five.resets - HOURS5 : now - HOURS5, rows = new Map(), seen = new Map()
  const row = (repo) => { if (!rows.has(repo)) rows.set(repo, { repo, tops: new Set(), who: [] }); return rows.get(repo) }
  for (const w of o.who || []) {
    if (!/^[\w.-]+$/.test(String(w.addr))) continue
    const j = readJson(join(dataHome(env), 'sessions', w.addr + '.json')), dir = j?.workspace?.project_dir || j?.cwd; if (!dir) continue
    if (!seen.has(dir)) seen.set(dir, projectOf(dir)); const p = seen.get(dir); if (!p) continue
    let at = 0; try { at = statSync(j.transcript_path).mtimeMs } catch { at = Date.parse(j.at) || 0 }
    const r = row(p.repo); r.tops.add(p.top); r.who.push({ addr: w.addr, name: w.name, at, worked: at >= from })
  }
  if (!o.auto) { let names = []; try { names = readdirSync(nightHome(env)) } catch {} for (const n of names) { const l = readJson(join(nightHome(env), n, FILE)); if (l?.tasks?.length && l.repo && projectOf(l.repo)?.repo === l.repo) row(l.repo) } }
  const full = weekFull(week), at = (id, list) => list.find((p) => p.id === id) || list.find((p) => p.id === 'after-reset') || list[0]
  const out = [...rows.values()].map((r) => {
    const set = settingsOf(r.repo, env), worked = r.who.filter((w) => w.worked), last = [...r.who].sort((a, b) => b.at - a.at), u = unsaved(r.tops.size ? r.tops : [r.repo]), l = lookList(r.repo, env, now)
    return { repo: r.repo, name: basename(r.repo), worked: worked.length > 0, inView: r.who.some((w) => w.addr === o.view), who: (worked.length ? worked : last.slice(0, 1)).map(({ addr, name }) => ({ addr, name })), last: last[0]?.addr || null, noAsk: set.noAsk === true, speakUp: at(set.profiles?.reset, profiles).speakUp, profile: at(set.profiles?.reset, profiles).id, ...u, tasks: l.tasks.length, approved: l.approved, writing: l.writing.length }
  }).sort((a, b) => b.inView - a.inView || b.worked - a.worked || a.name.localeCompare(b.name))
  if (!o.auto) return { five, week, weekFull: full, rows: out }
  const mine = out.filter((r) => r.worked && !r.noAsk), f = join(nightHome(env), 'reset.json'), told = readJson(f)?.told || 0
  const show = Boolean(five && Math.abs(five.resets - told) > 3600000 && !readJson(runningFile(env)) && mine.some((r) => r.speakUp != null && five.p >= r.speakUp))
  if (show) writeJson(f, { told: five.resets })
  return { five, week, weekFull: full, rows: mine, show }
}
/** Whether Chatdeck may bring up a project by itself. */
export function mayAsk(repo, yes, env = process.env) {
  const { noAsk, ...set } = settingsOf(repo, env); saveSettings(repo, yes ? set : { ...set, noAsk: true }, env); return { ok: true }
}
