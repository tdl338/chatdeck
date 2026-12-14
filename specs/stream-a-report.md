# Stream A report (T46): the structured task record

Branch: task-record/stream-a. Code head: c5fe3a3 (this file is committed after it).
Base: feat/task-tracking-base at e7105a5, which I rebased onto. The base has since moved to dd09323 (one commit, the spec's B10 text, no code). I have not rebased onto it.
Not pushed: the spec says never fetch or push, which conflicts with the generic team prompt ("commit and push from here"). I followed the spec. Say if you want it pushed.

## Done-when, item by item

Test names are in scripts/test-task-record.mjs (23 tests), scripts/test-board-view.mjs (3 tests). "Recorded" means a `team check` record (C<n>).

| Item | Covered by | Not verified |
|---|---|---|
| A1 structured task: add/edit/show, flags, 80-char title, --help | "titles over 80 refused", "80 accepted, cut keeps brief", "--brief, --done-when, --spec, --request stored and shown", "task edit changes only the given fields", "unknown flag refused", "--help creates nothing" | none |
| A1 context: path checked at add | "--context: a missing file is refused; an existing file is stored" | none |
| A2 spec add, --spec name or path, temp path refused | "spec add copies a file; --spec takes a name, refuses a temp path, accepts a real path" | the spec path in the start prompt and task handout is not exercised by a test |
| A2 spec path in the member's message | "the new-task message ... carries the brief, done-when, spec and the show pointer" (the --for path) | start prompt and handout (see above) |
| A3 message to a member in Doing goes to its notes; --no-task and --fyi do not | "a message to a member with a task in Doing goes into that task notes; --no-task and --fyi do not" (run through the fake hc: the message is still sent, the note is added); "appendTaskNote adds a stamped line" | a live send to a Herdr terminal |
| A4 asks A<n>, --request, board --request, request list | "A4: asks get A<n>; tasks link with --request; an unknown ask is refused; board --request shows progress" | none |
| A5 after: take, next, start --task, watchdog, order | "A5: a task that comes after one not done cannot be taken"; "A5: task next does not offer a task whose after is not done; once the blocker is done, it does" | `team start --task` refusal; the watchdog rule (watchdog.mjs:257); `team task order` (unchanged code, not re-run) |
| A6 structured done, fixed lines in the report | "task done stores done{...}"; "task done refuses an unknown flag"; "the lead report carries the five fixed lines" (read from the log: the report is held while the lead is idle) | the report sent live to the lead |
| A7 verify counts stated tests | "team verify counts the tests stated at done as checks"; "team verify still fails a task that stated no tests and has no git evidence" | none |
| A8 board: after/ask/stage chips, details view | test-board-view.mjs: chips "after T0", "ask A1", stage; old-style task renders; details rows (brief, done-when, spec, after, done fields) | the details toggle clicked in a live Herdr window. The Board tab is not in `team smoke` (its coord part is a placeholder), so the render test is the only check of that tab |
| done_when: unit tests per item | as above | the gaps above |
| done_when: an old board.json copy loads unchanged | "today's board (a copy, read-only) loads": every task lists and shows, a new add gets a higher id, old records unchanged, the real board not touched. It ran (not skipped) | none |
| done_when: id counter, add/remove/add, no reuse | "ids are never reused", "ids not reused when the counter is missing and the top task was removed" | none |
| done_when: team smoke passes | `team smoke --team chatdeck` in an isolated home: "every part rendered" | not recorded with team check |
| done_when: team check recorded | C5–C9 on b7b9e64; C10–C14 on c5fe3a3 (task-record, board-view, coord, evidence, notimers). C1–C4 are on pre-rebase commits and are stale | |

## Not run

- `selftest.mjs` (end to end) was not run: it drives live hc terminals. Asking the lead whether to run it.
- Live send to a member, live details toggle, live lead report: all need a running Herdr, so they are not verified.

## Isolation and what leaked earlier

- Earlier test runs inherited the session's CHATDECK_*/HC_* variables and sent task done and fyi messages through live hc to the lead (T49, T51, T52, T53 per the lead). The lead's board was otherwise fine; the test tasks went to the temp folder.
- Now: scripts/test-task-record.mjs and test-board-view.mjs delete CHATDECK_*, HC_* and HERDR_* from the environment before anything runs; HERDR_APP_HOME points at a temp folder; a guard refuses the real folder (os.userInfo().homedir, not $HOME). A fake hc runs first on PATH: it logs calls to a file and sends nothing. The task-record suite logged 48 hc calls, 4 of them sends, all to the fake.
- The real log.jsonl had no new lines after my spec copy (17:36:41Z) when I checked after the full suite run. The real board.json checksum was the same before and after the suites.
- `team spec add task-tracking --from specs/task-tracking.md` copied the spec into the real team folder: one log line (kind spec, 17:36:41Z). That is the only write I made to the real folder.

## Tool notes

- The installed `team` (~/.local/bin/team) has `--files` but not `--commit`, `--tests`, `--unverified` or `--risks`. The done report for T46 is therefore the plain form, and the fields are in this file.

## Merge notes for stream C

- The id counter block (highestTaskNumber, ensureNextId, takeTaskId, readArchive, archiveFile) was copied verbatim from stream-c's teamkit. Keep one copy when merging.
- Both streams add `team task show`. Keep A's taskText with C's findTask archive lookup, and keep one `sub === 'show'` handler in team.mjs, not two.
- watchdog.mjs:257: a task counts as doing only if its `after` is done (or none).
