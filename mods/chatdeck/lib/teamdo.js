// What the buttons for a team do: those in Coordination (lib/coord.js), in the sidebar's menu (lib/rowmenu.js), and the same ones on the phone page
// (lib/phonemanage.js). bin/team.mjs does the work. Each gives { ok, why: in words for the person, out: what it answered }.
import { exec, terminals } from "herdr";
import { S, setS, BIN, send, liveMembers, listTeams, showItem } from "./common.js";
import { TEAM_STOP } from "../bin/resumable.mjs";

/** Runs `team <args>`: also with what it wrote, as { code, stdout, stderr }. */
export async function team(args, { timeout = 60000, cwd } = {}) {
  const r = await exec("node", [BIN() + "/team.mjs", ...args], { timeout, cwd }).catch((e) => ({ code: 1, stderr: String(e) }));
  let out = null; try { out = JSON.parse(r.stdout); } catch {}
  return { ...r, ok: r.code === 0, out, why: r.code === 0 ? null : String(r.stderr || r.stdout || "").trim().replace(/^team: (refused: )?/, "").slice(0, 200) || "it gave no reason" };
}
const said = (words, r) => (r.ok ? r : { ...r, why: words + ": " + r.why }), no = (why) => ({ ok: false, why });
const membersOf = (id) => liveMembers().filter((m) => m.team === id);

/** The id of a new team from its name: the letters and digits of it, "team" when it has none of a-z and 0-9. Another team that has it already gets out of the way with a number; one of the same name is left for "team new" to refuse. */
export function newTeamId(name, teams) {
  const cut = (n) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0, n).replace(/-$/, "") || "team";
  const taken = (id) => (teams || []).some((x) => x.id === id && (x.name ?? x.id) !== name);
  let id = cut(24); for (let i = 2; taken(id); i++) id = cut(23 - String(i).length) + "-" + i;
  return id;
}
/** teams: the ones there are, when they are at hand. */
export async function newTeam({ folder, name, goal, teams }) {
  if (!folder) return no("Choose the folder the team works in first.");
  if (!name || !goal) return no("Give the team a name and a goal.");
  const id = newTeamId(name, teams ?? await listTeams());
  return { ...said("Couldn't start the team", await team(["new", id, "--name", name, "--goal", goal, "--cwd", folder], { cwd: folder })), id };
}
/** model, effort: only when the person chose them; else Jev or the role decides. */
export async function startMember(id, { name, role, task, model, effort }) {
  const as = String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!as && String(name ?? "").trim()) return no("Give it a name with letters a-z or digits: the team's commands use it.");
  if (!as || !task) return no("Give it a name and what it's responsible for.");
  return said("Couldn't start it", await team(["start", as, task, "--role", role || "implementer", "--team", id, ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : [])]));
}
/** who: a member, or nobody yet. */
export const addTask = (id, title, who) => team(["task", "add", title, ...(who ? ["--for", who] : []), "--team", id], { timeout: 120000 });
/** Members who ended come back into their own conversations. It answers 1 when somebody named is not back, and still says who is. */
export async function resumeTeam(id, names) {
  const r = await team(["resume", ...names, "--team", id], { timeout: 300000 }), left = (r.out?.skipped ?? []).filter((s) => !/^already running/.test(s.why));
  return left.length ? { ...r, ok: false, why: "Not resumed: " + left.map((s) => s.name + " (" + s.why + ")").join(", ") } : said("Couldn't resume", r);
}
export const startLead = async (id) => said("Couldn't start the lead", await team(["relead", "--team", id]));
export async function pauseTeam(id) {
  const lead = membersOf(id).find((m) => m.role === "lead"); if (!lead) return no("No lead is running, so nobody was asked to pause.");
  return said("The lead was not asked to pause", await send(lead.address, "Pause the team: ask every worker to stop after its current step and wait."));
}
/** Every session is ended with "team stop", as the lead would: the work not committed is saved, and the end is on record as meant, not as a crash.
 *  The lead goes last. TEAM_STOP in the log is what lets Resume team offer them all again, ticked (bin/resumable.mjs). */
export async function stopTeam(id) {
  const on = [];
  for (const m of membersOf(id).sort((a, b) => (a.role === "lead") - (b.role === "lead"))) {
    const r = await team(["stop", m.address, "--reason", TEAM_STOP, "--team", id], { timeout: 120000 });
    if (!r.ok && terminals().some((x) => x.address === m.address && x.state === "live")) on.push(m.name + " (" + r.why + ")");
  }
  return on.length ? no("Still running: " + on.join(", ") + ". Try again, or end them in the terminal.") : { ok: true };
}
/** Ends one member; it can be resumed as well. */
export const stopMember = (id, name) => team(["stop", name, "--team", id]);
/** Stops its sessions; its files go to chatdeck-data/trash/teams. */
export async function deleteTeam(id) {
  const r = said("The team was not deleted", await team(["delete", "--team", id, "--force"])); if (!r.ok) return r;
  showItem({ kind: "team", id }); if (S("team", null) === id) setS("team", null); return r;
}
