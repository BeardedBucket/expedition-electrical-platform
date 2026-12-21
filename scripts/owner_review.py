"""Build and verify a self-contained private owner handoff without extracting its ZIP."""

import argparse
import hashlib
import json
import os
import re
import stat
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import unquote, urlsplit
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile


MARKDOWN, ZIP = 'OWNER_REVIEW.md', 'OWNER_REVIEW.zip'
DATA, MANIFEST = 'REVIEW_DATA.json', 'MANIFEST.json'
ROOT_FILES = {MARKDOWN, DATA, MANIFEST}
SECTIONS = {'results', 'validation', 'holds', 'resume', 'authority'}
HASH = re.compile(r'[0-9a-f]{64}')
GIT_ID = re.compile(r'[0-9a-f]{40}')
# Portable Markdown links use plain inline destinations, with percent encoding for spaces.
LINK = re.compile(r'!?\[[^\]\n]+\]\(([^)\n]+)\)')
MEMBER = re.compile(r'[A-Za-z0-9_][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_][A-Za-z0-9_.-]*)*')
DEVICE = re.compile(r'(?i)(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(body):
    return hashlib.sha256(body).hexdigest()


def json_bytes(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + '\n').encode('utf-8')


def parse_json(body):
    def unique(pairs):
        result = dict(pairs)
        require(len(pairs) == len(result), 'Duplicate JSON key')
        return result

    return json.loads(body, object_pairs_hook=unique)


def ordinary_file(path):
    # Resolve alone would follow junctions. Check the lexical path before using it.
    require(path.is_absolute() and path.resolve(strict=True) == path, f'Redirected file {path}')
    for entry in (path, *path.parents):
        info = entry.lstat()
        require(not entry.is_symlink() and not (
            getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
        ), f'Redirected path {entry}')
    require(path.is_file(), f'Expected ordinary file {path}')
    return path


def filename(name):
    require(isinstance(name, str) and MEMBER.fullmatch(name) and all(
        not p.endswith('.') and not DEVICE.match(p) for p in name.split('/')
    ), f'Unsafe member {name!r}')
    require(name in ROOT_FILES or name.startswith(('evidence/', 'continuation/')),
            f'Unexpected member {name}')
    return name


def pointer(value, token):
    if token == '':
        return value
    require(isinstance(token, str) and token.startswith('/') and not re.search(r'~(?![01])', token),
            f'Invalid JSON Pointer {token!r}')
    for part in token[1:].split('/'):
        key = part.replace('~1', '/').replace('~0', '~')
        if isinstance(value, list):
            require(re.fullmatch(r'0|[1-9][0-9]*', key) and int(key) < len(value),
                    f'Unresolved JSON Pointer {token!r}')
            value = value[int(key)]
        else:
            require(isinstance(value, dict) and key in value, f'Unresolved JSON Pointer {token!r}')
            value = value[key]
    return value


def identity(item):
    require(all(isinstance(item.get(key), str) and GIT_ID.fullmatch(item[key])
                for key in ('head', 'tree')), 'Expected full head and tree')
    return item['head'], item['tree']


def validate_payloads(entries, expected):
    data = parse_json(entries[DATA])
    require(data['version'] == 'owner-review.v2' and identity(data) == expected,
            'Stale review data or unsupported version')
    status = data['status']
    require(status in ('INCOMPLETE', 'COMPLETE') and entries[MARKDOWN].startswith(
        f'# {status}'.encode() + b' '), 'Markdown and review status differ')
    checkpoints = {row['head']: identity(row)[1] for row in data['checkpoints']}
    require(len(checkpoints) == len(data['checkpoints']) and checkpoints.get(expected[0]) == expected[1],
            'Missing or duplicate checkpoint')
    payloads = set(entries) - ROOT_FILES
    require(any(p.startswith('evidence/') for p in payloads) and
            any(p.startswith('continuation/') for p in payloads), 'Both payload namespaces are required')
    artifacts = data['artifacts']
    require(len(artifacts) == len(payloads) and {row['path'] for row in artifacts} == payloads,
            'Incomplete artifact attribution')
    for row in artifacts:
        head, tree = identity(row)
        require(checkpoints.get(head) == tree,
                f'Unattributed artifact {row["path"]}')
        origin = row['origin']
        require(origin['kind'] in ('recovered', 'rerun', 'derived') and origin['location'] and
                type(origin['bytes']) is int and origin['bytes'] >= 0 and HASH.fullmatch(origin['sha256']),
                f'Invalid provenance {row["path"]}')
        if origin['kind'] != 'derived':
            body = entries[row['path']]
            require((len(body), digest(body)) == (origin['bytes'], origin['sha256']),
                    f'Original bytes differ for {row["path"]}')

    anchors = data['sections']
    labels = {row['id'] for row in anchors}
    require(len(labels) == len(anchors) and SECTIONS <= labels, 'Missing or duplicate required section')
    destinations = 0
    pointers = 0
    documents = {}

    def reference(target, anchor=''):
        nonlocal destinations, pointers
        require(target in payloads or target in ROOT_FILES - {MANIFEST}, f'Missing reference {target}')
        destinations += 1
        if target.endswith('.json'):
            if target not in documents:
                documents[target] = parse_json(entries[target])
            pointer(documents[target], anchor)
            pointers += 1
        else:
            require(not anchor, f'JSON Pointer requires a JSON file: {target}')

    for row in anchors:
        require(row['path'] in payloads, f'Section must refer to a payload: {row["id"]}')
        reference(filename(row['path']), row['pointer'])
    # Only this link syntax is used in portable Markdown. Diagnostic strings in raw
    # receipts document historical source locations and convey no navigation links.
    for name, body in entries.items():
        if not name.endswith('.md'):
            continue
        for link in LINK.findall(body.decode('utf-8')):
            require(not any(c.isspace() for c in link), f'Encode spaces in portable link {link}')
            url = urlsplit(link)
            if url.scheme == 'https' and url.netloc:
                continue
            require(not (url.scheme or url.netloc or url.query), f'Nonportable link {link}')
            destination = unquote(url.path)
            require(destination and not destination.startswith('/'), f'Nonportable link {link}')
            parts = name.split('/')[:-1]
            for part in destination.split('/'):
                if part == '..':
                    require(parts, f'Link escapes the ZIP: {link}')
                    parts.pop()
                elif part != '.':
                    require(part, f'Nonportable link {link}')
                    parts.append(part)
            reference(filename('/'.join(parts)), unquote(url.fragment))
    return {'evidence_paths_checked': destinations, 'json_pointers_checked': pointers,
            'attributed_payloads': len(artifacts), 'checkpoints': len(checkpoints), 'status': status}


def receipt(path):
    body = ordinary_file(path).read_bytes()
    return {'path': str(path), 'bytes': len(body), 'sha256': digest(body)}


def verify(folder, expected):
    require(folder.name == 'handoff', 'Expected a handoff directory')
    require({p.name for p in folder.iterdir()} == {MARKDOWN, ZIP}, 'Handoff must contain only the pair')
    markdown, archive = (ordinary_file(folder / name) for name in (MARKDOWN, ZIP))
    with ZipFile(archive, 'r') as packed:
        names = [filename(i.filename) for i in packed.infolist()]
        require(len({n.lower() for n in names}) == len(names) and ROOT_FILES <= set(names),
                'Duplicate or missing ZIP member')
        members = {n.lower() for n in names}
        require(all(not any('/'.join(n.split('/')[:i]) in members
                            for i in range(1, len(n.split('/')))) for n in members),
                'A ZIP file shadows a directory')
        require(all(not stat.S_ISLNK(i.external_attr >> 16) and not i.is_dir()
                    for i in packed.infolist()), 'ZIP contains a directory or symbolic link')
        # Reading each member checks its CRC before validating its declared SHA-256.
        entries = {name: packed.read(name) for name in names}
    require(entries[MARKDOWN] == markdown.read_bytes(), 'Standalone Markdown differs')
    manifest = parse_json(entries[MANIFEST])
    require(manifest['version'] == 'owner-review.manifest.v2' and identity(manifest) == expected,
            'Stale manifest or unsupported version')
    listed = manifest['members']
    require(len(listed) == len(names) - 1 and {r['path'] for r in listed} == set(names) - {MANIFEST},
            'Manifest inventory differs from ZIP')
    for row in listed:
        body = entries[row['path']]
        require((len(body), digest(body)) == (row['bytes'], row['sha256']),
                f'Member size or SHA-256 differs: {row["path"]}')
    return {'head': expected[0], 'tree': expected[1], 'members': len(names),
            'member_hashes_checked': len(listed), 'markdown_identical': True,
            **validate_payloads(entries, expected), 'files': [receipt(markdown), receipt(archive)]}


def build(checkout, run, plan_path):
    require(run.parent == checkout.parent / 'review-archive' / 'runs', 'Expected a distinct private run')
    require(plan_path.parent == run, 'Keep the build plan in the private run')
    subprocess.run(['node', '--input-type=module', '-e',
                    "import {prepareReviewArchiveDirectory as prepare} from './scripts/project-review-archive.mjs';"
                    "await prepare(process.cwd(), process.argv[1]);", str(run)], cwd=checkout, check=True)
    plan = parse_json(ordinary_file(plan_path).read_bytes())
    expected = identity(plan)

    def git(*args):
        return subprocess.check_output(['git', *args], cwd=checkout, text=True).strip()

    require(expected == (git('rev-parse', 'HEAD'), git('rev-parse', 'HEAD^{tree}')),
            'Plan is stale for the checkout')
    for row in plan['checkpoints']:
        head, tree = identity(row)
        require(git('rev-parse', f'{head}^{{tree}}') == tree, f'Checkpoint tree differs: {head}')
        subprocess.run(['git', 'merge-base', '--is-ancestor', head, expected[0]], cwd=checkout, check=True)

    def source(path):
        relative = Path(path)
        require(not relative.anchor and '..' not in relative.parts, f'Nonlocal input {path}')
        return ordinary_file(checkout.parent / relative).read_bytes()

    entries = {MARKDOWN: source(plan['markdown'])}
    artifacts = []
    for row in plan['artifacts']:
        name = filename(row['path'])
        require(name not in ROOT_FILES and name not in entries, f'Duplicate or reserved member {name}')
        body = source(row['source'])
        entries[name] = body
        origin = {'location': row['source'], 'bytes': len(body), 'sha256': digest(body), 'kind': row['kind']}
        if row.get('sha256'):
            require(origin['sha256'] == row['sha256'], f'Pinned input SHA-256 differs: {name}')
        artifacts.append({'path': name, 'head': row['head'], 'tree': row['tree'], 'origin': origin})
    entries[DATA] = json_bytes({k: v for k, v in plan.items() if k not in ('artifacts', 'markdown')} |
                               {'artifacts': artifacts, 'version': 'owner-review.v2'})
    entries[MANIFEST] = json_bytes({'version': 'owner-review.manifest.v2', 'head': expected[0],
                                   'tree': expected[1], 'members': [
                                       {'path': name, 'bytes': len(body), 'sha256': digest(body)}
                                       for name, body in sorted(entries.items())]})
    final = run / 'handoff'
    # Verify before reserving the public pair. The exclusive mkdir and writes
    # protect earlier handoffs. Only this invocation's partial pair is removed.
    with tempfile.TemporaryDirectory(dir=run, prefix='.owner-review-') as workspace:
        staged = Path(workspace) / 'handoff'
        staged.mkdir()
        (staged / MARKDOWN).write_bytes(entries[MARKDOWN])
        with ZipFile(staged / ZIP, 'x', ZIP_DEFLATED) as packed:
            for name, body in sorted(entries.items()):
                packed.writestr(name, body)
        verify(staged, expected)
        final.mkdir()
        written = []
        try:
            for name in (MARKDOWN, ZIP):
                with (final / name).open('xb') as stream:
                    written.append(final / name)
                    stream.write((staged / name).read_bytes())
            return verify(final, expected)
        except Exception:
            for path in written:
                path.unlink()
            final.rmdir()
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    writer = commands.add_parser('build')
    writer.add_argument('run', type=Path)
    writer.add_argument('plan', type=Path)
    reader = commands.add_parser('verify')
    reader.add_argument('folder', type=Path)
    reader.add_argument('--head', required=True)
    reader.add_argument('--tree', required=True)
    args = parser.parse_args()
    try:
        if args.command == 'build':
            result = build(Path.cwd(), Path(os.path.abspath(args.run)), Path(os.path.abspath(args.plan)))
        else:
            result = verify(Path(os.path.abspath(args.folder)), identity({'head': args.head, 'tree': args.tree}))
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError, BadZipFile,
            subprocess.CalledProcessError) as error:
        parser.exit(1, f'Owner handoff verification failed: {error}\n')
    print(json.dumps(result, ensure_ascii=True))


if __name__ == '__main__':
    main()
