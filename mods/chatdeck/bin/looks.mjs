// The words and colours of "how is it going", in one place: read by the app (lib/common.js, lib/night.js, lib/nightview.js) and, as it is, by the phone
// page in a browser (phone/page.js). PURE: it imports nothing.
/** Night View's own theme, with the names Herdr's have: dark whatever the theme is. */
export const DARK = { background: '#0b0d10', surface: '#15181c', hover: '#2a2f36', border: '#2a2f36', foreground: '#e8e9eb', muted: '#a9adb3', dim: '#7d838b', accent: '#3b82f6', working: '#e3b341', done: '#6ea8fe', blocked: '#f0716a' }

export const STATUSES = ['blocked', 'working', 'done', 'idle'] // what matters most first
export const statusWord = (st) => (st === 'blocked' ? 'needs you' : st === 'working' ? 'working' : st === 'done' ? 'done' : 'idle')
/** "1 needs you", "2 need you", "3 working". */
export const countWord = (n, st) => n + ' ' + (st === 'blocked' && n !== 1 ? 'need you' : statusWord(st))
/** t: a theme with Herdr's names. */
export const statusColor = (t, st) => (st === 'blocked' ? t.blocked : st === 'working' ? t.working : st === 'done' ? t.done : t.dim)
export const some = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many)
/** 7:05 in the evening is 19:05. at: a time in milliseconds or as text. */
export const clock = (at) => new Date(at).toTimeString().slice(0, 5)
export const comma = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',') // Herdr's toLocaleString puts none
/** A number of tokens in short: 620k, 1.2M. */
export const tok = (x) => (x < 1000 ? String(Math.round(x)) : x < 999500 ? Math.round(x / 1000) + 'k' : x < 999.5e6 ? (x / 1e6).toFixed(x < 9.95e6 ? 1 : 0) + 'M' : (x / 1e9).toFixed(1) + 'B')
/** m: whole minutes. */
export const duration = (m) => (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''))
export const left = (ms) => duration(Math.max(0, Math.round(ms / 60000)))

// ---- a Night Shift, as bin/nightview.mjs describes it ----
const WORKER = { working: ['working', 'working'], review: ['with the lead', 'done'], free: ['waiting', 'idle'] }
/** What a worker's state is called, and the status whose colour it has. */
export const workerLook = (w, over) => { const [word, status] = WORKER[w.state] || WORKER.free; return { word: over ? 'finished' : word, status } }
export const leadStep = (v) => v.lead.step ?? (v.phase === 'over' ? 'finished' : v.phase === 'work' ? 'waiting for the workers' : 'getting ready')
/** The numbers of a shift: [{ n, name, status }]. */
export const shiftNumbers = (v, now) => [
  ...(v.phase === 'over' ? [] : [{ n: left(v.end - now), name: 'left' }]), { n: v.done, name: 'done', status: 'done' },
  ...(v.phase === 'over' ? [] : [{ n: v.working, name: 'being worked on', status: 'working' }]), { n: v.parked, name: 'parked for you' }]
/** [id, name, how long it lasts in ms]. */
export const METERS = [['five', '5-hour limit', 5 * 3600e3], ['week', 'Weekly limit', 7 * 24 * 3600e3]]
// The rings on the phone: orange when something is filling up. Red only for a limit that is nearly used up: around an agent, red means that it needs you.
const FILLING = 75, NEARLY = 95, ORANGE = '#f47230'
export const limitColor = (t, p) => (p >= NEARLY ? t.blocked : p >= FILLING ? ORANGE : t.accent)
export const contextColor = (t, p) => (p >= FILLING ? ORANGE : t.foreground)
/** How full a conversation is, in percent. x: { tokens, window }. */
export const fullness = (x) => Math.min(100, Math.round((x.tokens / x.window) * 100))
/** near: close to where the shift stops, or nearly full. */
export function meterLook(m, over) {
  const note = !m ? 'not known yet' : [m.up != null ? 'up ' + m.up + '% ' + (over ? 'in this shift' : 'since the start') : null, m.stop != null && !over ? 'stops at ' + m.stop + '%' : null].filter(Boolean).join(', ')
  return { text: m ? m.p + '%' : '–', note, near: Boolean(m) && ((m.stop != null && m.stop - m.p <= 5) || m.p >= 90), stop: m && !over ? m.stop ?? null : null }
}
/** What is said instead of the picture when there is no shift to show (v.lead isn't there). */
export const noShift = (v) => (!v ? 'Looking…' : v.phase === 'cut' ? 'The shift was cut off. Open Night Shift in Chatdeck to get its briefing.' : v.phase === 'planned' ? 'A shift on ' + v.project + ' waits for your limit to reset. It starts at ' + clock(v.at) + '.' : v.phase === 'refused' ? 'The last shift didn\'t start. Night Shift in Chatdeck says why.' : v.phase === 'starting' ? 'Checking the guard and running the project\'s tests…' : v.outcome?.why ? 'The shift didn\'t start: ' + v.outcome.why : 'No Night Shift is running.')
/** One line about where a shift is, when there is something to say. */
export const shiftLine = (v) => (v?.phase === 'over' ? 'Shift finished: ' + v.done + ' done, ' + v.parked + ' parked' + (v.broke ? '. It broke off early; the briefing says why.' : '') : v?.phase === 'closing' ? 'Clocking out: writing the briefing' : null)
/** A Morning Briefing where buttons stand under it: without its title and the commands they stand for. */
export const shown = (text) => String(text ?? '').replace(/^# .*\n+/, '').replace(/## Review, keep or undo\n[\s\S]*?(?=\n## |$)/, '').replace(/\n{3,}/g, '\n\n').trim()
/** What became of a night's work (the states of bin/nightmorning.mjs reviewOf). */
export const nightWord = (state) => ({ running: 'running', waiting: 'to review', empty: 'nothing finished', kept: 'kept', some: 'partly kept', aside: 'set aside', undone: 'taken out again', gone: 'not kept' })[state] || ''
