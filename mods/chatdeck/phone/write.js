// The box under a conversation to write to its agent: the files that go along, the list that opens with "/", and what is said before something is sent that may do harm. The
// computer decides what needs a warning (bin/phonesend.mjs). What is typed for each agent stays in this page's memory only.
import { el } from '/el.js'
import { slider } from '/slide.js'
import { WARN, WENT } from '/acts.js'
import { matching, typing } from '/slash.mjs'
import { RULES } from '/phonerules.mjs'
import { choose, MB, most } from '/files.js'

/** box: where it is drawn. hand(file, on, signal): gives the computer a file (upload in files.js). send(to, { text, files, seen }) and commands(to) ask the computer; null: the page is shut. sent(): something was sent. lead(to): goes to the lead of that agent's team and gives its key, or null. */
export function writer(box, { hand, send, commands, sent, lead }) {
  let to = null, all = new Map() // for each agent: { text, files: [{ file, name, size, view, id: what the computer calls it, at: percent that arrived, stop }], seen: the warnings that were said, warn: what is being said now, line: what a command would run, busy, why, say: why in the computer's words, list }
  const my = (key = to.key) => { if (!all.has(key)) all.set(key, { text: '', files: [], seen: new Set(), warn: null, busy: false, why: null, list: null }); return all.get(key) }
  const field = el('textarea', { id: 'say', rows: 1, maxLength: RULES.message, enterKeyHint: 'enter', autocomplete: 'off' }), go = el('button.go.main', { type: 'button', id: 'say-send', onclick: () => post() }, 'Send'), rows = el('div.commands', { hidden: true }), along = el('div.along', { hidden: true }), plus = el('button.go.plus', { type: 'button', id: 'say-file', ariaLabel: 'Add files or photos', onclick: () => add() }, '+'), note = el('p.warn', { role: 'alert' })
  const grow = () => { field.style.height = 'auto'; field.style.height = Math.min(field.scrollHeight + 2, 132) + 'px' }
  field.addEventListener('input', () => { const m = my(); m.text = field.value; m.why = null; paint() })
  async function look(m, who) { m.list = { rows: [], note: 'Asking for the commands…' }; let r; try { r = await commands(who) } catch {} if (!r) { m.list = null; return } m.list = r.ok ? { rows: r.rows } : { rows: [], note: r.why }; if (to === who) paint() }
  function pick(c) { const m = my(); m.text = c.text ?? c.name + ' '; field.value = m.text; paint(); field.focus() }
  function add() {
    const m = my(), key = to.key
    choose((l) => { if (all.get(key) !== m) return; const fit = l.filter((f) => f.size <= RULES.file), left = RULES.files - m.files.length; m.files.push(...fit.slice(0, left)); m.why = fit.length < l.length ? 'big' : fit.length > left ? 'many' : null; if (to?.key === key && !m.warn) paint() })
  }
  /** The files that go along, each with an x to leave it out, also while it is on its way. */
  const stands = (f) => (f.at == null ? MB(f.size) : f.at < 100 ? f.at + '% sent' : 'Arriving…')
  const chips = (m) => m.files.map((f) => el('div.file', null, f.view, el('div', null, el('div.name', null, f.name), f.told = el('div.quiet', null, stands(f))),
    (!m.busy || f.at != null) && el('button.out', { type: 'button', ariaLabel: 'Leave out ' + f.name, onclick: () => { m.files = m.files.filter((x) => x !== f); m.why = null; f.stop?.abort(); paint() } }, '×')))
  /** What changes while typing; the box itself stays, or the keyboard would close. */
  function paint() {
    const m = my(), open = typing(m.text); if (open && !m.list) look(m, to)
    const found = open ? matching(m.list.rows, m.text) : []
    rows.hidden = !open || !(found.length || m.list.note); rows.replaceChildren(...found.map((c) => el('button.command', { type: 'button', onclick: () => pick(c) }, el('b', null, c.name), c.hint && el('span.quiet', null, ' ' + c.hint), el('div.quiet', null, c.what))), ...(open && m.list.note ? [el('p.quiet', null, m.list.note)] : []))
    along.replaceChildren(...chips(m)); along.hidden = !m.files.length; plus.disabled = m.busy || m.files.length >= RULES.files
    note.textContent = m.why ? { big: 'Not added: a file can be ' + most + ' at most.', many: 'Not all were added: ' + RULES.files + ' files at most go with one message.' }[m.why] ?? m.say ?? WENT[m.why] ?? WENT.unsure : ''; note.hidden = !m.why
    go.disabled = m.busy || !(m.text.trim() || m.files.length); go.textContent = m.busy ? 'Sending…' : 'Send'; field.readOnly = m.busy; grow()
  }
  function draw() {
    box.hidden = !to; if (!to) return box.replaceChildren()
    const m = my(); if (!m.warn) { field.value = m.text; field.placeholder = 'Write, or / for skills'; field.ariaLabel = 'Write to ' + to.name; box.replaceChildren(rows, along, note, el('div.say', null, plus, field, go)); return paint() }
    const yes = () => { for (const w of m.warn) m.seen.add(w); m.warn = null; draw(); post() }
    box.replaceChildren(...[el('blockquote', null, [m.text, ...m.files.map((f) => '[file: ' + f.name + ']')].filter(Boolean).join('\n')), m.line && el('pre', { tabIndex: 0 }, el('code', null, m.line)), ...m.warn.map((w) => el('p.warn', { role: 'alert' }, WARN[w](to))),
      m.warn.includes('power') || m.warn.includes('command') ? slider(m.line ? 'Slide to run' : 'Slide to send', yes) : el('button.go.wide.main', { type: 'button', id: 'say-yes', onclick: yes }, 'Send to ' + to.name + ' anyway'),
      ...(m.warn.includes('worker') ? [el('button.go.wide', { type: 'button', id: 'say-lead', onclick: () => { const key = lead(to); if (!key) return; const l = my(key); l.text = [l.text, m.text].filter(Boolean).join('\n'); const files = [...l.files, ...m.files]; l.files = files.slice(0, RULES.files); if (files.length > RULES.files) l.why = 'many'; m.warn = null; m.text = ''; m.files = [] } }, 'Write to the lead instead')] : []),
      el('button.go.wide', { type: 'button', id: 'say-change', onclick: () => { m.warn = null; draw(); field.focus() } }, 'Change it')].filter(Boolean))
  }
  async function post() {
    const who = to, m = my(), text = m.text.trim(), here = () => { if (to?.key === who.key) paint() }; if (m.busy || !(text || m.files.length)) return; m.busy = true; m.why = null; paint()
    for (const f of [...m.files]) if (!f.id) {
      f.at = 0; f.stop = new AbortController(); here()
      let r; try { r = await hand(f, (p) => { f.at = p; f.told.textContent = stands(f) }, f.stop.signal) } catch { r = { ok: false } } f.at = f.stop = null
      if (!r || all.get(who.key) !== m) return // shut meanwhile
      if (r.ok) f.id = r.id; else { m.busy = false; m.why = m.files.includes(f) ? 'file' : null; return here() }
    }
    let r; try { r = await send(who, { text, files: m.files.map((f) => f.id), seen: [...m.seen], line: m.line }) } catch { r = { why: 'unsure' } }
    if (!r || all.get(who.key) !== m) return // shut meanwhile
    m.busy = false; m.line = r.why === 'warn' ? r.say : null; m.say = r.say; if (r.why === 'warn') m.warn = r.warn; else { m.seen.delete('power'); m.seen.delete('command'); if (r.ok) { m.text = ''; m.files = [] } else { m.why = r.why ?? 'unsure'; if (m.why === 'lost') for (const f of m.files) f.id = null } } // 'power' is said for every message, 'worker' once
    if (to?.key === who.key) draw(); if (r.ok) sent()
  }
  return {
    /** Whose box it is: { key, team, who, name }, or null for none. */
    to(x) { if (x?.key === to?.key) return; to = x; draw() },
    /** Puts a text into the box, before what is typed there. */
    put(text) { const m = my(); m.text = [text, m.text].filter(Boolean).join('\n'); m.warn = null; draw(); field.focus() },
    /** Nothing of what was typed stays. */
    clear() { for (const m of all.values()) for (const f of m.files) f.stop?.abort(); all = new Map(); to = null; draw() },
  }
}
