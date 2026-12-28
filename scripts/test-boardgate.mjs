#!/usr/bin/env node
// The task-board gate: which task it gives, what a turn's end saves and asks, what it takes for a write of Claude Code's settings or a branch switch, and what happens when a file it needs is damaged.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, mkdirSync, rmSync, unlinkSync, chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo } from './lib-fakeherdr.mjs'
const w = makeWorld(); Object.assign(process.env, w.env); for (const k of ['CHATDECK_NO_SNAPSHOT', 'CHATDECK_NO_STOP_CHECK']) delete process.env[k]
const lead = w.addMember('lead', { role: 'lead' }), ann = w.addMember('ann'), repo = makeRepo(w, 'ann'), G = await import('../mods/chatdeck/bin/taskgate.mjs')
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const J = (f, o) => writeFileSync(join(w.dir, f), typeof o === 'string' ? o : JSON.stringify(o)), R = (f, d) => { try { return JSON.parse(readFileSync(join(w.dir, f), 'utf8')) } catch { return d } }
const ago = (min) => new Date(Date.now() - min * 60000).toISOString(), task = (o) => ({ id: 'T1', title: 'Fix it', status: 'doing', owner: 'ann', created: ago(9), updated: ago(9), history: [], ...o }), board = (...tasks) => J('board.json', { nextId: 50, tasks })
const run = (input, { args = [], cwd = repo.wt } = {}) => G.runGate(['--team', w.teamId, '--name', 'ann', ...args], { session_id: 's', cwd, ...input }, { ...process.env, HC_TERMINAL_ID: ann }, cwd), bash = (command, o) => run({ tool_name: 'Bash', tool_input: { command } }, o)
const talk = (...texts) => { const f = join(w.home, 'talk.jsonl'); writeFileSync(f, texts.map((x, i) => JSON.stringify({ type: 'user', uuid: 'u' + i, timestamp: ago(1), message: { content: x } }) + '\n').join('')); return f }
const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim() }

await t('a task that is locked is not taken; once its time has come it is', () => {
  board(task({ status: 'todo', not_before: new Date(Date.now() + 3600000).toISOString() })); const r = bash('npm test'); assert.equal(r.code, 2); assert.doesNotMatch(r.err, /took T1/); assert.equal(R('board.json').tasks[0].status, 'todo')
  board(task({ status: 'todo', not_before: ago(5) })); assert.match(bash('npm test').err, /the board took T1/); assert.equal(R('board.json').tasks[0].status, 'doing')
})
await t('a short helper whose result is in Review is given nothing more; a worker is', () => {
  const start = (life) => writeFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: ago(30), kind: 'start', from: 'lead', to: 'ann', address: ann, role: 'implementer', life }) + '\n'), both = () => board(task({ status: 'review' }), task({ id: 'T2', owner: null, status: 'todo' }))
  start('short'); both(); assert.match(bash('npm test').err, /waiting in Review.*End your turn/s); assert.equal(R('board.json').tasks[1].status, 'todo'); start('worker'); both(); assert.match(bash('npm test').err, /took T2/)
})
await t('the end of a turn saves a handed-over task from its own folder, and the member\'s own folder under its name', () => {
  const other = join(w.home, 'handed'); git(repo.repo, 'worktree', 'add', '-q', '-b', 'handed', other); writeFileSync(join(other, 'theirs.txt'), 'x'); writeFileSync(join(repo.wt, 'mine.txt'), 'y'); const refs = () => git(repo.repo, 'for-each-ref', '--format=%(refname)').split('\n').filter((x) => !/refs\/(heads|remotes)/.test(x)), files = (r) => git(repo.repo, 'ls-tree', '-r', '--name-only', r)
  const end = () => run({ stop_hook_active: true }, { args: ['--event', 'stop'] }); board(task({ id: 'T7', work_in: { path: other, owner: 'ann' } })); end()
  const of = (x) => refs().filter((r) => r.includes(x)); assert.ok(of('T7').length, refs().join()); for (const r of of('T7')) assert.ok(files(r).includes('theirs.txt') && !files(r).includes('mine.txt'), r); assert.ok(of('_ann').some((r) => files(r).includes('mine.txt')))
  board(task({ id: 'T8' })); writeFileSync(join(repo.wt, 'mine2.txt'), 'y'); end(); assert.ok(of('T8').some((r) => files(r).includes('mine2.txt')), 'its own folder, as before')
})
await t('the end of a turn: asked once; a damaged note file is started anew, so it asks once more and then stops', () => {
  const end = () => run({ transcript_path: talk('go on') }, { args: ['--event', 'stop'] }); board(task()); rmSync(join(w.dir, 'stop-nudges.json'), { force: true }); assert.match(end().out, /You have T1/); assert.equal(end().out, ''); J('stop-nudges.json', '{"ann": '); const r = end(); assert.equal(r.code, 0); assert.match(r.out, /You have T1/); assert.equal(end().out, ''); rmSync(join(w.dir, 'stop-nudges.json'))
})
await t('what the watchdog or a hand-over wrote is not work the person gave; what the person typed is', () => {
  for (const x of ['Your last turn ended on an API error. Carry on where you left off.', 'Next task from lead: do it', 'Resumed in their own conversations: ann']) { board(); J('gate-asks.json', { ann: ago(1) }); const r = run({ tool_name: 'Bash', tool_input: { command: 'npm test' }, transcript_path: talk(x) }); assert.equal(r.code, 2, x); assert.equal(R('board.json').tasks.length, 0, x) }
  board(); assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'npm test' }, transcript_path: talk('Please fix the footer') }).code, 0); assert.match(R('board.json').tasks[0].title, /From you: Please fix the footer/)
})
await t('git checkout of files is no branch switch; of a branch it is', () => {
  board(task()); const main = repo.repo; J('team.json', { ...R('team.json'), cwd: main }); git(main, 'branch', 'other'); writeFileSync(join(main, 'README.md'), 'a\n'); git(main, 'add', '.'); git(main, 'commit', '-qm', 'r'); const no = (c) => /would switch the branch/.test(bash(c, { cwd: main }).err); unlinkSync(join(main, 'README.md'))
  for (const c of ['git checkout README.md', 'git checkout .', 'git checkout other README.md', 'git checkout HEAD README.md', 'git checkout -- x']) assert.ok(!no(c), c); git(main, 'checkout', '--', 'README.md')
  for (const c of ['git checkout other', 'git checkout -f other', 'git checkout other 2>/dev/null', 'git checkout other > x', 'git checkout -b new other', 'git checkout -B new other', 'git checkout --detach other', 'git switch other', 'git checkout nosuch']) assert.ok(no(c), c)
})
await t('Claude Code\'s settings: a line that only reads them passes, every ordinary way to write them is refused', () => {
  board(task()); const no = (command, tool = 'Bash') => /permission rules among them/.test(run({ tool_name: tool, tool_input: { command } }).err), S = '.claude/settings.json'
  for (const c of [`grep '"rm' ${S}`, `cp ${S} /tmp/x`, `cat ${S} && rm -f x.log`, `cat ${S} > /tmp/x`, `sed -n 1,5p ${S}`, `ls -l ${S} | tee /tmp/x`, 'cd src && echo {} > settings.json', 'echo a > settings.json', `X=$(cat ${S}); echo "$X"`, 'mv a b']) assert.ok(!no(c), c)
  for (const c of [`rm ${S}`, `mv x ${S}`, `mv ${S} x`, `cp x ${S}`, 'cp x/settings.json .claude/', `cp -t .claude x/settings.json`, `truncate -s0 ${S}`, `perl -pi -e s/a/b/ ${S}`, `sed -Ei s/a/b/ ${S}`, `sed -i s/a/b/ ${S}`, `ln -sf x ${S}`, `dd if=x of=${S}`, 'cd .claude && echo {} > settings.json', `S=${S}; echo {} > "$S"`, `for f in ${S}; do echo {} > $f; done`, `echo ${S} | xargs rm`, `echo ${S} | xargs -0 sed -i s/a/b/`, `find ${S} -delete`, `echo x | tee -a ${S}`, `echo {} > ~/.claude/settings.local.json`, `node -e "require('fs').writeFileSync('${S}','{}')"`, `python3 -c "open('${S}','w').write('{}')"`, `true\nrm ${S}`, `A=1 rm ${S}`]) assert.ok(no(c), c)
  for (const c of [`cp a.json ${S} > /dev/null 2>&1`, `cp a.json ${S} 2> /dev/null`, `cp a.json ${S} < in`, `ln -sf x ${S} > /dev/null`, `git rm -f ${S}`, `git mv x ${S}`, `git restore ${S}`, `git checkout HEAD -- ${S}`, `git -C . checkout -- ${S}`, `ls ${S} | xargs -n 1 rm`, `ls ${S} | xargs -I {} cp x {}`, `ls ${S} | xargs -P 4 -n 1 rm -f`, `busybox rm ${S}`, `flock /tmp/l cp x ${S}`, `parallel rm ::: ${S}`, `su -c 'cp x ${S}'`]) assert.ok(no(c), c)
  for (const c of [`cat ${S} > /tmp/x 2> /dev/null`, `cp ${S} /tmp/x > /dev/null`, `git diff ${S}`, `git log -- ${S}`, `git show HEAD:${S}`, `git commit -m "rm ${S} from docs"`, `ls ${S} | xargs -n 1 cat`, `cat ${S}; rm -f /tmp/x*.log`, `grep "rm x" ${S}`, `echo "never rm ${S}"`]) assert.ok(!no(c), c)
  assert.ok(no('Set-Content -Path .claude\\settings.json -Value x', 'PowerShell')); assert.ok(no('Copy-Item x .claude\\settings.json', 'PowerShell')); assert.ok(!no('Copy-Item .claude\\settings.json x', 'PowerShell')); assert.ok(/permission rules/.test(run({ tool_name: 'Edit', tool_input: { file_path: join(w.home, S) } }).err))
})
await t('a fault in the gate refuses a step that changes something, with the reason; reading goes on; a note that can\'t be kept refuses nothing', () => {
  board(task()); const bad = { get command() { throw new Error('boom') } }, r = run({ tool_name: 'Bash', tool_input: bad }); assert.equal(r.code, 2); assert.match(r.err, /failed \(boom\)/)
  const big = join(w.home, 'big.txt'); writeFileSync(big, 'x'.repeat(50000)); mkdirSync(join(w.dir, 'reads-ann.json')); assert.equal(run({ tool_name: 'Read', tool_use_id: 'toolu_1', tool_input: { file_path: big } }).code, 0); rmSync(join(w.dir, 'reads-ann.json'), { recursive: true })
  const read = () => run({ tool_name: 'Read', tool_use_id: 'toolu_1', tool_input: { file_path: big } }).code; assert.equal(read(), 0); assert.equal(read(), 2, 'the second full read, as before')
})
await t('a damaged team.json does not open other systems to an audit team; other steps go on', () => {
  board(task()); const had = readFileSync(join(w.dir, 'team.json'), 'utf8'); J('team.json', '{"kind": "aud'); assert.match(run({ tool_name: 'mcp__crm__update', tool_input: {} }).err, /team\.json .*can't be read/); assert.equal(bash('ls').code, 0); J('team.json', had); assert.equal(run({ tool_name: 'mcp__crm__update', tool_input: {} }).code, 0)
})
await t('a denylist with a fault: the hook goes on with its other rules, and the lead hears of it once', () => {
  board(task()); mkdirSync(join(repo.wt, 'mods', 'chatdeck'), { recursive: true }); writeFileSync(join(repo.wt, 'mods', 'chatdeck', 'mod.json'), '{}'); git(repo.wt, 'add', '.'); const f = join(w.app, 'chatdeck-data', 'release-denylist.txt'), said = () => (R('fyi.json', []) || []).filter((x) => /not fully checked/.test(x.text)).length
  mkdirSync(f); assert.match(bash('git commit -m x; git push').err, /push/); assert.equal(said(), 1); rmSync(f, { recursive: true }); writeFileSync(f, 'zorblax\n(\n'); J('gate-asks.json', {}); bash('git commit -m x'); assert.equal(said(), 2); bash('git commit -m x'); assert.equal(said(), 2)
  writeFileSync(f, 'zorblax\n'); assert.equal(bash('git commit -m "for zorblax"').code, 2); assert.equal(bash('git commit -m x').code, 0)
})
await t('a spec folder counts as the team\'s own when a command named it, not one that begins the same', () => {
  const sqlite = process.getBuiltinModule && process.getBuiltinModule('node:sqlite'); if (!sqlite) return
  const db = new sqlite.DatabaseSync(join(w.app, 'chatdeck-data', 'provenance.db')); db.exec('CREATE TABLE sessions (id INTEGER, team TEXT); CREATE TABLE tool_calls (id INTEGER, session INTEGER, command TEXT); CREATE TABLE hunks (tool_call INTEGER, file TEXT)'); db.prepare('INSERT INTO sessions VALUES (1, ?)').run(w.teamId)
  const add = (c) => db.prepare('INSERT INTO tool_calls VALUES (1, 1, ?)').run(c), made = (n) => G.teamCreated(w.teamId)('/s/specs/' + n + '/a', '/s/specs'); add('mkdir -p /s/specs/foo-old'); add('mkdir "/s/specs/bar" && ls'); add('touch /s/specs/baz/x')
  assert.equal(made('foo'), false); assert.equal(made('foo-old'), true); assert.equal(made('bar'), true); assert.equal(made('baz'), true); db.close()
})
await t('settings guard: a text that names rm and the file is no change; one that runs it is, whatever stands before it', () => {
  board(task()); const no = (command, tool = 'Bash') => /permission rules among them/.test(run({ tool_name: tool, tool_input: { command } }).err), S = '.claude/settings.json'
  for (const c of [`bash -c "cat ${S} && rm -f x.log"`, `bash -c 'cp ${S} /tmp/x'`, `awk '/ rm /' ${S}`, `npm test -- --grep "rm ${S}"`, `docker run -v ${S}:/x img rm /tmp/y`, `node x.mjs --note "do not rm ${S}"`, `curl -d "rm ${S}" u`, `export N="never rm ${S}"`, `git rm --cached ${S}`, `git rm -n ${S}`, `git restore --staged ${S}`, `git -C .claude rm --cached settings.json`,
    `ls ${S} | xargs -I {} cp {} /tmp/x`, `ls ${S} | xargs -i cp {} /tmp/x`, `python3 -c "print(open('${S}').read())"`, `cat ${S}; rm -f *.log`, `cat ${S}; rm -f src/*.js`, `cat ${S}; rm -f build/*.o`, `git -C x rm settings.json`, `cat ${S}; rm -rf node_modules/*`, `cat ${S}; rm build/*.json`, `cat ${S}; rm -f .claude/skills/*`, `node -e "console.log(require('./${S}').permissions.allow.filter((x) => x.includes('rm -rf')))"`, `python3 -c "print('Bash(rm *)' in open('${S}').read())"`, `ls ${S} | xargs --replace={} cp {} /tmp/x`, `ls ${S} | xargs -ti cp {} /tmp/x`, `ls ${S} | xargs -0I{} cp {} /tmp/x`]) assert.ok(!no(c), c)
  for (const c of [`bash -c "rm ${S}"`, `busybox rm ${S}`, `su -c 'cp x ${S}'`, `flock l rm ${S}`, `git -C .claude rm settings.json`, `git -C .claude checkout -- settings.json`, `git --work-tree . checkout ${S}`, `git --git-dir x rm ${S}`, `git restore --staged --worktree ${S}`, `git rm ${S}`, `echo ${S} | xargs sudo rm`, `echo ${S} | xargs env rm`, `ls ${S} | xargs -0n 1 rm`, `ls ${S} | xargs busybox rm`,
    `echo ${S} | xargs -I {} cp x {}`, `echo ${S} | xargs cp x`, `cat ${S}; rm -f .claude/*.json`, `cat ${S}; rm -f .claude/*`, `$(which rm) ${S}`, `cat ${S}; D=.claude; cp /tmp/settings.json "$DIR/"`, `fish -c 'rm ${S}'`, `perl -e "system('rm ${S}')"`, `perl -e 'system "rm ${S}"'`, `python3 -c "import subprocess; subprocess.getoutput('rm ${S}')"`, `cat ${S}; rm -f ~/.claude/*.json`, `python3 -c "import os; os.system('rm ${S}')"`, `node -e "cp.execSync('rm ${S}')"`]) assert.ok(no(c), c)
})
await t('without a task: a command that comes out of a $( ) is no team command', () => { board(task({ status: 'todo' })); assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'team board | $(echo rm) team x' } }).code, 2); assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'team board | rg "$(pwd)"' } }).code, 0) })
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
