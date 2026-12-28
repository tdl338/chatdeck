// Which project a folder belongs to: the one answer for Night Shift, Reset Lists and Reports.
import { resolve, basename, dirname } from 'node:path'
import { git } from './nightrepo.mjs'
import { realPlace } from './nightguard.mjs'

/** { repo, top }. For a second folder of the same project (a git worktree), repo is the main one and top the folder itself. null outside git. */
export function projectOf(folder) {
  try {
    const top = realPlace(git(resolve(folder), ['rev-parse', '--show-toplevel']).out.trim()), common = realPlace(resolve(top, git(top, ['rev-parse', '--git-common-dir']).out.trim()))
    return { top, repo: basename(common) === '.git' ? dirname(common) : top }
  } catch { return null }
}
