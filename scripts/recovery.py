"""Provider-neutral evidence inventory and read-only recovery gates. No backup engine or activation."""
import collections
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
import time

FORMAT = 'expedition.recovery.v1'
FENCE = '.expedition-recovery-inactive'
# Fields are inspected only on bounded, structural JSON. Larger objects remain fully hash covered.
HEADER_LIMIT = 2 * 1024 * 1024
PRIVATE = re.compile(r'(^secrets?$|^\.env(?:\.|$)|^\.aws$|\.pem$|\.key$|\.pfx$|\.p12$|'
                     r'credential|passwor[d]|^\.ssh$|private[-_ ]?key|blind[-_ ]?(?:answer|key)|'
                     r'answer[-_ ]?key|expected[-_ ]?answers?|^\.npmrc$|^\.netrc$|^login data|'
                     r'^cookies|^trust tokens|^web data$|^local state$|^\.gnupg$)', re.I)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def direct(path):
    path = Path(os.path.abspath(path))
    require(path.resolve(strict=True) == path and not redirected(path.lstat()), 'Redirected root')
    return path


def redirected(info):
    return stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 1024


def relative(name):
    p = PurePosixPath(name)
    require(p.parts and p.as_posix() == name and not p.is_absolute() and
            all(part not in ('.', '..') and not part.endswith((' ', '.')) and
                not re.search(r'[:\\\x00-\x1f*?<>|"]', part) and
                not re.match(r'(?i)^(aux|nul|con|prn|lpt\d|com\d)(\.|$)', part)
                for part in p.parts), 'Unsafe recovery path')
    return p


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()


def save(path, obj):
    with path.open('xb') as stream:
        stream.write(encode(obj))
        stream.flush()
        os.fsync(stream.fileno())


def category(path):
    name = path.lower()
    if name.startswith('repository/data/components/'):
        return 'canonical'
    if name.startswith('repository/'):
        return 'code-data'
    if name.startswith('ingestion/'):
        return 'live-' + name.split('/')[1]
    if 'legacy-verification' in name:
        return 'legacy-bound'
    if '/handoff/' in name:
        return 'delivery'
    if '/objects/' in name or name.endswith(('.pdf', '.html', '.png', '.jpg', '.webp')):
        return 'source-or-render'
    if name.endswith(('.py', '.ps1', '.mjs', '.js', '.ts', '.patch')):
        return 'reproduction'
    if name.endswith(('.event', '.sent', '.count')) or '/ledger/' in name:
        return 'journal'
    if 'blind' in name or 'freeze' in name:
        return 'protected-control'
    if name.endswith(('.raw', '.seal')) or 'study-' in name or 'research' in name:
        return 'research'
    if re.search('approval|authoriz|verification|withdraw|admission|grant', name):
        return 'authority'
    if 'request' in name or 'response' in name or 'reply' in name:
        return 'exchange'
    if '/jobs/' in name or '/batches/' in name:
        return 'retained-ingestion'
    return 'other-retained'


def file_id(st):
    return f'{st.st_dev:x}.{st.st_ino:x}'


def signature(s):
    return file_id(s), s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns


def allocation(stream, info):
    if os.name != 'nt':
        return getattr(info, 'st_blocks', 0) * 512
    import ctypes
    import msvcrt
    # FILE_STANDARD_INFO contains AllocationSize as its first 64-bit field.
    value = (ctypes.c_longlong * 3)()
    handle = ctypes.c_void_p(msvcrt.get_osfhandle(stream.fileno()))
    if not ctypes.windll.kernel32.GetFileInformationByHandleEx(handle, 1, ctypes.byref(value), 24):
        raise OSError('File allocation unknown')
    return value[0]


def structure(value):
    if not isinstance(value, dict):
        return {}
    meta = {}
    for k in ('schema', 'schema_version', 'schemaVersion', 'version', 'format', '$schema'):
        v = value.get(k)
        if type(v) in (str, int) and len(str(v)) <= 180:
            meta[k] = v
    for k in ('head', 'tree', 'commit', 'revision', 'execution_head', 'producer'):
        if re.fullmatch('[0-9a-f]{40}', str(value.get(k))):
            meta[k] = value[k]
    return meta


def scan(root, revision, exclusions=(), inventory=False):
    """Inventory is observational. A capture needs a quiesced copy and a second identical scan."""
    root = direct(root)
    exclusions = set(exclusions)
    for path in exclusions:
        relative(path)
    records, omitted, problems, directories = [], [], [], []
    origins = collections.defaultdict(dict)
    groups = collections.defaultdict(list)
    def walk(folder, prefix, omit=None):
        entries = sorted(os.scandir(folder), key=lambda e: e.name)
        names = {e.name.lower() for e in entries}
        if 'local state' in names or ('default' in names and 'crashpad' in names):
            omit = 'browser-profile'
        for ent in entries:
            path = prefix + ent.name
            s = ent.stat(follow_symlinks=False)
            if redirected(s):
                omitted.append([path, 'reparse', s.st_size])
                if not omit:
                    problems.append([path, 'reparse'])
                continue
            if path in exclusions or PRIVATE.search(ent.name):
                omitted.append([path, 'separate-custody' if path not in exclusions else 'current-output', None])
                continue
            reason = omit
            if ent.name in ('.git', '__pycache__', 'isolated-test-profile'):
                reason = reason or ent.name
            # Private historical runtimes can ship pinned native dependencies
            # under this same name. Only checkout installs are reproducible
            # from the project's dependency lock and build procedure.
            if path.startswith('repository/') and ent.name == 'node_modules':
                reason = reason or 'node_modules'
            if path.startswith('repository/') and ent.name in ('dist', '.vite', 'coverage'):
                reason = 'build'
            if ent.is_dir(follow_symlinks=False):
                if not reason:
                    directories.append(path)
                walk(ent.path, path + '/', reason)
                continue
            if reason:
                omitted.append([path, reason, s.st_size])
                continue
            relative(path)
            require(stat.S_ISREG(s.st_mode), 'Non-file in protected scope')
            if re.search(r'(?i)(?:\.lock$|\.pending$|\.tmp$|\.partial$|\.staging$)', path):
                problems.append([path, 'pending'])
            meta = {}
            with open(ent.path, 'rb') as src:
                first = os.fstat(src.fileno())
                # Windows scandir can omit the file index. Use the handle and a fresh path stat.
                if ent.name.lower().endswith(('.json', '.event')) and first.st_size <= HEADER_LIMIT:
                    data = src.read()
                    key = digest(data)
                    try:
                        obj = json.loads(data)
                        meta = structure(obj)
                        if ent.name in ('PLAN.json', 'PACKAGE_READBACK.json') and isinstance(obj, dict):
                            if isinstance(obj.get('head'), str):
                                origins[prefix].update(meta)
                        if ent.name.endswith('.event') and isinstance(obj, dict):
                            meta.update(event=obj.get('event', {}).get('kind'), previous=obj.get('previous'))
                    except (ValueError, RecursionError, AttributeError):
                        meta = {'parse': 'unclassified'}
                else:
                    key = hashlib.file_digest(src, 'sha256').hexdigest()
                size = allocation(src, first)
                # Windows path stat and CRT handle stat can report different ctime
                # fields. Compare the full signature within the same API only.
                last = os.stat(ent.path, follow_symlinks=False)
                require(signature(first) == signature(os.fstat(src.fileno())) and
                        signature(first)[:-1] == signature(last)[:-1] and
                        not redirected(last), 'Concurrent change ' + path)
            rec = dict(path=path, bytes=first.st_size, sha256=key, allocated=size,
                       identity=file_id(first), links=first.st_nlink, modified=first.st_mtime_ns,
                       group=category(path), metadata=meta)
            if not first.st_ino:
                problems.append([path, 'identity unavailable'])
            groups[rec['identity']].append(rec)
            records.append(rec)
    walk(str(root), '')
    require(len(records) == len({x['path'].casefold() for x in records}), 'Ambiguous namespace')
    for group in groups.values():
        if any(x['links'] != len(group) or x['sha256'] != group[0]['sha256'] for x in group):
            problems.append([group[0]['path'], 'unresolved hard links'])
    for row in records:
        if row['path'].startswith('review-archive/runs/'):
            row['scope'] = '/'.join(row['path'].split('/')[:3]) + '/'
    if not inventory:
        require(not problems, 'Unsettled recovery input')
    return dict(format=FORMAT, observed_at_ns=time.time_ns(), revision=revision, files=records,
                directories=directories, excluded=omitted, problems=problems, scope_metadata=origins,
                mode='inventory' if inventory else 'inactive', authority='none')


def git_identity(repo):
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=repo).decode().strip()
    return dict(head=git('rev-parse', 'HEAD'), tree=git('rev-parse', 'HEAD^{tree}'),
                status=git('status', '--porcelain=v1', '--untracked-files=all'))


def installation(run):
    from owner_review import checked_archive
    repo = direct(Path.cwd())
    run = direct(run)
    checked_archive(repo, run)
    before = git_identity(repo)
    manifest = scan(repo.parent, before, [run.relative_to(repo.parent).as_posix()], inventory=True)
    require(git_identity(repo) == before, 'Checkout changed during inventory')
    save(run / 'INVENTORY.json', manifest)
    print(len(manifest['files']), len(manifest['problems']), sum(f['bytes'] for f in manifest['files']))



def stable(view):
    return {key: value for key, value in view.items() if key != 'observed_at_ns'}


def journal_positions(view):
    # Positions identify the bytes to replay. Only the application can validate
    # transaction meaning, funding windows and settlement against independent history.
    journals = collections.defaultdict(list)
    for f in view['files']:
        name = PurePosixPath(f['path'])
        if name.suffix in ('.event', '.sent', '.count', '.reserve', '.usage'):
            journals[str(name.parent)].append(dict(name=name.name, sha256=f['sha256'], bytes=f['bytes']))
    for members in journals.values():
        seq = sorted(int(row['name'][:-6]) for row in members
                     if re.fullmatch(r'[0-9]+\.event', row['name']))
        require(seq == list(range(1, len(seq) + 1)), 'Noncontiguous financial journal')
    return {k: dict(members=v, seal=digest(encode(v)),
                    events=sum(x['name'].endswith('.event') for x in v)) for k, v in journals.items()}


def close_point(first, second, dependencies, frontier):
    """Seal an already quiesced staging scope. Two scans detect drift, not writer exclusion."""
    require(first['mode'] == 'inactive' and first['format'] == FORMAT and
            first['files'] and not first['excluded'] and not first['problems'] and
            stable(first) == stable(second), 'Incomplete or changing scope')
    known = {f['path'] for f in first['files']}
    require(set(dependencies) == known and all(isinstance(v, list) and set(v) <= known
                                                for v in dependencies.values()), 'Open dependency')
    require(frontier and all(type(v) is str and re.fullmatch('[0-9a-f]{64}', v)
                             for v in frontier.values()), 'Independent history required')
    return dict(view=first, dependencies=dependencies, frontier=frontier, journals=journal_positions(first),
                authority='inactive', format=FORMAT)


def quarantine(destination):
    """Mark before restoring any bytes. Never switch a live installation in place."""
    dst = Path(destination)
    direct(dst.parent)
    dst.mkdir(exist_ok=False)
    save(dst / FENCE, {'format': FORMAT, 'authority': 'none'})
    return dst


def verify_recovery(destination, point, expected, latest):
    """Expected digest and current history must come from outside the restore."""
    dst = direct(destination)
    require(digest(encode(point)) == expected and point['format'] == FORMAT and
            point['authority'] == 'inactive', 'Unpinned recovery point')
    marker = (dst / FENCE).lstat()
    require(not redirected(marker) and stat.S_ISREG(marker.st_mode), 'Inactive fence missing')
    view = point['view']
    actual = scan(dst, view['revision'], [FENCE])
    require(actual['excluded'] == [[FENCE, 'current-output', None]], 'Unexpected exclusions')
    require(actual['directories'] == view['directories'] and
            len(actual['files']) == len(view['files']), 'Wrong inventory')
    forward, backward = {}, {}
    for old, new in zip(view['files'], actual['files']):
        require(all(old[k] == new[k] for k in ('path', 'bytes', 'sha256', 'links', 'metadata')),
                'Evidence mismatch ' + old['path'])
        # A file ID cannot survive relocation. Compare the equivalence relation
        # in both directions so a same-byte copy or false join cannot pass.
        a, b = old['identity'], new['identity']
        require(forward.setdefault(a, b) == b and backward.setdefault(b, a) == a, 'Wrong link family')
    require(point['journals'] == journal_positions(actual), 'Journal mismatch')
    changed = sorted(k for k in set(latest) | set(point['frontier'])
                     if latest.get(k) != point['frontier'].get(k) or not latest.get(k))
    return dict(files=len(actual['files']), identities=len(backward), sha256=expected,
                divergent_history=changed, state='history hold' if changed else 'awaiting reconciliation',
                authority='none', dispatch=False, approval=False, settlement=False)


def health(now, last_verified, used, incoming, available, *, allocation=100_000_000_000,
           advisory=75_000_000_000, cadence=4 * 3600):
    """Bytes are decimal. The four-hour objective measures time since a verified point."""
    require(0 < advisory <= allocation and cadence > 0 and min(used, incoming) >= 0, 'Storage policy')
    return dict(stale=last_verified is None or not 0 <= now - last_verified <= cadence,
                warning=used + incoming >= advisory,
                destination=('unavailable' if available is None else
                             'full' if incoming > available or used + incoming > allocation else 'fits'),
                offline_design=True)


def evidence_scope(root, baseline, current, status):
    """Only verified unchanged comparisons can substitute a receipt for full evidence."""
    receipt = dict(status=status, mode='full', current=digest(current) if current is not None else None)
    if not baseline:
        return receipt
    path = direct(root) / relative(baseline['path'])
    require(not any(PRIVATE.search(x) for x in relative(baseline['path']).parts), 'Private path')
    try:
        direct(path)
        with path.open('rb') as stream:
            sha = hashlib.file_digest(stream, 'sha256').hexdigest()
            length = os.fstat(stream.fileno()).st_size
    except FileNotFoundError:
        return dict(receipt, historical='missing', comparison='blocked')
    if (sha, length) != (baseline['sha256'], baseline['bytes']):
        return dict(receipt, historical='changed', comparison='blocked')
    if status == 'unchanged' and receipt['current'] == sha:
        receipt['mode'] = 'receipt'
    return dict(receipt, historical='verified', baseline=baseline)


def inspect_point(destination, manifest, witness):
    """A detached record must also be authenticated by the operator outside this tool."""
    destination = direct(destination)
    path = direct(witness)
    require(not path.is_relative_to(destination), 'Restored copy cannot attest its own history')
    require(not any(PRIVATE.search(k) for p in (path, Path(manifest)) for k in p.parts),
            'Private path')
    latest = json.loads(path.read_bytes())
    data = direct(manifest).read_bytes()
    require(digest(data) == latest['expected'], 'Unexpected recovery manifest')
    return verify_recovery(destination, json.loads(data), latest['expected'], latest['frontier'])


if __name__ == '__main__':
    if len(sys.argv) == 5 and sys.argv[1] == 'verify':
        print(encode(inspect_point(*map(Path, sys.argv[2:]))).decode())
    elif len(sys.argv) == 2:
        installation(Path(sys.argv[1]))
    else:
        raise SystemExit('Specify a fresh inventory run or verify <inactive root> <point> <external witness>')
