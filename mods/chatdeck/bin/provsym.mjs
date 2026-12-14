// D4: what a hunk sits in, and fingerprints of the lines it adds.
// Symbols: tree-sitter as WebAssembly (vendor/tree-sitter, web-tree-sitter 0.25 and prebuilt grammars; it runs in the
// helper's prov worker, no native build). JavaScript and TypeScript for now; any other file gets no symbol (its hunks
// are still recorded). Everything here fails soft: no symbol is better than no hunk.
// Fingerprints: each added line that is not trivial is hashed with its neighbours (fp) and alone (lfp), whitespace
// normalised, so the same change is found again after a rebase, a cherry-pick or a squash merge (D5 joins on them).
import { createHash } from 'node:crypto'
import { extname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const VENDOR = new URL('../vendor/tree-sitter/', import.meta.url)
const LANG = { '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript', '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript' }
const MAX_SOURCE = 1.5e6

let TS = null, initFailed = null
const langs = new Map()
const parsers = new Map()

/** Loads the WebAssembly parser once. Resolves to false (with why() saying why) where it cannot run. */
async function ts() {
  if (TS) return TS
  if (initFailed) return null
  try {
    const m = await import(new URL('tree-sitter.js', VENDOR).href)
    await m.Parser.init({ locateFile: (f) => fileURLToPath(new URL(f, VENDOR)) })
    TS = m
    return TS
  } catch (e) { initFailed = String((e && e.message) || e); return null }
}
export const why = () => initFailed
export const languageOf = (file) => LANG[extname(file).toLowerCase()] || null

async function parserFor(lang) {
  if (parsers.has(lang)) return parsers.get(lang)
  const m = await ts()
  if (!m) return null
  try {
    const L = await m.Language.load(fileURLToPath(new URL('tree-sitter-' + lang + '.wasm', VENDOR)))
    const p = new m.Parser(); p.setLanguage(L)
    parsers.set(lang, p)
    return p
  } catch (e) { initFailed = String((e && e.message) || e); return null }
}

const FUNC = new Set(['function_declaration', 'generator_function_declaration', 'function_expression', 'function', 'arrow_function', 'generator_function'])
const KIND = { class_declaration: 'class', abstract_class_declaration: 'class', class: 'class', interface_declaration: 'interface', type_alias_declaration: 'type', enum_declaration: 'enum', method_definition: 'method', function_declaration: 'function', generator_function_declaration: 'function', method_signature: 'method', abstract_method_signature: 'method' }

// The name a node declares, or null (an anonymous callback is not a symbol: its enclosing symbol is used).
function declared(node) {
  const t = node.type
  const nameOf = (n, f = 'name') => { const c = n.childForFieldName(f); return c ? c.text : null }
  if (KIND[t]) { const nm = nameOf(node); return nm ? { name: nm, kind: KIND[t] } : null }
  // const f = () => {}, const f = function () {}
  if (t === 'variable_declarator' || t === 'public_field_definition' || t === 'field_definition') {
    const v = node.childForFieldName('value')
    const nm = nameOf(node) || nameOf(node, 'property')
    if (v && nm && FUNC.has(v.type)) return { name: nm, kind: 'function' }
    if (v && nm && v.type === 'class') return { name: nm, kind: 'class' }
    if (v && nm && v.type === 'object') return { name: nm, kind: 'object' } // a table or a set of methods
    return null
  }
  // { render: function () {}, render: () => {} }
  if (t === 'pair') {
    const v = node.childForFieldName('value'), k = node.childForFieldName('key')
    return v && k && FUNC.has(v.type) ? { name: k.text.replace(/^['"]|['"]$/g, ''), kind: 'function' } : null
  }
  // Chat.prototype.render = function () {}
  if (t === 'assignment_expression') {
    const v = node.childForFieldName('right'), l = node.childForFieldName('left')
    return v && l && FUNC.has(v.type) && l.text.length < 80 ? { name: l.text.replace(/^this\./, '').replace(/\.prototype\b/, ''), kind: 'function' } : null
  }
  return null
}

/** The symbol path of the innermost declaration around a 0-based row: { path: "Chat.render", kind } or null. */
function symbolAt(root, row, col = 0) {
  let n = root.descendantForPosition({ row, column: col })
  const names = []
  let kind = null
  for (; n; n = n.parent) {
    const d = declared(n)
    if (!d) continue
    // A function inside the declaration of another is part of it (const f = () => {} is one node pair): skip a wrapper repeating its child.
    if (!names.length) kind = d.kind
    names.unshift(d.name)
  }
  return names.length ? { path: names.join('.'), kind } : null
}

/**
 * The symbols each changed range of `source` (the file after the change) sits in. ranges: [{ start, lines } | null],
 * 1-based; a deletion (lines 0) uses the line it happened at. One parse for all of them.
 * Returns one array per range: [{ path: "chat.js › Chat.render", kind }]; [] where the language is not supported or parsing fails.
 */
export async function symbolsForRanges(file, source, ranges) {
  const none = ranges.map(() => [])
  const lang = languageOf(file)
  if (!lang || typeof source !== 'string' || source.length > MAX_SOURCE) return none
  const p = await parserFor(lang)
  if (!p) return none
  let tree
  try { tree = p.parse(source) } catch { return none }
  if (!tree) return none
  try {
    const lines = source.split('\n')
    const base = basename(file)
    return ranges.map((r) => {
      if (!r) return []
      const out = new Map()
      const from = Math.max(1, r.start), to = Math.max(from, r.start + Math.max(r.lines, 1) - 1)
      for (let ln = from; ln <= Math.min(to, from + 400); ln++) {
        const text = lines[ln - 1] || ''
        if (!text.trim()) continue // a blank line belongs to whatever contains it, same as the line next to it
        const s = symbolAt(tree.rootNode, ln - 1, Math.max(0, text.length - text.trimStart().length))
        if (s) out.set(s.path, s.kind)
      }
      return [...out].map(([path, kind]) => ({ path: base + ' › ' + path, kind }))
    })
  } catch { return none } finally { try { tree.delete() } catch {} }
}
/** The symbols of all the ranges together, without duplicates. */
export async function symbolsFor(file, source, ranges) {
  const seen = new Map()
  for (const list of await symbolsForRanges(file, source, ranges)) for (const s of list) seen.set(s.path, s)
  return [...seen.values()]
}

// ---- Fingerprints --------------------------------------------------------------------------------------------------

const norm = (l) => l.replace(/\s+/g, ' ').trim()
const h = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16)
/** A line too small to say anything: braces, "break;", "return;", a lone word. */
export function trivial(n) {
  if (n.length < 8) return true
  if (!/[A-Za-z0-9_$]{3}/.test(n)) return true
  return false
}

/**
 * Fingerprints of the added lines. lines: the hunk as { text, added } in file order, context lines included
 * (added: false), number: the line number of lines[0] in the new file. Returns [{ line, fp, lfp }].
 */
export function fingerprints(lines, number = 1) {
  const ns = lines.map((l) => norm(l.text))
  const out = []
  const nearest = (i, step) => { for (let j = i + step; j >= 0 && j < ns.length; j += step) if (ns[j]) return ns[j]; return '' }
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].added || trivial(ns[i])) continue
    out.push({ line: number + i, fp: h(nearest(i, -1) + '\n' + ns[i] + '\n' + nearest(i, 1)), lfp: h(ns[i]) })
  }
  return out
}
/** One fingerprint for a whole hunk: its added lines, normalised. */
export const hunkFingerprint = (texts) => { const t = texts.map(norm).filter(Boolean).join('\n'); return t ? h(t) : null }
