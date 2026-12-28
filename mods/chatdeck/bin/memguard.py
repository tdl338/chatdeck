#!/usr/bin/env python3
"""Chatdeck memguard: a per-process memory cap and a pressure backstop for agent-run work (macOS).

macOS has no per-process memory limit, so one runaway command (a `git grep` can grow to tens of GB in seconds)
can freeze the whole machine. Memguard watches physical footprint (it includes compressed pages, which RSS hides) through
libproc, a few milliseconds for ~1000 processes, and acts only on work started by agents:

  * Caps (config.json, GB): a process over its cap is killed with SIGKILL.
      tools          git, grep, rg, find, sort, awk, ...   whatever started them
      java / node / python / other_agent                   only when a Claude Code session is an ancestor
  * Pressure: when macOS reports `pressure.kill_below` percent or less memory available, the largest eligible process of at
    least `pressure.min_victim_gb` is killed, at most one per `pressure.cooldown_s`.
  * Nothing else is ever touched: your apps, Chatdeck, Claude Code itself, Docker, the browser.
  * Every kill is written to kills.jsonl (and shown as a macOS notification). With "dry_run": true it only records WOULD KILL.
  * status.json is rewritten every `status_s` seconds: what is eligible and how close it is to its cap, the memory level, and
    the latest kills. Chatdeck's status bar reads it; its age is the heartbeat.
  * samples-YYYYMMDD.jsonl gets the top processes every `sample_s` seconds (every `sample_s_pressure` under pressure), so the
    next incident names its culprit.

  memguard.py                 run the guard (Chatdeck starts it as the terminal "chatdeck-memguard")
  memguard.py --top [N]       the N largest processes and what the guard would do with each
  memguard.py --status        print status.json
  memguard.py --set key=value change one setting in config.json, e.g. --set dry_run=true or --set caps_gb.java=6
  memguard.py --for SECONDS   (tests) stop by itself after SECONDS

Files, in chatdeck-data/memguard (owner-only; they hold command lines): config.json (your overrides), status.json, kills.jsonl,
samples-*.jsonl, memguard.log, memguard.pid. CHATDECK_MEMGUARD_DIR moves them (tests); doing so also silences notifications.
"""
import ctypes
import glob
import json
import os
import re
import signal
import struct
import subprocess
import sys
import threading
import time

VERSION = 1
GB = 1024 ** 3
HOME_APP = os.environ.get('HERDR_APP_HOME') or os.path.join(os.path.expanduser('~'), '.config', 'herdr-app')
TEST_DIR = os.environ.get('CHATDECK_MEMGUARD_DIR')
DIR = TEST_DIR or os.path.join(HOME_APP, 'chatdeck-data', 'memguard')
CONFIG = os.path.join(DIR, 'config.json')

DEFAULTS = {
    'dry_run': False,
    'notify': True,
    'poll_s': 0.5,
    'status_s': 2,
    'sample_s': 10,
    'sample_s_pressure': 2,
    'min_candidate_gb': 1.0,   # below this a process is never looked at for killing
    'history_s': 30,           # one point of the memory-level graph every this many seconds ...
    'history_n': 120,          # ... and this many points kept (30 s x 120 = the last hour)
    'status_min_gb': 0.2,      # the status lists agent-run (killable) processes from this size up
    # Caps are physical footprint in GB. java sits well above its heap: metaspace, code cache, direct buffers and agents add 1-2 GB.
    'caps_gb': {'tools': 3.0, 'java': 8.0, 'node': 6.0, 'python': 6.0, 'other_agent': 6.0},
    'tools': ['git', 'grep', 'egrep', 'fgrep', 'rg', 'ugrep', 'ag', 'find', 'sort', 'awk', 'gawk', 'sed', 'wc', 'tr',
              'tar', 'gzip', 'gunzip', 'zip', 'unzip', 'jq', 'xargs', 'diff', 'uniq', 'cut', 'cat', 'head', 'tail'],
    # macOS starts killing idle daemons at roughly 25-30% available, so the backstop has to act above that.
    'pressure': {'kill_below': 18, 'warn_below': 30, 'min_victim_gb': 1.5, 'cooldown_s': 3},
    'protect_prefixes': ['claude', 'herdr', 'chatdeck', 'docker', 'com.', 'windowserver', 'finder', 'dock', 'loginwindow',
                         'kernel', 'launchd', 'brave', 'chrome', 'firefox', 'safari', 'slack', 'terminal', 'iterm', 'ghostty'],
    'clean_dirs': [],          # [{"path": "~/.cache/heapdumps", "keep_hours": 48}]: files older than that are deleted hourly
    'log_days': 3,
    'log_max_mb': 300,
    'fake_level': None,        # tests only
    'test_marker': None,       # tests only: when set, only processes whose own command line contains it are ever eligible
}

# An ancestor that marks a process as agent-run: a Claude Code session, its version-named binary, or a Bash-tool shell.
AGENT_RE = re.compile(r'(^|/)claude(\s|$)|/\.claude/shell-snapshots/|(^|/)\d+\.\d+\.\d+(\s|$)')
VERSION_NAME = re.compile(r'^\d+\.\d+\.\d+$')
SECRET_RE = re.compile(r'(?i)((?:token|key|secret|passw(?:or)?d|auth(?:orization)?|bearer|cookie)[\w-]*[=:\s]+)(?:(?:bearer|basic|token)\s+)?\S+')
URL_LOGIN_RE = re.compile(r'(://)(?:[^\s/@\[]*:(?!\d{1,5}[/?#])[^\s@]+|(?=[^\s/@]*\d)[^\s/@:]{8,})@')
KEY_RE = re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,}|xox[abp]-[A-Za-z0-9-]{10,})')

libproc = ctypes.CDLL('/usr/lib/libproc.dylib')
libc = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
_pidbuf = (ctypes.c_int * 16384)()
_rbuf = ctypes.create_string_buffer(512)
_nbuf = ctypes.create_string_buffer(256)


# ---------------------------------------------------------------- files
def ensure_dir():
    os.makedirs(DIR, mode=0o700, exist_ok=True)


def lock_file(path):
    """The same lock as bin/safefile.mjs: a file next to it that holds the pid of whoever is changing it."""
    lock, mine, t0 = path + '.lock', '%d memguard' % os.getpid(), time.time()
    while True:
        try:
            with os.fdopen(os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as f:
                f.write(mine)
            return lock
        except FileExistsError:
            try:  # one whose holder has ended is taken away, as safefile.mjs does
                with open(lock) as f:
                    was = f.read()
                try:
                    os.kill(int(was.split()[0]), 0)
                except ProcessLookupError:
                    with open(lock) as f:
                        if f.read() == was:
                            os.unlink(lock)
                    continue
            except (OSError, ValueError, IndexError):
                pass
            if time.time() - t0 > 30:
                sys.exit('memguard: another program is changing %s, so nothing was changed. If it stays busy, delete %s' % (path, lock))
            time.sleep(0.05)


def write_json(path, obj):
    path = os.path.realpath(path)  # a file that is a link stays a link
    tmp = path + '.%d.tmp' % os.getpid()
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f:
        json.dump(obj, f, separators=(',', ':'))
    os.replace(tmp, path)


def append_jsonl(path, obj):
    try:
        ensure_dir()
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(fd, 'a') as f:
            f.write(json.dumps(obj, separators=(',', ':')) + '\n')
    except Exception:
        pass


def log(msg):
    try:
        ensure_dir()
        p = os.path.join(DIR, 'memguard.log')
        if os.path.exists(p) and os.path.getsize(p) > 5 * 1024 * 1024:
            os.replace(p, p + '.1')
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(fd, 'a') as f:
            f.write('%s %s\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), msg))
    except Exception:
        pass


def load_cfg():
    cfg = json.loads(json.dumps(DEFAULTS))
    try:
        with open(CONFIG) as f:
            user = json.load(f)
        for k, v in user.items():
            if isinstance(v, dict) and isinstance(cfg.get(k), dict):
                cfg[k].update(v)
            else:
                cfg[k] = v
    except FileNotFoundError:
        pass
    except Exception as e:  # a broken config must not stop the guard: keep the defaults
        log('config error, using defaults: %s' % e)
    return cfg


def mask(cmd):
    """Command lines can carry tokens: blank the value after token/key/secret/password/auth/bearer/cookie, a login in a URL, and anything shaped like a key."""
    return SECRET_RE.sub(r'\1***', KEY_RE.sub('***', URL_LOGIN_RE.sub(r'\1***@', cmd)))[:300]


# ---------------------------------------------------------------- libproc
def sysctl_int(name):
    v = ctypes.c_int(0)
    sz = ctypes.c_size_t(4)
    return v.value if libc.sysctlbyname(name.encode(), ctypes.byref(v), ctypes.byref(sz), None, 0) == 0 else None


def total_gb():
    v = ctypes.c_uint64(0)
    sz = ctypes.c_size_t(8)
    return round(v.value / GB, 1) if libc.sysctlbyname(b'hw.memsize', ctypes.byref(v), ctypes.byref(sz), None, 0) == 0 else None


def list_pids():
    n = libproc.proc_listallpids(_pidbuf, ctypes.sizeof(_pidbuf))
    return [p for p in _pidbuf[:max(n, 0)] if p > 1]


def footprint(pid):
    """(phys_footprint_bytes, start_abstime) or None. rusage_info_v4 offsets: footprint 72, proc_start_abstime 80."""
    if libproc.proc_pid_rusage(pid, 4, _rbuf) != 0:
        return None
    raw = _rbuf.raw
    return struct.unpack_from('<Q', raw, 72)[0], struct.unpack_from('<Q', raw, 80)[0]


def pname(pid):
    n = libproc.proc_name(pid, _nbuf, 256)
    return _nbuf.value.decode('utf8', 'replace') if n > 0 else ''


def pidpath(pid):
    buf = ctypes.create_string_buffer(4096)
    n = libproc.proc_pidpath(pid, buf, 4096)
    return buf.value.decode('utf8', 'replace') if n > 0 else ''


def ps_table():
    out = subprocess.run(['/bin/ps', '-axo', 'pid=,ppid=,command='], capture_output=True, text=True).stdout
    t = {}
    for line in out.splitlines():
        parts = line.split(None, 2)
        if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
            t[int(parts[0])] = (int(parts[1]), parts[2] if len(parts) > 2 else '')
    return t


class Table:
    """ps snapshot fetched lazily: never for tool-class decisions, at most every 5 s, immediately for an unseen pid (rate-limited
    to 0.5 s). Forking ps while memory is exhausted is exactly what to avoid."""
    def __init__(self):
        self.t, self.at = {}, 0.0

    def get(self, pid=None):
        now = time.time()
        if (now - self.at > 5 or (pid is not None and pid not in self.t)) and now - self.at >= 0.5:
            self.t, self.at = ps_table(), now
        return self.t


def agent_ancestor(pid, table):
    p = table.get(pid, (0, ''))[0]
    for _ in range(30):
        e = table.get(p)
        if not e or p <= 1:
            return False
        if AGENT_RE.search(e[1][:500]):
            return True
        p = e[0]
    return False


# ---------------------------------------------------------------- policy
def klass(name, cfg):
    n = name.lower()
    if n in cfg['tools']:
        return 'tools'
    if n.startswith('java'):
        return 'java'
    if n in ('node', 'bun', 'deno'):
        return 'node'
    if n.startswith('python') or n == 'uv':
        return 'python'
    return 'other_agent'


def protected(name, cfg):
    n = name.lower()
    return bool(VERSION_NAME.match(name)) or any(n.startswith(p) for p in cfg['protect_prefixes'])


def eligibility(pid, name, cfg, tbl):
    """-> (class, cap_gb) if the guard may act on this process, else None. The tool class is decided from the name alone (no ps)."""
    if protected(name, cfg):
        return None
    if cfg.get('test_marker') and cfg['test_marker'] not in tbl.get(pid).get(pid, (0, ''))[1]:
        return None
    cls = klass(name, cfg)
    if cls == 'tools' or agent_ancestor(pid, tbl.get(pid)):
        return cls, cfg['caps_gb'][cls]
    return None


def notify(cfg, text):
    if TEST_DIR or not cfg.get('notify', True):
        return
    try:
        subprocess.Popen(['/usr/bin/osascript', '-e', 'display notification %s with title "Chatdeck memguard"' % json.dumps(text)],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass


def capture_table(tbl, pid):
    """The ps table with `pid` in it. The tool class is decided from the name alone, so the table may never have seen this pid:
    fetch it now (one ps) rather than record an empty cmd and chain."""
    t = tbl.get(pid)
    if pid not in t:
        tbl.t, tbl.at = ps_table(), time.time()
        t = tbl.t
    return t


SESSION_RE = re.compile(r'(?:^|/)claude\s.*?(?:--session-id|--resume)\s+([0-9a-fA-F-]{36})')


def owner_session(pid, table):
    """The Claude Code session id of the nearest claude ancestor (its command line carries --session-id or --resume), or None."""
    p = table.get(pid, (0, ''))[0]
    for _ in range(30):
        e = table.get(p)
        if not e or p <= 1:
            return None
        m = SESSION_RE.search(e[1][:600])
        if m:
            return m.group(1)
        p = e[0]
    return None


def hint_for(name, cls):
    n = name.lower()
    if n == 'git':
        return 'For git: avoid log -S/-G or other history scans over --all; limit to one branch or path (git log -S x -- path), or use git grep.'
    if n in ('node', 'bun', 'deno'):
        return 'For node: process the data in chunks or a stream instead of loading it all, or raise nothing and split the job.'
    if n.startswith('python') or n == 'uv':
        return 'For python: process the data in chunks (iterate, do not build the whole list), or split the job into smaller runs.'
    if n.startswith('java'):
        return 'For java: lower the heap (-Xmx) or run the job on a smaller input.'
    return 'Run it on a smaller input, in smaller pieces, or one at a time.'


def _run_json(args):
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=20)
        return json.loads(r.stdout) if r.returncode == 0 else None
    except Exception:
        return None


def tell_owner(cfg, rec, session):
    """Tell the Chatdeck session that owned a killed process what happened, in the background. A member gets it with
    `team send --fyi`; its team's lead gets an FYI line. Sessions Chatdeck does not run get only the notification."""
    if not session or not cfg.get('tell_owner', True) or (TEST_DIR and not os.environ.get('CHATDECK_MEMGUARD_TELL')):
        return
    threading.Thread(target=_tell_owner, args=(rec, session), daemon=True).start()


def _tell_owner(rec, session):
    try:
        info = None
        with open(os.path.join(HOME_APP, 'chatdeck-data', 'sessions', 'session-%s.json' % session)) as f:
            info = json.load(f)
        hc = os.environ.get('CHATDECK_HC') or 'hc'
        g = _run_json([hc, 'get', info['terminal'], '--json'])
        term = (g or {}).get('terminal') or g or {}
        labels = term.get('labels') or {}
        team, member = labels.get('team'), labels.get('chatdeck.name') or term.get('name')
        if not team or not member:
            return  # not a Chatdeck team member
        team_bin = os.environ.get('CHATDECK_TEAM_BIN') or os.path.join(HOME_APP, 'mods', 'chatdeck', 'bin', 'team.mjs')
        node = os.environ.get('CHATDECK_NODE') or 'node'
        what = '%s (pid %d)%s' % (rec['name'], rec['pid'], (' running: ' + rec['cmd'][:160]) if rec.get('cmd') else '')
        text = ('Memguard stopped a process of yours: %s, %.1f GB against its %s cap of %s GB (%s). %s'
                % (what, rec['gb'], rec['class'], rec['cap_gb'], rec['reason'], hint_for(rec['name'], rec['class'])))
        subprocess.run([node, team_bin, 'send', member, '--fyi', '--no-task', '--team', team, text], capture_output=True, text=True, timeout=30)
        role = labels.get('role')
        lead = None
        try:
            with open(os.path.join(HOME_APP, 'chatdeck-data', 'teams', team, 'team.json')) as f:
                lead = json.load(f).get('lead')
        except Exception:
            pass
        if lead and role != 'lead':
            lg = _run_json([hc, 'get', lead, '--json'])
            lt = (lg or {}).get('terminal') or lg or {}
            lname = (lt.get('labels') or {}).get('chatdeck.name') or lt.get('name')
            if lname:
                subprocess.run([node, team_bin, 'send', lname, '--fyi', '--no-task', '--team', team,
                                'FYI: memguard stopped %s of %s: %.1f GB over its %s cap. It was told why and how to avoid it.' % (rec['name'], member, rec['gb'], rec['class'])],
                               capture_output=True, text=True, timeout=30)
    except Exception as e:
        log('tell owner error: %s' % e)


_dry_seen = {}


def kill(pid, start, name, cls, fp, reason, cap, level, tbl, cfg):
    cur = footprint(pid)
    if not cur or cur[1] != start:  # gone, or the pid was reused
        return False
    if cfg['dry_run']:  # a process that survives stays over its cap on every cycle: note it once a minute, not 2-3 times a second
        now = time.time()
        if now - _dry_seen.get((pid, start), 0) < 60:
            return True
        _dry_seen[(pid, start)] = now
        for k in [k for k, t in _dry_seen.items() if now - t > 600]:
            del _dry_seen[k]
    table = capture_table(tbl, pid)  # BEFORE the kill: after it the process is gone from ps and the walk finds nothing
    chain, p = [], pid
    for _ in range(8):
        e = table.get(p)
        if not e:
            break
        chain.append('%d:%s' % (p, pname(p) or e[1].split(' ')[0].rsplit('/', 1)[-1]))
        p = e[0]
        if p <= 1:
            break
    rec = {'t': time.time(), 'when': time.strftime('%Y-%m-%d %H:%M:%S'), 'pid': pid, 'name': name, 'class': cls,
           'gb': round(cur[0] / GB, 2), 'reason': reason, 'cap_gb': cap, 'level': level,
           'cmd': mask(table.get(pid, (0, ''))[1]), 'path': pidpath(pid), 'chain': chain, 'dry_run': bool(cfg['dry_run'])}
    append_jsonl(os.path.join(DIR, 'kills.jsonl'), rec)
    log('%s %s pid=%d %s %.1f GB (%s) cmd=%s' % ('WOULD KILL' if cfg['dry_run'] else 'KILLED', name, pid, cls, cur[0] / GB, reason, rec['cmd'][:160]))
    if cfg['dry_run']:
        return True
    try:
        os.kill(pid, signal.SIGKILL)
    except ProcessLookupError:
        return False
    notify(cfg, 'Killed %s (pid %d) at %.1f GB: %s' % (name, pid, cur[0] / GB, reason))
    tell_owner(cfg, rec, owner_session(pid, table))
    return True


def recent_kills(n=15):
    try:
        with open(os.path.join(DIR, 'kills.jsonl'), 'rb') as f:
            f.seek(0, 2)
            start = max(0, f.tell() - 64 * 1024)
            f.seek(start)
            lines = f.read().decode('utf8', 'replace').splitlines()
            rows = [json.loads(l) for l in (lines[1:] if start else lines) if l.strip()]  # a read from the middle starts in a partial line
        return rows[-n:]
    except Exception:
        return []


class Guard:
    def __init__(self):
        self.last_pressure_kill = self.last_warn = self.last_sample = self.last_janitor = self.last_status = 0.0
        self.me = os.getpid()
        self.tbl = Table()
        self.started = time.time()
        self.total = total_gb()
        self.history, self.last_hist = [], 0.0
        self.backfill()
        self.code = int(os.path.getmtime(os.path.abspath(__file__)) * 1000)  # the supervisor restarts a guard running old code

    def backfill(self):
        """The graph survives a restart: refill it from the sample files (one point per history_s window, last hour)."""
        try:
            cfg, now = load_cfg(), time.time()
            pts, last = [], 0.0
            for f in sorted(glob.glob(os.path.join(DIR, 'samples-*.jsonl')))[-2:]:
                with open(f) as fh:
                    for line in fh:
                        try:
                            r = json.loads(line)
                            t = time.mktime(time.strptime(r['t'], '%Y-%m-%dT%H:%M:%S'))
                        except Exception:
                            continue
                        if now - t > cfg['history_s'] * cfg['history_n'] or t - last < cfg['history_s'] or r.get('level') is None:
                            continue
                        pts.append(r['level'])
                        last = t
            self.history = pts[-cfg['history_n']:]
        except Exception as e:
            log('history backfill error: %s' % e)

    def level(self, cfg):
        return cfg['fake_level'] if cfg['fake_level'] is not None else sysctl_int('kern.memorystatus_level')

    def cycle(self, cfg):
        now = time.time()
        fps = {}
        for pid in list_pids():
            r = footprint(pid)
            if r:
                fps[pid] = r
        level = self.level(cfg)
        tbl = self.tbl
        cands = sorted(((fp, pid, st) for pid, (fp, st) in fps.items() if fp >= cfg['min_candidate_gb'] * GB and pid != self.me), reverse=True)
        if cands:
            pr = cfg['pressure']
            pressure_done = False
            for fp, pid, st in cands:
                name = pname(pid)
                el = eligibility(pid, name, cfg, tbl)
                if not el:
                    continue
                cls, cap = el
                if fp > cap * GB:
                    kill(pid, st, name, cls, fp, 'over its %s cap of %s GB' % (cls, cap), cap, level, tbl, cfg)
                elif (not pressure_done and level is not None and level <= pr['kill_below'] and fp >= pr['min_victim_gb'] * GB
                      and now - self.last_pressure_kill >= pr['cooldown_s']):
                    if kill(pid, st, name, cls, fp, 'memory pressure (%s%% available)' % level, cap, level, tbl, cfg):
                        self.last_pressure_kill = now
                        pressure_done = True
            if level is not None and level <= pr['warn_below'] and now - self.last_warn > 300:
                self.last_warn = now
                notify(cfg, 'Memory is low (%s%% available). Largest: %s %.1f GB' % (level, pname(cands[0][1]), cands[0][0] / GB))
        if level is not None and now - self.last_hist >= cfg['history_s']:
            self.last_hist = now
            self.history = (self.history + [level])[-cfg['history_n']:]
        if now - self.last_status >= cfg['status_s']:
            self.last_status = now
            self.status(cfg, fps, level)
        every = cfg['sample_s_pressure'] if (level is not None and level <= cfg['pressure']['warn_below']) else cfg['sample_s']
        if now - self.last_sample >= every:
            self.last_sample = now
            self.sample(fps, level)
        if now - self.last_janitor >= 3600:
            self.last_janitor = now
            self.janitor(cfg)

    def status(self, cfg, fps, level):
        rows = []  # only what the guard acts on: agent-run processes, biggest first (never the user's own apps)
        for fp, pid in sorted(((v[0], p) for p, v in fps.items() if v[0] >= cfg['status_min_gb'] * GB and p != self.me), reverse=True)[:80]:
            name = pname(pid)
            el = eligibility(pid, name, cfg, self.tbl)
            if el:
                rows.append({'pid': pid, 'name': name, 'gb': round(fp / GB, 2), 'class': el[0], 'cap': el[1]})
                if len(rows) >= 8:
                    break
        write_json(os.path.join(DIR, 'status.json'), {
            'v': VERSION, 'pid': self.me, 'code': self.code, 'started': self.started, 'at': time.time(), 'dry_run': bool(cfg['dry_run']),
            'level': level, 'load1': round(os.getloadavg()[0], 1), 'total_gb': self.total,
            'pressure': {'kill_below': cfg['pressure']['kill_below'], 'warn_below': cfg['pressure']['warn_below']},
            'procs': rows, 'kills': recent_kills(), 'history': self.history})

    def sample(self, fps, level):
        table = self.tbl.t
        rows = []
        for fp, pid in sorted(((v[0], p) for p, v in fps.items()), reverse=True)[:12]:
            e = table.get(pid, (0, ''))
            rows.append({'pid': pid, 'ppid': e[0], 'name': pname(pid), 'mb': round(fp / 1048576), 'agent': agent_ancestor(pid, table), 'cmd': mask(e[1])[:140]})
        free = sysctl_int('vm.page_free_count')
        append_jsonl(os.path.join(DIR, 'samples-%s.jsonl' % time.strftime('%Y%m%d')), {
            't': time.strftime('%Y-%m-%dT%H:%M:%S'), 'level': level, 'load1': round(os.getloadavg()[0], 1),
            'free_gb': round((free or 0) * 16384 / GB, 2), 'procs': len(fps), 'top': rows})

    def janitor(self, cfg):
        try:
            for pat in ('samples-*.jsonl', 'memguard.log.1'):
                for f in glob.glob(os.path.join(DIR, pat)):
                    if time.time() - os.path.getmtime(f) > cfg['log_days'] * 86400:
                        os.remove(f)
            files = sorted(glob.glob(os.path.join(DIR, 'samples-*.jsonl')), key=os.path.getmtime)
            while files and sum(os.path.getsize(f) for f in files) > cfg['log_max_mb'] * 1048576:
                os.remove(files.pop(0))
        except Exception as e:
            log('janitor(logs) error: %s' % e)
        for d in cfg.get('clean_dirs') or []:
            try:
                path, keep = os.path.expanduser(d['path']), float(d.get('keep_hours', 48)) * 3600
                for f in glob.glob(os.path.join(path, '*')):
                    if os.path.isfile(f) and time.time() - os.path.getmtime(f) > keep:
                        os.remove(f)
                        log('removed old file %s' % f)
            except Exception as e:
                log('janitor(%s) error: %s' % (d, e))


# ---------------------------------------------------------------- cli
def top(n):
    cfg, tbl = load_cfg(), Table()
    tbl.get()
    fps = {p: r for p in list_pids() if (r := footprint(p))}
    print('level=%s load1=%.1f  (footprint includes compressed pages)' % (sysctl_int('kern.memorystatus_level'), os.getloadavg()[0]))
    for fp, pid in sorted(((v[0], p) for p, v in fps.items()), reverse=True)[:n]:
        name = pname(pid)
        el = eligibility(pid, name, cfg, tbl)
        print('%8.0f MB  pid=%-6d %-24s %s' % (fp / 1048576, pid, name[:24],
              ('class=%s cap=%sGB%s' % (el[0], el[1], ' OVER' if fp > el[1] * GB else '')) if el else 'not eligible'))


def set_option(spec):
    key, _, raw = spec.partition('=')
    if not key or not _:
        sys.exit('memguard: --set key=value, e.g. --set dry_run=true')
    try:
        val = json.loads(raw)
    except Exception:
        val = raw
    ensure_dir()
    lock = lock_file(CONFIG)
    try:
        change_option(key, val)
    finally:
        try:
            os.remove(lock)
        except OSError:
            pass


def change_option(key, val):
    try:
        with open(CONFIG) as f:
            cfg = json.load(f)
    except FileNotFoundError:
        cfg = {}
    except Exception as e:
        sys.exit('memguard: %s can\'t be read (%s), so nothing was changed. Repair it, or move it away to start anew' % (CONFIG, e))
    if not isinstance(cfg, dict):
        sys.exit('memguard: %s does not hold settings, so nothing was changed' % CONFIG)
    node = cfg
    parts = key.split('.')
    for k in parts[:-1]:
        node = node.setdefault(k, {})
    node[parts[-1]] = val
    write_json(CONFIG, cfg)
    print('set %s = %s (the guard picks it up within a few seconds)' % (key, json.dumps(val)))


def main():
    os.umask(0o077)
    if '--top' in sys.argv:
        i = sys.argv.index('--top')
        top(int(sys.argv[i + 1]) if len(sys.argv) > i + 1 and sys.argv[i + 1].isdigit() else 15)
        return
    if '--status' in sys.argv:
        try:
            print(json.dumps(json.load(open(os.path.join(DIR, 'status.json'))), indent=1))
        except Exception as e:
            sys.exit('memguard: no status (%s): is the guard running?' % e)
        return
    if '--set' in sys.argv:
        set_option(sys.argv[sys.argv.index('--set') + 1])
        return
    ensure_dir()
    stop_at = time.time() + float(sys.argv[sys.argv.index('--for') + 1]) if '--for' in sys.argv else None
    with open(os.open(os.path.join(DIR, 'memguard.pid'), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f:
        f.write(str(os.getpid()))
    g = Guard()
    running = [True]
    signal.signal(signal.SIGTERM, lambda *_: running.__setitem__(0, False))
    signal.signal(signal.SIGINT, lambda *_: running.__setitem__(0, False))
    log('memguard started pid=%d' % os.getpid())
    last_err, cfg, cfg_at = 0.0, load_cfg(), time.time()
    while running[0] and (stop_at is None or time.time() < stop_at):
        t0 = time.time()
        if t0 - cfg_at >= 3:
            cfg, cfg_at = load_cfg(), t0
        try:
            g.cycle(cfg)
        except Exception as e:
            if time.time() - last_err > 60:
                last_err = time.time()
                log('cycle error: %r' % e)
        time.sleep(max(0.05, cfg['poll_s'] - (time.time() - t0)))
    log('memguard stopped')


if __name__ == '__main__':
    main()
