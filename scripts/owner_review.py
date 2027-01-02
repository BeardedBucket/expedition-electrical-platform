"""Build and verify a self-contained private owner handoff without extracting its ZIP."""

import argparse
import hashlib
import json
import os
import platform
import re
import stat
import subprocess
import tempfile
from pathlib import Path
from milestone_report import verify_report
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
FREEZE = 'evidence/BLIND_FREEZE.json'
BLIND_SECTIONS = {'automatic', 'review_effort', 'isolated_authority', 'connected_engineering'}
SOURCE_GROUPS = {
    'data': ('data/',),
    'rules': ('data/rules/', 'packages/engineering-core/src/'),
    'schemas': ('data/schemas/', 'scripts/generate-'),
    'extraction': ('packages/ingestion/src/', 'data/ingestion/'),
    'mapping': ('packages/ingestion/src/', 'packages/ingestion-runtime/src/'),
    'prompts': ('.github/prompts/', 'packages/ingestion-runtime/src/source-review-questions.ts',
                'docs/ENGINEERING_INPUT_DEVELOPMENT.md'),
    'configuration': ('package.json', 'package-lock.json', 'tsconfig.json', '.github/workflows/',
                      'apps/', 'packages/', 'data/ingestion/', 'AGENTS.md'),
}
BUILD_ROOTS = (
    'packages/engineering-core/dist', 'packages/ingestion/dist', 'packages/ingestion-runtime/dist',
    'apps/configurator/dist', 'apps/configurator/dist/embed', 'apps/ingestion-admin/dist',
)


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


def verify_blind_qualification(data, entries, expected, reference):
    binding = data.get('blind_qualification')
    if binding is None:
        require(FREEZE not in entries, 'Unbound blind freeze receipt')
        return {}
    require(isinstance(binding, dict) and binding.get('version') == 'blind-qualification.v1',
            'Invalid blind qualification binding')
    stage = binding.get('stage')
    fields = {
        'awaiting_inputs': {'version', 'stage'},
        'first_pass_sealed': {'version', 'stage', 'first_pass'},
        'compared': {'version', 'stage', 'first_pass', 'comparison'},
    }
    require(stage in fields and set(binding) == fields[stage], 'Invalid blind qualification stage')
    require(stage == 'compared' or data['status'] == 'INCOMPLETE',
            'Blind qualification is still pending')
    reference(FREEZE)
    freeze = parse_json(entries[FREEZE])
    require(set(freeze) == {'version', 'head', 'tree', 'signed', 'population', 'inventory',
                            'settings', 'builds_from', 'tools', 'inputs_received',
                            'expected_answers_received'} and
            freeze['version'] == 'blind-freeze.v1' and identity(freeze) == expected and
            freeze['signed'] is True and freeze['inputs_received'] is False and
            freeze['expected_answers_received'] is False, 'Invalid or stale blind freeze')
    population = freeze['population']
    require(set(population) == {'products', 'scenarios'} and
            all(type(n) is int and n > 0 for n in population.values()),
            'Invalid blind population coverage')
    identity(freeze['builds_from'])
    require(bool(freeze['tools']) and all(isinstance(v, str) and v for v in freeze['tools'].values()),
            'Missing frozen toolchain')
    verify_blind_settings(freeze['settings'])
    inventory = freeze['inventory']
    require(set(inventory) == {*SOURCE_GROUPS, 'builds'}, 'Incomplete blind freeze inventory')
    total = 0
    for name, group in inventory.items():
        files = group.get('files')
        require(isinstance(files, list) and files and group.get('sha256') == digest(json_bytes(files)),
                f'Unsealed blind inventory {name}')
        paths = []
        for entry in files:
            path = entry.get('path')
            require(isinstance(path, str) and path and not path.startswith('/') and
                    not any(part in ('', '..', '.') for part in path.split('/')) and
                    '\\' not in path and ':' not in path and
                    isinstance(entry.get('sha256'), str) and HASH.fullmatch(entry['sha256']) and
                    type(entry.get('bytes')) is int and entry['bytes'] >= 0,
                    f'Invalid blind inventory entry {name}')
            paths.append(path)
        require(paths == sorted(set(paths)), f'Duplicate or unsorted blind inventory {name}')
        if name == 'builds':
            require(all(any(path.startswith(root + '/') for path in paths) for root in BUILD_ROOTS),
                    'Incomplete frozen build outputs')
        total += len(files)
    for model in (freeze['settings']['automatic_model'], freeze['settings']['review_model']):
        if model is not None:
            require(any(entry['sha256'] == model['prompt_sha256']
                        for entry in inventory['prompts']['files']),
                    'Configured model prompt is outside the frozen inventory')
    if stage != 'awaiting_inputs':
        first = filename(binding['first_pass'])
        reference(first)
        first_pass = parse_json(entries[first])
        require(set(first_pass) == {'version', 'freeze_sha256', 'population', 'input_manifest',
                                   'input_manifest_sha256',
                                   'expected_answers_seen', 'outputs'} and
                first_pass['version'] == 'blind-first-pass.v1' and
                first_pass['freeze_sha256'] == digest(entries[FREEZE]) and
                first_pass['expected_answers_seen'] is False and
                first_pass['population'] == population and
                HASH.fullmatch(first_pass['input_manifest_sha256']) and
                set(first_pass['outputs']) == BLIND_SECTIONS and
                len(set(first_pass['outputs'].values())) == len(BLIND_SECTIONS),
                'First pass is stale, exposed, or missing distinct outcome evidence')
        inputs = filename(first_pass['input_manifest'])
        reference(inputs)
        require(inputs.startswith('evidence/') and inputs not in (
            FREEZE, first, binding.get('comparison'), *first_pass['outputs'].values(),
        ) and first_pass['input_manifest_sha256'] == digest(entries[inputs]),
                'Missing or changed blind input manifest')
        for output in first_pass['outputs'].values():
            path = filename(output)
            require(path.startswith('evidence/') and path not in (FREEZE, first, binding.get('comparison')),
                    'First-pass outputs must be independent evidence')
            reference(path)
        if stage == 'compared':
            comparison_path = filename(binding['comparison'])
            reference(comparison_path)
            comparison = parse_json(entries[comparison_path])
            require(set(comparison) == {'version', 'first_pass_sha256', 'remaining_blind_holds'} and
                    comparison['version'] == 'blind-comparison.v1' and
                    comparison['first_pass_sha256'] == digest(entries[first]) and
                    type(comparison['remaining_blind_holds']) is int and
                    comparison['remaining_blind_holds'] >= 0 and
                    (data['status'] != 'COMPLETE' or comparison['remaining_blind_holds'] == 0),
                    'Blind comparison is stale or obligations remain')
    return {'blind_stage': stage, 'blind_inventory_entries_checked': total}


def verify_blind_settings(settings):
    require(isinstance(settings, dict) and set(settings) == {
        'version', 'automatic_model', 'review_model', 'acquisition', 'review', 'configuration',
    } and settings['version'] == 'blind-workflow-settings.v1' and
        all(isinstance(settings[key], str) and settings[key].strip()
            for key in ('acquisition', 'review', 'configuration')), 'Invalid frozen workflow settings')
    for key in ('automatic_model', 'review_model'):
        model = settings[key]
        require(model is None or (isinstance(model, dict) and
                set(model) == {'provider', 'identifier', 'prompt_sha256', 'parameters'} and
                isinstance(model['provider'], str) and bool(model['provider'].strip()) and
                isinstance(model['identifier'], str) and bool(model['identifier'].strip()) and
                isinstance(model['prompt_sha256'], str) and HASH.fullmatch(model['prompt_sha256']) and
                isinstance(model['parameters'], dict)), f'Unpinned frozen {key}')


def checked_archive(checkout, run):
    require(run.parent == checkout.parent / 'review-archive' / 'runs', 'Expected a distinct private run')
    subprocess.run(['node', '--input-type=module', '-e',
                    "import {prepareReviewArchiveDirectory as prepare} from './scripts/project-review-archive.mjs';"
                    "await prepare(process.cwd(), process.argv[1]);", str(run)], cwd=checkout, check=True)


def freeze_paths(checkout, paths):
    # Sort the serialized names. Windows Path comparison folds case, while
    # the portable verifier must order the same POSIX names on every OS.
    return sorted({path.relative_to(checkout).as_posix() for path in paths})


def record_blind_freeze(checkout, run, settings_path, products, scenarios, built_head):
    checked_archive(checkout, run)
    require(settings_path.parent == run, 'Keep the frozen workflow settings in the private run')
    require(products > 0 and scenarios > 0, 'Invalid blind population coverage')
    settings = parse_json(ordinary_file(settings_path).read_bytes())
    verify_blind_settings(settings)

    def read_git(*args):
        return subprocess.check_output(['git', *args], cwd=checkout)

    def git(*args):
        return read_git(*args).decode('utf-8').strip()

    require(not read_git('status', '--porcelain=v1', '--untracked-files=all'),
            'The freeze requires a clean checkout')
    head, tree = git('rev-parse', 'HEAD'), git('rev-parse', 'HEAD^{tree}')
    built_head = built_head or head
    require(GIT_ID.fullmatch(built_head), 'Expected the full build head')
    subprocess.run(['git', 'verify-commit', head], cwd=checkout, check=True)
    subprocess.run(['git', 'merge-base', '--is-ancestor', built_head, head], cwd=checkout, check=True)
    if built_head != head:
        subprocess.run(['git', 'verify-commit', built_head], cwd=checkout, check=True)
        # A verified documentation-only checkpoint can carry forward the same
        # runtime build bytes. Keep the actual producing head in the receipt.
        changed = read_git('diff', '--name-only', '-z', built_head, head).decode('utf-8').split('\0')
        require(all(not name or name.endswith('.md') or name in {
            'scripts/owner_review.py', 'scripts/test_owner_review.py',
        } for name in changed), 'The frozen runtime inputs differ from the recorded build head')

    def matches(name, prefixes):
        return any(name.startswith(prefix) if prefix.endswith(('/', '-')) else name == prefix
                   for prefix in prefixes)

    tracked = read_git('ls-files', '-z').decode('utf-8').split('\0')
    # Hash the actual working bytes, including any Windows checkout line endings.
    # The signed tree pins the repository representation independently.
    cached = {}

    def group(paths):
        rows = []
        for name in freeze_paths(checkout, paths):
            if name not in cached:
                cached[name] = receipt(checkout / name)
            rows.append({**cached[name], 'path': name})
        require(rows, 'A frozen input group has no files')
        return {'files': rows, 'sha256': digest(json_bytes(rows))}

    inventories = {name: group(checkout / path for path in tracked if matches(path, prefixes))
                   for name, prefixes in SOURCE_GROUPS.items()}
    for model in (settings['automatic_model'], settings['review_model']):
        if model is not None:
            require(any(row['sha256'] == model['prompt_sha256'] for row in inventories['prompts']['files']),
                    'Configured model prompt is outside the frozen inventory')
    require((checkout / 'apps/configurator/dist/index.html').is_file(),
            'The standalone build is missing its entry point')
    builds = []
    for root in BUILD_ROOTS:
        outputs = [path for path in (checkout / root).rglob('*') if path.is_file()]
        require(outputs, f'Missing build outputs for {root}')
        builds.extend(outputs)
    inventories['builds'] = group(builds)
    frozen = {
        'version': 'blind-freeze.v1', 'head': head, 'tree': tree, 'signed': True,
        'population': {'products': products, 'scenarios': scenarios},
        'inventory': inventories, 'settings': settings,
        'builds_from': {'head': built_head, 'tree': git('rev-parse', f'{built_head}^{{tree}}')},
        'tools': {'node': subprocess.check_output(['node', '--version'], cwd=checkout, text=True).strip(),
                  'python': platform.python_version(), 'platform': platform.platform()},
        'inputs_received': False, 'expected_answers_received': False,
    }
    require(head == git('rev-parse', 'HEAD') and not read_git('status', '--porcelain=v1', '--untracked-files=all'),
            'Checkout changed during the freeze')
    encoded = json_bytes(frozen)
    verify_blind_qualification(
        {'blind_qualification': {'version': 'blind-qualification.v1', 'stage': 'awaiting_inputs'},
         'status': 'INCOMPLETE'},
        {FREEZE: encoded}, (head, tree), lambda _path: None,
    )
    record = run / Path(FREEZE).name
    with record.open('xb') as stream:
        stream.write(encoded)
    return {**receipt(record), 'head': head, 'tree': tree, 'population': frozen['population'],
            'inventory': {key: {'files': len(v['files']), 'sha256': v['sha256']} for key, v in inventories.items()}}


def validate_payloads(entries, expected, direct=None):
    data = parse_json(entries[DATA])
    require(data['version'] in ('owner-review.v2', 'owner-review.v3') and identity(data) == expected,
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
    milestone = verify_report(data, entries, parse_json, reference)
    blind = verify_blind_qualification(data, entries, expected, reference)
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
            target = filename('/'.join(parts))
            if direct is not None:
                direct.add(target)
            reference(target, unquote(url.fragment))
    return {'evidence_paths_checked': destinations, 'json_pointers_checked': pointers,
            'attributed_payloads': len(artifacts), 'checkpoints': len(checkpoints), 'status': status,
            **milestone, **blind}


def receipt(path):
    body = ordinary_file(path).read_bytes()
    return {'path': str(path), 'bytes': len(body), 'sha256': digest(body)}


def compact(entries, expected):
    """Keep navigable files physical. All other logical members can share exact bytes."""
    pinned = set(ROOT_FILES)
    validate_payloads(entries, expected, pinned)
    pinned.update(n for n in entries if n.endswith('.md') or n.startswith('evidence/readers/'))
    by_content, rows, stored = {}, [], {}
    # Pick a readable canonical name, preferring directly linked members.
    for name in sorted(entries, key=lambda s: (s not in pinned, s)):
        body = entries[name]
        key = digest(body)
        row = dict(path=name, bytes=len(body), sha256=key)
        target = by_content.setdefault(key, name)
        if name in pinned or name == target or stored[target] != body:
            stored[name] = body
        else:
            row['stored_as'] = target
        rows.append(row)
    stored[MANIFEST] = json_bytes(dict(version='owner-review.manifest.v3', head=expected[0],
                                      tree=expected[1], members=sorted(rows, key=lambda r: r['path'])))
    return stored


def logical_members(entries, manifest, expected):
    """Resolve one hop inside this ZIP only, including conventional v2 archives."""
    version = manifest['version']
    require(version in ('owner-review.manifest.v2', 'owner-review.manifest.v3') and
            identity(manifest) == expected, 'Stale manifest or unsupported version')
    listed = manifest['members']
    names = [filename(row['path']) for row in listed]
    paths = {name.lower() for name in names}
    require(len(paths) == len(names) and MANIFEST not in names and
            not any('/'.join(n.split('/')[:i]) in paths for n in paths
                    for i in range(1, len(n.split('/')))), 'Duplicate or shadowed logical member')
    physical = {r['path'] for r in listed if 'stored_as' not in r}
    require(physical == set(entries) - {MANIFEST}, 'Manifest inventory differs from ZIP')
    logical = {}
    for row in listed:
        name = row['path']
        target = row.get('stored_as', name)
        require(target in physical and ('stored_as' not in row or (
            version == 'owner-review.manifest.v3' and name != target and
            name not in ROOT_FILES and not name.startswith('evidence/readers/') and
            not name.endswith('.md'))), 'Invalid content reference')
        body = entries[target]
        require(type(row['bytes']) is int and (len(body), digest(body)) == (row['bytes'], row['sha256']),
                f'Member size or SHA-256 differs: {name}')
        logical[name] = body
    return logical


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
    logical = logical_members(entries, manifest, expected)
    direct = set()
    checks = validate_payloads(logical, expected, direct)
    require(direct <= entries.keys(), 'Markdown link needs a physical member')
    return {'head': expected[0], 'tree': expected[1], 'members': len(names),
            'logical_members': len(logical) + 1, 'content_references': len(logical) + 1 - len(names),
            'member_hashes_checked': len(logical), 'markdown_identical': True,
            **checks, 'files': [receipt(markdown), receipt(archive)]}


def read_transfer(path, expected):
    """Recipient check. Its only data dependency is the one supplied ZIP."""
    archive = ordinary_file(path)
    portable = receipt(archive)
    require(archive.name.endswith('-'+expected[0][:8]+'-'+portable['sha256'][:12]+'.zip'),
            'Stale or renamed transfer')
    # Use fixed destinations only, with no extraction of member paths.
    with tempfile.TemporaryDirectory() as workspace:
        isolated = Path(workspace).resolve() / 'handoff'
        isolated.mkdir()
        copy = isolated / ZIP
        with copy.open('xb') as out:
            out.write(archive.read_bytes())
        require(receipt(copy)['sha256'] == portable['sha256'], 'Changed transfer during readback')
        with ZipFile(copy) as packed, (isolated / MARKDOWN).open('xb') as note:
            note.write(packed.read(MARKDOWN))
        audit = verify(isolated, expected)
        del audit['files']
    return dict(transfer=portable, standalone=audit)


def deliver(checkout, run, expected, label):
    """Keep one recipient copy outside the immutable internal pair."""
    checked_archive(checkout, run)
    require(re.fullmatch(r'PR[1-9][0-9]*-[0-9]{8}-[A-Za-z][A-Za-z0-9-]{1,55}',label),
            'Use PRnumber-YYYYMMDD-description')
    audit = verify(run / 'handoff', expected)
    item = audit['files'][1]
    target = run / (label+'-'+expected[0][:8]+'-'+item['sha256'][:12]+'.zip')
    # Never replace a predecessor or silently reuse a partial delivery.
    with target.open('xb') as out:
        out.write(ordinary_file(run / 'handoff' / ZIP).read_bytes())
    result = read_transfer(target, expected)
    require(result['transfer']['sha256'] == item['sha256'] and
            result['standalone'] == {k:v for k,v in audit.items() if k != 'files'},
            'Different standalone result')
    return dict(result, pair=audit['files'])


def build(checkout, run, plan_path):
    checked_archive(checkout, run)
    require(plan_path.parent == run, 'Keep the build plan in the private run')
    plan = parse_json(ordinary_file(plan_path).read_bytes())
    require(plan['status'] != 'COMPLETE' or
            plan.get('blind_qualification', {}).get('stage') == 'compared',
            'Complete handoffs require compared blind qualification')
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
                               {'artifacts': artifacts, 'version': 'owner-review.v3'})
    entries = compact(entries, expected)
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
    for name in ('deliver','read-transfer'):
        action = commands.add_parser(name)
        action.add_argument('path',type=Path)
        action.add_argument('--head',required=True)
        action.add_argument('--tree',required=True)
        if name == 'deliver':
            action.add_argument('--label',required=True)
    freezer = commands.add_parser('freeze')
    freezer.add_argument('run', type=Path)
    freezer.add_argument('settings', type=Path)
    freezer.add_argument('--products', type=int, required=True)
    freezer.add_argument('--scenarios', type=int, required=True)
    freezer.add_argument('--built-head')
    args = parser.parse_args()
    try:
        if args.command == 'build':
            result = build(Path.cwd(), Path(os.path.abspath(args.run)), Path(os.path.abspath(args.plan)))
        elif args.command in ('deliver','read-transfer'):
            path = Path(os.path.abspath(args.path))
            expected = identity({'head':args.head,'tree':args.tree})
            result = (deliver(Path.cwd(), path, expected, args.label)
                      if args.command == 'deliver' else read_transfer(path, expected))
        elif args.command == 'freeze':
            result = record_blind_freeze(
                Path.cwd(), Path(os.path.abspath(args.run)), Path(os.path.abspath(args.settings)),
                args.products, args.scenarios, args.built_head,
            )
        else:
            result = verify(Path(os.path.abspath(args.folder)), identity({'head': args.head, 'tree': args.tree}))
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError, BadZipFile,
            subprocess.CalledProcessError) as error:
        parser.exit(1, f'Owner handoff verification failed: {error}\n')
    print(json.dumps(result, ensure_ascii=True))


if __name__ == '__main__':
    main()
