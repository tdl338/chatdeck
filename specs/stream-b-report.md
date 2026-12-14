# Stream B report: resumability (T51)

Branch `stream-b/resumability`, on integ/ac (A+C). One commit per item (B3, B2, B1, B4, B6, B8, B5, B7, B9, B10), plus docs.

## What landed
| Item | Where | Test |
|---|---|---|
| B3 stopped members resume | `team stop` writes `ended.json` first; `team resume <name>`; lost conversation rebuilt from the task | test-resume |
| B2 snapshots | `wip.mjs`: temp-index commit under `refs/chatdeck/wip/<team>/<task>/<n>`; turn-end hook, `team stop`, limit stop, restart; `team task wip` / `restore` | test-wip (branch, index, `git stash list` unchanged) |
| B1 plan and checkpoints | `team task plan` / `progress`; watchdog reminder after 15 min or a commit | test-checkpoints |
| B4 handoff | `handoff.mjs` (`resumeBrief`), `team task handoff`, same worktree and branch | test-kill (kill test) |
| B6 stages | `stages.mjs`, `installed.json`, `team board --stage` | test-stages |
| B8 journals | `journal.mjs`, release and install-dev, `--resume` / `--fresh` | test-journal (release stopped after push resumes at PR) |
| B5 limits and errors | watchdog sections 0 and 0b, `retryStep`, `carryOnText` | test-limits |
| B7 restarts | watchdog section 0a, `interruptedTasks`, heal `auto_resume` | test-restart |
| B9 lead brief | `leadExtraLines` in `team brief` | test-brief |
| B10 (a)(c)(d-partly) | `closing.mjs`, `team keep`, watchdog section 8, `team stop --reason` | test-closing |

## Deviations from the spec
- Snapshots use a temporary index plus `commit-tree`, not `git stash create`: it covers untracked files and leaves the stash alone by construction.
- B10 is partial. Landed: (a) hard keeps and `team keep`, (c) the batched lead line with a 30-min countdown, clear closes in code (idle 6 h, nothing pending), (d) closing is `team stop` (snapshot and ended record). Not landed, now T53: (b) memory weight and resume cost in the score, (d) Jev offering a closed member, (e) regret rate in `team jev stats`, the Coordination countdown and Keep button. The score is a simple rule (idle time, overlap of finished-task files with pending tasks), not a weighted score.
- `team heal set auto_resume=on` needs developer mode (heal's rule); the exact `auto_resume=on` form is what works (the space form is refused), and it is what the watchdog's message and the docs now say.
- `--resume` on release and install-dev still needs a fresh "allow install" decision: the ban returns after every run.
- `CHATDECK_SPAWN_WAIT_MS` overrides the 2500 ms post-spawn wait (tests only).

## Evidence
`team check` records C1-C44 on T51 (C43-C44: test-oldboard on a sample and on read-only copies of the real board and watch-state); all `scripts/test-*.mjs` (38) and `selftest.mjs` (42 checks) exit 0 in a full run; `team smoke` renders every part; test-notimers passes (no timers in lib/); test-oldboard runs the new read paths (board --stage, task show, brief lead and member, keep list, watchdog --dry and real passes, task plan/progress) against old-format files.

## Check history
C45-C52 are failures from one bad edit (an unescaped apostrophe in the `resume` help topic, committed in a737f3a and fixed in e72491d). A selftest check (`task done ... is held while the lead is idle`) also fails when `selftest.mjs` is run from a worktree with uncommitted changes (the done report is flagged and sent directly): run it on a clean tree. C61-C75 are the final green records at e72491d.

## Not verified
- Nothing ran against a live Herdr: the watchdog reminders, the 95% ask, API-error retries, interrupted-task detection, idle closing and `team stop` on a real terminal are tested with a fake `hc` only.
- A real usage limit and a real API error transcript were not produced; the transcript shape (`isApiErrorMessage`, `<synthetic>`) follows the existing limit path.
- Idle closing is OFF by default (T54): `idle_close` in the heal config (`team heal set idle_close=on`, developer mode). Off, the watchdog only lists candidates to the lead once and stops nobody. On, the first watchdog pass sends candidates through the batched line and 30-min countdown; later a clear close (idle 6 h, nothing pending) closes at once. The Coordination Keep button is T53.
- The watchdog runs `team` from the installed mods folder; auto_resume and idle close need the new code installed (`team install-dev`).

## Risks
- Idle closing and auto_resume act on their own; both are reversible (`team resume`) but a wrong close costs a resume.
- watch-state.json gained `interrupted`, `closing`, `nearAsked`, `errRetry`; old files load (all optional).
