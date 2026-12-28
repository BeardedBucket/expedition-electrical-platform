"""Inventory private deliveries. Applying a reviewed inventory is separate and opt-in."""
import argparse
import hashlib
import os
import re
import subprocess
from pathlib import Path
from zipfile import ZipFile

from owner_review import (MARKDOWN, ZIP, DATA, checked_archive, digest, identity, json_bytes,
                          ordinary_file, parse_json, require, verify)


def inside(runs, name):
    require(re.fullmatch(r'pr91-[A-Za-z0-9_-]+', name), 'Invalid run name')
    path = runs / name
    require(path.is_dir() and path.resolve(strict=True) == path, 'Redirected run')
    return path


def file_id(path):
    info = ordinary_file(path).stat()
    require(info.st_nlink == 1, 'Multiple links to delivery')
    with path.open('rb') as reader:
        return dict(bytes=info.st_size, sha256=hashlib.file_digest(reader, 'sha256').hexdigest())


def pair(run):
    record = parse_json(ordinary_file(run / 'PACKAGE_READBACK.json').read_bytes())
    record = record.get('readback', record.get('zip_readback', record))
    require(record.get('markdown_identical') and record['member_hashes_checked'] and
            record['status'] == 'INCOMPLETE', 'Protected or unverified historical record')
    ids = {}
    for item in record['files']:
        path = Path(item['path'])
        require(path.name in (MARKDOWN, ZIP) and path == run / 'handoff' / path.name,
                'Outside designated pair')
        ids[path.name] = {k: item[k] for k in ('bytes', 'sha256')}
    require(len(ids) == len(record['files']) == 2, 'Incomplete delivery receipt')
    return dict(run=run.name, head=record['head'], tree=record['tree'], files=ids)


def check_files(run, expected, resuming=False):
    folder = run / 'handoff'
    require(folder.resolve(strict=True) == folder and folder.is_dir(), 'Redirected handoff')
    names = {p.name for p in folder.iterdir()}
    require(set(expected) == {MARKDOWN, ZIP} and
            (names == set(expected) or (resuming and names <= {MARKDOWN})), 'Unexpected handoff')
    for n in names:
        require(file_id(folder / n) == expected[n], 'Changed or unsafe delivery')
    return names


def write_once(path, value):
    with path.open('xb') as stream:
        stream.write(json_bytes(value))
        stream.flush()
        os.fsync(stream.fileno())


def recoverable(checkout, run, record, cache):
    # Retain a pair if even one original is only available inside its ZIP.
    # Committed sources may have advanced. Check the actual historical blob.
    plan = parse_json(ordinary_file(run / 'PLAN.json').read_bytes())
    require(identity(plan) == identity(record) and not plan.get('blind_qualification'),
            'Blind or different checkpoint')
    root = checkout.parent
    def source(location, expected, head):
        rel = Path(location)
        require(not rel.anchor and '..' not in rel.parts and 'handoff' not in rel.parts and
                (rel.parts[0] == 'repository' or rel.parts[:2] == ('review-archive', 'runs')),
                'External or delivery dependency')
        path = root / rel
        key = str(path), expected, head
        if key in cache:
            return
        if path.is_file() and digest(ordinary_file(path).read_bytes()) == expected:
            cache.add(key)
            return
        if rel.parts[0] == 'repository' and re.fullmatch('[a-f0-9]{40}', head):
            blob = subprocess.run(['git', 'show', head + ':' + rel.relative_to('repository').as_posix()],
                                  cwd=checkout, capture_output=True)
            if blob.returncode == 0 and expected in (
                    digest(blob.stdout), digest(blob.stdout.replace(b'\n', b'\r\n'))):
                cache.add(key)
                return
        raise ValueError('Unrecovered source ' + location)
    source(plan['markdown'], record['files'][MARKDOWN]['sha256'], plan['head'])
    with ZipFile(run / 'handoff' / ZIP) as archive:
        meta = parse_json(archive.read(DATA))
    require(identity(meta) == identity(plan) and meta['sections'] == plan['sections'] and
            len(plan['artifacts']) == len(meta['artifacts']), 'Different retained plan')
    for item, row in zip(meta['artifacts'], plan['artifacts'], strict=True):
        origin = item['origin']
        require(row['source'] == origin['location'] and row['path'] == item['path'] and
                identity(row) == identity(item), 'Different source binding')
        source(row['source'], origin['sha256'], row['head'])


def keeper(runs, name):
    run = inside(runs, name)
    fixed = pair(run)
    check_files(run, fixed['files'])
    # Reopen the full replacement, irrespective of an earlier success receipt.
    verify(run / 'handoff', identity(fixed))
    return fixed


def inventory(checkout, run, keep, retain):
    runs = run.parent
    anchor = keeper(runs, keep)
    protected = {**retain, keep: 'Verified recovery anchor', run.name: 'Current work'}
    items, exceptions, cache = [], {}, set()
    for child in sorted(runs.glob('pr91-*')):
        try:
            path = inside(runs, child.name)
            if not (path / 'handoff').exists() or not any((path / 'handoff').iterdir()):
                continue
            require(path.name not in protected, protected.get(path.name))
            row = pair(path)
            check_files(path, row['files'])
            require((path / 'handoff' / ZIP).stat().st_mtime_ns <
                    (runs / keep / 'handoff' / ZIP).stat().st_mtime_ns, 'Newer delivery')
            recoverable(checkout, path, row, cache)
            items.append(row)
        except (OSError, ValueError, TypeError, KeyError) as exc:
            exceptions[child.name] = str(exc)
    return dict(keeper=anchor, protected=exceptions, eligible=items)


def apply(checkout, run, pin):
    runs = run.parent
    encoded = ordinary_file(run / 'DELIVERIES.json').read_bytes()
    require(digest(encoded) == pin, 'Wrong inventory')
    plan = parse_json(encoded)
    anchor = keeper(runs, plan['keeper']['run'])
    require(plan['keeper'] == anchor, 'Changed recovery anchor')
    removed, cache = [], set()
    # Publish intent only after both files and their source set are verified.
    # ZIP first. A partial pair without this exact durable intent is ineligible.
    for row in plan['eligible']:
        target = inside(runs, row['run'])
        require(target not in (runs / anchor['run'], run) and target.name not in plan['protected']
                and pair(target) == row, 'Protected run or changed receipt')
        intent = run / ('retire-' + target.name + '.json')
        gate = dict(inventory=pin, record=digest(json_bytes(row)))
        resuming = intent.exists()
        if resuming:
            require(parse_json(ordinary_file(intent).read_bytes()) == gate, 'Unbound interruption')
        names = check_files(target, row['files'], resuming)
        if ZIP in names:
            require((target / 'handoff' / ZIP).stat().st_mtime_ns <
                    (runs / anchor['run'] / 'handoff' / ZIP).stat().st_mtime_ns, 'Newer delivery')
            recoverable(checkout, target, row, cache)
        if not resuming:
            write_once(intent, gate)
        for name in (ZIP, MARKDOWN):
            if name in names:
                file = target / 'handoff' / name
                require(file_id(file) == row['files'][name], 'Changed candidate')
                file.unlink()
        require(not any((target / 'handoff').iterdir()), 'Incomplete retirement')
        removed.append(target.name)
    return dict(anchor=anchor['run'], inventory=pin, removed=removed, files=len(removed)*2,
                bytes=sum(v['bytes'] for r in plan['eligible'] for v in r['files'].values()),
                retained=plan['protected'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run', type=Path)
    parser.add_argument('--keep')
    parser.add_argument('--dependencies', type=Path)
    parser.add_argument('--apply-reviewed-sha256')
    args = parser.parse_args()
    repo = Path.cwd().resolve(strict=True)
    target = Path(os.path.abspath(args.run))
    checked_archive(repo, target)
    inside(target.parent, target.name)
    if args.apply_reviewed_sha256:
        output = apply(repo, target, args.apply_reviewed_sha256)
        write_once(target / 'RETIRED.json', output)
        print(len(output['removed']), output['files'], output['bytes'])
    else:
        require(args.keep and args.dependencies, 'Identify the recovery anchor and dependencies first')
        protected = parse_json(ordinary_file(Path(os.path.abspath(args.dependencies))).read_bytes())
        output = inventory(repo, target, args.keep, protected)
        write_once(target / 'DELIVERIES.json', output)
        print(len(output['eligible']), digest(json_bytes(output)))
