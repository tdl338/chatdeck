// Makes a new project: an empty folder with a README, as a Git project with that as its first commit, so that a team and a Night Shift can work in it. lib/phonemanage.js opens it.
//   projectnew.mjs new {name, beside: the folder of another project}    { ok, folder } or { ok: false, why }
// Without beside it goes into Projects in the home folder. A folder that is there already is never touched.
import { existsSync, mkdirSync, rmdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { git } from './nightrepo.mjs'
import { projectOf } from './project.mjs'
import { safeName } from './phonefiles.mjs'
import { isMain, answer } from './program.mjs'

const no = (why) => ({ ok: false, why })
export function newProject({ name, beside }, home = homedir()) {
  if (!/[\p{L}\p{N}]/u.test(name ?? '')) return no('Give the project a name with letters or numbers.')
  const parent = beside ? dirname(projectOf(beside)?.repo ?? beside) : join(home, 'Projects'), as = safeName(name), folder = join(parent, as)
  if (existsSync(folder)) return no('There is already a folder called ' + as + ' there. Choose another name, or open that folder on the computer.')
  try { mkdirSync(parent, { recursive: true }); if (projectOf(parent)) return no('That place is inside another project.'); mkdirSync(folder) } catch { return no('The folder couldn\'t be made there.') }
  try {
    try { git(folder, ['init', '-q']) } catch (e) { rmdirSync(folder); throw e } // still empty, so nothing is left behind
    git(folder, ['symbolic-ref', 'HEAD', 'refs/heads/main']); writeFileSync(join(folder, 'README.md'), '# ' + name + '\n', { flag: 'wx' }); git(folder, ['add', 'README.md']); git(folder, ['commit', '-q', '-m', 'Start of ' + name])
  } catch (e) { return no('Git couldn\'t set the project up. ' + e.message) }
  return { ok: true, folder }
}
if (isMain(import.meta.url)) answer((_w, o) => newProject(o))
