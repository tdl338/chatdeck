// A34 item 4 and 5 (specs/skills-plan.md): the checks that stand behind the artifact and design-board skills, run by the gate (taskgate.mjs) before
// an Artifact publish. No prompt text: the skills (claude/skills/design-board) carry the how-to, this is the enforcement.
//   publishCheck  REFUSES a publish whose draft has no "left out:" line.
//   designLint    WARNS (never refuses) a design role about title banners and long explanatory paragraphs in the draft.
// Pure functions of the tool call and the files it names; the gate owns the decisions and the team folder (bin/taskgate.mjs: artifactGuard).
import { readFileSync, statSync } from 'node:fs'

const MAX_FILE = 2 * 1024 * 1024
const TEXTUAL = /\.(html?|md|markdown|txt|svg|json|css|jsx?|tsx?)$/i
const PUBLISH_ACTION = /^(publish|publish_files|create|update|write|patch|save|put|upload|deploy)\b/i
const PUBLISH_TOOL = /^mcp__[^_]*artifacts?[^_]*__(publish_files?|publish(?:_version)?|update_files?|write_files?)$/i
// Replaces some text of a page that is there already; what the rest of it says isn't in the call.
const EDIT_TOOL = /^mcp__[^_]*artifacts?[^_]*__edit_version$/i

/** A publish call's parts, or null when the call is not a publish. mode "patch" changes some files of a page that already exists. */
export function publishOf(tool, ti) {
  ti = ti && typeof ti === 'object' ? ti : {}
  // No slug: an edit says nothing about the whole page, so it doesn't count as this page's check having passed.
  if (EDIT_TOOL.test(String(tool || ''))) return { slug: '', mode: 'edit', files: [], ti }
  // The built-in tool's action names are only partly known (quickstart is not a publish): count one only when the call carries files or inline content.
  const carries = Array.isArray(ti.files) ? ti.files.length > 0 : ['content', 'html', 'source', 'body', 'markdown'].some((k) => typeof ti[k] === 'string' && ti[k])
  const builtin = tool === 'Artifact' && PUBLISH_ACTION.test(String(ti.action || '')) && carries
  if (!builtin && !PUBLISH_TOOL.test(String(tool || ''))) return null
  return { slug: typeof ti.slug === 'string' ? ti.slug : '', mode: typeof ti.mode === 'string' ? ti.mode : '', files: Array.isArray(ti.files) ? ti.files : [], ti }
}

/** What the draft says, as one string per file plus the call's own text fields (title, description, metadata, footer, inline content). */
export function draftOf(pub, read = readFile) {
  const parts = [], names = []
  const add = (name, text) => { names.push(String(name || '')); parts.push({ name: String(name || ''), text: String(text || '') }) }
  for (const f of pub.files) {
    if (typeof f === 'string') { const t = read(f); add(f, t == null ? '' : t); continue }
    if (!f || typeof f !== 'object') continue
    const name = f.as || f.name || f.path || ''
    if (typeof f.content === 'string') add(name, f.content)
    else if (typeof f.text === 'string') add(name, f.text)
    else if (f.path) { const t = read(f.path); add(name, t == null ? '' : t); if (f.path !== name) names.push(String(f.path)) }
    else add(name, '')
  }
  const ti = pub.ti
  if (pub.mode === 'edit') for (const e of Array.isArray(ti.edits) ? ti.edits : []) if (e && typeof e.new_text === 'string') add('call.edit', e.new_text)
  for (const k of ['content', 'html', 'source', 'body', 'text', 'markdown', 'title', 'description', 'footer', 'metadata', 'meta']) {
    if (ti[k] == null) continue
    add('call.' + k, typeof ti[k] === 'string' ? ti[k] : JSON.stringify(ti[k]))
  }
  return { parts, names }
}
function readFile(p) {
  try { if (!TEXTUAL.test(p)) return null; const st = statSync(p); if (!st.isFile() || st.size > MAX_FILE) return null; return readFileSync(p, 'utf8') } catch { return null }
}

const LEFT_OUT = /\bleft out\s*:/i

/** The marks the draft has: leftOut (anywhere, file names included). */
export function marksOf(draft) {
  const all = draft.parts.map((p) => p.text).join('\n') + '\n' + draft.names.join('\n')
  return { leftOut: LEFT_OUT.test(all) }
}

/** What the refusal needs, or null when the publish may go ahead. passedBefore: this page's earlier publish passed, so a patch may leave the marks in files it does not touch. */
export function publishCheck(pub, { read = readFile, passedBefore = false } = {}) {
  const draft = draftOf(pub, read), m = marksOf(draft)
  // An edit is stopped only when it takes the line away.
  const edits = Array.isArray(pub.ti.edits) ? pub.ti.edits.filter((e) => e && typeof e === 'object') : []
  const patch = pub.mode === 'edit' ? !edits.some((e) => LEFT_OUT.test(String(e.old_text || ''))) : /patch/i.test(pub.mode) && passedBefore
  const missing = []
  if (!m.leftOut && !patch) missing.push('a "left out:" line in the page footer or its metadata (what you left out and why; "left out: nothing" if so)')
  if (!missing.length) return null
  return {
    missing,
    message: 'Not published: the draft is missing ' + missing.join(' and ') + '. Add ' + (missing.length > 1 ? 'them' : 'it') + ' and publish again.',
  }
}

// ---- the design lint (a warning, never a refusal) -------------------------------------------------------------------------------------------------------
const LONG_PARA = 320
const tagText = (s) => s.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()

/** Findings on the page text of a draft: title banners and long explanatory paragraphs. Each finding is a short plain sentence. */
export function designLint(draft) {
  const out = []
  for (const p of draft.parts) {
    if (!/\.(html?|md|markdown)$/i.test(p.name) && !/^call\.(content|html|markdown|body|text)$/.test(p.name)) continue
    const t = p.text, label = p.name.replace(/^call\./, '')
    if (!t) continue
    const html = /<\/?(?:html|body|div|p|h1|header|section)\b/i.test(t)
    let banner = null
    if (html) {
      const head = /<header\b[^>]*>[\s\S]{0,600}?<h1\b/i.exec(t) || /<(?:div|section)\b[^>]*class=["'][^"']*\b(?:banner|hero|title-bar|titlebar|masthead)\b[^"']*["'][^>]*>/i.exec(t)
      const firstH1 = /<h1\b[^>]*>/i.exec(t)
      if (head) banner = 'a header or banner block'
      else if (firstH1 && firstH1.index < 800) banner = 'an h1 title at the top of the page'
    } else if (/^\s*#\s+\S/.test(t)) banner = 'a "# Title" heading at the top'
    if (banner) out.push(label + ': ' + banner + ' (a title banner). Put the title in the page metadata or a small label, and use the space for the board itself.')
    const paras = html ? [...t.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => tagText(m[1])) : t.split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(#|[-*>|`]|\d+\.)/.test(x))
    const longer = paras.filter((x) => x.length > LONG_PARA)
    if (longer.length) out.push(label + ': ' + longer.length + ' long explanatory paragraph' + (longer.length > 1 ? 's' : '') + ' (the longest is ' + Math.max(...longer.map((x) => x.length)) + ' characters). Cut each to a line or two, or make it a labeled element on the canvas.')
  }
  return out
}

export const isDesignRole = (role) => /design|visuali[sz]/i.test(String(role || ''))
export const designWarning = (findings) => 'Design-board lint (a warning; the page is published): ' + findings.join(' ') + ' The design-board skill has the compact defaults.'


