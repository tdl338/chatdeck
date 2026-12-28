// What Chatdeck tells the phone page (specs/phone-page.md): how many conversations of each space and team are in which state, and each team's map: who is in it,
// how many messages went between two members, the titles of their tasks and what the team asks the person. A conversation's title or a message never gets into the file. It counts what the sidebar shows, so something hidden stays out until it needs the person.
import { spaces, home } from "herdr";
import * as fs from "fs/promises";
import { S, setS, BIN, DATA, runNode, readJson, convos, hiddenNow, listTeams, openQuestions, liveMembers, teamLog, bridge, transcriptPath, folderOf } from "./common.js";
import { visibility } from "./hiding.js";
import { STATUSES } from "../bin/looks.mjs";
import { countMessages } from "../bin/teammap.mjs";
import { asShaped, deskOnly } from "../bin/qshape.mjs";
import { shownTitle } from "../bin/phoneview.mjs";
import { levelOf, allows, CHATS } from "../bin/phonerules.mjs";

const known = (st) => (STATUSES.includes(st) ? st : st === "error" ? "blocked" : "idle");
const tally = (list) => { const c = Object.fromEntries(STATUSES.map((s) => [s, 0])); for (const x of list) c[known(x.status)]++; return c; };
/** Who can't go on without the person: blocked, or at rest with a question of theirs open. A question of someone who left is the lead's. */
function waiting(tm, ms) {
  const names = new Set(ms.map((m) => m.name)), who = new Set((tm.questions || []).map((q) => (names.has(q.from) ? q.from : "lead")));
  return ms.map((m) => (who.has(m.role === "lead" ? "lead" : m.name) && known(m.status) !== "working" ? { ...m, status: "blocked" } : m));
}
/** An open question as it is on the card in Coordination, without its Details. */
const asked = (q0) => { const q = asShaped(q0), best = q.style === "card" ? [q.default] : String(q.default ?? "").split(" + ");
  return { id: q.id, from: q.from || "lead", at: Date.parse(q.at) || null, q: q.q, why: q.why, many: q.style !== "card", more: Boolean(q.details), desk: deskOnly(q), undo: q.reversible === true, options: (q.options || []).map((name, i) => ({ name, note: q.notes?.[i], best: best.includes(name) })) }; };
/** The people on a team's map and the messages between them. A member is known by its name; its address stays here. session: the id of its conversation, with which bin/phonedata.mjs finds how full it is; it stays on the computer. */
function mapOf(tm, members, now) {
  const tasks = tm.board?.tasks || [], names = new Set(members.map((m) => m.name)), has = (m, st) => tasks.find((x) => x.owner === m.name && x.status === st);
  return { members: members.map((m) => ({ name: m.name, role: m.role, life: m.life, parent: members.find((p) => p.address === m.parent)?.name ?? null, status: known(m.status), title: shownTitle(has(m, "doing") || has(m, "blocked"), tasks), session: m.session ?? null })),
    questions: (tm.questions || []).map(asked), ties: countMessages(tm.log || [], now).filter((x) => names.has(x.a) && names.has(x.b)) };
}
const whatShows = ({ spaces, live, teams, members, hidden }) => visibility(hidden, { spaces, live, teams, members });
/** The ordinary conversations the sidebar shows, with the name of their space. PURE. */
export function chatsOf(o) { const vis = whatShows(o), space = new Map(o.spaces.map((s) => [s.id, s.name])), team = new Set(o.members.map((m) => m.address)); return o.live.filter((c) => !team.has(c.address) && vis.space(c.space) && vis.convo(c)).map((c) => ({ ...c, space: space.get(c.space) })); }
/** Where a new project can go: beside the ones that are open, each folder once and the one with the most of them first. [{ id: of a project there, name }] */
function homesOf(own) {
  const by = new Map(); for (const s of own) { const up = s.folder.replace(/[\\/]+$/, "").replace(/[\\/][^\\/]*$/, ""); by.set(up, [...(by.get(up) ?? []), s]); }
  return [...by.values()].sort((a, b) => b.length - a.length).map(([s]) => ({ id: s.id, name: s.name }));
}
/** { at, spaces: [{ name, id: when it is a project on this computer, counts }], teams: [{ id, name, counts, members, ties, questions }], resting: [{ id, name }], homes }. Teams with nobody at work are in resting, the newest first. teams: with their log, board and open questions. PURE. */
export function countUp({ spaces, live, teams, members, hidden, now }) {
  const own = teams.filter((tm) => !tm.system && !tm.id.startsWith("selftest-")), vis = whatShows({ spaces, live, teams: own, members, hidden });
  return { at: now, spaces: spaces.filter((s) => vis.space(s.id)).map((s) => ({ name: s.name, id: s.folder && !s.machine ? s.id : null, counts: tally(live.filter((c) => c.space === s.id && vis.convo(c))) })),
    teams: own.map((tm) => [tm, waiting(tm, members.filter((m) => m.team === tm.id))]).filter(([tm, ms]) => ms.length && vis.team(tm)).map(([tm, ms]) => ({ id: tm.id, name: tm.name, counts: tally(ms), ...mapOf(tm, ms, now) })),
    resting: own.filter((tm) => !members.some((m) => m.team === tm.id) && vis.team(tm)).sort((a, b) => String(b.started).localeCompare(String(a.started))).slice(0, 20).map((tm) => ({ id: tm.id, name: tm.name })),
    homes: homesOf(spaces.filter((s) => vis.space(s.id) && s.folder && !s.machine)) };
}
/** While reading is allowed at the computer: where the conversations are of the members that are on the page. With Full control also how to reach them, and the ordinary
 *  conversations the sidebar shows (chats). Else that list isn't there. The page itself gets no file, folder or address. */
async function tellTalks(at, seen, members, chats) {
  const file = at + "talk.json", level = levelOf((await readJson(at + "may.json"))?.level), full = allows(level, "full"); if (!allows(level, "read")) { if (await readJson(file)) await fs.unlink(file); return; }
  const out = {}, reach = async (addr) => { const path = await transcriptPath(addr); return full ? { path, addr, folder: folderOf(addr) } : path && { path }; };
  for (const x of seen.teams) { const own = out[x.id] = {}; for (const m of members) if (m.team === x.id) { const r = await reach(m.address); if (r) own[m.name] = r; } }
  if (full) { const own = out[CHATS] = {}; for (const c of chats) own[c.address.replace(/\W/g, "")] = { ...(await reach(c.address)), name: c.task, app: c.appName, space: c.space, status: known(c.status) }; }
  await fs.writeFile(file, JSON.stringify(out));
}
let tried = 0;
/** While the page is on: writes the counts for bin/phonedata.mjs, and starts the page's program when it isn't running. That one stops by itself
 *  when the counts stop coming, so it never outlives Chatdeck. now: don't wait before trying again. */
export async function tellPhone(now = false) {
  const at = DATA() + "/phone/", lock = await readJson(at + "lock.json"), on = Boolean(lock?.hash && !lock.off && (await readJson(at + "share.json"))?.owner);
  if (S("phoneOn", false) !== on) setS("phoneOn", on);
  if (!on) return;
  const members = await Promise.all(liveMembers().map(async (m) => ({ ...m, session: (await bridge(m.address))?.session_id }))), teams = (await listTeams()).map((tm) => ({ ...tm })), away = hiddenNow(); // copies: the list is the sidebar's too
  for (const tm of teams) {
    if (!members.some((m) => m.team === tm.id)) continue;
    tm.questions = await openQuestions(tm.id); tm.asks = tm.questions.length;
    tm.log = await teamLog(tm.id); tm.board = await readJson(DATA() + "/teams/" + tm.id + "/board.json");
  }
  const all = { spaces: spaces().map((s) => ({ id: s.id, name: s.name, folder: s.folder, machine: s.machine })), live: convos(), teams, members, hidden: away, now: Date.now() }, seen = countUp(all);
  await fs.writeFile(at + "now.json", JSON.stringify(seen)); await tellTalks(at, seen, members, chatsOf(all));
  const run = await readJson(at + "run.json"); if (run?.pid && Date.now() - run.beat < 20000) return;
  if (!now && Date.now() - tried < 60000) return;
  tried = Date.now(); await runNode("chatdeck-phone", [BIN() + "/phonerun.mjs"], home());
}
