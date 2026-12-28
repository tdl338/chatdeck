// A form of the page: fields with what is chosen and typed in them. What is typed stays when the form is drawn again. Nothing is kept on the phone.
import { el } from '/el.js'

/** A line with a box that is ticked or not; many: any number of them can be. */
export function pickRow(id, on, many, onclick, ...kids) {
  const b = el('button.row.pick', { type: 'button', id, onclick }, el(many ? 'i.box' : 'i.box.round', null, on ? '✓' : ''), el('div.grow', null, ...kids)); b.setAttribute('role', many ? 'checkbox' : 'radio'); b.setAttribute('aria-checked', String(on)); return b
}
/** fields(v): the fields for what is filled in now, in their order: { key, name, kind: 'line' | 'long' | 'one' | 'any' | 'yes', of: [{ id, name, note }], note, hint, most, need, more: not shown until it is asked for }.
 *  changed(key): show it again; also when something is chosen, not while typing. */
export function former(fields, changed) {
  const v = {}, boxes = new Map(); let open = false
  const pick = (f, x) => { v[f.key] = x; changed(f.key) }
  function box(f) {
    if (f.kind === 'one') {
      const s = el('select', { id: 'f-' + f.key, onchange: () => pick(f, s.value) }, (f.of.some((o) => o.id === (v[f.key] ?? '')) ? f.of : [{ id: '', name: 'Choose…' }, ...f.of]).map((o) => el('option', { value: o.id }, o.name))); s.value = v[f.key] ?? ''; return s
    }
    if (!boxes.has(f.key)) boxes.set(f.key, el(f.kind === 'long' ? 'textarea' : 'input', { id: 'f-' + f.key, ...(f.kind === 'long' ? { rows: 3 } : { type: 'text', autocomplete: 'off' }), maxLength: f.most, placeholder: f.hint ?? '', oninput: (e) => { v[f.key] = e.target.value } }))
    const b = boxes.get(f.key); if (b.value !== (v[f.key] ?? '')) b.value = v[f.key] ?? ''; return b
  }
  const draw = (f) => (f.kind === 'yes' ? el('div.card.field', null, pickRow('f-' + f.key, v[f.key] === true, true, () => pick(f, v[f.key] !== true), f.name))
    : f.kind === 'any' ? el('div.field', { role: 'group', ariaLabel: f.name }, el('span', null, f.name), f.of.length > 0 && el('div.card', null, f.of.map((o, i) => pickRow('f-' + f.key + '-' + i, v[f.key]?.includes(o.id), true, () => pick(f, v[f.key]?.includes(o.id) ? v[f.key].filter((x) => x !== o.id) : [...(v[f.key] ?? []), o.id]), o.name, o.note && el('div.quiet', null, o.note)))), f.note && el('span.quiet', null, f.note))
      : el('label.field', null, el('span', null, f.name), box(f), f.note && el('span.quiet', null, f.note)))
  return {
    v,
    /** The name of the first field that has to be filled in and isn't, or null. */
    missing: () => fields(v).find((f) => f.need && !String(v[f.key] ?? '').trim())?.name ?? null,
    draw() {
      const l = fields(v), more = l.filter((f) => f.more)
      return [...l.filter((f) => !f.more).map(draw), ...(more.length ? [el('button.row.choices-more', { type: 'button', id: 'f-more', ariaExpanded: String(open), onclick: () => { open = !open; changed('') } }, el('span.grow', null, 'More choices'), el('span.' + (open ? 'less' : 'more'))), ...(open ? more.map(draw) : [])] : [])]
    },
  }
}
