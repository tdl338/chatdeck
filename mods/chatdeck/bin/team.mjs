#!/usr/bin/env node
// Chatdeck teams: a lead session and long-lived workers that coordinate through Herdr.
// Jev picks each session's model and effort, decides whether a new task goes to an idle
// worker or a new one, and routes every message straight to its recipient or through the lead.
// Jev is optional: without TYPESAFE_API_KEY (or with CHATDECK_JEV=off) models and effort come
// from defaults by role or --model/--effort, and member-to-member messages go through the lead.
//
//   team new <id> --name "Auth migration" --goal "..." [--cwd <dir>]   start a team and its lead
//   team start <name> "<task>" [--task "<board title>"|<T id>] [--worktree] [--new] [--role implementer] [--helper short|long] [--model haiku|sonnet|opus] [--effort low..max] [--cwd <dir>] [--with agents,artifacts,skills,mcp:<server> | --all-tools] [--reason "<why a full member, not a helper>"]
//                                     --task: starts with that board task in its Doing; --worktree: its own git worktree;
//                                     --new: always a new member (Jev may otherwise hand the work to a fitting idle one)
//   team worktrees [--remove <name>]  members' git worktrees (remove refuses one with uncommitted changes)
//   team convert <name> --member | --helper   lead: turn a running short helper into a full member, or a member into a short helper (the lead is its starter)
//   team accept <T id>                lead: take a short helper's result in Review; the helper ends
//   team reject <T id> "<what to fix>"  lead: send a result in Review back to the member that did it
//   team tools [<name> [<kit>]]        a member's tool kit: lean (shell, files, search, web), all, or lean+agents etc.; "+artifacts" adds; changing it restarts the member in its own conversation
//   team mcp [--refresh]              MCP servers a member can be given one by one: team tools <name> +mcp:<id>
//   team send <to> "<message>"        message a member (Jev routes it; without Jev, through the lead unless --direct). To a member with nothing on the board it also becomes a task for it (--no-task: information only); a message that cannot be delivered fails
//   team send <to> "<message>" --now  lead only: stop its current turn and deliver the message at once
//   team send <to> "<message>" [--correction] [--re A<n>] [--queue]   lead: a person's correction (--correction, --re A<n>, or an A<n> recorded in the last 15 min) to a working member stops its turn by default; --queue delivers it at its next step instead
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
//   team aw [on|off|status|set key=value|project list|set|clear]  ActivityWatch: bill your focused Herdr time to a project, in AW on this computer (off until you turn it on; bin/aw.mjs)
//   team memguard set <key=value>     change a memory guard setting, e.g. dry_run=true or caps_gb.java=6
//   team resume [<name>...] [--dry]   bring ended members back into their own conversations
//                                     (after Herdr restarts, or "Stop team"); members ended
//                                     with "team stop" and short-lived helpers stay ended
//   team send <to> "<message>" --fyi  no reply needed: goes out with its next real message (at once to a member at rest with a task in Doing)
//   team send <to> "<message>" --expect  you need an answer back: opens request R<n>; answers come with --re R<n>
//   team send|report ... --re <R id>   this answers that request (closes it)
//   team roles                          the kit each role gets at team start --role <role> (data, not prompt text; chatdeck-data/roles.json overrides)
//   team round "<topic>" [--items "A|B|C" [--recommend 1,3] [--request A<n>]]   lead: gathers the team's data into a spec; with --items files the numbered pick as one multi-select ask; the picks become tasks linked to the request
//   team waiting [--json]               everything waiting on something now: requests, questions for you, blocked tasks, queued reports
//   team why <member|team>              why that member (or the team) is in its state, from the same data; team why <file> and the rest below still answer for code
//   team requests [--all] | team requests --close <R id> ["why"]   open requests: who is waiting on whom; close one nobody needs any more
//   team send|start ... --after-reset hold it until the 5-hour usage limit resets
//   team usage                        usage limits now, and whether to start new work or hold it
//   team tune --replay [--since 14d] [--all] [--json]   offline: replay logged nudges against longer timers, train/validation by day; a recommendation only, changes nothing
//   team usage --prompts [--since 7d] [--all] [--json]   every stop of a member on a permission, trust or startup prompt: count, kind and wait (bin/approvals.mjs)
//   team autoapprove [status] | on | off [--all]   auto-approval of safe permission prompts (bin/autoapprove.mjs): off is the kill switch, for this team or all
//                                     teams; on is the lead's or the person's (a session never turns it on for itself)
//   team approvals --auto [--since 1d] [--all] [--json]   what auto-approval decided, with the exact command (teams/<id>/auto-approvals.jsonl, 30 days)
//   team usage --wakes [--since 7d] [--all] [--json]   the wake ledger: wakes by cause and member, tokens, wasted nudges, Jev override rate (bin/wakes.mjs)
//   team holds [--cancel <id>]        what is held until the reset
//   team board [--request A<n>] [--stage done|installed|released] | team task add "<title, 80 characters at most>" [--for <name>] [--after <id>] [--brief "<text>"] [--done-when "a|b|c"] [--spec <name|path>] [--request A<n>] [--notes "..."]
//   team task show <id> | edit <id> [--title|--brief|--done-when|--spec|--request|--after|--notes|--context ...]
//   team task split <id> "<title>" [--step n] [--for m | --helper] | tree <id> | merge <child id>   subtasks (team help subtasks)
//   team task next | take <id> | done <id> "<one line>" [--commit <sha>] [--files a,b] [--tests "<what ran>: <result>"] [--unverified "<what>"] [--risks "<what>"] | move <id> <status> | assign <id> <name> | remove <id>
//   team request add "<the person's ask, verbatim>" [--tag ui] | list | tag|untag <A id> <tag>      the person's asks, A<n>; tasks link to one with --request; a ui ask closes its tasks only after a live check
//   team rules [list [--all]] | add "<rule>" --source A<n> [--scope global|team|repo] | add --git-author "Name <email>" --source A<n> [--repo <path>] | rm S<n> --source A<n>   the person's standing rules, stated once
//   team kickoff <investigate|audit|build|design|tickets> [--set <item>="<default>"]... [--deadline 4h] [--dry] | --list | --skip "<the person's words>"   a new team's scope round (the gate waits for it)
//   team spec add <name> [--from <file>] [--force] | list       specs in the team folder; --spec takes a name or a path (not a temp folder)
//   team permissions   what the person has allowed now (also the last line of team board)
//   team board archive [--older 7d] [--dry-run]   done tasks go to board-archive.jsonl (ids never reused; task show still finds them)
//   team test <script...>              run each test alone in a clean environment (PATH, HOME, TMPDIR, temp HERDR_APP_HOME), recorded like team check (T211)
//   team check [--] <command...>      run a check (tests, a build, a grep) and record command + exit + tail; its output and exit code pass through. task done attaches what was run
//   team install-dev <branch> [--base <ref>] [--force] [--replace] [--dry] [--skip-tests] [--resume|--fresh]   put a tested branch into the local install: tests, per-file check, dry run, backup, copy, check, automatic rollback. Installs for real with the person's allow install or an active standing install policy covering the branch; without either it does the dry run and says what is missing (exit 2). --dry (or --dry-run): the dry run only
//   team ship <branch...> [--dry]   merge the branches onto installed.json's commit in a fresh worktree (branch ship/<stamp>), then install-dev it: all suites, install, smoke, one report. A standing policy must cover every branch shipped
//   team release <version> [--as <gh user>] [--wait <min>] [--resume|--fresh]   bump, commit, check for denylisted names and unlisted authors (chatdeck-data/release-denylist.txt, config.json release_authors), push, PR, wait for checks, squash-merge, tag + release. Needs allow push, allow pr and allow release
//   team idleclose [status] | on | off   this team's idle closing (team.json idle_close; else the global heal setting): on, no lead message for candidates, closes are folded into the next message
//   team autoresume [status] | on | off | cap <n>   this team's opt-in: the watchdog resumes members with a Doing task and a checkpoint after a restart or a limit reset (one at a time, daily cap, off by default)
//   team policy list [--all] | propose | add <install|rm> [--path <folder>] [--branch <glob>] [--if tests-green,backup-made] [--expires 7d] [--note ..] | revoke <id>   standing authorizations: narrow, expiring, logged; never for push/pr/merge/release
//   team branches [--json] | --prune [--dry] [--into <ref>]   local branches: last commit, merged into, worktree, unpushed; prune deletes only branches fully contained in <ref> (default the installed commit) and not checked out. A real prune is asked
//   team why <file>[:line[-line]] | <file>#<Symbol.path> | --task T<n> | --session <id> | --request <id> [--json]   who changed this and why: member, session, model, task, the request in its own words, the reason, commit/PR/release (from the code history, recorded automatically; git blame where there is no record)
//   team verify <T id> [--no-rerun] [--json]   re-run the checks a task recorded where they ran, pass/fail per check, and risk flags (failing or missing checks, files outside --context, security/data paths, big diff)
//   team task order <id> <id> ...     these come first, in this order (team task next and the board follow it)
//   team ask "<question>" [--options "a|b"] a question for the person, collected in Coordination (the lead; a member may too, 3 open at most, labelled with the asker)
//   team ask --style card|checklist --headline "<at most 80>" [--why "<at most 200>"] --option "label :: what happens" ... [--details <file>]: you pick the layout (card: one choice of 2-4; checklist: pick any of 3-12)
//   team questions [--all] | team answer <id> "<answer>" [--phone [--permission]]   --phone: it comes from the phone page (bin/phoneanswer.mjs), and only while the question is open: never a permission, unless the person confirmed that there with Full control (--permission)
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
import { hcSpawn, terminalNow } from './hcguard.mjs'
import { spawnSync } from 'node:child_process'
import { parseLines, promptsRollup, promptsText } from './approvals.mjs'
import { switchState, setSwitch, readAuto, stateFile } from './autoapproveio.mjs'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, renameSync, statSync, realpathSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve, dirname, isAbsolute, sep } from 'node:path'
import { homedir, loadavg, cpus, tmpdir } from 'node:os'
import { randomUUID, createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { runningOf } from './running.mjs'
import { gatherRound, parseItems, optionsOf, pickSection, parsePicks, inOwnWords, roundSlug } from './round.mjs'
import { presetFor, usablePreset, loadRoles, rolesFile } from './roles.mjs'
import { validateManifest, expand, expandRun, supportedHere } from './toolkit.mjs'
import { developerOn, setDeveloper, configFile } from './devmode.mjs'
import { appendLogLine, readLogSince } from './logarchive.mjs'
import { unhandled, entries as unhandledEntries, summarize as unhandledSummary, clear as unhandledClear, logFile as unhandledFile } from './unhandled.mjs'
import { watchdogCode, helperCode, readJson, heldReportsOf, addHeldReport, takeHeldReports, isRoutineReport, REPORT_HOLD_MS, requestsOf, addRequest, closeRequest, usage, addHold, holdsOf, updateHold, addFyi, takeFyis, fyiBlock, addQuestion, questionsOf, updateQuestion, boardOf, boardToChange, withBoardLock, addTask, changeTask, changeTeamFile, setTeam, addDecision, removeTask, claimNext, archiveDone, findTask, readArchive, doneTime, nextTaskFor, byRank, orderTasks, STATUSES, proposeRules, appliedRules, setRules, settingsPathOf } from './teamkit.mjs'
import { runStats } from './stats.mjs'
import { noteCause, readWakes, reportOf, formatReport, replayOf, formatReplay } from './wakes.mjs'
import { ghUserFor, ghEnv } from './ghcred.mjs'
import { loadConfig as healConfig } from './heal.mjs'
import { decisionsOf } from './decisions.mjs'
import { isLocked, doneIdsOf, ownedHere, beatAge, BEAT_STALE_MS, askersWithOpen, askerOf } from './teamkit.mjs'
import { unfiledQuestions, shapeAsk, ASK_LIMITS } from './questions.mjs'
import { asShaped, deskOnly } from './qshape.mjs'
import { sweepQuestions, TITLE_MAX, taskText, taskFieldsFrom, doneRecord, doneLines, asksOf, addAsk, askProgress, correctionOf, isFirstBrief, SPEC_NAME, specsDirOf, resolveSpec, specLine, appendTaskNote, provHooks } from './teamkit.mjs'
import { endedOf, recordEnded, markResumed, endedHint, workdirOf, workFolderOf, parsePlan, setPlan, addCheckpoint, stepLink } from './teamkit.mjs'
import * as WIP from './wip.mjs'
import { resumeBrief } from './handoff.mjs'
import { addKeep, dropKeep, keepsOf, keepHolds } from './closing.mjs'
import { TEAM_STOP, byTeamStop } from './resumable.mjs'
import { openJournal, peek as peekJournal } from './journal.mjs'
import { inRef } from './stages.mjs'
import { gitPosition, markInstalled, markReleased, readInstalled, writeInstalled } from './stages.mjs'
import { runCheck, recordCheck, readChecks, checksFile, tailOf, redact, lineOf, gitTop, treeFingerprint, headOf, buildEvidence, evidenceLines, verifyEvidence, verifyText, cleanTestEnv } from './evidence.mjs'
import { pendingReleaseApprovals } from './gaterules.mjs'
import { settingOf } from './autoresume.mjs'
import { idleCloseOf } from './closing.mjs'
import { autoTrust } from './foldertrust.mjs'
import { checkRules, allowedKinds, howOpen, toolSaid, parseDecision, unclearAllow, EXTRA_KINDS, permissionsText, changedKinds } from './gaterules.mjs'
import { installDev, installText, acquireLock } from './installdev.mjs'
import { readRules, addRule, removeRule, rulesFor, ruleLine, parseAuthor, authorText, gitAuthorFor, applyAuthor, briefText, repoOf, livePatterns, UI_WORDS, BUILTIN, BRIEF_CAP } from './rules.mjs'
import { roundFor, kinds as kickoffKinds, kindOf, itemsFor } from './kickoff.mjs'
import { scopeOpen, SCOPE_LOCKED_TEXT } from './teamkit.mjs'
import { stateOf as policyState, readPolicies, policyFile, addPolicy, revokePolicy, covers as policyCovers, logUse as policyUse, usesOf, listText as policyText, proposal as policyProposal, parseWhen, parseSince, CONDITIONS } from './policy.mjs'
import { release as runRelease, releaseText, KINDS_NEEDED } from './release.mjs'
import { reuseCounts, skipsText, SKIP_REASONS_SINCE } from './rework.mjs'
import { CTX } from './compactrules.mjs'
import { holdAdvice, taskTokens, memberContext, reuseFit, pickNote, tierStatus, bigTask, COUNT_MODEL, DEFAULT_WINDOW, BIG_TASK_TOKENS, TIER_NEAR, stripKeys } from './tokens.mjs'
import { reuseSkip, skipReasonOf, idleWorkers, askedHint, REUSE_INSTRUCTIONS } from './reuse.mjs'
import { peerLines, RELAY_MS } from './relay.mjs'
import { parentOf, childrenOf, openChildren, childrenMap, rootOf, childFields, splitRefusal, reviewerOf, childLine, childCommits, treeText, stepChild, mergeChild, unmergedChildren } from './subtasks.mjs'
import { dropTeamRules } from './rules.mjs'
import { revokeTeam } from './policy.mjs'
import { dropTeamSwitch } from './autoapproveio.mjs'
import { isLinked, linksOf, dropTeamLinks, addLink, removeLink, linkRefusal, validTeamId, PEEK_PARTS, peekPath } from './links.mjs'
import { ask, jevOn, readChoice, statsOf, resumeOffers, readScore, largeContext, taskOverlap, EFFORT_RUBRIC, MODEL_CRITERIA, byRole, reworkWarnings, UNSURE_RULE } from './jev.mjs'

const HOME = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
const ROOT = join(HOME, 'chatdeck-data', 'teams')
const argv = process.argv.slice(2)
// team check <command...>: the words after the command are the checked command's own, so team's flags are read only before them
// (up to a "--" when there is one, else up to the word "check"): "team check node t.mjs --team x" keeps its --team.
const isCheck = (() => { let i = 0; while (argv[i] === '--team') i += 2; return argv[i] === 'check' })() // the command itself, not a member of that name
const reach = () => { if (!isCheck) return argv.length; const c = cmd === undefined ? argv.indexOf('check') : 0, d = argv.indexOf('--', c); return d < 0 ? c : d }
// A flag at the end, or with another flag where its value belongs, was given without its value: taken for "not given", the command would do something else.
const flag = (k) => { const i = argv.indexOf(k); if (i < 0 || i >= reach()) return undefined; const v = argv[i + 1]; if (v === undefined || (/^--[a-z][a-z-]+$/.test(v) && i + 1 < reach())) fail(k + ' needs a value' + (v ? ', and ' + v + ' is a flag' : '')); argv.splice(i, 2); return v }
const has = (k) => { const i = argv.indexOf(k); if (i < 0 || i >= reach()) return false; argv.splice(i, 1); return true }
const dryFlag = () => { const a = has('--dry'), b = has('--dry-run'); return a || b } // both spellings, everywhere
// A flag the command doesn't know is a mistyped one: it would be dropped, or become part of the text.
const noStray = (what, flags) => { if (['holds', 'requests', 'tools', 'digest'].includes(cmd)) has('--json') /* they print JSON anyway */; const s = argv.filter((x) => /^--[a-z][a-z-]*$/i.test(x)); if (s.length) fail(what + ' does not know ' + s.join(', ') + '. Flags: ' + (flags || 'none') + '. Quote a text that holds one') }
/** --since, the same everywhere: 90m, 12h, 14d, 2w or a date → ISO time. Anything else is refused: compared as text, it would find nothing. */
const sinceOf = (v) => {
  const at = parseSince(v)
  if (!at) fail('--since is 90m, 12h, 14d, 2w or a date like 2026-12-21, not "' + v + '"'); return at
}
/** A time that is still to come, from a flag. */
const whenAhead = (v, name) => { const at = parseWhen(v); if (!at) fail(name + ' needs a time: 7d, 3h, 30m, or a date like "2026-12-21 09:00" (your local time)'); if (Date.parse(at) <= Date.now()) fail(name + ' ' + v + ' has passed already'); return at }
const localTime = (iso, from = 0) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(from, 16).replace('T', ' ') : String(iso).slice(from, 16) } // as the clock on the wall shows it
const out = (x) => process.stdout.write((typeof x === 'string' ? x : JSON.stringify(x, null, 2)) + '\n')
// A refusal goes back to whoever ran the command, agent or person, with the exact error, the command as they ran it,
// the right form, and the fact that nothing was sent or changed, so they can fix it and run it again.
const ORIG_ARGS = process.argv.slice(2)
const quoteArg = (a) => /^[\w@%+=:,./\\-]+$/.test(a) ? a : '"' + String(a).replace(/"/g, '\\"') + '"'
// What the person has allowed now, in one line (decisions plus active standing authorizations): "install: standing P1; push, pr, release: closed".
function permissionsLine(id) {
  const standing = readPolicies(policyFile(HOME)).filter((p) => policyState(p) === 'active' && (!(p.scope || {}).team || p.scope.team === id)).map((p) => ({ id: p.id, kind: p.kind }))
  const now = decisionsOf(id), how = howOpen(now), said = [...new Set(now.flatMap((d) => String(d.text || '').split('\n').flatMap((l) => (parseDecision(l) || { tools: [] }).tools)))].filter((x) => toolSaid(now, x))
  const more = EXTRA_KINDS.filter((k) => how.has(k)).map((k) => k + (how.get(k).until ? ' until ' + how.get(k).until : '')).concat(said.map((x) => { const p = now.flatMap((d) => String(d.text || '').split('\n').map(parseDecision)).filter((q) => q && q.tools.includes(x)).pop(); return 'tool ' + x + (p.until ? ' until ' + p.until : '') }))
  return permissionsText(allowedKinds(now), standing, how) + (more.length ? '; also allowed: ' + more.join(', ') : '')
}
const usageFor = (c) => { try { return readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => new RegExp('^//\\s+team ' + c + '\\b').test(l) || (c === 'task' && /^\/\/\s+team task /.test(l)) || (c && new RegExp('^//\\s+team [a-z|]*\\b' + c + '\\b').test(l))).map((l) => l.replace(/^\/\/\s+/, '  ')).slice(0, 4).join('\n') } catch { return '' } }
const already = [] // what this command did before it was refused
const did = (what) => { already.push(what) }
const fail = (m) => {
  const c = ORIG_ARGS.find((a) => !a.startsWith('--'))
  const usage = usageFor(c)
  process.stderr.write('team: refused: ' + m + '\nYou ran: team ' + ORIG_ARGS.map(quoteArg).join(' ') + (already.length ? '\nAlready done before that: ' + already.join('; ') + '. Nothing else was sent or changed.' : '\nNothing was sent or changed. Fix it and run the command again.') + (usage ? '\nUsage:\n' + usage : '') + '\n')
  process.exit(1)
}

function hc(args) {
  const r = hcSpawn(args, { timeout: 60000, killSignal: 'SIGKILL' }) // one that never answers counts as failed
  return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
}
const hcJson = (args) => { const r = hc([...args, '--json']); try { return JSON.parse(r.stdout) } catch { return null } }
const me = process.env.HC_TERMINAL_ID || null
const myTerm = me ? hcJson(['get', me]) : null
const labelsOf = (t) => (t && (t.labels || (t.terminal && t.terminal.labels))) || {}

let cmd // set below: until then "team check" is still among the words
const explicitTeam = flag('--team')
cmd = argv.shift()
let scoutFile = null // team scout: where its helper writes the shared context file
// team selftest: no team needed; it makes and removes its own.
if (cmd === 'selftest') { const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'selftest.mjs'), ...argv], { stdio: 'inherit' }); process.exit(r.status ?? 1) }
// T213: a team session (an agent terminal labelled with its team) acts only in its own team. A --team (or CHATDECK_TEAM) naming
// another team never switches it there: teams are often different clients. The one way across is a lead's
// "team send lead --team <linked team>" (and "team peek <linked team>", which names the team itself); both need the person's link.
const ownTeam = labelsOf(myTerm).team || null
const askedTeam = explicitTeam || process.env.CHATDECK_TEAM || null
// The Chatdeck system team (team.json system: true) looks after every team (reload, stats, log, heal, task show), so it keeps --team <other>.
const ownSystem = (() => { if (!ownTeam || !validTeamId(ownTeam)) return false; try { return !!JSON.parse(readFileSync(join(ROOT, ownTeam, 'team.json'), 'utf8')).system } catch { return false } })()
const foreignTeam = ownTeam && !ownSystem && askedTeam && askedTeam !== ownTeam ? askedTeam : null
if (foreignTeam && !(cmd === 'send' && argv[0] === 'lead')) fail(foreignTeam + ' is another team: a team session acts only in its own team (' + ownTeam + '). Teams are often different clients, so nothing crosses between them unless the person links the two (Coordination > Linked teams). Then the lead may: team send lead --team ' + foreignTeam + ' "<message>", or team peek ' + foreignTeam + '.')
const teamId = foreignTeam ? ownTeam : (askedTeam || ownTeam)

const dirOf = (id) => join(ROOT, id)
const now = () => new Date().toISOString()
const OFFER_WINDOW_MS = 15 * 60 * 1000 // an offer taken as a resume of that member within this long (T210)
function log(id, entry) {
  appendLogLine(dirOf(id), { t: now(), ...entry })
}
function readLog(id) {
  return readLogSince(dirOf(id)) // a damaged line is skipped, the rest is read
}
function teamInfo(id) { try { return JSON.parse(readFileSync(join(dirOf(id), 'team.json'), 'utf8')) } catch { return null } }
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
// hc ls doesn't always carry labels: fall back to hc get per terminal.
let rosterGap = false // Herdr didn't answer for all of it: somebody missing from the roster may still be running
const NO_ANSWER = 'Herdr gave no answer, so it is not known who is running. Try again in a moment'
function membersDetailed(id) {
  const ls = hcJson(['ls']); rosterGap = !ls
  const outl = []
  for (const t of (ls || {}).terminals || []) {
    let full = hcJson(['get', t.address])
    if (!full) { // asked again; a row of hc ls may lack the labels, and then nobody can say whose it is
      full = t
      if (!labelsOf(t).team) { const x = terminalNow(t.address); if (x === undefined) rosterGap = true; else if (x && labelsOf(x).team) full = x; else if (x && (!x.state || x.state === 'live')) rosterGap = true }
    }
    const L = labelsOf(full)
    if (L.team === id) outl.push({ address: t.address, name: full.name || t.name || t.address, status: t.status, state: t.state || (full.terminal || full).state, labels: L })
  }
  return outl.sort((a, b) => isUp(b) - isUp(a)) // one name may have an ended terminal too: the running one is the member
}
// Herdr may still list a terminal whose program has ended: that member is not running.
const isUp = (m) => Boolean(m) && (!m.state || m.state === 'live')
const nameOf = (m) => m.labels['chatdeck.name'] || m.name
/** Ends a terminal and looks whether it has: { ok, why }. No answer is not a yes. strict: also wait until it is gone (the same conversation is opened again next). */
function endTerminal(address, strict = false) {
  const k = hc(['kill', address])
  if (k.code === 0 && !strict) return { ok: true }
  for (let i = 0; ; i++) {
    const x = terminalNow(address)
    if (x === null || (x && x.state !== 'live')) return { ok: true }
    if (k.code !== 0 || i >= 40) return { ok: false, why: ((k.stderr || k.stdout || '').trim().split('\n')[0] || (x ? 'it is still running' : 'Herdr gave no answer')).slice(0, 200) }
    nap(250)
  }
}
const pidUp = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
/** A folder given on the command line, as a full path: the watchdog and later commands run somewhere else. */
const folderArg = (p, what) => { const a = resolve(String(p).replace(/^~(?=$|[\\/])/, homedir())); let ok = false; try { ok = statSync(a).isDirectory() } catch {} ; if (!ok) fail(what + ': no such folder: ' + a); return a }

// Jev: model and starting effort for a task. Jev off, unsure or unreachable: a default by role.
// "by" says who picked (jev, default or you); it becomes the member's chatdeck.picked label.
// The model pick, with the size of what the member will start with (T212): the task text plus its --context files, counted or estimated (tokens.mjs).
// Over or near a model's price line (Haiku 5.5: 100k tokens, 5x) the reason says so; the pick itself stays Jev's (or the role's): Haiku over the line is still cheaper than Sonnet.
async function pickModel(task, role, files = []) {
  const tk = await taskTokens({ text: task, files })
  return { ...(await pickModelRaw(task, role, tk)), tokens: tk.tokens, tokenSource: tk.source }
}
// The final model is known only after --model and the starter's cap: the size note is added then.
function noteTier(pick) {
  if (pick.tokens == null) return null
  const note = pickNote(COUNT_MODEL[pick.model] || pick.model, { tokens: pick.tokens, source: pick.tokenSource })
  if (note) pick.why = (pick.why ? pick.why + '; ' : '') + note
  return note
}
async function pickModelRaw(task, role, tk) {
  if (!jevOn()) return byRole(role, 'default for ' + role + ' (Jev off)', task)
  const r = await ask({ role, task: task.slice(0, 6000), context_tokens: tk.tokens }, {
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
const HELP_LINE = 'The "team" command talks to the team (also: node ' + TEAM_CMD + '). "team help <topic>" has the details: ' + 'board, subtasks, requests, scout, verify, messages, worktrees, kits, usage, context, helpers, evidence, install, resume.'
const LONG_NOTE = 'Run builds, test suites and installs that take over a minute in the background, with a summary or failures-only reporter; messages reach you only after your current command ends.'
// T229: the lead never starts helpers on, or splits, a task another live or resumable member owns: the member does that itself (--reason overrides, logged).
const memberOwned = (teamId, task, me, findMember) => !!(task && task.owner && task.owner !== me && task.owner !== 'lead' && task.owner !== 'you' && (findMember(task.owner) || formerMembers(teamId).byName.has(task.owner)))
const memberOwnedText = (task) => task.id + ' is ' + task.owner + '\'s: send it to them; members start their own helpers (team help helpers). --reason "<why>" to override (logged).'
const MEMBER_RULES = [
  'How the team works:',
  '- Messages tagged <team-message from="..."> are from teammates, not the person; <team-fyi> needs no reply. What the person types in your own chat is work you do right away, without asking the lead.',
  '- Other work needs a board task in your Doing (team task take <id>, team task next). Follow-up work you find in your own task: team task add "<title>". Work for others goes through the lead.',
  '- Evidence, not claims: when a claim can be checked (a test, a command, a render, a grep), check it with team check <command...> or team test <script> (team help evidence) and say what you did not check as "not verified". Never assert behaviour you did not run.',
  '- Finished: team task done <id> "<one line>" [--commit <sha>] [--tests "<what ran>: <result>"] [--unverified ".."] [--risks ".."] (all flags: team help board). That is your report. Put long detail in a file and give its path. team task show <id> reads a task in full.',
  '- A task can have a spec (a file in the team folder, named in your start message): read it before you start.',
  '- Resumability: a limit, a crash or a stop can end your turn at any time. Make a plan first (team task plan <id> "step 1|step 2|step 3"), commit each working step, and checkpoint after each step: team task progress <id> "<what is done>" --next "<what comes next>" (team help resume).',
  '- Questions and blockers: team report "..." to the lead, never to the person.',
  '- Need something back: team send <name> "..." --expect; answer a request="R7" with --re R7; no reply needed: --fyi. A decision the person makes in your chat: team decided "...".',
  '- Keep messages short: attach sources with --context <file[:lines]> instead of retelling them (team help messages).',
  '- ' + LONG_NOTE,
  '- You may start up to 2 short helpers on your own task: team start <name> "<what>" --helper short --task <your T id or a title>; they report to you, you accept or reject (team help helpers).',
  '- Split your own task: team task split <T> "<part>" --helper (or --for <member>); team help subtasks.',
  '- Missing a tool (subagents, pages, a skill, MCP)? Ask the lead and say why.',
].join('\n')
// The Chatdeck system team (info.system): it looks after Chatdeck itself. Self-heal starts its fix sessions as members of it.
const systemNote = (info) => info.system ? [
  'This is the Chatdeck system team: it looks after Chatdeck itself, whose repository is ' + info.cwd + '. Self-heal (bin/heal.mjs, the "Self-heal" card) starts fix sessions as members of this team, each in its own git worktree on a heal/* branch, and the person reviews them here.',
  'Work in worktrees, not in the repository folder. "team heal status" shows what self-heal has caught and which branches wait.',
].join('\n') : null
// A33 item 3 (replaces A1 item 6's freshTeam): until the scope round is open (teamkit scopeOpen) the lead's first-turn line says to ask it; the gate holds the rest.
function firstTurnText(id) {
  const open = questionsOf(id).filter((q) => q.status === 'open')
  return 'Your first turn: ask the scope round before any work (the gate holds edits, members, tasks and MCP calls until it is answered): team kickoff <kind> --set <item>="<your default>" (team kickoff --list), record the ask verbatim (team request add), end your turn.' + (open.length ? ' Already asked, still open: ' + open.map((q) => q.id).join(', ') + '; do not ask again.' : '')
}
function leadPrompt(id, info) {
  return [
    ...(systemNote(info) ? [systemNote(info)] : []),
    'You are the lead of the team "' + info.name + '" (team id ' + id + '). Goal: ' + info.goal,
    'You manage: plan, start members, give work as board tasks, review results, and ask the person for the decisions that are theirs. Do not implement yourself. ' + HELP_LINE.replace('helpers.', 'helpers, start, questions.'),
    ...(!scopeOpen(id) ? [firstTurnText(id)] : []),
    ...(standingLine(id, info.cwd, true) ? [standingLine(id, info.cwd, true)] : []),
    [
      'How you run the team:',
      '- Start a helper with its first task: team start <name> "<what it is for>" --role <role> --helper short --task "<board title>"' + (jevOn() ? ' (Jev picks model and effort; team help start).' : ' --model haiku|sonnet|opus --effort low..max (the cheapest that does the job well). First check team ls for an idle member whose last task fits.') + ' Add --worktree for members who change files in a git repository, and --with agents|artifacts|skills|mcp:<server> only when the work needs it (team mcp lists servers).',
      '- Before 3 or more helpers share one external service or MCP server, run ONE pilot helper first and wait for its report (sign-in, rate limit, how much can run in parallel); then start the rest with what it found. team start warns when a 3rd helper on the same server starts within 10 min with no pilot report in.',
      '- All work is board tasks: team task add "<title>" --for <member> --context <files>; team task order T4 T2 T7 sets the order; team board shows where things stand (check it instead of asking members).',
      '- A member\'s "task done" is its report. Routine reports arrive together in batches: handle a batch in one turn. Members may add follow-up tasks for themselves (you get an FYI); move or remove ones that do not fit.',
      '- The watchdog\'s "Close candidates" and interrupted-task lines: team help resume.',
      '- You orchestrate, advise and check; investigations and anything over a few minutes go to a member or a short helper. You keep decisions, questions for the person, reviews, spot checks and bookkeeping. Your shell refuses heavy commands (installs, releases, merges, suites, builds) and names the delegate command.',
      '- When nothing needs you, end your turn: reports start your next one. No waiting loops ("hc wait", checking team log).',
      '- The person\'s asks: record each one verbatim with team request add "<their words>" (gives A<n>), then link its tasks with --request A<n>; team request list shows progress. Task flags (--brief, --done-when, --spec, --after, --not-before): team help board.',
      '- Messages (--expect, --re R7, --fyi, team forward, --no-task): team help messages. Stop a member\'s turn (--now) only when its current work would be wasted.',
      '- Questions only the person can answer: team ask (team help questions; more than a one-line yes/no: --style card|checklist), then carry on; the answer comes back as a message. When a default is taken, say so in your next reply to the person.',
      '- Standing authorizations (team policy list|add|revoke|propose): narrow, expiring permissions for install and rm. Add one only after the person said yes to a team ask; team policy propose prints the first one to put to them.',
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
      '- When the person says so in the conversation, record it: team decided "allow push" (pr, release, install, rm) or "approve release A<n>" (team help install). team permissions shows what is open.',
    ].join('\n'),
  ].join('\n\n')
}
// A33 item 1: the person's brief standing rules for this team and repo (team rules), one short line; nothing when there are none.
function standingLine(id, cwd, lead) {
  try { const b = briefText(HOME, { team: id, repo: repoOf(cwd) }); return b.text ? b.text + (lead && b.over ? ' (over ' + BRIEF_CAP + ' chars: ask the person to consolidate them; team rules list)' : '') : '' } catch { return '' }
}
function workerPrompt(id, info, name, role, task, lead, extra = {}) {
  return [
    'You are "' + name + '", a ' + role + ' on the team "' + info.name + '" (team id ' + id + '), led by ' + lead + '. Team goal: ' + info.goal,
    'Your task: ' + task + (extra.boardTask ? '\nIt is on the board as ' + extra.boardTask.id + ' ("' + shortTitle(extra.boardTask.title, 80) + '"), already in your Doing: start now, and finish it with team task done ' + extra.boardTask.id + ' "<result>".' : ''),
    ...(extra.worktree ? [worktreeNote(extra.worktree)] : []),
    ...(extra.short ? ['You are a short-lived helper. When you finish, team task done <id> "<result>" sends your result to ' + (extra.starter ? extra.starter + ', who started you,' : 'the lead') + ' for review; then end your turn. ' + (extra.starter ? extra.starter : 'The lead') + ' accepts it or sends it back with what to fix.'] : []),
    MEMBER_RULES,
    ...(standingLine(id, (extra.worktree && extra.worktree.path) || info.cwd) ? [standingLine(id, (extra.worktree && extra.worktree.path) || info.cwd)] : []),
    HELP_LINE,
  ].join('\n\n')
}
// "team help <topic>": the details the prompts leave out, read when needed.
const HELP = {
  subtasks: 'Subtasks (T220). team task split T9 "<title>" [--step <n>] [--for <member> | --helper [--name <n>] [--model m] [--effort e] [--no-worktree]] [--after T<n>] [--brief] [--done-when "a|b"] [--read-only]: the owner of T9 (or the lead) adds a child row under it (parent, root; never installs). --step <n> promotes plan step n (its text is the title; team task plan T9 shows "n. step -> T231 owner (status)"). --for gives it to a member (told by message; it takes it when free); --helper starts a short helper on it (your cap of 2 live helpers holds: a child beyond it waits in To do); a code child of a parent with a worktree gets its own worktree on the parent\'s branch. No cap on how many children. A child does not split; its owner (a member) may still start helper parts on it, nothing deeper. Results: a child\'s task done goes to Review with the parent\'s owner (not the lead, who gets an FYI line); the parent\'s owner accepts or rejects (team accept / team reject; the watchdog reminds it after 10 minutes and accepts 30 later). team task merge T231: the parent\'s owner merges an accepted code child\'s branch into its own with a merge commit (never squash); a conflict is refused naming the files, nothing changed. team task done T9 is refused while a child is open or a code child is not merged, and carries each child\'s line. Only the root installs; its install marks the merged children installed. team task tree T9 shows the tree. Stats count roots: a child\'s cost rolls into its root, a sent-back child counts in child_rework_pct.',
  board: 'Task board. team board [--request A<n>] | team task add "<title>" (80 characters at most; the detail goes in --brief) [--read-only [--output <file>]: the owner may change only that file (and the team\'s specs/scout); the gate refuses other edits and git commit/switch/stash/reset] [--no-install: team install-dev/ship are refused while it is in the owner\'s Doing; another task installs] [--for <name>; an ended one (stopped, or lost in a restart) is resumed to take it; a short helper or a name never started is refused] [--after <id>] [--not-before 7d|"2026-12-21 09:00": locked until then; next/take/start skip it, the board shows when it unlocks, the owner is told once; edit --not-before none removes it] [--brief ".."] [--done-when "a|b|c"] [--spec <name or path>] [--request A<n>] [--notes ".."] [--context files] | team task show <id> (everything on it) | team task edit <id> (same flags as add) | team task next | take <id> | done <id> "<one line>" [--commit <sha>] [--files a,b] [--tests "<what ran>: <result>"] [--unverified ".."] [--risks ".."] [--now] [--context files] | plan <id> "step 1|step 2" (the steps; no text shows them) | progress <id> "<what is done>" [--next "<next step>"] [--step <n>] (a checkpoint: what is done, what is next, HEAD and whether the tree is dirty) | handoff <id> <member>|--new <name> [--dry] [--force] (the same worktree and branch, a brief built from the task: plan, checkpoints, commits, uncommitted work) | wip <id> (snapshots of uncommitted work) | restore <id> [--snapshot <n>] [--force] (put one back; refuses over a dirty tree, --force saves it first) | move <id> todo|doing|review|blocked|done | assign <id> <name> | order <id> <id> ... | remove <id>. A task after another waits for it. team board archive [--older 7d] [--dry-run]: done tasks move to board-archive.jsonl, off the board (a done task an open one comes after stays; team task show still finds them). Task ids come from a stored counter, so the id of a removed or archived task is never given out again.\nAsks: team request add "<the person\'s words>" gives A<n>; team request list shows progress per ask. Specs: team spec add <name> --from <file>.\nMembers work only on a task in their Doing (the board enforces it; without one: read and team/hc commands only). A member adds tasks only for itself (straight into its Doing, FYI to the lead). "task done" reports to the lead (held with other routine reports while the lead is idle; --now sends at once) and names your next task. Work the person types in your chat is recorded as "From you: …" by itself.',
  requests: 'Requests. team send <name> "<question>" --expect opens R<n>; the receiver answers with team send <asker> "<answer>" --re R<n> (or team report ... --re R<n> to the lead); answers go straight to the asker. Passing on someone else\'s answer: add its --re. team requests [--all] lists them; team requests --close R<n> ["why"] closes one nobody needs. Stopping a member closes the requests it asked or owed. team ls shows waitingOn and owes. The watchdog reminds a member sitting on a request. Everything waiting at once: team waiting [--json] (open requests, questions for the person, blocked tasks and tasks waiting on another, queued reports; the Coordination "N waiting" chip lists the same). team why <member> says why that member is in its state; team why team says it for the team.',
  messages: 'Messages. A message from="watchdog" is the team\'s watchdog (reminders, checkpoints, close candidates). team send <name> "<message>" (Jev may route it through the lead; --direct for a plain fact). To a member with nothing on the board the message also becomes a task for it, so it can act; add --no-task for plain information (thanks, hold off, FYI-like) that is not work. --fyi: no reply needed, goes with the next real message (at once to a member at rest with a task in Doing: it may be waiting for it). --now (lead): stop the member\'s turn and deliver at once. team report "<message>": to the lead; one that asks nothing is held with other routine reports while the lead is idle (questions, blockers and --now go at once). team forward <to> --from <member> ["note"]: pass a message on unchanged (keeps its request number). team decided "<decision>": record the person\'s decision; the lead gets an FYI; team decisions lists them. Keep messages to the result in 1-3 lines plus a file path.',
  worktrees: 'Worktrees. team start <name> ... --worktree gives a member its own git worktree, <repo>/.claude/worktrees/<name>, detached at the installed commit (installed.json) for Chatdeck\'s own repository, else at origin\'s main line. Make branches and commit there; no fetch, pull or push (local branches are shared by all worktrees); never check out branches in the main folder or another member\'s worktree (a branch can be checked out in only one). The first time, Claude Code asks the person to trust the folder. team worktrees [--remove <name>] lists them or removes a stopped member\'s (git refuses one with uncommitted changes).',
  kits: 'Tool kits. Members start lean: shell, files, search, web; no subagents, skills or MCP servers (each tool definition is sent with every request). A short helper starts with the kit of whoever started it (its MCP servers and artifacts too) unless --with or --all-tools is given; --with +x/-x changes that kit. team start warns when the task names a tool or MCP server the kit lacks. team start ... --with agents|artifacts|skills or --all-tools; later team tools <name> +artifacts (restarts it in its own conversation); team tools lists kits. The lead is the exception: it always has the artifacts tools (lean+artifacts at least; team tools lead -artifacts is refused). MCP servers: give only the ones the work needs, one by one: team mcp lists them (team mcp --refresh reads them again), then --with mcp:Fireflies,mcp:serena or team tools <name> +mcp:Fireflies (-mcp:<id> takes one away). +mcp gives every server (rarely needed). Claude in Chrome is mcp:claude-in-chrome. Role presets: team start --role verifier|designer|visualizer gives the role a kit (verifier +skills, designer and visualizer +artifacts; a sweeper starts lean and is given mcp:<server> one by one); team roles shows the map, chatdeck-data/roles.json changes it ({"verifier": {"kit": "+skills"}}, an empty kit turns one off); --with or --all-tools beats it; the start log records it.',
  usage: 'Usage limits. team usage gives ok, careful or hold. Near the limit, add --after-reset to team send or team start and it goes out when the 5-hour limit resets; team holds [--cancel <id>] lists what is held. Token counting: when CHATDECK_ANTHROPIC_KEY (read first) or ANTHROPIC_API_KEY (second) is set in the environment Chatdeck itself runs in, a task\'s text and its --context files are sent to Anthropic count_tokens (free) for an exact size; without a key, or on failure, a size estimate is used. Prefer CHATDECK_ANTHROPIC_KEY (ANTHROPIC_API_KEY in the shell can switch Claude Code to API billing). CHATDECK_COUNT_TOKENS=off stops it. The key can only ever reach POST https://api.anthropic.com/v1/messages/count_tokens, and only from Chatdeck\'s helper process: members and the lead are started without both variables, the gate refuses commands that name them, contact api.anthropic.com, print a Chatdeck process\'s environment (printenv, bare env, ps with the e flag, /proc/<pid>/environ, launchctl getenv) or start a program with hc run/exec. Jev\'s key is never used.',
  context: 'Sources. --context <file[:lines],...> on team send, team report, team task add and task done attaches files for the receiver to read itself; a line hint (src/pace.ts:120-180) says where to start. team context <member> [--since <task id>] [--last 40] shows what a member actually did, from its own conversation. Read only what you need; the board refuses a second whole read of a large file once. The watchdog compacts a member with a large conversation between tasks: keep what must survive in files or on the board.',
  helpers: 'Helpers. A MEMBER may start its own short helpers (team start <name> "<what>" --helper short --task <own T id | "<title>">): the helper gets your kit (MCP servers too) unless --with says otherwise; --task <your T id in Doing> gives it a linked subtask ("T9 part: ...") and T9 stays in your Doing; at most member_helpers (default 2) live at once, never nested, never a larger model than the member\'s; the helper reports to that member, who accepts or rejects (the lead may too, and is shown the parent in team ls and told in one line with its next message). team start <name> "<task>" --helper short (its task done goes to Review: team accept <T id> takes the result and ends it, team reject <T id> "<what to fix>" sends it back; the watchdog reminds you after 10 minutes and accepts it 30 minutes later) or --helper long (stays). team convert <name> --member turns a running short helper into a full member (it stays after its task; a result in Review stays there for the lead); team convert <name> --helper turns a member into a short helper reporting to the lead (refused for the lead and for a member with live helpers). Both message the member, update the resume record and the log. team stop <name> ends a member; team resume [<name>...] brings ended members back into their own conversations. The lead delegates heavy work (installs, releases, merges, suite runs, long builds) to a member or short helper: its shell refuses those commands with the delegate command; CHATDECK_LEAD_SELF=<why> in front of a command overrides once, logged.',
  start: 'Starting members (lead). team start <name> "<what it is for>" [--context files[:lines]] --role implementer|tester|reviewer|writer --task "<board title>"|<T id> [--model haiku|sonnet|opus] [--effort low..max] [--worktree] [--with ...] [--new] [--cwd <dir>] [--after-reset]. Without --task it waits for a task from you. With Jev on it may give the work to an idle member that fits (the output says so); --new starts the new member anyway. Efficient starts: no --new by default (an idle related member keeps its context and takes the work), batch related tasks onto one member, give exact files and line ranges with --context (or a team scout file), and read-only exploration goes to --model haiku. Pick by the work: mechanical (running a named script or command, re-running tests, changelog or version edits, install or verify, renames, formatting) = haiku at --effort low, or no member when a command does it (team check, team install-dev, team release); ambiguous (unclear cause, design, a spec to interpret) = the larger model; when unsure, the smaller for mechanical and the larger for ambiguous. team jev stats warns when a model\'s picks are reworked too often.',
  why: 'Code history (everyone, read-only). Every edit a team session makes is recorded automatically (hooks write nothing the agent sees, no tokens): file and lines, the enclosing function or class, the request it answered, the task, and the assistant\'s words just before the change. team why src/a.js:40-60 shows the changes behind those lines (found by the line\'s fingerprint, so still right after lines moved), team why src/a.js#Chat.render a function or class, team why --task T12 | --session <id> | --request <id> everything one of them changed. Per change: member, session, model, time, task, the request verbatim, the reason, commit/PR/release once known. No record: git blame, and it says so. --json for the raw data. You need not run it on every edit; use it when you must know why code is the way it is before changing it. team why <member> and team why team are not code history: they answer why a member or the team is idle, working or waiting (team waiting has the list).',
  verify: 'Verify with evidence, beyond tests. (1) team smoke [--part rail,chat] [--mod <folder>]: runs `herdr-app check` on a scratch copy of the mod and renders EVERY part (header, rail, top, chat, status, coord, search, pop, digest, rowmenu, tools, toolpop, hub, dev) in its empty first frame, and prints elements, depth and text per part; non-zero when a part throws. Run it after any lib/*.js change, and paste its output in your report. team smoke --json for data. (2) Structure: `herdr-app check <mod> --print-spec` prints the element tree of the default view, smoke.mjs reads it for every part (readSpec: elements, depth, texts); scripts/test-smoke.mjs shows how to assert on texts and counts. (3) Pixels: herdr-app shot <file.png> saves the RUNNING window frame (then Read the png). That window shows the INSTALLED Chatdeck, not your worktree, so it proves nothing about unreleased code until the person installs it; never drive the real display with clicks or keys. (4) Terminals: hc read <t> --lines 0 shows a terminal screen as text. NOT possible: pixels of a worktree build, clicks, timers, live data (a check starts with empty agents, spaces and shared state), geometry or overlap of elements. Say so in your report: "rendered in check, not seen on screen".',
  scout: 'Scout (lead, opt-in). team scout "<topic>" [--files "<where to look>"] [--name <member>]: a read-only haiku helper (Edit tools denied, told to change nothing else) writes ONE file under the team folder (scout/<topic>.md) with the files, line ranges, symbols, entry points and gotchas for the topic, and finishes into Review (team accept its task). Pass the file to the members that follow with --context <file> on team start, team task add or team send, so each starts from it instead of exploring the same code. Use it when two or more members will work in the same unfamiliar area; skip it for a one-file task or code you have just read. team scout list shows the files.',
  install: 'Installing and releasing (members, lead). team install-dev <branch>: tests in a copy of the branch, each changed file under mods/ and layouts/ against the install (new, clean, same, differs: a differs is refused unless --force; --base <ref> names the branch the install came from; a file the branch deleted is deleted from the install, and so is a file an older install left that git once tracked there; untracked files are kept; all backed up first), a dry run in a scratch app home with herdr-app check, a backup under chatdeck-data/backups, the copy, herdr-app check on the install, and an automatic rollback from the backup if anything fails. --dry (or --dry-run) stops after the dry run and needs no permission. Without permission install-dev does the dry run by itself, prints NOT INSTALLED with what is missing, and exits 2. A real install needs the person\'s "allow install", recorded with team decided, OR an active standing install policy covering the team and branch (team policy list; team permissions shows it as "install: standing P1"). When a standing policy covers it, just run team install-dev <branch>: no dry run first, and no allow install needed. team ship <branch...> [--dry]: the branches merged in order onto installed.json\'s commit in a fresh worktree (kept as branch ship/<stamp> once installed; the worktree is removed), then the same install-dev steps on it (every scripts/test-*.mjs, install, herdr-app check, smoke, rollback on failure) and one report; a conflict stops it before anything is touched. A standing policy must cover every branch shipped. The ban comes back afterwards (for a decision; a standing policy, or an allow until a task, stays in force). (The re-ban is kept in decisions.json; the log gets a line only when something actually changed state.) Permissions (lead): the gate refuses git push, gh pr create/merge, gh release, rm -r outside the member\'s worktree and temp folders, and writes to the installed Chatdeck until the person says so in the conversation; then record it with team decided "allow <kind>" (push, pr, release, install, rm, or all). Fixed forms: "allow push" (until forbidden), "allow push once" (one use), "allow push until T12" (until that task is done), "forbid push"; a comment goes after " -- ". Any other wording of an allow is refused, and a condition is not kept: record the permission when it is met. Audit and scan teams: "allow tool mcp__<server>__<tool>" (or mcp__<server>__*) puts a connector tool on the team\'s list; reading ones need no entry. team decided "approve release A<n>" (the person approved request A<n>, whose work includes a release) opens push, pr and release for ONE team release run carrying that request\'s work, then closes ("spent release A<n>", logged); the ship card\'s Release answer records it. Redirects such as 2>&1 are not writes; the team\'s own specs and scout folders are yours to write. team permissions shows what is open now. team release <version> [--as <gh user>]: bump mod.json and the CHANGELOG heading, commit, push, PR, wait for checks, squash-merge, tag + release; each step stops on failure and says where. It needs allow push, allow pr and allow release. --as uses that gh account for this command only (the global login is not switched).',
  evidence: 'Evidence (members, lead). Tests: team test scripts/test-x.mjs [more] runs each test alone in a clean environment (only PATH, HOME, TMPDIR; a temp HERDR_APP_HOME; no CHATDECK_* from your session) and records it like team check, so no env -i or unset is needed. team check [--] <command...> runs a command (a test, a build, a grep) where you are, passes its output and exit code through and records command + exit + the last lines of output + the state of the files. team task done attaches, on its own: the git head, the diffstat since the task began, the files changed outside the task\'s --context and every check you ran since you took it; a report with a failing or missing check, a security/data path or a big diff is flagged. Say "not verified" for what you did not check. The lead runs team verify <T id>: it re-runs the recorded checks in your folder (only ones recorded with team check, and not ones the gate would ask about) and prints pass/fail per check and the flags; --no-rerun prints the flags only.',
  resume: 'Resuming and closing (members, lead). Nothing is lost when a member stops. A turn that ends with uncommitted work leaves a snapshot (a commit object kept under refs/chatdeck/wip/..., the branch, index and git stash stay as they were): team task wip <T id> lists them, team task restore <T id> [--snapshot n] [--force] puts one back. Plan and checkpoints: team task plan <id> "step 1|step 2", team task progress <id> "<done>" --next "<next>" [--step n] after each step. team stop <name> keeps an ended record (conversation, worktree, branch, task); team resume <name> brings a stopped member back, rebuilding a lost conversation from the task. team task handoff <T id> <member>|--new <name> [--dry] [--force] gives a task to another member in the same worktree and branch with a brief (plan, checkpoints, commits, uncommitted work, next step). After done a task goes on: team board --stage done|installed|released. team install-dev and team release keep a journal: rerun, or --resume, to continue after the last finished step; --fresh starts over. Limits and errors (watchdog): at 95% of the 5-hour use working members are asked to checkpoint and every tree is snapshotted; after the reset or an API error the carry-on message quotes the last checkpoint; an API error is retried after 1, 2, 4 and 8 minutes, then the lead is told. After a Herdr restart the watchdog marks Doing tasks whose owner lost its conversation as interrupted, snapshots them and tells the lead team resume <name>; team heal set auto_resume=on (developer mode) lets it resume them itself. Idle members (closing is OFF by default: the watchdog only lists candidates to the lead, once, and stops nobody; team heal set idle_close=on turns closing on, developer mode; team idleclose on|off sets it for one team (the person\'s call): then candidates close after the countdown with no line to the lead, and the closes ride along in its next message): nobody with a task, uncommitted work, unmerged commits, an owed request, a question to the person or a lead keep is ever closed. Others become candidates after 1 h idle; the lead gets ONE line (Close candidates: ...), and they close after 30 min unless kept: team keep <member> "<why>" [--until T<n>|2h|<time>], team keep list, team keep drop <member>. Idle 6 h with nothing pending that touches its work: closed at once, except on the first pass after the watchdog starts (an install), when it goes through the same line and countdown. Closing is team stop, so team resume brings it back. CHATDECK_NO_IDLE_CLOSE=1 also silences the candidate line.',
  questions: 'Questions for the person (lead, and members: at most 3 open each, labelled with the asker; the answer goes to that member, the lead gets an FYI). A member files a question in the same call as its report: team task done <id> "<result>" --ask "<question>" --options "a|b" --default a --reversible yes|no --deadline 4h (also on team report); nothing is sent if the question is not ready. team task done refuses a report, or a .md/.txt file the task wrote, with an "Open questions" section or lines addressed to the person that end in "?" and were not filed with team ask (--no-questions overrides, logged); the lead is stopped once when a report delivered this turn (also mid-turn) holds such questions and no team ask followed. team ask withdraw <Q id> "<why>" closes one that is a duplicate or overtaken (lead only; gone from Coordination, nobody is told to go ahead); team ask "<question>" --options "a|b|c" --default <a> --reversible yes|no --deadline <30m|4h|date> (all four required; every ask is shaped: one choice shows as a card, --multi as a checklist, --style card|checklist picks another; the question is the headline, at most 80 characters, or give --headline "<=80" --why "<=200"; --option "label :: what happens" ... instead of --options; --details <file>): shown in Coordination; a reversible question takes its default after the deadline (you are told, and say so to the person), an irreversible one waits; the answer comes back as a message. team questions [--all]; team answer <id> "<answer>" (recorded at once; the watchdog sends the lead all answers that came close together as ONE message once no new answer arrived for answer_debounce seconds, default 30: team heal set answer_debounce=60); team drop-question <id>. (AskUserQuestion is refused: it would stop you until the person is back.)',
}
// The Claude conversation a member's terminal last ran: the status-line bridge saves it per terminal
// (it follows /clear), and members started since this version also carry it as a label.
function sessionOf(address, labels) {
  const j = readJson(join(HOME, 'chatdeck-data', 'sessions', address + '.json'), null)
  return (j && j.session_id) || labels['chatdeck.session'] || null
}
const transcriptOf = (sid) => { const projects = join(homedir(), '.claude', 'projects'); try { for (const d of readdirSync(projects)) { const p = join(projects, d, sid + '.jsonl'); if (existsSync(p)) return p } } catch {} return null }
/** The conversations a team's members had (or one member's), in the order they began: [{ name, path }], each once. Herdr gives an address out again,
 *  so what is saved for an address belongs to the last one started there, and only while Herdr doesn't show someone else's terminal at it;
 *  the others are found by the conversation id written down when they started or ended. */
function teamConversations(id, who) {
  const rows = readLog(id).filter((e) => (e.kind === 'start' || e.kind === 'resume') && e.address && e.to), last = new Map(rows.map((e) => [e.address, e]))
  const listed = new Set(((hcJson(['ls']) || {}).terminals || []).map((t) => t.address)), ended = endedOf(id), found = [], seen = new Set()
  const add = (name, path) => { if (path && !seen.has(path) && existsSync(path)) { seen.add(path); found.push({ name, path }) } }
  for (const e of rows) {
    if (who && e.to !== who) continue
    const rec = ended[e.to] && ended[e.to].address === e.address ? ended[e.to] : null
    for (const sid of new Set([e.session, rec && rec.session])) if (sid) add(e.to, transcriptOf(sid))
    if (last.get(e.address) !== e) continue
    const L = listed.has(e.address) ? labelsOf(hcJson(['get', e.address])) : null
    if (L && (L.team !== id || (L['chatdeck.name'] || e.to) !== e.to)) continue
    const j = readJson(join(HOME, 'chatdeck-data', 'sessions', e.address + '.json'), null)
    if (j && !(rec && rec.session && !L && j.session_id !== rec.session)) add(e.to, j.transcript_path)
    if (L && L['chatdeck.session']) add(e.to, transcriptOf(L['chatdeck.session']))
  }
  return found
}

// Everyone the team has started, by name, from its log: the latest start wins; "team stop" marks them stopped.
function formerMembers(id) {
  const byName = new Map(), stopped = new Set(), together = new Set() // together: ended by Coordination's Stop team, which a plain team resume undoes
  for (const e of readLog(id)) {
    if (e.kind === 'start' || e.kind === 'resume') { if (e.address) byName.set(e.to, e.kind === 'start' ? { ...e } : { ...(byName.get(e.to) || {}), ...e }); stopped.delete(e.to); together.delete(e.to) }
    if (e.kind === 'convert' && byName.has(e.to)) byName.set(e.to, { ...byName.get(e.to), life: e.life, starter: e.starter || undefined })
    if (e.kind === 'stop') { stopped.delete(e.to); together.delete(e.to); (byTeamStop(e) ? together : stopped).add(e.to) }
  }
  return { byName, stopped, together }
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
  const qs = questionsOf(id).filter((q) => q.status === 'open').map(asShaped)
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
  return { address: m.address, session: sessionOf(m.address, L), starter: L['chatdeck.starter'] || null, role: L.role, life: L.life, model: L['chatdeck.model'], effort: L['chatdeck.effort'], picked: L['chatdeck.picked'], task: L['chatdeck.task'], cwd, worktree: wt ? wt.path : null, branch: branch && branch !== 'HEAD' ? branch : null, head: cwd ? git(cwd, ['rev-parse', 'HEAD']).out || null : null, tasks: boardOf(id).tasks.filter((t) => t.owner === n && t.status !== 'done').map((t) => t.id), why }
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
function setKit(id, name, kit) { mkdirSync(dirOf(id), { recursive: true }); changeTeamFile(id, 'kits.json', {}, (k) => { k[name] = kit }) }

// MCP servers a member can be given one at a time (kit part "mcp:<server>"; bare "mcp" is every server).
// The list comes from `claude mcp list` in the team's folder (it checks each server, so it takes a while) and is kept
// for a day in mcp-servers.json; `team mcp --refresh` reads it again. A claude.ai connector's id is its name without
// "claude.ai " and with spaces as "_" ("Acme Ops" is Acme_Ops), the way its tools are named. Claude in Chrome is
// built into Claude Code and not in that list: members get --no-chrome unless they're given it.
const CHROME = 'claude-in-chrome'
const mcpFile = (id) => join(dirOf(id), 'mcp-servers.json')
// A1 item 5: what a brief asks for that the kit lacks (a warning only, never a refusal). MCP servers come from the cached list only
// (no `claude mcp list` on start). A server counts as named by "mcp:<id>", a tool name such as clickup_get_task or mcp__claude_ai_ClickUp__x,
// or its plain name in a brief that also says MCP or connector (so a common word like "Learn" alone is not taken for a server).
const KIT_WORDS = { agents: /\b(sub-?agents?|Agent tool)\b/i, skills: /\b(Skill tool|skills? kit)\b/i, artifacts: /\b(artifacts? (tool|kit|page)s?|publish(ed)? (a|the) page)\b/i }
function briefKitGaps(id, text, kit) {
  if (kit === 'all') return []
  const parts = kit.split('+'), everyServer = parts.includes('mcp'), t = String(text || '')
  const gaps = Object.entries(KIT_WORDS).filter(([k, re]) => !parts.includes(k) && re.test(t)).map(([k]) => k)
  let servers = []; try { servers = JSON.parse(readFileSync(mcpFile(id), 'utf8')).servers || [] } catch {}
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), mcpTalk = /\b(mcp|connector)s?\b/i.test(t)
  if (!everyServer) for (const s of servers) {
    if (parts.includes('mcp:' + s.id)) continue
    const label = String(s.name || s.id).replace(/^claude\.ai /, ''), idLow = s.id.toLowerCase()
    const named = new RegExp('mcp:' + esc(s.id) + '\\b', 'i').test(t) || new RegExp('\\b' + esc(idLow) + '_[a-z]+_[a-z_]+', 'i').test(t) || new RegExp('mcp__(claude_ai_)?' + esc(s.id) + '__', 'i').test(t)
      || (mcpTalk && label.length > 2 && new RegExp('(^|[^\\w])' + esc(label) + '($|[^\\w])', 'i').test(t))
    if (named) gaps.push('mcp:' + s.id)
  }
  return gaps.length ? ['The task names ' + gaps.join(', ') + ', which this kit (' + kit + ') lacks. Add it now (team tools <name> +' + gaps.join(',+') + ') or start it again with --with ' + gaps.join(',') + '; otherwise it will not have that tool.'] : []
}
// A1 item 6: before 3+ helpers share one MCP server, one pilot reports first. Warns on the 3rd helper start with the same mcp:<server> in 10 minutes
// when none of the earlier ones has sent anything back yet. A warning only.
function pilotWarnings(id, kit, helper, nowMs = Date.now()) {
  if (!helper || kit === 'all') return []
  const mine = kit.split('+').filter((p) => p.startsWith('mcp:'))
  if (!mine.length) return []
  const since = new Date(nowMs - 10 * 60 * 1000).toISOString(), L = readLogSince(dirOf(id), since).filter((e) => e.t && e.t >= since)
  const out = []
  for (const srv of mine) {
    const starts = L.filter((e) => e.kind === 'start' && e.life === 'short' && typeof e.kit === 'string' && e.kit.split('+').includes(srv))
    if (starts.length < 2) continue
    const reported = starts.some((st) => L.some((e) => e.from === st.to && e.t >= st.t && e.kind === 'msg'))
    if (!reported) out.push('This is helper ' + (starts.length + 1) + ' on ' + srv + ' in 10 minutes (' + starts.map((e) => e.to).join(', ') + ' before it) and none has reported yet. Run one pilot first and wait for its report (sign-in, rate limit, how much runs in parallel) before starting more.')
  }
  return out
}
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
// T174: Claude Code's variadic flags (<tools...>) take every following argument, the start prompt included. Each is passed
// as one '--flag=value' token, which ends its list, so the prompt (last in the argv) is never read as a tool name or path.
const VARIADIC_FLAGS = new Set(['--tools', '--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools', '--add-dir', '--mcp-config', '--betas', '--plugin-dir', '--file'])
function oneToken(args) {
  const out = []
  for (let i = 0; i < args.length; i++) {
    if (VARIADIC_FLAGS.has(args[i]) && i + 1 < args.length) { out.push(args[i] + '=' + args[i + 1]); i++ } else out.push(args[i])
  }
  return out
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
  // T167: a permission prompt about to be shown goes past the auto-approver (bin/autoapprove.mjs). Straight to node, not the helper: the Tier 2
  // judge can take seconds and must not hold the helper's other hooks. 30 s, above the judge's 15 s; no answer shows the prompt as before.
  const permCmd = 'node "' + join(HOME, 'mods', 'chatdeck', 'bin', 'taskgate.mjs').replace(/\\/g, '/') + '" --team ' + id + ' --name ' + name + (readsOnly ? ' --reads-only' : '') + ' --event permission-request'
  const hooks = {
    PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: cmd, timeout: 20 }] }],
    PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: permCmd, timeout: 30 }] }],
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
// T211 item 1: a member builds on what is installed, not on origin's main line. For the repository that holds installed.json's commit,
// that commit is the base; anywhere else (or with no installed.json) the remote's main line, else what the folder has.
function startBase(dir, home = HOME) {
  try { const c = (readInstalled(home) || {}).commit; if (c && /^[0-9a-f]{7,40}$/i.test(c) && git(dir, ['cat-file', '-e', c + '^{commit}']).code === 0) return { ref: c, installed: true } } catch {}
  return { ref: ['origin/HEAD', 'origin/main', 'origin/master'].find((b) => git(dir, ['rev-parse', '--verify', '--quiet', b]).code === 0) || 'HEAD', installed: false }
}
// T217: team task take warns (never refuses) when the folder is in the repository that holds installed.json's commit and its HEAD does not contain
// that commit: work built there starts from something other than what is installed (T211 item 1 branches from it; this catches an old worktree or branch).
function staleBaseWarning(dir, home = HOME) {
  try {
    const c = (readInstalled(home) || {}).commit
    if (!c || !/^[0-9a-f]{7,40}$/i.test(c) || git(dir, ['cat-file', '-e', c + '^{commit}']).code !== 0) return null
    if (git(dir, ['merge-base', '--is-ancestor', c, 'HEAD']).code === 0) return null
    const head = git(dir, ['rev-parse', '--short', 'HEAD']).out, br = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).out
    return 'Stale base: ' + (br && br !== 'HEAD' ? 'branch ' + br + ' (' + head + ')' : 'HEAD ' + head) + ' does not contain the installed commit ' + c.slice(0, 9) + ' (installed.json). Work built here starts from something else than what is installed. Branch from it: git switch -c <branch> ' + c.slice(0, 9) + ' (or merge it in), unless this task is meant to build on that older line.'
  } catch { return null }
}
function makeWorktree(id, name, cwd, fromRef = null) {
  const top = git(cwd, ['rev-parse', '--show-toplevel'])
  if (top.code !== 0) return { error: cwd + ' is not in a git repository' }
  const root = resolve(top.out)
  const path = join(root, '.claude', 'worktrees', name)
  let created = false
  if (!existsSync(path)) {
    // Detached at the installed commit when this is Chatdeck's repository (T211), else the remote's main line: the member makes its own branches.
    const base = fromRef || startBase(root).ref // T220: a code subtask starts on its parent's branch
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
  const wtRec = changeTeamFile(id, 'worktrees.json', {}, (all) => (all[name] = { path: path.replace(/\\/g, '/'), root: root.replace(/\\/g, '/'), at: now() }))
  // A33 item 2: the repo's account (a git-author standing rule, team rules) goes into the worktree's own git config; the gate refuses any other author.
  let author = null; try { const ga = gitAuthorFor(HOME, repoOf(path)); if (ga) { const r = applyAuthor(path, ga.author); author = r.set ? { set: r.set, rule: ga.id } : { error: r.error, rule: ga.id } } } catch {}
  return { path: wtRec.path, root: wtRec.root, created, ...(fromRef ? { from: fromRef } : {}), ...(author ? { author } : {}) }
}
// What an idle member would carry into a new task, for Jev's reuse question (counts and sizes only: no paths or code leave the machine).
// Context: its conversation's size and turns. Files: what its worktree has changed, and how many the new task names.
function contextOf(address, labels) {
  try {
    const sid = sessionOf(address, labels), p = sid && transcriptOf(sid); if (!p) return null
    const size = statSync(p).size
    const turns = size > 30e6 ? null : readFileSync(p, 'utf8').split('\n').filter((l) => l.includes('"type":"user"') && !l.includes('"type":"tool_result"')).length // the result of a tool call is saved as "user" too
    return { kb: Math.round(size / 1024), turns }
  } catch {}
  return null
}
function worktreeFiles(w) { // files changed in a member's worktree against the line it branched from, plus uncommitted ones; null: not a usable worktree
  if (!w || !existsSync(w.path)) return null
  const base = ['origin/HEAD', 'origin/main', 'origin/master'].find((b) => git(w.path, ['rev-parse', '--verify', '--quiet', b]).code === 0)
  const z = (...a) => { const r = spawnSync('git', ['-C', w.path, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return r.status === 0 ? r.stdout.split('\0') : null } // names as they are, not quoted or trimmed
  const st = z('status', '--porcelain', '-z', '--no-renames'); if (!st) return null
  const files = new Set(st.filter(Boolean).map((l) => l.slice(3)))
  if (base) for (const f of (z('diff', '--name-only', '-z', base + '...HEAD') || []).filter(Boolean)) files.add(f)
  return { files: [...files].slice(0, 300), clean: !st.some(Boolean) }
}
const worktreeNote = (w) => { const b = startBase(w.path); return 'You work in your own git worktree, ' + w.path + ' (your current folder), not in the main folder ' + w.root + '. ' + (w.from ? 'It starts detached at your parent task\'s branch ' + w.from + ' (a subtask builds on its parent): branch from it (git switch -c <branch>) and commit there; the parent\'s owner merges your branch, so never squash or rebase it.' : b.installed ? 'It starts detached at the installed commit ' + b.ref.slice(0, 9) + ' (installed.json): branch from it (git switch -c <branch> ' + b.ref.slice(0, 9) + '), or from the branch you build on, and commit here.' : 'Make your branches here (git switch -c <branch> ' + b.ref + ', or from the branch you build on), and commit here.') + ' Local branches are shared by every worktree, so another member\'s branch is already here to branch from.' }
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
function spawnClaude({ id, name, role, life, model, effort, prompt, cwd, outlive, parent, picked, resume, task, kit, deny, noParent, starter }) {
  const session = resume || randomUUID()
  // Its tool kit: as asked, else as recorded for it, else lean for a new member and every tool for one started before kits.
  let k = kit || kitsOf(id)[name] || (resume ? 'all' : 'lean')
  // A lead always has the artifacts tools (it shows the person pages and charts), whatever kit was recorded for it.
  if (role === 'lead' && k !== 'all' && !k.split('+').includes('artifacts')) k = parseKit('+artifacts', k)
  if (kit || !resume || role === 'lead') setKit(id, name, k)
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
  // T114: folders Chatdeck made are pre-trusted when a trust policy allows. Whether it did decides if the start warns about the trust prompt.
  let trusted = false
  if (cwd) { try { trusted = Boolean(autoTrust(cwd, { home: HOME, team: id, member: name, log: (t) => log(id, { kind: 'policy', from: 'team', to: 'board', text: t }) })?.trusted) } catch {} }   // T114: folders Chatdeck made are pre-trusted when a trust policy allows
  // Two running terminals never share a name: a long one is cut with a mark of the whole, not to the same text as its neighbour's.
  const long = (id + '-' + name).toLowerCase().replace(/[^a-z0-9_-]/g, '-')
  const args = ['run', '--bg', '--name', long.length <= 32 ? long : long.slice(0, 25) + '-' + createHash('sha256').update(long).digest('hex').slice(0, 6)]
  if (cwd) args.push('--cwd', cwd)
  args.push('--label', 'team=' + id, '--label', 'role=' + role, '--label', 'chatdeck.name=' + name, '--label', 'chatdeck.model=' + model, '--label', 'chatdeck.effort=' + effort)
  if (life) args.push('--label', 'life=' + life)
  if (picked) args.push('--label', 'chatdeck.picked=' + picked)
  if (starter) args.push('--label', 'chatdeck.starter=' + starter) // T136: the member that started this helper; its result goes to that member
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
  else args.push('--json', '--', ...stripKeys(ghPrefix(cwd, role)), 'claude', resume ? '--resume' : '--session-id', session, '--model', model, '--effort', effort, ...oneToken([...plan.args, ...(gate ? ['--settings', gate] : []), ...(deny ? ['--disallowedTools', deny] : [])]), prompt)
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
    for (const x of fyHeld) addFyi(id, x) // nobody read them
    const screen = hc(['read', address, '--lines', '0']).stdout.trim().split('\n').filter(Boolean).slice(-3).join(' ')
    return { ok: false, address, raw: { ...r, stderr: 'it exited at once (code ' + term.exit_code + ')' + (screen ? ': ' + screen : '') } }
  }
  // A server the kit names that this machine no longer has: started without it, and said so.
  if (plan.missing.length) process.stderr.write('MCP servers not found, started without them: ' + plan.missing.join(', ') + ' (team mcp --refresh)\n')
  if (!resume) { try { markResumed(id, name) } catch {} } // it is running again: what is on record of an earlier one with this name no longer means it was stopped on purpose
  if (!resume) { try { noteCause(id, name, 'start', starter || 'you') } catch {} }   // T179: the member's first turn is a start, not 'person'
  return { ok: true, address, raw: r, trusted, session }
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
    if (t.name === WATCH_NAME || !/-watch$/.test(t.name || '') || !ownedHere(t)) continue
    const g = hcJson(['get', t.address]), x = g && (g.terminal || g)
    if (!x || !labelsOf(x)['chatdeck.watch']) continue
    hc(['kill', t.address]); gone(t.address); hc(['rm', t.address])
  }
  // Only this home's own: a test home sees the real one's terminal in hc ls (same name) and used to kill it (T148).
  const cur = live.find((t) => t.name === WATCH_NAME && ownedHere(t))
  if (cur) {
    // Still on old code: a watchdog restarts itself when Chatdeck changes, but one started before it could (or whose
    // restart failed) keeps running what it loaded. Given a minute to notice the change itself, then replaced.
    // Alive but not beating (stuck in a call, or its loop died): replaced the same way after BEAT_STALE_MS.
    const S = readJson(join(HOME, 'chatdeck-data', 'watch.json'), {}), code = watchdogCode()
    const stale = beatAge(S) > BEAT_STALE_MS
    if (!stale && (S.code === code.stamp || Date.now() - code.at < 60000)) return cur.address
    const g = hcJson(['get', cur.address]), x = g && (g.terminal || g)
    if (x && x.created_ms && Date.now() - x.created_ms < 60000) return cur.address
    hc(['kill', cur.address]); gone(cur.address); hc(['rm', cur.address])
    log(id, { kind: 'watch', from: 'watchdog', to: 'team', text: stale ? 'was not beating (last beat ' + (S.beat || 'never') + '): restarted it' : 'was running older Chatdeck code: restarted it on the current code' })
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
  const cur = (ls.terminals || []).find((t) => t.name === HELPER_NAME && t.state === 'live' && ownedHere(t))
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
  if (/[\\/]/.test(cmd)) return existsSync(cmd) ? cmd : null
  const w = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8' })
  const p = w.status === 0 ? w.stdout.trim().split(/\r?\n/)[0] : '' // where lists every match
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
  const cur = (ls.terminals || []).find((t) => t.name === name && t.state === 'live' && ownedHere(t))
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
  return teamConversations(id).map((c) => c.path)
}

// --context a,b: files the receiver should read in full, so it works from the source instead of the sender's summary.
// A file may carry a line hint, "file:120-180" or "file:42", pointing at the part that matters most. It's where to
// start, not a limit: the receiver reads as much of the file as it needs.
// Where the work begins: the git head of the folder the member works in, kept on the task so "done" can show what changed since (evidence.mjs).
// A task the board took for the member has no such mark: its "taken" entry in the history serves, and without either no diff is claimed.
// A task handed over while in Doing begins again where its new owner works: nobody takes it a second time. Given back, it goes on from where that member began.
function handedTo(was, who, dir) {
  const top = dir && gitTop(dir), back = was.former && was.former.owner === who ? was.former : null
  const f = back && !boardOf(teamId).tasks.some((x) => x.id !== was.id && x.owner === who && [x.takenAt, ...(x.history || []).filter((h) => h.by === who).map((h) => h.t)].some((d) => d && d >= back.at)) ? back : null // it did something else meanwhile: that is not this task's work
  const began = was.takenAt || [...(was.history || [])].reverse().find((h) => /taken|given to|assigned to/.test(h.what || ''))?.t
  return { base: f ? f.base : top ? headOf(top) : undefined, takenAt: f ? f.takenAt : now(), former: { owner: was.owner, base: was.base, takenAt: began, at: now() } }
}
function startMark() { try { const top = gitTop(process.cwd()); return top ? { base: headOf(top), takenAt: now() } : { takenAt: now() } } catch { return {} } }
let evidenceLost = null // why there is none
function evidenceFor(t, member) {
  try {
    const takenAt = t.takenAt || [...(t.history || [])].reverse().find((h) => /taken|assigned to/.test(h.what || '') && (h.by !== 'lead' || /assigned to/.test(h.what)))?.t || null
    const checks = readChecks(checksFile(dirOf(teamId), member)).filter((c) => !takenAt || c.at >= takenAt).filter((c) => !c.task || c.task === t.id)
    const mine = checks.filter((c) => c.top).pop(), where = mine ? mine.top : t.work_in && t.work_in.owner === t.owner ? t.work_in.path : process.cwd() // the folder the checks ran in, else here
    return { ...buildEvidence(where, { notes: t.notes, base: t.base, takenAt, checks, home: HOME }), member }
  } catch (e) { evidenceLost = 'could not be collected: ' + String(e.message || e).slice(0, 200); return null }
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
  const paths = teamConversations(teamId, who).map((c) => c.path)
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
  if (afterReset && !['send', 'start', 'scout'].includes(cmd)) fail('--after-reset holds a team send, start or scout until the usage limit resets; team ' + cmd + ' would run now')
  const rawArgs = argv.slice()
  // --help anywhere prints the help for the command and does nothing else: never a task titled "x --help" (A1).
  if (argv.includes('--help') && cmd !== 'check' && cmd !== 'help') { const topic = cmd === 'task' ? 'board' : cmd; out(HELP[topic] || usageFor(cmd) || HELP_LINE); return }
  if (cmd === 'help' && argv[0] && argv[0].toLowerCase() === 'task') argv[0] = 'board'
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
    if (argv.length) fail('team micro | micro list | micro run <id> <n>, not "' + argv.join(' ') + '"')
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
    if (argv.length) fail('team dev on | off')
    out('Developer mode is ' + (developerOn() ? 'on' : 'off') + (process.env.CHATDECK_DEVELOPER ? ' (CHATDECK_DEVELOPER=' + process.env.CHATDECK_DEVELOPER + ')' : ' (' + configFile() + ')') + '. team dev on|off changes it.'); return
  }
  // team heal ...: bin/heal.mjs does the work (the daemon is a micro tool, tools/heal).
  if (cmd === 'heal') {
    // Turning on auto-install of LOW-tier fixes is the person's call: the lead after the person said yes, or the person. A convention like team policy add (the calling terminal's label).
    if (argv[0] === 'set' && /^tier_install=(on|true|yes|1)\b/i.test(String(argv[1] || '')) && myTerm && labelsOf(myTerm).team && labelsOf(myTerm).role !== 'lead') fail('tier_install=on is for the person to turn on (or the lead, after they said yes): ask your lead with team report "..."')
    const r = spawnSync(process.execPath, [join(MOD_DIR, 'bin', 'heal.mjs'), ...(argv.length ? argv : ['status'])], { encoding: 'utf8', ...(argv[0] === 'retest' ? {} : { timeout: 120000 }) })
    out((r.stdout || '') + (r.stderr || '') + (r.status === null ? 'team heal was stopped before it finished (' + ((r.error && r.error.code) || r.signal) + ')' : '')); if (r.status !== 0) process.exitCode = r.status || 1; return
  }
  // R6: team autoresume [status] | on | off | cap <n>: the team's own opt-in for resuming members by itself (bin/autoresume.mjs). Spends tokens, so it is the person's call: not for a member.
  if ((cmd === 'autoresume' || cmd === 'idleclose') && !teamInfo(teamId)) fail('no team ' + (teamId || '') + ': give --team <id>')
  if (cmd === 'autoresume') {
    const sub = argv[0] || 'status'
    if (sub !== 'status') {
      if (myTerm && labelsOf(myTerm).team && labelsOf(myTerm).role !== 'lead') fail('team autoresume ' + sub + ' is for the person (the lead records it after they said yes)')
      if (sub === 'on' || sub === 'off') setTeam(teamId, { auto_resume: sub === 'on' })
      else if (sub === 'cap' && /^\d+$/.test(String(argv[1] || ''))) setTeam(teamId, { auto_resume_cap: Number(argv[1]) })
      else fail('team autoresume [status] | on | off | cap <n per day>')
      log(teamId, { kind: 'decision', from: (myTerm && labelsOf(myTerm)['chatdeck.name']) || 'person', to: 'lead', text: 'auto_resume ' + argv.join(' ') })
    }
    let g = false; try { g = Boolean(healConfig().auto_resume) } catch {}
    const st = settingOf(teamInfo(teamId), g)
    out('auto_resume: ' + (st.on ? 'on' : 'off') + (st.on && !st.own ? ' (from the global heal setting)' : '') + '; cap ' + st.cap + ' a day. On: after a restart or a usage-limit reset, a member with a Doing task and a checkpoint is resumed by the watchdog, one at a time, logged as "resume by watchdog".'); return
  }
  // T132: team idleclose [status] | on | off: this team's own idle-closing switch (team.json idle_close), no developer mode needed. A team that never chose follows the global heal setting.
  if (cmd === 'idleclose') {
    const sub = argv[0] || 'status'
    if (sub !== 'status') {
      if (myTerm && labelsOf(myTerm).team && labelsOf(myTerm).role !== 'lead') fail('team idleclose ' + sub + ' is for the person (the lead records it after they said yes)')
      if (sub !== 'on' && sub !== 'off') fail('team idleclose [status] | on | off')
      setTeam(teamId, { idle_close: sub === 'on' })
      log(teamId, { kind: 'decision', from: (myTerm && labelsOf(myTerm)['chatdeck.name']) || 'person', to: 'lead', text: 'idle_close ' + sub })
    }
    let g = false; try { g = Boolean(healConfig().idle_close) } catch {}
    const st = idleCloseOf(teamInfo(teamId), g)
    out('idle_close: ' + (st.on ? 'on' : 'off') + (st.own ? ' (this team\'s own setting)' : ' (follows the global heal setting)') + '. On: idle members nothing keeps close by themselves after the 30-minute countdown (Keep stops it); the lead is not messaged about candidates, and closes ride along in the next message it gets anyway.'); return
  }
  // team aw ...: bin/aw.mjs does the work (the feed's daemon is a micro tool, tools/aw). Billing projects: team aw project set team|space|convo <id> <name>.
  if (cmd === 'aw') {
    // Turning the feed on, and pointing it at an address that is not on this computer, are the person's calls, not a member's.
    if (myTerm && labelsOf(myTerm).team && ((argv[0] === 'on') || (argv[0] === 'set' && /^(allow_remote|url)=/i.test(String(argv[1] || ''))))) fail('this is for the person to set: ask your lead with team report "..."')
    const r = spawnSync(process.execPath, [join(MOD_DIR, 'bin', 'aw.mjs'), ...(argv.length ? argv : ['status'])], { encoding: 'utf8', timeout: 30000 })
    out((r.stdout || '') + (r.stderr || '') + (r.status === null ? 'team aw was stopped before it finished (' + ((r.error && r.error.code) || r.signal) + ')' : '')); if (r.status !== 0) process.exitCode = r.status || 1; return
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
    if (argv.length) fail('team memguard | memguard set key=value')
    out(ensureTools()); return
  }
  if (cmd === 'teams') {
    let ids = []
    try { ids = readdirSync(ROOT) } catch {}
    out(ids.filter((id) => existsSync(join(dirOf(id), 'team.json'))).map((id) => ({ id, name: id, ...(teamInfo(id) || {}) })))
    return
  }
  // T213: links between teams. Only the person links or unlinks (Coordination > Linked teams, or their own terminal); anyone may list.
  if (cmd === 'link' || cmd === 'unlink') {
    const no = linkRefusal(process.env, Boolean(ownTeam)); if (no) fail(no)
    const [a, b] = argv
    if (!a || !b) fail('team ' + cmd + ' needs two teams: team ' + cmd + ' <teamA> <teamB>')
    if (a === b) fail('a team is not linked with itself')
    for (const x of [a, b]) if (!validTeamId(x) || !teamInfo(x)) fail('no team ' + x + '. Teams: ' + (() => { try { return readdirSync(ROOT).join(', ') } catch { return 'none' } })())
    const r = cmd === 'link' ? addLink(HOME, a, b) : removeLink(HOME, a, b)
    const changed = cmd === 'link' ? r.added : r.removed
    if (changed) for (const [x, y] of [[a, b], [b, a]]) log(x, { kind: 'link', from: 'you', to: 'team', text: (cmd === 'link' ? 'linked with team ' + y + ' by the person: the two leads may send to each other (held, no wake) and peek at each other\'s board, decisions, specs and requests' : 'unlinked from team ' + y + ' by the person: nothing crosses between the two teams any more') })
    out({ [cmd === 'link' ? 'linked' : 'unlinked']: [r.a, r.b], changed, note: changed ? undefined : cmd === 'link' ? 'already linked' : 'they were not linked' })
    return
  }
  if (cmd === 'links') {
    const id = argv[0] || (foreignTeam ? null : askedTeam || ownTeam)
    if (!id) fail('team links <team>: the teams linked with it')
    out({ team: id, linked: linksOf(HOME, id) })
    return
  }
  // T213: a linked team's board, decisions, specs or requests, read only, for the lead (or the person) of a team linked with it.
  //   team peek <team> [board|decisions|specs|requests] [<spec file>]   (no part: a summary of all four)
  if (cmd === 'peek') {
    const other = argv.shift(), part = argv.shift(), specName = argv.shift()
    const self = askedTeam && !foreignTeam ? askedTeam : ownTeam
    if (!other) fail('team peek <team> [' + PEEK_PARTS.join('|') + ']: a team linked with yours')
    if (part && !PEEK_PARTS.includes(part)) fail('no part "' + part + '": a linked team\'s ' + PEEK_PARTS.join(', ') + ' only')
    if (!self) fail('no team: pass --team <id> (your own team), or run this from a team lead')
    if (ownTeam && !ownSystem && labelsOf(myTerm).role !== 'lead') fail('only the lead reads a linked team (team peek). Ask your lead.')
    if (other === self) fail(other + ' is your own team: team board, team decisions, team requests')
    if (!validTeamId(other) || !(ownSystem || isLinked(HOME, self, other)) || !teamInfo(other)) fail(other + ' is not linked with ' + self + '. Teams are often different clients, so nothing crosses between them unless the person links the two (Coordination > Linked teams). Linked with ' + self + ': ' + (linksOf(HOME, self).join(', ') || 'none'))
    // Raw reads only: nothing here writes into the other team's folder (boardOf and friends may sweep or migrate).
    const raw = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return d } }
    const R = (pt) => peekPath(ROOT, other, pt)
    const res = { team: other, ...(teamInfo(other).name ? { name: teamInfo(other).name } : {}) }
    const want = part ? [part] : PEEK_PARTS
    if (want.includes('board')) res.board = ((raw(R('board'), {}).tasks) || []).filter((t) => part || t.status !== 'done').map((t) => ({ id: t.id, title: t.title, status: t.status, ...(t.owner ? { owner: t.owner } : {}), ...(part === 'board' && t.brief ? { brief: t.brief } : {}) }))
    if (want.includes('decisions')) { const d = raw(R('decisions'), []); res.decisions = (part ? d : d.slice(-10)).map((x) => ({ id: x.id, text: x.text, at: x.at })) }
    if (want.includes('requests')) res.requests = raw(R('requests'), []).filter((x) => part || x.status === 'open').map((x) => ({ id: x.id, from: x.from, to: x.to, status: x.status, text: x.text }))
    if (want.includes('specs')) {
      const dir = R('specs')
      if (specName) {
        if (!/^[\w.-]+$/.test(specName) || specName.startsWith('.')) fail('a spec file name, as team peek ' + other + ' specs lists them')
        try { res.spec = { file: specName, text: readFileSync(join(dir, specName), 'utf8') } } catch { fail('no spec ' + specName + ' in ' + other + '. Its specs: team peek ' + other + ' specs') }
      } else { let fs = []; try { fs = readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile()).map((f) => ({ file: f.name, bytes: statSync(join(dir, f.name)).size })) } catch {} ; res.specs = fs }
    }
    const what = (part || 'summary') + (specName ? ' ' + specName : '')
    const me2 = ownTeam ? 'lead' : 'you'
    log(self, { kind: 'peek', from: me2, to: 'team ' + other, text: 'read ' + other + "'s " + what + ' (linked team)' })
    log(other, { kind: 'peek', from: 'team ' + self + ' ' + me2, to: 'team', text: 'team ' + self + (ownTeam ? "'s lead" : ' (the person)') + ' read this team\'s ' + what + ' (linked team; read only)' })
    out(res)
    return
  }
  // Delete a team: stop its sessions (only with --force when any run) and its watchdog, and move its folder
  // (log, board, questions) to chatdeck-data/trash/teams, so it can still be recovered by hand.
  if (cmd === 'delete') {
    const force = has('--force'); noStray('delete', '--force')
    const named = argv.shift(), id = named || explicitTeam
    if (named && explicitTeam && named !== explicitTeam) fail('two teams are named, ' + named + ' and ' + explicitTeam + ' (--team): give the one to delete')
    if (!id || !validTeamId(id) || !existsSync(dirOf(id))) fail('no team ' + (id || '') + ': give --team <id>')
    if (ownTeam && !ownSystem && id !== ownTeam) fail(id + ' is another team: a team session acts only in its own team (' + ownTeam + '). Only the person deletes it')
    const live = membersDetailed(id).filter(isUp)
    if (rosterGap) fail(NO_ANSWER)
    if (live.length && !force) fail(id + ' still has ' + live.length + ' running session(s): ' + live.map(nameOf).join(', ') + '. Add --force to stop them and delete the team.')
    for (const m of live) { const e = endTerminal(m.address); if (!e.ok) fail('could not stop ' + nameOf(m) + ' (' + e.why + '), so the team was kept'); did(nameOf(m) + ' was stopped') }
    const wname = (id + '-watch').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32)
    if (wname !== WATCH_NAME) hc(['kill', wname]) // that one looks after every team
    const dest = join(HOME, 'chatdeck-data', 'trash', 'teams', id + '-' + now().replace(/[:.]/g, '-'))
    mkdirSync(join(HOME, 'chatdeck-data', 'trash', 'teams'), { recursive: true })
    renameSync(dirOf(id), dest)
    // What it was allowed and linked with goes too: a new team with this id is another team.
    const kept = [], drop = (what, fn) => { try { fn() } catch (e) { kept.push(what + ': ' + e.message) } }
    drop('links', () => dropTeamLinks(HOME, id)); drop('standing authorizations', () => revokeTeam(policyFile(HOME), id)); drop('standing rules', () => dropTeamRules(HOME, id)); drop('auto-approval switch', () => dropTeamSwitch(HOME, id))
    if (existsSync(join(HOME, 'chatdeck-data', 'aw', 'projects.json'))) { const { setProject } = await import('./aw.mjs'); drop('billing project', () => setProject('team', id, '')) }
    out({ deleted: id, stopped: live.map(nameOf), movedTo: dest, ...(kept.length ? { kept, note: 'A new team with the id ' + id + ' would get these: remove them by hand' } : {}) })
    return
  }
  if (cmd === 'rename') {
    noStray('rename', '--team <id>'); const id = explicitTeam; const name = argv.join(' ').trim()
    const info = id && teamInfo(id)
    if (!info || !name) fail('rename needs --team <id> and a new name')
    setTeam(id, { name })
    out({ renamed: id, name })
    return
  }
  if (cmd === 'new') {
    // Every flag is taken out first, so they may come before the id.
    const nameF = flag('--name'), goalF = flag('--goal'), cwdF = flag('--cwd'), system = has('--system'), noLead = has('--no-lead')
    noStray('new', '--goal, --name, --cwd, --no-lead')
    const id = (argv.shift() || '').toLowerCase().replace(/[^a-z0-9-]/g, '-')
    if (!id) fail('new needs a team id')
    if (id.startsWith('-')) fail('a team id begins with a letter or a digit: team new <id> --goal "..."')
    const name = nameF || id
    const goal = goalF || argv.join(' ')
    if (!goal) fail('new needs --goal')
    if (existsSync(join(dirOf(id), 'team.json'))) fail('team ' + id + ' already exists' + (teamInfo(id) ? '' : ', and its team.json can\'t be read: repair ' + join(dirOf(id), 'team.json')))
    const cwd = cwdF ? folderArg(cwdF, '--cwd') : process.cwd(), hadFolder = existsSync(dirOf(id))
    mkdirSync(dirOf(id), { recursive: true })
    const info = { id, name, goal, cwd, started: now(), ...(system ? { system: true } : {}) }
    writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify(info, null, 2))
    // --no-lead: the team exists (its folder, board and log) without a lead; "team relead --team <id>" starts one later. Self-heal makes the
    // Chatdeck team this way so a fix session has a team to belong to before anyone has asked the lead for anything.
    if (noLead) { log(id, { kind: 'msg', from: 'you', to: 'team', text: goal }); out({ team: id, lead: null }); return }
    const pick = await pickModel(goal, 'lead')
    const s = spawnClaude({ id, name: 'lead', role: 'lead', model: pick.model, effort: pick.effort, prompt: leadPrompt(id, info), cwd, outlive: true, picked: pick.by })
    if (!s.ok) { rmSync(hadFolder ? join(dirOf(id), 'team.json') : dirOf(id), { recursive: true, force: true }); fail('could not start the lead: ' + s.raw.stderr.trim()) } // no half-made team in the way of trying again
    setTeam(id, { lead: s.address })
    log(id, { kind: 'msg', from: 'you', to: 'lead', text: goal })
    log(id, { kind: 'start', from: 'you', to: 'lead', address: s.address, session: s.session, role: 'lead', model: pick.model, effort: pick.effort, route: { choice: 'model', p: pick.p, why: pick.why, score: pick.score, conf: pick.conf, by: pick.by, ...(pick.soft ? { soft: true } : {}) } })
    ensureWatchdog(id)
    out({ team: id, lead: s.address, model: pick.model, effort: pick.effort })
    return
  }
  // Start the lead again for a team whose lead ended (the team's log and folder stay).
  if (cmd === 'relead') {
    const id = teamId
    const info = id && teamInfo(id)
    if (!info) fail('relead needs --team <id> of an existing team')
    const curT = info.lead ? terminalNow(info.lead) : null
    if (curT === undefined) fail(NO_ANSWER)
    if (curT && curT.state === 'live') fail('the lead (' + info.lead + ') is still running')
    const pick = await pickModel(info.goal, 'lead')
    const s = spawnClaude({ id, name: 'lead', role: 'lead', model: pick.model, effort: pick.effort, prompt: leadPrompt(id, info), cwd: info.cwd, outlive: true, picked: pick.by })
    if (!s.ok) fail('could not start the lead: ' + s.raw.stderr.trim())
    setTeam(id, { lead: s.address })
    log(id, { kind: 'start', from: 'you', to: 'lead', address: s.address, session: s.session, role: 'lead', model: pick.model, effort: pick.effort, route: { choice: 'model', p: pick.p, why: pick.why, score: pick.score, conf: pick.conf } })
    ensureWatchdog(id)
    out({ team: id, lead: s.address, model: pick.model, effort: pick.effort })
    return
  }

  // team stats: cost and time per completed task over weekly windows and between markers (bin/stats.mjs).
  if (cmd === 'stats') {
    const flags = { json: has('--json'), by: has('--day') ? 'day' : has('--marker') ? 'marker' : 'week', git: has('--no-git') ? false : undefined }
    has('--week'); flags.since = flag('--since')
    flags.all = has('--all'); flags.team = flag('--team'); flags.days = flag('--days')
    if (!flags.all && !teamId) fail('no team: pass --team <id>, or --all'); if (teamId && !flags.all && !existsSync(dirOf(teamId))) fail('no such team: ' + teamId)
    try { const r = runStats(teamId, argv, flags); out(r) } catch (e) { fail(String(e.message || e)) }
    return
  }
  // team jev stats: how Jev's picks turned out (counts by model and effort, how often it fell back, and how the tasks ended).
  if (cmd === 'jev') {
    if ((argv[0] || 'stats') !== 'stats') fail('team jev stats [--json]')
    if (!teamId) fail('no team: pass --team <id>'); if (!existsSync(dirOf(teamId))) fail('no such team: ' + teamId)
    const jevLog = readLogSince(dirOf(teamId), '0000-01-01T00:00:00Z')
    const S = statsOf(jevLog, boardOf(teamId).tasks)
    const RC = reuseCounts(jevLog, { from: 0, to: Infinity }) // T210 item 9: why the reuse check did not run, offers, resumes
    if (has('--json')) { out({ ...S, reuse_counts: RC, warnings: reworkWarnings(S) }); return }
    const pct = (n, d) => d ? Math.round(100 * n / d) + '%' : '-'
    const kv = (o) => Object.entries(o).map(([k, v]) => k + ' ' + v).join(', ') || 'none'
    const lines = [S.picks + ' picks: ' + S.started + ' started, ' + S.reused + ' reused', 'model: ' + kv(S.by_model), 'effort: ' + kv(S.by_effort),
      'picked by Jev (not by you): ' + S.jev_picks + ', fell back to the role default ' + S.fallbacks + ' (' + pct(S.fallbacks, S.jev_picks) + '), of those low confidence ' + S.low_confidence + '; used a near-miss favourite ' + S.soft + ' times']
    for (const [k, o] of Object.entries(S.outcomes)) { const n = o.done + o.rejected + o.blocked + o.open + o.unknown; lines.push('  ' + k.padEnd(8) + n + ' tasks: done first time ' + pct(o.done, n) + ', rejected ' + pct(o.rejected, n) + ', blocked ' + pct(o.blocked, n) + ', still open ' + o.open + (o.unknown ? ', no task ' + o.unknown : '')) }
    const ic = S.idle_close; lines.push('idle closes: ' + ic.closed + (ic.closed ? ', resumed within ' + ic.hours + ' h (regret) ' + ic.regretted + ' (' + pct(ic.regretted, ic.closed) + ')' : ' (none yet)'))
    lines.push('reuse check skipped ' + RC.skip_total + (RC.skip_total ? ': ' + skipsText(RC.skips) : '') + ' (reasons are logged since ' + SKIP_REASONS_SINCE + '; earlier starts have none, so a low reuse count before then does not mean Jev said no)')
    lines.push('offers ' + RC.offers + ', taken ' + RC.offers_taken + '; resumes ' + RC.resume_total + ' (person ' + RC.resumes.person + ', lead ' + RC.resumes.lead + ', member ' + RC.resumes.member + ')')
    const warn = reworkWarnings(S); for (const w of warn) lines.push('WARNING ' + w.text)
    out(lines.join('\n')); return
  }
  // team cost: where a team's tokens and estimated money go, member by member (bin/costreport.mjs does the counting).
  // --session <id|path>: the same report for any one Claude Code conversation, team or not.
  if (cmd === 'cost') {
    const sinceArg = flag('--since'), sessionArg = flag('--session'), asJson = has('--json')
    const since = sinceArg ? sinceOf(sinceArg) : null
    const inputs = []
    if (sessionArg) {
      const p = existsSync(sessionArg) ? sessionArg : transcriptOf(sessionArg)
      if (!p) fail('no conversation ' + sessionArg + ' under ' + join(homedir(), '.claude', 'projects'))
      inputs.push('session=' + p)
    } else {
      if (!teamId) fail('cost needs --team <id>, or --session <id|path> for one conversation')
      // Every terminal each member ran in (started, resumed, reloaded), and the conversation it held.
      for (const c of teamConversations(teamId)) inputs.push(c.name + '=' + c.path)
      if (!inputs.length) fail('found no conversations for team ' + teamId)
    }
    const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'costreport.mjs'), ...(since ? ['--since', since] : []), ...(asJson ? ['--json'] : []), ...inputs], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    process.stdout.write((sessionArg || asJson ? '' : 'Team ' + teamId + ': ') + (r.stdout || r.stderr))
    process.exit(r.status ?? 1)
  }

  // team why: the code history (provwhy.mjs), read-only.
  // Item 6: team roles: the kit each role gets at team start --role <role> (data: chatdeck-data/roles.json over the defaults in roles.mjs).
  if (cmd === 'roles') { const m = loadRoles(HOME); out({ file: rolesFile(HOME), roles: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.kit + (v.note ? '  (' + v.note + ')' : '')])), note: 'team start <name> "<task>" --role <role> applies it; an explicit --with or --all-tools beats it. Edit the file to change it.' }); return }
  // team why <member|team> (below, once the roster is known) takes a bare word; every other form, and a bare word that is no member, answers for code.
  const bareWhy = cmd === 'why' && argv.length === 1 && !argv[0].startsWith('--') && !/[\/\\.:#]/.test(argv[0])
  const whyCode = async () => { const { runWhy } = await import('./provwhy.mjs'); const r = runWhy(argv, { cwd: process.cwd(), team: teamId || null }); if (r.code) fail(r.text.trim()); out(r.text.replace(/\n$/, '')) }
  if (cmd === 'why' && !bareWhy) { await whyCode(); return }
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
  // A terminal that belongs to no team is the person's own, not a member (one Herdr can't tell us about keeps its address).
  const myName = labelsOf(myTerm)['chatdeck.name'] || (me && !(myTerm && !labelsOf(myTerm).team) ? me : 'you')
  // A board that is there and can't be read is said, not shown as an empty one.
  if (['board', 'task', 'waiting', 'round'].includes(cmd)) boardToChange(teamId)
  // Who's on the team (one hc get per terminal): only for the commands that need it.
  let rosterCache = null
  const rosterOf = () => (rosterCache ??= membersDetailed(teamId))
  const findMember = (n) => rosterOf().find((m) => nameOf(m) === n || m.address === n || m.name === n)
  const running = (n) => { const m = findMember(n); return isUp(m) ? m : null } // not one Herdr still lists after its program ended
  const memberName = (n) => { const m = findMember(n) || findMember(n.toLowerCase()); return m ? nameOf(m) : n.toLowerCase() } // a member may be named by its terminal: tasks go by its name
  // Item 7: team waiting, and team why <member|team>: one computation (whywait.mjs) over the roster, requests, questions, board and held reports.
  const waitData = () => ({ now: Date.now(), roster: rosterOf().map((m) => { const r = m.status === 'working' ? runningOf(m.address) : null; return { name: nameOf(m), status: m.status, role: m.labels.role, running: r && r.secs >= 60 ? r.tool + ' ' + Math.floor(r.secs / 60) + 'm' : undefined } }), requests: requestsOf(teamId), questions: questionsOf(teamId), tasks: boardOf(teamId).tasks, held: heldReportsOf(teamId), log: readLog(teamId) })
  if (cmd === 'waiting') {
    const W = await import('./whywait.mjs'), rows = W.waitingRows(waitData())
    out(has('--json') ? rows : W.waitingText(rows)); return
  }
  if (cmd === 'why' && bareWhy && (argv[0] === 'team' || argv[0] === teamId || findMember(argv[0]))) {
    const W = await import('./whywait.mjs'), d = waitData(), t = argv[0]
    if (t === 'team' || t === teamId) { const r = W.whyTeam(d); out({ team: teamId, because: r.because, waiting: r.waiting, members: r.members }); return }
    const r = W.whyMember(d, nameOf(findMember(t))); if (!r) fail('no member ' + t)
    out(r); return
  }
  if (cmd === 'why') { await whyCode(); return }
  // Everything a member sends the lead goes through here. A routine report (a result or "task done" that asks
  // nothing) waits while the lead is idle and goes out with the next ones (the watchdog sends them within
  // REPORT_HOLD_MS, at once when the lead is working anyway or nobody else has work in progress). Anything else
  // goes now, taking the held ones and the lead's FYIs with it.
  const deliverToLead = (leadM, envelope, routine, relay = false) => {
    const leadIdle = leadM.status === 'idle' || leadM.status === 'done' || (process.env.CHATDECK_SELFTEST === '1' && !leadM.status)
    if (routine && !process.env.CHATDECK_NO_REPORT_HOLD && leadIdle) {
      addHeldReport(teamId, { from: myName, envelope })
      ensureWatchdog(teamId)
      return 'held'
    }
    const held = takeHeldReports(teamId)
    const fy = takeFyis(teamId, nameOf(leadM))
    const r = hc(['send', leadM.address, (fy.length ? fyiBlock(fy) + '\n\n' : '') + [...held.map((h) => h.envelope), envelope].join('\n\n')])
    if (r.code !== 0) { // nothing is lost: it waits with the held reports, and the watchdog tries again
      for (const h of held) addHeldReport(teamId, h); for (const f of fy) addFyi(teamId, f)
      if (!relay) addHeldReport(teamId, { from: myName, envelope }) // one to pass on is in the log as a relay: the watchdog delivers it itself, and twice would be wrong
      ensureWatchdog(teamId)
      return 'queued'
    }
    noteCause(teamId, nameOf(leadM), 'report', myName)   // T92 wake ledger
    return 'sent'
  }
  // A message that starts a turn if it can be delivered now, and waits as an FYI if it can't.
  const tellOr = (address, name, from, text) => { const ok = hc(['send', address, text]).code === 0; if (!ok) { addFyi(teamId, { to: name, from, text }); ensureWatchdog(teamId) } return ok }
  const QUEUED_NOTE = 'NOT delivered yet: Herdr could not hand it to the lead (it may be waiting on a question or permission). It is kept and goes out as soon as the lead can take it; don\'t send it again.'
  const HELD_NOTE = 'Held for the lead: it is idle, and a report that asks nothing goes out with the next ones, within about ' + Math.round(REPORT_HOLD_MS / 60000) + ' minutes. Something it must see at once: add --now. If you have another task on the board, take it now instead of waiting.'

  if (cmd === 'smoke') { // team smoke: render every part of the mod in a scratch copy (bin/smoke.mjs); `team help verify` says what it can and cannot show
    const { smoke, report } = await import('./smoke.mjs'), part = flag('--part'), mod = flag('--mod'), r = smoke({ parts: part ? part.split(',') : null, mod: mod ? folderArg(mod, '--mod') : undefined })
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
    const nameS = flag('--name'), hint = flag('--files'); noStray('scout', '--files, --name, --after-reset')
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

  const holdCommand = (to, text) => {
    // The watchdog runs it later, from its own folder: paths that are relative to this one are written out.
    const held = rawArgs.slice(), abs = (p) => { const f = p.trim(), a = resolve(f.replace(/:\d+(-\d+)?$/, '')); return f && existsSync(a) ? a + (/:\d+(-\d+)?$/.exec(f) || [''])[0] : f }
    for (let i = 0; i < held.length - 1; i++) if (held[i] === '--cwd') held[i + 1] = resolve(held[i + 1]); else if (held[i] === '--context') held[i + 1] = held[i + 1].split(',').map(abs).join(',')
    const u = usage(), h = addHold(teamId, { cmd: scoutFile ? 'scout' : cmd, args: held, by: myName, from: me, after: u.fiveHour && u.fiveHour.resetsAt })
    log(teamId, { kind: 'hold', from: myName, to, text: (cmd === 'start' ? 'start ' : '') + text.slice(0, 300), hold: h.id, after: h.after })
    ensureWatchdog(teamId)
    out({ held: h.id, runs: h.after ? 'when the 5-hour limit resets (' + h.after + ')' : 'at the next limit reset' })
  }
  if (cmd === 'start') {
    const roleFlag = flag('--role')
    const helper = flag('--helper')
    const taskFlag = flag('--task')
    const startReason = flag('--reason') // B2: why a full member and not a short helper (the lead must say)
    const startCtx = contextFiles(flag('--context')) // files (and line hints) the member starts from; the same as for team send and team task add
    const wantWorktree = has('--worktree')
    const forceNew = has('--new')
    const cwdF = flag('--cwd'); let cwd = cwdF ? folderArg(cwdF, '--cwd') : info.cwd
    // Every flag is taken out before the name and the task are read, so they may come first.
    const wantModel = flag('--model'), wantEffort = flag('--effort')
    const deny = flag('--deny') // tools this member may never use, as Claude Code's --disallowedTools list (comma-separated); self-heal's fix sessions use it
    const withFlag = flag('--with'), allTools = has('--all-tools'), noParent = has('--no-parent')
    { const stray = argv.filter((x) => /^--[a-z][a-z-]*$/i.test(x)); if (stray.length) fail('start does not know ' + stray.join(', ') + '. Flags: --role, --helper, --task, --reason, --context, --worktree, --new, --cwd, --model, --effort, --deny, --with, --all-tools, --no-parent, --after-reset; quote the task') }
    const name = (argv.shift() || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '')
    const task = argv.shift() || ''
    if (argv.length) fail('start got more words after the task: ' + argv.join(' ') + '. Quote the task: team start ' + name + ' "' + [task, ...argv].join(' ') + '"')
    if (helper !== undefined && !['short', 'long'].includes(helper)) fail('--helper is short (ends when its result is accepted) or long')
    if (['you', 'lead', 'board', 'watchdog', 'person', 'team'].includes(name)) fail('"' + name + '" is not a member\'s name: the team uses it itself. ' + (name === 'lead' ? 'To start the lead again: team relead' : 'Pick another one'))
    const role = roleFlag || (helper ? 'helper' : 'implementer')
    if (!name && task) fail('a member\'s name is made of a-z, 0-9 and -')
    if (!name || !task) fail('start needs a name and a task')
    // Started by the person (from Chatdeck, not from a team member): exactly who they asked for, attached to the lead.
    const byYou = !myTerm || !labelsOf(myTerm).team
    // T136: a member starts its own short helpers: on its own tasks only, at most `member_helpers` (default 2) live at once, never nested, never a larger model than its own. The helper reports to that member.
    const callerL = myTerm ? labelsOf(myTerm) : {}, byMember = !byYou && callerL.role !== 'lead' && myName !== 'lead'
    // A33 items 1 and 3: the lead starts nobody before the scope round is answered, and starts a full member (not a short helper) only with a reason.
    const byLead = !byYou && !byMember
    if (byLead && !scopeOpen(teamId)) fail('Not started: ' + SCOPE_LOCKED_TEXT)
    if (byLead && !helper && !(startReason && startReason.trim()) && !info.system) fail('Not started: the person prefers short helpers over full members (standing rule B2). Start it as a helper: team start ' + (name || '<name>') + ' "<what>" --helper short --task <T id or title>; or say why it must be a full member: --reason "<why>" (logged).')
    const MODEL_RANK = { haiku: 0, sonnet: 1, opus: 2 }
    if (byMember) {
      if (callerL.life === 'short') fail('a short helper cannot start helpers: do the work yourself, or report to ' + (callerL['chatdeck.starter'] || 'the lead') + ' that it is too big')
      if (helper !== 'short') fail('a member starts only short helpers: team start <name> "<what>" --helper short --task <your T id, or a title for a subtask>. For a new member ask the lead.')
      if (!taskFlag) fail('a helper you start needs a board task: --task <your own T id>, or --task "<title>" for a subtask you add')
      if (wantModel && callerL['chatdeck.model'] in MODEL_RANK && MODEL_RANK[wantModel] > MODEL_RANK[callerL['chatdeck.model']]) fail('a helper never uses a larger model than yours (' + callerL['chatdeck.model'] + '): --model ' + wantModel + ' is refused')
      const cap = Math.max(0, Number(healConfig().member_helpers ?? 2)), live = rosterOf().filter((m) => isUp(m) && m.labels.life === 'short' && m.labels['chatdeck.starter'] === myName)
      if (live.length >= cap) fail('you already have ' + live.length + ' live helper' + (live.length === 1 ? '' : 's') + ' (' + live.map(nameOf).join(', ') + '); the limit is ' + cap + '. Wait for one to finish: team accept its task ends it.')
    }
    // Held until the usage limit resets: the watchdog runs the same command then, and it is checked again.
    if (afterReset) { holdCommand(name, task); return }
    rosterOf(); if (rosterGap) fail(NO_ANSWER) // one of that name may be running
    // A1 item 5: a helper starts with its starter's kit (MCP servers and artifacts too) unless --with or --all-tools says otherwise;
    // a relative --with (+x, -x) is taken from that kit. Started by the person: no parent, so lean. An unrecorded kit counts as lean, never all.
    const parentKit = helper && !byYou ? (kitsOf(teamId)[myName] || 'lean') : null
    // Item 6 (A34): the role's preset kit (roles.mjs, chatdeck-data/roles.json) applies unless --with or --all-tools is given.
    const preset = !withFlag && !allTools && roleFlag ? presetFor(roleFlag, HOME) : null
    const serversNow = () => mcpServersOf(teamId, (teamInfo(teamId) || {}).cwd, false)
    const presetUse = preset ? usablePreset(preset.kit, (n) => /^mcp$/i.test(n) || !!findMcp(serversNow(), n)) : null
    const withSpec = withFlag || (presetUse && presetUse.spec) || undefined
    const kit = allTools ? 'all' : parentKit && !withSpec ? parentKit : parseKit(withSpec, parentKit || 'lean', serversNow)
    const kitWarnings = [...briefKitGaps(teamId, task, kit), ...pilotWarnings(teamId, kit, helper), ...(presetUse && presetUse.dropped.length ? ['The ' + roleFlag + ' preset names MCP server' + (presetUse.dropped.length > 1 ? 's' : '') + ' this machine lacks (' + presetUse.dropped.join(', ') + '): left out.'] : [])]
    if (wantModel && !['haiku', 'sonnet', 'opus'].includes(wantModel)) fail('--model is haiku, sonnet or opus')
    if (wantEffort && !['low', 'medium', 'high', 'xhigh', 'max'].includes(wantEffort)) fail('--effort is low, medium, high, xhigh or max')
    if (rosterOf().some((m) => isUp(m) && nameOf(m) === name)) fail('there is already a member called ' + name + '. Give it work with team task add "<title>" --for ' + name)
    // --task T12: a task already on the board; check it before starting anyone.
    const existingTask = taskFlag && /^t\d+$/i.test(taskFlag) ? boardOf(teamId).tasks.find((t) => t.id === taskFlag.toUpperCase()) : null
    if (taskFlag && /^t\d+$/i.test(taskFlag) && !existingTask) fail('no task ' + taskFlag.toUpperCase() + ' on the board')
    if (existingTask && existingTask.after && !doneIdsOf(teamId).has(existingTask.after)) fail(existingTask.id + ' comes after ' + existingTask.after + ', which is not done yet. Start it once ' + existingTask.after + ' is done (team task show ' + existingTask.after + ')')
    if (isLocked(existingTask)) fail(existingTask.id + ' is locked until ' + new Date(existingTask.not_before).toLocaleString() + ' (--not-before): start it then')
    if (existingTask && existingTask.status === 'done') fail(existingTask.id + ' is already done')
    if (byLead && memberOwned(teamId, existingTask, myName, findMember)) { if (!(startReason && startReason.trim())) fail('Not started: ' + memberOwnedText(existingTask)); log(teamId, { kind: 'task', from: myName, to: 'board', text: 'lead started ' + name + ' on ' + existingTask.id + ', ' + existingTask.owner + '\'s: ' + startReason.trim().slice(0, 200), task: existingTask.id }) }
    // T220: a member may hand a helper a subtask of its own task (unowned or its own), not only a task it owns.
    const parentTask = existingTask && parentOf(existingTask) ? boardOf(teamId).tasks.find((x) => x.id === parentOf(existingTask)) : null
    const childOfMine = !!(parentTask && parentTask.owner === myName && (!existingTask.owner || existingTask.owner === myName))
    if (byMember && existingTask && existingTask.owner !== myName && !childOfMine) fail(existingTask.id + ' is not yours (' + (existingTask.owner || 'nobody') + '): a member hands helpers only its own tasks, or a new subtask (--task "<title>")')
    // T220 core 4: a helper part on a task in the caller's Doing is a child of it; nothing deeper than task, subtask, helper part.
    if (existingTask && helper && !byYou && existingTask.owner === myName && existingTask.status === 'doing') { const why = splitRefusal(boardOf(teamId).tasks, existingTask, myName, { kind: 'part' }); if (why) fail(why) }
    // The board task the member starts with: in its Doing before its first step, so it never has to ask for one.
    const giveTask = (who, dir) => {
      if (!taskFlag) return null
      // A1 item 5: a helper on the starter's own task in Doing gets a linked subtask; the task stays in the starter's Doing (no "needs a task" churn).
      if (existingTask && helper && !byYou && existingTask.owner === myName && existingTask.status === 'doing') {
        const sub = addTask(teamId, { title: existingTask.id + ' part: ' + shortTitle(task, 80), brief: 'Helper subtask of ' + existingTask.id + ' ("' + shortTitle(existingTask.title, 80) + '"), which stays with ' + myName + '. ' + task, owner: who, ...childFields(boardOf(teamId).tasks, existingTask, myName) }, myName)
        return changeTask(teamId, sub.id, { status: 'doing' }, myName, 'given to ' + who + ' as it started (part of ' + existingTask.id + ')')
      }
      if (existingTask) return changeTask(teamId, existingTask.id, { owner: who, status: 'doing', ...(existingTask.status === 'doing' && existingTask.owner !== who ? handedTo(existingTask, who, dir) : {}) }, myName, 'given to ' + who + ' as it started')
      // T220: a member's helper on a new titled subtask is a part of the member's one task in Doing (nested, rolled up, and its parent waits for it).
      const mineDoing = byMember ? boardOf(teamId).tasks.filter((x) => x.owner === myName && x.status === 'doing') : []
      const host = mineDoing.length === 1 && !splitRefusal(boardOf(teamId).tasks, mineDoing[0], myName, { kind: 'part' }) ? mineDoing[0] : null
      const t = addTask(teamId, { title: host ? host.id + ' part: ' + shortTitle(taskFlag, 70) : taskFlag, owner: who, ...(host ? childFields(boardOf(teamId).tasks, host, myName) : {}) }, myName)
      return changeTask(teamId, t.id, { status: 'doing' }, myName, 'given to ' + who + ' as it started')
    }
    // Reuse an idle worker when Jev thinks one fits: one with nothing else on the board, also for a helper start (the reused member does the
    // task and stays a member). The role and model asked for are hints in Jev's criteria, not filters. Never with --new: a lead that names a
    // new member usually has plans for the idle ones. When the check does not run or ends in "new", the reason is logged (kind reuse-skip).
    // T220 (C's merge rule): a code subtask's worktree starts on its parent's branch (the parent owner's worktree HEAD), so the parent's owner can merge it.
    const baseParent = existingTask ? (parentTask || (helper && !byYou && existingTask.owner === myName && existingTask.status === 'doing' ? existingTask : null)) : null
    const fromRef = (() => { if (!baseParent || !baseParent.owner) return null; const wd = workFolderOf(teamId, baseParent); if (!wd) return null; const b = git(wd, ['symbolic-ref', '--quiet', '--short', 'HEAD']); if (b.code === 0 && b.out) return b.out; const h = git(wd, ['rev-parse', 'HEAD']); return h.code === 0 ? h.out : null })()
    const openOn = (n) => boardOf(teamId).tasks.some((t) => t.owner === n && t.status !== 'done')
    const myWorktrees = worktreesOf(teamId)
    const repoRoot = wantWorktree ? (() => { const t = git(cwd, ['rev-parse', '--show-toplevel']); return t.code === 0 ? resolve(t.out).replace(/\\/g, '/') : null })() : null
    // With --worktree only an idle member that has its own worktree on the same repository, with nothing uncommitted in it, can take over (it moves to a new branch there).
    const wtOf = (m) => { const w = myWorktrees[nameOf(m)]; return w && repoRoot && w.root === repoRoot ? w : null }
    const idle = idleWorkers(rosterOf(), { nameOf, openOn, wantWorktree, worktreeOk: (m) => wtOf(m) && (worktreeFiles(wtOf(m)) || {}).clean })
    const skipWhy = reuseSkip({ byYou, forceNew, jev: jevOn(), idle: idle.length })
    const reuseDropped = [] // idle members left out of Jev's question because the task would not fit their context window
    const noReuse = (why, reason) => log(teamId, { kind: 'reuse-skip', from: myName, to: name, text: task.slice(0, 120), ...(helper ? { life: 'helper' } : {}), route: { choice: 'new', why, ...(reason ? { reason } : {}) } })
    if (skipWhy) noReuse(skipWhy, skipReasonOf({ route: { why: skipWhy } })) // T210 item 6: every skipped check is logged, a start by the person too
    if (!skipWhy) {
      const criteria = { new: 'Nobody idle fits this task well: start a new worker for it.' }
      const taskText = task + ' ' + startCtx.map((f) => f.path.replace(/^.*\/mods\//, 'mods/')).join(' ')
      const facts = {}
      const tkR = await taskTokens({ text: task, files: startCtx }) // T212: the task's size, counted or estimated; a member's own context comes from its status JSON (real tokens), the transcript size only when there is none
      for (const m of idle) {
        const kbc = contextOf(m.address, m.labels), mc = memberContext(readJson(join(HOME, 'chatdeck-data', 'sessions', m.address + '.json'), null))
        const c = mc ? { kb: kbc ? kbc.kb : null, turns: kbc ? kbc.turns : null, tokens: mc.tokens } : kbc
        const fit = mc ? reuseFit({ model: m.labels['chatdeck.model'] ? COUNT_MODEL[m.labels['chatdeck.model']] || m.labels['chatdeck.model'] : '', memberTokens: mc.tokens, taskTokens: tkR.tokens, window: mc.window, budget: CTX.budget }) : null
        if (mc && fit.total >= mc.window * 0.95) { reuseDropped.push(nameOf(m)); continue } // the task cannot fit what it already holds: not offered
        const wf = worktreeFiles(myWorktrees[nameOf(m)]), ov = wf ? taskOverlap(wf.files, taskText) : null
        facts[nameOf(m)] = { c, ov, files: wf ? wf.files.length : null, fit }
        criteria[nameOf(m)] = 'Idle ' + (m.labels.role || 'worker') + '. Last task: ' + (m.labels['chatdeck.task'] || 'unknown')
          + (c ? '. Context: ' + (c.tokens != null ? Math.round(c.tokens / 1000) + 'k tokens (real), the task adds about ' + Math.round(tkR.tokens / 1000) + 'k (' + tkR.source + ')' : c.kb + ' KB') + (c.turns != null ? ', ' + c.turns + ' turns' : '') + (largeContext(c) ? ' (large and stale: prefer a new worker unless the overlap is high)' : '') : '')
          + (fit && fit.text ? '. Cost of reusing it: ' + fit.text : '')
          + (ov != null ? '. Files it changed: ' + facts[nameOf(m)].files + ', of which the new task names ' + ov : '')
          + askedHint(m, { role: roleFlag, model: wantModel })
      }
      const r = await ask({ task: task.slice(0, 4000) }, { pick: { type: 'choice', instructions: REUSE_INSTRUCTIONS + (helper ? ' This start is a short helper.' : ''), criteria } })
      const c = 'fail' in r ? r : readChoice(r.answers.pick, criteria)
      if (!('fail' in c) && c.choice !== 'new') {
        const m = findMember(c.choice)
        // A worktree member takes the task on a new branch in its own worktree (it was checked clean above); the branch it leaves keeps its commits.
        let moved = ''
        if (wantWorktree) {
          const w = wtOf(m), sb = fromRef ? { ref: fromRef, installed: false } : startBase(w.path), base = sb.ref // T220: a code subtask builds on its parent's branch
          const br = 'work/' + (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'task') + '-' + now().slice(5, 10).replace('-', '')
          const sw = git(w.path, ['switch', '-c', br, base]); if (sw.code === 0) moved = '\nYour worktree ' + w.path + ' is now on a new branch ' + br + ' (from ' + (sb.installed ? 'the installed commit ' + base.slice(0, 9) : base) + '); your earlier branch keeps its commits. Commit here as before.'
          else { const sw2 = git(w.path, ['switch', '--detach', base]); moved = sw2.code === 0 ? '\nYour worktree ' + w.path + ' is now detached at ' + base + '; make a new branch for this task (git switch -c <branch>). Your earlier branch keeps its commits.' : '\nYour worktree ' + w.path + ' is STILL on your earlier branch: git could not switch it (' + ((sw2.err || sw2.out || '').split('\n')[0].slice(0, 160) || 'no reason given') + '). Make a new branch from ' + base + ' before you change anything.' }
        }
        const bt = giveTask(nameOf(m), workFolderOf(teamId, { owner: nameOf(m) }) || cwd)
        noteCause(teamId, nameOf(m), 'task', myName)
        const nextText = 'Next task from ' + myName + ': ' + task + contextBlock(startCtx) + specLine(bt) + moved + (bt ? '\nIt is on the board as ' + bt.id + ', already in your Doing: finish it with team task done ' + bt.id + ' "<result>".' : '')
        const toldR = hc(['send', m.address, nextText]).code === 0; if (!toldR) { addFyi(teamId, { to: nameOf(m), from: myName, text: nextText }); ensureWatchdog(teamId) }
        hc(['label', m.address, 'chatdeck.task=' + task.slice(0, 200)])
        log(teamId, { kind: 'reuse', from: myName, to: nameOf(m), text: task, ...(bt ? { task: bt.id } : {}), route: { choice: 'reuse', p: Number(c.p.toFixed(2)), why: 'Last task: ' + (m.labels['chatdeck.task'] || '?'), ...(facts[nameOf(m)] ? { kb: (facts[nameOf(m)].c || {}).kb, turns: (facts[nameOf(m)].c || {}).turns, tokens: (facts[nameOf(m)].c || {}).tokens, task_tokens: tkR.tokens, tokens_source: tkR.source, ...((facts[nameOf(m)].fit || {}).tierJump ? { tier_jump: true } : {}), ...((facts[nameOf(m)].fit || {}).windowNear ? { window_near: true } : {}), overlap: facts[nameOf(m)].ov } : {}) } })
        out({ reused: nameOf(m), address: m.address, ...(bt ? { task: bt.id } : {}), note: name + ' was not started: Jev gave this to the idle ' + nameOf(m) + ', whose last task fits. If ' + nameOf(m) + ' should stay free for other work, start ' + name + ' anyway with --new.' + (toldR ? '' : ' ' + nameOf(m) + ' was NOT told yet (it may be waiting on a question or permission): it gets the task with its next message or step.') })
        return
      }
      noReuse('fail' in c ? 'Jev gave no answer (' + c.fail + '): started new' : 'Jev: nobody idle fits (p ' + Number(c.p.toFixed(2)) + ')', 'fail' in c ? 'jev-no-answer' : 'jev-said-new')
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
    if (wantWorktree) { const w = makeWorktree(teamId, name, cwd, fromRef); if (w.error) fail('--worktree: ' + w.error); worktree = w; cwd = w.path; if (w.created) did('the worktree ' + w.path + ' was made (the next try uses it; team worktrees --remove ' + name + ' takes it away)') }
    const pick = wantModel && wantEffort ? { model: wantModel, effort: wantEffort, why: 'set by you', p: null, by: 'you' } : await pickModel(task, role, startCtx)
    if (wantModel) pick.model = wantModel
    if (byMember && callerL['chatdeck.model'] in MODEL_RANK && MODEL_RANK[pick.model] > MODEL_RANK[callerL['chatdeck.model']]) { pick.model = callerL['chatdeck.model']; pick.why = (pick.why ? pick.why + '; ' : '') + 'capped at the model of ' + myName }
    if (wantEffort) pick.effort = wantEffort
    if (wantModel || wantEffort) { pick.why = 'set by you' + (wantModel && wantEffort ? '' : pick.by === 'jev' ? '; Jev picked the rest' : '; default for the rest'); pick.by = 'you' }
    if (pick.tokens == null) { const tk0 = await taskTokens({ text: task, files: startCtx }); pick.tokens = tk0.tokens; pick.tokenSource = tk0.source } // both --model and --effort given: no pick ran
    noteTier(pick)
    // T212: the usage hold weighs the task's size; the task alone against the model's window (a member starts empty, so only a very large task matters here).
    const uNow = usage(), holdA = holdAdvice(uNow.known ? uNow.advice : 'ok', pick.tokens, pick.tokenSource, uNow.fiveHour && uNow.fiveHour.resetsIn)
    const winNote = pick.tokens >= CTX.budget * TIER_NEAR ? 'The task alone starts at about ' + Math.round(pick.tokens / 1000) + 'k tokens (' + pick.tokenSource + '), near the team\'s ' + Math.round(CTX.budget / 1000) + 'k compaction budget: split it or name fewer files, or the member is asked to checkpoint almost at once.' : ''
    const lead = info.lead || 'the lead'
    const leadLive = info.lead && (() => { const g = hcJson(['get', info.lead]); const x = g && (g.terminal || g); return x && x.state === 'live' })()
    const before = existingTask ? { owner: existingTask.owner, status: existingTask.status, base: existingTask.base, takenAt: existingTask.takenAt, former: existingTask.former } : null
    const boardTask = giveTask(name, cwd)
    const s = spawnClaude({ id: teamId, name, role, life: helper || 'worker', model: pick.model, effort: pick.effort, prompt: workerPrompt(teamId, info, name, role, task + contextBlock(startCtx) + specLine(boardTask), lead, { boardTask, worktree, short: helper === 'short', starter: byMember ? myName : undefined }), cwd, outlive: true, parent: byYou && leadLive ? info.lead : undefined, picked: pick.by, kit, deny, noParent, starter: byMember ? myName : undefined })
    if (!s.ok) {
      // Leave the board as it was: a new task goes, an existing one goes back to its owner and column.
      if (boardTask && before && boardTask.id === existingTask.id) changeTask(teamId, boardTask.id, before, myName, name + ' could not start')
      else if (boardTask) removeTask(teamId, boardTask.id)
      fail('could not start ' + name + ': ' + s.raw.stderr.trim())
    }
    // The label is what the sidebar shows: the board title where there is one on the system team (its tasks are long instructions), else the task.
    hc(['label', s.address, 'chatdeck.task=' + (info.system && taskFlag && !/^t\d+$/i.test(taskFlag) ? taskFlag : task).slice(0, 200)])
    // Tell the lead about a member the person added, so it plans with it instead of starting a duplicate.
    if (byYou && leadLive) tellOr(info.lead, 'lead', 'you', 'The person added "' + name + '" (' + role + ', ' + pick.model + ' · ' + pick.effort + ') to the team. Its responsibility: ' + task + (boardTask ? '\nIt started on ' + boardTask.id + '.' : '') + '\nIt reports to you; give it work with "team task add \"<title>\" --for ' + name + '" and include it in your plan.')
    log(teamId, { kind: 'start', from: myName, to: name, address: s.address, session: s.session, ...(deny ? { deny } : {}), role, life: helper || 'worker', ...(forceNew ? { flags: { new: true } } : {}), ...(byMember ? { starter: myName } : {}), model: pick.model, effort: pick.effort, kit, ...(preset ? { preset: roleFlag + ': ' + preset.kit } : {}), text: task, ...(startReason ? { reason: startReason } : {}), ...(worktree && worktree.author ? { author: worktree.author } : {}), ...(boardTask ? { task: boardTask.id } : {}), ...(worktree ? { worktree: worktree.path.replace(/\\/g, '/') } : {}), route: { choice: 'model', p: pick.p, why: pick.why, score: pick.score, conf: pick.conf, tokens: pick.tokens, tokens_source: pick.tokenSource, ...(holdA.text ? { usage_advice: uNow.advice, usage_hold: holdA.hold } : {}), ...(reuseDropped.length ? { no_fit: reuseDropped } : {}) } })
    if (byMember) addFyi(teamId, { from: myName, to: 'lead', text: 'started helper ' + name + ' (' + pick.model + ') on ' + (boardTask ? boardTask.id + ' ' : '') + '"' + shortTitle(task, 70) + '"; its result goes to ' + myName })
    if (boardTask) log(teamId, { kind: 'task', from: myName, to: name, text: boardTask.id + (existingTask ? ' given to ' + name + ' as it started: ' : ' added and started: ') + shortTitle(boardTask.title), task: boardTask.id })
    out({ started: name, address: s.address, model: pick.model, effort: pick.effort, kit, ...(parentKit && !withSpec && !allTools ? { kitFrom: myName } : {}), ...(preset ? { rolePreset: roleFlag + ' → ' + (presetUse.spec || 'none') } : {}), ...(kitWarnings.length ? { kitWarnings } : {}), ...(holdA.text ? { usageNote: holdA.text } : {}), ...(winNote ? { sizeNote: winNote } : {}), ...(scoutFile ? { scout: scoutFile, next: 'When it is done (team accept its task), pass the file to the members that follow: team start/send/task add ... --context ' + scoutFile } : {}), ...(boardTask ? { task: boardTask.id + ' (in its Doing)' } : { tip: 'Next time add --task "<board title>" so it starts with its task instead of asking you for one.' }), ...(worktree ? { worktree: worktree.path.replace(/\\/g, '/') } : {}), ...(worktree && worktree.created && !s.trusted ? { warning: 'A new folder: Claude Code asks once whether to trust it, and ' + name + ' waits at that prompt until the person answers it in ' + name + '\'s terminal (Coordination shows it as stuck on a prompt). Tell the person.' } : {}) })
    return
  }
  const isLead = () => labelsOf(myTerm).role === 'lead'
  const byPersonCall = !myTerm || !labelsOf(myTerm).team
  if (cmd === 'watch') { out({ watchdog: ensureWatchdog(teamId) }); return }
  if (afterReset && cmd === 'send' && foreignTeam) fail('a message to another team is not held for a reset: it waits for that lead\'s next turn anyway. Send it without --after-reset')
  // Its flags are checked now, not when it goes out hours later.
  if (afterReset && cmd === 'send') { const s = rawArgs.filter((x) => /^--[a-z][a-z-]*$/i.test(x) && !/^--(direct|fyi|expect|re|context|no-task|now|queue|correction|after-reset|from|team|json)$/.test(x)); if (s.length) fail('send does not know ' + s.join(', ') + '. Quote a text that holds one') }
  if (afterReset && cmd === 'send') { holdCommand(rawArgs[0], rawArgs.filter((a) => !a.startsWith('--')).slice(1).join(' ')); return }
  // T92: the wake ledger: who woke, why, tokens; nudge payoff; Jev override rate. Measuring only (bin/wakes.mjs).
  // T94: offline tuning report. Replays logged nudges against candidate timers; prints a recommendation, changes nothing.
  if (cmd === 'tune') {
    if (!has('--replay')) fail('team tune needs --replay: team tune --replay [--since 14d] [--all] [--json]')
    const sinceArg = flag('--since') || '14d', since = Date.parse(sinceOf(sinceArg))
    const ids = has('--all') ? readdirSync(join(HOME, 'chatdeck-data', 'teams')).filter((d) => !d.startsWith('selftest-')) : [teamId]
    const wk = []; for (const i of ids) wk.push(...readWakes(i, since))
    const rep = replayOf(wk)
    out(has('--json') ? rep : formatReplay(rep, (ids.length === 1 ? 'Team ' + ids[0] : ids.length + ' teams') + ', since ' + sinceArg)); return
  }
  // T167: auto-approval's switch (the kill switch) and its log.
  if (cmd === 'autoapprove') {
    const all = has('--all'), sub = argv.shift() || 'status'
    if (sub === 'status') {
      const ids = all ? readdirSync(join(HOME, 'chatdeck-data', 'teams')).filter((d) => !d.startsWith('selftest-')) : [teamId]
      const day = Date.now() - 86400000
      out({ file: stateFile(HOME), teams: ids.map((i) => { const st = switchState(HOME, i), L = readAuto(HOME, i, day); return { team: i, on: st.on, why: st.why, today: { approved: L.filter((x) => x.verdict === 'approve').length, toPerson: L.filter((x) => x.verdict !== 'approve').length } } }),
        note: 'Off stops every auto-approval (Tier 1 rules and the Tier 2 judge); the gate\'s Tier 0 fixes stay. team autoapprove off [--all] | on [--all]' }); return
    }
    if (sub !== 'on' && sub !== 'off') fail('team autoapprove [status] | on | off [--all]')
    if (sub === 'on' && !isLead() && !byPersonCall) fail('auto-approval is turned on by the lead (on the person\'s word) or by the person, never by a member for itself. Turning it off is open to anyone: team autoapprove off')
    if (!all && !teamId) fail('no team: run it in a team, or say --all')
    let j; try { j = setSwitch(HOME, { team: all ? null : teamId, on: sub === 'on', by: myName }) } catch (e) { fail(String(e.message)) }
    if (teamId) log(teamId, { kind: 'policy', from: myName, to: 'board', text: 'auto-approval ' + sub + (all ? ' for all teams' : '') })
    out({ ok: true, global: j.global, teams: j.teams, now: switchState(HOME, teamId || '').why }); return
  }
  if (cmd === 'approvals') {
    if (!has('--auto')) fail('team approvals --auto [--since 1d] [--all] [--json]')
    const sinceArg = flag('--since') || '1d', since = Date.parse(sinceOf(sinceArg))
    const ids = has('--all') ? readdirSync(join(HOME, 'chatdeck-data', 'teams')).filter((d) => !d.startsWith('selftest-')) : [teamId]
    const L = ids.flatMap((i) => readAuto(HOME, i, since).map((x) => ({ team: i, ...x }))).sort((a, b) => (a.t < b.t ? -1 : 1))
    if (has('--json')) { out({ since: new Date(since).toISOString(), entries: L }); return }
    const ap = L.filter((x) => x.verdict === 'approve').length
    process.stdout.write('Auto-approval, ' + (ids.length === 1 ? 'team ' + ids[0] : ids.length + ' teams') + ', since ' + sinceArg + ': ' + ap + ' approved, ' + (L.length - ap) + ' sent to the person.\n'
      + L.map((x) => localTime(x.t, 5) + '  ' + (x.verdict === 'approve' ? 'APPROVED ' : 'person   ') + ' ' + (ids.length > 1 ? x.team + '/' : '') + x.member + '  ' + x.tool + '  tier ' + x.tier + ' ' + (x.rule || '') + ': ' + String(x.reason || '').slice(0, 100) + '\n      ' + String(x.input || '').replace(/\s+/g, ' ').slice(0, 220)).join('\n') + (L.length ? '\n' : ''))
    return
  }
  if (cmd === 'usage' && has('--prompts')) {
    const sinceArg = flag('--since') || '7d', since = Date.parse(sinceOf(sinceArg)), all = has('--all')
    let ents = []; try { ents = parseLines(readFileSync(join(HOME, 'chatdeck-data', 'approvals.jsonl'), 'utf8')) } catch {}
    const rep = promptsRollup(ents, { from: since, team: all ? null : teamId })
    out(has('--json') ? rep : promptsText(rep, (all ? 'all teams' : 'team ' + teamId) + ', since ' + sinceArg)); return
  }
  if (cmd === 'usage' && has('--wakes')) {
    const sinceArg = flag('--since') || '7d', since = Date.parse(sinceOf(sinceArg))
    const ids = has('--all') ? readdirSync(join(HOME, 'chatdeck-data', 'teams')).filter((d) => !d.startsWith('selftest-')) : [teamId]
    const wk = [], lg = []
    for (const i of ids) { wk.push(...readWakes(i, since)); lg.push(...readLog(i).filter((e) => Date.parse(e.t) >= since)) }
    const rep = reportOf(wk, lg)
    out(has('--json') ? rep : formatReport(rep, (ids.length === 1 ? 'Team ' + ids[0] : ids.length + ' teams') + ', since ' + sinceArg)); return
  }
  if (cmd === 'usage') { const u = usage(); out({ ...u, held: holdsOf(teamId).filter((h) => h.status === 'held').length }); return }
  if (cmd === 'holds') {
    const cancel = flag('--cancel')
    if (cancel) { const was = holdsOf(teamId).find((x) => x.id === cancel.toUpperCase()); if (was && was.status !== 'held') fail(was.id + ' is no longer held: it ' + (was.status === 'cancelled' ? 'was cancelled' : 'already ran')); const h = updateHold(teamId, cancel.toUpperCase(), { status: 'cancelled', doneAt: now() }); if (!h) fail('no hold ' + cancel); log(teamId, { kind: 'hold', from: myName, to: h.args[0], text: 'cancelled ' + h.id }); out({ cancelled: h.id }); return }
    const all = has('--all'); noStray('holds', '--all, --cancel <id>'); out(holdsOf(teamId).filter((h) => all || h.status === 'held')); return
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
    let id = null, lost = 'no team'; if (teamId) { try { id = recordCheck(checksFile(dirOf(teamId), myName), rec) } catch (e) { lost = String(e.message || e) } }
    process.stderr.write('\nteam check: exit ' + r.exit + (r.signal ? ' (' + r.signal + ')' : '') + ', ' + Math.round(r.ms / 100) / 10 + ' s' + (id ? ', recorded as ' + id + (rec.task ? ' for ' + rec.task : '') : ', NOT recorded (' + lost + ')') + '\n')
    process.exit(r.exit)
  }
  // T211 item 2: team test <script...>: each test runs alone under a stripped environment (PATH, HOME, TMPDIR, a fresh temp HERDR_APP_HOME,
  // CHATDECK_AW_TEST=1), so nothing a member's session carries (CHATDECK_*, HERDR_APP_HOME) reaches the real team folder, and no unset loop is
  // needed. Each run is recorded like team check. A bare name finds scripts/<name>, scripts/test-<name>.mjs.
  if (cmd === 'test') {
    const names = argv.filter((a) => !a.startsWith('--'))
    if (!names.length) fail('team test needs the tests: team test scripts/test-x.mjs [test-y ...] (each runs alone in a clean environment, recorded like team check)')
    const cwd = (() => { try { return realpathSync(process.cwd()) } catch { return process.cwd() } })(), top = gitTop(cwd) || cwd
    const mine = teamId ? boardOf(teamId).tasks.filter((t) => t.owner === myName && t.status === 'doing') : []
    const find = (n) => [n, join('scripts', n), join('scripts', n + '.mjs'), join('scripts', 'test-' + n + '.mjs')].map((x) => resolve(top, x)).find((x) => existsSync(x) && statSync(x).isFile())
    let worst = 0; const lines = []
    for (const n of names) {
      const file = find(n); if (!file) { lines.push('missing ' + n); worst = worst || 2; continue }
      const tmpT = realpathSync(mkdtempSync(join(tmpdir(), 'teamtest-'))), r = runCheck(['node', file], top, { env: cleanTestEnv(process.env, tmpT) }); try { rmSync(tmpT, { recursive: true, force: true }) } catch {} // made for this run
      process.stdout.write(r.output)
      const rel = file.startsWith(top + sep) ? file.slice(top.length + 1) : file
      const rec = { at: now(), member: myName, task: mine[0] ? mine[0].id : null, cmd: 'team test ' + rel, exit: r.exit, tail: tailOf(r.output).split('\n').map(redact).join('\n'), cwd: top, top, head: headOf(top), tree: treeFingerprint(top), ms: r.ms, argv: ['node', rel], clean: true }
      let id = null, lost = 'no team'; if (teamId) { try { id = recordCheck(checksFile(dirOf(teamId), myName), rec) } catch (e) { lost = String(e.message || e) } }
      lines.push((r.exit === 0 ? 'ok   ' : 'FAIL ') + rel + ' (exit ' + r.exit + ', ' + Math.round(r.ms / 100) / 10 + ' s' + (id ? ', ' + id : teamId ? ', NOT recorded: ' + lost : '') + ')')
      if (r.exit) worst = r.exit
    }
    process.stderr.write('\nteam test (clean environment, temp HERDR_APP_HOME):\n' + lines.join('\n') + '\n')
    process.exit(worst)
  }
  // team policy: standing authorizations (bin/policy.mjs). Added by the lead after the person said yes, or by the person; never for push, pr, merge or release.
  if (cmd === 'policy') {
    const sub = argv.shift() || 'list', pf = policyFile(HOME)
    if (sub === 'list') { const all = has('--all'), json = has('--json'); const ps = readPolicies(pf); out(json ? { policies: ps, uses: usesOf(HOME) } : policyText(ps, usesOf(HOME), { all })); return }
    if (sub === 'propose') { out(policyProposal().text); return }
    if (sub === 'add') {
      if (!isLead() && !byPersonCall) fail('a standing authorization is added by the lead (after the person said yes to a team ask) or by the person; this is a convention like team decided, checked by the label of the calling terminal. Ask your lead: team report "..."')
      const path = flag('--path'), branch = flag('--branch'), dataFile = flag('--data-file'), expires = flag('--expires'), note = flag('--note'), cond = flag('--if'), anyTeam = has('--any-team')
      const kind = argv.shift(); if (!kind) fail('team policy add <install|rm|trust> [--path <folder>] [--branch <pattern>] [--data-file config.json] [--if tests-green,backup-made] [--expires 7d] [--note "..."] [--any-team]')
      let p; try { p = addPolicy(pf, { kind, team: anyTeam ? null : teamId, anyTeam, path, branch, dataFile, conditions: cond ? cond.split(',') : [], expires, by: myName, note, home: homedir(), appHome: HOME }) } catch (e) { fail(String(e.message)) }
      log(teamId, { kind: 'policy', from: myName, to: 'board', text: 'standing authorization ' + p.id + ' added: ' + policyText([p], []) })
      out({ added: p.id, policy: p, note: 'Used by the gate (install, rm under its path) and team install-dev (branch scope). Revoke any time: team policy revoke ' + p.id }); return
    }
    if (sub === 'revoke') { const id = argv.shift(); if (!id) fail('team policy revoke <id>'); try { const p = revokePolicy(pf, id, myName); log(teamId, { kind: 'policy', from: myName, to: 'board', text: 'standing authorization ' + p.id + ' revoked' }); out({ revoked: p.id }) } catch (e) { fail(String(e.message)) } return }
    fail('team policy list [--all] | propose | add <install|rm> ... | revoke <id>')
  }
  // A1 item 4: team ship <branch...>: the branches merged onto installed.json's commit in a fresh worktree (bin/ship.mjs), then the
  // install-dev path below on the merged branch ship/<stamp>, with the installed commit as its base: all suites, install, smoke, one report.
  // A standing policy must cover every branch shipped (not the ship/ name); without permission it is a dry run that says what is missing.
  // T211 item 6: a task added with --no-install is installed by another task: install-dev and ship (not their dry runs) are refused for its owner.
  if ((cmd === 'ship' || cmd === 'install-dev') && teamId && !argv.includes('--dry') && !argv.includes('--dry-run')) {
    const bd = boardOf(teamId), ni = bd.tasks.find((t) => t.owner === myName && t.status === 'doing' && (t.no_install || t.parent))
    if (ni && ni.parent) { const p = bd.tasks.find((x) => x.id === ni.parent); fail('Not installed: ' + ni.id + ' is a subtask of ' + ni.parent + ': subtasks never install. ' + ((p && p.owner) || 'The parent\'s owner') + ' merges your branch (team task merge ' + ni.id + ') and ' + (ni.root || ni.parent) + ' installs once. Finish with team task done ' + ni.id + ' "<result>" --commit <sha>. (team ' + cmd + ' --dry still works.)') }
    if (ni) {
      const next = bd.tasks.filter((t) => t.after && t.after.toUpperCase() === ni.id.toUpperCase() && t.status !== 'done').map((t) => t.id + (t.owner ? ' (' + t.owner + ')' : ''))
      fail('Not installed: ' + ni.id + ' was added with --no-install: ' + (next.length ? next.join(', ') + ' installs it' : 'another task installs it') + '. Finish with team task done ' + ni.id + ' "<result>" --commit <sha> and name the branch. (team ' + cmd + ' --dry still works.)')
    }
  }
  let shipCtx = null
  if (cmd === 'ship') {
    const dryShip = dryFlag(); noStray('ship', '--dry')
    const branches = argv.filter((a) => !a.startsWith('--'))
    if (!branches.length) fail('team ship needs the branches: team ship feat/a fix/b [--dry]. They are merged in that order onto the installed commit, tested, installed and smoke-checked.')
    const repo = gitTop(process.cwd()); if (!repo) fail('run it from the repository (your worktree)')
    const prev = readInstalled(), base = prev && prev.commit && spawnSync('git', ['-C', repo, 'cat-file', '-e', prev.commit + '^{commit}']).status === 0 ? prev.commit : null
    if (!base) fail('team ship builds on the installed commit, and ' + (prev && prev.commit ? 'installed.json\'s ' + String(prev.commit).slice(0, 9) + ' is not in this repository' : 'there is no installed.json yet') + ': use team install-dev <branch> --base <ref> instead')
    const { prepareShip } = await import('./ship.mjs')
    const m = prepareShip(repo, base, branches)
    if (!m.ok) { log(teamId, { kind: 'task', from: myName, to: 'board', text: 'ship ' + branches.join(' ') + ': stopped: ' + String(m.stopped || '').slice(0, 160) }); out(installText('ship ' + branches.join(' '), m)); process.exitCode = 1; return }
    shipCtx = { repo, base, sources: branches, steps: [{ step: 'ship', ok: true, detail: branches.join(', ') + ' merged onto the installed commit ' + base.slice(0, 9) + ' (' + (prev.branch || '?') + ') as ' + m.branch }, ...m.steps], path: m.path, branch: m.branch }
    argv.length = 0; argv.push(m.branch); if (dryShip) argv.push('--dry-run')
    cmd = 'install-dev'
  }
  // team install-dev / team release: outward steps as commands. The permission is read here, from the person's decisions, as the gate reads it.
  if (cmd === 'install-dev' || cmd === 'release') {
    if (cmd === 'release' && dryFlag()) fail('team release has no dry run: it would push, open the PR and release. team install-dev <branch> --dry-run runs the tests and a scratch install')
    { const known = cmd === 'release' ? ['--as', '--wait', '--resume', '--fresh'] : ['--dry', '--dry-run', '--base', '--force', '--skip-tests', '--replace', '--resume', '--fresh'], s = argv.filter((x) => /^--/.test(x) && !known.includes(x)); if (s.length) fail(cmd + ' does not know ' + s.join(', ') + '. Flags: ' + known.join(', ')) }
    if (!gitTop(process.cwd())) fail('run it from the repository (your worktree)') // before a permission is counted as used
    const kinds = allowedKinds(decisionsOf(teamId))
    const needed = cmd === 'release' ? KINDS_NEEDED : ['install']
    let dry = cmd === 'install-dev' && dryFlag(), dryFallback = null
    let missing = dry ? [] : needed.filter((k) => !kinds.has(k)), usedPolicy = null
    const as = flag('--as'), baseRef = flag('--base'), waitMin = Number(flag('--wait')) || undefined, force = has('--force'), skipTests = has('--skip-tests')
    const arg = argv.find((a) => !a.startsWith('--')) // the branch or the version: after the flags, so a flag's value is not taken for it
    if (!arg) fail(cmd === 'release' ? 'team release needs a version: team release 0.1.21 [--as <gh user>]' : 'team install-dev needs a branch: team install-dev feat/x [--dry-run]')
    // A standing authorization for install (a branch pattern, with its conditions) stands in for the person's say-so; it guarantees tests and a backup, so --skip-tests is not covered. Never for release.
    if (missing.length && cmd === 'install-dev' && !skipTests && !force) { // --skip-tests and --force skip what the policy relies on: the person says so instead
      const pols = readPolicies(policyFile(HOME)), cov = (shipCtx ? shipCtx.sources : [arg]).map((b) => policyCovers(pols, { kind: 'install', branch: b, team: teamId }))
      usedPolicy = cov.every(Boolean) ? cov[0] : null; if (usedPolicy) { missing = []; policyUse(HOME, { policy: usedPolicy.id, kind: 'install', branch: arg, team: teamId, member: myName, via: 'install-dev' }); log(teamId, { kind: 'policy', from: myName, to: 'board', text: 'standing authorization ' + usedPolicy.id + ' let install-dev ' + arg + ' go ahead' }) } }
    let usedApproval = null
    if (missing.length && cmd === 'release') usedApproval = releaseApprovalFor(teamId, gitTop(process.cwd()), pendingReleaseApprovals(decisionsOf(teamId)), missing)
    if (usedApproval) { missing = []; log(teamId, { kind: 'policy', from: myName, to: 'board', text: 'approval of ' + usedApproval + ' let release ' + arg + ' push, open the PR and release (once)' }) }
    // A1 item 4: install-dev without permission does the dry run (tests, scratch install) and says what is missing; it installs nothing.
    if (missing.length && cmd === 'install-dev' && !skipTests && !force) { dryFallback = missing; missing = []; dry = true } // --skip-tests/--force without permission stay refused
    if (missing.length) fail('Not run: ' + cmd + ' needs the person\'s permission for ' + missing.join(', ') + ', which they have not given. Ask them in your chat (or put a question to the lead with team report), then record it with: team decided "allow ' + missing.join(', ') + '"' + (cmd === 'install-dev' ? '. team install-dev ' + arg + ' --dry-run needs none: it runs the tests and a scratch install and touches nothing.' : ''))
    const repo = gitTop(process.cwd()); if (!repo) fail('run it from the repository (your worktree)')
    // B6: without --base, install-dev starts from what the last install-dev recorded (installed.json), so the installed state never has to be rebuilt by hand.
    // T208: two installs at once both read installed.json before either wrote it; the lock covers read, check, copy and write.
    if (cmd === 'install-dev') { const lk = acquireLock(HOME); if (!lk.ok) { if (shipCtx) { const { finishShip } = await import('./ship.mjs'); finishShip(shipCtx.repo, shipCtx.path, shipCtx.branch, false) } fail(lk.text) } process.on('exit', lk.release) }
    const prevInstall = cmd === 'install-dev' ? readInstalled() : null
    const recorded = prevInstall && prevInstall.commit && spawnSync('git', ['-C', repo, 'cat-file', '-e', prevInstall.commit + '^{commit}']).status === 0 ? prevInstall.commit : null
    const useBase = baseRef || (shipCtx && shipCtx.base) || recorded || undefined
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
      : installDev(repo, arg, HOME, { base: useBase, force, replace: has('--replace'), installed: cmd === 'install-dev' && prevInstall ? prevInstall.commit : null, dryOnly: dry, skipTests, journal: jr })
    if (jr) { jr.finish(r.ok); if (jr.resumed) r.steps.unshift({ step: 'resume', ok: true, detail: 'continuing an unfinished run: steps it finished are skipped' }); else if (jr.why) r.steps.unshift({ step: 'journal', ok: true, detail: jr.why }) }
    if (shipCtx) { r.steps.unshift(...shipCtx.steps); const { finishShip } = await import('./ship.mjs'); if (!finishShip(repo, shipCtx.path, shipCtx.branch, r.ok && !dry && !r.dryOnly)) r.steps.push({ step: 'tidy up', ok: false, detail: 'the worktree ' + shipCtx.path + ' could not be removed: git worktree remove --force it' }) }
    else if (cmd === 'install-dev' && !baseRef && recorded) r.steps.unshift({ step: 'base', ok: true, detail: 'from installed.json: ' + (prevInstall.branch || '?') + ' ' + recorded.slice(0, 9) + ' (installed ' + String(prevInstall.at || '').slice(0, 16) + ')' })
    // B6: what was installed is recorded, and the done tasks whose commits are in it become installed.
    if (cmd === 'install-dev' && r.ok && !dry && !r.dryOnly) {
      const full = r.commit || git(repo, ['rev-parse', arg + '^{commit}']).out // what was installed: the branch may have moved since
      if (full) { const mb = useBase || git(repo, ['merge-base', 'main', arg]).out; writeInstalled({ branch: arg, commit: full, base: mb || null, backup: r.backup || null, ...(shipCtx ? { shipped: shipCtx.sources } : {}) }); const revertedIds = []; const ids = markInstalled(teamId, repo, full, { branch: arg, by: myName, revertedOut: revertedIds }); try { const L = await import('./provlink.mjs'), db = (await import('./provdb.mjs')).openDb(HOME, { create: true }); if (db) L.recordInstall(db, repo, { commit: full, branch: arg, base: mb || null, backup: r.backup || null }) } catch {} /* D5: code history */ if (ids.length) { r.note = (r.note ? r.note + ' ' : '') + 'Marked installed: ' + ids.join(', ') + '.'; log(teamId, { kind: 'task', from: myName, to: 'board', text: 'installed ' + arg + ': ' + ids.join(', ') }) } if (revertedIds.length) r.note = (r.note ? r.note + ' ' : '') + 'Not marked installed, their change was taken out again (reverted): ' + revertedIds.join(', ') + '.' }
    }
    // Item 2 (A34): a real ship ends with ONE Release / Not yet card for the person. Release (answered by the person) records "approve release A<n>", the same approval `team release` takes.
    if (shipCtx && r.ok && !dry && !r.dryOnly) {
      try {
        const full = r.commit || git(repo, ['rev-parse', arg + '^{commit}']).out, asks = asksOf(teamId)
        const reqs = [...new Set(boardOf(teamId).tasks.filter((t) => t.request && t.stage !== 'released' && inRef(repo, t, full)).map((t) => t.request))].filter((a) => asks.some((x) => x.id === a))
        if (reqs.length && !questionsOf(teamId).some((x) => x.status === 'open' && x.ship && x.ship.commit === full)) {
          const reqLines = reqs.map((a) => a + ' "' + shortTitle((asks.find((x) => x.id === a) || {}).text || '', 70) + '"')
          const card = addQuestion(teamId, { style: 'card', q: shortTitle('Release ' + shipCtx.sources.join(', ') + '?', 79), why: 'Installed ' + full.slice(0, 9) + '; all suites passed, smoke ok.', options: ['Release', 'Not yet'], notes: ['Pushes, opens the PR and releases ' + reqs.join(', '), 'Stays installed only'], details: 'Shipped ' + shipCtx.sources.join(', ') + ' and installed it (' + full.slice(0, 9) + '). Release releases the work of ' + reqLines.join('; ') + '.', default: 'Not yet', reversible: false, deadline: new Date(Date.now() + 24 * 3600000).toISOString(), from: myName, by: myName, ship: { requests: reqs, branches: shipCtx.sources, commit: full } })
          log(teamId, { kind: 'ask', from: myName, to: 'you', text: card.id + ' ship card: Release or Not yet (' + reqs.join(', ') + ')', question: card.id }); ensureWatchdog(teamId); r.steps.push({ step: 'ship card', ok: true, detail: card.id + ' asks the person: Release / Not yet (' + reqs.join(', ') + ')' })
        } else if (!reqs.length) r.steps.push({ step: 'ship card', ok: true, detail: 'none: no request\'s work is in this ship, so there is nothing a release approval could cover' })
      } catch (e) { r.steps.push({ step: 'ship card', ok: false, detail: String(e && e.message || e).slice(0, 160) }) }
    }
    // B6: tasks whose commits are in the released branch become released (version, PR).
    if (cmd === 'release' && r.ok) { const ids = markReleased(teamId, repo, 'HEAD', { version: arg, pr: r.pr, by: myName }); try { const L = await import('./provlink.mjs'), db = (await import('./provdb.mjs')).openDb(HOME, { create: true }); if (db) { const mb = git(repo, ['merge-base', 'HEAD', 'main']).out; const sq = r.pr ? spawnSync('gh', ['pr', 'view', String(r.pr), '--json', 'mergeCommit', '-q', '.mergeCommit.oid'], { cwd: repo, encoding: 'utf8' }).stdout.trim() : ''; L.recordRelease(db, repo, { version: arg, pr: r.pr, squash: /^[0-9a-f]{40}$/.test(sq) ? sq : null, base: mb || null }) } } catch {} /* D5: code history */ if (ids.length) { r.note = 'Marked released: ' + ids.join(', ') + '.'; log(teamId, { kind: 'task', from: myName, to: 'board', text: 'released v' + arg + ': ' + ids.join(', ') }) } }
    if (dryFallback) r.stopped = (r.stopped ? r.stopped + '\n' : '') + 'NOT INSTALLED: this was the dry run only. A real install needs the person\'s allow install (team decided "allow install") or an active standing install policy covering ' + (shipCtx ? 'every branch shipped (' + shipCtx.sources.join(', ') + ')' : arg) + ' for this team (team policy list); missing: ' + dryFallback.join(', ') + '.'
    log(teamId, { kind: 'task', from: myName, to: 'board', text: (shipCtx ? 'ship ' + shipCtx.sources.join(' ') + ' as ' : cmd + ' ') + arg + ': ' + (r.ok ? (dry ? 'dry run ok' + (dryFallback ? ' (no permission: not installed)' : '') : 'ok') : 'stopped: ' + String(r.stopped || '').slice(0, 160)) })
    // The ban comes back once it is done, so each install or release is the person's own decision (a standing policy may cover it later).
    if (usedApproval) { const { d } = addDecision(teamId, { by: 'team', in: myName, text: 'spent release ' + usedApproval + ' -- after release ' + arg, at: now() }); log(teamId, { kind: 'decision', from: 'team', to: 'lead', text: d.id + ': release approval of ' + usedApproval + ' spent (after release ' + arg + ')' }) }
    const how = howOpen(decisionsOf(teamId)), closing = needed.filter((k) => !(how.get(k) || {}).until) // "until T12" stays until then
    if (!dry && !usedPolicy && closing.length) { // whatever happened: an early stop must not leave the permission open for the gate
      const { d, before, all } = addDecision(teamId, { by: 'team', in: myName, text: 'forbid ' + closing.join(', ') + ' -- after ' + cmd + ' ' + arg, at: now() })
      const ch = changedKinds(allowedKinds(before), allowedKinds(all)); if (ch.length) log(teamId, { kind: 'decision', from: 'team', to: 'lead', text: d.id + ': permissions: ' + ch.map((c) => c.kind + ' ' + c.now).join(', ') + ' (after ' + cmd + ' ' + arg + ')' })
    }
    out(cmd === 'release' ? releaseText(arg, r) : installText(shipCtx ? 'ship ' + shipCtx.sources.join(' ') + ' (' + arg + ')' : arg, r)); process.exitCode = r.ok ? (dryFallback ? 2 : 0) : 1; return
  }
  // team verify <T>: re-run what a task recorded, and read the evidence again.
  if (cmd === 'verify') {
    const tid = (argv.shift() || '').toUpperCase(); if (!tid) fail('team verify needs a task id: team verify T29')
    const t = boardOf(teamId).tasks.find((x) => x.id === tid); if (!t) fail('no task ' + tid)
    if (!t.evidence && !t.done) fail(tid + ' carries no evidence: it was finished before evidence was collected, or by someone with no git folder. Read its result, or ask ' + (t.owner || 'its owner') + ' to run team check and report again.')
    const noRerun = has('--no-rerun'), asJson = has('--json')
    // The checks are with the member that reported it, also when the task is somebody else's now.
    const who = (t.evidence && t.evidence.member) || ([...(t.history || [])].reverse().find((h) => /^(done|for review|in review|result)/i.test(h.what || '') && existsSync(checksFile(dirOf(teamId), h.by))) || {}).by || t.owner || ''
    const raw = readChecks(checksFile(dirOf(teamId), who))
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
  // Item 8: team round "<topic>": the data into a spec; with --items, the numbered pick as one multi-select team ask. Its answer makes the tasks (team answer).
  if (cmd === 'round') {
    if (!isLead() && !byPersonCall) fail('only the lead runs a round: team report "..." to your lead')
    const itemsF = flag('--items'), recF = flag('--recommend'), reqF = flag('--request'), dlF = flag('--deadline')
    noStray('round', '--items, --recommend, --request, --deadline')
    const topic = argv.join(' ').trim()
    if (!topic) fail('round needs a topic: team round "what to improve" (reads the team and writes the data into a spec), then team round "what to improve" --items "A|B|C" [--recommend 1,3] [--request A<n>] files the pick')
    const name = 'round-' + roundSlug(topic), dirS = specsDirOf(teamId), dest = join(dirS, name + '.md')
    let data = existsSync(dest) ? readFileSync(dest, 'utf8').split('\n## Pick\n')[0] : ''
    if (!data || !itemsF) {
      data = gatherRound(topic, { now: Date.now(), tasks: boardOf(teamId).tasks, roster: rosterOf().map((m) => ({ name: nameOf(m), status: m.status, role: m.labels.role })), requests: requestsOf(teamId), questions: questionsOf(teamId), held: heldReportsOf(teamId), usage: usage() })
      mkdirSync(dirS, { recursive: true }); writeFileSync(dest, data)
    }
    if (!itemsF) { log(teamId, { kind: 'spec', from: myName, to: 'board', text: 'round data ' + name + ' (' + dest + ')' }); out({ round: topic, spec: name, path: dest, next: 'Read it, then file the pick: team round "' + topic + '" --items "<title>|<title>|..." [--recommend 1,3] [--request A<n>]. Each item may carry detail: "title :: what and why".' }); return }
    const items = parseItems(itemsF)
    if (items.length < 2) fail('--items needs at least two items separated by |')
    const open = asksOf(teamId).filter((a) => a.status === 'open')
    const request = reqF ? reqF.toUpperCase() : open.length === 1 ? open[0].id : null
    if (!request) fail('which request is this round for? --request A<n> (' + (open.length ? 'open: ' + open.map((a) => a.id).join(', ') : 'none is open: record the person\'s ask first with team request add') + ')')
    if (!asksOf(teamId).some((a) => a.id === request)) fail('no ask ' + request + ' on the record (team request list shows them)')
    const opts = optionsOf(items), rec0 = recF ? parsePicks(recF, opts) : { picks: [] }
    if (rec0.error) fail('--recommend: ' + rec0.error)
    const deadline = dlF ? whenAhead(dlF, '--deadline') : new Date(Date.now() + 24 * 3600000).toISOString()
    writeFileSync(dest, data.replace(/\n+$/, '\n') + pickSection(items))
    const rec = addQuestion(teamId, { style: 'checklist', q: shortTitle('Round: ' + topic + '. Which do you want done?', 79), why: 'Pick any (none is fine). The picked ones become tasks for request ' + request + '.', details: 'Detail is in spec ' + name + '.', options: opts, default: rec0.picks.map((n) => opts[n - 1]).join(' + ') || 'none', reversible: false, deadline, from: myName, by: myName, multi: true, round: { topic, spec: name, request, items } })
    log(teamId, { kind: 'ask', from: myName, to: 'you', text: rec.id + ' round: ' + topic + ' (' + items.length + ' items)', question: rec.id })
    ensureWatchdog(teamId)
    out({ asked: rec.id, spec: name, items: opts, recommended: rec0.picks, request, note: 'One multi-select question for the person, in Coordination under "Questions for you". Their answer makes a task per picked item, linked to ' + request + ', and comes back to you with the task ids.' })
    return
  }
  // T211 item 10: team task done / team report --ask "<question>" --options "a|b" --default a --reversible yes|no --deadline 2h files the question with
  // team ask in the same call (all four checked there), so a question in a member's report reaches Coordination, not just the lead's chat.
  const takeAskFlags = () => {
    const q = flag('--ask'); if (q === undefined) return null
    const pass = ['--options', '--default', '--reversible', '--deadline', '--style', '--headline', '--why', '--details'].flatMap((k) => { const v = flag(k); return v === undefined ? [] : [k, v] })
    for (let v; (v = flag('--option')) !== undefined;) pass.push('--option', v) // T218: the structured fields reach team ask too
    return { q, pass, multi: has('--multi') }
  }
  const fileAsk = (spec) => {
    if (!spec) return null
    // A rerun after a later refusal (a done that was refused for another reason) does not file the same question twice.
    const same = questionsOf(teamId).find((x) => (x.by === myName || x.from === myName) && x.status === 'open' && [x.q, x.details].some((v) => String(v || '').trim() === String(spec.q).trim()))
    if (same) return same.id
    const r = spawnSync('node', [fileURLToPath(import.meta.url), 'ask', spec.q, ...spec.pass, ...(spec.multi ? ['--multi'] : []), ...(teamId ? ['--team', teamId] : [])], { encoding: 'utf8', env: process.env, timeout: 60000 })
    if (r.status !== 0) fail('Nothing sent: the --ask question was not filed. ' + String(r.stderr || r.stdout).trim().slice(0, 900))
    let j = null; try { j = JSON.parse(r.stdout) } catch {}
    did('the question was filed as ' + ((j && j.asked) || '?') + ' (the same --ask is not filed twice)')
    return (j && j.asked) || 'filed'
  }
  const askFromFlags = () => fileAsk(takeAskFlags())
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
    const asMember = !isLead() && !byPersonCall
    const multi = has('--multi') // pick any number of the options (answer "1,3", "all" or "none")
    const options = flag('--options'), from = asMember ? (flag('--from'), myName) : flag('--from'), dflt = flag('--default'), rev = flag('--reversible'), dl = flag('--deadline')
    // T218: a structured question. The asker picks the layout (--style card|checklist); the fields feed it, so the person reads a headline, not a paragraph.
    const style = flag('--style'), headline = flag('--headline'), why = flag('--why'), detailsFile = flag('--details'), optionFlags = []
    for (let v; (v = flag('--option')) !== undefined;) optionFlags.push(v)
    noStray('ask', '--options "a|b", --option "label :: what happens", --default, --reversible yes|no, --deadline, --multi, --style, --headline, --why, --details')
    let q = argv.join(' ').trim(), shaped = null
    // T223 (A34): every new ask is shaped, --style or not; old stored questions keep their old look.
    {
      if (options && optionFlags.length) fail('give the choices one way: repeated --option "label :: what happens", or --options "a|b", not both')
      let details = headline !== undefined && q ? q : '' // with --headline, the text after "ask" is the long version, kept under the fold
      if (detailsFile !== undefined) { let txt; try { txt = readFileSync(resolve(String(detailsFile)), 'utf8') } catch (e) { fail('--details: cannot read ' + detailsFile + ' (' + e.code + ')') } details = [details, txt.trim()].filter(Boolean).join('\n\n') }
      if (details.length > ASK_LIMITS.details) fail('the details are ' + details.length + ' characters; at most ' + ASK_LIMITS.details + '. Link a file in the details instead of pasting it')
      if (!q && headline === undefined) fail('ask needs the question')
      shaped = shapeAsk({ style, headline: headline !== undefined ? headline : q, headlineGiven: headline !== undefined, why, options: optionFlags.length ? optionFlags : options ? options.split('|') : [], multi })
      if (shaped.error) fail(shaped.error + '. Example: team ask --headline "Let linked teams talk?" --why "<why it matters, at most 200>" --option "Yes :: leads message each other" --option "No :: nothing changes" --default Yes --reversible yes --deadline 2h (--options "Yes|No" works too; --style card|checklist picks the layout)')
      shaped.details = details; q = shaped.headline
    }
    if (!q) fail('ask needs the question')
    // A question the person can answer in one tap: the choices, what you recommend, whether it can be undone, and by when. Without that it is not ready to ask.
    const opts = shaped ? shaped.options : options ? options.split('|').map((s) => s.trim()).filter(Boolean) : [], deadline = dl ? parseWhen(dl) : null
    const isMulti = shaped ? shaped.multi : multi
    const multiDef = isMulti && dflt != null ? parsePicks(dflt, opts) : null
    const def = multiDef ? (multiDef.error ? null : multiDef.picks.map((n) => opts[n - 1]).join(' + ') || 'none') : dflt == null ? null : (opts.find((o) => o.toLowerCase() === String(dflt).toLowerCase()) || (/^\d+$/.test(dflt) ? opts[Number(dflt) - 1] : null) || null)
    const revOk = /^(yes|no|true|false)$/i.test(rev || ''), reversible = /^(yes|true)$/i.test(rev || '')
    const lacking = [opts.length < 2 && '--options "a|b" (at least two choices)', !def && '--default <one of the options> (what you recommend' + (dflt ? '; "' + dflt + '" is not one of them' : '') + ')', !revOk && '--reversible yes|no (can the choice be undone cheaply?)', !deadline && '--deadline 30m|4h|<date> (when you need the answer)'].filter(Boolean)
    if (deadline && Date.parse(deadline) <= Date.now()) lacking.push('--deadline is already past')
    if (lacking.length) fail('the question is not ready to ask. Missing: ' + lacking.join('; ') + '. Example: team ask "Install feat/x into the local install?" --options "Yes|No" --default Yes --reversible yes --deadline 2h. A reversible question takes its default after the deadline (you are told, and tell the person); an irreversible one waits for the person.')
    // A member may ask (T108), at most 3 open at once; the question is labelled with the asker and the answer reaches the lead, who passes it on.
    if (asMember) { const mine = questionsOf(teamId).filter((x) => x.status === 'open' && (x.by === myName || x.from === myName)); if (mine.length >= 3) fail('you already have 3 open questions (' + mine.map((x) => x.id).join(', ') + '): wait for answers, or ask the lead to withdraw one') }
    const form = shaped ? { style: shaped.style, why: shaped.why || undefined, notes: shaped.notes.some(Boolean) ? shaped.notes : undefined, details: shaped.details || undefined } : {}
    const rec = addQuestion(teamId, { q, options: opts, default: def, reversible, deadline, from: from || myName, by: myName, ...(isMulti ? { multi: true } : {}), ...form })
    log(teamId, { kind: 'ask', from: myName, to: 'you', text: (asMember ? '[' + myName + '] ' : '') + q, question: rec.id })
    ensureWatchdog(teamId)
    const styleNote = shaped ? 'Shown as a ' + shaped.style + (shaped.chose === 'asker' ? '' : ' (from ' + (isMulti ? '--multi' : 'a single choice') + '; --style picks another)') + '. ' : ''
    out({ asked: rec.id, default: def, reversible, deadline, ...(shaped ? { style: shaped.style } : {}), note: styleNote + 'It shows in Coordination under "Questions for you". The answer comes back to you as a message. ' + (reversible ? 'If nobody answers by the deadline you are told to go ahead with "' + def + '"; say so to the person. ' : 'It is irreversible: it waits for the person, however long. ') + 'Carry on with other work, or end your turn.' })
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
    const all = has('--all'); noStray('requests', '--all, --close <id>'); out(requestsOf(teamId).filter((x) => all || x.status === 'open')); return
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
      '- Board: ' + [...STATUSES, 'locked'].map((s) => s + ' ' + tasks.filter((t) => s === 'locked' ? t.status === 'todo' && isLocked(t) : t.status === s && !(s === 'todo' && isLocked(t))).length).join(', ') + ' (team board for the tasks).',
      ...leadExtraLines(teamId, tasks, reqs),
      '- Members: ' + rosterOf().filter((x) => x.labels.role !== 'lead').map((x) => nameOf(x) + ' ' + x.status).join(', '),
    ].join('\n')
    const rules = role === 'lead' ? leadPrompt(teamId, info).split('\n\n').slice(1).join('\n\n') : [MEMBER_RULES, ...(standingLine(teamId, (wt && wt.path) || info.cwd) ? [standingLine(teamId, (wt && wt.path) || info.cwd)] : []), HELP_LINE].join('\n\n')
    out('You are "' + who + '" on the team "' + info.name + '" (' + role + '). Your conversation was just compacted; these are the team rules and your current state.\n\n' + rules + '\n\n' + (leadState || state))
    return
  }
  if (cmd === 'worktrees') {
    const all = worktreesOf(teamId), rm = flag('--remove')
    if (rm) {
      const w = all[rm.toLowerCase()]; if (!w) fail('no worktree for ' + rm + '. Worktrees: ' + (Object.keys(all).join(', ') || 'none'))
      if (running(rm.toLowerCase())) fail(rm + ' is still running in it: team stop ' + rm + ' first')
      if (rosterGap) fail(NO_ANSWER)
      // A handoff leaves two members with one folder, and a folder with commits on no branch is the only thing that keeps them.
      const shared = Object.keys(all).filter((n) => n !== rm.toLowerCase() && resolve(all[n].path) === resolve(w.path)), user = shared.find((n) => running(n))
      if (user) fail(user + ' works in this folder too (' + w.path + '): team stop ' + user + ' first')
      // A task handed over to a running member keeps its folder: the task says so, not worktrees.json.
      const handed = boardToChange(teamId).tasks.find((x) => x.status !== 'done' && x.work_in && x.work_in.owner === x.owner && x.owner !== rm.toLowerCase() && resolve(x.work_in.path) === resolve(w.path))
      if (handed) fail(handed.id + ' was handed over to ' + handed.owner + ' in this folder (' + w.path + ') and is not done yet. Remove it once ' + handed.id + ' is done')
      if (existsSync(w.path) && git(w.path, ['symbolic-ref', '-q', 'HEAD']).code !== 0) {
        const n = git(w.path, ['rev-list', '--count', 'HEAD', '--not', '--branches', '--tags', '--remotes'])
        if (n.code !== 0) fail('git can\'t tell whether ' + w.path + ' holds commits that are on no branch (' + (n.err || n.out || '').split('\n')[0].slice(0, 160) + '), so it was kept')
        if (Number(n.out) > 0) fail(n.out + ' commit' + (n.out === '1' ? '' : 's') + ' in ' + w.path + ' are on no branch and would be lost. Keep them first: git -C "' + w.path + '" switch -c work/' + rm.toLowerCase())
      }
      if (existsSync(w.path)) { const r = git(w.root, ['worktree', 'remove', w.path]); if (r.code !== 0) fail('git refused: ' + (r.err || r.out).slice(0, 300) + ' (commit or push its work first)') }
      changeTeamFile(teamId, 'worktrees.json', {}, (now) => { for (const n of [rm.toLowerCase(), ...shared]) delete now[n] })
      out({ removed: rm, path: w.path }); return
    }
    out(Object.entries(all).map(([n, w]) => { const st = existsSync(w.path) ? git(w.path, ['status', '--porcelain', '--branch']) : null; const lines = st ? st.out.split('\n') : []; return { name: n, path: w.path, branch: st ? (lines[0] || '').replace(/^## /, '') : 'missing', changed: st ? lines.slice(1).filter(Boolean).length : undefined, running: !!running(n) } }))
    return
  }
  if (cmd === 'questions') { const swept = sweepQuestions(teamId).map((q) => q.id), all = has('--all'); out(questionsOf(teamId).filter((q) => all || q.status === 'open').map(asShaped).map(({ converted, ...q }) => ({ ...q, ...(q.status === 'open' && q.deadline && Date.parse(q.deadline) <= Date.now() ? { overdue: true } : {}), ...(swept.includes(q.id) ? { note: 'deadline passed: took the default, go ahead and tell the person' } : {}) }))); return }
  if (cmd === 'answer') {
    const phone = has('--phone'), sure = has('--permission')
    const qid = argv.shift(); const text = argv.join(' ').trim()
    if (!qid || !text) fail('answer needs a question id and the answer')
    // Recorded now, delivered later: answers that follow each other reach the lead as ONE message (the watchdog sends it once no new answer came for answer_debounce seconds), so nine answers wake it once.
    // A multi-select question (team ask --multi, team round): the answer is the picked options; a pick that is no option is refused before anything is recorded.
    // A round's picked items become board tasks linked to its request, here, so no pick is lost between the person and the board.
    // In one step with the look at whether it is still open: a double click would make its tasks, or its approval, twice.
    let answerText = text, madeTasks = [], roundNow = null
    const q = withBoardLock(teamId, () => {
    const q0 = questionsOf(teamId).find((x) => x.id.toLowerCase() === qid.toLowerCase())
    if (phone && (!q0 || q0.status !== 'open')) fail(qid + ' is not open any more')
    if (phone && !sure && deskOnly(q0)) fail(q0.id + ' reads like a permission: it is only answered at the computer (Coordination, Questions for you)')
    if (q0 && ['dropped', 'withdrawn'].includes(q0.status)) fail(q0.id + ' was ' + q0.status + ', so nobody waits for its answer. Tell the member yourself: team send <name> "..."')
    // A ship card (team ship): only the person answers it. Release records the approval `team release` takes; Not yet records nothing.
    if (q0 && q0.ship) {
      if (!byPersonCall) fail(q0.id + ' is the ship card: only the person answers it (Coordination, Questions for you). It is the one approval to release; nobody answers it for them.')
      if (q0.status !== 'open') fail(q0.id + ' is already ' + q0.status + (q0.answer ? ' (' + q0.answer + ')' : ''))
      const pick = (q0.options || []).find((o) => o.toLowerCase() === text.toLowerCase()); if (!pick) fail(q0.id + ': answer Release or Not yet')
      answerText = pick
      if (pick === 'Release') {
        const lines = q0.ship.requests.map((a) => 'approve release ' + a)
        const { d } = addDecision(teamId, { by: 'you', in: 'coordination', text: lines.join('\n') + ' -- ship card ' + q0.id, at: now() })
        log(teamId, { kind: 'decision', from: 'you', to: 'lead', text: d.id + ': ' + lines.join(', ') })
        answerText = 'Release: approved ' + q0.ship.requests.join(', ') + ' (' + q0.ship.commit.slice(0, 9) + '). Run team release <version> for it (one run uses the approval)'
      }
    }
    if (q0 && q0.multi) {
      const pk = parsePicks(text, q0.options || []), own = Boolean(pk.error) && inOwnWords(text); if (pk.error && !own) fail(q0.id + ': ' + pk.error)
      if (q0.status === 'answered' && q0.round && (q0.round.tasks || !q0.round.deferred)) fail(q0.id + ' is already answered (' + q0.answer + ')' + (q0.round.tasks ? ': its tasks exist' : '') + '. Add anything more with team task add.')
      if (q0.round) for (const n of pk.picks) { const it = (q0.round.items || []).find((x) => x.n === n); if (it) madeTasks.push(addTask(teamId, { title: it.title, brief: it.brief || ('Picked in ' + q0.id + ' (round: ' + q0.round.topic + '). Data and the numbered list: spec ' + q0.round.spec + '.'), spec: q0.round.spec, request: q0.round.request }, myName || 'you')) }
      if (q0.round) roundNow = { ...q0.round, deferred: own, ...(madeTasks.length ? { tasks: madeTasks.map((x) => x.id) } : {}) } // own words: the picks can still come
      answerText = own ? text : (pk.picks.length ? pk.picks.map((n) => (q0.options || [])[n - 1]).join('; ') : 'none') + (madeTasks.length ? ' → tasks ' + madeTasks.map((x) => x.id).join(', ') + ' (request ' + q0.round.request + ')' : '')
    }
    return updateQuestion(teamId, qid, { status: 'answered', answer: answerText, answeredAt: now(), delivered: false, ...(phone ? { phone: true } : {}), ...(phone && sure ? { permission: true } : {}), ...(roundNow ? { round: roundNow } : {}) })
    })
    if (!q) fail('no question ' + qid)
    log(teamId, { kind: 'answer', from: 'you', to: 'lead', text: q.id + ': ' + answerText, question: q.id, ...(phone ? { phone: true } : {}) })
    ensureWatchdog(teamId)
    out({ answered: q.id, queued: true, ...(madeTasks.length ? { tasks: madeTasks.map((x) => x.id) } : {}), note: askersWithOpen(teamId).has(askerOf(q)) ? 'Recorded. The asker gets it with any answers that follow, in one message, once no new answer has come for ' + (healConfig().answer_debounce ?? 30) + ' s.' : 'Recorded. The asker has no open question left: it is sent with the watchdog\'s next look, without the wait.' })
    return
  }
  if (cmd === 'drop-question') {
    const qid = (argv.shift() || '').toLowerCase()
    const q = withBoardLock(teamId, () => {
      const q0 = questionsOf(teamId).find((x) => x.id.toLowerCase() === qid); if (!q0) fail('no such question')
      if (q0.status !== 'open') fail(q0.id + ' is ' + q0.status + ' already' + (q0.status === 'answered' && !q0.delivered ? ': its answer is on the way to ' + askerOf(q0) : ''))
      return updateQuestion(teamId, q0.id, { status: 'dropped', answeredAt: now() })
    })
    const asker = askerOf(q); if (asker && asker !== myName && running(asker)) { addFyi(teamId, { to: asker, from: myName, text: 'Your question ' + q.id + ' was dismissed without an answer: "' + shortTitle(q.q || '', 120) + '". Decide it yourself if you can, or ask again with what has changed.' }); ensureWatchdog(teamId) }
    out({ dropped: q.id }); return
  }
  // The task board.
  if (cmd === 'permissions') { out(has('--json') ? { permissions: permissionsLine(teamId) } : 'Permissions: ' + permissionsLine(teamId)); return }
  if (cmd === 'board' && argv[0] === 'archive') { // done tasks leave the board for board-archive.jsonl; their ids are never given out again
    argv.shift(); const older = flag('--older'), dry = dryFlag(); noStray('board archive', '--older <7d|12h>, --dry')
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
      const body = from ? (() => { const src = resolve(from); let file = false; try { file = statSync(src).isFile() } catch {} ; if (!file) fail('no such file for --from: ' + src); return readFileSync(src, 'utf8') })() : '# ' + name + '\n\n'
      mkdirSync(dirS, { recursive: true }); writeFileSync(dest, body)
      log(teamId, { kind: 'spec', from: myName, to: 'board', text: 'spec ' + name + ' ' + (from ? 'copied from ' + resolve(from) : 'created') + ' (' + dest + ')' })
      out({ spec: name, path: dest, lines: body.split('\n').length }); return
    }
    if (sub === 'list' || !sub) { const names = existsSync(dirS) ? readdirSync(dirS).filter((x) => x.endsWith('.md')).sort() : []; out(names.length ? names.map((x) => x.replace(/\.md$/, '') + '  ' + join(dirS, x)).join('\n') : 'No specs yet. Add one: team spec add <name> --from <file>'); return }
    fail('spec commands: add <name> [--from <file>] [--force], list')
  }
  // A4: the person's asks. team request add "<the ask, verbatim>" gives A<n>; tasks link to it with --request A<n>.
  // A33 item 1: the person's standing rules, stated once (bin/rules.mjs). The lead adds or removes one only from the person's words (--source A<n>);
  // the person (from Chatdeck, or a terminal outside the team) may add without one.
  if (cmd === 'rules') {
    const sub = argv[0] && !argv[0].startsWith('-') ? argv.shift() : 'list', allRules = sub === 'list' && has('--all')
    if (!['add', 'list', 'rm'].includes(sub)) fail('team rules list [--all] | add "<rule>" --source A<n> | rm <id> --source A<n>, not "' + sub + '"')
    const repoHere = repoOf(process.cwd()) || repoOf(info.cwd)
    if (sub === 'list') {
      const mine = allRules ? readRules(HOME) : rulesFor(HOME, { team: teamId, repo: repoHere })
      const b = briefText(HOME, { team: teamId, repo: repoHere })
      out(['Built in (enforced):', ...BUILTIN.map((r) => '  ' + r.id + '  ' + r.text), (allRules ? 'Every stored rule:' : 'The person\'s rules for this team and repo:'), ...(mine.length ? mine.map((r) => '  ' + ruleLine(r)) : ['  none (team rules add "<rule>" --source A<n>)']), ...(b.over ? ['The brief rules are ' + b.size + ' chars, over the cap of ' + BRIEF_CAP + ': consolidate them (team rules rm, then one shorter add).'] : [])].join('\n')); return
    }
    const asLead = myTerm && labelsOf(myTerm).team && (labelsOf(myTerm).role === 'lead' || myName === 'lead')
    if (myTerm && labelsOf(myTerm).team && !asLead) fail('only the lead (from the person\'s words) or the person changes standing rules: team report "<the rule>" to the lead')
    const source = flag('--source')
    const src = source ? (/^a\d+$/i.test(source) ? source.toUpperCase() : null) : (asLead ? null : 'you')
    if (!src) fail('a rule comes from the person\'s words: --source A<n>, the ask they are recorded in (team request add "<their words>" first). ' + (source ? '"' + source + '" is not an A<n>.' : ''))
    if (src !== 'you' && !asksOf(teamId).some((a) => a.id === src)) fail('no ask ' + src + ' on the record: team request add "<the person\'s words>" first, then --source <its A id>')
    if (sub === 'rm') {
      const id = argv.shift(); if (!id) fail('rules rm needs a rule id: team rules rm S3 --source A<n>')
      if (/^b\d+$/i.test(id)) fail(id.toUpperCase() + ' is built in: it is part of Chatdeck, not a stored rule')
      const gone = removeRule(HOME, id); if (!gone) fail('no rule ' + id + ' (team rules list --all)')
      log(teamId, { kind: 'decision', from: myName, to: 'team', text: 'standing rule ' + gone.id + ' removed (' + src + '): ' + ruleLine(gone).slice(0, 160) })
      out({ removed: gone.id, source: src }); return
    }
    // add
    const scopeF = flag('--scope'), repoF = flag('--repo'), authorF = flag('--git-author'); noStray('rules add', '--source, --scope, --repo, --git-author')
    const text = argv.join(' ').trim()
    if (authorF) {
      const a = parseAuthor(authorF); if (!a || !a.name || !a.email) fail('--git-author needs "Name <email>"')
      const repo = repoF ? repoOf(resolve(repoF)) : repoHere; if (!repo) fail('--git-author is per repository: run it in the repository, or give --repo <path>')
      const r = addRule(HOME, { scope: 'repo', repo, source: src, kind: 'git-author', author: a, by: myName })
      log(teamId, { kind: 'decision', from: myName, to: 'team', text: 'standing rule ' + r.id + ' (' + src + '): commits in ' + repo + ' as ' + authorText(a) })
      out({ added: r.id, rule: ruleLine(r), note: 'Members started with --worktree in this repo get it in their worktree\'s git config; the gate refuses commits by any other author.' }); return
    }
    if (!text) fail('rules add needs the rule: team rules add "<rule, in a few words>" --source A<n> [--scope global|team|repo]; or --git-author "Name <email>"')
    const scope = (scopeF || 'team').toLowerCase(); if (!['global', 'team', 'repo'].includes(scope)) fail('--scope is global, team or repo')
    const repo = scope === 'repo' ? (repoF ? repoOf(resolve(repoF)) : repoHere) : undefined
    if (scope === 'repo' && !repo) fail('--scope repo needs a repository: run it there, or give --repo <path>')
    const r = addRule(HOME, { scope, ...(scope === 'team' ? { team: teamId } : {}), ...(repo ? { repo } : {}), source: src, kind: 'brief', text, by: myName })
    const b = briefText(HOME, { team: teamId, repo: repoHere })
    log(teamId, { kind: 'decision', from: myName, to: 'team', text: 'standing rule ' + r.id + ' (' + src + '): ' + text.slice(0, 160) })
    out({ added: r.id, rule: ruleLine(r), briefChars: b.size, ...(b.over ? { consolidate: 'The brief rules for this team are ' + b.size + ' chars, over ' + BRIEF_CAP + ': they are cut in the prompts. Consolidate them: team rules rm <ids> --source A<n>, then one shorter add.' } : {}) }); return
  }
  // A33 item 3: the scope round by kind (bin/kickoff.mjs). Files one team ask per item; the lead's own defaults with --set <item>="<text>".
  if (cmd === 'kickoff') {
    if (myTerm && labelsOf(myTerm).team && labelsOf(myTerm).role !== 'lead' && myName !== 'lead') fail('only the lead runs the kickoff')
    const teamPath = join(dirOf(teamId), 'team.json')
    if (has('--list')) { out(kickoffKinds(HOME).map((k) => k + ':\n' + itemsFor(HOME, k).map((x) => '  ' + x.key + '  ' + x.q + ' (default: ' + x.default + (x.reversible === false ? '; irreversible' : '') + ')').join('\n')).join('\n')); return }
    const skip = flag('--skip'), deadlineF = flag('--deadline'), dry = dryFlag()
    const sets = {}; for (let v = flag('--set'); v !== undefined; v = flag('--set')) { const m = /^([\w-]+)=(.*)$/s.exec(String(v)); if (!m) fail('--set is <item>="<your default>", e.g. --set scope="only the reports folder"'); sets[m[1]] = m[2] }
    const again = has('--again'); noStray('kickoff', '--set, --deadline, --skip, --dry, --again, --list')
    const kindArg = argv.shift(), kind = kindArg ? kindOf(kindArg) : null
    if (kind && !itemsFor(HOME, kind)) fail('no kickoff kind "' + kindArg + '". Kinds: ' + kickoffKinds(HOME).join(', '))
    const tinfo = readJson(teamPath, {})
    if (skip !== undefined) {
      if (!String(skip).trim()) fail('--skip needs the person\'s words: team kickoff --skip "<what they said>"')
      setTeam(teamId, { ...(kind ? { kind } : {}), scopeSkipped: { at: now(), by: myName, words: String(skip).trim() } })
      log(teamId, { kind: 'decision', from: myName, to: 'team', text: 'scope round skipped' + (kind ? ' (kind ' + kind + ')' : '') + ', the person said: ' + String(skip).trim().slice(0, 160) })
      out({ skipped: true, ...(kind ? { kind } : {}), note: 'The scope gate is open. Logged with the person\'s words.' }); return
    }
    if (!kind) fail('kickoff needs a kind: team kickoff <' + kickoffKinds(HOME).join('|') + '> [--set <item>="<your default>"]... [--deadline 4h]; team kickoff --list shows the questions')
    const unknown = Object.keys(sets).filter((k) => !itemsFor(HOME, kind).some((x) => x.key === k)); if (unknown.length) fail('--set names no item of ' + kind + ': ' + unknown.join(', ') + '. Items: ' + itemsFor(HOME, kind).map((x) => x.key).join(', '))
    const round = roundFor(HOME, kind, sets), deadline = whenAhead(deadlineF || '4h', '--deadline')
    if (dry) { out({ kind, questions: round }); return }
    const already = questionsOf(teamId).filter((q) => q.kickoff && q.status === 'open')
    if (already.length && !again) fail('a kickoff round is already open (' + already.map((q) => q.id).join(', ') + '): wait for the answers, or --again to ask a new one')
    const ids = round.map((x) => { const q = addQuestion(teamId, { style: 'card', q: shortTitle('Kickoff (' + kind + '): ' + x.q, 79), ...(('Kickoff (' + kind + '): ' + x.q).length > 80 ? { details: x.q } : {}), options: x.options, default: x.default, reversible: x.reversible, deadline, from: myName, by: myName, kickoff: kind, item: x.key }); log(teamId, { kind: 'ask', from: myName, to: 'you', text: q.q, question: q.id }); return q.id })
    setTeam(teamId, { kind })
    ensureWatchdog(teamId)
    out({ kind, asked: ids, deadline, note: 'One round, in Coordination under "Questions for you". The scope gate opens with the first answer (or a reversible default after the deadline). Record the person\'s ask verbatim (team request add) and end your turn.' + (kind === 'audit' ? ' Audit kind: the gate keeps this team read-only toward external systems and refuses downloads unless the person allows them (team decided "allow download"). A connector tool whose name does not plainly read (a database query, say) needs team decided "allow tool <name>"; ask for the ones the audit needs now.' : '') }); return
  }
  if (cmd === 'request') {
    const sub = argv.shift()
    if (sub === 'add') {
      const tagFlag = flag('--tag'); noStray('request add', '--tag')
      const text = argv.join(' ').trim(); if (!text) fail('request add needs the ask, verbatim: team request add "<the person\'s words>"')
      // A33 item 9: a UI request (tag ui, by --tag or by words in the person's ask) closes its tasks only after a live check.
      const tags = [...new Set([...(tagFlag ? tagFlag.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) : []), ...(UI_WORDS.test(text) ? ['ui'] : [])])]
      const a = addAsk(teamId, text, myName, tags.length ? { tags } : {}); log(teamId, { kind: 'ask', from: myName, to: 'board', text: a.id + ' asked: ' + text.slice(0, 200) })
      out({ ...a, tip: 'Link the tasks for it: team task add "<title>" --request ' + a.id + (tags.includes('ui') ? '. Tagged ui: its tasks are done only after a live check (team check team smoke, or a render test); not UI work? team request untag ' + a.id + ' ui' : '') }); return
    }
    if (sub === 'tag' || sub === 'untag') {
      const aid = (argv.shift() || '').toUpperCase(), tag = (argv.shift() || '').toLowerCase()
      if (!aid || !tag) fail('request ' + sub + ' needs an ask id and a tag: team request ' + sub + ' A3 ui')
      if (myTerm && labelsOf(myTerm).team && labelsOf(myTerm).role !== 'lead' && myName !== 'lead') fail('only the lead tags requests: team report "<why>" to the lead')
      const r = changeTeamFile(teamId, 'asks.json', [], (all) => { const x = all.find((y) => y.id === aid); if (!x) return null; const set = new Set(x.tags || []); sub === 'tag' ? set.add(tag) : set.delete(tag); x.tags = [...set]; return x }); if (!r) fail('no ask ' + aid)
      log(teamId, { kind: 'ask', from: myName, to: 'board', text: aid + ' ' + sub + 'ged ' + tag })
      out({ id: aid, tags: r.tags }); return
    }
    if (sub === 'list' || !sub) {
      const asks = asksOf(teamId)
      if (has('--json')) { out(asks.map((a) => ({ ...a, progress: askProgress(teamId, a.id).by }))); return }
      if (!asks.length) { out('No asks yet. Record the person\'s ask with: team request add "<words>"'); return }
      out(asks.map((a) => { const p = askProgress(teamId, a.id); const parts = Object.entries(p.by).map(([k, v]) => k + ' ' + v); return a.id + '  ' + a.text.slice(0, 100) + '\n    ' + (p.tasks.length ? p.tasks.length + ' task' + (p.tasks.length === 1 ? '' : 's') + ': ' + parts.join(', ') : 'no tasks yet') }).join('\n')); return
    }
    fail('request commands: add "<ask>" [--tag ui], list, tag|untag <A id> <tag>')
  }
  if (cmd === 'board') {
    const b = boardOf(teamId)
    const reqFilter = flag('--request')
    if (reqFilter) {
      const ask = asksOf(teamId).find((a) => a.id === reqFilter.toUpperCase()); if (!ask) fail('no ask ' + reqFilter + '. Asks: ' + (asksOf(teamId).map((a) => a.id).join(', ') || 'none yet') + ' (team request add "<ask>" records one)')
      const p = askProgress(teamId, ask.id)
      if (has('--json')) { out({ ...ask, by: p.by, tasks: p.tasks }); return }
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
    out(([...STATUSES, 'locked'].map((s) => { const ts = b.tasks.filter((t) => s === 'locked' ? t.status === 'todo' && isLocked(t) : t.status === s && !(s === 'todo' && isLocked(t))).sort(byRank); return ts.length ? s.toUpperCase() + '\n' + ts.map((t) => '  ' + t.id + '  ' + t.title + (t.owner ? '  [' + t.owner + ']' : '') + (t.after ? '  (after ' + t.after + ')' : '') + (isLocked(t) ? '  (locked until ' + new Date(t.not_before).toLocaleString() + ')' : '')).join('\n') : null }).filter(Boolean).join('\n\n') || 'The board is empty.') + '\n\nPermissions: ' + permissionsLine(teamId))
    return
  }
  if (cmd === 'task') {
    const sub = argv.shift(), SUBS = ['add', 'show', 'edit', 'order', 'next', 'take', 'done', 'move', 'assign', 'remove', 'split', 'tree', 'merge', 'plan', 'progress', 'handoff', 'wip', 'restore']
    if (!SUBS.includes(sub)) fail((sub ? 'team task has no "' + sub + '"' : 'team task needs a command') + '. There are: ' + SUBS.join(', ') + '. The tasks themselves: team board')
    // --after names a task there is (or was, and is finished and archived), and never one that waits for this one itself: nobody could ever start either.
    const checkAfter = (a, self, under) => { // under: the parent of a new subtask
      const want = String(a).toUpperCase(), all = boardOf(teamId).tasks, byId = new Map(all.map((t) => [t.id, t]))
      if (!byId.has(want) && !doneIdsOf(teamId, all).has(want)) fail('--after ' + a + ': no such task (team board lists them; --after none for no order)')
      for (let x = want, n = 0; self && x && n <= all.length; x = (byId.get(x) || {}).after, n++) if (x === self) fail('--after ' + want + ': ' + (want === self ? 'a task cannot wait for itself' : want + ' itself waits for ' + self + ', so neither could start'))
      const above = new Set(); for (let p = under || (self && (byId.get(self) || {}).parent); p && !above.has(p); p = (byId.get(p) || {}).parent) above.add(p)
      for (let x = want, n = 0; x && n <= all.length; x = (byId.get(x) || {}).after, n++) if (above.has(x)) fail('--after ' + want + ': ' + x + ' is done only when its subtasks are, so neither could finish')
    }
    if (sub === 'add') {
      const notBeforeRaw = flag('--not-before'), forName = flag('--for'), after = (() => { const a = flag('--after'); return a !== undefined && /^(none|off|clear)$/i.test(a) ? null : a })(), brief = flag('--brief'), doneWhen = flag('--done-when'), spec = flag('--spec'), request = flag('--request'), readOnly = has('--read-only'), output = flag('--output'), noInstall = has('--no-install'), fixes = flag('--fixes')
      if (fixes && !/^T\d+$/i.test(fixes)) fail('--fixes needs a task id: team task add "<title>" --fixes T12')
      if (fixes && !findTask(teamId, fixes.toUpperCase())) fail('--fixes ' + fixes + ': no such task on the board or in the archive')
      if (output !== undefined && !readOnly) fail('--output goes with --read-only: team task add "<title>" --read-only --output <file>')
      if (after) checkAfter(after)
      const notBefore = notBeforeRaw === undefined ? undefined : whenAhead(notBeforeRaw, '--not-before')
      const ctxAdd = contextFiles(flag('--context'))
      const notes = ((flag('--notes') || '') + contextBlock(ctxAdd)).trim() || undefined
      const stray = argv.filter((x) => /^--[a-z]/i.test(x)); if (stray.length) fail('task add does not know ' + stray.join(', ') + ' (it would have become part of the title). Flags: --for <member>, --after <task>, --not-before <7d|date>, --brief <text>, --done-when "a|b", --spec <file>, --request <A id>, --notes <text>, --context <file[:lines]>, --read-only [--output <file>], --no-install, --fixes <task>; put the title first or quote it')
      const title = argv.join(' ').trim(); if (!title) fail('task add needs a title')
      if (title.length > TITLE_MAX) fail('the title is ' + title.length + ' characters; the limit is ' + TITLE_MAX + '. Keep the title short and put the detail in --brief "<text>" (any length). Nothing was added.')
      if (request && !asksOf(teamId).some((a) => a.id === request.toUpperCase())) fail('no ask ' + request + ' on the record. Record the ask first: team request add "<the person\'s words>", then --request <A id>')
      const fields = taskFieldsFrom({ brief, doneWhen, spec: spec !== undefined ? specPathOrFail(spec) : undefined, request, context: ctxAdd, notBefore, readOnly, output: output ? resolve(output) : undefined, noInstall, fixes })
      // A member (not the lead, not the person) adds tasks only for itself: follow-up or split-off work it found. The task
      // goes straight into its Doing, so the board lets it work, and the lead hears about it by FYI (no turn of its own).
      const isMember = myName !== 'lead' && myName !== 'you' && labelsOf(myTerm).role !== 'lead'
      if (!isMember && myTerm && labelsOf(myTerm).team && !scopeOpen(teamId)) fail('Not added: ' + SCOPE_LOCKED_TEXT)
      if (isMember && forName && forName.toLowerCase() !== myName) fail('a member adds tasks only for itself. For work by ' + forName + ', ask the lead: team report "' + forName + ' should …"')
      // A member that ended (stopped with team stop, or lost in a Herdr restart) is brought back to take the task: the task is added, then team resume <name>.
      // A short helper (it ends for good), a member never started, or one that cannot be resumed here is refused as before.
      const former = forName && !isUp(findMember(forName)) ? formerMembers(teamId).byName.get(forName.toLowerCase()) : null
      const resumeFor = former && former.life !== 'short' && former.address ? forName.toLowerCase() : null
      if (forName && !isUp(findMember(forName)) && !resumeFor) fail((endedHint(teamId, forName, formerMembers(teamId).byName) || 'no member named ' + forName + '.') + ' The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running'))
      if (isMember) {
        const t = addTask(teamId, { title, notes, ...fields, owner: myName, after: after ? after.toUpperCase() : null }, myName)
        const waits = isLocked(t) ? 'it is locked until ' + new Date(t.not_before).toLocaleString() : t.after && !doneIdsOf(teamId).has(t.after) ? 'it comes after ' + t.after + ', which is not done yet' : null
        if (!waits) changeTask(teamId, t.id, { status: 'doing', self: true }, myName, 'added by ' + myName + ' for itself, so in Doing')
        log(teamId, { kind: 'task', from: myName, to: myName, text: t.id + ' added for itself: ' + title, task: t.id })
        addFyi(teamId, { to: 'lead', from: myName, text: myName + ' added ' + t.id + ' for itself, ' + (waits ? 'waiting (' + waits + ')' : 'in Doing') + ': ' + title + '. If it does not fit the plan: ' + (waits ? '' : 'team task move ' + t.id + ' todo, or ') + 'team task remove ' + t.id + '.' })
        ensureWatchdog(teamId)
        out(waits ? { ...t, note: 'On the board for you, not in Doing: ' + waits + '. The lead gets an FYI. Take it when it is ready: team task take ' + t.id + '.' } : { ...t, status: 'doing', note: 'In your Doing now; the lead gets an FYI. Finish it with team task done ' + t.id + ' "<result>".' })
        return
      }
      const t = addTask(teamId, { title, notes, ...fields, owner: forName ? resumeFor || memberName(forName) : null, after: after ? after.toUpperCase() : null }, myName)
      log(teamId, { kind: 'task', from: myName, to: t.owner || 'board', text: t.id + ' added: ' + title, task: t.id })
      let resumedNote
      if (resumeFor) {
        const r = spawnSync('node', [fileURLToPath(import.meta.url), 'resume', resumeFor, '--team', teamId], { encoding: 'utf8', env: process.env, timeout: 300000 })
        let j = null; try { j = JSON.parse(r.stdout) } catch {}
        resumedNote = r.status === 0 && j && (j.resumed || []).some((x) => x.name === resumeFor)
          ? resumeFor + ' had ended, so it was resumed (team resume ' + resumeFor + '); it finds ' + t.id + ' on the board.'
          : resumeFor + ' had ended and could not be resumed (' + String((j && j.skipped && j.skipped[0] && j.skipped[0].why) || r.stderr || r.stdout || 'no output').trim().split('\n')[0].replace(/^team: (refused: )?/, '').slice(0, 200) + '). ' + t.id + ' waits on the board: team resume ' + resumeFor + '.'
      }
      // A task for a named member is also a message to it, so an idle member starts on it.
      if (t.owner && !after && !isLocked(t) && isUp(findMember(t.owner))) { // a locked one: the watchdog tells its owner when it unlocks
        const m = findMember(t.owner); const fy = takeFyis(teamId, t.owner); noteCause(teamId, t.owner, 'task', myName); const sent = hc(['send', m.address, (fy.length ? fyiBlock(fy) + '\n\n' : '') + '<team-message from="' + myName + '">New task ' + t.id + ' on the board for you: ' + title + (t.brief ? '\nBrief: ' + t.brief : '') + (notes ? '\n' + notes : '') + (t.done_when && t.done_when.length ? '\nDone when:\n' + t.done_when.map((x) => '  [ ] ' + x).join('\n') : '') + specLine(t) + '\nFull task: team task show ' + t.id + '\nMark it with "team task take ' + t.id + '" when you start and "team task done ' + t.id + ' \"<what you did>\"" when it is finished.</team-message>'])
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
      const t = claimNext(teamId, myName, startMark(), 'taken')
      if (!t) { out({ none: true, note: 'Nothing open for you on the board: report to the lead that you are free.' }); return }
      out(t); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' taken: ' + shortTitle(t.title), task: t.id }); return
    }
    if (!tid) fail('task ' + sub + ' needs a task id')
    // T220: subtasks. team task split T9 "title" [--step k] [--brief] [--done-when] [--for <member> | --helper [--name <n>] [--model] [--effort] [--no-worktree]] [--after T] [--read-only [--output f]]:
    // a child row under T9 (parent, root, split_by; no_install). No cap on how many children (the person's call, T220 notes); depth and the
    // live-helper cap of 2 hold, so children beyond that wait in To do. --step k promotes plan step k: its text becomes the child's title.
    if (sub === 'split') {
      const leadish = isLead() || myName === 'lead' || myName === 'you'
      const parent = boardOf(teamId).tasks.find((x) => x.id === tid); if (!parent) fail('no task ' + tid + ' on the board')
      const why = splitRefusal(boardOf(teamId).tasks, parent, myName, { isLead: leadish }); if (why) fail('Not split: ' + why)
      const splitReason = flag('--reason')
      if (leadish && memberOwned(teamId, parent, myName, findMember)) { if (!(splitReason && splitReason.trim())) fail('Not split: ' + memberOwnedText(parent)); log(teamId, { kind: 'task', from: myName, to: 'board', text: 'lead split ' + parent.id + ', ' + parent.owner + '\'s: ' + splitReason.trim().slice(0, 200), task: parent.id }) }
      const stepRaw = flag('--step'), forName = flag('--for'), helperOn = has('--helper'), hName = flag('--name'), after = flag('--after'), brief = flag('--brief'), doneWhen = flag('--done-when'), readOnly = has('--read-only'), output = flag('--output'), wantModel = flag('--model'), wantEffort = flag('--effort'), noWt = has('--no-worktree')
      const stray = argv.filter((x) => /^--[a-z]/i.test(x)); if (stray.length) fail('task split does not know ' + stray.join(', ') + '. Flags: --step <n>, --for <member>, --helper [--name <n>] [--model m] [--effort e] [--no-worktree], --after <T id>, --brief, --done-when "a|b", --read-only [--output f], --reason "<why>" (the lead, on a member\'s task)')
      if (forName && helperOn) fail('--for gives the subtask to a member; --helper starts a short helper on it: pick one')
      let step
      if (stepRaw !== undefined) {
        step = Number(stepRaw)
        if (!parent.plan || !parent.plan.length) fail(tid + ' has no plan to promote a step from: team task plan ' + tid + ' "a|b|c" first')
        if (!Number.isInteger(step) || step < 1 || step > parent.plan.length) fail('--step is the number of a plan step of ' + tid + ' (1-' + parent.plan.length + ')')
        const had = stepChild(boardOf(teamId).tasks, parent, step); if (had && had.status !== 'done') fail('step ' + step + ' of ' + tid + ' is already ' + had.id + ' (' + (had.owner || 'anyone free') + ', ' + had.status + ')')
      }
      const title = argv.join(' ').trim() || (step ? parent.plan[step - 1] : '')
      if (!title) fail('task split needs a title: team task split ' + tid + ' "<title>" (or --step <n> to use a plan step)')
      if (title.length > TITLE_MAX && !brief && !step) fail('the title is ' + title.length + ' characters; the limit is ' + TITLE_MAX + '. Keep it short and put the detail in --brief "<text>". Nothing was split.')
      if (after) checkAfter(after, null, tid)
      if (output !== undefined && !readOnly) fail('--output goes with --read-only')
      const forL = forName ? memberName(forName) : null
      if (forL && !running(forL)) fail('no running member named ' + forL + '. The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running'))
      const fields = taskFieldsFrom({ brief: brief || (step ? 'Step ' + step + ' of ' + tid + ' ("' + shortTitle(parent.title, 80) + '"): ' + parent.plan[step - 1] : undefined), doneWhen, readOnly, output: output ? resolve(output) : undefined })
      const pwd = parent.owner ? workFolderOf(teamId, parent) : null, pbr = pwd ? git(pwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']) : null
      const baseBranch = pbr && pbr.code === 0 && pbr.out ? pbr.out : null // C's merge rule: a code subtask branches off its parent's branch
      const child = addTask(teamId, { title: shortTitle(title, TITLE_MAX), ...fields, ...(baseBranch && !readOnly ? { base_branch: baseBranch } : {}), owner: forL, after: after ? after.toUpperCase() : null, ...childFields(boardOf(teamId).tasks, parent, myName, step ? { step } : {}) }, myName)
      log(teamId, { kind: 'task', from: myName, to: forL || 'board', text: child.id + ' split from ' + tid + (step ? ' (step ' + step + ')' : '') + ': ' + child.title, task: child.id, parent: tid })
      const res = { split: child.id, parent: tid, root: child.root, ...(step ? { step } : {}), title: child.title }
      if (forL) {
        const m = findMember(forL)
        const r = hc(['send', m.address, '<team-message from="' + myName + '">' + child.id + ' "' + child.title + '" is a subtask of ' + tid + ' for you (team task show ' + child.id + '). ' + (child.after && !doneIdsOf(teamId).has(child.after) ? 'It waits for ' + child.after + ' first; then take it with team task take ' + child.id : 'Take it with team task take ' + child.id + ' when you are free') + (child.base_branch ? '; for code, branch from ' + tid + "'s branch: git switch -c <branch> " + child.base_branch + ' (the merge needs it; never squash or rebase)' : '') + '; its result goes to ' + (parent.owner || myName) + ', who accepts it and merges your branch.</team-message>'])
        if (r.code === 0) noteCause(teamId, forL, 'task', myName)
        if (r.code === 0) res.told = forL; else res.notTold = forL + ' was NOT told: ' + ((r.stderr || r.stdout || '').trim().split('\n').pop().slice(0, 200) || 'hc send failed') + '. ' + child.id + ' waits on the board; the watchdog nudges it, or: team send ' + forL + ' "' + child.id + ' is yours" --direct'
      }
      if (helperOn) {
        const name = (hName || 'sub-' + child.id).toLowerCase() // not the bare id: t12 is also how Herdr names terminals
        const wd = parent.owner ? workFolderOf(teamId, parent) : null
        const code = !readOnly && !noWt && wd && git(wd, ['rev-parse', '--show-toplevel']).code === 0
        // the main folder of the repository, not the parent owner's worktree (git worktree add there would nest the new one inside it)
        const mainRoot = (d) => { const c = git(d, ['rev-parse', '--path-format=absolute', '--git-common-dir']); return c.code === 0 && /\/\.git$/.test(c.out) ? dirname(c.out) : d }
        const what = (child.brief || child.title) + (step ? '' : ' (subtask ' + child.id + ' of ' + tid + ')')
        const args = [fileURLToPath(import.meta.url), 'start', name, what, '--helper', 'short', '--task', child.id, ...(code ? ['--worktree', '--cwd', mainRoot(wd)] : []), ...(wantModel ? ['--model', wantModel] : []), ...(wantEffort ? ['--effort', wantEffort] : []), '--team', teamId]
        const r = spawnSync('node', args, { encoding: 'utf8', env: process.env, cwd: code ? wd : process.cwd(), timeout: 300000 })
        let j = null; try { j = JSON.parse(r.stdout) } catch {}
        if (r.status !== 0) res.helper = { started: false, why: String(r.stderr || r.stdout || '').replace(/^team: /, '').trim().split('\n')[0].slice(0, 300), note: child.id + ' stays in To do (anyone free); start a helper on it later: team start <name> "<what>" --helper short --task ' + child.id }
        else res.helper = { started: (j && (j.reused || j.name)) || name, ...(j && j.reused ? { reused: j.reused } : {}), ...(code ? { worktree: 'on ' + tid + '\'s branch' } : {}) }
      }
      if (myName !== 'lead' && myName !== 'you' && !isLead() && !helperOn) { addFyi(teamId, { to: 'lead', from: myName, text: myName + ' split ' + child.id + ' from ' + tid + ': ' + child.title + (forL ? ' (for ' + forL + ')' : helperOn ? ' (helper)' : '') + '. Its result goes to ' + myName + '; no action needed.' }); ensureWatchdog(teamId) }
      res.note = 'Its result comes to ' + (parent.owner || myName) + ' (team accept ' + child.id + ' / team reject ' + child.id + ' "<fix>"); merge a code subtask with team task merge ' + child.id + '. ' + tid + ' is done only when its subtasks are. team task tree ' + tid + ' shows them.'
      out(res); return
    }
    if (sub === 'tree') {
      const t = treeText(boardOf(teamId).tasks, tid); if (!t) fail('no task ' + tid + ' on the board')
      out(t); return
    }
    // T220 (C's merge rule): the parent's owner merges an accepted code subtask's branch into its own branch with a merge commit (never squash),
    // so the child's commits stay ancestors and are marked installed with the root. A conflict is refused, naming the files, with nothing changed.
    if (sub === 'merge') {
      const b = boardOf(teamId).tasks, k = b.find((x) => x.id === tid); if (!k) fail('no task ' + tid + ' on the board')
      const p = parentOf(k) && b.find((x) => x.id === parentOf(k)); if (!p) fail(tid + ' is not a subtask (it has no parent on the board)')
      if (!(isLead() || myName === 'lead' || myName === 'you') && p.owner !== myName) fail('the owner of ' + p.id + ' (' + (p.owner || 'nobody') + ') merges its subtasks')
      if (k.status !== 'done') fail(tid + ' is ' + k.status + ': accept it first (team accept ' + tid + ')')
      const wd = (p.owner && workFolderOf(teamId, p)) || process.cwd(), g = (a) => git(wd, a)
      const cs = childCommits(k); if (!cs.length && !k.branch) { out({ merged: false, note: tid + ' recorded no commits or branch: nothing to merge' }); return }
      if (cs.length && cs.every((c) => g(['merge-base', '--is-ancestor', c, 'HEAD']).code === 0)) { out({ merged: false, note: tid + "'s commits are already in " + p.id + "'s branch" }); return }
      const br = k.branch || cs[cs.length - 1]
      const r = mergeChild(g, br, 'Merge ' + tid + ' (subtask of ' + p.id + '): ' + shortTitle(k.title, 70))
      if (!r.ok) { log(teamId, { kind: 'task', from: myName, to: 'board', text: tid + ' not merged into ' + p.id + ': ' + r.why, task: tid }); fail('Not merged: ' + r.why + (r.conflicts && r.conflicts.length ? '. The merge was undone. Resolve with ' + (k.owner || 'the subtask\'s owner') + ' (rebase is not allowed: send it back with team reject ' + tid + ' "<what conflicts>") or merge by hand.' : '')) }
      changeTask(teamId, tid, { merged: { into: p.id, commit: r.commit, at: now() } }, myName, 'merged into ' + p.id + "'s branch (" + String(r.commit).slice(0, 9) + ')')
      log(teamId, { kind: 'task', from: myName, to: 'board', text: tid + ' merged into ' + p.id + ' at ' + String(r.commit).slice(0, 9), task: tid })
      out({ merged: tid, into: p.id, commit: r.commit }); return
    }
    if (sub === 'take') {
      // A5: a task that comes after one not yet done is not started (the watchdog and team task next wait for it too).
      const lockT = boardOf(teamId).tasks.find((x) => x.id === tid); if (isLocked(lockT)) fail(tid + ' is locked until ' + new Date(lockT.not_before).toLocaleString() + ' (--not-before). It cannot be taken before then; the watchdog tells its owner when it unlocks.')
      const waitT = boardOf(teamId).tasks.find((x) => x.id === tid); if (waitT && waitT.after && !doneIdsOf(teamId).has(waitT.after)) fail(tid + ' comes after ' + waitT.after + ', which is not done yet. Finish ' + waitT.after + ' first (team task show ' + waitT.after + '), or ask the lead to change the order')
      // Not one that someone is working on: checked and taken in one step, so two members taking it at once don't both get it. A member that has ended isn't working on it.
      // Herdr and git are asked before the lock: other changes to the board wait for it. Herdr only when somebody else has the task.
      let busyWith = null, over = null; const start = startMark(), held = boardOf(teamId).tasks.find((x) => x.id === tid)
      // Taken again, as after a compaction: it keeps where it began, or its commits and checks so far would no longer count.
      if (held && held.owner === myName && held.status === 'doing') {
        const took = [...(held.history || [])].reverse().find((h) => /taken|given to|assigned to/.test(h.what || ''))
        const same = held.takenAt ? held : changeTask(teamId, tid, { ...start, takenAt: (took && took.t) || start.takenAt }, myName, 'taken')
        out({ ...same, note: tid + ' is in your Doing already: carry on.' }); return
      }
      if (held && held.status === 'doing' && held.owner && held.owner !== myName && held.owner !== 'you') rosterOf()
      const t = withBoardLock(teamId, () => {
        const cur = boardToChange(teamId).tasks.find((x) => x.id === tid), by = cur && cur.status === 'doing' && cur.owner !== myName ? cur.owner : null
        if (cur && (cur.status === 'review' || cur.status === 'done') && cur.owner && cur.owner !== myName) { over = cur; return null }
        if (by && (by === 'you' || (findMember(by) || {}).state === 'live')) { busyWith = by; return null }
        return changeTask(teamId, tid, { owner: myName, status: 'doing', ...(cur && cur.status === 'done' ? { stage: undefined, doneAt: undefined } : {}), ...start }, myName, 'taken')
      })
      if (rosterGap && t && held && held.status === 'doing' && held.owner && held.owner !== myName) { changeTask(teamId, tid, { owner: held.owner, status: 'doing', base: held.base, takenAt: held.takenAt }, myName, 'given back to ' + held.owner); fail(tid + ' is in Doing by ' + held.owner + ', and ' + NO_ANSWER) }
      if (over) fail(tid + (over.status === 'review' ? ' is in Review: ' : ' is done: ') + over.owner + ' finished it, so it was not taken. ' + (over.status === 'review' ? 'To send it back: team reject ' + tid + ' "<what to change>"' : 'More work on it is a new task: team task add "<title>"'))
      if (busyWith) fail(tid + ' is in Doing by ' + busyWith + ', so it was not taken. ' + (myName === 'lead' || myName === 'you' ? 'To hand it to someone else: team task assign ' + tid + ' <name>' : 'If you should have it, ask the lead to hand it over (team task assign ' + tid + ' ' + myName + '), or take another one: team task next'))
      if (!t) fail('no task ' + tid)
      log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' taken: ' + shortTitle(t.title), task: t.id })
      // One task at a time: a second one in Doing is the one that gets forgotten.
      const also = boardOf(teamId).tasks.filter((x) => x.owner === myName && x.status === 'doing' && x.id !== t.id).map((x) => x.id)
      const peersT = peerLines(boardOf(teamId).tasks, t, myName)   // T205 fix 5
      const staleT = staleBaseWarning(workdirOf(teamId, myName) || process.cwd(), HOME) // T217: the member's worktree, wherever its shell is
      out({ ...t, ...(peersT.length ? { peers: peersT } : {}), ...(staleT ? { staleBase: staleT } : {}), ...(also.length ? { alsoDoing: 'You also have ' + also.join(', ') + ' in Doing. Work on one task at a time: put the one you are not doing now back with team task move ' + also[0] + ' todo.' } : {}) }); return
    }
    if (sub === 'done') {
      // Whether it can be done at all, before a question is filed for it.
      { const b0 = boardOf(teamId).tasks.find((x) => x.id === tid), mem = myName !== 'lead' && myName !== 'you' && !isLead()
        if (!b0) fail(findTask(teamId, tid) ? tid + ' is done and archived' : 'no task ' + tid)
        if (mem && b0.owner && b0.owner !== myName) fail(tid + ' is ' + b0.owner + '\'s: only ' + b0.owner + ' or the lead finishes it' + (b0.status === 'review' ? ' (team accept ' + tid + ' takes a result in Review)' : ''))
        if (b0.status === 'done') fail(tid + ' is done already' + (b0.result ? ': ' + shortTitle(b0.result, 120) : '') + '. More to say about it: team task edit ' + tid + ' --notes "..."; more work on it: team task add "<title>"') }
      const askedQ = askFromFlags()
      const nowFlag = has('--now')
      const ctxDone = contextFiles(flag('--context'))
      // Structured done (A6): what was committed, which files, what ran, what was not checked, what is risky.
      const dCommit = flag('--commit'), dFiles = flag('--files'), dTests = flag('--tests'), dUnver = flag('--unverified'), dRisks = flag('--risks')
      const noQuestions = has('--no-questions')
      const strayDone = argv.filter((x) => /^--[a-z]/i.test(x)); if (strayDone.length) fail('task done does not know ' + strayDone.join(', ') + '. Flags: --commit <sha>, --files a,b, --tests "<what ran>: <result>", --unverified "<what>", --risks "<what>", --context <file[:lines]>, --no-questions, --now')
      // One commit, several, a range, or one with its branch or a date next to it. Kept is the last one, and the others beside it: what reads it later (installed, released, merged) asks git about one commit at a time.
      let dLast = dCommit, dOthers = []
      if (dCommit) {
        const b0 = boardOf(teamId).tasks.find((x) => x.id === tid), places = [...new Set([process.cwd(), b0.owner && workFolderOf(teamId, b0)].filter(Boolean))], dirs = places.filter((d) => git(d, ['rev-parse', '--git-dir']).code === 0)
        const inAny = (x) => dirs.find((d) => git(d, ['rev-parse', '--verify', '--quiet', x + '^{commit}']).code === 0), words = dCommit.split(/[\s,;:()#`@]+|\.{2,3}|\.$/).filter(Boolean)
        const shas = words.filter((x) => /^[0-9a-f]{7,40}$/i.test(x) && (!/^\d+$/.test(x) || inAny(x))) // 20261228 is a date, unless it is a commit
        if (dirs.length && !(shas.length ? shas.every(inAny) : words.some(inAny))) fail('--commit ' + dCommit + ': no such commit in ' + places.join(' or ') + '. Run it in the folder it was made in, or leave --commit out')
        if (shas.length) { // however they were listed (git log prints the newest first), the last is the one that has the others behind it
          const behind = (x) => { const d = inAny(x); return d ? shas.filter((y) => y !== x && git(d, ['merge-base', '--is-ancestor', y, x]).code === 0).length : 0 }
          const l = shas.length > 1 && shas.length <= 20 ? shas.map((x) => [behind(x), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]) : shas; dLast = l[l.length - 1]; dOthers = l.slice(0, -1)
        } else if (words.length === 1 && inAny(words[0])) dLast = git(inAny(words[0]), ['rev-parse', '--short=9', words[0] + '^{commit}']).out // HEAD or a branch means something else tomorrow
        // "abc1234..." is a shortened hash; "main.." or "main..." alone goes on to HEAD. What came in with a merge is somebody else's.
        const range = /([\w./~^@{}-]*[\w~^}-])\.{2,3}([\w./~^@{}-]*[\w~^}-])/.exec(dCommit) || (/^[0-9a-f]{7,40}\.{3}/i.test(dCommit.trim()) ? null : /^([\w./~^@{}-]*[\w~^}-])\.{2,3}(?:\s*\([^)]*\))?$/.exec(dCommit.trim())), at = range && dirs.find((d) => git(d, ['rev-parse', '--verify', '--quiet', (range[2] || 'HEAD') + '^{commit}']).code === 0)
        if (at && inAny(range[1])) { const l = git(at, ['rev-list', '--reverse', '--first-parent', '--no-merges', '-n', '60', range[1] + '..' + (range[2] || 'HEAD')]).out.split('\n').filter(Boolean); if (l.length) { dLast = l[l.length - 1]; dOthers = l.slice(0, -1) } }
      }
      const note = (argv.join(' ').trim() + (askedQ ? ' (question filed for the person as ' + askedQ + ')' : '')).trim()
      const done = doneRecord({ summary: note, commit: dLast, others: dOthers, files: dFiles, tests: dTests, unverified: dUnver, risks: dRisks })
      { const kids = childrenOf(boardOf(teamId).tasks, tid); if (kids.length) done.children = kids.map(childLine) } // T220: the parent's report carries each subtask's one line
      // A short helper's result goes to Review: the lead accepts it (team accept, which ends the helper) or sends it
      // back (team reject). It needs the lead's decision, so it is never held with the routine reports.
      const helperShort = labelsOf(myTerm).life === 'short' && myName !== 'lead' && myName !== 'you'
      const before = boardOf(teamId).tasks.find((x) => x.id.toLowerCase() === tid.toLowerCase())
      // T220 core 2 and 3: a subtask's result goes to its parent's owner, who accepts or rejects it (a short helper's or a member's alike); the lead
      // gets an FYI line, no turn. When the parent's owner is the lead, gone, or the one who did it, nothing changes (the lead, as before).
      const reviewer = myName !== 'lead' && myName !== 'you' && before ? reviewerOf(boardOf(teamId).tasks, { ...before, owner: myName }, (n) => !!findMember(n)) : null
      const isShort = helperShort || !!reviewer // the result waits in Review
      // T220: the parent is done only when its subtasks are: none open, and every code subtask merged into its branch (C's merge rule).
      if (before && childrenOf(boardOf(teamId).tasks, before.id).length) {
        const kids = childrenOf(boardOf(teamId).tasks, before.id), open = kids.filter((k) => k.status !== 'done')
        if (open.length) fail('Not done: ' + before.id + ' has open subtasks: ' + open.map((k) => k.id + ' (' + (k.owner || 'anyone free') + ', ' + k.status + ')').join(', ') + '. Accept or finish them first (team task tree ' + before.id + '), or remove one that is no longer needed (team task remove <id>).')
        const wdP = (before.owner && workFolderOf(teamId, before)) || process.cwd()
        const um = kids.length && git(wdP, ['rev-parse', '--git-dir']).code === 0 ? unmergedChildren((a) => git(wdP, a), kids, before.id) : []
        if (um.length) fail('Not done: ' + um.map((k) => k.id).join(', ') + ' committed work that is not in your branch yet. Merge each with team task merge <id> (a merge commit, never squash), then team task done ' + before.id + '.')
      }
      const evidence = before ? evidenceFor(before, myName) : null // kept on the task, apart from its result: test output can hold code
      const evLines = evidence ? evidenceLines(evidence).map((l) => l.replace('<T>', tid)) : []
      const flagged = Boolean(evidence && evidence.flags && evidence.flags.some((f) => f.level !== 'info'))
      // A33 item 9: a task for a UI request (tag ui) is done only after a live check: a team check of a live-check or render command, exit 0, for this
      // task or a helper's part of it. The lead and the person are not held (they do not do the work).
      if (myName !== 'lead' && myName !== 'you' && before && before.request) {
        const ask = asksOf(teamId).find((a) => a.id === before.request)
        if (ask && (ask.tags || []).includes('ui')) {
          const pats = livePatterns(HOME), ids = new Set([before.id, ...childrenOf(boardOf(teamId).tasks, before.id).map((x) => x.id)])   // T220: children by parent (and the old 'T9 part:' titles)
          let all = []; try { const d = join(dirOf(teamId), 'checks'); for (const f of readdirSync(d)) all.push(...readChecks(join(d, f))) } catch {}
          const since = [...(before.history || [])].filter((h) => /taken|given to|assigned to|sent back/.test(h.what || '')).map((h) => h.t).sort().pop() || before.takenAt || ''
          const tried = all.filter((c) => ids.has(c.task) && (!since || String(c.at) >= since) && pats.some((p) => p.test(String(c.cmd || ''))))
          if (!tried.some((c) => c.exit === 0)) fail('Not done: ' + before.id + ' is for ' + ask.id + ', a UI request (tag ui), and ' + (tried.length ? 'its live check failed (' + tried[tried.length - 1].id + ', exit ' + tried[tried.length - 1].exit + ')' : 'no live check is on record for it') + '. While ' + before.id + ' is in your Doing, run one through team check, for example: team check team smoke --part <the part you changed>; team check herdr-app check <mod folder>; or a render test (team check node scripts/test-render.mjs). Then task done again. Not UI work after all? Ask the lead to untag it: team request untag ' + ask.id + ' ui.')
        }
      }
      // T108: a question for the person sits in the report or in a spec/design file this task wrote and was never filed with team ask: refuse, so it reaches the person.
      if (myName !== 'lead' && myName !== 'you') {
        const texts = [{ from: 'the report', text: [note, dUnver, dRisks].filter(Boolean).join('\n') }]
        const top = (evidence && evidence.top) || process.cwd(), names = new Set([...(dFiles ? dFiles.split(',').map((x) => x.trim()) : []), ...((evidence && evidence.paths) || [])])
        for (const f of [...names].filter((x) => /\.(md|markdown|txt)$/i.test(x)).slice(0, 12)) { try { const fp = isAbsolute(f) ? f : join(top, f); if (existsSync(fp) && statSync(fp).size < 300000) texts.push({ from: f, text: readFileSync(fp, 'utf8') }) } catch {} }
        const filed = questionsOf(teamId).filter((q) => (q.by === myName || q.from === myName) && q.status !== 'withdrawn').flatMap((q) => [q.q, q.details].filter(Boolean))
        const open = unfiledQuestions(texts, filed)
        if (open.length && !noQuestions) fail('Not done: ' + open.length + ' question' + (open.length > 1 ? 's' : '') + ' for the person ' + (open.length > 1 ? 'are' : 'is') + ' in prose, not filed:\n' + open.slice(0, 6).map((x) => '  - ' + x.line + ' (' + x.from + ')').join('\n') + '\nFile each: team ask "<question>" --options "a|b" --default a --reversible yes --deadline 4h, or in this same call: team task done ' + tid + ' "<result>" --ask "<question>" --options "a|b" --default a --reversible yes --deadline 4h (it reaches the person through the lead; you may have 3 open). If they are not questions for the person, say so with --no-questions (logged).')
        if (open.length && noQuestions) log(teamId, { kind: 'task', from: myName, to: 'board', text: tid + ' done with --no-questions: ' + open.length + ' possible question' + (open.length > 1 ? 's' : '') + ' not filed (' + open.slice(0, 3).map((x) => x.line.slice(0, 60)).join(' | ') + ')', task: tid })
      }
      // B6: where the work is in git (branch, base, commits), and its stage: done.
      const ownWd = before && before.owner && workFolderOf(teamId, before)
      const pos = before && parentOf(before) && !ownWd ? {} : gitPosition(ownWd || process.cwd(), before), gitFields = pos.commits || pos.branch ? { branch: pos.branch, base: pos.base, commits: pos.commits } : {}
      const t = changeTask(teamId, tid, { status: isShort ? 'review' : 'done', ...(isShort ? {} : { stage: 'done' }), ...gitFields, result: note || undefined, done, ...(evidence ? { evidence } : {}), ...(isShort ? { reviewAt: now() } : {}) }, myName, (isShort ? 'done, in Review' : 'done') + (done.summary ? ': ' + done.summary.split('\n')[0].slice(0, 80) : ''))
      if (!t) fail('no task ' + tid)
      // A member's "task done" is its report: the lead gets the result as a message, so there is no separate team report.
      let reported = false, unsent = null
      if (myName !== 'lead' && myName !== 'you') {
        const starterM = reviewer ? findMember(reviewer) : helperShort && labelsOf(myTerm)['chatdeck.starter'] ? findMember(labelsOf(myTerm)['chatdeck.starter']) : null // T136: a helper a member started reports to that member; T220: a subtask to its parent's owner
        const leadM = starterM || rosterOf().find((m) => m.labels.role === 'lead')
        if (leadM) {
          const open = starterM ? [] : requestsOf(teamId).filter((x) => x.status === 'open' && x.to === myName && x.from === 'lead')
          const answered = open.length === 1 ? closeRequest(teamId, open[0].id, { by: myName, matched: true }) : null
          const body = t.id + ' done: ' + shortTitle(t.title) + (note ? '\n' + note : '') + '\n' + doneLines(done).join('\n') + (evLines.length ? '\n' + evLines.join('\n') : '') + contextBlock(ctxDone) + (done.children ? '\nSubtasks:\n' + done.children.map((x) => '  ' + x).join('\n') : '') + (isShort ? '\n(' + (helperShort ? 'Short helper' : 'Subtask of ' + parentOf(t)) + ', in Review: team accept ' + t.id + ' takes it' + (helperShort ? ' and ends ' + myName : '') + '; team reject ' + t.id + ' "<what to fix>" sends it back.)' : '')
          const how = starterM ? (hc(['send', starterM.address, '<team-message from="' + myName + '">' + body + '</team-message>']).code === 0 ? (noteCause(teamId, nameOf(starterM), 'report', myName), 'sent') : 'failed') : deliverToLead(leadM, '<team-message from="' + myName + '"' + (answered ? ' re="' + answered.id + '"' : '') + '>' + body + '</team-message>', !nowFlag && !answered && !flagged && isRoutineReport(note))   // T179: a short helper's routine result is held like any other (it waits in Review for the lead anyway)
          if (how !== 'failed') { reported = how; log(teamId, { kind: 'msg', from: myName, to: starterM ? nameOf(starterM) : 'lead', text: body, route: { choice: 'direct', why: 'task done' }, task: t.id, ...(how === 'held' || how === 'queued' ? { held: true } : {}), ...(answered ? { re: answered.id } : {}) }) } else unsent = nameOf(starterM)
        }
      }
      log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + (isShort ? ' done, in Review: ' : ' done: ') + shortTitle(t.title) + (note && !reported ? ' (' + note.slice(0, 200) + ')' : ''), task: t.id })
      const tip = note.length > 1200 ? 'That result was ' + note.length + ' characters. Next time put the details in a file and give its path, with the result in 1-3 lines.' : undefined
      // The member's next task, if the board has one for it: take it now rather than wait for the lead.
      // A task already in Doing comes first: the turn that closes one task is where the next one gets forgotten.
      const stillDoing = helperShort ? null : [...boardOf(teamId).tasks].sort(byRank).find((x) => x.owner === myName && x.status === 'doing')
      const nextT = helperShort || stillDoing ? null : nextTaskFor(teamId, myName) 
      // Requests this member is still waiting on: worth closing when the task they were for is done.
      const stillWaiting = requestsOf(teamId).filter((x) => x.status === 'open' && x.from === myName).map((x) => x.id + ' (to ' + x.to + ')')
      out({ ...t, history: undefined, evidence: evidence ? { summary: evLines, flags: evidence.flags.filter((f) => f.level !== 'info').map((f) => f.text) } : evidenceLost || undefined, reported: unsent ? 'Your result did NOT reach ' + unsent + ' (hc send failed). It is on the board; tell it yourself: team send ' + unsent + ' "' + t.id + ' is done, in Review".' : reported === 'queued' ? QUEUED_NOTE : reported === 'held' ? HELD_NOTE.replace('Held for the lead', 'Your result is held for the lead') : reported ? 'The lead has your result as a message; no separate team report needed.' : undefined, next: stillDoing ? 'You still have ' + stillDoing.id + ' "' + shortTitle(stillDoing.title, 60) + '" in Doing: start on it now, in this turn.' : nextT ? nextT.id + ' "' + shortTitle(nextT.title, 60) + '": take it with team task take ' + nextT.id + ' and start on it now, in this turn.' : undefined, ...(stillWaiting.length ? { stillWaiting: 'You still have open requests: ' + stillWaiting.join(', ') + '. If you no longer need an answer: team requests --close <id>.' } : {}), tip , ...(isShort ? { review: 'Your result is with ' + (reviewer || labelsOf(myTerm)['chatdeck.starter'] || 'the lead') + ' for review: it accepts it' + (helperShort ? ' (you end)' : '') + ' or sends it back with what to fix.' + (helperShort ? ' End your turn now.' : '') } : {}) })
      return
    }
    if (sub === 'show') { // the board, then the archive (team board archive)
      const id = tid; if (!id) fail('task show needs a task id: team task show T46')
      const f = findTask(teamId, id); if (!f) fail('no task ' + id + ' on the board or in the archive (board-archive.jsonl)')
      const peersS = f.archived ? [] : peerLines(boardOf(teamId).tasks, f.task, myName)   // T205 fix 5
      out(has('--json') ? { ...f.task, archived: f.archived, ...(peersS.length ? { peers: peersS } : {}) } : (f.archived ? 'Archived ' + String(f.task.archivedAt || '').slice(0, 10) + ' (board-archive.jsonl)\n' : '') + taskText(f.task, f.archived ? null : boardOf(teamId).tasks) + (peersS.length ? '\nLinked tasks:\n  ' + peersS.join('\n  ') : '')); return
    }
    // B1: the plan and checkpoints of a task. The checkpoint records HEAD of the owner's worktree and whether it is dirty.
    if (sub === 'plan') {
      const id = tid; if (!id) fail('task plan needs a task id: team task plan T46 "step 1|step 2|step 3"')
      const tk = boardOf(teamId).tasks.find((x) => x.id === id); if (!tk) fail('no task ' + id)
      const stray = argv.filter((x) => /^--[a-z]/i.test(x)); if (stray.length) fail('task plan does not know ' + stray.join(', ') + '. Usage: team task plan ' + id + ' "step 1|step 2"')
      const text = argv.join(' ').trim()
      if (!text) { out(tk.plan && tk.plan.length ? tk.plan.map((x, i) => { const k = stepChild(boardOf(teamId).tasks, tk, i + 1); return (i + 1) + '. ' + x + (k ? stepLink(k) : '') }).join('\n') : 'No plan for ' + id + ' yet: team task plan ' + id + ' "step 1|step 2|step 3"'); return }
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
      const cwd = (tk.owner && workFolderOf(teamId, tk)) || process.cwd()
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
      const newName = flag('--new'), dry = dryFlag(), force = has('--force'), inDir = flag('--in')
      const to = (argv.shift() || '').toLowerCase()
      noStray('task handoff', '--new <name>, --in <dir>, --dry, --force')
      if (!dry && !force && ['done', 'review'].includes(tk.status)) fail(id + ' is ' + (tk.status === 'done' ? 'done' : 'in Review') + ' already. To hand it over all the same: --force')
      if (!dry && !force && (isLocked(tk) || (tk.after && !doneIdsOf(teamId).has(tk.after)))) fail(id + (isLocked(tk) ? ' is locked until ' + new Date(tk.not_before).toLocaleString() : ' comes after ' + tk.after + ', which is not done yet') + '. To hand it over all the same: --force')
      if (!dry && !newName && !to) fail('say who takes it: team task handoff ' + id + ' <member>  or  --new <name>  (--dry shows the brief only)')
      const cwd = inDir ? resolve(inDir) : (tk.owner && workFolderOf(teamId, tk)) || null
      if (!cwd) fail(id + ' has no worktree on record' + (tk.owner ? ' (' + tk.owner + ' has none)' : '') + '. Give the folder with --in <dir>, or start a member on it with team start --worktree.')
      if (git(cwd, ['rev-parse', '--git-dir']).code !== 0) fail(cwd + ' is not a git folder')
      const oldM = tk.owner && running(tk.owner)
      if (!dry && oldM && oldM.status === 'working' && nameOf(oldM) !== to && !force) fail(tk.owner + ' is still working in ' + cwd + '. Two sessions in one worktree overwrite each other: stop it first (team stop ' + tk.owner + ', which snapshots its work) or use --force.')
      let target = null, nm = newName ? newName.toLowerCase() : to
      if (newName && !/^[a-z0-9][a-z0-9_-]*$/.test(nm)) fail('a member name is lowercase letters, digits, - and _')
      if (newName && (findMember(nm) || formerMembers(teamId).byName.has(nm))) fail(nm + ' already exists on this team. Pick another name, or hand over to it: team task handoff ' + id + ' ' + nm)
      if (!newName && !dry) { target = running(nm); if (!target) fail((endedHint(teamId, nm, formerMembers(teamId).byName) || 'no member named ' + nm + '.') + ' Hand it over to a running member, or --new <name>.'); nm = nameOf(target) }
      // Nothing is lost: uncommitted work is snapshotted before anyone else touches the folder.
      const snap = dry ? { skipped: 'dry' } : WIP.snapshot(cwd, { team: teamId, task: id, why: 'handoff', member: tk.owner || myName })
      const brief = resumeBrief(teamId, tk, { cwd, restore: !dry, member: nm })
      if (dry) { out(brief.text); return }
      const wt = Object.values(worktreesOf(teamId)).find((x) => x.path === cwd) || { path: cwd, root: git(cwd, ['rev-parse', '--show-toplevel']).out }
      const prev = { owner: tk.owner, status: tk.status, work_in: tk.work_in || null }
      const lead = rosterOf().find((m) => labelsOf(m).role === 'lead')
      const head = 'Task ' + id + ' is handed over to you by ' + myName + (tk.owner ? ' (it was ' + tk.owner + "'s)" : '') + ' and is in your Doing. Work in ' + cwd + ' (same worktree and branch: do not make a new one). Read the brief, then carry on from the last checkpoint. Checkpoint as you go: team task progress ' + id + ' "<done>" --next "<next>".\n\n'
      changeTask(teamId, id, { owner: nm, status: 'doing', work_in: { path: cwd, owner: nm } }, myName, 'handed over' + (prev.owner ? ' from ' + prev.owner : '') + ' to ' + nm)
      if (newName) {
        changeTeamFile(teamId, 'worktrees.json', {}, (all) => { all[nm] = { ...wt, at: now(), sharedWith: tk.owner || null } })
        const f = formerMembers(teamId).byName.get(tk.owner) || {}, er = endedOf(teamId)[tk.owner] || {}
        const model = er.model || f.model || 'sonnet', effort = er.effort || f.effort || 'medium'
        const fresh = boardOf(teamId).tasks.find((x) => x.id === id)
        const s = spawnClaude({ id: teamId, name: nm, role: 'implementer', life: 'worker', model, effort, prompt: workerPrompt(teamId, info, nm, 'implementer', tk.title + specLine(fresh), lead ? lead.address : info.lead, { boardTask: fresh, worktree: wt }) + '\n\n' + head + brief.text, cwd, outlive: true, parent: lead ? lead.address : undefined, task: tk.title })
        if (!s.ok) { changeTask(teamId, id, prev, myName, nm + ' could not start; handoff undone'); changeTeamFile(teamId, 'worktrees.json', {}, (all) => { delete all[nm] }); fail('could not start ' + nm + ': ' + s.raw.stderr.trim()) }
        hc(['label', s.address, 'chatdeck.task=' + tk.title.slice(0, 200)])
        log(teamId, { kind: 'start', from: myName, to: nm, address: s.address, session: s.session, role: 'implementer', life: 'worker', model, effort, text: tk.title, task: id, worktree: cwd })
        log(teamId, { kind: 'task', from: myName, to: nm, text: id + ' handed over from ' + (prev.owner || 'nobody') + ' to new member ' + nm + ' in ' + cwd, task: id })
        out({ handedOver: id, to: nm, address: s.address, worktree: cwd, ...(WIP.lostNote(snap) ? { warning: WIP.lostNote(snap) } : {}), ...(snap.sha ? { snapshot: snap.n } : {}), ...(brief.restored && brief.restored.ok ? { restored: brief.restored.n } : {}) }); return
      }
      noteCause(teamId, nm, 'task', myName)
      const sent = hc(['send', target.address, '<team-message from="' + myName + '">' + head + brief.text + '</team-message>'])
      if (sent.code !== 0) { changeTask(teamId, id, prev, myName, 'handoff to ' + nm + ' could not be delivered; undone'); fail('could not send the brief to ' + nm + ': ' + (sent.stderr || '').trim().split('\n')[0]) }
      log(teamId, { kind: 'task', from: myName, to: nm, text: id + ' handed over from ' + (prev.owner || 'nobody') + ' to ' + nm + ' (work in ' + cwd + ')', task: id })
      out({ handedOver: id, to: nm, worktree: cwd, ...(WIP.lostNote(snap) ? { warning: WIP.lostNote(snap) } : {}), ...(snap.sha ? { snapshot: snap.n } : {}), ...(brief.restored && brief.restored.ok ? { restored: brief.restored.n } : {}) }); return
    }
    // B2: snapshots of a task's uncommitted work (bin/wip.mjs). The folder is the owner's worktree (or --in <dir>, or here).
    if (sub === 'wip' || sub === 'restore') {
      const id = tid; if (!id) fail('task ' + sub + ' needs a task id: team task ' + sub + ' T46')
      // Work of a member that had no task is kept under its name.
      const who = id.toLowerCase(), found = findTask(teamId, id), tk = found ? found.task : endedOf(teamId)[who] || formerMembers(teamId).byName.has(who) || findMember(who) ? { id: '_' + who, owner: who } : null; if (!tk) fail('no task or member ' + id)
      const inDir = flag('--in'), snapN = flag('--snapshot'), force = has('--force')
      const cwd = inDir ? folderArg(inDir, '--in') : (tk.owner && workFolderOf(teamId, tk)) || process.cwd()
      const hint = '(folder ' + cwd + (tk.owner ? ', ' + tk.owner + "'s worktree" : '') + ')'
      if (sub === 'wip') {
        const L = WIP.list(cwd, { team: teamId, task: tk.id })
        out(has('--json') ? L : L.length ? 'Snapshots of ' + (found ? id : who) + ' ' + hint + ', newest last:\n' + L.map((s) => '  ' + WIP.describe(cwd, s)).join('\n') + '\nPut one back: team task restore ' + (found ? id : who) + ' [--snapshot <n>] [--force]' : 'No snapshots of ' + (found ? id : who) + ' ' + hint + '. They are taken when a turn ends with uncommitted work, on team stop, and when a usage limit is near.')
        return
      }
      const r = WIP.restore(cwd, { team: teamId, task: tk.id, n: snapN, force, member: myName })
      if (!r.ok) fail(r.error)
      log(teamId, { kind: 'task', from: myName, to: 'board', text: id + ' restored: ' + r.note, task: id })
      out({ restored: id, in: cwd, ...r }); return
    }
    if (sub === 'edit') {
      const id = tid; if (!id) fail('task edit needs a task id: team task edit T46 --brief "..."')
      const brief = flag('--brief'), doneWhen = flag('--done-when'), spec = flag('--spec'), request = flag('--request'), after = flag('--after'), notes = flag('--notes'), title = flag('--title'), nbRaw = flag('--not-before')
      const ctxE = contextFiles(flag('--context'))
      const stray = argv.filter((x) => /^--[a-z]/i.test(x)); if (stray.length) fail('task edit does not know ' + stray.join(', ') + '. Flags: --title, --brief, --done-when "a|b", --spec, --request, --after, --not-before, --notes, --context')
      if (argv.length) fail('task edit got extra words: ' + argv.join(' ') + '. Quote a value that has spaces, e.g. --brief "text"')
      if (title && title.length > TITLE_MAX) fail('the title is ' + title.length + ' characters; the limit is ' + TITLE_MAX + '. Put the detail in --brief. Nothing was changed.')
      const cur = boardOf(teamId).tasks.find((x) => x.id === id); if (!cur) fail('no task ' + id)
      if (request && !asksOf(teamId).some((a) => a.id === request.toUpperCase())) fail('no ask ' + request + ' on the record (team request list shows them)')
      if (after !== undefined && !/^(none|off|clear)$/i.test(after)) checkAfter(after, id)
      const patch = { ...taskFieldsFrom({ brief, doneWhen, spec: spec !== undefined ? specPathOrFail(spec) : undefined, request, context: ctxE }) }
      if (title) patch.title = title
      if (notes !== undefined) patch.notes = notes
      if (after !== undefined) patch.after = /^(none|off|clear)$/i.test(after) ? null : after.toUpperCase()   // T140: none clears, like --not-before none
      if (nbRaw !== undefined) { if (/^(none|off|clear)$/i.test(nbRaw)) { patch.not_before = null; patch.unlock_told = null } else { const nb = whenAhead(nbRaw, '--not-before'); patch.not_before = nb; patch.unlock_told = null } }
      if (!Object.keys(patch).length) fail('task edit needs something to change: --title, --brief, --done-when, --spec, --request, --after, --not-before, --notes or --context')
      const changed = Object.keys(patch).join(', ')
      const t = changeTask(teamId, id, (now) => (patch.context && now.context ? { ...patch, context: [...now.context, ...patch.context] } : patch), myName, 'edited: ' + changed)
      log(teamId, { kind: 'task', from: myName, to: 'board', text: id + ' edited (' + changed + ')', task: id })
      out(t); return
    }
    if (sub === 'move') { const st = (argv.shift() || '').toLowerCase(); if (!STATUSES.includes(st)) fail('status is one of ' + STATUSES.join(', ')); const note = argv.join(' ')
      // Done and Doing mean what team task done and take make of them, however a task gets there.
      const all = boardOf(teamId).tasks, cur = all.find((x) => x.id === tid); if (!cur) fail('no task ' + tid)
      const mem = myName !== 'lead' && myName !== 'you' && !isLead(), patch = { status: st, ...(cur.status === 'done' && st !== 'done' ? { stage: undefined, doneAt: undefined } : {}) }
      if (st === 'done' && cur.status !== 'done') {
        const open = childrenOf(all, tid).filter((k) => k.status !== 'done'); if (open.length) fail('Not done: ' + tid + ' has open subtasks: ' + open.map((k) => k.id + ' (' + k.status + ')').join(', '))
        if (mem) fail('finish it with team task done ' + tid + ' "<result>": that keeps the result and tells the lead')
        patch.stage = 'done'
      }
      if (st === 'doing' && cur.status !== 'doing') {
        if (isLocked(cur)) fail(tid + ' is locked until ' + new Date(cur.not_before).toLocaleString() + '. To start it now: team task edit ' + tid + ' --not-before none')
        if (cur.after && !doneIdsOf(teamId).has(cur.after)) fail(tid + ' comes after ' + cur.after + ', which is not done yet. To start it now: team task edit ' + tid + ' --after none')
        if (!cur.owner) { if (!mem) fail(tid + ' has no owner to do it: team task assign ' + tid + ' <member> first'); Object.assign(patch, { owner: myName }, startMark()) }
      }
      const t = changeTask(teamId, tid, patch, myName, 'moved to ' + st + (note ? ': ' + note.slice(0, 200) : '')); if (!t) fail('no task ' + tid); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' → ' + st + (note ? ' (' + note.slice(0, 200) + ')' : ''), task: t.id }); out(t); return }
    if (sub === 'assign') { let who = (argv.shift() || '').toLowerCase(); if (!running(who)) fail((endedHint(teamId, who, formerMembers(teamId).byName) || 'no member named ' + who + '.') + ' The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running')); who = memberName(who); const was = boardOf(teamId).tasks.find((x) => x.id === tid); if (!was) fail('no task ' + tid); if (was.owner === who) { out({ ...was, note: tid + ' is ' + who + '\'s already' }); return }
      const t = changeTask(teamId, tid, { owner: who, ...(was.status === 'doing' ? handedTo(was, who, workFolderOf(teamId, { ...was, owner: who })) : {}) }, myName, 'assigned to ' + who); if (!t) fail('no task ' + tid)
      // Both hear of it: the new owner may be at rest, and the old one may be working on it.
      const told = {}, ready = !isLocked(t) && !(t.after && !doneIdsOf(teamId).has(t.after)) && !['done', 'review'].includes(t.status)
      if (who !== myName && ready) { noteCause(teamId, who, 'task', myName); told.told = tellOr(running(who).address, who, myName, '<team-message from="' + myName + '">' + tid + ' is yours now: ' + t.title + (was.owner ? ' (it was ' + was.owner + '\'s)' : '') + '.' + (t.status === 'doing' ? ' It is in your Doing.' : ' Take it with team task take ' + tid + '.') + ' The whole task: team task show ' + tid + '</team-message>') ? who : who + ' could not be told now: it hears with its next message' }
      if (was.owner && was.owner !== myName && was.status !== 'done' && running(was.owner)) { addFyi(teamId, { to: was.owner, from: myName, text: tid + ' "' + shortTitle(t.title, 80) + '" went to ' + who + (was.status === 'doing' ? ': stop working on it, and commit what you have.' : ': it is no longer yours.') }); ensureWatchdog(teamId); told.formerOwner = was.owner + ' gets an FYI' }
      log(teamId, { kind: 'task', from: myName, to: who, text: t.id + ' assigned: ' + shortTitle(t.title), task: t.id }); out({ ...t, ...told }); return }
    if (sub === 'remove') { const t = removeTask(teamId, tid); if (!t) fail('no task ' + tid)
      const had = t.owner && t.owner !== myName && t.status !== 'done' ? running(t.owner) : null, helperLeft = had && had.labels.life === 'short'
      if (had && !helperLeft) { addFyi(teamId, { to: nameOf(had), from: myName, text: tid + ' "' + shortTitle(t.title, 80) + '" was taken off the board' + (t.status === 'doing' ? ': stop working on it.' : '.') }); ensureWatchdog(teamId) }
      log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' removed: ' + shortTitle(t.title) + (t.freed.length ? ' (' + t.freed.join(', ') + ' no longer wait' + (t.freed.length === 1 ? 's' : '') + ' for it)' : ''), task: t.id }); out({ removed: tid, ...(t.freed.length ? { noLongerWaiting: t.freed } : {}), ...(helperLeft ? { stillRunning: nameOf(had) + ' was started for this and still runs: team stop ' + nameOf(had) } : {}), tip: 'Removing a task to add it again later only changes its order: team task order <id> <id> ... does that without new ids.' }); return }
  }
  // Permission rules for the team's folder, proposed from the commands members ran, applied only when the person says so.
  if (cmd === 'perms') {
    const info = teamInfo(teamId); if (!info) fail('perms needs --team <id>')
    // One flag a rule, or a list with commas; a comma inside the brackets belongs to the rule.
    const every = (k) => { const l = []; for (let v; (v = flag(k)) !== undefined;) l.push(...v.split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean)); return l }
    const A = every('--apply'), R = every('--remove'), add = A.join(', '), remove = R.join(', '); noStray('perms', '--apply "<rule>", --remove "<rule>"')
    // Only the person applies rules (from Coordination > Permissions, or a terminal outside the team): a team session
    // proposes them and asks.
    if ((add || remove) && myTerm && labelsOf(myTerm).team) fail('only the person changes permission rules. Tell them which rule you need (lead: team ask "Allow <rule>?"); they allow it in Coordination > Permissions.')
    if (add || remove) { const bad = []; let allow; try { allow = setRules(info, A, R) } catch (e) { fail(e.message) } for (const w of Object.values(worktreesOf(teamId))) if (existsSync(w.path)) { try { setRules({ cwd: w.path }, A, R) } catch (e) { bad.push(e.message) } } if (bad.length) process.stderr.write('team: ' + bad.join('\n') + '\n'); log(teamId, { kind: 'perms', from: 'you', to: 'team', text: (add ? 'allowed ' + add : '') + (add && remove ? '; ' : '') + (remove ? 'removed ' + remove : '') }); out({ file: settingsPathOf(info), allow }); return }
    const proposals = proposeRules(info, teamTranscripts(teamId))
    out({ file: settingsPathOf(info), applied: appliedRules(info), proposals, rarelyRun: proposals.rare })
    return
  }
  // T213: "team send lead --team <linked team>": a lead's message to a linked team's lead. Held as an FYI for that lead's next turn
  // (it wakes nobody), logged in both teams' logs as from "team <id> lead". --expect opens a request in the receiving team, which that
  // lead answers the same way with --re R<n> (closing it there). Members, and teams the person has not linked, are refused.
  if (cmd === 'send' && foreignTeam) {
    const other = foreignTeam
    if (!isLead()) fail('only a lead sends to another team. Ask your lead (team report "...").')
    if (!validTeamId(other) || !teamInfo(other)) fail('no team ' + other)
    if (!isLinked(HOME, teamId, other)) fail(other + ' is not linked with ' + teamId + '. Teams are often different clients, so nothing crosses between them unless the person links the two (Coordination > Linked teams). Linked with ' + teamId + ': ' + (linksOf(HOME, teamId).join(', ') || 'none'))
    argv.shift() // "lead"
    const expect = has('--expect'), re = flag('--re'), ctxX = contextFiles(flag('--context'))
    for (const f of ['--fyi', '--direct', '--no-task', '--queue', '--correction', '--now']) has(f)
    const text = (argv.join(' ') + contextBlock(ctxX)).trim()
    if (!text) fail('send needs a message: team send lead --team ' + other + ' "<message>"')
    const fromLabel = 'team ' + teamId + ' lead', toLabel = 'team ' + other + ' lead'
    // An answer: the request is in this team's own requests (the other lead asked with --expect).
    let answered = null
    if (re) {
      const r = requestsOf(teamId).find((x) => x.id.toLowerCase() === String(re).toLowerCase())
      if (!r || r.xteam !== other) fail('no request ' + re + ' from ' + toLabel + '. Open ones: ' + (requestsOf(teamId).filter((x) => x.status === 'open' && x.xteam === other).map((x) => x.id).join(', ') || 'none'))
      if (r.status === 'open') answered = closeRequest(teamId, r.id, { by: 'lead' })
    }
    const request = expect ? addRequest(other, { from: fromLabel, to: 'lead', text: text.slice(0, 300), xteam: teamId }) : null
    const reqNote = request ? ' (' + request.id + ': ' + fromLabel + ' is waiting for your answer. Reply with: team send lead --team ' + teamId + ' "<answer>" --re ' + request.id + ')' : ''
    const reNote = answered ? ' (This answers your ' + re.toUpperCase() + '.)' : ''
    addFyi(other, { to: 'lead', from: fromLabel, text: text + reNote + reqNote, xteam: teamId, ...(request ? { request: request.id } : {}), ...(re ? { re: re.toUpperCase() } : {}) })
    const ids = { ...(request ? { request: request.id } : {}), ...(re ? { re: re.toUpperCase() } : {}) }
    log(teamId, { kind: 'xteam', from: 'lead', to: toLabel, text, ...ids })
    log(other, { kind: 'xteam', from: fromLabel, to: 'lead', text, held: true, ...ids })
    ensureWatchdog(other)
    out({ held: 'fyi', to: toLabel, ...ids, note: 'Held for ' + toLabel + "'s next turn; it wakes nobody." + (request ? ' Its answer comes back the same way, as an FYI with --re ' + request.id + '.' : '') })
    return
  }
  // T192 (A38): flags of a send that carries the person's correction. Taken out here so they never end up in the text.
  const queueFlag = cmd === 'send' && has('--queue'), correctionFlag = cmd === 'send' && has('--correction')
  const reAsk = (() => { if (cmd !== 'send') return null; const i = argv.indexOf('--re'); if (i < 0 || i >= reach() || !/^A\d+$/i.test(argv[i + 1] || '')) return null; const v = argv[i + 1].toUpperCase(); argv.splice(i, 2); return v })()
  if (reAsk && !asksOf(teamId).some((a) => a.id === reAsk)) fail('no ask ' + reAsk + ' on the record. Asks: ' + (asksOf(teamId).map((a) => a.id).join(', ') || 'none yet') + ' (team request list)')
  // "send --now": the lead (or the person) stops the member's current turn and gives it the message at once.
  if (cmd === 'send' && has('--now')) {
    if (has('--expect')) fail('send --now does not open a request. Send it without --now, or say in the message what you need back')
    const reNow = flag('--re'), reqNow = reNow ? requestsOf(teamId).find((x) => x.id.toLowerCase() === reNow.toLowerCase()) : null
    if (has('--fyi')) fail('--fyi waits for the next message and --now goes at once: use one of them')
    for (const f of ['--direct', '--no-task', '--queue', '--correction']) has(f) // they change nothing here
    if (reNow && !reqNow) fail('no request ' + reNow + '. Open requests to you: ' + (requestsOf(teamId).filter((x) => x.status === 'open' && x.to === myName).map((x) => x.id + ' from ' + x.from).join(', ') || 'none'))
    const ctxNow = contextFiles(flag('--context')); noStray('send', '--now, --re, --context')
    const to = argv.shift()
    const text = argv.join(' ') + contextBlock(ctxNow)
    if (!to || !text) fail('send --now needs a recipient and a message')
    const target = running(to)
    if (!target) fail((endedHint(teamId, to, formerMembers(teamId).byName) || 'no member named ' + to + '.') + ' The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running'))
    const byPerson = !myTerm || !labelsOf(myTerm).team
    if (!byPerson && labelsOf(myTerm).role !== 'lead') fail('only the lead can interrupt a member: send it to the lead instead (team report "...")')
    const g = hcJson(['get', target.address]); const tt = g && (g.terminal || g)
    const st = tt && tt.status && (tt.status.state || tt.status)
    let interrupted = false
    if (st === 'working') {
      interrupted = hc(['interrupt', target.address]).code === 0
      if (interrupted) { hc(['wait', target.address, '--timeout', '10']); did(nameOf(target) + ' was stopped in its turn') }
    }
    const note = interrupted ? ' (You were stopped mid-turn for this. Take it into account now, then carry on or change course.)' : ''
    const fyNow = takeFyis(teamId, nameOf(target))
    noteCause(teamId, nameOf(target), 'message', myName)
    const r = hc(['send', target.address, (fyNow.length ? fyiBlock(fyNow) + '\n\n' : '') + '<team-message from="' + myName + '" urgent="true"' + (reqNow ? ' re="' + reqNow.id + '"' : '') + '>' + text + '</team-message>' + note])
    if (r.code !== 0) for (const f of fyNow) addFyi(teamId, f) // they go with the next message
    if (r.code !== 0) fail('could not deliver to ' + to + (st === 'blocked' ? ': it is waiting on a question or permission' : '') + ': ' + (r.stderr || r.stdout).trim().split('\n')[0])
    log(teamId, { kind: 'msg', from: myName, to: nameOf(target), text, route: { choice: 'direct', why: interrupted ? 'interrupted its turn' : 'it was not working, so sent as is' }, urgent: true, ...(reqNow ? { re: reqNow.id } : {}) })
    if (reqNow && reqNow.status === 'open') closeRequest(teamId, reqNow.id, { by: myName })
    out({ sent: 'direct', interrupted, ...(reqNow ? { answered: reqNow.id } : {}) })
    return
  }
  // "decided": the person decided something in a member's chat. It is kept in decisions.json and reaches the lead as an
  // FYI, which starts no turn: the lead records decisions in the spec in batches instead of one message at a time.
  if (cmd === 'decided' || cmd === 'decisions') {
    const f = join(dirOf(teamId), 'decisions.json')
    if (cmd === 'decisions') { out(readJson(f, [])); return }
    const ctxD = contextFiles(flag('--context')); noStray('decided', '--context')
    const text = argv.join(' ').trim()
    if (!text) fail('decided needs the decision')
    const perms = text.split('\n').map(parseDecision).filter(Boolean), unclear = unclearAllow(text); if (unclear) fail(unclear)
    for (const p of perms) if (p.until) { const t = boardOf(teamId).tasks.find((x) => x.id === p.until); if (!t || t.status === 'done') fail(p.until + (t ? ' is done already' : ' is not on the board') + ', so a permission until then would be closed at once. Name an open task, or: allow ' + (p.tools.length ? 'tool ' + p.tools.join(', ') : p.kinds.join(', ') + ' once')) }
    const lifted = perms.some((p) => p.verb === 'allow' && p.tools.some((x) => toolSaid(decisionsOf(teamId), x) === false))
    const before = decisionsOf(teamId), { d, all } = addDecision(teamId, { by: 'you', in: myName, text: text + contextBlock(ctxD), at: now() })
    // A permission decision (allow / forbid) lives in decisions.json; the log gets one line per actual change of state, none for a repeat (a forbid after the automatic re-ban).
    const perm = perms.length > 0 && perms.every((p) => !p.tools.length && p.kinds.every((k) => !EXTRA_KINDS.includes(k)))
    if (!perm) log(teamId, { kind: 'decision', from: myName, to: 'lead', text: d.id + ': ' + text })
    else { const ch = changedKinds(allowedKinds(before), allowedKinds(all)); if (ch.length) log(teamId, { kind: 'decision', from: myName, to: 'lead', text: d.id + ': permissions: ' + ch.map((c) => c.kind + ' ' + c.now).join(', ') }) }
    if (myName !== 'lead') { addFyi(teamId, { to: 'lead', from: myName, text: 'Decision ' + d.id + ', made by the person in ' + myName + "'s chat: " + d.text + (/[.!?]$/.test(d.text) ? '' : '.') + ' Record it with the team\'s decisions (the spec) when you next update it; no reply needed.' }); ensureWatchdog(teamId) }
    const holds = new Map() // as it stands after the whole text
    for (const p of perms) for (const k of [...p.kinds, ...p.tools]) { holds.delete(k); if (p.verb === 'allow') holds.set(k, p.once ? 'for one use' : p.until ? 'until ' + p.until + ' is done' : 'until the person forbids it' + (/^(install|push|pr|release)$/.test(k) ? ', or a team install-dev, ship or release has used it' : '')) }
    const shut = [...new Set(perms.filter((p) => p.verb === 'forbid').flatMap((p) => [...p.kinds, ...p.tools]))].filter((k) => !holds.has(k))
    const forAudit = !lifted && !/^(audit|scan)$/.test((teamInfo(teamId) || {}).kind || '') && [...holds.keys()].some((k) => /^(mcp__|download$|external$)/.test(k))
    const nothing = !perms.length && /^\s*allow\b/im.test(text) ? 'No permission was opened: "allow" is followed by push, pr, release, install, rm, all, download, external, fetch or tool <name>.' : undefined
    out({ recorded: d.id, ...(holds.size ? { allowed: [...holds].map(([k, how]) => k + ': ' + how).join('; ') } : {}), ...(shut.length ? { closed: shut.join(', ') + ': until the person allows it' } : {}), permissions: nothing || (forAudit ? 'Connector tools, download and external are only held back in audit and scan teams; in this one they were open already.' : undefined), note: myName !== 'lead' ? 'The lead gets it as an FYI, which starts no turn. If it changes a teammate\'s current work, tell that teammate too.' : undefined })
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
    // The one meant for them comes before a later one for somebody else.
    const pick = from ? got.filter((e) => e.from === from && e.to === tn).pop() || got.filter((e) => e.from === from).pop() : got.filter((e) => e.to === tn).pop()
    if (!pick) {
      const recent = [...new Set(got.slice(-8).map((e) => e.from))]
      fail((from ? 'no message from ' + from + ' reached you' : 'no message meant for ' + tn + ' reached you; name its sender with --from <member>') + '. Recent senders to you: ' + (recent.join(', ') || 'none'))
    }
    const note = argv.filter((a) => !['--direct', '--no-task'].includes(a)).join(' ').trim()
    if (!note && readLog(teamId).some((e) => e.kind === 'relay' && e.of === pick.t && e.from === pick.from && e.to === tn && e.relay === 'timed out')) fail('the watchdog gave ' + pick.from + '\'s message to ' + tn + ' already, after ' + Math.round(RELAY_MS / 60000) + ' minutes. To send it again, add a note that says why')
    FWD = { from: pick.from, t: pick.t, request: pick.request || null }
    argv.splice(0, argv.length, tn, (note ? note + '\n\n' : '') + 'Forwarded from ' + pick.from + ', unchanged:\n' + pick.text)
  }
  if (cmd === 'send' || cmd === 'report' || cmd === 'forward') {
    const forceDirect = has('--direct')
    // report --now: this one must not wait with the routine ones.
    const reportNow = cmd === 'report' && has('--now')
    const wantFyi = has('--fyi')
    const noTask = has('--no-task') // A3/--no-task: information only, no task, no note
    const expect = has('--expect')
    const re = flag('--re')
    if (wantFyi && expect) fail('--fyi needs no reply and --expect waits for one: use one of them')
    const fyi = wantFyi && !re // an answer that someone waits for goes now
    const askSpec = cmd === 'report' ? takeAskFlags() : null
    const ctx = contextFiles(flag('--context'))
    if (!FWD) noStray(cmd, cmd === 'report' ? '--now, --re, --expect, --context, --ask and its flags' : '--direct, --fyi, --expect, --re, --context, --no-task, --now, --queue, --correction, --after-reset')
    const to = cmd === 'report' ? 'lead' : argv.shift()
    let text = argv.join(' ') + contextBlock(ctx)
    if (!to || !text) fail(cmd + ' needs a recipient and a message')
    const target = findMember(to)
    // The lead has no lead: a message to itself only wakes itself. It answers the person in its own reply.
    if (target && !byPersonCall && (nameOf(target) === myName || (isLead() && target.labels.role === 'lead'))) fail(cmd === 'report' ? 'you are the lead: there is no one to report to, and a message to yourself only wakes you. Say it in your reply to the person instead.' : 'that is you (the lead): a message to yourself only wakes you. Say it in your reply to the person, or send it to a member.')
    if (!target) fail((endedHint(teamId, to, formerMembers(teamId).byName) || 'no member named ' + to + '.') + ' The team has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running'))
    if (target.state && target.state !== 'live') fail(nameOf(target) + ' is not running (its terminal is ' + target.state + '), so it cannot read this. Bring it back first: team resume ' + nameOf(target))
    const reqRe = re ? requestsOf(teamId).find((x) => x.id.toLowerCase() === re.toLowerCase()) : null
    if (reqRe && reqRe.status === 'open' && reqRe.from !== nameOf(target) && !reqRe.xteam && !(target.labels.role === 'lead' && reqRe.from === 'lead') && running(reqRe.from)) fail(reqRe.id + ' was asked by ' + reqRe.from + ', not ' + nameOf(target) + ', who would not know what this answers: team send ' + reqRe.from + ' "<answer>" --re ' + reqRe.id)
    if (askSpec) { const askedQ = fileAsk(askSpec); text = argv.join(' ') + ' (question filed for the person as ' + askedQ + ')' + contextBlock(ctx) }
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
    // It is closed once the message is out: closed before, an answer that fails and is sent again would no longer count as one.
    if (re) { const r = reqRe; if (!r) fail('no request ' + re + '. Open requests to you: ' + (requestsOf(teamId).filter((x) => x.status === 'open' && x.to === myName).map((x) => x.id + ' from ' + x.from).join(', ') || 'none')); if (r.status === 'open') answered = r }
    else if (!FWD) { const mineOpen = requestsOf(teamId).filter((x) => x.status === 'open' && x.to === myName && x.from === nameOf(target)); if (mineOpen.length === 1) answered = mineOpen[0] }
    const closeAnswered = () => { if (answered) closeRequest(teamId, answered.id, { by: myName, ...(re ? {} : { matched: true }) }) }
    // A question that expects an answer back gets a number; the recipient is told how to answer it.
    let request = null
    if (expect) request = addRequest(teamId, { from: myName, to: nameOf(target), text: text.slice(0, 300) })
    // A forwarded question keeps its request number, so the answer still goes to whoever asked.
    if (!request && FWD && FWD.request) request = requestsOf(teamId).find((x) => x.id === FWD.request && x.status === 'open' && x.to === nameOf(target)) || null
    const reqAttr = request ? ' request="' + request.id + '"' : '', reAttr = answered ? ' re="' + answered.id + '"' : ''
    const reqNote = request ? '\n\n(' + request.id + ': ' + request.from + ' is waiting for your answer. Reply with: team send ' + request.from + ' "<answer>" --re ' + request.id + (request.from === 'lead' ? ' , or team report "<answer>" --re ' + request.id : '') + ')' : ''
    let fyTaken = []
    const withFyis = (m, body) => { const fy = fyTaken = takeFyis(teamId, nameOf(m)); return (fy.length ? fyiBlock(fy) + '\n\n' : '') + body }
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
      const c = 'fail' in r ? r : readChoice(r.answers.pick, criteria, { soft: true })   // T205 fix 3
      // T205 fix 2: unsure, failed, timed out or off delivers direct, with no copy and no wake for the lead (direct messages exist to save its time). Only the log records why.
      route = 'fail' in c ? { choice: 'direct', fallback: c.fail === 'off' ? 'off' : /^unsure/.test(c.fail) ? 'unsure' : 'fail', p: c.p ? Number(c.p.toFixed(2)) : null, why: c.fail === 'off' ? 'Jev off: sent direct (no copy to the lead)' : 'Jev ' + c.fail + ': sent direct (no copy to the lead)' } : { choice: c.choice, p: Number(c.p.toFixed(2)), why: criteria[c.choice], ...(c.soft ? { soft: true } : {}) }
    }
    const viaLead = route.choice === 'lead' && leadM
    // T192 (A38): the lead passing on the person's correction to a member that is working right now stops its turn, so it
    // does not finish work the correction makes wrong. --queue: delivered at its next step as before. Plain sends and FYIs are unchanged.
    const tState = target.status && (target.status.state || target.status)
    const correction = cmd === 'send' && !fyi && !queueFlag && !viaLead && target.labels.role !== 'lead' && tState === 'working' && (isLead() || myName === 'lead')
      ? correctionOf({ text, reAsk, marked: correctionFlag, asks: asksOf(teamId), firstBrief: isFirstBrief(readLog(teamId), nameOf(target)) }) : null
    let interrupted = null
    let held = false, queued = false, autoTask = null, noted = null
    if (viaLead) queued = deliverToLead(leadM, ('<team-message from="' + myName + '" to="' + to + '"' + reqAttr + reAttr + '>' + text + reqNote + '</team-message> Pass it on unchanged with "team forward ' + to + ' --from ' + myName + '" (add a short note if needed), change it, or answer it yourself.'), false, true) === 'queued'
    else if (target.labels.role === 'lead' && myName !== 'lead' && myName !== 'you') { const how = deliverToLead(target, '<team-message from="' + myName + '"' + reqAttr + reAttr + '>' + text + reqNote + '</team-message>', !reportNow && !request && !answered && !FWD && isRoutineReport(text)); held = how === 'held'; queued = how === 'queued' } else {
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
      if (correction) {
        if (hc(['interrupt', target.address]).code === 0) { hc(['wait', target.address, '--timeout', '10'])
        interrupted = 'interrupted ' + nameOf(target) + ': correction' + (correction === 'marked' ? '' : ' ' + correction)
        route = { choice: 'direct', why: interrupted } }
      }
      const urgentAttr = interrupted ? ' urgent="true"' : '', stopNote = interrupted ? ' (You were stopped mid-turn for this: a correction from the person. Take it into account now, then carry on or change course.)' : ''
      const sent = hc(['send', target.address, withFyis(target, '<team-message from="' + myName + '"' + urgentAttr + reqAttr + reAttr + '>' + text + (autoTask ? '\n\n(' + autoTask.id + ' is on the board for you: take it with team task take ' + autoTask.id + '.)' : '') + (noted ? '\n\n(Added to the notes of ' + noted + ', your task in Doing: team task show ' + noted + '.)' : '') + reqNote + '</team-message>' + stopNote)])
      if (sent.code !== 0) { // not fail(): by now a request may be open, an answered one closed, and a task added; say exactly that
        for (const f of fyTaken) addFyi(teamId, f) // they go with the next message
        const left = [autoTask ? autoTask.id + ' is on ' + nameOf(target) + "'s board" : '', request ? request.id + ' is open for it' : '', noted ? 'the text is in the notes of ' + noted : '', interrupted ? nameOf(target) + ' was stopped in its turn' : ''].filter(Boolean)
        process.stderr.write('team: refused: the message did NOT reach ' + nameOf(target) + ' (hc send failed: ' + (sent.stderr || sent.stdout || 'no output').trim().split('\n').pop().slice(0, 200) + ').' + (left.length ? ' What was already recorded: ' + left.join('; ') + '.' : '') + ' Send it again' + (autoTask || noted ? ' with --no-task' : '') + ' (team ls shows how the member is).\n'); process.exit(1)
      }
    }
    closeAnswered()
    log(teamId, { kind: 'msg', from: myName, to: nameOf(target), text, route, ...(fyiNow ? { fyiNow: fyiNow.id } : {}), ...(held || queued ? { held: true } : {}), ...(FWD ? { forwarded: FWD.from } : {}), ...(request ? { request: request.id } : {}), ...(answered ? { re: answered.id } : {}), ...(interrupted ? { urgent: true, correction } : {}) })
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
    out({ sent: queued ? 'queued' : held ? 'held' : viaLead ? 'through lead' : 'direct', ...(interrupted ? { interrupted, queueTip: 'A correction to a working member stops its turn; --queue delivers it at its next step instead.' } : {}), ...(held ? { note: HELD_NOTE } : {}), ...(queued ? { note: viaLead ? 'NOT delivered yet: the lead can\'t take it now (it may be waiting on a question or permission). The watchdog gives it to ' + to + ' itself in about ' + Math.round(RELAY_MS / 60000) + ' minutes; don\'t send it again.' : QUEUED_NOTE } : {}), ...(fyiNow ? { note: 'Sent now, not held as an FYI: ' + nameOf(target) + ' is at rest with ' + fyiNow.id + ' in Doing, so it may be waiting for this.' } : {}), route, ...(FWD ? { forwarded: FWD.from } : {}), ...(tip ? { tip } : {}), ...(request ? { request: request.id, note: nameOf(target) + ' is asked to answer with --re ' + request.id } : {}), ...(answered ? { answered: answered.id } : {}), ...(warn ? { warning: warn } : {}), ...(autoTask ? { task: autoTask.id, taskNote: nameOf(target) + ' had nothing on the board, so the message is also ' + autoTask.id + ' for it (todo; the board hands it over at its first step). Use --no-task for information that is not work.' } : {}), ...(reTip ? { reTip } : {}) })
    return
  }
  // Bring ended members back, each into its own conversation, attached to the (live or resumed) lead.
  if (cmd === 'resume') {
    const dry = dryFlag(), reason = flag('--reason')
    // --old-lead: end a lead that was started fresh and bring back the previous lead's conversation instead.
    const oldLead = has('--old-lead')
    noStray('resume', '--old-lead, --reason, --dry')
    if (!dry) { try { ensureTools() } catch {} }   // tools are up before members start work again
    const info = teamInfo(teamId)
    if (!info) fail('resume needs --team <id> of an existing team')
    const only = argv.map((n) => n.toLowerCase())
    const liveMs = membersDetailed(teamId).filter(isUp)
    if (rosterGap) fail(NO_ANSWER) // a member taken for ended would be started a second time
    const curLead = oldLead ? liveMs.find((m) => m.labels.role === 'lead') : null
    const live = new Set(liveMs.map(nameOf))
    const { byName, stopped, together } = formerMembers(teamId), starts = readLog(teamId).filter((x) => (x.kind === 'start' || x.kind === 'resume') && x.address)
    if (oldLead) {
      const cur = curLead
      const prev = readLog(teamId).filter((e) => (e.kind === 'start' || e.kind === 'resume') && e.to === 'lead' && e.address && e.address !== (cur && cur.address)).pop()
      if (!prev) fail('there is no earlier lead to bring back')
      live.delete('lead')
      byName.set('lead', prev)
    }
    const plan = [], skipped = []
    for (const [name, e] of byName) {
      if (only.length && !only.includes(name)) continue
      if (live.has(name)) { if (only.length) skipped.push({ name, why: 'already running' }); continue }
      // A member stopped with team stop is brought back only when it is named (a Herdr restart does not undo a stop).
      const wasStopped = stopped.has(name), withAll = together.has(name)
      if (wasStopped && !only.length) continue
      if (e.life === 'short' && !only.length) continue
      const er = endedOf(teamId)[name] || {}, rec = er.address && er.address !== e.address ? {} : er // what is noted of an earlier run of that name is not this one's
      // Its terminal, if Herdr still has it: the address may be somebody else's by now, and then so is the conversation saved for it.
      const at = terminalNow(e.address) || null, later = starts.filter((x) => x.address === e.address).pop()
      const stranger = (at && (labelsOf(at).team !== teamId || (labelsOf(at)['chatdeck.name'] || name) !== name)) || (later && later.to !== e.to), term = stranger ? null : at, L = labelsOf(term)
      // The ended record (taken before the kill) wins over what Herdr still says about the old terminal.
      const sid = ((wasStopped || !at) && rec.session) || (stranger ? rec.session || e.session : sessionOf(e.address, L) || rec.session || e.session)
      const starter = 'chatdeck.starter' in L ? L['chatdeck.starter'] || undefined : e.starter || undefined
      const wtp = worktreesOf(teamId)[name]
      const cwd = ((wasStopped || withAll) && rec.cwd && existsSync(rec.cwd) ? rec.cwd : null) || (wtp && existsSync(wtp.path) ? wtp.path : null) || (term && term.cwd) || info.cwd
      // The conversation is gone (B4): a member with a task in Doing starts a new one in its own worktree, with the resume brief.
      if (!sid) {
        const tk = boardOf(teamId).tasks.find((x) => x.owner === name && x.status === 'doing')
        if (!tk || !cwd) { skipped.push({ name, why: 'no saved conversation' + (tk ? '' : ' and no task in Doing to rebuild it from') }); continue }
        plan.push({ name, wasStopped, withAll, fresh: tk, role: L.role || rec.role || e.role, life: L.life || rec.life || e.life, model: L['chatdeck.model'] || rec.model || e.model, effort: L['chatdeck.effort'] || rec.effort || e.effort, picked: L['chatdeck.picked'] || rec.picked, task: tk.title, sid: null, cwd, starter, deny: e.deny })
        continue
      }
      plan.push({ name, wasStopped, withAll, role: L.role || rec.role || e.role, life: L.life || rec.life || e.life, model: L['chatdeck.model'] || rec.model || e.model, effort: L['chatdeck.effort'] || rec.effort || e.effort, picked: L['chatdeck.picked'] || rec.picked, task: L['chatdeck.task'] || rec.task || e.text, sid, cwd, starter, deny: e.deny })
    }
    for (const n of only) if (!byName.has(n) && !live.has(n) && !skipped.some((x) => x.name === n)) skipped.push({ name: n, why: 'the team never started a member with this name' })
    if (dry) { out({ would: plan.map((p) => ({ name: p.name, role: p.role, model: p.model, effort: p.effort, session: p.sid, cwd: p.cwd })), skipped }); return }
    const missed = () => { if (only.length && skipped.some((x) => only.includes(x.name) && x.why !== 'already running')) process.exitCode = 1 } // a member asked for by name is not back
    if (oldLead && !plan.some((p) => p.role === 'lead' || p.name === 'lead')) fail('the earlier lead cannot be brought back (' + ((skipped.find((x) => x.name === 'lead') || {}).why || 'no saved conversation') + '), so the lead that runs now was kept')
    if (!plan.length) { out({ resumed: [], skipped, note: 'nobody to resume' }); missed(); return }
    if (curLead) { const e = endTerminal(curLead.address, true); if (!e.ok) fail('could not end the lead that runs now (' + e.why + '), so the earlier one was not brought back') }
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
      // Resuming a team takes minutes, and the lead or the watchdog may bring somebody back meanwhile: one command at a time takes a member, after a new look at who runs.
      const claimed = changeTeamFile(teamId, 'resuming.json', {}, (all) => { const c = all[p.name]; if (c && Date.now() - Date.parse(c.at) < 120000 && pidUp(c.pid)) return null; return (all[p.name] = { at: now(), pid: process.pid }) })
      const letGo = () => { if (claimed) changeTeamFile(teamId, 'resuming.json', {}, (all) => { if (all[p.name] && all[p.name].pid === process.pid) delete all[p.name] }) }
      const back = claimed ? membersDetailed(teamId).filter(isUp).find((m) => nameOf(m) === p.name) : null
      if (!claimed || back || rosterGap) { letGo(); if (isLead && back) lead = back.address; skipped.push({ name: p.name, why: rosterGap ? NO_ANSWER : 'already running', ...(claimed ? {} : { note: 'another command is bringing it back' }) }); continue }
      const note = p.wasStopped && !isLead && !reason
        ? 'You were stopped and are resumed now, in your own conversation and your own worktree' + (p.cwd ? ' (' + p.cwd + ')' : '') + '. Look at "team task show" for your task and at "git status" / "git log" in your worktree, then carry on where you left off. Your lead is ' + (lead || 'not running yet') + '.'
        : reason === 'plugins'
        ? 'Chatdeck restarted you in this same conversation to pick up updated plugins. Nothing else changed: carry on where you left off.'
        : isLead && reason !== 'kit'
        ? (p.withAll ? 'The team was stopped and is resumed now.' : 'Herdr restarted and the team was resumed.') + ' You are the lead again' + (workers.length ? '; these members are back in their own conversations: ' + workers.join(', ') : '') + '. Check where each one stands with "team ls" and carry on with the plan. The members were told to hold off on builds, tests, installs and containers until you hand them work: assign the heavy jobs one at a time.'
        : reason === 'kit'
          ? 'Chatdeck restarted you in this same conversation with a different tool kit (' + (kitsOf(teamId)[p.name] || 'all') + '). Carry on where you left off. If you need a tool you no longer have, ask the lead with team report.'
          : reason === 'gate'
          ? 'Chatdeck restarted you in this same conversation so the team\'s task-board rule applies to you. From now on you can only work on a board task you have taken: "team task take <id>" for one assigned to you, or "team task next" for the next open one. Without one you can still read and use team commands; ask the lead for a task with team report. Your lead is ' + (lead || 'not running') + '. If you were in the middle of something, make sure it is your task on the board, then carry on.'
          : (p.withAll ? 'The team was stopped, and you are resumed now in this conversation.' : 'Herdr restarted and you were resumed in this conversation.') + ' Your lead is now ' + (lead || 'not running yet') + '. You may keep doing light work (reading, editing), but do NOT start builds, test suites, installs or containers yet: the members are started again at the same time and the machine can run out of memory. Report with "team report" and wait for your lead to hand you the heavy work. ' + LONG_NOTE
      let prompt = note
      if (p.fresh) {   // a new conversation: the usual first message, then the brief built from the task and the worktree
        const brief = resumeBrief(teamId, p.fresh, { cwd: p.cwd, member: p.name })
        const wtr = worktreesOf(teamId)[p.name]
        prompt = workerPrompt(teamId, info, p.name, p.role, p.fresh.title + specLine(p.fresh), lead || info.lead, { boardTask: p.fresh, ...(wtr ? { worktree: wtr } : {}) }) + '\n\nYour earlier conversation could not be found, so this is a new one. Everything below is where ' + p.fresh.id + ' stands; carry on from it.\n\n' + brief.text
      }
      const s = spawnClaude({ id: teamId, name: p.name, role: p.role, life: isLead ? undefined : p.life, model: p.model, effort: p.effort, prompt, cwd: p.cwd, outlive: true, parent: isLead ? undefined : lead || undefined, picked: p.picked, resume: p.sid || undefined, task: isLead ? undefined : p.task, starter: p.starter, deny: p.deny })
      letGo()
      if (!s.ok) {
        let why = s.raw.stderr.trim().slice(0, 200)
        if (isLead && curLead) { // the one that ran was ended for it: it comes back
          const r = spawnSync('node', [fileURLToPath(import.meta.url), 'resume', 'lead', '--team', teamId], { encoding: 'utf8', env: process.env, timeout: 120000 })
          why += r.status === 0 ? '. The lead that ran before was brought back' : '. The lead that ran was ended for it and is not back: team resume lead'
          if (r.status === 0) lead = (teamInfo(teamId) || {}).lead || lead
          process.exitCode = 1
        }
        skipped.push({ name: p.name, why }); continue
      }
      if (isLead) { lead = s.address; info.lead = s.address; setTeam(teamId, { lead: s.address }) }
      noteCause(teamId, p.name, 'resume', myName)
      // T210 item 7: a resume within 15 minutes of an offer for this member is the offer taken (the offer row alone cannot say).
      const offeredBefore = readLogSince(dirOf(teamId), new Date(Date.now() - OFFER_WINDOW_MS).toISOString()).some((e) => e.kind === 'offer' && e.to === p.name)
      log(teamId, { kind: 'resume', from: myName, to: p.name, address: s.address, session: s.session, ...(p.starter ? { starter: p.starter } : {}), ...(p.deny ? { deny: p.deny } : {}), role: p.role, life: p.life, model: p.model, effort: p.effort, text: 'resumed its conversation', ...(offeredBefore ? { offered: true } : {}) })
      if (p.wasStopped || p.withAll) markResumed(teamId, p.name)
      resumed.push({ name: p.name, address: s.address })
      if (p !== plan[plan.length - 1]) settle()
    }
    // A lead that was already running hears who came back.
    ensureWatchdog(teamId)
    if (leadNow && resumed.length) tellOr(leadNow.address, 'lead', 'team', 'Resumed in their own conversations: ' + resumed.map((r) => r.name).join(', ') + '. They report to you; check where each one stands with "team ls".')
    out({ resumed, skipped }); missed()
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
    noStray('tools')
    const asked = (argv.shift() || '').toLowerCase(), m = asked ? running(asked) : null, who = m ? nameOf(m) : asked // it may be named by its terminal
    if (asked && !m && rosterGap) fail(NO_ANSWER)
    const kits = kitsOf(teamId)
    if (!who) { out(Object.fromEntries(rosterOf().map((m) => [nameOf(m), kits[nameOf(m)] || 'all']))); return }
    const current = kits[who] || 'all'
    const spec = argv.join(' ').trim()
    const servers = () => mcpServersOf(teamId, info.cwd, false)
    if (!spec) { const plan = kitPlan(current, info.cwd, servers); out({ name: who, kit: current, tools: current === 'all' ? 'every tool' : plan.args[1], mcp: current === 'all' || current.split('+').includes('mcp') ? 'every server' : (current.split('+').filter((p) => p.startsWith('mcp:')).map((p) => p.slice(4)).join(', ') || 'none') }); return }
    const kit = spec === 'all' ? 'all' : parseKit(spec, current, servers)
    if (who === 'lead' && kit !== 'all' && !kit.split('+').includes('artifacts')) fail('the lead always has the artifacts tools: its kit can add more but not drop artifacts')
    if (kit === current) { out({ name: who, kit, changed: false }); return }
    setKit(teamId, who, kit)
    log(teamId, { kind: 'tools', from: myName, to: who, text: current + ' → ' + kit })
    let reloaded = null
    if (m) { const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs'), 'reload', who, '--reason', 'kit', '--team', teamId], { encoding: 'utf8', env: process.env }); try { reloaded = JSON.parse(r.stdout) } catch { reloaded = { error: (r.stderr || r.stdout || '').trim().slice(0, 300) } } }
    // A member that is working (one changing its own kit always is) is not reloaded now: the watchdog does it once it is idle.
    if (m && reloaded && Array.isArray(reloaded.skipped) && reloaded.skipped.some((x) => x.name === who && !x.gone && /^(is )?(working|waiting on a prompt)/.test(x.why))) {
      changeTeamFile(teamId, 'kit-reload.json', {}, (q) => { q[who] = { at: now(), kit } }); reloaded.queued = 'the watchdog reloads ' + who + ' once it is idle'
    } else if (m && reloaded && (reloaded.error || (reloaded.skipped || []).some((x) => x.name === who))) process.exitCode = 1
    out({ name: who, kit, was: current, reloaded: m ? reloaded : endedOf(teamId)[who] || formerMembers(teamId).byName.has(who) ? 'not running: takes effect when it is resumed' : 'the team has no member called ' + who + ' (it has: ' + (rosterOf().map(nameOf).join(', ') || 'nobody running') + '): the kit waits for one started with that name' })
    return
  }
  if (cmd === 'reload') {
    const force = has('--force'), reason = flag('--reason') || 'gate'; noStray('reload', '--force, --reason')
    const names = argv.length ? argv.map((n) => n.toLowerCase()) : rosterOf().filter((m) => m.labels.role !== 'lead' && !m.labels['chatdeck.gate']).map(nameOf)
    const done = [], skipped = [], known = formerMembers(teamId).byName
    for (const asked of names) {
      const m = running(asked), n = m ? nameOf(m) : asked
      if (!m) { skipped.push({ name: n, why: 'not running' }); continue }
      if (m.labels.role === 'lead' && reason === 'gate') { skipped.push({ name: n, why: 'the lead has no gate' }); continue }
      if (m.status === 'working' && !force) { skipped.push({ name: n, why: 'working: reloads once idle' }); continue }
      if (m.status === 'blocked') { skipped.push({ name: n, why: 'waiting on a prompt' }); continue }
      // It must be able to come back before it is ended.
      if (!known.has(n)) { skipped.push({ name: n, why: 'the team\'s log has no start for it, so it could not be brought back: left running' }); continue }
      if (!sessionOf(m.address, m.labels) && !boardOf(teamId).tasks.some((t) => t.owner === n && t.status === 'doing')) { skipped.push({ name: n, why: 'it has no saved conversation to come back to, so it was left running' }); continue }
      recordEnded(teamId, n, endedRecordOf(teamId, m, 'reload')) // its conversation, while Herdr still knows it
      const e = endTerminal(m.address, true); if (!e.ok) { markResumed(teamId, n); skipped.push({ name: n, why: 'could not be ended, it still runs: ' + e.why }); process.exitCode = 1; continue }
      done.push(n)
    }
    let resumed = null
    if (done.length) { const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs'), 'resume', ...done, '--reason', reason, '--team', teamId], { encoding: 'utf8', env: process.env }); try { resumed = JSON.parse(r.stdout) } catch { resumed = { error: (r.stderr || r.stdout || '').trim().slice(0, 300) } } }
    // The watchdog too, when it still runs older code (after an update, a reload is how the person takes it).
    ensureWatchdog(teamId)
    const back = done.filter((n) => ((resumed && resumed.resumed) || []).some((x) => x.name === n) || ((resumed && resumed.skipped) || []).some((x) => x.name === n && x.why === 'already running'))
    for (const n of back) markResumed(teamId, n)
    for (const n of done) if (!back.includes(n)) { skipped.push({ name: n, why: 'it was ended and did NOT come back: ' + (((resumed && resumed.skipped) || []).find((x) => x.name === n) || { why: (resumed && resumed.error) || 'no reason given' }).why + '. Bring it back: team resume ' + n, gone: true }); process.exitCode = 1 }
    out({ reloaded: back, skipped, resumed })
    return
  }
  if (cmd === 'context') {
    const who = (argv.shift() || '').toLowerCase()
    if (!who) fail('context needs a member name, e.g. team context engine --since T8')
    let since = flag('--since'), until = null
    const last = Number(flag('--last') || 40), max = Number(flag('--max') || 12000); if (!(last > 0) || !(max > 0)) fail('--last and --max are numbers'); noStray('context', '--since <T8|2h|date>, --last <n>, --max <n>')
    // --since T8: from when the task was taken until it was done (or now).
    if (since && /^t\d+$/i.test(since)) {
      const t = boardOf(teamId).tasks.find((x) => x.id === since.toUpperCase())
      if (!t) fail('no task ' + since)
      const h = t.history || []
      since = (h.find((x) => /^taken|^added/.test(x.what)) || {}).t || t.created
      if (t.status === 'done') until = (h.filter((x) => /^done/.test(x.what)).pop() || {}).t || null
    } else if (since) since = sinceOf(since)
    const r = conversationExcerpt(teamId, who, { since, until, last, max })
    out(who + "'s conversation" + (since ? ' since ' + localTime(since) + (until ? ' until ' + localTime(until) : '') : ', last ' + r.shown + ' steps') + ' (' + r.shown + ' of ' + r.steps + ' steps):\n' + r.text)
    return
  }
  // A result in Review (a short helper's task done): accept takes it (a short helper then ends); reject sends the
  // task back to whoever did it, with what to fix. The lead or the person decides; the watchdog accepts (--auto)
  // when the lead hasn't answered for a while.
  if (cmd === 'accept' || cmd === 'reject') {
    const auto = has('--auto'); if (auto && !byPersonCall) fail('--auto is for the watchdog')
    const by = auto ? 'watchdog' : myName
    // Looked at and changed in one step: the lead and the watchdog may decide at the same moment.
    const inStatus = (id, was, patch, who, note) => { let is = null; const r = withBoardLock(teamId, () => { const c = boardToChange(teamId).tasks.find((x) => x.id === id); is = c ? c.status : 'gone'; return is === was ? changeTask(teamId, id, patch, who, note) : null }); if (!r) fail(id + ' is ' + is + ' by now: somebody else decided it a moment ago'); return r }
    const key = (argv.shift() || '').trim()
    if (!key) fail(cmd + ' needs a task id: team ' + cmd + ' T7' + (cmd === 'reject' ? ' "<what to fix>"' : ''))
    const tasks = boardOf(teamId).tasks
    const t = tasks.find((x) => x.id.toLowerCase() === key.toLowerCase()) || tasks.filter((x) => x.owner === key.toLowerCase() && x.status === 'review').pop()
    if (!t) fail('no task ' + key + ' (give a task id, or a member with a result in Review: team board)')
    const m = t.owner ? findMember(t.owner) : null
    const isShort = !!m && m.labels.life === 'short'
    // The lead decides every result; a member decides the results of the short helpers it started (T136).
    // T220 core 3: the parent's owner decides its subtasks' results (helper or member).
    const parentT = parentOf(t) ? tasks.find((x) => x.id === parentOf(t)) : null, parentOwner = parentT && parentT.owner
    if (!auto && labelsOf(myTerm).team && labelsOf(myTerm).role !== 'lead' && !(isShort && m.labels['chatdeck.starter'] === myName) && parentOwner !== myName) fail(parentOwner ? 'only ' + parentOwner + ' (the owner of ' + parentT.id + ', whose subtask this is) or the lead decides ' + t.id + "'s result" : 'only the lead accepts or rejects a result' + (isShort && m.labels['chatdeck.starter'] ? ' (' + nameOf(m) + ' was started by ' + m.labels['chatdeck.starter'] + ', who decides its result)' : ''))
    if (cmd === 'accept') {
      // A short helper whose task was already done (before this version) can be accepted too, just to end it.
      if (t.status !== 'review' && !(t.status === 'done' && isShort)) fail(t.id + ' is ' + t.status + ', not in Review')
      const where = t.status === 'review' ? (() => { const p = gitPosition((t.owner && workFolderOf(teamId, t)) || null, t); return p.commits || p.branch ? { branch: p.branch, base: p.base, commits: p.commits } : {} })() : null
      if (where) inStatus(t.id, 'review', { status: 'done', stage: 'done', ...where }, by, auto ? 'accepted by the watchdog (no answer from ' + (parentOwner || 'the lead') + ')' : 'accepted')
      log(teamId, { kind: 'task', from: by, to: t.owner || 'board', text: t.id + ' accepted' + (auto ? ' (no answer from the lead)' : '') + ': ' + shortTitle(t.title), task: t.id })
      let ended = {}
      if (isShort) { const n = nameOf(m), r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs'), 'stop', n, '--team', teamId], { encoding: 'utf8', env: process.env }); ended = r.status === 0 ? { stopped: n } : { notStopped: n, why: ((r.stderr || '').trim().split('\n')[0] || 'team stop failed').replace(/^team: (refused: )?/, '').slice(0, 200), next: 'It still runs: team stop ' + n } }
      // What else it had goes back to the board: nobody is left to do it.
      const freed = ended.stopped ? boardOf(teamId).tasks.filter((x) => x.owner === ended.stopped && ['todo', 'doing', 'blocked'].includes(x.status)).map((x) => changeTask(teamId, x.id, { owner: null, status: 'todo' }, by, 'free again: ' + ended.stopped + ' ended')).filter(Boolean).map((x) => x.id) : []
      if (freed.length) log(teamId, { kind: 'task', from: by, to: 'board', text: freed.join(', ') + ' free again: ' + ended.stopped + ' ended' })
      out({ accepted: t.id, ...ended, ...(freed.length ? { backOnBoard: freed } : {}) })
      return
    }
    const why = argv.join(' ').trim()
    if (!why) fail('reject needs what to fix: team reject ' + t.id + ' "<what to fix>"')
    // T210: a result already accepted (done) can be sent back too: the person's "still wrong" is one event on the task, not a new unlinked one.
    const reopen = t.status === 'done'
    if (t.status !== 'review' && !reopen) fail(t.id + ' is ' + t.status + ', not in Review or done')
    if (!isUp(m)) fail((t.owner || 'nobody') + ' is not running, so nobody can fix ' + t.id + ' in place: team task assign ' + t.id + ' <member> and team task move ' + t.id + ' todo')
    inStatus(t.id, t.status, { status: 'doing', reviewAt: undefined, ...(reopen ? { stage: undefined } : {}) }, by, 'sent back' + (reopen ? ' (after done)' : '') + ': ' + why.slice(0, 200))
    noteCause(teamId, nameOf(m), 'message', by)
    const r = hc(['send', m.address, '<team-message from="' + by + '">' + t.id + ' sent back for another pass: ' + why + '\nIt is in your Doing again. Fix it, then team task done ' + t.id + ' "<result>".</team-message>'])
    log(teamId, { kind: 'task', from: by, to: nameOf(m), text: t.id + ' sent back: ' + why, task: t.id })
    if (r.code !== 0) { addFyi(teamId, { to: nameOf(m), from: by, text: t.id + ' was sent back for another pass and is in your Doing again: ' + why + '\nFix it, then team task done ' + t.id + ' "<result>".' }); ensureWatchdog(teamId) }
    out({ rejected: t.id, to: nameOf(m), delivered: r.code === 0, ...(r.code !== 0 ? { note: t.id + ' is in Doing again, but ' + nameOf(m) + ' was NOT told yet (it may be waiting on a question or permission). It gets the reason with its next message or step.' } : {}) })
    return
  }
  // B10: a lead keep: this member is never a close candidate while it holds. team keep <member> "<why>" [--until T<n>|2h|<time>]; keep list; keep drop <member>.
  if (cmd === 'keep') {
    if (!isLead() && !byPersonCall) fail('a keep is the lead\'s (or the person\'s) call: ask the lead')
    const sub = argv[0]
    if (!sub || sub === 'list') { const all = keepsOf(teamId), tasks = boardOf(teamId).tasks; out(Object.entries(all).map(([n, k]) => ({ member: n, why: k.why, until: k.until, holds: keepHolds(k, tasks) }))); return }
    if (sub === 'drop') { const n = (argv[1] || '').toLowerCase(); if (!n) fail('team keep drop <member>'); const was = dropKeep(teamId, n); if (!was) fail(n + ' has no keep' + (Object.keys(keepsOf(teamId)).length ? '. Kept: ' + Object.keys(keepsOf(teamId)).join(', ') : ' (nobody has)')); out({ dropped: n, was }); return }
    const until = flag('--until'); noStray('keep', '--until')
    const n0 = (argv.shift() || '').toLowerCase(), n = findMember(n0) ? nameOf(findMember(n0)) : n0, why = argv.join(' ').trim()
    if (!n) fail('team keep <member> "<why>" [--until T<n>|2h|<time>]')
    if (!findMember(n) && !formerMembers(teamId).byName.has(n)) fail('no member named ' + n)
    let unsure
    if (until && /^t\d+$/i.test(until.trim())) { const t = findTask(teamId, until.trim().toUpperCase()); if (!t && Number(until.trim().slice(1)) < (boardOf(teamId).nextId || 0)) fail('--until: ' + until.trim().toUpperCase() + ' was removed from the board, so it will never be done'); if (!t) unsure = 'There is no task ' + until.trim().toUpperCase() + ' on the board, so this holds until that task exists and is done, or until: team keep drop ' + n; else if (t.archived || t.task.status === 'done') fail('--until: ' + t.task.id + ' is done already, so nothing would be kept') }
    else if (until) { const w = parseWhen(until); if (!w) fail('--until is a task (T12), a duration (30m, 2h, 7d) or a date like "2026-12-21 09:00"'); if (Date.parse(w) <= Date.now()) fail('--until ' + until + ' has passed already') }
    let k; try { k = addKeep(teamId, n, why, until, myName) } catch (e) { fail(e.message) }
    log(teamId, { kind: 'keep', from: myName, to: n, text: 'keeps ' + n + (why ? ': ' + why : '') + (until ? ' (until ' + until + ')' : '') })
    out({ kept: n, ...k, ...(unsure ? { warning: unsure } : {}), note: 'Never a close candidate while this holds. Drop it: team keep drop ' + n }); return
  }
  // team convert <name> --member | --helper: change a running member's kind. The lead's (or the person's) call.
  if (cmd === 'convert') {
    if (!isLead() && !byPersonCall) fail('converting a member is the lead\'s (or the person\'s) call: ask the lead')
    const toMember = has('--member'), toHelper = has('--helper')
    if (toMember === toHelper) fail('team convert <name> --member | --helper')
    noStray('convert', '--member, --helper')
    const m = running(argv[0] || '')
    if (!m) fail('no such running member (convert changes a running one)')
    const n = nameOf(m), L = m.labels || {}
    if (L.role === 'lead' || n === 'lead') fail('the lead cannot be converted')
    const was = L.life === 'short' ? 'helper' : 'member'
    if (was === (toMember ? 'member' : 'helper')) { out({ converted: n, unchanged: true, now: was }); return }
    const tasks = boardOf(teamId).tasks, review = tasks.filter((t) => t.owner === n && t.status === 'review').map((t) => t.id)
    if (toHelper) {
      const kids = rosterOf().filter((x) => isUp(x) && x.labels.life === 'short' && x.labels['chatdeck.starter'] === n).map(nameOf)
      if (kids.length) fail(n + ' has live helpers of its own (' + kids.join(', ') + '): let them finish first (team accept / team stop)')
    }
    const life = toMember ? 'worker' : 'short', starter = toMember ? '' : 'lead'
    const r = hc(['label', m.address, 'life=' + life, 'chatdeck.starter=' + starter])
    if (r.code !== 0) fail('could not set the labels: ' + (r.stderr || r.stdout || '').slice(0, 200))
    const ended = endedOf(teamId)[n]; if (ended) recordEnded(teamId, n, { ...ended, life })
    log(teamId, { kind: 'convert', from: myName, to: n, life, ...(starter ? { starter } : {}), text: n + ' is now a ' + (toMember ? 'full member (stays after its task)' : 'short helper (ends when its result is accepted)') })
    const msg = toMember
      ? 'You are now a full member of the team, not a short-lived helper: you stay after your task. team task done reports to the lead as for any member (held with routine reports unless --now), and then you take your next task. Ignore "end your turn / short-lived helper" in your first instructions.' + (review.length ? ' ' + review.join(', ') + ' stays in Review for the lead to accept; do not wait for it to end you.' : '')
      : 'You are now a short-lived helper: when you finish, team task done <id> "<result>" sends your result to the lead for review; then end your turn. The lead accepts it (you end) or sends it back with what to fix. Your first instructions about being a full member no longer apply.'
    noteCause(teamId, n, 'message', myName)
    const d = hc(['send', m.address, '<team-message from="' + myName + '">' + msg + '</team-message>'])
    out({ converted: n, from: was, to: toMember ? 'member' : 'helper', ...(review.length ? { inReview: review } : {}), informed: d.code === 0 })
    return
  }
  if (cmd === 'stop') {
    const stopReason = flag('--reason')   // e.g. 'idle close': kept in the ended record and the log
    noStray('stop', '--reason')
    if (argv.length > 1) fail('stop takes one member at a time: team stop ' + argv[0])
    const argv0Name = (argv[0] || '').toLowerCase()
    const m = findMember(argv.shift() || '')
    if (!m) fail(endedHint(teamId, argv0Name, formerMembers(teamId).byName) || 'no such member')
    // The record first (B3): after the kill the labels and the conversation can no longer be read from Herdr.
    const endedRec = recordEnded(teamId, nameOf(m), endedRecordOf(teamId, m, 'team stop by ' + myName + (stopReason ? ' (' + stopReason + ')' : '')))
    // B2: uncommitted work is snapshotted before the terminal goes (never touches the branch, the index or the stash).
    const its = [...boardOf(teamId).tasks].sort(byRank).filter((t) => t.owner === nameOf(m) && t.status !== 'done'), owned = its.find((t) => t.status === 'doing') || its[0]
    // A task that was handed over is worked on in the folder it came with: that one is the task's, and the member's own is kept under its name.
    const workDir = (owned && workFolderOf(teamId, owned)) || endedRec.cwd, elsewhere = workDir && endedRec.cwd && resolve(workDir) !== resolve(endedRec.cwd)
    const snap = workDir ? WIP.snapshot(workDir, { team: teamId, task: owned ? owned.id : '_' + nameOf(m), why: 'team stop', member: nameOf(m) }) : { skipped: 'no folder' }
    const snap2 = elsewhere ? WIP.snapshot(endedRec.cwd, { team: teamId, task: '_' + nameOf(m), why: 'team stop', member: nameOf(m) }) : null
    if (snap.sha) recordEnded(teamId, nameOf(m), { ...endedRec, snapshot: { task: owned ? owned.id : '_' + nameOf(m), n: snap.n, sha: snap.sha } })
    const killed = endTerminal(m.address)
    if (!killed.ok) { try { markResumed(teamId, nameOf(m)) } catch {} ; fail('could not stop ' + nameOf(m) + ', it is still running: ' + killed.why) }
    log(teamId, { kind: 'stop', from: myName, to: nameOf(m), text: (stopReason ? 'closed (' + stopReason + '): kept as ended' : 'stopped: kept as ended') + (endedRec.session ? ' (resume: team resume ' + nameOf(m) + ')' : ' (no conversation id found)') })
    // Requests it asked or owed close with it: nobody is left to answer or to read the answer.
    // Not when the whole team is stopped to go on later: they come back together, with what they waited for and their keeps. A short helper does not come back: what it asked closes, and what it was asked the watchdog closes once the others are back, so whoever asked hears.
    const all = stopReason === TEAM_STOP, open = requestsOf(teamId).filter((x) => x.status === 'open' && (all ? m.labels.life === 'short' && x.from === nameOf(m) : x.from === nameOf(m) || x.to === nameOf(m))), closed = open.map((x) => closeRequest(teamId, x.id, { status: 'closed', by: myName, why: nameOf(m) + ' was stopped' }).id)
    // Whoever waits for its answer hears that none will come.
    for (const x of open) { const asker = x.to === nameOf(m) && x.from !== myName ? running(x.from) : null; if (asker) tellOr(asker.address, nameOf(asker), 'team', '<team-message from="team">' + nameOf(m) + ' was stopped, so ' + x.id + ' will not be answered: "' + shortTitle(x.text || '', 160) + '". Ask someone else, or carry on without it.</team-message>') }
    if (!all) try { dropKeep(teamId, nameOf(m)) } catch {}
    const wt = worktreesOf(teamId)[nameOf(m)]
    out({ stopped: nameOf(m), ...(snap.sha ? { snapshot: 'uncommitted work saved as snapshot #' + snap.n + ' (team task wip ' + (owned ? owned.id : nameOf(m)) + ')' } : {}), ...([snap, snap2].some((s) => s && WIP.lostNote(s)) ? { warning: [snap, snap2].filter(Boolean).map(WIP.lostNote).filter(Boolean).join(' ') } : {}), ...(closed.length ? { closedRequests: closed } : {}), ...(wt ? { worktree: wt.path + ' is kept (team worktrees --remove ' + nameOf(m) + ' once its work is pushed)' } : {}) })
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
      return { name: n, kit: kitsOf(teamId)[n] || 'all', address: m.address, status: m.status, running: long, role: m.labels.role, life: m.labels.life, parent: m.labels['chatdeck.starter'] || undefined, model: m.labels['chatdeck.model'], effort: m.labels['chatdeck.effort'], doing: doing.length ? doing : undefined, waitingOn: waitingOn.length ? waitingOn : undefined, owes: owes.length ? owes : undefined, startedFor: m.labels['chatdeck.task'] ? shortTitle(m.labels['chatdeck.task'], 100) : undefined }
    }))
    return
  }
  if (cmd === 'log') { const asJson = has('--json'); const L = has('--all') ? readLogSince(dirOf(teamId), '0000-01-01T00:00:00Z') : readLog(teamId); if (asJson) out(L); else out(L.map((e) => localTime(e.t, 11) + '  ' + e.from + ' → ' + e.to + '  ' + (e.kind !== 'msg' ? '[' + e.kind + '] ' : '') + (e.text || '') + (e.route && e.route.choice !== 'direct' ? '  (Jev: ' + e.route.choice + ')' : '')).join('\n')); return }
  if (cmd === 'digest') {
    const since = sinceOf(flag('--since') || '1h'), writeIt = has('--write'), waits = new Set(questionsOf(teamId).filter((q) => q.status === 'open').map((q) => q.id)); noStray('digest', '--since, --write')
    const L = readLogSince(dirOf(teamId), since).filter((e) => e.t >= since)
    const needs = rosterOf().filter((m) => m.status === 'blocked').map((m) => ({ who: nameOf(m), text: 'needs you (blocked on a question or permission).' }))
    for (const e of L) if (e.to === 'you' && !e.withdrawn && (!e.question || waits.has(e.question))) needs.push({ who: e.from, text: e.text })
    const done = rosterOf().filter((m) => m.status === 'done').map((m) => ({ who: nameOf(m), text: 'finished: ' + (m.labels['chatdeck.task'] || 'its task') }))
    const prog = rosterOf().filter((m) => m.status === 'working').map((m) => ({ who: nameOf(m), text: 'is working on ' + (m.labels['chatdeck.task'] || 'its task') }))
    const msgs = L.filter((e) => e.kind === 'msg')
    const d = { team: teamId, name: info.name, since, at: now(), needs, done, prog,
      jev: 'routed ' + msgs.length + ' messages: ' + msgs.filter((e) => !e.route || e.route.choice === 'direct').length + ' direct, ' + msgs.filter((e) => e.route && e.route.choice !== 'direct').length + ' via lead',
      summary: argv.join(' ') || null }
    // T167 (Q29): the weekly line on auto-approval (no pings; this and the Coordination count are the notice).
    { const wk = readAuto(HOME, teamId, Date.now() - 7 * 86400000), ap = wk.filter((x) => x.verdict === 'approve').length
      d.auto = 'auto-approval this week: ' + ap + ' approved, ' + (wk.length - ap) + ' sent to you' + (switchState(HOME, teamId).on ? '' : ' (off now)') }
    if (writeIt) writeFileSync(join(dirOf(teamId), 'digest.json'), JSON.stringify(d, null, 2))
    out(d)
    return
  }
  fail('unknown command ' + cmd + ({ status: ': the members are in team ls, the tasks in team board', list: ': team ls', tasks: ': team board' }[cmd] || '') + ' (see team help)')
}
main().catch((e) => fail(e && e.code === 'BOARD' ? e.message : String(e && e.stack || e)))

/** R1: the first pending release approval (A<n>) whose request has work in this branch that is not released yet, or null. Only when push, pr and release are all that is missing. */
function releaseApprovalFor(teamId, repo, pending, missing) {
  if (!repo || !pending.length || missing.some((k) => !KINDS_NEEDED.includes(k))) return null
  const tasks = boardOf(teamId).tasks
  return pending.find((rq) => tasks.some((t) => t.request === rq && t.stage !== 'released' && inRef(repo, t, 'HEAD'))) || null
}
