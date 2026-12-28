// The rules of the phone page's lock, in one place: the lock (phonelock.mjs) keeps them, the window (lib/phone.js) tells them. PURE.
const MIN = 60000
/** The digits of a PIN; the wrong ones in a row before a wait, and how long that is; the wrong ones in a day before the page switches itself off; how long someone stays signed in without a tap, and at most; the longest answer and the longest message that can be typed; how long Chatdeck has to do what the page asks, after how long the page stops waiting for what takes longer, how long a name and the title of a task can be (TITLE_MAX in teamkit.mjs), and to tell it how an agent stands; how big a file may be, how many go with one message, how long one may take to arrive, and how long it is kept. */
export const RULES = { digits: 6, inRow: 5, wait: 15 * MIN, perDay: 15, idle: 15 * MIN, longest: 720 * MIN, answer: 1000, message: 8000, handOver: 15000, soon: 8000, line: 80, title: 80, look: 5000, file: 25e6, files: 10, upload: 15 * MIN, keep: 7 * 1440 * MIN }
/** What the phone may do, chosen in the window on the computer. The first one holds until something else is chosen there. */
export const LEVELS = ['status', 'read', 'answer', 'full']
/** What each is called. */
export const LEVEL_NAMES = { status: 'Status only', read: 'Read', answer: 'Read and answer', full: 'Full control' }
export const levelOf = (x) => (LEVELS.includes(x) ? x : LEVELS[0])
/** Whether that level allows what the other one is for: each has all of the ones before it. */
export const allows = (level, need) => LEVELS.indexOf(level) >= LEVELS.indexOf(need)
/** In an address of the page, in the place of a team: the ordinary conversations, which are in none. No team can be called this. */
export const CHATS = '~'
/** What was typed on the phone, without control characters, or '' when there is nothing or too much. */
export function typedText(x, most) { const t = typeof x === 'string' ? x.replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ').trim() : ''; return t.length <= most ? t : '' }
