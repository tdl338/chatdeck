#!/usr/bin/env node
// Chatdeck teams: a lead session and long-lived workers that coordinate through Herdr.
// Jev picks each session's model and effort, decides whether a new task goes to an idle
// worker or a new one, and routes every message straight to its recipient or through the lead.
// Jev is optional: without TYPESAFE_API_KEY (or with CHATDECK_JEV=off) models and effort come
// from defaults by role or --model/--effort, and member-to-member messages go through the lead.
//
//   team new <id> --name "Auth migration" --goal "..." [--cwd <dir>]   start a team and its lead
//   team start <name> "<task>" [--task "<board title>"|<T id>] [--worktree] [--new] [--role implementer] [--helper short|long] [--model haiku|sonnet|opus] [--effort low..max] [--cwd <dir>] [--with agents,artifacts,skills,mcp:<server> | --all-tools]
//                                     --task: starts with that board task in its Doing; --worktree: its own git worktree;
//                                     --new: always a new member (Jev may otherwise hand the work to a fitting idle one)
//   team worktrees [--remove <name>]  members' git worktrees (remove refuses one with uncommitted changes)
//   team accept <T id>                lead: take a short helper's result in Review; the helper ends
//   team reject <T id> "<what to fix>"  lead: send a result in Review back to the member that did it
//   team tools [<name> [<kit>]]        a member's tool kit: lean (shell, files, search, web), all, or lean+agents etc.; "+artifacts" adds; changing it restarts the member in its own conversation
//   team mcp [--refresh]              MCP servers a member can be given one by one: team tools <name> +mcp:<id>
//   team send <to> "<message>"        message a member (Jev routes it; without Jev, through the lead unless --direct). To a member with nothing on the board it also becomes a task for it (--no-task: information only); a message that cannot be delivered fails
//   team send <to> "<message>" --now  lead only: stop its current turn and deliver the message at once
//   team report "<message>"           tell your lead (done, stuck, a question)
//   team decided "<decision>" [--context ...]  the person decided something in your chat: recorded, and the lead gets it as an FYI
//   team decisions                    every recorded decision
//   team forward <to> [--from <member>] ["<note>"]  pass on, unchanged, the latest message from <member> that reached you (without --from: the latest one meant for <to>)
//   team stop <name>                  end a member (workers otherwise stay for the next task)
//   team micro [list | run <id> <n>]  start Chatdeck's micro tools (memory guard, ...) if they aren't running; list them; run a manifest action
//   team scout "<topic>" [--files "<where to look>"] | list   lead: a read-only haiku helper maps the files, symbols and line references of a topic into a shared context file (pass it as --context to the members of the round); opt-in
//   team stats [--week|--day|--marker] [--since <marker>] [--no-git] [--team <id>|--all] [--json] | mark "<label>" [--team <id>|--all] | compare <markerA> <markerB> [--all]   cost and time per completed task over time, with the tasks behind each number (bin/stats.mjs)
//   team jev stats [--json]           how Jev's picks turned out: counts by model and effort, fallbacks, whether the tasks were done first time, rejected or blocked, and the idle-close regret rate
//   team unhandled [--json | --clear]  what Chatdeck met and didn't recognise or handle, so it can be fixed (a tool, an agent state, a prompt it couldn't read, a bad manifest)
//   team dev [on|off]                 developer mode: self-heal, the System sidebar area and the Chatdeck team are for people who work on Chatdeck itself, and off otherwise
//   team heal [status|now|pause|resume|dismiss|reopen|set|doctor|clean]  self-heal: fixes for what `team unhandled` shows, on heal/* branches for you to review (bin/heal.mjs)
//   team memguard set <key=value>     change a memory guard setting, e.g. dry_run=true or caps_gb.java=6
//   team resume [<name>...] [--dry]   bring ended members back into their own conversations
//                                     (after Herdr restarts, or "Stop team"); members ended
//                                     with "team stop" and short-lived helpers stay ended
//   team send <to> "<message>" --fyi  no reply needed: goes out with its next real message (at once to a member at rest with a task in Doing)
//   team send <to> "<message>" --expect  you need an answer back: opens request R<n>; answers come with --re R<n>
//   team send|report ... --re <R id>   this answers that request (closes it)
//   team requests [--all] | team requests --close <R id> ["why"]   open requests: who is waiting on whom; close one nobody needs any more
//   team send|start ... --after-reset hold it until the 5-hour usage limit resets
//   team usage                        usage limits now, and whether to start new work or hold it
//   team tune --replay [--since 14d] [--all] [--json]   offline: replay logged nudges against longer timers, train/validation by day; a recommendation only, changes nothing
//   team usage --wakes [--since 7d] [--all] [--json]   the wake ledger: wakes by cause and member, tokens, wasted nudges, Jev override rate (bin/wakes.mjs)
//   team holds [--cancel <id>]        what is held until the reset
//   team board [--request A<n>] [--stage done|installed|released] | team task add "<title, 80 characters at most>" [--for <name>] [--after <id>] [--brief "<text>"] [--done-when "a|b|c"] [--spec <name|path>] [--request A<n>] [--notes "..."]
//   team task show <id> | edit <id> [--title|--brief|--done-when|--spec|--request|--after|--notes|--context ...]
//   team task next | take <id> | done <id> "<one line>" [--commit <sha>] [--files a,b] [--tests "<what ran>: <result>"] [--unverified "<what>"] [--risks "<what>"] | move <id> <status> | assign <id> <name> | remove <id>
//   team request add "<the person's ask, verbatim>" | list      the person's asks, A<n>; tasks link to one with --request
//   team spec add <name> [--from <file>] [--force] | list       specs in the team folder; --spec takes a name or a path (not a temp folder)
//   team permissions   what the person has allowed now (also the last line of team board)
//   team board archive [--older 7d] [--dry-run]   done tasks go to board-archive.jsonl (ids never reused; task show still finds them)
//   team check [--] <command...>      run a check (tests, a build, a grep) and record command + exit + tail; its output and exit code pass through. task done attaches what was run
//   team install-dev <branch> [--base <ref>] [--force] [--dry-run] [--skip-tests] [--resume|--fresh]   put a tested branch into the local install: tests, per-file check, dry run, backup, copy, check, automatic rollback. Needs the person's allow install
//   team release <version> [--as <gh user>] [--wait <min>] [--resume|--fresh]   bump, commit, check for denylisted names and unlisted authors (chatdeck-data/release-denylist.txt, config.json release_authors), push, PR, wait for checks, squash-merge, tag + release. Needs allow push, allow pr and allow release
//   team policy list [--all] | propose | add <install|rm> [--path <folder>] [--branch <glob>] [--if tests-green,backup-made] [--expires 7d] [--note ..] | revoke <id>   standing authorizations: narrow, expiring, logged; never for push/pr/merge/release
//   team branches [--json] | --prune [--dry] [--into <ref>]   local branches: last commit, merged into, worktree, unpushed; prune deletes only branches fully contained in <ref> (default the installed commit) and not checked out. A real prune is asked
//   team why <file>[:line[-line]] | <file>#<Symbol.path> | --task T<n> | --session <id> | --request <id> [--json]   who changed this and why: member, session, model, task, the request in its own words, the reason, commit/PR/release (from the code history, recorded automatically; git blame where there is no record)
//   team verify <T id> [--no-rerun] [--json]   re-run the checks a task recorded where they ran, pass/fail per check, and risk flags (failing or missing checks, files outside --context, security/data paths, big diff)
//   team task order <id> <id> ...     these come first, in this order (team task next and the board follow it)
//   team ask "<question>" [--options "a|b"] lead only: a question for the person, collected in Coordination
//   team questions [--all] | team answer <id> "<answer>"
//   team perms [--apply <rule,...>] [--remove <rule,...>]   permission rules proposed from what members ran
//   team send|report|task add ... --context <file[:120-180],...>  sources for the receiver, with an optional line hint to start at
//   team context <member> [--since <task id|iso time>] [--last 40] [--max 12000]  what a member actually did, from its conversation
//   team watch                        make sure the team's watchdog runs
//   team delete --team <id> [--force] stop its sessions and watchdog; its files move to chatdeck-data/trash/teams
//   team rename --team <id> "<name>"
//   team reload [<name>...] [--force] restart members in their own conversations (picks up the task-board gate)
//   team ls | team log [--json] | team digest [--since <iso>] [--write]
//   team selftest [--live [--cwd <folder>]] [--keep] [--json]  check the team machinery on a throwaway team (--live: one real Haiku member)
//   team cost [--since 2d|12h|<iso>] [--json] | team cost --session <id|path>   tokens and estimated cost per member, and what the context held
//
// The team comes from --team, $CHATDECK_TEAM, or the calling terminal's team label.
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, renameSync, statSync, realpathSync } from 'node:fs'
import { join, resolve, dirname, isAbsolute } from 'node:path'
import { homedir, loadavg, cpus } from 'node:os'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { runningOf } from './running.mjs'
import { validateManifest, expand, expandRun, supportedHere } from './toolkit.mjs'
import { developerOn, setDeveloper, configFile } from './devmode.mjs'
import { appendLogLine, readLogSince } from './logarchive.mjs'
import { unhandled, entries as unhandledEntries, summarize as unhandledSummary, clear as unhandledClear, logFile as unhandledFile } from './unhandled.mjs'
import { watchdogCode, helperCode, readJson, heldReportsOf, addHeldReport, takeHeldReports, isRoutineReport, REPORT_HOLD_MS, requestsOf, addRequest, closeRequest, usage, addHold, holdsOf, updateHold, addFyi, takeFyis, fyiBlock, addQuestion, questionsOf, updateQuestion, boardOf, addTask, changeTask, ensureNextId, archiveDone, findTask, readArchive, doneTime, nextTaskFor, byRank, orderTasks, STATUSES, proposeRules, appliedRules, setRules, settingsPathOf } from './teamkit.mjs'
import { runStats } from './stats.mjs'
import { noteCause, readWakes, reportOf, formatReport, replayOf, formatReplay } from './wakes.mjs'
import { ghUserFor, ghEnv } from './ghcred.mjs'
import { sweepQuestions, TITLE_MAX, taskText, taskFieldsFrom, doneRecord, doneLines, asksOf, addAsk, askProgress, SPEC_NAME, specsDirOf, resolveSpec, specLine, appendTaskNote, provHooks } from './teamkit.mjs'
import { endedOf, recordEnded, markResumed, endedHint, workdirOf, parsePlan, setPlan, addCheckpoint } from './teamkit.mjs'
import * as WIP from './wip.mjs'
import { resumeBrief } from './handoff.mjs'
import { addKeep, dropKeep, keepsOf, keepHolds } from './closing.mjs'
import { openJournal, peek as peekJournal } from './journal.mjs'
import { gitPosition, markInstalled, markReleased, readInstalled, writeInstalled } from './stages.mjs'
import { runCheck, recordCheck, readChecks, checksFile, tailOf, redact, lineOf, gitTop, treeFingerprint, headOf, buildEvidence, evidenceLines, verifyEvidence, verifyText } from './evidence.mjs'
import { checkRules, allowedKinds, parseDecision, permissionsText, changedKinds } from './gaterules.mjs'
import { installDev, installText } from './installdev.mjs'
import { stateOf as policyState, readPolicies, policyFile, addPolicy, revokePolicy, covers as policyCovers, logUse as policyUse, usesOf, listText as policyText, proposal as policyProposal, parseWhen, CONDITIONS } from './policy.mjs'
import { release as runRelease, releaseText, KINDS_NEEDED } from './release.mjs'
import { ask, jevOn, readChoice, statsOf, resumeOffers, readScore, largeContext, taskOverlap, EFFORT_RUBRIC, MODEL_CRITERIA, byRole, reworkWarnings, UNSURE_RULE } from './jev.mjs'

const HOME = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
const ROOT = join(HOME, 'chatdeck-data', 'teams')
const argv = process.argv.slice(2)
// team check <command...>: the words after the command are the checked command's own, so team's flags are read only before them
// (up to a "--" when there is one, else up to the word "check"): "team check node t.mjs --team x" keeps its --team.
const reach = () => { const c = argv.findIndex((a, k) => a === 'check' && (k === 0 || argv[k - 2] === '--team' || argv[k - 1] === '--team')); if (c < 0) return argv.length; const d = argv.indexOf('--', c); return d < 0 ? c : d }
const flag = (k) => { const i = argv.indexOf(k); if (i < 0 || i >= reach()) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v }
const has = (k) => { const i = argv.indexOf(k); if (i < 0 || i >= reach()) return false; argv.splice(i, 1); return true }
const out = (x) => process.stdout.write((typeof x === 'string' ? x : JSON.stringify(x, null, 2)) + '\n')
// A refusal goes back to whoever ran the command, agent or person, with the exact error, the command as they ran it,
// the right form, and the fact that nothing was sent or changed, so they can fix it and run it again.
const ORIG_ARGS = process.argv.slice(2)
const quoteArg = (a) => /^[\w@%+=:,./\\-]+$/.test(a) ? a : '"' + String(a).replace(/"/g, '\\"') + '"'
// What the person has allowed now, in one line (decisions plus active standing authorizations): "install: standing P1; push, pr, release: closed".
function permissionsLine(id) {
  const standing = readPolicies(policyFile(HOME)).filter((p) => policyState(p) === 'active' && (!(p.scope || {}).team || p.scope.team === id)).map((p) => ({ id: p.id, kind: p.kind }))
  return permissionsText(allowedKinds(readJson(join(dirOf(id), 'decisions.json'), [])), standing)
}
const usageFor = (c) => { try { return readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => new RegExp('^//\\s+team ' + c + '\\b').test(l) || (c === 'task' && /^\/\/\s+team task /.test(l)) || (c && new RegExp('^//\\s+team [a-z|]*\\b' + c + '\\b').test(l))).map((l) => l.replace(/^\/\/\s+/, '  ')).slice(0, 4).join('\n') } catch { return '' } }
const fail = (m) => {
  const c = ORIG_ARGS.find((a) => !a.startsWith('--'))
  const usage = usageFor(c)
  process.stderr.write('team: refused: ' + m + '\nYou ran: team ' + ORIG_ARGS.map(quoteArg).join(' ') + '\nNothing was sent or changed. Fix it and run the command again.' + (usage ? '\nUsage:\n' + usage : '') + '\n')
  process.exit(1)
}

function hc(args) {
  const r = spawnSync('hc', args, { encoding: 'utf8', shell: process.platform === 'win32' ? false : false })
  return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
}
const hcJson = (args) => { const r = hc([...args, '--json']); try { return JSON.parse(r.stdout) } catch { return null } }
const me = process.env.HC_TERMINAL_ID || null
const myTerm = me ? hcJson(['get', me]) : null
const labelsOf = (t) => (t && (t.labels || (t.terminal && t.terminal.labels))) || {}

const explicitTeam = flag('--team')
let cmd = argv.shift()
let scoutFile = null // team scout: where its helper writes the shared context file
// team selftest: no team needed; it makes and removes its own.
if (cmd === 'selftest') { const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'selftest.mjs'), ...argv], { stdio: 'inherit' }); process.exit(r.status ?? 1) }
const teamId = explicitTeam || process.env.CHATDECK_TEAM || labelsOf(myTerm).team

const dirOf = (id) => join(ROOT, id)
const now = () => new Date().toISOString()
function log(id, entry) {
  appendLogLine(dirOf(id), { t: now(), ...entry })
}
function readLog(id) {
  try { return readFileSync(join(dirOf(id), 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] }
}
function teamInfo(id) { try { return JSON.parse(readFileSync(join(dirOf(id), 'team.json'), 'utf8')) } catch { return null } }
function members(id) {
  const ls = hcJson(['ls']) || { terminals: [] }
  return (ls.terminals || []).filter((t) => labelsOf(t).team === id || (t.labels && t.labels.team === id))
}
// hc ls doesn't always carry labels: fall back to hc get per terminal.
function membersDetailed(id) {
  const ls = hcJson(['ls']) || { terminals: [] }
  const outl = []
  for (const t of ls.terminals || []) {
    const full = hcJson(['get', t.address]) || t
    const L = labelsOf(full)
    if (L.team === id) outl.push({ address: t.address, name: full.name || t.name || t.address, status: t.status, state: t.state || (full.terminal || full).state, labels: L })
  }
  return outl
}
const nameOf = (m) => m.labels['chatdeck.name'] || m.name

// Jev: model and starting effort for a task. Jev off, unsure or unreachable: a default by role.
// "by" says who picked (jev, default or you); it becomes the member's chatdeck.picked label.
async function pickModel(task, role) {
  if (!jevOn()) return byRole(role, 'default for ' + role + ' (Jev off)', task)
  const r = await ask({ role, task: task.slice(0, 6000) }, {
    model: { type: 'choice', instructions: 'A coding agent will work on this task as one member of a team. Which model should run it? Pick the cheapest that will still do it well. ' + UNSURE_RULE, criteria: MODEL_CRITERIA },
    effort: { type: 'score', instructions: 'How much reasoning effort should the agent spend on this task? Rate the lowest level that will still get it right.', criteria: EFFORT_RUBRIC },
  })
  if ('fail' in r) return byRole(role, 'Jev ' + r.fail + ': default for ' + role, task)
  const m = readChoice(r.answers.model, MODEL_CRITERIA, { soft: true })
  const e = readScore(r.answers.effort)
  return {
    model: 'fail' in m ? byRole(role, '', task).model : m.choice,
    effort: 'fail' in e ? byRole(role, '', task).effort : e.effort,
    by: 'fail' in m && 'fail' in e ? 'default' : 'jev',
    p: 'fail' in m ? null : Number(m.p.toFixed(2)), soft: !('fail' in m) && m.soft ? true : undefined,
    score: 'fail' in e ? null : Number(e.score.toFixed(2)), conf: 'fail' in e ? null : Number(e.confidence.toFixed(2)),
    why: 'fail' in m ? 'Jev ' + m.fail + ': fallback for ' + role : (m.soft ? 'Jev leaned this way (' + m.p.toFixed(2) + '): ' : '') + MODEL_CRITERIA[m.choice],
  }
}

// Task titles can run to hundreds of characters; the board keeps them whole, the log only needs enough to recognise the task.
const shortTitle = (s, n = 80) => { s = String(s || ''); if (s.length <= n) return s; const cut = s.lastIndexOf(' ', n); return s.slice(0, cut > 40 ? cut : n) + '…' }
// What every member keeps in mind on every turn: short on purpose. The details are in "team help <topic>", and the
// commands themselves say what to do next (refusals, "next", tips), so they teach at the moment they are needed.
const TEAM_CMD = join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs').replace(/\\/g, '/')
const HELP_LINE = 'The "team" command talks to the team (also: node ' + TEAM_CMD + '). "team help <topic>" has the details: ' + 'board, requests, scout, verify, messages, worktrees, kits, usage, context, helpers, evidence, install, resume.'
const LONG_NOTE = 'Run builds, test suites and installs that take over a minute in the background, with a summary or failures-only reporter; messages reach you only after your current command ends.'
const MEMBER_RULES = [
  'How the team works:',
  '- Messages tagged <team-message from="..."> are from teammates, not the person; <team-fyi> needs no reply; from="watchdog" is the team\'s watchdog. What the person types in your own chat is work you do right away, without asking the lead (the board records it).',
  '- Other work needs a board task in your Doing: "team task take <id>" or "team task next". None? End your turn: a task added for you arrives as a message. Follow-up work you find in your own task: team task add "<title>" (it is yours; the lead is told). Work for others goes through the lead.',
  '- Evidence, not claims: when a claim can be checked (a test, a command, a render, a grep), check it with team check <command...> (it records the command, exit code and output tail; task done attaches them with the git head and diffstat) and say what you did not check as "not verified". Never assert behaviour you did not run.',
  '- Finished: team task done <id> "<one line>" [--commit <sha>] [--files a,b] [--tests "<what ran>: <result>"] [--unverified "<what you did not check>"] [--risks "<what could break>"]. That is your report; then take your next task. Put long detail in a file and give its path. Read a task in full with team task show <id>: its brief, done-when list, spec and notes.',
  '- A task can have a spec (a file in the team folder, named in your start message): read it before you start. A task "after" another waits until that one is done.',
  '- Resumability: a limit, a crash or a stop can end your turn at any time. Make a plan first (team task plan <id> "step 1|step 2|step 3"), commit each working step, and checkpoint after each step: team task progress <id> "<what is done>" --next "<what comes next>" [--step <n>]. Whoever carries on (you after a restart, or a member handed the task) starts from that checkpoint, your commits and the snapshot of your uncommitted work that Chatdeck saves when your turn ends (team task wip <id>).',
  '- Questions and blockers: team report "..." to the lead, never to the person (no AskUserQuestion).',
  '- Need something back: team send <name> "..." --expect. A message with request="R7" is answered with --re R7. No reply needed: --fyi. A decision the person makes in your chat: team decided "...".',
  '- Keep messages short: attach sources with --context <file[:lines]> instead of retelling them; pass a message on with team forward <name> --from <member>.',
  '- Read only what you need: find the spot with Grep, then Read with offset/limit. ' + LONG_NOTE,
  '- Missing a tool (subagents, pages, a skill, MCP)? Ask the lead and say why.',
].join('\n')
// The Chatdeck system team (info.system): it looks after Chatdeck itself. Self-heal starts its fix sessions as members of it.
const systemNote = (info) => info.system ? [
  'This is the Chatdeck system team: it looks after Chatdeck itself, whose repository is ' + info.cwd + '. Self-heal (bin/heal.mjs, the "Self-heal" card) starts fix sessions as members of this team, each in its own git worktree on a heal/* branch, and the person reviews them here.',
  'Rules that always hold: never push, open a pull request, merge or release unless the person says so in this conversation; work in worktrees, not in the repository folder; the installed Chatdeck (~/.config/herdr-app) is only changed on the person\'s say-so. "team heal status" shows what self-heal has caught and which branches wait.',
].join('\n') : null
function leadPrompt(id, info) {
  return [
    ...(systemNote(info) ? [systemNote(info)] : []),
    'You are the lead of the team "' + info.name + '" (team id ' + id + '). Goal: ' + info.goal,
    'You manage: plan, start members, give work as board tasks, review results, and ask the person for the decisions that are theirs. Do not implement yourself. ' + HELP_LINE.replace('helpers.', 'helpers, start, questions.'),
    [
      'How you run the team:',
      '- Start a member with its first task: team start <name> "<what it is for>" --role <role> --task "<board title>"' + (jevOn() ? ' (Jev picks model and effort, and may give the work to an idle member that fits; --new starts the new one anyway).' : ' --model haiku|sonnet|opus --effort low..max (the cheapest that does the job well). First check team ls for an idle member whose last task fits.') + ' Add --worktree for members who change files in a git repository, and --with agents|artifacts|skills|mcp:<server> only when the work needs it (team mcp lists servers).',
      '- All work is board tasks: team task add "<title>" --for <member> --context <files>; team task order T4 T2 T7 sets the order; team board shows where things stand (check it instead of asking members).',
      '- A member\'s "task done" is its report. Routine reports arrive together in batches: handle a batch in one turn. Members may add follow-up tasks for themselves (you get an FYI); move or remove ones that do not fit.',
      '- The watchdog may send one line "Close candidates: ...": idle members that nothing keeps. While idle closing is off (the default) nothing closes by itself: close one with team stop <member> (team resume brings it back). With team heal set idle_close=on: keep any with team keep <member> "<why>" [--until T<n>|2h]; the rest close in 30 min (snapshot and ended record). After a restart it tells you which tasks were interrupted: team resume <member>, or team task handoff <T id> --new <name>. team help resume has the details.',
      '- A short helper (--helper short) finishes into Review: team accept <T id> takes the result and ends the helper; team reject <T id> "<what to fix>" sends it back to the same helper, which keeps its context.',
      '- When nothing needs you, end your turn: reports start your next one. No waiting loops ("hc wait", checking team log).',
      '- The person\'s asks: record each one verbatim with team request add "<their words>" (gives A<n>), then link its tasks with --request A<n>; team request list shows progress. Structured tasks: --brief for detail, --done-when "a|b" for checks, --spec for a spec in the team folder, --after T<n> to wait for another task.',
  '- Need an answer: --expect. Answering, or passing on an answer for someone: --re R7. Pass a message on unchanged: team forward <to> --from <member>. No reply needed: --fyi. A message with work to a member that has nothing on the board also becomes a task for it (--no-task for "thanks", "hold off" and other plain information). Stop a member\'s turn (--now) only when its current work would be wasted.',
      '- Questions only the person can answer: team ask "<question>" --options "a|b" --default a --reversible yes|no --deadline 2h (all four are required: the choices, what you recommend, whether it can be undone cheaply, by when), then carry on; the answer comes back as a message. A reversible question takes its default after the deadline: you are told to go ahead, and you say so in your next report to the person. An irreversible one blocks until they answer. Never AskUserQuestion.',
      '- Standing authorizations (team policy list|add|revoke|propose): narrow, expiring permissions for install and rm only (never push, pr, merge or release). Add one only after the person said yes to a team ask; team policy propose prints the first one to put to them.',
      '- Before big work, team usage; if it says hold, add --after-reset.',
      '- Decisions the person made in a member\'s chat reach you as FYIs: fold them into the spec in batches.',
      '- Give tasks as what to do plus --context files, in a few lines.',
      'Habits that save tokens and time:',
      '- Pick the model by the work: mechanical work (running a named script or command, re-running tests, changelog or version edits, install or verify, renames, formatting) goes to haiku at --effort low, or to no member at all when a command does it (team check, team install-dev, team release). Ambiguous work (unclear cause, design, a spec to interpret) goes to the larger model. When unsure: the smaller model for mechanical work, the larger for ambiguous. team jev stats warns when a model\'s picks are sent back too often.',
      '- No --new by default: an idle member whose last task is related keeps its context and takes the work. Use --new only when you have a reason (parallel work, a clean slate).',
      '- Batch related tasks onto one member (team task add ... --for <member>, several at once) instead of one member per task.',
      '- Say exactly where to look: --context file:line-range for every file that matters. When two or more members will work in the same unfamiliar area, team scout "<topic>" first (one read-only haiku pass writes a shared context file) and pass it with --context.',
      '- Trust a member\'s report: its diffstat and test result are the evidence. Spot-check (read the diff, run the tests) only on a risk signal: tests failing or not run, files changed that the task did not name, security, data or migration work, an unusually large diff, a member that sounds unsure. Do not re-read every diff or re-run every suite.',
      '- Read-only work (finding, listing, summarising code) goes to a haiku member; save sonnet and opus for changes and hard reasoning.',
      '- The gate refuses git push, gh pr create/merge, gh release and writes to the installed Chatdeck unless the person said so in the conversation: then record it with team decided "allow push" (pr, release, install, rm, or all; "forbid <kind>" takes it back; an explanation after the kind is fine: team decided "allow install (the person said so)"). Redirects such as 2>&1 and >/dev/null are not writes. Your own team\'s documents are yours to write: chatdeck-data/teams/<your team>/specs and scout. team permissions shows what is allowed now.',
    ].join('\n'),
  ].join('\n\n')
}
function workerPrompt(id, info, name, role, task, lead, extra = {}) {
  return [
    'You are "' + name + '", a ' + role + ' on the team "' + info.name + '" (team id ' + id + '), led by ' + lead + '. Team goal: ' + info.goal,
    'Your task: ' + task + (extra.boardTask ? '\nIt is on the board as ' + extra.boardTask.id + ' ("' + shortTitle(extra.boardTask.title, 80) + '"), already in your Doing: start now, and finish it with team task done ' + extra.boardTask.id + ' "<result>".' : ''),
    ...(extra.worktree ? [worktreeNote(extra.worktree)] : []),
    ...(extra.short ? ['You are a short-lived helper. When you finish, team task done <id> "<result>" sends your result to the lead for review; then end your turn. The lead accepts it (you end) or sends it back with what to fix (carry on in this conversation).'] : []),
    MEMBER_RULES,
    HELP_LINE,
  ].join('\n\n')
}
// "team help <topic>": the details the prompts leave out, read when needed.
const HELP = {
  board: 'Task board. team board [--request A<n>] | team task add "<title>" (80 characters at most; the detail goes in --brief) [--for <name>; an ended one (stopped, or lost in a restart) is resumed to take it; a short helper or a name never started is refused] [--after <id>] [--brief ".."] [--done-when "a|b|c"] [--spec <name or path>] [--request A<n>] [--notes ".."] [--context files] | team task show <id> (everything on it) | team task edit <id> (same flags as add) | team task next | take <id> | done <id> "<one line>" [--commit <sha>] [--files a,b] [--tests "<what ran>: <result>"] [--unverified ".."] [--risks ".."] [--now] [--context files] | plan <id> "step 1|step 2" (the steps; no text shows them) | progress <id> "<what is done>" [--next "<next step>"] [--step <n>] (a checkpoint: what is done, what is next, HEAD and whether the tree is dirty) | handoff <id> <member>|--new <name> [--dry] [--force] (the same worktree and branch, a brief built from the task: plan, checkpoints, commits, uncommitted work) | wip <id> (snapshots of uncommitted work) | restore <id> [--snapshot <n>] [--force] (put one back; refuses over a dirty tree, --force saves it first) | move <id> todo|doing|review|blocked|done | assign <id> <name> | order <id> <id> ... | remove <id>. A task after another waits for it. team board archive [--older 7d] [--dry-run]: done tasks move to board-archive.jsonl, off the board (a done task an open one comes after stays; team task show still finds them). Task ids come from a stored counter, so the id of a removed or archived task is never given out again.\nAsks: team request add "<the person\'s words>" gives A<n>; team request list shows progress per ask. Specs: team spec add <name> --from <file>.\nMembers work only on a task in their Doing (the board enforces it; without one: read and team/hc commands only). A member adds tasks only for itself (straight into its Doing, FYI to the lead). "task done" reports to the lead (held with other routine reports while the lead is idle; --now sends at once) and names your next task. Work the person types in your chat is recorded as "From you: …" by itself.',
  requests: 'Requests. team send <name> "<question>" --expect opens R<n>; the receiver answers with team send <asker> "<answer>" --re R<n> (or team report ... --re R<n> to the lead); answers go straight to the asker. Passing on someone else\'s answer: add its --re. team requests [--all] lists them; team requests --close R<n> ["why"] closes one nobody needs. Stopping a member closes the requests it asked or owed. team ls shows waitingOn and owes. The watchdog reminds a member sitting on a request.',
  messages: 'Messages. team send <name> "<message>" (Jev may route it through the lead; --direct for a plain fact). To a member with nothing on the board the message also becomes a task for it, so it can act; add --no-task for plain information (thanks, hold off, FYI-like) that is not work. --fyi: no reply needed, goes with the next real message (at once to a member at rest with a task in Doing: it may be waiting for it). --now (lead): stop the member\'s turn and deliver at once. team report "<message>": to the lead; one that asks nothing is held with other routine reports while the lead is idle (questions, blockers and --now go at once). team forward <to> --from <member> ["note"]: pass a message on unchanged (keeps its request number). team decided "<decision>": record the person\'s decision; the lead gets an FYI; team decisions lists them. Keep messages to the result in 1-3 lines plus a file path.',
  worktrees: 'Worktrees. team start <name> ... --worktree gives a member its own git worktree, <repo>/.claude/worktrees/<name>, detached at origin\'s main line. Make branches there (git switch -c <branch> origin/main), commit and push from there; never check out branches in the main folder or another member\'s worktree (a branch can be checked out in only one). The first time, Claude Code asks the person to trust the folder. team worktrees [--remove <name>] lists them or removes a stopped member\'s (git refuses one with uncommitted changes).',
  kits: 'Tool kits. Members start lean: shell, files, search, web; no subagents, skills or MCP servers (each tool definition is sent with every request). team start ... --with agents|artifacts|skills or --all-tools; later team tools <name> +artifacts (restarts it in its own conversation); team tools lists kits. MCP servers: give only the ones the work needs, one by one: team mcp lists them (team mcp --refresh reads them again), then --with mcp:Fireflies,mcp:serena or team tools <name> +mcp:Fireflies (-mcp:<id> takes one away). +mcp gives every server (rarely needed). Claude in Chrome is mcp:claude-in-chrome.',
  usage: 'Usage limits. team usage gives ok, careful or hold. Near the limit, add --after-reset to team send or team start and it goes out when the 5-hour limit resets; team holds [--cancel <id>] lists what is held.',
  context: 'Sources. --context <file[:lines],...> on team send, team report, team task add and task done attaches files for the receiver to read itself; a line hint (src/pace.ts:120-180) says where to start. team context <member> [--since <task id>] [--last 40] shows what a member actually did, from its own conversation. Read only what you need; the board refuses a second whole read of a large file once. The watchdog compacts a member with a large conversation between tasks: keep what must survive in files or on the board.',
  helpers: 'Helpers. team start <name> "<task>" --helper short (its task done goes to Review: team accept <T id> takes the result and ends it, team reject <T id> "<what to fix>" sends it back; the watchdog reminds you after 10 minutes and accepts it 30 minutes later) or --helper long (stays). team stop <name> ends a member; team resume [<name>...] brings ended members back into their own conversations.',
  start: 'Starting members (lead). team start <name> "<what it is for>" [--context files[:lines]] --role implementer|tester|reviewer|writer --task "<board title>"|<T id> [--model haiku|sonnet|opus] [--effort low..max] [--worktree] [--with ...] [--new] [--cwd <dir>] [--after-reset]. Without --task it waits for a task from you. With Jev on it may give the work to an idle member that fits (the output says so); --new starts the new member anyway. Efficient starts: no --new by default (an idle related member keeps its context and takes the work), batch related tasks onto one member, give exact files and line ranges with --context (or a team scout file), and read-only exploration goes to --model haiku. Pick by the work: mechanical (running a named script or command, re-running tests, changelog or version edits, install or verify, renames, formatting) = haiku at --effort low, or no member when a command does it (team check, team install-dev, team release); ambiguous (unclear cause, design, a spec to interpret) = the larger model; when unsure, the smaller for mechanical and the larger for ambiguous. team jev stats warns when a model\'s picks are reworked too often.',
  why: 'Code history (everyone, read-only). Every edit a team session makes is recorded automatically (hooks write nothing the agent sees, no tokens): file and lines, the enclosing function or class, the request it answered, the task, and the assistant\'s words just before the change. team why src/a.js:40-60 shows the changes behind those lines (found by the line\'s fingerprint, so still right after lines moved), team why src/a.js#Chat.render a function or class, team why --task T12 | --session <id> | --request <id> everything one of them changed. Per change: member, session, model, time, task, the request verbatim, the reason, commit/PR/release once known. No record: git blame, and it says so. --json for the raw data. You need not run it on every edit; use it when you must know why code is the way it is before changing it.',
  verify: 'Verify with evidence, beyond tests. (1) team smoke [--part rail,chat] [--mod <folder>]: runs `herdr-app check` on a scratch copy of the mod and renders EVERY part (header, rail, top, chat, status, coord, search, pop, digest, rowmenu, tools, toolpop, hub, dev) in its empty first frame, and prints elements, depth and text per part; non-zero when a part throws. Run it after any lib/*.js change, and paste its output in your report. team smoke --json for data. (2) Structure: `herdr-app check <mod> --print-spec` prints the element tree of the default view, smoke.mjs reads it for every part (readSpec: elements, depth, texts); scripts/test-smoke.mjs shows how to assert on texts and counts. (3) Pixels: herdr-app shot <file.png> saves the RUNNING window frame (then Read the png). That window shows the INSTALLED Chatdeck, not your worktree, so it proves nothing about unreleased code until the person installs it; never drive the real display with clicks or keys. (4) Terminals: hc read <t> --lines 0 shows a terminal screen as text. NOT possible: pixels of a worktree build, clicks, timers, live data (a check starts with empty agents, spaces and shared state), geometry or overlap of elements. Say so in your report: "rendered in check, not seen on screen".',
  scout: 'Scout (lead, opt-in). team scout "<topic>" [--files "<where to look>"] [--name <member>]: a read-only haiku helper (Edit tools denied, told to change nothing else) writes ONE file under the team folder (scout/<topic>.md) with the files, line ranges, symbols, entry points and gotchas for the topic, and finishes into Review (team accept its task). Pass the file to the members that follow with --context <file> on team start, team task add or team send, so each starts from it instead of exploring the same code. Use it when two or more members will work in the same unfamiliar area; skip it for a one-file task or code you have just read. team scout list shows the files.',
  install: 'Installing and releasing (members, lead). team install-dev <branch>: tests in a copy of the branch, each changed file against the install (new, clean, same, differs: a differs is refused unless --force; --base <ref> names the branch the install came from), a dry run in a scratch app home with herdr-app check, a backup under chatdeck-data/backups, the copy, herdr-app check on the install, and an automatic rollback from the backup if anything fails. --dry-run stops after the dry run and needs no permission. Otherwise it needs the person\'s "allow install", recorded with team decided; the ban comes back afterwards. (The re-ban is kept in decisions.json; the log gets a line only when something actually changed state.) team release <version> [--as <gh user>]: bump mod.json and the CHANGELOG heading, commit, push, PR, wait for checks, squash-merge, tag + release; each step stops on failure and says where. It needs allow push, allow pr and allow release. --as uses that gh account for this command only (the global login is not switched).',
  evidence: 'Evidence (members, lead). team check [--] <command...> runs a command (a test, a build, a grep) where you are, passes its output and exit code through and records command + exit + the last lines of output + the state of the files. team task done attaches, on its own: the git head, the diffstat since the task began, the files changed outside the task\'s --context and every check you ran since you took it; a report with a failing or missing check, a security/data path or a big diff is flagged. Say "not verified" for what you did not check. The lead runs team verify <T id>: it re-runs the recorded checks in your folder (only ones recorded with team check, and not ones the gate would ask about) and prints pass/fail per check and the flags; --no-rerun prints the flags only.',
  resume: 'Resuming and closing (members, lead). Nothing is lost when a member stops. A turn that ends with uncommitted work leaves a snapshot (a commit object kept under refs/chatdeck/wip/..., the branch, index and git stash stay as they were): team task wip <T id> lists them, team task restore <T id> [--snapshot n] [--force] puts one back. Plan and checkpoints: team task plan <id> "step 1|step 2", team task progress <id> "<done>" --next "<next>" [--step n] after each step. team stop <name> keeps an ended record (conversation, worktree, branch, task); team resume <name> brings a stopped member back, rebuilding a lost conversation from the task. team task handoff <T id> <member>|--new <name> [--dry] [--force] gives a task to another member in the same worktree and branch with a brief (plan, checkpoints, commits, uncommitted work, next step). After done a task goes on: team board --stage done|installed|released. team install-dev and team release keep a journal: rerun, or --resume, to continue after the last finished step; --fresh starts over. Limits and errors (watchdog): at 95% of the 5-hour use working members are asked to checkpoint and every tree is snapshotted; after the reset or an API error the carry-on message quotes the last checkpoint; an API error is retried after 1, 2, 4 and 8 minutes, then the lead is told. After a Herdr restart the watchdog marks Doing tasks whose owner lost its conversation as interrupted, snapshots them and tells the lead team resume <name>; team heal set auto_resume=on (developer mode) lets it resume them itself. Idle members (closing is OFF by default: the watchdog only lists candidates to the lead, once, and stops nobody; team heal set idle_close=on turns closing on, developer mode): nobody with a task, uncommitted work, unmerged commits, an owed request, a question to the person or a lead keep is ever closed. Others become candidates after 1 h idle; the lead gets ONE line (Close candidates: ...), and they close after 30 min unless kept: team keep <member> "<why>" [--until T<n>|2h|<time>], team keep list, team keep drop <member>. Idle 6 h with nothing pending that touches its work: closed at once, except on the first pass after the watchdog starts (an install), when it goes through the same line and countdown. Closing is team stop, so team resume brings it back. CHATDECK_NO_IDLE_CLOSE=1 also silences the candidate line.',
  questions: 'Questions for the person (lead). team ask withdraw <Q id> "<why>" closes one that is a duplicate or overtaken (lead only; gone from Coordination, nobody is told to go ahead); team ask "<question>" --options "a|b|c" --default <a> --reversible yes|no --deadline <30m|4h|date> (all four required): shown in Coordination; a reversible question takes its default after the deadline (you are told, and say so to the person), an irreversible one waits; the answer comes back as a message. team questions [--all]; team answer <id> "<answer>"; team drop-question <id>. Never AskUserQuestion: it stops you until the person is back.',
}
// The Claude conversation a member's terminal last ran: the status-line bridge saves it per terminal
// (it follows /clear), and members started since this version also carry it as a label.
function sessionOf(address, labels) {
  try { const j = JSON.parse(readFileSync(join(HOME, 'chatdeck-data', 'sessions', address + '.json'), 'utf8')); if (j.session_id) return j.session_id } catch {}
  return labels['chatdeck.session'] || null
}

// Everyone the team has started, by name, from its log: the latest start wins; "team stop" marks them stopped.
function formerMembers(id) {
  const byName = new Map(), stopped = new Set()
  for (const e of readLog(id)) {
    if (e.kind === 'start' || e.kind === 'resume') { if (e.address) byName.set(e.to, { ...(byName.get(e.to) || {}), ...e }); stopped.delete(e.to) }
    if (e.kind === 'stop') stopped.add(e.to)
  }
  return { byName, stopped }
}

// B9: what the lead needs after a compaction beyond the board counts: open asks with the task each is about, tasks interrupted or waiting
// in review, what is installed but not released, the questions waiting for the person (with their text), and the standing authorizations.
function leadExtraLines(id, tasks, reqs) {
  const L = [], doingOf = (n) => tasks.filter((t) => t.owner === n && t.status === 'doing').map((t) => t.id)
  if (reqs.length) L.push('- Open requests: ' + reqs.map((x) => x.id + ' ' + x.from + '→' + x.to + (doingOf(x.to)[0] ? ' (on ' + doingOf(x.to)[0] + ')' : '') + ' "' + shortTitle(x.text || '', 50) + '"').join('; '))
  const inter = tasks.filter((t) => t.status === 'doing' && t.interrupted)
  if (inter.length) L.push('- Interrupted (the owner lost its conversation): ' + inter.map((t) => t.id + ' (' + t.owner + ': team resume ' + t.owner + ')').join(', '))
  const rev = tasks.filter((t) => t.status === 'review')
  if (rev.length) L.push('- In review, waiting for a decision: ' + rev.map((t) => t.id + ' "' + shortTitle(t.title, 50) + '"' + (t.owner ? ' (' + t.owner + ')' : '')).join('; ') + '.')
  const inst = tasks.filter((t) => t.status === 'done' && t.stage === 'installed')
  if (inst.length) L.push('- Installed but not released: ' + inst.map((t) => t.id).join(', ') + ' (team release).')
  const qs = questionsOf(id).filter((q) => q.status === 'open')
  if (qs.length) L.push('- Questions waiting for the person: ' + qs.map((q) => q.id + ' "' + shortTitle(q.q || '', 60) + '"' + (q.default ? ' (default: ' + shortTitle(String(q.default), 30) + ')' : '')).join('; '))
  try {
    const ps = readPolicies(policyFile(HOME)).filter((p) => policyState(p) === 'active' && (!p.scope || !p.scope.team || p.scope.team === id))
    if (ps.length) L.push('- Standing authorizations: ' + ps.map((p) => p.id + ' ' + p.kind + (p.scope && p.scope.branch ? ' ' + p.scope.branch : '') + (p.scope && p.scope.path ? ' ' + p.scope.path : '') + ' (until ' + String(p.expires).slice(0, 10) + ')').join('; '))
  } catch {}
  return L
}

// B3: what a member's record needs to be resumed, taken while its terminal is still there (after a kill Herdr no longer
// answers with labels, and a later terminal may reuse the address).
function endedRecordOf(id, m, why) {
  const L = m.labels || {}, n = nameOf(m)
  const g = hcJson(['get', m.address]), term = g && (g.terminal || g)
  const wt = worktreesOf(id)[n]
  const cwd = (wt && existsSync(wt.path) ? wt.path : null) || (term && term.cwd) || null
  const branch = cwd ? git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).out : ''
  return { address: m.address, session: sessionOf(m.address, L), role: L.role, life: L.life, model: L['chatdeck.model'], effort: L['chatdeck.effort'], picked: L['chatdeck.picked'], task: L['chatdeck.task'], cwd, worktree: wt ? wt.path : null, branch: branch && branch !== 'HEAD' ? branch : null, head: cwd ? git(cwd, ['rev-parse', 'HEAD']).out || null : null, tasks: boardOf(id).tasks.filter((t) => t.owner === n && t.status !== 'done').map((t) => t.id), why }
}

// Every member but the lead runs with the task-board gate (bin/taskgate.mjs, a PreToolUse hook): it can only
// work on a board task it has taken. The hook comes in through --settings, so the project's own settings stay as they are.

// Tool kits. Every built-in tool's definition is sent with every request, and the Skill tool brings the whole skill
// list (measured on a first request: 27.1k tokens with all tools, 14.6k with the lean kit). Members start lean; the
// lead adds what a member's work needs. Unknown names (REPL and Poll without Code Mode) are ignored by Claude Code.
const KIT_BASE = ['REPL', 'Poll', 'Bash', 'PowerShell', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TaskStop', 'TaskOutput', 'BashOutput', 'KillShell']
// MCP tools reach the model through ToolSearch: Claude Code lists their names and loads a definition when it's needed.
// Without ToolSearch it can't defer them, so every MCP tool's full definition goes into the context, then back in after
// each compaction: a member with all MCP servers and no ToolSearch compacted on every turn (790 tools, about 500k
// tokens). So every kit with MCP tools (the artifacts pages server included) also gets ToolSearch.
const KIT_EXTRAS = { agents: ['Agent'], artifacts: ['Artifact', 'ArtifactComments', 'ArtifactData', 'Skill', 'ToolSearch'], skills: ['Skill'], mcp: ['ToolSearch'] }
const kitsFile = (id) => join(dirOf(id), 'kits.json')
function kitsOf(id) { try { return JSON.parse(readFileSync(kitsFile(id), 'utf8')) } catch { return {} } }
function setKit(id, name, kit) { const k = kitsOf(id); k[name] = kit; mkdirSync(dirOf(id), { recursive: true }); writeFileSync(kitsFile(id), JSON.stringify(k, null, 2)) }

// MCP servers a member can be given one at a time (kit part "mcp:<server>"; bare "mcp" is every server).
// The list comes from `claude mcp list` in the team's folder (it checks each server, so it takes a while) and is kept
// for a day in mcp-servers.json; `team mcp --refresh` reads it again. A claude.ai connector's id is its name without
// "claude.ai " and with spaces as "_" ("Acme Ops" is Acme_Ops), the way its tools are named. Claude in Chrome is
// built into Claude Code and not in that list: members get --no-chrome unless they're given it.
const CHROME = 'claude-in-chrome'
const mcpFile = (id) => join(dirOf(id), 'mcp-servers.json')
const mcpIdOf = (name) => { const m = /^claude\.ai (.+)$/.exec(name); return m ? m[1].replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') : name }
function listMcp(cwd) {
  const r = spawnSync('claude', ['mcp', 'list'], { cwd: cwd || undefined, encoding: 'utf8', timeout: 180000, shell: process.platform === 'win32' })
  const servers = [{ id: CHROME, name: 'Claude in Chrome', kind: 'builtin', status: 'built into Claude Code' }]
  for (const line of String(r.stdout || '').split(/\r?\n/)) {
    const m = /^(.+?): (\S.*?) - ([✔✗!⏸].*)$/u.exec(line.trim())
    if (!m) continue
    const connector = /^claude\.ai /.test(m[1])
    servers.push({ id: mcpIdOf(m[1]), name: m[1], kind: connector ? 'connector' : 'server', ...(connector ? { url: m[2].replace(/\s+\((HTTP|SSE)\)$/, '') } : {}), status: m[3].replace(/^[✔✗!⏸]\s*/u, '') })
  }
  if (servers.length < 2 && r.status !== 0) fail('could not list MCP servers: ' + String(r.stderr || r.error || 'claude mcp list failed').trim().slice(0, 200))
  return servers
}
function mcpServersOf(id, cwd, refresh) {
  let cached = null
  try { cached = JSON.parse(readFileSync(mcpFile(id), 'utf8')) } catch {}
  if (!refresh && cached && Array.isArray(cached.servers) && Date.now() - Date.parse(cached.at) < 24 * 3600 * 1000) return cached.servers
  const servers = listMcp(cwd)
  mkdirSync(dirOf(id), { recursive: true })
  writeFileSync(mcpFile(id), JSON.stringify({ at: now(), cwd: cwd || null, servers }, null, 2))
  return servers
}
// A name the lead typed ("fireflies", "claude.ai Fireflies", "claude_ai_Fireflies") to the server's id, or null.
function findMcp(servers, word) {
  const w = String(word).toLowerCase().replace(/^claude[._]ai[ _]/, '').replace(/\s+/g, '_')
  return servers.find((s) => s.id.toLowerCase() === w || s.name.toLowerCase() === w) || null
}

// "lean", "all", "agents,artifacts", "+artifacts" (added to the current kit), "-agents" (taken from it),
// "+mcp:Fireflies" (one MCP server), "+mcp" (every MCP server), "-mcp" (none). Server parts are separated by commas,
// spaces or "+", since server names may contain "-". `servers` (from mcpServersOf) is read only when a server is named.
function parseKit(spec, current = 'lean', servers = () => []) {
  const s = String(spec || '').trim()
  if (!s || s.toLowerCase() === 'lean') return 'lean'
  if (s.toLowerCase() === 'all') return 'all'
  const parts = current === 'all' ? Object.keys(KIT_EXTRAS) : current.split('+').slice(1)
  const have = new Set(parts.filter((p) => !p.startsWith('mcp:')))
  const picked = new Set(parts.filter((p) => p.startsWith('mcp:')).map((p) => p.slice(4)))
  if (!/^[+-]/.test(s)) { have.clear(); picked.clear() }
  for (const m of s.matchAll(/([+-]?)(mcp:[^\s,+]+|[A-Za-z]+)/g)) {
    const sign = m[1] || '+', word = m[2].toLowerCase()
    if (word === 'lean') continue
    if (word.startsWith('mcp:')) {
      const name = m[2].slice(4)
      if (sign === '-') { for (const p of picked) if (p.toLowerCase() === name.toLowerCase() || findMcp([{ id: p, name: p }], name)) picked.delete(p); continue }
      const found = findMcp(servers(), name)
      if (!found) fail('unknown MCP server "' + name + '". team mcp lists the servers a member can be given (team mcp --refresh reads them again).')
      picked.add(found.id)
      continue
    }
    if (!(word in KIT_EXTRAS)) fail('unknown tool kit part "' + word + '". Kits: lean (shell, files, search, web), all, or lean plus any of: ' + Object.keys(KIT_EXTRAS).join(', ') + ', mcp:<server> (team mcp lists them)')
    if (sign === '-') { have.delete(word); if (word === 'mcp') picked.clear() } else have.add(word)
  }
  // Every server ("mcp") covers any single one.
  const one = have.has('mcp') ? [] : [...picked].sort((a, b) => a.localeCompare(b)).map((p) => 'mcp:' + p)
  return ['lean', ...Object.keys(KIT_EXTRAS).filter((x) => have.has(x)), ...one].join('+')
}

// What a kit means for Claude Code: its argv, and the MCP allowlist for the member's settings file (null: none).
//   No MCP: --strict-mcp-config (only the project's own .mcp.json).
//   Some servers (mcp:<server>, or the artifacts kit, whose pages server loads only without --strict-mcp-config):
//     allowedMcpServers with just those servers and the project's own. Servers are matched by name, claude.ai
//     connectors by URL. A list with no name in it lets no connector through, so a placeholder name always goes in.
//   Every server (mcp): nothing narrowed.
//   Without --strict-mcp-config Claude Code also reads the .mcp.json of the folder and of every folder above it, and
//   stops at a prompt before the first turn when it finds servers nobody approved there (a new worktree always has
//   some): projectMcp approves the project servers the kit gives and turns the others off, so there is no prompt.
// Claude in Chrome is off (--no-chrome) unless the kit has it or every server.
// The servers in the .mcp.json files Claude Code reads for a folder: its own, and each folder's above it.
function projectMcpNames(cwd) {
  const names = new Set()
  for (let d = resolve(cwd); ; d = dirname(d)) {
    try { for (const n of Object.keys(JSON.parse(readFileSync(join(d, '.mcp.json'), 'utf8')).mcpServers || {})) names.add(n) } catch {}
    if (dirname(d) === d) break
  }
  return [...names]
}
function kitPlan(kit, cwd, servers = () => []) {
  if (kit === 'all') return { args: [], allow: null, missing: [] }
  const parts = kit.split('+').slice(1)
  const extras = parts.filter((p) => !p.startsWith('mcp:'))
  const picked = parts.filter((p) => p.startsWith('mcp:')).map((p) => p.slice(4))
  const everyServer = extras.includes('mcp')
  const tools = [...KIT_BASE, ...extras.flatMap((x) => KIT_EXTRAS[x] || []), ...(picked.length ? ['ToolSearch'] : [])]
  const args = ['--tools', [...new Set(tools)].join(',')]
  if (!everyServer && !picked.includes(CHROME)) args.push('--no-chrome')
  if (everyServer) return { args, allow: null, missing: [] }
  const proj = cwd && join(cwd, '.mcp.json')
  const projArgs = proj && existsSync(proj) ? ['--mcp-config', proj] : []
  const named = picked.filter((p) => p !== CHROME)
  if (!named.length && !extras.includes('artifacts')) return { args: [...args, '--strict-mcp-config', ...projArgs], allow: null, missing: [] }
  let projNames = []
  if (projArgs.length) { try { projNames = Object.keys(JSON.parse(readFileSync(proj, 'utf8')).mcpServers || {}) } catch {} }
  const list = named.length ? servers() : []
  const allow = [{ serverName: 'chatdeck-none' }, ...projNames.map((n) => ({ serverName: n }))]
  const missing = []
  for (const p of named) {
    const s = findMcp(list, p)
    if (!s) missing.push(p)
    else allow.push(s.kind === 'connector' && s.url ? { serverUrl: s.url } : { serverName: s.name })
  }
  const found = cwd ? projectMcpNames(cwd) : []
  const given = new Set(allow.map((a) => a.serverName).filter(Boolean))
  const projectMcp = found.length ? { enabled: found.filter((n) => given.has(n)), disabled: found.filter((n) => !given.has(n)) } : null
  return { args: [...args, ...projArgs], allow, missing, projectMcp }
}
// Without the Skill tool a member can't load the chatdeck-team skill: its text goes into the instructions instead.
// The hooks a team session runs with (--settings): PreToolUse (task board, re-read guard, branch switching, settings
// writes), SessionStart after a compaction (the rules and current state back), and Stop for members (a turn that
// ends without a report). Members also compact earlier than the person's own sessions: a member's whole task is
// usually one long turn, so only Claude Code's own threshold can compact it in the middle (CHATDECK_MEMBER_COMPACT,
// tokens; 0 leaves the person's setting).
const MEMBER_COMPACT = Number(process.env.CHATDECK_MEMBER_COMPACT ?? 250000)
// allow: the kit's MCP allowlist (kitPlan), written as allowedMcpServers; null leaves MCP servers alone.
// projectMcp: the project (.mcp.json) servers it approves and turns off, so Claude Code doesn't ask (kitPlan).
let hookViaHelperMemo = null
function hookViaHelper() {
  // Only with the client there: a hook command that can't run (bash exits 127) lets every tool call through.
  if (hookViaHelperMemo == null) hookViaHelperMemo = process.platform !== 'win32' && !process.env.CHATDECK_NO_HELPER && existsSync(join(HOME, 'mods', 'chatdeck', 'bin', 'chatdeck-hook')) && spawnSync('bash', ['-c', 'true']).status === 0
  return hookViaHelperMemo
}
function gateSettings(id, name, readsOnly, allow = null, projectMcp = null) {
  const p = join(dirOf(id), 'gate', name + '.json')
  // Through bin/chatdeck-hook (bash, handing the work to the helper; it runs taskgate.mjs itself whenever the helper
  // can't answer) where bash is there; else, and on Windows, the script.
  const via = hookViaHelper()
    ? 'bash "' + join(HOME, 'mods', 'chatdeck', 'bin', 'chatdeck-hook') + '" gate'
    : 'node "' + join(HOME, 'mods', 'chatdeck', 'bin', 'taskgate.mjs').replace(/\\/g, '/') + '"'
  const cmd = via + ' --team ' + id + ' --name ' + name + (readsOnly ? ' --reads-only' : '')
  // Code history ("who changed what, and why", provcapture.mjs): these hooks only write what Claude Code hands them
  // into a spool folder and return (printing nothing, no agent tokens); the helper does the parsing and the writing.
  // Everyone gets them, the lead too. Without bash they go through a small node script.
  const provBase = hookViaHelper()
    ? 'bash "' + join(HOME, 'mods', 'chatdeck', 'bin', 'chatdeck-hook') + '" prov'
    : 'node "' + join(HOME, 'mods', 'chatdeck', 'bin', 'provspool.mjs').replace(/\\/g, '/') + '"'
  const ph = provHooks(provBase, id, name)
  const hooks = {
    PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: cmd, timeout: 20 }] }],
    PostToolUse: ph.PostToolUse,
    UserPromptSubmit: ph.UserPromptSubmit,
    SessionStart: [{ matcher: 'compact', hooks: [{ type: 'command', command: cmd + ' --event session-start', timeout: 20 }] }, ...ph.SessionStart],
    Stop: [...(readsOnly ? [] : [{ hooks: [{ type: 'command', command: cmd + ' --event stop', timeout: 20 }] }]), ...ph.Stop],
  }
  let modelSettings
  if (!readsOnly && MEMBER_COMPACT > 0) {
    let models = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']
    try { models = [...new Set([...models, ...Object.keys(JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8')).modelSettings || {})])] } catch {}
    modelSettings = Object.fromEntries(models.map((m) => [m, { autoCompactWindow: MEMBER_COMPACT }]))
  }
  mkdirSync(join(dirOf(id), 'gate'), { recursive: true })
  const approvals = projectMcp ? { enabledMcpjsonServers: projectMcp.enabled, disabledMcpjsonServers: projectMcp.disabled } : {}
  writeFileSync(p, JSON.stringify({ hooks, ...(modelSettings ? { modelSettings } : {}), ...(allow ? { allowedMcpServers: allow } : {}), ...approvals }, null, 2))
  return p
}
// Members' git worktrees (team start --worktree): <repo>/.claude/worktrees/<name>, recorded in worktrees.json so a
// resumed member goes back to its own. Inside the repository folder, so Claude Code's trust in it covers them.
const worktreesFile = (id) => join(dirOf(id), 'worktrees.json')
function worktreesOf(id) { try { return JSON.parse(readFileSync(worktreesFile(id), 'utf8')) } catch { return {} } }
function git(cwd, args) { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }); return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() } }
function makeWorktree(id, name, cwd) {
  const top = git(cwd, ['rev-parse', '--show-toplevel'])
  if (top.code !== 0) return { error: cwd + ' is not in a git repository' }
  const root = resolve(top.out)
  const path = join(root, '.claude', 'worktrees', name)
  let created = false
  if (!existsSync(path)) {
    // Detached at the remote's main line when there is one (else what the main folder has): the member makes its own branches.
    const base = ['origin/HEAD', 'origin/main', 'origin/master'].find((b) => git(root, ['rev-parse', '--verify', '--quiet', b]).code === 0) || 'HEAD'
    const r = git(root, ['worktree', 'add', '--detach', path, base])
    if (r.code !== 0) return { error: 'git worktree add failed: ' + (r.err || r.out).slice(0, 300) }
    created = true
  }
  // Keep the worktrees (and the copied local settings) out of git status, without touching a tracked file.
  try {
    const info = join(resolve(root, git(root, ['rev-parse', '--git-common-dir']).out), 'info'), excl = join(info, 'exclude')
    let cur = existsSync(excl) ? readFileSync(excl, 'utf8') : ''
    for (const line of ['/.claude/worktrees/', '.claude/settings.local.json']) if (!cur.split(/\r?\n/).includes(line)) cur += (cur && !cur.endsWith('\n') ? '\n' : '') + line + '\n'
    mkdirSync(info, { recursive: true }); writeFileSync(excl, cur)
  } catch {}
  // The project's local permission rules (not in git) apply in the worktree too.
  const local = join(root, '.claude', 'settings.local.json')
  if (existsSync(local)) { try { mkdirSync(join(path, '.claude'), { recursive: true }); writeFileSync(join(path, '.claude', 'settings.local.json'), readFileSync(local)) } catch {} }
  const all = worktreesOf(id); all[name] = { path: path.replace(/\\/g, '/'), root: root.replace(/\\/g, '/'), at: now() }
  writeFileSync(worktreesFile(id), JSON.stringify(all, null, 2))
  return { path: all[name].path, root: all[name].root, created }
}
// What an idle member would carry into a new task, for Jev's reuse question (counts and sizes only: no paths or code leave the machine).
// Context: its conversation's size and turns. Files: what its worktree has changed, and how many the new task names.
function contextOf(address, labels) {
  try {
    const sid = sessionOf(address, labels); if (!sid) return null
    const projects = join(homedir(), '.claude', 'projects')
    for (const d of readdirSync(projects)) {
      const p = join(projects, d, sid + '.jsonl'); if (!existsSync(p)) continue
      const size = statSync(p).size
      const turns = size > 30e6 ? null : (readFileSync(p, 'utf8').match(/"type":"user"/g) || []).length
      return { kb: Math.round(size / 1024), turns }
    }
  } catch {}
  return null
}
function worktreeFiles(w) { // files changed in a member's worktree against the line it branched from, plus uncommitted ones; null: not a usable worktree
  if (!w || !existsSync(w.path)) return null
  const base = ['origin/HEAD', 'origin/main', 'origin/master'].find((b) => git(w.path, ['rev-parse', '--verify', '--quiet', b]).code === 0)
  const st = git(w.path, ['status', '--porcelain']); if (st.code !== 0) return null
  const files = new Set(st.out.split('\n').filter(Boolean).map((l) => l.slice(3).trim().replace(/^.* -> /, '')))
  if (base) for (const f of git(w.path, ['diff', '--name-only', base + '...HEAD']).out.split('\n').filter(Boolean)) files.add(f)
  return { files: [...files].slice(0, 300), clean: st.out === '' }
}
const worktreeNote = (w) => 'You work in your own git worktree, ' + w.path + ' (your current folder), not in the main folder ' + w.root + '. Make your branches here (git switch -c <branch> origin/main, or from the branch you build on), and commit and push from here. Never check out branches in the main folder or in another member\'s worktree. A branch can be checked out in only one worktree at a time: to build on another member\'s branch, have it pushed and branch from origin/<branch>.'
// A member's git reaches the private repository as the repository's configured gh account (config.json gh_user), through a credential helper in git's own
// environment config: `env GIT_CONFIG_...=... claude ...`. The global gh login is never switched and no token is put anywhere.
function ghPrefix(cwd, role) {
  if (role === 'lead' || !cwd) return []
  try {
    const cfg = readJson(configFile(), {}), tops = new Set(), g = (a) => spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' })
    const top = g(['rev-parse', '--show-toplevel']).stdout.trim(), common = g(['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim()
    if (top) tops.add(top); if (common) tops.add(dirname(common))
    const user = ghUserFor(cfg, [...tops]); return user ? ['env', ...ghEnv(user, fileURLToPath(new URL('./ghcred.mjs', import.meta.url)))] : []
  } catch { return [] }
}
function spawnClaude({ id, name, role, life, model, effort, prompt, cwd, outlive, parent, picked, resume, task, kit, deny, noParent }) {
  const session = resume || randomUUID()
  // Its tool kit: as asked, else as recorded for it, else lean for a new member and every tool for one started before kits.
  const k = kit || kitsOf(id)[name] || (resume ? 'all' : 'lean')
  if (kit || !resume) setKit(id, name, k)
  // The rules are in the first message (short, with "team help" for details), so a resumed member, which keeps its
  // conversation, gets nothing added: the skill is no longer pasted in again on every resume.
  // The lead runs the same hook for its re-read guard only (--reads-only); it has no task-board gate.
  const teamCwd = (teamInfo(id) || {}).cwd
  const plan = kitPlan(k, cwd, () => mcpServersOf(id, teamCwd || cwd, false))
  const gate = gateSettings(id, name, role === 'lead', plan.allow, plan.projectMcp)
  // Back in its own conversation (resume, reload): FYIs held for it come along with the note, so changes made while
  // it was away reach it at once instead of waiting for its next team message.
  const fyHeld = resume ? takeFyis(id, name) : []
  if (fyHeld.length) prompt = fyiBlock(fyHeld) + '\n\n' + prompt
  const args = ['run', '--bg', '--name', (id + '-' + name).toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32)]
  if (cwd) args.push('--cwd', cwd)
  args.push('--label', 'team=' + id, '--label', 'role=' + role, '--label', 'chatdeck.name=' + name, '--label', 'chatdeck.model=' + model, '--label', 'chatdeck.effort=' + effort)
  if (life) args.push('--label', 'life=' + life)
  if (picked) args.push('--label', 'chatdeck.picked=' + picked)
  args.push('--label', 'chatdeck.session=' + session)
  if (gate && role !== 'lead') args.push('--label', 'chatdeck.gate=1')
  if (task) args.push('--label', 'chatdeck.task=' + task.slice(0, 200))
  if (outlive) args.push('--outlive-parent')
  if (parent) args.push('--parent', parent)
  // The lead answers to the person, not to whichever terminal ran "team new": no parent, so hc's notes about it aren't typed into that session.
  if (role === 'lead' || noParent) args.push('--no-parent')
  // hc's own flags go before "--": everything after it is the program's argv.
  // A known session id: "team resume" can always find this member's conversation again.
  // The self-test starts members without a model: a plain process in the same terminal setup.
  if (process.env.CHATDECK_SELFTEST === '1' && process.env.CHATDECK_FAKE_MEMBER === '1') args.push('--json', '--', 'node', '-e', 'setInterval(()=>{},1e9)')
  else args.push('--json', '--', ...ghPrefix(cwd, role), 'claude', resume ? '--resume' : '--session-id', session, '--model', model, '--effort', effort, ...plan.args, ...(gate ? ['--settings', gate] : []), ...(deny ? ['--disallowedTools', deny] : []), prompt)
  const r = hc(args)
  let j = null
  try { j = JSON.parse(r.stdout) } catch {}
  const address = j && (j.address || (j.terminal && j.terminal.address))
  if (r.code !== 0 || !address) { for (const x of fyHeld) addFyi(id, x); return { ok: false, address, raw: r } }
  // A program that can't start exits at once: check, and say why instead of leaving a dead session behind.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.CHATDECK_SPAWN_WAIT_MS ?? 2500))
  const t = hcJson(['get', address])
  const term = t && (t.terminal || t)
  if (term && term.state === 'finished') {
    const screen = hc(['read', address, '--lines', '0']).stdout.trim().split('\n').filter(Boolean).slice(-3).join(' ')
    return { ok: false, address, raw: { ...r, stderr: 'it exited at once (code ' + term.exit_code + ')' + (screen ? ': ' + screen : '') } }
  }
  // A server the kit names that this machine no longer has: started without it, and said so.
  if (plan.missing.length) process.stderr.write('MCP servers not found, started without them: ' + plan.missing.join(', ') + ' (team mcp --refresh)\n')
  return { ok: true, address, raw: r }
}

// One watchdog per team (bin/watchdog.mjs): delivers held work after a usage-limit reset, nudges a stalled
// team, compacts members whose context grew large, and hands over FYIs. Started by the commands that run a team.
// One watchdog watches every team (watchdog.mjs --all, terminal "chatdeck-watch"). Before 0.1.15 each team had its
// own (<team>-watch): those are replaced by the shared one.
const WATCH_NAME = 'chatdeck-watch'
function ensureWatchdog(id) {
  if (!id || process.env.CHATDECK_NO_WATCHDOG) return null
  try { ensureTools() } catch {}
  const ls = hcJson(['ls']) || { terminals: [] }
  const live = (ls.terminals || []).filter((t) => t.state === 'live')
  const gone = (address) => { for (let i = 0; i < 20 && (() => { const y = hcJson(['get', address]); const z = y && (y.terminal || y); return z && z.state === 'live' })(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250) }
  for (const t of live) {
    if (t.name === WATCH_NAME || !/-watch$/.test(t.name || '')) continue
    const g = hcJson(['get', t.address]), x = g && (g.terminal || g)
    if (!x || !labelsOf(x)['chatdeck.watch']) continue
    hc(['kill', t.address]); gone(t.address); hc(['rm', t.address])
  }
  const cur = live.find((t) => t.name === WATCH_NAME)
  if (cur) {
    // Still on old code: a watchdog restarts itself when Chatdeck changes, but one started before it could (or whose
    // restart failed) keeps running what it loaded. Given a minute to notice the change itself, then replaced.
    const S = readJson(join(HOME, 'chatdeck-data', 'watch.json'), {}), code = watchdogCode()
    if (S.code === code.stamp || Date.now() - code.at < 60000) return cur.address
    const g = hcJson(['get', cur.address]), x = g && (g.terminal || g)
    if (x && x.created_ms && Date.now() - x.created_ms < 60000) return cur.address
    hc(['kill', cur.address]); gone(cur.address); hc(['rm', cur.address])
    log(id, { kind: 'watch', from: 'watchdog', to: 'team', text: 'was running older Chatdeck code: restarted it on the current code' })
  }
  const r = hc(['run', '--bg', '--name', WATCH_NAME, '--no-parent', '--outlive-parent', '--no-notify', '--label', 'chatdeck.watch=all', '--cwd', HOME, '--json', '--', 'node', join(HOME, 'mods', 'chatdeck', 'bin', 'watchdog.mjs'), '--all'])
  try { const j = JSON.parse(r.stdout); return j.address || (j.terminal && j.terminal.address) } catch { return null }
}
// The helper (helper.mjs, terminal "chatdeck-helper"): one node process the mod and the hooks hand small jobs to,
// instead of starting node each time. Started by the mod (and "team helper"); replaced when it runs old code and
// didn't start again on its own within a minute.
const HELPER_NAME = 'chatdeck-helper'
function ensureHelper() {
  if (process.env.CHATDECK_NO_HELPER) return null
  const ls = hcJson(['ls']) || { terminals: [] }
  const cur = (ls.terminals || []).find((t) => t.name === HELPER_NAME && t.state === 'live')
  if (cur) {
    const S = readJson(join(HOME, 'chatdeck-data', 'helper.json'), {}), code = helperCode()
    if (S.code === code.stamp || Date.now() - code.at < 60000) return cur.address
    const g = hcJson(['get', cur.address]), x = g && (g.terminal || g)
    if (x && x.created_ms && Date.now() - x.created_ms < 60000) return cur.address
    hc(['kill', cur.address])
    for (let i = 0; i < 20 && (() => { const y = hcJson(['get', cur.address]); const z = y && (y.terminal || y); return z && z.state === 'live' })(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
    hc(['rm', cur.address])
  }
  const r = hc(['run', '--bg', '--name', HELPER_NAME, '--no-parent', '--outlive-parent', '--no-notify', '--label', 'chatdeck.helper=1', '--cwd', HOME, '--json', '--', 'node', join(HOME, 'mods', 'chatdeck', 'bin', 'helper.mjs')])
  try { const j = JSON.parse(r.stdout); return j.address || (j.terminal && j.terminal.address) } catch { return null }
}
// Tools (tools/README.md): small programs that watch something and write a status file, shown by Chatdeck as chips, cards and the
// hub. The first is memguard. Each tool's manifest (tools/<id>/tool.json in the mod, or chatdeck-data/tools/<id>/ for your own) says
// how to start it; Chatdeck starts it as a terminal, restarts it when it stops, goes silent or runs old code, and quietly leaves it
// out where it doesn't apply (another OS, no python3). Started by the mod, by "team micro", and by every team command that runs a
// team (so a tool is up before members resume). CHATDECK_NO_TOOLS=1 turns all off; CHATDECK_NO_<ID>=1 turns one off.
const MOD_DIR = join(HOME, 'mods', 'chatdeck')
const DATA_DIR = join(HOME, 'chatdeck-data')
function toolManifests() {
  const found = new Map(), problems = []
  for (const dir of [join(MOD_DIR, 'tools'), join(DATA_DIR, 'tools')]) {
    let ids = []
    try { ids = readdirSync(dir) } catch { continue }
    for (const id of ids) {
      const file = join(dir, id, 'tool.json')
      let m
      try { m = JSON.parse(readFileSync(file, 'utf8')) } catch (e) { if (existsSync(file)) problems.push(file + ': ' + e.message); continue }
      const v = validateManifest(m, file)
      if (!v.ok) { problems.push(...v.errors); continue }
      if (m.id !== id) { problems.push(file + ': id must be the folder name'); continue }
      if ((m.run || []).some((x) => /(^|[\\/])\.\.([\\/]|$)/.test(x)) || /(^|[\\/])\.\.([\\/]|$)/.test(m.code_file || '')) { problems.push(file + ': run and code_file may not contain ..'); continue }
      if (m.developer && !developerOn()) continue // for people who work on Chatdeck: not started, not listed (team dev on)
      found.set(m.id, { m, dir: join(dir, id) }) // your own tool replaces the shipped one with the same id
    }
  }
  for (const p of problems) unhandled('tool-manifest', p.split(': ')[0].slice(-80), { problem: p.split(': ').slice(1).join(': ') })
  return { tools: [...found.values()], problems }
}
// A command on the PATH that will actually run. Apple's /usr/bin/python3 is a stub that opens an install dialog when the Command Line
// Tools are missing: don't touch it then.
function resolveCmd(cmd) {
  if (cmd.includes('/')) return existsSync(cmd) ? cmd : null
  const w = spawnSync('which', [cmd], { encoding: 'utf8' })
  const p = w.status === 0 ? w.stdout.trim() : ''
  if (!p) return null
  if (p === '/usr/bin/python3' && spawnSync('xcode-select', ['-p']).status !== 0) return null
  if (/python3?$/.test(p) && spawnSync(p, ['-c', 'pass'], { timeout: 8000 }).status !== 0) return null
  return p
}
function ensureTool({ m, dir }, ls) {
  const off = process.env.CHATDECK_NO_TOOLS || process.env['CHATDECK_NO_' + m.id.toUpperCase().replace(/-/g, '_')]
  if (off) return { tool: m.id, running: null, why: 'off' }
  if (!supportedHere(m, process.platform)) return { tool: m.id, running: null, why: 'unsupported' }
  if (!m.run) return { tool: m.id, running: null, why: 'external' }
  const vars = { mod: MOD_DIR, tool: dir }
  const name = m.terminal || 'chatdeck-' + m.id
  let code = 0
  if (m.code_file) { try { code = Math.round(statSync(expand(m.code_file, vars)).mtimeMs) } catch { return { tool: m.id, running: null, why: 'unsupported' } } }
  // This runs on nearly every team command: when the tool is already up and healthy, nothing else (no which, no python) is run.
  const cur = (ls.terminals || []).find((t) => t.name === name && t.state === 'live')
  if (cur) {
    const S = readJson(join(DATA_DIR, m.status), {})
    const g = hcJson(['get', cur.address]), x = g && (g.terminal || g)
    const young = x && x.created_ms && Date.now() - x.created_ms < 60000
    const old = code && S.code && Math.abs(S.code - code) > 2 && Date.now() - code > 60000          // running code that has since changed
    const silent = S.at && Date.now() / 1000 - S.at > Math.max(30, 2 * (m.stale_after_s || 15))      // alive but no longer writing its status
    if (young || (!old && !silent)) return { tool: m.id, running: cur.address }
    hc(['kill', cur.address])
    for (let i = 0; i < 20 && (() => { const y = hcJson(['get', cur.address]); const z = y && (y.terminal || y); return z && z.state === 'live' })(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
    hc(['rm', cur.address])
  }
  const argv = expandRun(m.run, vars)
  const cmd = resolveCmd(argv[0])
  if (!cmd) return { tool: m.id, running: null, why: 'unsupported' }
  // A terminal name is unique among live ones: if another team command started it a moment ago, this start is refused, which is fine.
  const r = hc(['run', '--bg', '--name', name, '--no-parent', '--outlive-parent', '--no-notify', '--label', 'chatdeck.tool=' + m.id, '--cwd', HOME, '--json', '--', cmd, ...argv.slice(1)])
  try { const j = JSON.parse(r.stdout); return { tool: m.id, running: j.address || (j.terminal && j.terminal.address) || null } } catch { return { tool: m.id, running: null, why: 'failed' } }
}
function ensureTools() {
  const { tools, problems } = toolManifests()
  const ls = tools.length ? hcJson(['ls']) || { terminals: [] } : { terminals: [] }
  return { tools: tools.map((t) => { try { return ensureTool(t, ls) } catch (e) { return { tool: t.m.id, running: null, why: 'failed' } } }), problems }
}
// The transcripts of everyone the team has run (for proposing permission rules).
function teamTranscripts(id) {
  const paths = new Set()
  for (const e of readLog(id)) if ((e.kind === 'start' || e.kind === 'resume') && e.address) {
    try { const j = JSON.parse(readFileSync(join(HOME, 'chatdeck-data', 'sessions', e.address + '.json'), 'utf8')); if (j.transcript_path) paths.add(j.transcript_path) } catch {}
  }
  return [...paths]
}

// --context a,b: files the receiver should read in full, so it works from the source instead of the sender's summary.
// A file may carry a line hint, "file:120-180" or "file:42", pointing at the part that matters most. It's where to
// start, not a limit: the receiver reads as much of the file as it needs.
// Where the work begins: the git head of the folder the member works in, kept on the task so "done" can show what changed since (evidence.mjs).
// A task the board took for the member has no such mark: its "taken" entry in the history serves, and without either no diff is claimed.
function startMark() { try { const top = gitTop(process.cwd()); return top ? { base: headOf(top), takenAt: now() } : { takenAt: now() } } catch { return {} } }
function evidenceFor(t, member) {
  try {
    const takenAt = t.takenAt || [...(t.history || [])].reverse().find((h) => /taken/.test(h.what || '') && h.by !== 'lead')?.t || null
    const checks = readChecks(checksFile(dirOf(teamId), member)).filter((c) => !takenAt || c.at >= takenAt).filter((c) => !c.task || c.task === t.id)
    const mine = checks.filter((c) => c.top).pop(), where = mine ? mine.top : process.cwd() // the folder the checks ran in, else here
    return buildEvidence(where, { notes: t.notes, base: t.base, takenAt, checks, home: HOME })
  } catch (e) { return null }
}
// --spec: a spec name in the team folder, or a path (never a temp folder); stored as the absolute path (A2).
function specPathOrFail(spec) { const r = resolveSpec(teamId, spec); if (r.error) fail(r.error + '. Nothing was changed.'); return r.path }
function contextFiles(spec) {
  if (!spec) return []
  return spec.split(',').map((s) => s.trim()).filter(Boolean).map((p) => {
    const m = /^(.*?):(\d+)(?:-(\d+))?$/.exec(p)
    const file = m && !/^[A-Za-z]$/.test(m[1]) ? m[1] : p
    const from = m && file !== p ? Number(m[2]) : null, to = m && file !== p ? Number(m[3] || m[2]) : null
    // Relative paths are looked for here first, then from the team's own folder (a member's shell may be in a worktree or anywhere else).
    const tc = (teamInfo(teamId) || {}).cwd, tried = [resolve(file), ...(tc && !isAbsolute(file) ? [resolve(tc, file)] : [])]
    const abs = tried.find((x) => existsSync(x)) || tried[0]
    if (!existsSync(abs)) fail('no such file for --context: ' + file + (tried.length > 1 ? ' (looked in ' + tried.join(' and ') + ')' : '') + '. Give the full path, or a path relative to here or to the team folder' + (tc ? ' ' + tc : ''))
    let what = '', n = 0
    try { if (statSync(abs).isDirectory()) what = 'folder'; else { n = readFileSync(abs, 'utf8').split('\n').length; what = n + ' lines' } } catch {}
    if (from != null && (what === 'folder' || from < 1 || to < from || (n && from > n))) fail('line hint ' + from + (to !== from ? '-' + to : '') + ' does not fit ' + file + (n ? ' (' + n + ' lines)' : ''))
    return { path: abs.replace(/\\/g, '/'), what, from, to: to && n ? Math.min(to, n) : to }
  })
}
const contextBlock = (fs) => {
  if (!fs.length) return ''
  const hinted = fs.some((f) => f.from != null)
  return '\n\nSources to work from (the originals, not a summary)' + (hinted ? '. Start at the lines given; they are where the sender found what matters, so read beyond them whenever you need more' : '; read them before acting') + ':\n'
    + fs.map((f) => '- ' + f.path + (f.from != null ? (f.to !== f.from ? ', lines ' + f.from + '-' + f.to : ', line ' + f.from) : '') + (f.what ? ' (' + f.what + ')' : '')).join('\n')
}

// team context <member>: a readable excerpt of a member's own conversation, so others can see what it actually did.
function conversationExcerpt(teamId, who, { since, until, last = 40, max = 12000 }) {
  const paths = []
  for (const e of readLog(teamId)) if ((e.kind === 'start' || e.kind === 'resume') && e.to === who && e.address) {
    try { const j = JSON.parse(readFileSync(join(HOME, 'chatdeck-data', 'sessions', e.address + '.json'), 'utf8')); if (j.transcript_path && !paths.includes(j.transcript_path)) paths.push(j.transcript_path) } catch {}
  }
  if (!paths.length) fail('no saved conversation for ' + who)
  const clip = (s, n) => { s = String(s || '').replace(/<\/?pasted_content(?:\s+id="[^"]*")?\s*>/g, '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
  const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : ''
  const msg = (t) => { const m = /<team-message from="([^"]+)"[^>]*>([\s\S]*?)<\/team-message>/.exec(t); return m ? 'message from ' + m[1] + ': ' + m[2] : t.replace(/<[^>]+>/g, ' ') }
  const steps = []
  for (const p of paths) {
    let text; try { text = readFileSync(p, 'utf8') } catch { continue }
    for (const line of text.split('\n')) {
      if (!line) continue
      let e; try { e = JSON.parse(line) } catch { continue }
      const at = e.timestamp; if (!at || (since && at < since) || (until && at > until) || e.isSidechain) continue
      const hhmm = new Date(at).toTimeString().slice(0, 5)
      if (e.type === 'attachment' && e.attachment && e.attachment.type === 'queued_command') steps.push({ at, s: hhmm + '  received  ' + clip(msg(textOf(e.attachment.prompt) || String(e.attachment.prompt || '')), 500) })
      const c = e.message && e.message.content
      if (e.type === 'user' && !e.isMeta && !e.isCompactSummary && c) {
        if (Array.isArray(c) && c.some((x) => x.type === 'tool_result')) { for (const r of c) if (r.type === 'tool_result' && r.is_error) steps.push({ at, s: hhmm + '    failed: ' + clip(typeof r.content === 'string' ? r.content : JSON.stringify(r.content), 220) }) }
        else { const t = textOf(c); if (t && !/^<(local-command|command-|system-reminder|bash-)/.test(t)) steps.push({ at, s: hhmm + '  received  ' + clip(msg(t), 500) }) }
      }
      if (e.type === 'assistant' && Array.isArray(c)) for (const x of c) {
        if (x.type === 'text' && x.text.trim()) steps.push({ at, s: hhmm + '  said      ' + clip(x.text, 900) })
        if (x.type === 'tool_use') { const i = x.input || {}; steps.push({ at, s: hhmm + '  ' + (x.name === 'Edit' || x.name === 'Write' ? 'edited    ' + (i.file_path || '') : x.name === 'Read' ? 'read      ' + (i.file_path || '') : x.name === 'Bash' ? 'ran       ' + clip(i.command, 220) : (x.name + ' ').padEnd(10) + clip(i.description || i.command || i.pattern || i.prompt || i.code || '', 220)) }) }
      }
    }
  }
  steps.sort((a, b) => (a.at < b.at ? -1 : 1))
  let picked = since ? steps : steps.slice(-last)
  let body = picked.map((x) => x.s).join('\n'), cut = 0
  while (body.length > max && picked.length > 1) { picked = picked.slice(1); cut++; body = picked.map((x) => x.s).join('\n') }
  return { steps: steps.length, shown: picked.length, cut, text: (cut ? '… ' + cut + ' earlier steps left out (raise --max to see them)\n' : '') + body }
}

async function main() {
  // --after-reset: hold this send or start until the 5-hour usage limit resets; the watchdog runs it then.
  const afterReset = has('--after-reset')
  const rawArgs = argv.slice()
  // --help anywhere prints the help for the command and does nothing else: never a task titled "x --help" (A1).
  if (argv.includes('--help') && cmd !== 'check' && cmd !== 'help') { const topic = cmd === 'task' ? 'board' : cmd; out(HELP[topic] || usageFor(cmd) || HELP_LINE); return }
  if (cmd === 'help' && argv[0] && HELP[argv[0].toLowerCase()]) { out(HELP[argv[0].toLowerCase()]); return }
  if (cmd === 'help' && argv[0]) { out('No topic "' + argv[0] + '". Topics: ' + Object.keys(HELP).join(', ') + '. "team help" alone lists every command.'); return }
  if (!cmd || cmd === 'help' || cmd === '--help') { out(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n')); return }
  // team helper: start Chatdeck's helper if it isn't running (no team needed).
  if (cmd === 'helper') { out({ helper: ensureHelper() }); return }
  // team micro            start the micro tools that aren't running (macOS-only ones are skipped elsewhere)
  // team micro list       every micro tool found, and anything wrong with a manifest
  // team micro run <id> <n>  run action n of that tool's manifest (what its button does)
  // (not "team tools": that one sets a member's tool kit.)
  if (cmd === 'micro') {
    if (argv[0] === 'list') { const { tools, problems } = toolManifests(); out({ tools: tools.map((t) => ({ id: t.m.id, title: t.m.title, dir: t.dir })), problems }); return }
    if (argv[0] === 'run') {
      const ent = toolManifests().tools.find((t) => t.m.id === argv[1])
      const n = Number(argv[2]), act = ent && Number.isInteger(n) ? (ent.m.actions || [])[n] : null
      if (!act) fail('no such tool action: ' + argv.slice(1, 3).join(' '))
      const vars = { mod: MOD_DIR, tool: ent.dir }, run = expandRun(act.run, vars), cmd0 = resolveCmd(run[0])
      if (!cmd0) fail('cannot run ' + run[0] + ' here')
      const r = spawnSync(cmd0, run.slice(1), { encoding: 'utf8', timeout: 60000, cwd: ent.dir })
      out({ ok: r.status === 0, output: ((r.stdout || '') + (r.stderr || '')).trim().slice(0, 400) }); return
    }
    out(ensureTools()); return
  }
  // team unhandled            what Chatdeck met and didn't recognise or handle (a tool, a state, a prompt, a manifest), newest first
  // team unhandled --json     the same as data;  --clear  empties the log;  add <kind> <key> [<json>]  records one (the mod does this)
  if (cmd === 'unhandled') {
    if (argv[0] === 'add') {
      let detail = {}
      try { detail = argv[3] ? JSON.parse(argv[3]) : {} } catch {}
      out({ written: unhandled(argv[1] || '', argv[2] || '', detail) }); return
    }
    if (argv.includes('--clear')) { out({ cleared: unhandledClear() }); return }
    const rows = unhandledSummary(unhandledEntries())
    if (argv.includes('--json')) { out(rows); return }
    if (!rows.length) { out('Nothing unrecognised or unhandled has been logged (' + unhandledFile() + ').'); return }
    out(rows.map((r) => r.kind.padEnd(18) + String(r.key).slice(0, 40).padEnd(42) + String(r.count).padStart(4) + '  ' + r.last.replace('T', ' ').slice(0, 16) + '  v' + r.versions.join(',') + '\n    ' + JSON.stringify(r.detail).slice(0, 200)).join('\n') + '\n\n' + rows.length + ' distinct, newest first. ' + unhandledFile()); return
  }
  // team dev [on|off]: developer mode, for people who work on Chatdeck itself (self-heal, the System area, the Chatdeck team).
  if (cmd === 'dev') {
    if (argv[0] === 'on' || argv[0] === 'off') { setDeveloper(argv[0] === 'on'); out('Developer mode is ' + argv[0] + '.' + (argv[0] === 'on' ? ' Self-heal starts within a minute and System appears in the sidebar.' : ' Self-heal stops and System is hidden; its teams and branches are kept.')); return }
    out('Developer mode is ' + (developerOn() ? 'on' : 'off') + (process.env.CHATDECK_DEVELOPER ? ' (CHATDECK_DEVELOPER=' + process.env.CHATDECK_DEVELOPER + ')' : ' (' + configFile() + ')') + '. team dev on|off changes it.'); return
  }
  // team heal ...: bin/heal.mjs does the work (the daemon is a micro tool, tools/heal).
  if (cmd === 'heal') {
    // Turning on auto-install of LOW-tier fixes is the person's call: the lead after the person said yes, or the person. A convention like team policy add (the calling terminal's label).
    if (argv[0] === 'set' && /^tier_install=(on|true|yes|1)\b/i.test(String(argv[1] || '')) && myTerm && labelsOf(myTerm).team && labelsOf(myTerm).role !== 'lead') fail('tier_install=on is for the person to turn on (or the lead, after they said yes): ask your lead with team report "..."')
    const r = spawnSync(process.execPath, [join(MOD_DIR, 'bin', 'heal.mjs'), ...(argv.length ? argv : ['status'])], { encoding: 'utf8', timeout: 120000 })
    out((r.stdout || '') + (r.stderr || '')); if (r.status) process.exitCode = r.status; return
  }
  // team memguard [set key=value]: kept from 0.1.16's first draft; it is "team micro" for the memory guard.
  if (cmd === 'memguard') {
    if (argv[0] === 'set' && argv[1]) {
      const py = resolveCmd('python3')
      if (!py) fail('the memory guard needs macOS and python3')
      const r = spawnSync(py, [join(MOD_DIR, 'bin', 'memguard.py'), '--set', argv[1]], { encoding: 'utf8' })
      if (r.status !== 0) fail((r.stderr || r.stdout || 'could not change the setting').trim())
      out({ ok: true, note: r.stdout.trim() }); return
    }
    out(ensureTools()); return
  }
  if (cmd === 'teams') {
    let ids = []
    try { ids = readdirSync(ROOT) } catch {}
    out(ids.map((id) => ({ id, name: id, ...(teamInfo(id) || {}) })))
    return
  }
  // Delete a team: stop its sessions (only with --force when any run) and its watchdog, and move its folder
  // (log, board, questions) to chatdeck-data/trash/teams, so it can still be recovered by hand.
  if (cmd === 'delete') {
    const id = explicitTeam || argv.shift()
    if (!id || !existsSync(dirOf(id))) fail('no team ' + (id || '') + ': give --team <id>')
    const force = has('--force')
    const live = membersDetailed(id)
    if (live.length && !force) fail(id + ' still has ' + live.length + ' running session(s): ' + live.map(nameOf).join(', ') + '. Add --force to stop them and delete the team.')
    for (const m of live) hc(['kill', m.address])
    const wname = (id + '-watch').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32)
    hc(['kill', wname])
    const dest = join(HOME, 'chatdeck-data', 'trash', 'teams', id + '-' + now().replace(/[:.]/g, '-'))
    mkdirSync(join(HOME, 'chatdeck-data', 'trash', 'teams'), { recursive: true })
    renameSync(dirOf(id), dest)
    out({ deleted: id, stopped: live.map(nameOf), movedTo: dest })
    return
  }
  if (cmd === 'rename') {
    const id = explicitTeam; const name = argv.join(' ').trim()
    const info = id && teamInfo(id)
    if (!info || !name) fail('rename needs --team <id> and a new name')
    info.name = name; writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify(info, null, 2))
    out({ renamed: id, name })
    return
  }
  if (cmd === 'new') {
    const id = (argv.shift() || '').toLowerCase().replace(/[^a-z0-9-]/g, '-')
    if (!id) fail('new needs a team id')
    const name = flag('--name') || id
    const goal = flag('--goal') || argv.join(' ')
    const cwd = flag('--cwd') || process.cwd()
    if (!goal) fail('new needs --goal')
    if (teamInfo(id)) fail('team ' + id + ' already exists')
    mkdirSync(dirOf(id), { recursive: true })
    const info = { id, name, goal, cwd, started: now(), ...(has('--system') ? { system: true } : {}) }
    writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify(info, null, 2))
    // --no-lead: the team exists (its folder, board and log) without a lead; "team relead --team <id>" starts one later. Self-heal makes the
    // Chatdeck team this way so a fix session has a team to belong to before anyone has asked the lead for anything.
    if (has('--no-lead')) { log(id, { kind: 'msg', from: 'you', to: 'team', text: goal }); out({ team: id, lead: null }); return }
    const pick = await pickModel(goal, 'lead')
    log(id, { kind: 'msg', from: 'you', to: 'lead', text: goal })
    const s = spawnClaude({ id, name: 'lead', role: 'lead', model: pick.model, effort: pick.effort, prompt: leadPrompt(id, info), cwd, outlive: true, picked: pick.by })
    if (!s.ok) fail('could not start the lead: ' + s.raw.stderr.trim())
    info.lead = s.address
    writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify(info, null, 2))
    log(id, { kind: 'start', from: 'you', to: 'lead', address: s.address, role: 'lead', model: pick.model, effort: pick.effort, route: { choice: 'model', p: pick.p, why: pick.why, score: pick.score, conf: pick.conf, by: pick.by, ...(pick.soft ? { soft: true } : {}) } })
    ensureWatchdog(id)
    out({ team: id, lead: s.address, model: pick.model, effort: pick.effort })
    return
  }
  // Start the lead again for a team whose lead ended (the team's log and folder stay).
  if (cmd === 'relead') {
    const id = teamId
    const info = id && teamInfo(id)
    if (!info) fail('relead needs --team <id> of an existing team')
    const cur = info.lead && hcJson(['get', info.lead])
    const curT = cur && (cur.terminal || cur)
    if (curT && curT.state === 'live') fail('the lead (' + info.lead + ') is still running')
    const pick = await pickModel(info.goal, 'lead')
    const s = spawnClaude({ id, name: 'lead', role: 'lead', model: pick.model, effort: pick.effort, prompt: leadPrompt(id, info), cwd: info.cwd, outlive: true, picked: pick.by })
    if (!s.ok) fail('could not start the lead: ' + s.raw.stderr.trim())
    info.lead = s.address
    writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify(info, null, 2))
    log(id, { kind: 'start', from: 'you', to: 'lead', address: s.address, role: 'lead', model: pick.model, effort: pick.effort, route: { choice: 'model', p: pick.p, why: pick.why, score: pick.score, conf: pick.conf } })
    out({ team: id, lead: s.address, model: pick.model, effort: pick.effort })
    return
  }

  // team stats: cost and time per completed task over weekly windows and between markers (bin/stats.mjs).
  if (cmd === 'stats') {
    const flags = { json: has('--json'), by: has('--day') ? 'day' : has('--marker') ? 'marker' : 'week', git: has('--no-git') ? false : undefined }
    has('--week'); flags.since = flag('--since')
    flags.all = has('--all'); flags.team = flag('--team'); flags.days = flag('--days')
    try { const r = runStats(teamId, argv, flags); out(r) } catch (e) { fail(String(e.message || e)) }
    return
  }
  // team jev stats: how Jev's picks turned out (counts by model and effort, how often it fell back, and how the tasks ended).
  if (cmd === 'jev') {
    if ((argv[0] || 'stats') !== 'stats') fail('team jev stats [--json]')
    const S = statsOf(readLogSince(dirOf(teamId), '0000-01-01T00:00:00Z'), boardOf(teamId).tasks)
    if (has('--json')) { out({ ...S, warnings: reworkWarnings(S) }); return }
    const pct = (n, d) => d ? Math.round(100 * n / d) + '%' : '-'
    const kv = (o) => Object.entries(o).map(([k, v]) => k + ' ' + v).join(', ') || 'none'
    const lines = [S.picks + ' picks: ' + S.started + ' started, ' + S.reused + ' reused', 'model: ' + kv(S.by_model), 'effort: ' + kv(S.by_effort),
      'picked by Jev (not by you): ' + S.jev_picks + ', fell back to the role default ' + S.fallbacks + ' (' + pct(S.fallbacks, S.jev_picks) + '), of those low confidence ' + S.low_confidence + '; used a near-miss favourite ' + S.soft + ' times']
    for (const [k, o] of Object.entries(S.outcomes)) { const n = o.done + o.rejected + o.blocked + o.open + o.unknown; lines.push('  ' + k.padEnd(8) + n + ' tasks: done first time ' + pct(o.done, n) + ', rejected ' + pct(o.rejected, n) + ', blocked ' + pct(o.blocked, n) + ', still open ' + o.open + (o.unknown ? ', no task ' + o.unknown : '')) }
    const ic = S.idle_close; lines.push('idle closes: ' + ic.closed + (ic.closed ? ', resumed within ' + ic.hours + ' h (regret) ' + ic.regretted + ' (' + pct(ic.regretted, ic.closed) + ')' : ' (none yet)'))
    const warn = reworkWarnings(S); for (const w of warn) lines.push('WARNING ' + w.text)
    out(lines.join('\n')); return
  }
  // team cost: where a team's tokens and estimated money go, member by member (bin/costreport.mjs does the counting).
  // --session <id|path>: the same report for any one Claude Code conversation, team or not.
  if (cmd === 'cost') {
    const sinceArg = flag('--since'), sessionArg = flag('--session'), asJson = has('--json')
    const since = !sinceArg ? null : /^\d+d$/.test(sinceArg) ? new Date(Date.now() - parseInt(sinceArg) * 86400000).toISOString() : /^\d+h$/.test(sinceArg) ? new Date(Date.now() - parseInt(sinceArg) * 3600000).toISOString() : sinceArg
    const projects = join(homedir(), '.claude', 'projects')
    const findTranscript = (sid) => { try { for (const d of readdirSync(projects)) { const p = join(projects, d, sid + '.jsonl'); if (existsSync(p)) return p } } catch {} return null }
    const inputs = []
    if (sessionArg) {
      const p = existsSync(sessionArg) ? sessionArg : findTranscript(sessionArg)
      if (!p) fail('no conversation ' + sessionArg + ' under ' + projects)
      inputs.push('session=' + p)
    } else {
      if (!teamId) fail('cost needs --team <id>, or --session <id|path> for one conversation')
      // Every terminal each member ran in (started, resumed, reloaded), and the conversation it held.
      const seen = new Set()
      const addresses = []
      for (const e of readLog(teamId)) if ((e.kind === 'start' || e.kind === 'resume') && e.address && e.to) addresses.push([e.to, e.address])
      for (const [name, address] of addresses) {
        let path = null
        try { path = JSON.parse(readFileSync(join(HOME, 'chatdeck-data', 'sessions', address + '.json'), 'utf8')).transcript_path } catch {}
        if (!path || !existsSync(path)) { const g = hcJson(['get', address]); const t = g && (g.terminal || g); const sid = t && labelsOf(t)['chatdeck.session']; path = sid ? findTranscript(sid) : null }
        if (path && !seen.has(name + '|' + path)) { seen.add(name + '|' + path); inputs.push(name + '=' + path) }
      }
      if (!inputs.length) fail('found no conversations for team ' + teamId)
    }
    const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'costreport.mjs'), ...(since ? ['--since', since] : []), ...(asJson ? ['--json'] : []), ...inputs], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    process.stdout.write((sessionArg || asJson ? '' : 'Team ' + teamId + ': ') + (r.stdout || r.stderr))
    process.exit(r.status ?? 1)
  }

  // team why: the code history (provwhy.mjs), read-only.
  if (cmd === 'why') {
    const { runWhy } = await import('./provwhy.mjs')
    const r = runWhy(argv, { cwd: process.cwd(), team: teamId || null })
    if (r.code) fail(r.text.trim())
    out(r.text.replace(/\n$/, ''))
    return
  }
  // team branches: list local branches, prune the contained ones (branches.mjs). A real prune is asked by the gate like rm -r (gaterules.mjs).
  if (cmd === 'branches') {
    const { runBranches } = await import('./branches.mjs')
    const asJson = argv.includes('--json'), r = runBranches(argv, { cwd: process.cwd() })
    if (r.code) fail(r.text)
    out(asJson && r.json ? r.json : r.text); return
  }
  if (!teamId) fail('no team: pass --team <id>, or run this from a team member')
  const info = teamInfo(teamId)
  if (!info) fail('no such team: ' + teamId)
  const myName = labelsOf(myTerm)['chatdeck.name'] || (me ? me : 'you')
  // Who's on the team (one hc get per terminal): only for the commands that need it.
  let rosterCache = null
  const rosterOf = () => (rosterCache ??= membersDetailed(teamId))
  const findMember = (n) => rosterOf().find((m) => nameOf(m) === n || m.address === n || m.name === n)
  // Everything a member sends the lead goes through here. A routine report (a result or "task done" that asks
  // nothing) waits while the lead is idle and goes out with the next ones (the watchdog sends them within
  // REPORT_HOLD_MS, at once when the lead is working anyway or nobody else has work in progress). Anything else
  // goes now, taking the held ones and the lead's FYIs with it.
  const deliverToLead = (leadM, envelope, routine) => {
    const leadIdle = leadM.status === 'idle' || leadM.status === 'done' || (process.env.CHATDECK_SELFTEST === '1' && !leadM.status)
    if (routine && !process.env.CHATDECK_NO_REPORT_HOLD && leadIdle) {
      addHeldReport(teamId, { from: myName, envelope })
      ensureWatchdog(teamId)
      return 'held'
    }
    const held = takeHeldReports(teamId)
    const fy = takeFyis(teamId, nameOf(leadM))
    const r = hc(['send', leadM.address, (fy.length ? fyiBlock(fy) + '\n\n' : '') + [...held.map((h) => h.envelope), envelope].join('\n\n')])
    if (r.code !== 0) { for (const h of held) addHeldReport(teamId, h); for (const f of fy) addFyi(teamId, f) }
    else noteCause(teamId, nameOf(leadM), 'report', myName)   // T92 wake ledger
    return r.code === 0 ? 'sent' : 'failed'
  }
  const HELD_NOTE = 'Held for the lead: it is idle, and a report that asks nothing goes out with the next ones, within about ' + Math.round(REPORT_HOLD_MS / 60000) + ' minutes. Something it must see at once: add --now. If you have another task on the board, take it now instead of waiting.'

  if (cmd === 'smoke') { // team smoke: render every part of the mod in a scratch copy (bin/smoke.mjs); `team help verify` says what it can and cannot show
    const { smoke, report } = await import('./smoke.mjs'), pi = argv.indexOf('--part'), mi = argv.indexOf('--mod'), r = smoke({ parts: pi >= 0 ? String(argv[pi + 1] || '').split(',') : null, mod: mi >= 0 ? resolve(argv[mi + 1]) : undefined })
    out(argv.includes('--json') ? r : report(r)); if (!r.ok) process.exitCode = 1; return
  }
  // team scout <topic>: one read-only haiku helper maps the files, symbols and line references a topic needs into a shared context file;
  // later members of the round get it with --context <file> instead of each exploring the same code. Opt-in: use it when two or more
  // members will touch the same unfamiliar area, not for a one-file task.
  if (cmd === 'scout') {
    const dirS = join(dirOf(teamId), 'scout')
    if (argv[0] === 'list') {
      let fs = []; try { fs = readdirSync(dirS).filter((f) => f.endsWith('.md')).map((f) => ({ file: join(dirS, f).replace(/\\/g, '/'), kb: Math.round(statSync(join(dirS, f)).size / 102.4) / 10, at: statSync(join(dirS, f)).mtime.toISOString() })) } catch {}
      out(fs.length ? fs : 'No scout files yet. team scout "<topic>" makes one.'); return
    }
    const nameS = flag('--name'), hint = flag('--files')
    const topic = argv.join(' ').trim()
    if (!topic) fail('scout needs a topic: team scout "<what the next members need to know about>" [--files "<where to look>"] [--name <member>]')
    const slugS = topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'topic'
    scoutFile = join(dirS, slugS + '.md').replace(/\\/g, '/'); mkdirSync(dirS, { recursive: true })
    const task = 'Scout (read-only): ' + topic + '. Write ONE file, ' + scoutFile + ', with the Write tool, and change nothing else: do not edit repository files, run builds or tests, install or push. '
      + 'Search the code' + (hint ? ' (start at ' + hint + ')' : '') + ' and record what members who will work on this topic need: the files that matter with exact line ranges and the symbols (functions, constants) in them, one line each on why; the entry points and who calls them; gotchas that would cost a later member time; related tests. '
      + 'Facts only, no code beyond a line or two, no advice, at most 120 lines. Finish with team task done <id> "<the file path and one line of what it covers>".'
    argv.length = 0
    argv.push(nameS || 'scout-' + slugS.slice(0, 14), task, '--role', 'reviewer', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--deny', 'Edit,MultiEdit,NotebookEdit', '--task', 'Scout: ' + topic.slice(0, 100))
    cmd = 'start'
  }

  if (cmd === 'start') {
    const roleFlag = flag('--role')
    const helper = flag('--helper')
    const taskFlag = flag('--task')
    const startCtx = contextFiles(flag('--context')) // files (and line hints) the member starts from; the same as for team send and team task add
    const wantWorktree = has('--worktree')
    const forceNew = has('--new')
    let cwd = flag('--cwd') || info.cwd
    const name = (argv.shift() || '').toLowerCase().replace(/[^a-z0-9-]/g, '-')
    const task = argv.shift() || ''
    const role = roleFlag || (helper ? 'helper' : 'implementer')
    if (!name || !task) fail('start needs a name and a task')
    // Started by the person (from Chatdeck, not from a team member): exactly who they asked for, attached to the lead.
    const byYou = !myTerm || !labelsOf(myTerm).team
    const wantModel = flag('--model'), wantEffort = flag('--effort')
    const deny = flag('--deny') // tools this member may never use, as Claude Code's --disallowedTools list (comma-separated); self-heal's fix sessions use it
    const kit = has('--all-tools') ? 'all' : parseKit(flag('--with'), 'lean', () => mcpServersOf(teamId, (teamInfo(teamId) || {}).cwd, false))
    if (wantModel && !['haiku', 'sonnet', 'opus'].includes(wantModel)) fail('--model is haiku, sonnet or opus')
    if (wantEffort && !['low', 'medium', 'high', 'xhigh', 'max'].includes(wantEffort)) fail('--effort is low, medium, high, xhigh or max')
    if (rosterOf().some((m) => nameOf(m) === name)) fail('there is already a member called ' + name + '. Give it work with team task add "<title>" --for ' + name)
    // --task T12: a task already on the board; check it before starting anyone.
    const existingTask = taskFlag && /^t\d+$/i.test(taskFlag) ? boardOf(teamId).tasks.find((t) => t.id === taskFlag.toUpperCase()) : null
    if (taskFlag && /^t\d+$/i.test(taskFlag) && !existingTask) fail('no task ' + taskFlag.toUpperCase() + ' on the board')
    if (existingTask && existingTask.after && !boardOf(teamId).tasks.some((x) => x.id === existingTask.after && x.status === 'done')) fail(existingTask.id + ' comes after ' + existingTask.after + ', which is not done yet. Start it once ' + existingTask.after + ' is done (team task show ' + existingTask.after + ')')
    if (existingTask && existingTask.status === 'done') fail(existingTask.id + ' is already done')
    // The board task the member starts with: in its Doing before its first step, so it never has to ask for one.
    const giveTask = (who) => {
      if (!taskFlag) return null
      if (existingTask) return changeTask(teamId, existingTask.id, { owner: who, status: 'doing' }, myName, 'given to ' + who + ' as it started')
      const t = addTask(teamId, { title: taskFlag, owner: who }, myName)
      return changeTask(teamId, t.id, { status: 'doing' }, myName, 'given to ' + who + ' as it started')
    }
    // Reuse an idle worker when Jev thinks one fits. Only one with nothing else on the board, the role and model asked
    // for, and never with --new: a lead that names a new member usually has plans for the idle ones.
    const openOn = (n) => boardOf(teamId).tasks.some((t) => t.owner === n && t.status !== 'done')
    const myWorktrees = worktreesOf(teamId)
    const repoRoot = wantWorktree ? (() => { const t = git(cwd, ['rev-parse', '--show-toplevel']); return t.code === 0 ? resolve(t.out).replace(/\\/g, '/') : null })() : null
    // With --worktree only an idle member that has its own worktree on the same repository, with nothing uncommitted in it, can take over (it moves to a new branch there).
    const wtOf = (m) => { const w = myWorktrees[nameOf(m)]; return w && repoRoot && w.root === repoRoot ? w : null }
    const idle = rosterOf().filter((m) => m.labels.role !== 'lead' && m.labels.life !== 'short' && (m.status === 'idle' || m.status === 'done') && !openOn(nameOf(m))
      && (!roleFlag || m.labels.role === roleFlag) && (!wantModel || m.labels['chatdeck.model'] === wantModel)
      && (!wantWorktree || (wtOf(m) && (worktreeFiles(wtOf(m)) || {}).clean)))
    if (!helper && !byYou && !forceNew && idle.length && jevOn()) {
      const criteria = { new: 'Nobody idle fits this task well: start a new worker for it.' }
      const taskText = task + ' ' + startCtx.map((f) => f.path.replace(/^.*\/mods\//, 'mods/')).join(' ')
      const facts = {}
      for (const m of idle) {
        const c = contextOf(m.address, m.labels), wf = worktreeFiles(myWorktrees[nameOf(m)]), ov = wf ? taskOverlap(wf.files, taskText) : null
        facts[nameOf(m)] = { c, ov, files: wf ? wf.files.length : null }
        criteria[nameOf(m)] = 'Idle ' + (m.labels.role || 'worker') + '. Last task: ' + (m.labels['chatdeck.task'] || 'unknown')
          + (c ? '. Context: ' + c.kb + ' KB' + (c.turns != null ? ', ' + c.turns + ' turns' : '') + (largeContext(c) ? ' (large and stale: prefer a new worker unless the overlap is high)' : '') : '')
          + (ov != null ? '. Files it changed: ' + facts[nameOf(m)].files + ', of which the new task names ' + ov : '')
      }
      const r = await ask({ task: task.slice(0, 4000) }, { pick: { type: 'choice', instructions: 'A team lead has a new task. Give it to an idle worker whose last task makes it a good fit (it keeps that context), or start a new worker. A worker with a large, stale context is slower and costlier to keep: reuse it only when the task clearly builds on its files. Files that overlap with the new task favour reuse.', criteria } })
      const c = 'fail' in r ? r : readChoice(r.answers.pick, criteria)
      if (!('fail' in c) && c.choice !== 'new') {
        const m = findMember(c.choice)
        // A worktree member takes the task on a new branch in its own worktree (it was checked clean above); the branch it leaves keeps its commits.
        let moved = ''
        if (wantWorktree) {
          const w = wtOf(m), base = ['origin/HEAD', 'origin/main', 'origin/master'].find((b) => git(w.path, ['rev-parse', '--verify', '--quiet', b]).code === 0) || 'HEAD'
          const br = 'work/' + (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'task') + '-' + now().slice(5, 10).replace('-', '')
          const sw = git(w.path, ['switch', '-c', br, base]); if (sw.code === 0) moved = '\nYour worktree ' + w.path + ' is now on a new branch ' + br + ' (from ' + base + '); your earlier branch keeps its commits. Commit and push from here as before.'
          else { const sw2 = git(w.path, ['switch', '--detach', base]); if (sw2.code === 0) moved = '\nYour worktree ' + w.path + ' is now detached at ' + base + '; make a new branch for this task (git switch -c <branch>). Your earlier branch keeps its commits.' }
        }
        const bt = giveTask(nameOf(m))
        noteCause(teamId, nameOf(m), 'message', myName)
        hc(['send', m.address, 'Next task from ' + myName + ': ' + task + contextBlock(startCtx) + specLine(bt) + moved + (bt ? '\nIt is on the board as ' + bt.id + ', already in your Doing: finish it with team task done ' + bt.id + ' "<result>".' : '')])
        hc(['label', m.address, 'chatdeck.task=' + task.slice(0, 200)])
        log(teamId, { kind: 'reuse', from: myName, to: nameOf(m), text: task, ...(bt ? { task: bt.id } : {}), route: { choice: 'reuse', p: Number(c.p.toFixed(2)), why: 'Last task: ' + (m.labels['chatdeck.task'] || '?'), ...(facts[nameOf(m)] ? { kb: (facts[nameOf(m)].c || {}).kb, turns: (facts[nameOf(m)].c || {}).turns, overlap: facts[nameOf(m)].ov } : {}) } })
        out({ reused: nameOf(m), address: m.address, ...(bt ? { task: bt.id } : {}), note: name + ' was not started: Jev gave this to the idle ' + nameOf(m) + ', whose last task fits. If ' + nameOf(m) + ' should stay free for other work, start ' + name + ' anyway with --new.' })
        return
      }
    }
    // B10 (d): a closed member whose files the new task names is offered first (it keeps its conversation); --new starts a fresh one anyway.
    if (!helper && !byYou && !forceNew && jevOn()) {
      const wts = worktreesOf(teamId), endedAll = endedOf(teamId)
      const ttext = task + ' ' + startCtx.map((f) => f.path.replace(/^.*\/mods\//, 'mods/')).join(' ')
      const offers = resumeOffers(endedAll, ttext, (n) => { const w = wts[n] || (endedAll[n] && endedAll[n].cwd ? { path: endedAll[n].cwd } : null); const f = worktreeFiles(w); return f ? f.files : null })
      if (offers.length) {
        const o = offers[0]
        log(teamId, { kind: 'offer', from: myName, to: o.name, text: 'offered resuming ' + o.name + ' for: ' + task.slice(0, 120), route: { choice: 'resume', overlap: o.overlap, kb: o.kb } })
        out({ offered: o.name, overlap: o.overlap, ...(o.heavy ? { heavy: 'its conversation is large: resuming is slower and costlier' } : {}), note: name + ' was not started: ' + o.name + ' is closed and the new task names ' + o.overlap + ' of its files. Run team resume ' + o.name + ' to bring it back with its context, or start ' + name + ' anyway with --new.' })
        return
      }
    }
    // Its own git worktree: made (or found) before it starts, and it starts there.
    let worktree = null
    if (wantWorktree) { const w = makeWorktree(teamId, name, cwd); if (w.error) fail('--worktree: ' + w.error); worktree = w; cwd = w.path }
    const pick = wantModel && wantEffort ? { model: wantModel, effort: wantEffort, why: 'set by you', p: null, by: 'you' } : await pickModel(task, role)
    if (wantModel) pick.model = wantModel
    if (wantEffort) pick.effort = wantEffort
    if (wantModel || wantEffort) { pick.why = 'set by you' + (wantModel && wantEffort ? '' : pick.by === 'jev' ? '; Jev picked the rest' : '; default for the rest'); pick.by = 'you' }
    const lead = info.lead || 'the lead'
    const leadLive = info.lead && (() => { const g = hcJson(['get', info.lead]); const x = g && (g.terminal || g); return x && x.state === 'live' })()
    const before = existingTask ? { owner: existingTask.owner, status: existingTask.status } : null
    const boardTask = giveTask(name)
    const s = spawnClaude({ id: teamId, name, role, life: helper || 'worker', model: pick.model, effort: pick.effort, prompt: workerPrompt(teamId, info, name, role, task + contextBlock(startCtx) + specLine(boardTask), lead, { boardTask, worktree, short: helper === 'short' }), cwd, outlive: true, parent: byYou && leadLive ? info.lead : undefined, picked: pick.by, kit, deny, noParent: has('--no-parent') })
    if (!s.ok) {
      // Leave the board as it was: a new task goes, an existing one goes back to its owner and column.
      if (boardTask && before) changeTask(teamId, boardTask.id, before, myName, name + ' could not start')
      else if (boardTask) { const b = boardOf(teamId); ensureNextId(teamId, b); b.tasks = b.tasks.filter((t) => t.id !== boardTask.id); writeFileSync(join(dirOf(teamId), 'board.json'), JSON.stringify(b, null, 2)) }
      fail('could not start ' + name + ': ' + s.raw.stderr.trim())
    }
    // The label is what the sidebar shows: the board title where there is one on the system team (its tasks are long instructions), else the task.
    hc(['label', s.address, 'chatdeck.task=' + (info.system && taskFlag && !/^t\d+$/i.test(taskFlag) ? taskFlag : task).slice(0, 200)])
    // Tell the lead about a member the person added, so it plans with it instead of starting a duplicate.
    if (byYou && leadLive) hc(['send', info.lead, 'The person added "' + name + '" (' + role + ', ' + pick.model + ' · ' + pick.effort + ') to the team. Its responsibility: ' + task + (boardTask ? '\nIt started on ' + boardTask.id + '.' : '') + '\nIt reports to you; give it work with "team task add \"<title>\" --for ' + name + '" and include it in your plan.'])
    log(teamId, { kind: 'start', from: myName, to: name, address: s.address, role, life: helper || 'worker', model: pick.model, effort: pick.effort, text: task, ...(boardTask ? { task: boardTask.id } : {}), ...(worktree ? { worktree: worktree.path.replace(/\\/g, '/') } : {}), route: { choice: 'model', p: pick.p, why: pick.why, score: pick.score, conf: pick.conf } })
    if (boardTask) log(teamId, { kind: 'task', from: myName, to: name, text: boardTask.id + (existingTask ? ' given to ' + name + ' as it started: ' : ' added and started: ') + shortTitle(boardTask.title), task: boardTask.id })
    out({ started: name, address: s.address, model: pick.model, effort: pick.effort, kit, ...(scoutFile ? { scout: scoutFile, next: 'When it is done (team accept its task), pass the file to the members that follow: team start/send/task add ... --context ' + scoutFile } : {}), ...(boardTask ? { task: boardTask.id + ' (in its Doing)' } : { tip: 'Next time add --task "<board title>" so it starts with its task instead of asking you for one.' }), ...(worktree ? { worktree: worktree.path.replace(/\\/g, '/') } : {}), ...(worktree && worktree.created ? { warning: 'A new folder: Claude Code asks once whether to trust it, and ' + name + ' waits at that prompt until the person answers it in ' + name + '\'s terminal (Coordination shows it as stuck on a prompt). Tell the person.' } : {}) })
    return
  }
  const isLead = () => labelsOf(myTerm).role === 'lead'
  const byPersonCall = !myTerm || !labelsOf(myTerm).team
  if (cmd === 'watch') { out({ watchdog: ensureWatchdog(teamId) }); return }
  if (afterReset && (cmd === 'send' || cmd === 'start')) {
    const u = usage()
    const h = addHold(teamId, { cmd, args: rawArgs, by: myName, from: me, after: u.fiveHour && u.fiveHour.resetsAt })
    log(teamId, { kind: 'hold', from: myName, to: cmd === 'send' ? rawArgs[0] : rawArgs[0], text: (cmd === 'start' ? 'start ' : '') + rawArgs.filter((a) => !a.startsWith('--')).slice(1).join(' ').slice(0, 300), hold: h.id, after: h.after })
    ensureWatchdog(teamId)
    out({ held: h.id, runs: h.after ? 'when the 5-hour limit resets (' + h.after + ')' : 'at the next limit reset' })
    return
  }
  // T92: the wake ledger: who woke, why, tokens; nudge payoff; Jev override rate. Measuring only (bin/wakes.mjs).
  // T94: offline tuning report. Replays logged nudges against candidate timers; prints a recommendation, changes nothing.
  if (cmd === 'tune') {
    if (!has('--replay')) fail('team tune needs --replay: team tune --replay [--since 14d] [--all] [--json]')
    const sinceArg = flag('--since') || '14d', m = /^(\d+)([dh])$/.exec(sinceArg), since = m ? Date.now() - Number(m[1]) * (m[2] === 'd' ? 86400000 : 3600000) : Date.parse(sinceArg)
    if (!(since > 0)) fail('--since is 14d, 12h or an ISO time')
    const ids = has('--all') ? readdirSync(join(HOME, 'chatdeck-data', 'teams')).filter((d) => !d.startsWith('selftest-')) : [teamId]
    const wk = []; for (const i of ids) wk.push(...readWakes(i, since))
    const rep = replayOf(wk)
    out(has('--json') ? rep : formatReplay(rep, (ids.length === 1 ? 'Team ' + ids[0] : ids.length + ' teams') + ', since ' + sinceArg)); return
  }
  if (cmd === 'usage' && has('--wakes')) {
    const sinceArg = flag('--since') || '7d', m = /^(\d+)([dh])$/.exec(sinceArg), since = m ? Date.now() - Number(m[1]) * (m[2] === 'd' ? 86400000 : 3600000) : Date.parse(sinceArg)
    if (!(since > 0)) fail('--since is 7d, 12h or an ISO time')
    const ids = has('--all') ? readdirSync(join(HOME, 'chatdeck-data', 'teams')).filter((d) => !d.startsWith('selftest-')) : [teamId]
    const wk = [], lg = []
    for (const i of ids) { wk.push(...readWakes(i, since)); lg.push(...readLog(i).filter((e) => Date.parse(e.t) >= since)) }
    const rep = reportOf(wk, lg)
    out(has('--json') ? rep : formatReport(rep, (ids.length === 1 ? 'Team ' + ids[0] : ids.length + ' teams') + ', since ' + sinceArg)); return
  }
  if (cmd === 'usage') { const u = usage(); out({ ...u, held: holdsOf(teamId).filter((h) => h.status === 'held').length }); return }
  if (cmd === 'holds') {
    const cancel = flag('--cancel')
    if (cancel) { const h = updateHold(teamId, cancel.toUpperCase(), { status: 'cancelled', doneAt: now() }); if (!h) fail('no hold ' + cancel); log(teamId, { kind: 'hold', from: myName, to: h.args[0], text: 'cancelled ' + h.id }); out({ cancelled: h.id }); return }
    out(holdsOf(teamId).filter((h) => has('--all') || h.status === 'held')); return
  }
  // Questions only the person can answer: members send theirs to the lead; the lead collects them here.
  // team check: run a command as a check and record it. The gate reads the inner command as if it were run directly (bin/gaterules.mjs).
  if (cmd === 'check') {
    const argvCheck = argv[0] === '--' ? argv.slice(1) : argv.slice() // global flags (--team, --name) were read before the command; what is left is the command
    if (!argvCheck.length) fail('team check needs a command: team check node scripts/test-x.mjs')
    const cwd = (() => { try { return realpathSync(process.cwd()) } catch { return process.cwd() } })(), top = gitTop(cwd)
    const mine = teamId ? boardOf(teamId).tasks.filter((t) => t.owner === myName && t.status === 'doing') : []
    const before = top ? treeFingerprint(top) : null
    const r = runCheck(argvCheck, cwd)
    process.stdout.write(r.output)
    const line = lineOf(argvCheck)
    const rec = { at: now(), member: myName, task: mine[0] ? mine[0].id : null, cmd: redact(line).slice(0, 300), exit: r.exit, tail: tailOf(r.output).split('\n').map(redact).join('\n'), cwd, top, head: top ? headOf(top) : null, tree: top ? treeFingerprint(top) : null, treeBefore: before, ms: r.ms, ...(argvCheck.length === 1 ? { line: argvCheck[0] } : { argv: argvCheck }) }
    let id = null; if (teamId) { try { id = recordCheck(checksFile(dirOf(teamId), myName), rec) } catch {} }
    process.stderr.write('\nteam check: exit ' + r.exit + (r.signal ? ' (' + r.signal + ')' : '') + ', ' + Math.round(r.ms / 100) / 10 + ' s' + (id ? ', recorded as ' + id + (rec.task ? ' for ' + rec.task : '') : ', not recorded (no team)') + '\n')
    process.exit(r.exit)
  }
  // team policy: standing authorizations (bin/policy.mjs). Added by the lead after the person said yes, or by the person; never for push, pr, merge or release.
  if (cmd === 'policy') {
    const sub = argv.shift() || 'list', pf = policyFile(HOME)
    if (sub === 'list') { const all = has('--all'), json = has('--json'); const ps = readPolicies(pf); out(json ? { policies: ps, uses: usesOf(HOME) } : policyText(ps, usesOf(HOME), { all })); return }
    if (sub === 'propose') { out(policyProposal().text); return }
    if (sub === 'add') {
      if (!isLead() && !byPersonCall) fail('a standing authorization is added by the lead (after the person said yes to a team ask) or by the person; this is a convention like team decided, checked by the label of the calling terminal. Ask your lead: team report "..."')
      const path = flag('--path'), branch = flag('--branch'), expires = flag('--expires'), note = flag('--note'), cond = flag('--if'), anyTeam = has('--any-team')
      const kind = argv.shift(); if (!kind) fail('team policy add <install|rm> [--path <folder>] [--branch <pattern>] [--if tests-green,backup-made] [--expires 7d] [--note "..."] [--any-team]')
      let p; try { p = addPolicy(pf, { kind, team: anyTeam ? null : teamId, anyTeam, path, branch, conditions: cond ? cond.split(',') : [], expires, by: myName, note, home: homedir(), appHome: HOME }) } catch (e) { fail(String(e.message)) }
      log(teamId, { kind: 'policy', from: myName, to: 'board', text: 'standing authorization ' + p.id + ' added: ' + policyText([p], []) })
      out({ added: p.id, policy: p, note: 'Used by the gate (install, rm under its path) and team install-dev (branch scope). Revoke any time: team policy revoke ' + p.id }); return
    }
    if (sub === 'revoke') { const id = argv.shift(); if (!id) fail('team policy revoke <id>'); try { const p = revokePolicy(pf, id, myName); log(teamId, { kind: 'policy', from: myName, to: 'board', text: 'standing authorization ' + p.id + ' revoked' }); out({ revoked: p.id }) } catch (e) { fail(String(e.message)) } return }
    fail('team policy list [--all] | propose | add <install|rm> ... | revoke <id>')
  }
  // team install-dev / team release: outward steps as commands. The permission is read here, from the person's decisions, as the gate reads it.
  if (cmd === 'install-dev' || cmd === 'release') {
    const kinds = allowedKinds(readJson(join(dirOf(teamId), 'decisions.json'), []))
    const needed = cmd === 'release' ? KINDS_NEEDED : ['install'], dry = cmd === 'install-dev' && has('--dry-run')
    let missing = dry ? [] : needed.filter((k) => !kinds.has(k)), usedPolicy = null
    const as = flag('--as'), baseRef = flag('--base'), waitMin = Number(flag('--wait')) || undefined, force = has('--force'), skipTests = has('--skip-tests')
    const arg = argv.find((a) => !a.startsWith('--')) // the branch or the version: after the flags, so a flag's value is not taken for it
    if (!arg) fail(cmd === 'release' ? 'team release needs a version: team release 0.1.21 [--as <gh user>]' : 'team install-dev needs a branch: team install-dev feat/x [--dry-run]')
    // A standing authorization for install (a branch pattern, with its conditions) stands in for the person's say-so; it guarantees tests and a backup, so --skip-tests is not covered. Never for release.
    if (missing.length && cmd === 'install-dev' && !skipTests && !force) { // --skip-tests and --force skip what the policy relies on: the person says so instead
      usedPolicy = policyCovers(readPolicies(policyFile(HOME)), { kind: 'install', branch: arg, team: teamId }); if (usedPolicy) { missing = []; policyUse(HOME, { policy: usedPolicy.id, kind: 'install', branch: arg, team: teamId, member: myName, via: 'install-dev' }); log(teamId, { kind: 'policy', from: myName, to: 'board', text: 'standing authorization ' + usedPolicy.id + ' let install-dev ' + arg + ' go ahead' }) } }
    if (missing.length) fail('Not run: ' + cmd + ' needs the person\'s permission for ' + missing.join(', ') + ', which they have not given. Ask them in your chat (or put a question to the lead with team report), then record it with: team decided "allow ' + missing.join(', ') + '"' + (cmd === 'install-dev' ? '. team install-dev ' + arg + ' --dry-run needs none: it runs the tests and a scratch install and touches nothing.' : ''))
    const repo = gitTop(process.cwd()); if (!repo) fail('run it from the repository (your worktree)')
    // B6: without --base, install-dev starts from what the last install-dev recorded (installed.json), so the installed state never has to be rebuilt by hand.
    const prevInstall = cmd === 'install-dev' ? readInstalled() : null
    const recorded = prevInstall && prevInstall.commit && spawnSync('git', ['-C', repo, 'cat-file', '-e', prevInstall.commit + '^{commit}']).status === 0 ? prevInstall.commit : null
    const useBase = baseRef || recorded || undefined
    // B8: every step is journaled (chatdeck-data/journal/<cmd>-<id>.json). Run it again (or --resume) after a stop and it continues after the last
    // finished step; --fresh starts over. The permission still has to be given again: it is spent by each run, whatever happened.
    let jr = null
    if (!dry) {
      const jkey = cmd === 'release' ? { branch: git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).out } : { head: git(repo, ['rev-parse', arg + '^{commit}']).out }
      if (has('--resume') && !peekJournal(cmd, arg, { key: jkey })) fail('nothing to resume: there is no unfinished ' + cmd + ' ' + arg + ' for this ' + (cmd === 'release' ? 'branch' : 'commit') + ' (journal: chatdeck-data/journal/). Run it without --resume to start.')
      jr = openJournal(cmd, arg, { key: jkey, fresh: has('--fresh') })
    }
    const r = cmd === 'release'
      ? runRelease(repo, arg, { as, waitMin, journal: jr })
      : installDev(repo, arg, HOME, { base: useBase, force, dryOnly: dry, skipTests, journal: jr })
    if (jr) { jr.finish(r.ok); if (jr.resumed) r.steps.unshift({ step: 'resume', ok: true, detail: 'continuing an unfinished run: steps it finished are skipped' }); else if (jr.why) r.steps.unshift({ step: 'journal', ok: true, detail: jr.why }) }
    if (cmd === 'install-dev' && !baseRef && recorded) r.steps.unshift({ step: 'base', ok: true, detail: 'from installed.json: ' + (prevInstall.branch || '?') + ' ' + recorded.slice(0, 9) + ' (installed ' + String(prevInstall.at || '').slice(0, 16) + ')' })
    // B6: what was installed is recorded, and the done tasks whose commits are in it become installed.
    if (cmd === 'install-dev' && r.ok && !dry && !r.dryOnly) {
      const full = git(repo, ['rev-parse', arg + '^{commit}']).out
      if (full) { const mb = useBase || git(repo, ['merge-base', 'main', arg]).out; writeInstalled({ branch: arg, commit: full, base: mb || null, backup: r.backup || null }); const revertedIds = []; const ids = markInstalled(teamId, repo, full, { branch: arg, by: myName, revertedOut: revertedIds }); try { const L = await import('./provlink.mjs'), db = (await import('./provdb.mjs')).openDb(HOME, { create: true }); if (db) L.recordInstall(db, repo, { commit: full, branch: arg, base: mb || null, backup: r.backup || null }) } catch {} /* D5: code history */ if (ids.length) { r.note = (r.note ? r.note + ' ' : '') + 'Marked installed: ' + ids.join(', ') + '.'; log(teamId, { kind: 'task', from: myName, to: 'board', text: 'installed ' + arg + ': ' + ids.join(', ') }) } if (revertedIds.length) r.note = (r.note ? r.note + ' ' : '') + 'Not marked installed, their change was taken out again (reverted): ' + revertedIds.join(', ') + '.' }
    }
    // B6: tasks whose commits are in the released branch become released (version, PR).
    if (cmd === 'release' && r.ok) { const ids = markReleased(teamId, repo, 'HEAD', { version: arg, pr: r.pr, by: myName }); try { const L = await import('./provlink.mjs'), db = (await import('./provdb.mjs')).openDb(HOME, { create: true }); if (db) { const mb = git(repo, ['merge-base', 'HEAD', 'main']).out; const sq = r.pr ? spawnSync('gh', ['pr', 'view', String(r.pr), '--json', 'mergeCommit', '-q', '.mergeCommit.oid'], { cwd: repo, encoding: 'utf8' }).stdout.trim() : ''; L.recordRelease(db, repo, { version: arg, pr: r.pr, squash: /^[0-9a-f]{40}$/.test(sq) ? sq : null, base: mb || null }) } } catch {} /* D5: code history */ if (ids.length) { r.note = 'Marked released: ' + ids.join(', ') + '.'; log(teamId, { kind: 'task', from: myName, to: 'board', text: 'released v' + arg + ': ' + ids.join(', ') }) } }
    log(teamId, { kind: 'task', from: myName, to: 'board', text: cmd + ' ' + arg + ': ' + (r.ok ? 'ok' : 'stopped: ' + String(r.stopped || '').slice(0, 160)) })
    // The ban comes back once it is done, so each install or release is the person's own decision (a standing policy may cover it later).
    if (!dry && !usedPolicy) { // whatever happened: an early stop must not leave the permission open for the gate
      const f = join(dirOf(teamId), 'decisions.json'), all = readJson(f, []), text = 'forbid ' + needed.join(', ') + ' -- after ' + cmd + ' ' + arg
      const before = allowedKinds(all)
      all.push({ id: 'D' + (all.length + 1), by: 'team', in: myName, text, at: now() }); const tmp = f + '.tmp'; writeFileSync(tmp, JSON.stringify(all, null, 2)); renameSync(tmp, f)
      const ch = changedKinds(before, allowedKinds(all)); if (ch.length) log(teamId, { kind: 'decision', from: 'team', to: 'lead', text: all[all.length - 1].id + ': permissions: ' + ch.map((c) => c.kind + ' ' + c.now).join(', ') + ' (after ' + cmd + ' ' + arg + ')' })
    }
    out(cmd === 'release' ? releaseText(arg, r) : installText(arg, r)); process.exitCode = r.ok ? 0 : 1; return
  }
  // team verify <T>: re-run what a task recorded, and read the evidence again.
  if (cmd === 'verify') {
    const tid = (argv.shift() || '').toUpperCase(); if (!tid) fail('team verify needs a task id: team verify T29')
    const t = boardOf(teamId).tasks.find((x) => x.id === tid); if (!t) fail('no task ' + tid)
    if (!t.evidence && !t.done) fail(tid + ' carries no evidence: it was finished before evidence was collected, or by someone with no git folder. Read its result, or ask ' + (t.owner || 'its owner') + ' to run team check and report again.')
    const noRerun = has('--no-rerun'), asJson = has('--json')
    const raw = readChecks(checksFile(dirOf(teamId), t.owner || ''))
    const gate = (line, cwd) => { const r = checkRules('Bash', { command: line }, { cwd, worktree: cwd, home: homedir(), env: process.env, allowed: new Set() }); return r ? r.message.split('.')[0] : null }
    // A7: the tests the member declared at done (--tests) count as checks, and so do its team check records. Unverified items and risks are flags to read.
    const declared = t.done && t.done.tests ? t.done.tests : null
    const v = verifyEvidence(t.evidence || { git: false, flags: [] }, raw, { rerun: !noRerun, gate, notes: t.notes || '', home: HOME, declared })
    if (declared) v.checks.push({ cmd: declared, declared: true, ok: true })
    if (t.done && t.done.unverified) v.flags.push({ id: 'unverified', level: 'warn', text: 'not verified: ' + t.done.unverified })
    if (t.done && t.done.risks) v.flags.push({ id: 'risk', level: 'warn', text: 'risk: ' + t.done.risks })
    changeTask(teamId, tid, { verified: { at: now(), by: myName, pass: v.pass, flags: v.flags.map((f) => f.id), rerun: !noRerun } }, myName, 'verified: ' + (v.pass ? 'pass' : 'fail or flagged'))
    log(teamId, { kind: 'task', from: myName, to: 'board', text: tid + ' verified: ' + (v.pass ? 'pass' : 'fail or flagged') + (v.flags.length ? ' (' + v.flags.map((f) => f.id).join(', ') + ')' : ''), task: tid })
    out(asJson ? v : verifyText(tid, t.title, v)); process.exitCode = v.pass ? 0 : 1; return
  }
  if (cmd === 'ask' && argv[0] === 'withdraw') {
    // Closes a question nobody needs (a duplicate, overtaken): it leaves Coordination's list, is logged, and nobody is told to go ahead.
    if (!isLead() && !byPersonCall) fail('only the lead withdraws a question: team report "..." to your lead')
    argv.shift(); const qid = argv.shift() || '', why = argv.join(' ').trim()
    if (!qid || !why) fail('ask withdraw needs a question id and why: team ask withdraw <Q id> "<why>"')
    const q0 = questionsOf(teamId).find((x) => x.id.toLowerCase() === qid.toLowerCase())
    if (!q0) fail('no question ' + qid + '. Open ones: ' + (questionsOf(teamId).filter((x) => x.status === 'open').map((x) => x.id).join(', ') || 'none'))
    if (q0.status !== 'open') fail(q0.id + ' is already ' + q0.status + ': nothing to withdraw')
    const q = updateQuestion(teamId, q0.id, { status: 'withdrawn', withdrawn: why, answeredAt: now() })
    log(teamId, { kind: 'ask', from: myName, to: 'you', text: q.id + ' withdrawn: ' + why, question: q.id, withdrawn: true })
    out({ withdrawn: q.id, why, note: 'Closed and gone from Coordination; the asker is not told to go ahead.' })
    return
  }
  if (cmd === 'ask') {
    if (!isLead() && !byPersonCall) fail('send questions to your lead with team report "..." : the lead collects the ones for the person')
    const options = flag('--options'), from = flag('--from'), dflt = flag('--default'), rev = flag('--reversible'), dl = flag('--deadline')
    const q = argv.join(' ').trim()
    if (!q) fail('ask needs the question')
    // A question the person can answer in one tap: the choices, what you recommend, whether it can be undone, and by when. Without that it is not ready to ask.
    const opts = options ? options.split('|').map((s) => s.trim()).filter(Boolean) : [], deadline = dl ? parseWhen(dl) : null
    const def = dflt == null ? null : (opts.find((o) => o.toLowerCase() === String(dflt).toLowerCase()) || (/^\d+$/.test(dflt) ? opts[Number(dflt) - 1] : null) || null)
    const revOk = /^(yes|no|true|false)$/i.test(rev || ''), reversible = /^(yes|true)$/i.test(rev || '')
    const lacking = [opts.length < 2 && '--options "a|b" (at least two choices)', !def && '--default <one of the options> (what you recommend' + (dflt ? '; "' + dflt + '" is not one of them' : '') + ')', !revOk && '--reversible yes|no (can the choice be undone cheaply?)', !deadline && '--deadline 30m|4h|<date> (when you need the answer)'].filter(Boolean)
    if (deadline && Date.parse(deadline) <= Date.now()) lacking.push('--deadline is already past')
    if (lacking.length) fail('the question is not ready to ask. Missing: ' + lacking.join('; ') + '. Example: team ask "Install feat/x into the local install?" --options "Yes|No" --default Yes --reversible yes --deadline 2h. A reversible question takes its default after the deadline (you are told, and tell the person); an irreversible one waits for the person.')
    const rec = addQuestion(teamId, { q, options: opts, default: def, reversible, deadline, from: from || myName, by: myName })
    log(teamId, { kind: 'ask', from: myName, to: 'you', text: q, question: rec.id })
    ensureWatchdog(teamId)
    out({ asked: rec.id, default: def, reversible, deadline, note: 'It shows in Coordination under "Questions for you". The answer comes back to you as a message. ' + (reversible ? 'If nobody answers by the deadline you are told to go ahead with "' + def + '"; say so to the person. ' : 'It is irreversible: it waits for the person, however long. ') + 'Carry on with other work, or end your turn.' })
    return
  }
  if (cmd === 'requests') {
    const close = flag('--close')
    if (close) {
      const r = requestsOf(teamId).find((x) => x.id.toLowerCase() === close.toLowerCase()); if (!r) fail('no request ' + close)
      if (r.status !== 'open') { out({ already: r.status, id: r.id }); return }
      const why = argv.join(' ').trim() || 'closed by ' + myName
      closeRequest(teamId, r.id, { status: 'closed', by: myName, why })
      log(teamId, { kind: 'request', from: myName, to: r.from, text: r.id + ' closed: ' + why, re: r.id })
      out({ closed: r.id, from: r.from, to: r.to, why }); return
    }
    out(requestsOf(teamId).filter((x) => has('--all') || x.status === 'open')); return
  }
  // The short rules plus this member's state now: what a member needs after a compaction blurred its first message.
  if (cmd === 'brief') {
    const who = (flag('--name') || myName).toLowerCase()
    const m = findMember(who)
    const role = who === 'lead' ? 'lead' : (m && m.labels.role) || 'member'
    const tasks = boardOf(teamId).tasks
    const doing = tasks.filter((t) => t.owner === who && t.status === 'doing'), todo = tasks.filter((t) => t.owner === who && t.status === 'todo').sort(byRank)
    const reqs = requestsOf(teamId).filter((x) => x.status === 'open')
    const wt = worktreesOf(teamId)[who]
    const state = [
      'Your state now (from the board, after the compaction):',
      doing.length ? '- In your Doing: ' + doing.map((t) => t.id + ' "' + shortTitle(t.title, 100) + '"').join('; ') : '- Nothing in your Doing.',
      ...(todo.length ? ['- Next for you: ' + todo.slice(0, 3).map((t) => t.id + ' "' + shortTitle(t.title, 60) + '"').join('; ')] : []),
      ...(reqs.filter((x) => x.to === who).length ? ['- You owe answers: ' + reqs.filter((x) => x.to === who).map((x) => x.id + ' to ' + x.from).join(', ') + ' (answer with --re).'] : []),
      ...(reqs.filter((x) => x.from === who).length ? ['- You are waiting on: ' + reqs.filter((x) => x.from === who).map((x) => x.id + ' from ' + x.to).join(', ') + '.'] : []),
      ...(wt ? ['- ' + worktreeNote(wt)] : []),
    ].join('\n')
    const leadState = role !== 'lead' ? null : [
      'The team now (after the compaction):',
      '- Board: ' + STATUSES.map((s) => s + ' ' + tasks.filter((t) => t.status === s).length).join(', ') + ' (team board for the tasks).',
      ...leadExtraLines(teamId, tasks, reqs),
      '- Members: ' + rosterOf().filter((x) => x.labels.role !== 'lead').map((x) => nameOf(x) + ' ' + x.status).join(', '),
    ].join('\n')
    const rules = role === 'lead' ? leadPrompt(teamId, info).split('\n\n').slice(1).join('\n\n') : [MEMBER_RULES, HELP_LINE].join('\n\n')
    out('You are "' + who + '" on the team "' + info.name + '" (' + role + '). Your conversation was just compacted; these are the team rules and your current state.\n\n' + rules + '\n\n' + (leadState || state))
    return
  }
  if (cmd === 'worktrees') {
    const all = worktreesOf(teamId), rm = flag('--remove')
    if (rm) {
      const w = all[rm.toLowerCase()]; if (!w) fail('no worktree for ' + rm + '. Worktrees: ' + (Object.keys(all).join(', ') || 'none'))
      if (findMember(rm.toLowerCase())) fail(rm + ' is still running in it: team stop ' + rm + ' first')
      if (existsSync(w.path)) { const r = git(w.root, ['worktree', 'remove', w.path]); if (r.code !== 0) fail('git refused: ' + (r.err || r.out).slice(0, 300) + ' (commit or push its work first)') }
      delete all[rm.toLowerCase()]; writeFileSync(worktreesFile(teamId), JSON.stringify(all, null, 2))
      out({ removed: rm, path: w.path }); return
    }
    out(Object.entries(all).map(([n, w]) => { const st = existsSync(w.path) ? git(w.path, ['status', '--porcelain', '--branch']) : null; const lines = st ? st.out.split('\n') : []; return { name: n, path: w.path, branch: st ? (lines[0] || '').replace(/^## /, '') : 'missing', changed: st ? lines.slice(1).filter(Boolean).length : undefined, running: !!findMember(n) } }))
    return
  }
  if (cmd === 'questions') { const swept = sweepQuestions(teamId).map((q) => q.id), all = has('--all'); out(questionsOf(teamId).filter((q) => all || q.status === 'open').map((q) => ({ ...q, ...(q.status === 'open' && q.deadline && Date.parse(q.deadline) <= Date.now() ? { overdue: true } : {}), ...(swept.includes(q.id) ? { note: 'deadline passed: took the default, go ahead and tell the person' } : {}) }))); return }
  if (cmd === 'answer') {
    const qid = argv.shift(); const text = argv.join(' ').trim()
    if (!qid || !text) fail('answer needs a question id and the answer')
    const q = updateQuestion(teamId, qid, { status: 'answered', answer: text, answeredAt: now() })
    if (!q) fail('no question ' + qid)
    const leadM = membersDetailed(teamId).find((m) => m.labels.role === 'lead')
    if (leadM) hc(['send', leadM.address, '<team-message from="you">Answer to ' + q.id + ' ("' + q.q.slice(0, 200) + '")' + (q.from && q.from !== 'lead' ? ', asked by ' + q.from : '') + ': ' + text + '</team-message>'])
    log(teamId, { kind: 'answer', from: 'you', to: 'lead', text: q.id + ': ' + text, question: q.id })
    out({ answered: q.id, sentTo: leadM ? leadM.address : null })
    return
  }
  if (cmd === 'drop-question') { const q = updateQuestion(teamId, argv.shift() || '', { status: 'dropped', answeredAt: now() }); if (!q) fail('no such question'); out({ dropped: q.id }); return }
  // The task board.
  if (cmd === 'permissions') { out(has('--json') ? { permissions: permissionsLine(teamId) } : 'Permissions: ' + permissionsLine(teamId)); return }
  if (cmd === 'board' && argv[0] === 'archive') { // done tasks leave the board for board-archive.jsonl; their ids are never given out again
    argv.shift(); const older = flag('--older'), dry = has('--dry-run')
    const m = older ? /^(\d+)\s*(h|d)$/i.exec(older.trim()) : null
    if (older && !m) fail('--older takes hours or days: --older 7d, --older 12h')
    const r = archiveDone(teamId, { olderMs: m ? Number(m[1]) * (m[2].toLowerCase() === 'd' ? 86400e3 : 3600e3) : 0, dry })
    if (r.archived.length && !dry) log(teamId, { kind: 'task', from: myName, to: 'board', text: 'archived ' + r.archived.length + ' done task' + (r.archived.length === 1 ? '' : 's') + ': ' + r.archived.join(', ') })
    out({ [dry ? 'would_archive' : 'archived']: r.archived, kept_on_board: r.kept.length ? r.kept : undefined, note: r.archived.length ? 'team task show <id> still finds them; ids are never reused.' : 'Nothing to archive.' }); return
  }
  // A2: specs live in the team folder. team spec add <name> [--from <file>] copies a file there (or starts an empty one).
  if (cmd === 'spec') {
    const from = flag('--from'), force = has('--force')
    const sub = argv.shift()
    const dirS = specsDirOf(teamId)
    if (sub === 'add') {
      const name = (argv.shift() || '').replace(/\.md$/i, '')
      if (!SPEC_NAME.test(name)) fail('spec add needs a name: letters, digits, dots, dashes (e.g. task-tracking): team spec add task-tracking --from specs/task-tracking.md')
      const dest = join(dirS, name + '.md')
      if (existsSync(dest) && !force) fail(name + ' exists already: ' + dest + '. Use --force to replace it. Nothing was changed.')
      const body = from ? (() => { const src = resolve(from); if (!existsSync(src)) fail('no such file for --from: ' + src); return readFileSync(src, 'utf8') })() : '# ' + name + '\n\n'
      mkdirSync(dirS, { recursive: true }); writeFileSync(dest, body)
      log(teamId, { kind: 'spec', from: myName, to: 'board', text: 'spec ' + name + ' ' + (from ? 'copied from ' + resolve(from) : 'created') + ' (' + dest + ')' })
      out({ spec: name, path: dest, lines: body.split('\n').length }); return
    }
    if (sub === 'list' || !sub) { const names = existsSync(dirS) ? readdirSync(dirS).filter((x) => x.endsWith('.md')).sort() : []; out(names.length ? names.map((x) => x.replace(/\.md$/, '') + '  ' + join(dirS, x)).join('\n') : 'No specs yet. Add one: team spec add <name> --from <file>'); return }
    fail('spec commands: add <name> [--from <file>] [--force], list')
  }
  // A4: the person's asks. team request add "<the ask, verbatim>" gives A<n>; tasks link to it with --request A<n>.
  if (cmd === 'request') {
    const sub = argv.shift()
    if (sub === 'add') {
      const text = argv.join(' ').trim(); if (!text) fail('request add needs the ask, verbatim: team request add "<the person\'s words>"')
      const a = addAsk(teamId, text, myName); log(teamId, { kind: 'ask', from: myName, to: 'board', text: a.id + ' asked: ' + text.slice(0, 200) })
      out({ ...a, tip: 'Link the tasks for it: team task add "<title>" --request ' + a.id }); return
    }
    if (sub === 'list' || !sub) {
      const asks = asksOf(teamId)
      if (!asks.length) { out('No asks yet. Record the person\'s ask with: team request add "<words>"'); return }
      out(asks.map((a) => { const p = askProgress(teamId, a.id); const parts = Object.entries(p.by).map(([k, v]) => k + ' ' + v); return a.id + '  ' + a.text.slice(0, 100) + '\n    ' + (p.tasks.length ? p.tasks.length + ' task' + (p.tasks.length === 1 ? '' : 's') + ': ' + parts.join(', ') : 'no tasks yet') }).join('\n')); return
    }
    fail('request commands: add "<ask>", list')
  }
  if (cmd === 'board') {
    const b = boardOf(teamId)
    const reqFilter = flag('--request')
    if (reqFilter) {
      const ask = asksOf(teamId).find((a) => a.id === reqFilter.toUpperCase()); if (!ask) fail('no ask ' + reqFilter + '. Asks: ' + (asksOf(teamId).map((a) => a.id).join(', ') || 'none yet') + ' (team request add "<ask>" records one)')
      const p = askProgress(teamId, ask.id)
      out(ask.id + '  ' + ask.text + '\n' + (p.tasks.length ? Object.entries(p.by).map(([k, v]) => k.toUpperCase() + ' ' + v).join(', ') + '\n' + p.tasks.sort(byRank).map((t) => '  ' + t.id + '  ' + t.title + '  [' + t.status + ']' + (t.owner ? ' ' + t.owner : '')).join('\n') : 'No tasks for it yet.'))
      return
    }
    // B6: team board --stage done|installed|released: done tasks by how far they got (installed = installed, not released yet).
    const stageFilter = flag('--stage')
    if (stageFilter) {
      if (!['done', 'installed', 'released'].includes(stageFilter)) fail('--stage is done, installed or released')
      const ts = b.tasks.filter((t) => t.status === 'done' && (t.stage || 'done') === stageFilter).sort(byRank)
      if (has('--json')) { out(ts); return }
      out(ts.length ? ts.map((t) => '  ' + t.id + '  ' + t.title + (t.owner ? '  [' + t.owner + ']' : '') + (t.installed && stageFilter === 'installed' ? '  (installed ' + String(t.installed.at || '').slice(0, 10) + (t.installed.branch ? ' ' + t.installed.branch : '') + ')' : '') + (t.released ? '  (v' + t.released.version + (t.released.pr ? ', PR #' + t.released.pr : '') + ')' : '')).join('\n') : 'No done task is at stage ' + stageFilter + '.' + (stageFilter === 'done' ? '' : ' (A task gets its stage when install-dev or release finds its commits; tasks done before stages have none.)'))
      return
    }
    if (has('--json')) { out(b); return }
    out((STATUSES.map((s) => { const ts = b.tasks.filter((t) => t.status === s).sort(byRank); return ts.length ? s.toUpperCase() + '\n' + ts.map((t) => '  ' + t.id + '  ' + t.title + (t.owner ? '  [' + t.owner + ']' : '') + (t.after ? '  (after ' + t.after + ')' : '')).join('\n') : null }).filter(Boolean).join('\n\n') || 'The board is empty.') + '\n\nPermissions: ' + permissionsLine(teamId))
    return
  }
  if (cmd === 'task') {
    const sub = argv.shift()
    if (sub === 'add') {
      const forName = flag('--for'), after = flag('--after'), brief = flag('--brief'), doneWhen = flag('--done-when'), spec = flag('--spec'), request = flag('--request')
      const ctxAdd = contextFiles(flag('--context'))
      const notes = ((flag('--notes') || '') + contextBlock(ctxAdd)).trim() || undefined
      const stray = argv.filter((x) => /^--[a-z]/i.test(x)); if (stray.length) fail('task add does not know ' + stray.join(', ') + ' (it would have become part of the title). Flags: --for <member>, --after <task>, --brief <text>, --done-when "a|b", --spec <file>, --request <A id>, --notes <text>, --context <file[:lines]>; put the title first or quote it')
      const title = argv.join(' ').trim(); if (!title) fail('task add needs a title')
      if (title.length > TITLE_MAX) fail('the title is ' + title.length + ' characters; the limit is ' + TITLE_MAX + '. Keep the title short and put the detail in --brief "<text>" (any length). Nothing was added.')
      if (request && !asksOf(teamId).some((a) => a.id === request.toUpperCase())) fail('no ask ' + request + ' on the record. Record the ask first: team request add "<the person\'s words>", then --request <A id>')
      const fields = taskFieldsFrom({ brief, doneWhen, spec: spec !== undefined ? specPathOrFail(spec) : undefined, request, context: ctxAdd })
      // A member (not the lead, not the person) adds tasks only for itself: follow-up or split-off work it found. The task
      // goes straight into its Doing, so the board lets it work, and the lead hears about it by FYI (no turn of its own).
      const isMember = myName !== 'lead' && myName !== 'you' && labelsOf(myTerm).role !== 'lead'
      if (isMember && forName && forName.toLowerCase() !== myName) fail('a member adds tasks only for itself. For work by ' + forName + ', ask the lead: team report "' + forName + ' should …"')
      // A member that ended (stopped with team stop, or lost in a Herdr restart) is brought back to take the task: the task is added, then team resume <name>.
      // A short helper (it ends for good), a member never started, or one that cannot be resumed here is refused as before.
      const former = forName && !findMember(forName) ? formerMembers(teamId).byName.get(forName.toLowerCase()) : null
      const resumeFor = former && former.life !== 'short' && former.address ? forName.toLowerCase() : null
      if (forName && !findMember(forName) && !resumeFor) fail((endedHint(teamId, forName, formerMembers(teamId).byName) || 'no member named ' + forName + '.') + ' The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running'))
      if (isMember) {
        const t = addTask(teamId, { title, notes, ...fields, owner: myName, after: after ? after.toUpperCase() : null }, myName)
        changeTask(teamId, t.id, { status: 'doing', self: true }, myName, 'added by ' + myName + ' for itself, so in Doing')
        log(teamId, { kind: 'task', from: myName, to: myName, text: t.id + ' added for itself: ' + title, task: t.id })
        addFyi(teamId, { to: 'lead', from: myName, text: myName + ' added ' + t.id + ' for itself, in Doing: ' + title + '. If it does not fit the plan: team task move ' + t.id + ' todo, or team task remove ' + t.id + '.' })
        ensureWatchdog(teamId)
        out({ ...t, status: 'doing', note: 'In your Doing now; the lead gets an FYI. Finish it with team task done ' + t.id + ' "<result>".' })
        return
      }
      const t = addTask(teamId, { title, notes, ...fields, owner: forName ? forName.toLowerCase() : null, after: after ? after.toUpperCase() : null }, myName)
      log(teamId, { kind: 'task', from: myName, to: t.owner || 'board', text: t.id + ' added: ' + title, task: t.id })
      let resumedNote
      if (resumeFor) {
        const r = spawnSync('node', [fileURLToPath(import.meta.url), 'resume', resumeFor, '--team', teamId], { encoding: 'utf8', env: process.env, timeout: 300000 })
        let j = null; try { j = JSON.parse(r.stdout) } catch {}
        resumedNote = r.status === 0 && j && (j.resumed || []).some((x) => x.name === resumeFor)
          ? resumeFor + ' had ended, so it was resumed (team resume ' + resumeFor + '); it finds ' + t.id + ' on the board.'
          : resumeFor + ' had ended and could not be resumed (' + String((j && j.skipped && j.skipped[0] && j.skipped[0].why) || r.stderr || r.stdout || 'no output').trim().split('\n').pop().slice(0, 200) + '). ' + t.id + ' waits on the board: team resume ' + resumeFor + '.'
      }
      // A task for a named member is also a message to it, so an idle member starts on it.
      if (t.owner && !after && findMember(t.owner)) { const m = findMember(t.owner); const fy = takeFyis(teamId, t.owner); noteCause(teamId, t.owner, 'message', myName); const sent = hc(['send', m.address, (fy.length ? fyiBlock(fy) + '\n\n' : '') + '<team-message from="' + myName + '">New task ' + t.id + ' on the board for you: ' + title + (t.brief ? '\nBrief: ' + t.brief : '') + (notes ? '\n' + notes : '') + (t.done_when && t.done_when.length ? '\nDone when:\n' + t.done_when.map((x) => '  [ ] ' + x).join('\n') : '') + specLine(t) + '\nFull task: team task show ' + t.id + '\nMark it with "team task take ' + t.id + '" when you start and "team task done ' + t.id + ' \"<what you did>\"" when it is finished.</team-message>'])
        if (sent.code !== 0) { for (const x of fy) addFyi(teamId, x); process.stderr.write('team: ' + t.id + ' is on the board for ' + t.owner + ', but ' + t.owner + ' was NOT told: hc send failed (' + (sent.stderr || sent.stdout || 'no output').trim().split('\n').pop().slice(0, 200) + '). The task waits on the board; the watchdog nudges it, or tell it yourself: team send ' + t.owner + ' "' + t.id + ' is yours" --direct\n'); process.exit(3) } }
      ensureWatchdog(teamId)
      out(resumedNote ? { ...t, note: resumedNote } : t); return
    }
    if (sub === 'order') {
      const ids = argv.splice(0).flatMap((x) => x.split(/[ ,]+/)).filter(Boolean)
      if (!ids.length) fail('task order needs task ids, first first: team task order T10 T17 T19')
      const r = orderTasks(teamId, ids, myName)
      if (r.missing) fail('not on the board: ' + r.missing.join(', '))
      log(teamId, { kind: 'task', from: myName, to: 'board', text: 'order: ' + ids.map((x) => x.toUpperCase()).join(', ') })
      out({ order: r.order }); return
    }
    const tid = (argv.shift() || '').toUpperCase()
    if (sub === 'next') {
      const t = nextTaskFor(teamId, myName)
      if (!t) { out({ none: true, note: 'Nothing open for you on the board: report to the lead that you are free.' }); return }
      out(changeTask(teamId, t.id, { owner: myName, status: 'doing', ...startMark() }, myName, 'taken')); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' taken: ' + shortTitle(t.title), task: t.id }); return
    }
    if (!tid) fail('task ' + sub + ' needs a task id')
    if (sub === 'take') {
      // A5: a task that comes after one not yet done is not started (the watchdog and team task next wait for it too).
      const waitT = boardOf(teamId).tasks.find((x) => x.id === tid); if (waitT && waitT.after && !boardOf(teamId).tasks.some((x) => x.id === waitT.after && x.status === 'done')) fail(tid + ' comes after ' + waitT.after + ', which is not done yet. Finish ' + waitT.after + ' first (team task show ' + waitT.after + '), or ask the lead to change the order')
      const t = changeTask(teamId, tid, { owner: myName, status: 'doing', ...startMark() }, myName, 'taken'); if (!t) fail('no task ' + tid)
      log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' taken: ' + shortTitle(t.title), task: t.id })
      // One task at a time: a second one in Doing is the one that gets forgotten.
      const also = boardOf(teamId).tasks.filter((x) => x.owner === myName && x.status === 'doing' && x.id !== t.id).map((x) => x.id)
      out({ ...t, ...(also.length ? { alsoDoing: 'You also have ' + also.join(', ') + ' in Doing. Work on one task at a time: put the one you are not doing now back with team task move ' + also[0] + ' todo.' } : {}) }); return
    }
    if (sub === 'done') {
      const nowFlag = has('--now')
      const ctxDone = contextFiles(flag('--context'))
      // Structured done (A6): what was committed, which files, what ran, what was not checked, what is risky.
      const dCommit = flag('--commit'), dFiles = flag('--files'), dTests = flag('--tests'), dUnver = flag('--unverified'), dRisks = flag('--risks')
      const strayDone = argv.filter((x) => /^--[a-z]/i.test(x)); if (strayDone.length) fail('task done does not know ' + strayDone.join(', ') + '. Flags: --commit <sha>, --files a,b, --tests "<what ran>: <result>", --unverified "<what>", --risks "<what>", --context <file[:lines]>, --now')
      const note = argv.join(' ').trim()
      const done = doneRecord({ summary: note, commit: dCommit, files: dFiles, tests: dTests, unverified: dUnver, risks: dRisks })
      // A short helper's result goes to Review: the lead accepts it (team accept, which ends the helper) or sends it
      // back (team reject). It needs the lead's decision, so it is never held with the routine reports.
      const isShort = labelsOf(myTerm).life === 'short' && myName !== 'lead' && myName !== 'you'
      const before = boardOf(teamId).tasks.find((x) => x.id.toLowerCase() === tid.toLowerCase())
      const evidence = before ? evidenceFor(before, myName) : null // kept on the task, apart from its result: test output can hold code
      const evLines = evidence ? evidenceLines(evidence).map((l) => l.replace('<T>', tid)) : []
      const flagged = Boolean(evidence && evidence.flags && evidence.flags.some((f) => f.level !== 'info'))
      // B6: where the work is in git (branch, base, commits), and its stage: done.
      const pos = gitPosition((before && before.owner && workdirOf(teamId, before.owner)) || process.cwd(), before), gitFields = pos.commits || pos.branch ? { branch: pos.branch, base: pos.base, commits: pos.commits } : {}
      const t = changeTask(teamId, tid, { status: isShort ? 'review' : 'done', ...(isShort ? {} : { stage: 'done' }), ...gitFields, result: note || undefined, done, ...(evidence ? { evidence } : {}), ...(isShort ? { reviewAt: now() } : {}) }, myName, (isShort ? 'done, in Review' : 'done') + (done.summary ? ': ' + done.summary.split('\n')[0].slice(0, 80) : ''))
      if (!t) fail('no task ' + tid)
      // A member's "task done" is its report: the lead gets the result as a message, so there is no separate team report.
      let reported = false
      if (myName !== 'lead' && myName !== 'you') {
        const leadM = rosterOf().find((m) => m.labels.role === 'lead')
        if (leadM) {
          const open = requestsOf(teamId).filter((x) => x.status === 'open' && x.to === myName && x.from === 'lead')
          const answered = open.length === 1 ? closeRequest(teamId, open[0].id, { by: myName, matched: true }) : null
          const body = t.id + ' done: ' + shortTitle(t.title) + (note ? '\n' + note : '') + '\n' + doneLines(done).join('\n') + (evLines.length ? '\n' + evLines.join('\n') : '') + contextBlock(ctxDone) + (isShort ? '\n(Short helper, in Review: team accept ' + t.id + ' takes it and ends ' + myName + '; team reject ' + t.id + ' "<what to fix>" sends it back.)' : '')
          const how = deliverToLead(leadM, '<team-message from="' + myName + '"' + (answered ? ' re="' + answered.id + '"' : '') + '>' + body + '</team-message>', !isShort && !nowFlag && !answered && !flagged && isRoutineReport(note))
          if (how !== 'failed') { reported = how; log(teamId, { kind: 'msg', from: myName, to: 'lead', text: body, route: { choice: 'direct', why: 'task done' }, task: t.id, ...(how === 'held' ? { held: true } : {}), ...(answered ? { re: answered.id } : {}) }) }
        }
      }
      log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + (isShort ? ' done, in Review: ' : ' done: ') + shortTitle(t.title) + (note && !reported ? ' (' + note.slice(0, 200) + ')' : ''), task: t.id })
      const tip = note.length > 1200 ? 'That result was ' + note.length + ' characters. Next time put the details in a file and give its path, with the result in 1-3 lines.' : undefined
      // The member's next task, if the board has one for it: take it now rather than wait for the lead.
      // A task already in Doing comes first: the turn that closes one task is where the next one gets forgotten.
      const stillDoing = isShort ? null : [...boardOf(teamId).tasks].sort(byRank).find((x) => x.owner === myName && x.status === 'doing')
      const nextT = isShort || stillDoing ? null : nextTaskFor(teamId, myName) || [...boardOf(teamId).tasks].sort(byRank).find((x) => x.owner === myName && x.status === 'todo')
      // Requests this member is still waiting on: worth closing when the task they were for is done.
      const stillWaiting = requestsOf(teamId).filter((x) => x.status === 'open' && x.from === myName).map((x) => x.id + ' (to ' + x.to + ')')
      out({ ...t, history: undefined, evidence: evidence ? { summary: evLines, flags: evidence.flags.filter((f) => f.level !== 'info').map((f) => f.text) } : undefined, reported: reported === 'held' ? HELD_NOTE.replace('Held for the lead', 'Your result is held for the lead') : reported ? 'The lead has your result as a message; no separate team report needed.' : undefined, next: stillDoing ? 'You still have ' + stillDoing.id + ' "' + shortTitle(stillDoing.title, 60) + '" in Doing: start on it now, in this turn.' : nextT ? nextT.id + ' "' + shortTitle(nextT.title, 60) + '": take it with team task take ' + nextT.id + ' and start on it now, in this turn.' : undefined, ...(stillWaiting.length ? { stillWaiting: 'You still have open requests: ' + stillWaiting.join(', ') + '. If you no longer need an answer: team requests --close <id>.' } : {}), tip , ...(isShort ? { review: 'Your result is with the lead for review: it accepts it (you end) or sends it back with what to fix. End your turn now.' } : {}) })
      return
    }
    if (sub === 'show') { // the board, then the archive (team board archive)
      const id = tid; if (!id) fail('task show needs a task id: team task show T46')
      const f = findTask(teamId, id); if (!f) fail('no task ' + id + ' on the board or in the archive (board-archive.jsonl)')
      out(has('--json') ? { ...f.task, archived: f.archived } : (f.archived ? 'Archived ' + String(f.task.archivedAt || '').slice(0, 10) + ' (board-archive.jsonl)\n' : '') + taskText(f.task)); return
    }
    // B1: the plan and checkpoints of a task. The checkpoint records HEAD of the owner's worktree and whether it is dirty.
    if (sub === 'plan') {
      const id = tid; if (!id) fail('task plan needs a task id: team task plan T46 "step 1|step 2|step 3"')
      const tk = boardOf(teamId).tasks.find((x) => x.id === id); if (!tk) fail('no task ' + id)
      const stray = argv.filter((x) => /^--[a-z]/i.test(x)); if (stray.length) fail('task plan does not know ' + stray.join(', ') + '. Usage: team task plan ' + id + ' "step 1|step 2"')
      const text = argv.join(' ').trim()
      if (!text) { out(tk.plan && tk.plan.length ? tk.plan.map((x, i) => (i + 1) + '. ' + x).join('\n') : 'No plan for ' + id + ' yet: team task plan ' + id + ' "step 1|step 2|step 3"'); return }
      const steps = parsePlan(text); if (!steps.length) fail('the plan has no steps; separate them with |')
      setPlan(teamId, id, steps); log(teamId, { kind: 'task', from: myName, to: 'board', text: id + ' plan: ' + steps.length + ' steps', task: id })
      out({ plan: id, steps }); return
    }
    if (sub === 'progress') {
      const id = tid; if (!id) fail('task progress needs a task id: team task progress T46 "what is done" --next "what comes next" [--step 2]')
      const tk = boardOf(teamId).tasks.find((x) => x.id === id); if (!tk) fail('no task ' + id)
      const next = flag('--next'), stepRaw = flag('--step')
      const stray = argv.filter((x) => /^--[a-z]/i.test(x)); if (stray.length) fail('task progress does not know ' + stray.join(', ') + '. Flags: --next "<next step>", --step <n>')
      const done = argv.join(' ').trim(); if (!done) fail('task progress needs what is done, in words: team task progress ' + id + ' "what is done" --next "what comes next"')
      let step
      if (stepRaw !== undefined) { step = Number(stepRaw); if (!Number.isInteger(step) || step < 1 || (tk.plan && step > tk.plan.length)) fail('--step is the number of a plan step (1' + (tk.plan && tk.plan.length ? '-' + tk.plan.length : '') + '); ' + (tk.plan && tk.plan.length ? '' : 'there is no plan yet: team task plan ' + id + ' "a|b|c"') ) }
      const cwd = (tk.owner && workdirOf(teamId, tk.owner)) || process.cwd()
      const head = git(cwd, ['rev-parse', 'HEAD']), dirty = head.code === 0 ? git(cwd, ['status', '--porcelain']).out.length > 0 : undefined
      addCheckpoint(teamId, id, { done, next, step, commit: head.code === 0 ? head.out : undefined, dirty })
      log(teamId, { kind: 'task', from: myName, to: 'board', text: id + ' checkpoint: ' + done.slice(0, 120) + (next ? ' -> ' + next.slice(0, 80) : ''), task: id })
      out({ checkpoint: id, done, ...(next ? { next } : {}), ...(step ? { step } : {}), ...(head.code === 0 ? { commit: head.out.slice(0, 9), dirty } : {}) }); return
    }
    // B4: hand a task to another member in the SAME worktree and branch, with a brief built from the task (bin/handoff.mjs).
    //   team task handoff T<n> <member>        a running member: gets the brief and the folder to work in
    //   team task handoff T<n> --new <name>    a new member started in the task's worktree
    //   --dry prints the brief and changes nothing; --force when the old owner is still working in that folder.
    if (sub === 'handoff') {
      const id = tid; if (!id) fail('task handoff needs a task id: team task handoff T46 <member> | --new <name>')
      const tk = boardOf(teamId).tasks.find((x) => x.id === id); if (!tk) fail('no task ' + id)
      const newName = flag('--new'), dry = has('--dry'), force = has('--force'), inDir = flag('--in')
      const to = (argv.shift() || '').toLowerCase()
      if (!dry && !newName && !to) fail('say who takes it: team task handoff ' + id + ' <member>  or  --new <name>  (--dry shows the brief only)')
      const cwd = inDir ? resolve(inDir) : (tk.owner && workdirOf(teamId, tk.owner)) || null
      if (!cwd) fail(id + ' has no worktree on record' + (tk.owner ? ' (' + tk.owner + ' has none)' : '') + '. Give the folder with --in <dir>, or start a member on it with team start --worktree.')
      if (git(cwd, ['rev-parse', '--git-dir']).code !== 0) fail(cwd + ' is not a git folder')
      const oldM = tk.owner && findMember(tk.owner)
      if (!dry && oldM && oldM.status === 'working' && nameOf(oldM) !== to && !force) fail(tk.owner + ' is still working in ' + cwd + '. Two sessions in one worktree overwrite each other: stop it first (team stop ' + tk.owner + ', which snapshots its work) or use --force.')
      let target = null, nm = newName ? newName.toLowerCase() : to
      if (newName && !/^[a-z0-9][a-z0-9_-]*$/.test(nm)) fail('a member name is lowercase letters, digits, - and _')
      if (newName && (findMember(nm) || formerMembers(teamId).byName.has(nm))) fail(nm + ' already exists on this team. Pick another name, or hand over to it: team task handoff ' + id + ' ' + nm)
      if (!newName && !dry) { target = findMember(nm); if (!target) fail((endedHint(teamId, nm, formerMembers(teamId).byName) || 'no member named ' + nm + '.') + ' Hand it over to a running member, or --new <name>.') }
      // Nothing is lost: uncommitted work is snapshotted before anyone else touches the folder.
      const snap = dry ? { skipped: 'dry' } : WIP.snapshot(cwd, { team: teamId, task: id, why: 'handoff', member: tk.owner || myName })
      const brief = resumeBrief(teamId, tk, { cwd, restore: !dry, member: nm })
      if (dry) { out(brief.text); return }
      const wt = Object.values(worktreesOf(teamId)).find((x) => x.path === cwd) || { path: cwd, root: git(cwd, ['rev-parse', '--show-toplevel']).out }
      const prev = { owner: tk.owner, status: tk.status }
      const lead = rosterOf().find((m) => labelsOf(m).role === 'lead')
      const head = 'Task ' + id + ' is handed over to you by ' + myName + (tk.owner ? ' (it was ' + tk.owner + "'s)" : '') + ' and is in your Doing. Work in ' + cwd + ' (same worktree and branch: do not make a new one). Read the brief, then carry on from the last checkpoint. Checkpoint as you go: team task progress ' + id + ' "<done>" --next "<next>".\n\n'
      changeTask(teamId, id, { owner: nm, status: 'doing' }, myName, 'handed over' + (prev.owner ? ' from ' + prev.owner : '') + ' to ' + nm)
      if (newName) {
        const all = worktreesOf(teamId); all[nm] = { ...wt, at: now(), sharedWith: tk.owner || null }; writeFileSync(worktreesFile(teamId), JSON.stringify(all, null, 2))
        const f = formerMembers(teamId).byName.get(tk.owner) || {}, er = endedOf(teamId)[tk.owner] || {}
        const model = er.model || f.model || 'sonnet', effort = er.effort || f.effort || 'medium'
        const fresh = boardOf(teamId).tasks.find((x) => x.id === id)
        const s = spawnClaude({ id: teamId, name: nm, role: 'implementer', life: 'worker', model, effort, prompt: workerPrompt(teamId, info, nm, 'implementer', tk.title + specLine(fresh), lead ? lead.address : info.lead, { boardTask: fresh, worktree: wt }) + '\n\n' + head + brief.text, cwd, outlive: true, parent: lead ? lead.address : undefined, task: tk.title })
        if (!s.ok) { changeTask(teamId, id, prev, myName, nm + ' could not start; handoff undone'); fail('could not start ' + nm + ': ' + s.raw.stderr.trim()) }
        hc(['label', s.address, 'chatdeck.task=' + tk.title.slice(0, 200)])
        log(teamId, { kind: 'start', from: myName, to: nm, address: s.address, role: 'implementer', life: 'worker', model, effort, text: tk.title, task: id, worktree: cwd })
        log(teamId, { kind: 'task', from: myName, to: nm, text: id + ' handed over from ' + (prev.owner || 'nobody') + ' to new member ' + nm + ' in ' + cwd, task: id })
        out({ handedOver: id, to: nm, address: s.address, worktree: cwd, ...(snap.sha ? { snapshot: snap.n } : {}), ...(brief.restored && brief.restored.ok ? { restored: brief.restored.n } : {}) }); return
      }
      noteCause(teamId, nm, 'message', myName)
      const sent = hc(['send', target.address, '<team-message from="' + myName + '">' + head + brief.text + '</team-message>'])
      if (sent.code !== 0) { changeTask(teamId, id, prev, myName, 'handoff to ' + nm + ' could not be delivered; undone'); fail('could not send the brief to ' + nm + ': ' + (sent.stderr || '').trim().split('\n')[0]) }
      log(teamId, { kind: 'task', from: myName, to: nm, text: id + ' handed over from ' + (prev.owner || 'nobody') + ' to ' + nm + ' (work in ' + cwd + ')', task: id })
      out({ handedOver: id, to: nm, worktree: cwd, ...(snap.sha ? { snapshot: snap.n } : {}), ...(brief.restored && brief.restored.ok ? { restored: brief.restored.n } : {}) }); return
    }
    // B2: snapshots of a task's uncommitted work (bin/wip.mjs). The folder is the owner's worktree (or --in <dir>, or here).
    if (sub === 'wip' || sub === 'restore') {
      const id = tid; if (!id) fail('task ' + sub + ' needs a task id: team task ' + sub + ' T46')
      const tk = boardOf(teamId).tasks.find((x) => x.id === id); if (!tk) fail('no task ' + id)
      const inDir = flag('--in'), snapN = flag('--snapshot'), force = has('--force')
      const cwd = inDir ? resolve(inDir) : (tk.owner && workdirOf(teamId, tk.owner)) || process.cwd()
      const hint = '(folder ' + cwd + (tk.owner ? ', ' + tk.owner + "'s worktree" : '') + ')'
      if (sub === 'wip') {
        const L = WIP.list(cwd, { team: teamId, task: id })
        out(has('--json') ? L : L.length ? 'Snapshots of ' + id + ' ' + hint + ', newest last:\n' + L.map((s) => '  ' + WIP.describe(cwd, s)).join('\n') + '\nPut one back: team task restore ' + id + ' [--snapshot <n>] [--force]' : 'No snapshots of ' + id + ' ' + hint + '. They are taken when a turn ends with uncommitted work, on team stop, and when a usage limit is near.')
        return
      }
      const r = WIP.restore(cwd, { team: teamId, task: id, n: snapN, force, member: myName })
      if (!r.ok) fail(r.error)
      log(teamId, { kind: 'task', from: myName, to: 'board', text: id + ' restored: ' + r.note, task: id })
      out({ restored: id, in: cwd, ...r }); return
    }
    if (sub === 'edit') {
      const id = tid; if (!id) fail('task edit needs a task id: team task edit T46 --brief "..."')
      const brief = flag('--brief'), doneWhen = flag('--done-when'), spec = flag('--spec'), request = flag('--request'), after = flag('--after'), notes = flag('--notes'), title = flag('--title')
      const ctxE = contextFiles(flag('--context'))
      const stray = argv.filter((x) => /^--[a-z]/i.test(x)); if (stray.length) fail('task edit does not know ' + stray.join(', ') + '. Flags: --title, --brief, --done-when "a|b", --spec, --request, --after, --notes, --context')
      if (argv.length) fail('task edit got extra words: ' + argv.join(' ') + '. Quote a value that has spaces, e.g. --brief "text"')
      if (title && title.length > TITLE_MAX) fail('the title is ' + title.length + ' characters; the limit is ' + TITLE_MAX + '. Put the detail in --brief. Nothing was changed.')
      const cur = boardOf(teamId).tasks.find((x) => x.id === id); if (!cur) fail('no task ' + id)
      if (request && !asksOf(teamId).some((a) => a.id === request.toUpperCase())) fail('no ask ' + request + ' on the record (team request list shows them)')
      const patch = { ...taskFieldsFrom({ brief, doneWhen, spec: spec !== undefined ? specPathOrFail(spec) : undefined, request, context: ctxE }) }
      if (title) patch.title = title
      if (notes !== undefined) patch.notes = notes
      if (after !== undefined) patch.after = after.toUpperCase()
      if (!Object.keys(patch).length) fail('task edit needs something to change: --title, --brief, --done-when, --spec, --request, --after, --notes or --context')
      const changed = Object.keys(patch).join(', ')
      if (patch.context && cur.context) patch.context = [...cur.context, ...patch.context]
      const t = changeTask(teamId, id, patch, myName, 'edited: ' + changed)
      log(teamId, { kind: 'task', from: myName, to: 'board', text: id + ' edited (' + changed + ')', task: id })
      out(t); return
    }
    if (sub === 'move') { const st = (argv.shift() || '').toLowerCase(); if (!STATUSES.includes(st)) fail('status is one of ' + STATUSES.join(', ')); const note = argv.join(' '); const t = changeTask(teamId, tid, { status: st }, myName, 'moved to ' + st + (note ? ': ' + note.slice(0, 200) : '')); if (!t) fail('no task ' + tid); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' → ' + st + (note ? ' (' + note.slice(0, 200) + ')' : ''), task: t.id }); out(t); return }
    if (sub === 'assign') { const who = (argv.shift() || '').toLowerCase(); if (!findMember(who)) fail((endedHint(teamId, who, formerMembers(teamId).byName) || 'no member named ' + who + '.') + ' The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running')); const t = changeTask(teamId, tid, { owner: who }, myName, 'assigned to ' + who); if (!t) fail('no task ' + tid); log(teamId, { kind: 'task', from: myName, to: who, text: t.id + ' assigned: ' + shortTitle(t.title), task: t.id }); out(t); return }
    if (sub === 'remove') { const b = boardOf(teamId); const t = b.tasks.find((x) => x.id === tid); if (!t) fail('no task ' + tid); ensureNextId(teamId, b); b.tasks = b.tasks.filter((x) => x.id !== tid); writeFileSync(join(dirOf(teamId), 'board.json'), JSON.stringify(b, null, 2)); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' removed: ' + shortTitle(t.title), task: t.id }); out({ removed: tid, tip: 'Removing a task to add it again later only changes its order: team task order <id> <id> ... does that without new ids.' }); return }
    fail('task commands: add, next, take, done, move, assign, remove, show')
  }
  // Permission rules for the team's folder, proposed from the commands members ran, applied only when the person says so.
  if (cmd === 'perms') {
    const info = teamInfo(teamId); if (!info) fail('perms needs --team <id>')
    const add = flag('--apply'), remove = flag('--remove')
    // Only the person applies rules (from Coordination > Permissions, or a terminal outside the team): a team session
    // proposes them and asks.
    if ((add || remove) && myTerm && labelsOf(myTerm).team) fail('only the person changes permission rules. Tell them which rule you need (lead: team ask "Allow <rule>?"); they allow it in Coordination > Permissions.')
    if (add || remove) { const A = add ? add.split(',').map((s) => s.trim()).filter(Boolean) : [], R = remove ? remove.split(',').map((s) => s.trim()).filter(Boolean) : []; const allow = setRules(info, A, R); for (const w of Object.values(worktreesOf(teamId))) if (existsSync(w.path)) setRules({ cwd: w.path }, A, R); log(teamId, { kind: 'perms', from: 'you', to: 'team', text: (add ? 'allowed ' + add : '') + (add && remove ? '; ' : '') + (remove ? 'removed ' + remove : '') }); out({ file: settingsPathOf(info), allow }); return }
    const proposals = proposeRules(info, teamTranscripts(teamId))
    out({ file: settingsPathOf(info), applied: appliedRules(info), proposals, rarelyRun: proposals.rare })
    return
  }
  // "send --now": the lead (or the person) stops the member's current turn and gives it the message at once.
  if (cmd === 'send' && has('--now')) {
    const ctxNow = contextFiles(flag('--context'))
    const to = argv.shift()
    const text = argv.join(' ') + contextBlock(ctxNow)
    if (!to || !text) fail('send --now needs a recipient and a message')
    const target = findMember(to)
    if (!target) fail((endedHint(teamId, to, formerMembers(teamId).byName) || 'no member named ' + to + '.') + ' The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running'))
    const byPerson = !myTerm || !labelsOf(myTerm).team
    if (!byPerson && labelsOf(myTerm).role !== 'lead') fail('only the lead can interrupt a member: send it to the lead instead (team report "...")')
    const g = hcJson(['get', target.address]); const tt = g && (g.terminal || g)
    const st = tt && tt.status && (tt.status.state || tt.status)
    let interrupted = false
    if (st === 'working') {
      hc(['interrupt', target.address])
      hc(['wait', target.address, '--timeout', '10'])
      interrupted = true
    }
    const note = interrupted ? ' (You were stopped mid-turn for this. Take it into account now, then carry on or change course.)' : ''
    const fyNow = takeFyis(teamId, nameOf(target))
    noteCause(teamId, nameOf(target), 'message', myName)
    const r = hc(['send', target.address, (fyNow.length ? fyiBlock(fyNow) + '\n\n' : '') + '<team-message from="' + myName + '" urgent="true">' + text + '</team-message>' + note])
    if (r.code !== 0) fail('could not deliver to ' + to + (st === 'blocked' ? ': it is waiting on a question or permission' : '') + ': ' + (r.stderr || r.stdout).trim().split('\n')[0])
    log(teamId, { kind: 'msg', from: myName, to, text, route: { choice: 'direct', why: interrupted ? 'interrupted its turn' : 'it was not working, so sent as is' }, urgent: true })
    out({ sent: 'direct', interrupted })
    return
  }
  // "decided": the person decided something in a member's chat. It is kept in decisions.json and reaches the lead as an
  // FYI, which starts no turn: the lead records decisions in the spec in batches instead of one message at a time.
  if (cmd === 'decided' || cmd === 'decisions') {
    const f = join(dirOf(teamId), 'decisions.json')
    let all = []; try { all = JSON.parse(readFileSync(f, 'utf8')) } catch {}
    if (cmd === 'decisions') { out(all); return }
    const ctxD = contextFiles(flag('--context'))
    const text = argv.join(' ').trim()
    if (!text) fail('decided needs the decision')
    const d = { id: 'D' + (all.length + 1), by: 'you', in: myName, text: text + contextBlock(ctxD), at: now() }
    const before = allowedKinds(all)
    all.push(d)
    const tmp = f + '.tmp'; writeFileSync(tmp, JSON.stringify(all, null, 2)); renameSync(tmp, f)
    // A permission decision (allow / forbid) lives in decisions.json; the log gets one line per actual change of state, none for a repeat (a forbid after the automatic re-ban).
    const perm = text.split('\n').some((l) => parseDecision(l))
    if (!perm) log(teamId, { kind: 'decision', from: myName, to: 'lead', text: d.id + ': ' + text })
    else { const ch = changedKinds(before, allowedKinds(all)); if (ch.length) log(teamId, { kind: 'decision', from: myName, to: 'lead', text: d.id + ': permissions: ' + ch.map((c) => c.kind + ' ' + c.now).join(', ') }) }
    if (myName !== 'lead') { addFyi(teamId, { to: 'lead', from: myName, text: 'Decision ' + d.id + ', made by the person in ' + myName + "'s chat: " + d.text + (/[.!?]$/.test(d.text) ? '' : '.') + ' Record it with the team\'s decisions (the spec) when you next update it; no reply needed.' }); ensureWatchdog(teamId) }
    out({ recorded: d.id, note: myName !== 'lead' ? 'The lead gets it as an FYI, which starts no turn. If it changes a teammate\'s current work, tell that teammate too.' : undefined })
    return
  }
  // "forward": pass on a message as it was sent, so the lead (or anyone) doesn't retype it.
  let FWD = null
  if (cmd === 'forward') {
    const from = (flag('--from') || '').toLowerCase()
    const to = argv.shift()
    if (!to) fail('forward needs a recipient')
    const target = findMember(to)
    if (!target) fail((endedHint(teamId, to, formerMembers(teamId).byName) || 'no member named ' + to + '.') + ' The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running'))
    const tn = nameOf(target)
    const amLead = labelsOf(myTerm).role === 'lead'
    const got = readLog(teamId).filter((e) => e.kind === 'msg' && e.from !== myName && e.from !== tn && (e.to === myName || (amLead && e.route && (e.route.choice === 'lead' || e.route.choice === 'unsure'))))
    const pick = from ? got.filter((e) => e.from === from).pop() : got.filter((e) => e.to === tn).pop()
    if (!pick) {
      const recent = [...new Set(got.slice(-8).map((e) => e.from))]
      fail((from ? 'no message from ' + from + ' reached you' : 'no message meant for ' + tn + ' reached you; name its sender with --from <member>') + '. Recent senders to you: ' + (recent.join(', ') || 'none'))
    }
    const note = argv.join(' ').trim()
    FWD = { from: pick.from, t: pick.t, request: pick.request || null }
    argv.splice(0, argv.length, tn, (note ? note + '\n\n' : '') + 'Forwarded from ' + pick.from + ', unchanged:\n' + pick.text)
  }
  if (cmd === 'send' || cmd === 'report' || cmd === 'forward') {
    const forceDirect = has('--direct')
    // report --now: this one must not wait with the routine ones.
    const reportNow = cmd === 'report' && has('--now')
    const fyi = has('--fyi')
    const noTask = has('--no-task') // A3/--no-task: information only, no task, no note
    const expect = has('--expect')
    const re = flag('--re')
    const ctx = contextFiles(flag('--context'))
    const to = cmd === 'report' ? 'lead' : argv.shift()
    const text = argv.join(' ') + contextBlock(ctx)
    if (!to || !text) fail(cmd + ' needs a recipient and a message')
    const target = findMember(to)
    if (!target) fail((endedHint(teamId, to, formerMembers(teamId).byName) || 'no member named ' + to + '.') + ' The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running'))
    if (target.state && target.state !== 'live') fail(nameOf(target) + ' is not running (its terminal is ' + target.state + '), so it cannot read this. Bring it back first: team resume ' + nameOf(target))
    // An FYI needs no reply: it waits and goes out with the recipient's next real message (or while it is busy anyway).
    // Except to a member at rest with a task in Doing: it is likely waiting for exactly this (a stack that is up, a
    // check that passed), and an FYI starts no turn, so it would sit there. That one goes now, as a plain message.
    const fyiNow = fyi && target.labels.role !== 'lead' && (target.status === 'idle' || target.status === 'done' || (process.env.CHATDECK_SELFTEST === '1' && !target.status))
      ? boardOf(teamId).tasks.find((t) => t.owner === nameOf(target) && t.status === 'doing') : null
    if (fyi && !fyiNow) {
      addFyi(teamId, { to: nameOf(target), from: myName, text })
      log(teamId, { kind: 'fyi', from: myName, to: nameOf(target), text })
      ensureWatchdog(teamId)
      out({ held: 'fyi', note: 'Delivered with ' + nameOf(target) + "'s next message, or at its next step if it is working. It starts no turn of its own." })
      return
    }
    // An answer: close the request it answers (--re R7), or the only open one this recipient sent to me.
    let answered = null
    if (re) { const r = requestsOf(teamId).find((x) => x.id.toLowerCase() === re.toLowerCase()); if (!r) fail('no request ' + re + '. Open requests to you: ' + (requestsOf(teamId).filter((x) => x.status === 'open' && x.to === myName).map((x) => x.id + ' from ' + x.from).join(', ') || 'none')); if (r.status === 'open') answered = closeRequest(teamId, r.id, { by: myName }) }
    else if (!FWD) { const mineOpen = requestsOf(teamId).filter((x) => x.status === 'open' && x.to === myName && x.from === nameOf(target)); if (mineOpen.length === 1) answered = closeRequest(teamId, mineOpen[0].id, { by: myName, matched: true }) }
    // A question that expects an answer back gets a number; the recipient is told how to answer it.
    let request = null
    if (expect) request = addRequest(teamId, { from: myName, to: nameOf(target), text: text.slice(0, 300) })
    // A forwarded question keeps its request number, so the answer still goes to whoever asked.
    if (!request && FWD && FWD.request) request = requestsOf(teamId).find((x) => x.id === FWD.request && x.status === 'open' && x.to === nameOf(target)) || null
    const reqAttr = request ? ' request="' + request.id + '"' : '', reAttr = answered ? ' re="' + answered.id + '"' : ''
    const reqNote = request ? '\n\n(' + request.id + ': ' + request.from + ' is waiting for your answer. Reply with: team send ' + request.from + ' "<answer>" --re ' + request.id + (request.from === 'lead' ? ' , or team report "<answer>" --re ' + request.id : '') + ')' : ''
    const withFyis = (m, body) => { const fy = takeFyis(teamId, nameOf(m)); return (fy.length ? fyiBlock(fy) + '\n\n' : '') + body }
    const leadM = rosterOf().find((m) => m.labels.role === 'lead')
    let route = { choice: 'direct' }
    const involvesLead = to === 'lead' || target.labels.role === 'lead' || myName === 'lead' || labelsOf(myTerm).role === 'lead'
    // An answer to a request goes straight back to whoever asked: it is what they asked for.
    if (!involvesLead && !forceDirect && !answered && !fyiNow) {
      const criteria = {
        direct: 'A fact, answer or hand-off the recipient needs that does not change the plan, the API or anyone else\'s work.',
        lead: 'Changes the plan, an interface or contract, priorities, or other members\' work; or needs a decision.',
      }
      const r = await ask({ from: myName, to, message: text.slice(0, 4000), goal: info.goal }, { pick: { type: 'choice', instructions: 'Team members of a coding team message each other. Should this message go straight to its recipient, or through the team lead first?', criteria } })
      const c = 'fail' in r ? r : readChoice(r.answers.pick, criteria)
      route = 'fail' in c ? { choice: 'unsure', p: c.p ? Number(c.p.toFixed(2)) : null, why: c.fail === 'off' ? 'Jev off: through the lead (--direct for a plain fact)' : 'Jev ' + c.fail + ', so through the lead' } : { choice: c.choice, p: Number(c.p.toFixed(2)), why: criteria[c.choice] }
    }
    const viaLead = (route.choice === 'lead' || route.choice === 'unsure') && leadM
    let held = false, autoTask = null, noted = null
    if (viaLead) deliverToLead(leadM, ('<team-message from="' + myName + '" to="' + to + '"' + reqAttr + reAttr + '>' + text + reqNote + '</team-message> Pass it on unchanged with "team forward ' + to + ' --from ' + myName + '" (add a short note if needed), change it, or answer it yourself.'), false)
    else if (target.labels.role === 'lead' && myName !== 'lead' && myName !== 'you') held = deliverToLead(target, '<team-message from="' + myName + '"' + reqAttr + reAttr + '>' + text + reqNote + '</team-message>', !reportNow && !request && !answered && !FWD && isRoutineReport(text)) === 'held'
    else {
      // Work for a member at rest with nothing on the board: the board's gate would stop it from doing anything, so the message alone woke it to no effect.
      // The message becomes a task for it (todo; the gate hands it over at its first step, and the message names it). --no-task: just information.
      // A3: a member that already has a task in Doing gets the text in that task's notes (time, sender), so nothing it is told exists only in a message.
      const openFor = boardOf(teamId).tasks.filter((t) => t.owner === nameOf(target) && t.status !== 'done')
      const doingFor = openFor.find((t) => t.status === 'doing')
      if (!fyi && !answered && !noTask && target.labels['chatdeck.gate'] && doingFor) {
        const nt = appendTaskNote(teamId, doingFor.id, { from: myName, text })
        noted = nt ? nt.id : null
        if (noted) log(teamId, { kind: 'task', from: myName, to: nameOf(target), text: noted + ' notes: message from ' + myName + ' added', task: noted })
      } else if (!fyi && !answered && !noTask && target.labels['chatdeck.gate'] && !openFor.length) {
        const one = text.replace(/\s+/g, ' ').trim(), title = 'From ' + myName + ': ' + one.slice(0, 90) + (one.length > 90 ? '…' : '')
        autoTask = addTask(teamId, { title, notes: text.length > 90 ? text.slice(0, 1500) : '', owner: nameOf(target) }, myName)
        log(teamId, { kind: 'task', from: myName, to: nameOf(target), text: autoTask.id + ' added from a message to a member with nothing on the board: ' + title, task: autoTask.id })
      }
      if (!fyi) noteCause(teamId, nameOf(target), 'message', myName)   // an FYI starts no turn
      const sent = hc(['send', target.address, withFyis(target, '<team-message from="' + myName + '"' + reqAttr + reAttr + '>' + text + (autoTask ? '\n\n(' + autoTask.id + ' is on the board for you: take it with team task take ' + autoTask.id + '.)' : '') + (noted ? '\n\n(Added to the notes of ' + noted + ', your task in Doing: team task show ' + noted + '.)' : '') + reqNote + '</team-message>')])
      if (sent.code !== 0) { // not fail(): by now a request may be open, an answered one closed, and a task added; say exactly that
        const left = [autoTask ? autoTask.id + ' is on ' + nameOf(target) + "'s board" : '', request ? request.id + ' is open for it' : '', answered ? answered.id + ' was closed by this answer' : ''].filter(Boolean)
        process.stderr.write('team: refused: the message did NOT reach ' + nameOf(target) + ' (hc send failed: ' + (sent.stderr || sent.stdout || 'no output').trim().split('\n').pop().slice(0, 200) + ').' + (left.length ? ' What was already recorded: ' + left.join('; ') + '.' : '') + ' Send it again (check the member with team status).\n'); process.exit(1)
      }
    }
    log(teamId, { kind: 'msg', from: myName, to, text, route, ...(fyiNow ? { fyiNow: fyiNow.id } : {}), ...(held ? { held: true } : {}), ...(FWD ? { forwarded: FWD.from } : {}), ...(request ? { request: request.id } : {}), ...(answered ? { re: answered.id } : {}) })
    // Members can only work on a board task they have taken: say so when the recipient has none.
    let warn
    if (!viaLead && target.labels.role !== 'lead' && target.labels['chatdeck.gate'] && !autoTask) {
      const open = boardOf(teamId).tasks.filter((t) => t.owner === nameOf(target) && t.status !== 'done')
      if (!open.length) warn = nameOf(target) + ' has no task on the board, so it cannot act on this beyond reading. If this is work, add it: team task add "<title>" --for ' + nameOf(target)
    }
    // A nudge toward short messages: long ones cost tokens to write and again to read.
    const own = FWD ? 0 : argv.join(' ').length
    const tip = own > 1200 ? 'That message was ' + own + ' characters. Next time put the details in a file and send its path, with the result in 1-3 lines.' : undefined
    // Taught where it's needed: a message that names an open request without --re leaves it open.
    const named = !re && !answered && !request ? requestsOf(teamId).find((x) => x.status === 'open' && new RegExp('\\b' + x.id + '\\b', 'i').test(text)) : null
    const reTip = named ? 'If this answers ' + named.id + ' (' + named.from + ' asked ' + named.to + '), send it with --re ' + named.id + ' so the request closes: team requests --close ' + named.id + ' closes it now.' : undefined
    out({ sent: held ? 'held' : viaLead ? 'through lead' : 'direct', ...(held ? { note: HELD_NOTE } : {}), ...(fyiNow ? { note: 'Sent now, not held as an FYI: ' + nameOf(target) + ' is at rest with ' + fyiNow.id + ' in Doing, so it may be waiting for this.' } : {}), route, ...(FWD ? { forwarded: FWD.from } : {}), ...(tip ? { tip } : {}), ...(request ? { request: request.id, note: nameOf(target) + ' is asked to answer with --re ' + request.id } : {}), ...(answered ? { answered: answered.id } : {}), ...(warn ? { warning: warn } : {}), ...(autoTask ? { task: autoTask.id, taskNote: nameOf(target) + ' had nothing on the board, so the message is also ' + autoTask.id + ' for it (todo; the board hands it over at its first step). Use --no-task for information that is not work.' } : {}), ...(reTip ? { reTip } : {}) })
    return
  }
  // Bring ended members back, each into its own conversation, attached to the (live or resumed) lead.
  if (cmd === 'resume') {
    const dry = has('--dry')
    if (!dry) { try { ensureTools() } catch {} }   // tools are up before members start work again
    const reason = flag('--reason')
    // --old-lead: end a lead that was started fresh and bring back the previous lead's conversation instead.
    const oldLead = has('--old-lead')
    const info = teamInfo(teamId)
    if (!info) fail('resume needs --team <id> of an existing team')
    const only = argv.map((n) => n.toLowerCase())
    const liveMs = membersDetailed(teamId)
    const live = new Set(liveMs.map(nameOf))
    const { byName, stopped } = formerMembers(teamId)
    if (oldLead) {
      const cur = liveMs.find((m) => m.labels.role === 'lead')
      const prev = readLog(teamId).filter((e) => (e.kind === 'start' || e.kind === 'resume') && e.to === 'lead' && e.address && e.address !== (cur && cur.address)).pop()
      if (!prev) fail('there is no earlier lead to bring back')
      if (!dry && cur) { hc(['kill', cur.address]); for (let i = 0; i < 20 && (() => { const g = hcJson(['get', cur.address]); const x = g && (g.terminal || g); return x && x.state === 'live' })(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250) }
      live.delete('lead')
      byName.set('lead', prev)
    }
    const plan = [], skipped = []
    for (const [name, e] of byName) {
      if (only.length && !only.includes(name)) continue
      if (live.has(name)) continue
      // A member stopped with team stop is brought back only when it is named (a Herdr restart does not undo a stop).
      const wasStopped = stopped.has(name)
      if (wasStopped && !only.length) continue
      if (e.life === 'short' && !only.length) continue
      const rec = endedOf(teamId)[name] || {}
      const g = hcJson(['get', e.address]); const term = g && (g.terminal || g); const L = labelsOf(term)
      // The ended record (taken before the kill) wins over what Herdr still says about the old terminal.
      const sid = (wasStopped && rec.session) || sessionOf(e.address, L) || rec.session
      const wtp = worktreesOf(teamId)[name]
      const cwd = (wasStopped && rec.cwd && existsSync(rec.cwd) ? rec.cwd : null) || (wtp && existsSync(wtp.path) ? wtp.path : null) || (term && term.cwd) || info.cwd
      // The conversation is gone (B4): a member with a task in Doing starts a new one in its own worktree, with the resume brief.
      if (!sid) {
        const tk = boardOf(teamId).tasks.find((x) => x.owner === name && x.status === 'doing')
        if (!tk || !cwd) { skipped.push({ name, why: 'no saved conversation' + (tk ? '' : ' and no task in Doing to rebuild it from') }); continue }
        plan.push({ name, wasStopped, fresh: tk, role: L.role || rec.role || e.role, life: L.life || rec.life || e.life, model: L['chatdeck.model'] || rec.model || e.model, effort: L['chatdeck.effort'] || rec.effort || e.effort, picked: L['chatdeck.picked'] || rec.picked, task: tk.title, sid: null, cwd })
        continue
      }
      plan.push({ name, wasStopped, role: L.role || rec.role || e.role, life: L.life || rec.life || e.life, model: L['chatdeck.model'] || rec.model || e.model, effort: L['chatdeck.effort'] || rec.effort || e.effort, picked: L['chatdeck.picked'] || rec.picked, task: L['chatdeck.task'] || rec.task || e.text, sid, cwd })
    }
    for (const n of only) if (!byName.has(n) && !live.has(n) && !skipped.some((x) => x.name === n)) skipped.push({ name: n, why: 'the team never started a member with this name' })
    if (dry) { out({ would: plan.map((p) => ({ name: p.name, role: p.role, model: p.model, effort: p.effort, session: p.sid, cwd: p.cwd })), skipped }); return }
    if (!plan.length) { out({ resumed: [], skipped, note: 'nobody to resume' }); return }
    plan.sort((a, b) => (b.role === 'lead') - (a.role === 'lead'))
    const leadNow = oldLead ? null : liveMs.find((m) => m.labels.role === 'lead')
    let lead = leadNow ? leadNow.address : null
    const workers = plan.filter((p) => p.role !== 'lead').map((p) => p.name)
    const resumed = []
    // Members resumed together all start builds at once, which can exhaust memory. After each one: wait CHATDECK_RESUME_GAP_S (20),
    // then until the load and memory recover for up to CHATDECK_RESUME_MAX_WAIT_S (40) more, all within CHATDECK_RESUME_BUDGET_S
    // (200, under the 300 s the Resume button allows). CHATDECK_RESUME_GAP_S=0 turns the stagger off.
    const gapS = Number(process.env.CHATDECK_RESUME_GAP_S ?? 20), maxWaitS = Number(process.env.CHATDECK_RESUME_MAX_WAIT_S ?? 40), budgetS = Number(process.env.CHATDECK_RESUME_BUDGET_S ?? 200)
    let spentS = 0
    const napS = (s) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.round(s * 1000)); spentS += s }
    const memLevel = () => { if (process.platform !== 'darwin') return 100; const r = spawnSync('sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8' }); const n = parseInt(r.stdout, 10); return Number.isFinite(n) ? n : 100 }
    const settle = () => {
      if (!(gapS > 0) || spentS >= budgetS) return
      napS(Math.min(gapS, budgetS - spentS))
      for (let w = 0; w < maxWaitS && spentS < budgetS && (loadavg()[0] > 0.7 * cpus().length || memLevel() < 35); w += 3) napS(3)
    }
    for (const p of plan) {
      const isLead = p.role === 'lead'
      const note = p.wasStopped && !isLead && !reason
        ? 'You were stopped and are resumed now, in your own conversation and your own worktree' + (p.cwd ? ' (' + p.cwd + ')' : '') + '. Look at "team task show" for your task and at "git status" / "git log" in your worktree, then carry on where you left off. Your lead is ' + (lead || 'not running yet') + '.'
        : reason === 'plugins'
        ? 'Chatdeck restarted you in this same conversation to pick up updated plugins. Nothing else changed: carry on where you left off.'
        : isLead && reason !== 'kit'
        ? 'Herdr restarted and the team was resumed. You are the lead again' + (workers.length ? '; these members are back in their own conversations: ' + workers.join(', ') : '') + '. Check where each one stands with "team ls" and carry on with the plan. The members were told to hold off on builds, tests, installs and containers until you hand them work: assign the heavy jobs one at a time.'
        : reason === 'kit'
          ? 'Chatdeck restarted you in this same conversation with a different tool kit (' + (kitsOf(teamId)[p.name] || 'all') + '). Carry on where you left off. If you need a tool you no longer have, ask the lead with team report.'
          : reason === 'gate'
          ? 'Chatdeck restarted you in this same conversation so the team\'s task-board rule applies to you. From now on you can only work on a board task you have taken: "team task take <id>" for one assigned to you, or "team task next" for the next open one. Without one you can still read and use team commands; ask the lead for a task with team report. Your lead is ' + (lead || 'not running') + '. If you were in the middle of something, make sure it is your task on the board, then carry on.'
          : 'Herdr restarted and you were resumed in this conversation. Your lead is now ' + (lead || 'not running yet') + '. You may keep doing light work (reading, editing), but do NOT start builds, test suites, installs or containers yet: every member was restarted at the same time and the machine can run out of memory. Report with "team report" and wait for your lead to hand you the heavy work. ' + LONG_NOTE
      let prompt = note
      if (p.fresh) {   // a new conversation: the usual first message, then the brief built from the task and the worktree
        const brief = resumeBrief(teamId, p.fresh, { cwd: p.cwd, member: p.name })
        const wtr = worktreesOf(teamId)[p.name]
        prompt = workerPrompt(teamId, info, p.name, p.role, p.fresh.title + specLine(p.fresh), lead || info.lead, { boardTask: p.fresh, ...(wtr ? { worktree: wtr } : {}) }) + '\n\nYour earlier conversation could not be found, so this is a new one. Everything below is where ' + p.fresh.id + ' stands; carry on from it.\n\n' + brief.text
      }
      const s = spawnClaude({ id: teamId, name: p.name, role: p.role, life: isLead ? undefined : p.life, model: p.model, effort: p.effort, prompt, cwd: p.cwd, outlive: true, parent: isLead ? undefined : lead || undefined, picked: p.picked, resume: p.sid || undefined, task: isLead ? undefined : p.task })
      if (!s.ok) { skipped.push({ name: p.name, why: s.raw.stderr.trim().slice(0, 200) }); continue }
      if (isLead) { lead = s.address; info.lead = s.address; writeFileSync(join(dirOf(teamId), 'team.json'), JSON.stringify(info, null, 2)) }
      noteCause(teamId, p.name, 'resume', myName)
      log(teamId, { kind: 'resume', from: myName, to: p.name, address: s.address, role: p.role, life: p.life, model: p.model, effort: p.effort, text: 'resumed its conversation' })
      if (p.wasStopped) markResumed(teamId, p.name)
      resumed.push({ name: p.name, address: s.address })
      if (p !== plan[plan.length - 1]) settle()
    }
    // A lead that was already running hears who came back.
    ensureWatchdog(teamId)
    if (leadNow && resumed.length) hc(['send', leadNow.address, 'Resumed in their own conversations: ' + resumed.map((r) => r.name).join(', ') + '. They report to you; check where each one stands with "team ls".'])
    out({ resumed, skipped })
    return
  }
  // Restart members in their own conversations (to pick up new settings such as the task-board gate).
  // A working member is left alone unless --force: the watchdog reloads it once it's idle.
  // A member's tool kit: shown, or changed and the member restarted in its own conversation to take it up.
  // The MCP servers a member can be given (team tools <name> +mcp:<id>), from claude mcp list in the team's folder.
  if (cmd === 'mcp') {
    const info = teamInfo(teamId) || {}
    const servers = mcpServersOf(teamId, info.cwd, has('--refresh'))
    const kits = kitsOf(teamId)
    out(servers.map((s) => ({ id: s.id, name: s.name, kind: s.kind, status: s.status, members: Object.keys(kits).filter((n) => kits[n] === 'all' || kits[n].split('+').includes('mcp') || kits[n].split('+').includes('mcp:' + s.id)) })))
    return
  }
  if (cmd === 'tools') {
    const who = (argv.shift() || '').toLowerCase()
    const kits = kitsOf(teamId)
    if (!who) { out(Object.fromEntries(rosterOf().map((m) => [nameOf(m), kits[nameOf(m)] || 'all']))); return }
    const m = findMember(who)
    const current = kits[who] || 'all'
    const spec = argv.join(' ').trim()
    const servers = () => mcpServersOf(teamId, info.cwd, false)
    if (!spec) { const plan = kitPlan(current, info.cwd, servers); out({ name: who, kit: current, tools: current === 'all' ? 'every tool' : plan.args[1], mcp: current === 'all' || current.split('+').includes('mcp') ? 'every server' : (current.split('+').filter((p) => p.startsWith('mcp:')).map((p) => p.slice(4)).join(', ') || 'none') }); return }
    const kit = spec === 'all' ? 'all' : parseKit(spec, current, servers)
    if (kit === current) { out({ name: who, kit, changed: false }); return }
    setKit(teamId, who, kit)
    log(teamId, { kind: 'tools', from: myName, to: who, text: current + ' → ' + kit })
    let reloaded = null
    if (m) { const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs'), 'reload', who, '--reason', 'kit', '--team', teamId], { encoding: 'utf8', env: process.env }); try { reloaded = JSON.parse(r.stdout) } catch { reloaded = { error: (r.stderr || r.stdout || '').trim().slice(0, 300) } } }
    out({ name: who, kit, was: current, reloaded: m ? reloaded : 'not running: takes effect when it is resumed' })
    return
  }
  if (cmd === 'reload') {
    const force = has('--force'), reason = flag('--reason') || 'gate'
    const names = argv.length ? argv.map((n) => n.toLowerCase()) : rosterOf().filter((m) => m.labels.role !== 'lead' && !m.labels['chatdeck.gate']).map(nameOf)
    const done = [], skipped = []
    for (const n of names) {
      const m = findMember(n)
      if (!m) { skipped.push({ name: n, why: 'not running' }); continue }
      if (m.labels.role === 'lead' && reason === 'gate') { skipped.push({ name: n, why: 'the lead has no gate' }); continue }
      if (m.status === 'working' && !force) { skipped.push({ name: n, why: 'working: reloads once idle' }); continue }
      if (m.status === 'blocked') { skipped.push({ name: n, why: 'waiting on a prompt' }); continue }
      hc(['kill', m.address])
      for (let i = 0; i < 40 && (() => { const g = hcJson(['get', m.address]); const x = g && (g.terminal || g); return x && x.state === 'live' })(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
      done.push(n)
    }
    let resumed = null
    if (done.length) { const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs'), 'resume', ...done, '--reason', reason, '--team', teamId], { encoding: 'utf8', env: process.env }); try { resumed = JSON.parse(r.stdout) } catch { resumed = { error: (r.stderr || r.stdout || '').trim().slice(0, 300) } } }
    // The watchdog too, when it still runs older code (after an update, a reload is how the person takes it).
    ensureWatchdog(teamId)
    out({ reloaded: done, skipped, resumed })
    return
  }
  if (cmd === 'context') {
    const who = (argv.shift() || '').toLowerCase()
    if (!who) fail('context needs a member name, e.g. team context engine --since T8')
    let since = flag('--since'), until = null
    const last = Number(flag('--last') || 40), max = Number(flag('--max') || 12000)
    // --since T8: from when the task was taken until it was done (or now).
    if (since && /^t\d+$/i.test(since)) {
      const t = boardOf(teamId).tasks.find((x) => x.id === since.toUpperCase())
      if (!t) fail('no task ' + since)
      const h = t.history || []
      since = (h.find((x) => /^taken|^added/.test(x.what)) || {}).t || t.created
      if (t.status === 'done') until = (h.filter((x) => /^done/.test(x.what)).pop() || {}).t || null
    }
    const r = conversationExcerpt(teamId, who, { since, until, last, max })
    out(who + "'s conversation" + (since ? ' since ' + since.slice(0, 16).replace('T', ' ') + (until ? ' until ' + until.slice(0, 16).replace('T', ' ') : '') : ', last ' + r.shown + ' steps') + ' (' + r.shown + ' of ' + r.steps + ' steps):\n' + r.text)
    return
  }
  // A result in Review (a short helper's task done): accept takes it (a short helper then ends); reject sends the
  // task back to whoever did it, with what to fix. The lead or the person decides; the watchdog accepts (--auto)
  // when the lead hasn't answered for a while.
  if (cmd === 'accept' || cmd === 'reject') {
    const auto = has('--auto')
    const by = auto ? 'watchdog' : myName
    if (!auto && labelsOf(myTerm).team && labelsOf(myTerm).role !== 'lead') fail('only the lead accepts or rejects a result')
    const key = (argv.shift() || '').trim()
    if (!key) fail(cmd + ' needs a task id: team ' + cmd + ' T7' + (cmd === 'reject' ? ' "<what to fix>"' : ''))
    const tasks = boardOf(teamId).tasks
    const t = tasks.find((x) => x.id.toLowerCase() === key.toLowerCase()) || tasks.filter((x) => x.owner === key.toLowerCase() && x.status === 'review').pop()
    if (!t) fail('no task ' + key + ' (give a task id, or a member with a result in Review: team board)')
    const m = t.owner ? findMember(t.owner) : null
    const isShort = !!m && m.labels.life === 'short'
    if (cmd === 'accept') {
      // A short helper whose task was already done (before this version) can be accepted too, just to end it.
      if (t.status !== 'review' && !(t.status === 'done' && isShort)) fail(t.id + ' is ' + t.status + ', not in Review')
      if (t.status === 'review') changeTask(teamId, t.id, { status: 'done', stage: 'done', ...(() => { const p = gitPosition((t.owner && workdirOf(teamId, t.owner)) || null, t); return p.commits || p.branch ? { branch: p.branch, base: p.base, commits: p.commits } : {} })() }, by, auto ? 'accepted by the watchdog (no answer from the lead)' : 'accepted')
      log(teamId, { kind: 'task', from: by, to: t.owner || 'board', text: t.id + ' accepted' + (auto ? ' (no answer from the lead)' : '') + ': ' + shortTitle(t.title), task: t.id })
      let stopped
      if (isShort) { const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs'), 'stop', nameOf(m), '--team', teamId], { encoding: 'utf8', env: process.env }); if (r.status === 0) stopped = nameOf(m) }
      out({ accepted: t.id, ...(stopped ? { stopped } : {}) })
      return
    }
    const why = argv.join(' ').trim()
    if (!why) fail('reject needs what to fix: team reject ' + t.id + ' "<what to fix>"')
    if (t.status !== 'review') fail(t.id + ' is ' + t.status + ', not in Review')
    if (!m) fail((t.owner || 'nobody') + ' is not running, so nobody can fix ' + t.id + ' in place: team task assign ' + t.id + ' <member> and team task move ' + t.id + ' todo')
    changeTask(teamId, t.id, { status: 'doing', reviewAt: undefined }, by, 'sent back: ' + why.slice(0, 200))
    noteCause(teamId, nameOf(m), 'message', by)
    const r = hc(['send', m.address, '<team-message from="' + by + '">' + t.id + ' sent back for another pass: ' + why + '\nIt is in your Doing again. Fix it, then team task done ' + t.id + ' "<result>".</team-message>'])
    log(teamId, { kind: 'task', from: by, to: nameOf(m), text: t.id + ' sent back: ' + why, task: t.id })
    out({ rejected: t.id, to: nameOf(m), delivered: r.code === 0 })
    return
  }
  // B10: a lead keep: this member is never a close candidate while it holds. team keep <member> "<why>" [--until T<n>|2h|<time>]; keep list; keep drop <member>.
  if (cmd === 'keep') {
    if (!isLead() && !byPersonCall) fail('a keep is the lead\'s (or the person\'s) call: ask the lead')
    const sub = argv[0]
    if (!sub || sub === 'list') { const all = keepsOf(teamId), tasks = boardOf(teamId).tasks; out(Object.entries(all).map(([n, k]) => ({ member: n, why: k.why, until: k.until, holds: keepHolds(k, tasks) }))); return }
    if (sub === 'drop') { const n = (argv[1] || '').toLowerCase(); if (!n) fail('team keep drop <member>'); out({ dropped: n, was: dropKeep(teamId, n) }); return }
    const n = (argv.shift() || '').toLowerCase(), until = flag('--until'), why = argv.filter((x) => !x.startsWith('--')).join(' ').trim()
    if (!n) fail('team keep <member> "<why>" [--until T<n>|2h|<time>]')
    if (!findMember(n) && !formerMembers(teamId).byName.has(n)) fail('no member named ' + n)
    let k; try { k = addKeep(teamId, n, why, until, myName) } catch (e) { fail(e.message) }
    log(teamId, { kind: 'keep', from: myName, to: n, text: 'keeps ' + n + (why ? ': ' + why : '') + (until ? ' (until ' + until + ')' : '') })
    out({ kept: n, ...k, note: 'Never a close candidate while this holds. Drop it: team keep drop ' + n }); return
  }
  if (cmd === 'stop') {
    const stopReason = flag('--reason')   // e.g. 'idle close': kept in the ended record and the log
    const argv0Name = (argv[0] || '').toLowerCase()
    const m = findMember(argv.shift() || '')
    if (!m) fail(endedHint(teamId, argv0Name, formerMembers(teamId).byName) || 'no such member')
    // The record first (B3): after the kill the labels and the conversation can no longer be read from Herdr.
    const endedRec = recordEnded(teamId, nameOf(m), endedRecordOf(teamId, m, 'team stop by ' + myName + (stopReason ? ' (' + stopReason + ')' : '')))
    // B2: uncommitted work is snapshotted before the terminal goes (never touches the branch, the index or the stash).
    const owned = boardOf(teamId).tasks.find((t) => t.owner === nameOf(m) && t.status === 'doing') || boardOf(teamId).tasks.find((t) => t.owner === nameOf(m) && t.status !== 'done')
    const snap = endedRec.cwd ? WIP.snapshot(endedRec.cwd, { team: teamId, task: owned ? owned.id : '_' + nameOf(m), why: 'team stop', member: nameOf(m) }) : { skipped: 'no folder' }
    if (snap.sha) recordEnded(teamId, nameOf(m), { ...endedRec, snapshot: { task: owned ? owned.id : '_' + nameOf(m), n: snap.n, sha: snap.sha } })
    hc(['kill', m.address])
    log(teamId, { kind: 'stop', from: myName, to: nameOf(m), text: (stopReason ? 'closed (' + stopReason + '): kept as ended' : 'stopped: kept as ended') + (endedRec.session ? ' (resume: team resume ' + nameOf(m) + ')' : ' (no conversation id found)') })
    // Requests it asked or owed close with it: nobody is left to answer or to read the answer.
    const closed = requestsOf(teamId).filter((x) => x.status === 'open' && (x.from === nameOf(m) || x.to === nameOf(m))).map((x) => closeRequest(teamId, x.id, { status: 'closed', by: myName, why: nameOf(m) + ' was stopped' }).id)
    const wt = worktreesOf(teamId)[nameOf(m)]
    out({ stopped: nameOf(m), ...(snap.sha ? { snapshot: 'uncommitted work saved as snapshot #' + snap.n + ' (team task wip ' + (owned ? owned.id : '') + ')' } : {}), ...(closed.length ? { closedRequests: closed } : {}), ...(wt ? { worktree: wt.path + ' is kept (team worktrees --remove ' + nameOf(m) + ' once its work is pushed)' } : {}) })
    return
  }
  // "running": a working member that has been in one tool call for a minute or more; messages reach it only once that ends.
  if (cmd === 'ls') {
    const openReqs = requestsOf(teamId).filter((x) => x.status === 'open')
    const tasks = boardOf(teamId).tasks
    out(rosterOf().map((m) => {
      const n = nameOf(m)
      const waitingOn = openReqs.filter((x) => x.from === n).map((x) => x.id + ' from ' + x.to)
      const owes = openReqs.filter((x) => x.to === n).map((x) => x.id + ' to ' + x.from)
      const doing = tasks.filter((x) => x.owner === n && x.status === 'doing').map((x) => x.id + ' ' + shortTitle(x.title, 60))
      const r = m.status === 'working' ? runningOf(m.address) : null
      const long = r && r.secs >= 60 ? r.tool + ': ' + r.what + ' (' + (r.secs >= 3600 ? Math.floor(r.secs / 3600) + 'h ' : '') + Math.floor((r.secs % 3600) / 60) + 'm)' : undefined
      return { name: n, kit: kitsOf(teamId)[n] || 'all', address: m.address, status: m.status, running: long, role: m.labels.role, life: m.labels.life, model: m.labels['chatdeck.model'], effort: m.labels['chatdeck.effort'], doing: doing.length ? doing : undefined, waitingOn: waitingOn.length ? waitingOn : undefined, owes: owes.length ? owes : undefined, startedFor: m.labels['chatdeck.task'] ? shortTitle(m.labels['chatdeck.task'], 100) : undefined }
    }))
    return
  }
  if (cmd === 'log') { const asJson = has('--json'); const L = has('--all') ? readLogSince(dirOf(teamId), '0000-01-01T00:00:00Z') : readLog(teamId); if (asJson) out(L); else out(L.map((e) => e.t.slice(11, 16) + '  ' + e.from + ' → ' + e.to + '  ' + (e.kind !== 'msg' ? '[' + e.kind + '] ' : '') + (e.text || '') + (e.route && e.route.choice !== 'direct' ? '  (Jev: ' + e.route.choice + ')' : '')).join('\n')); return }
  if (cmd === 'digest') {
    const since = flag('--since') || new Date(Date.now() - 3600000).toISOString()
    const writeIt = has('--write')
    const L = readLogSince(dirOf(teamId), since).filter((e) => e.t >= since)
    const needs = rosterOf().filter((m) => m.status === 'blocked').map((m) => ({ who: nameOf(m), text: 'needs you (blocked on a question or permission).' }))
    for (const e of L) if (e.to === 'you') needs.push({ who: e.from, text: e.text })
    const done = rosterOf().filter((m) => m.status === 'done').map((m) => ({ who: nameOf(m), text: 'finished: ' + (m.labels['chatdeck.task'] || 'its task') }))
    const prog = rosterOf().filter((m) => m.status === 'working').map((m) => ({ who: nameOf(m), text: 'is working on ' + (m.labels['chatdeck.task'] || 'its task') }))
    const msgs = L.filter((e) => e.kind === 'msg')
    const d = { team: teamId, name: info.name, since, at: now(), needs, done, prog,
      jev: 'routed ' + msgs.length + ' messages: ' + msgs.filter((e) => !e.route || e.route.choice === 'direct').length + ' direct, ' + msgs.filter((e) => e.route && e.route.choice !== 'direct').length + ' via lead',
      summary: argv.join(' ') || null }
    if (writeIt) writeFileSync(join(dirOf(teamId), 'digest.json'), JSON.stringify(d, null, 2))
    out(d)
    return
  }
  fail('unknown command ' + cmd + ' (see team help)')
}
main().catch((e) => fail(String(e && e.stack || e)))
