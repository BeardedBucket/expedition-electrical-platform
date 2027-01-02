"""Local, append-only publication research. Run from the consolidated checkout."""
import argparse
from collections import Counter
from functools import lru_cache
from io import BytesIO
import json
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile, ZipInfo

from owner_review import digest, json_bytes, ordinary_file, parse_json, require
from reference_regions import display_image, screen_regions
from observation_contract import observer_instructions
from reference_inventory import shared_premises, REASONS, REASON_FILE
from reference_inventory import (DECISION_CONTRACT, ISSUES, SAMPLING, assessment, compact, decisions, fields,
                                 hash_of, measure, reconcile, text, validate_challenge,
                                 meaning, technical, slot, descriptor,
                                 validate_original)

HERE = Path(__file__).resolve().parent
READER = HERE / 'reference_reader.md'
ACTIVE_READER = observer_instructions('research').encode('utf8')
RUBRIC = HERE.parent / 'docs/REFERENCE_SCORING.md'
VIEW = HERE / 'reference_queue.html'


def read(path):
    return ordinary_file(path).read_bytes()


def put(path, content):
    with path.open('xb') as handle:
        handle.write(content)
    require(read(path) == content, 'Failed exact readback')


def write_json(path, value):
    put(path, json_bytes(value))


def get(path):
    return parse_json(read(path))


def pack(identity, original):
    # Stable neutral names, timestamps and no provenance sidecars or hidden extras.
    fields(identity, 'manufacturer model part')
    require(text(identity['manufacturer']) and text(identity['model']) and
            (identity['part'] is None or text(identity['part'])) and
            original.startswith(b'%PDF-'), 'Invalid original or identity')
    stream = BytesIO()
    with ZipFile(stream, 'w') as z:
        for label, data in [('identity.json', json_bytes(identity)),
                            ('publication.pdf', original), ('instructions.md', ACTIVE_READER)]:
            z.writestr(ZipInfo(label), data)
    return stream.getvalue()


def validate_plan(proposal):
    scope = proposal['scope']
    require(digest(compact(scope)) == proposal['digest'] and
            all(digest(compact(row['manifest'])) == row['hash'] for row in scope['plans']),
            'Changed schedule or individual plan')
    return scope


def verify_material(source, manifest, wire):
    ref = manifest['binding']
    require(ref['media'] == 'application/pdf' and ref['bytes'] == len(source) and
            ref['digest'] == 'sha256:' + digest(source), 'Changed manufacturer bytes')
    require(len(wire) == manifest['wire_bytes'] and digest(wire) ==
            manifest['quote']['payload_sha256'], 'Changed request')
    import base64
    identity, attachment = parse_json(wire)['input'][0]['content']
    require(parse_json(identity['text']) == ref['identity'] and attachment['type'] == 'input_file'
            and attachment['file_data'] == 'data:application/pdf;base64,' +
            base64.b64encode(source).decode(), 'Request mismatch')


def protocol():
    # Bind the behavior as well as its prose. No v1 result or draft can
    # silently resume against a new normalization, sampling or UI contract.
    return {p.name: digest(read(p)) for p in
            (RUBRIC, READER, VIEW, REASON_FILE, HERE/'reference_regions.py', HERE/'reference-page.mjs', HERE/'reference_inventory.py', HERE/'reference_study.py', HERE/'reference_service.py',
             HERE.parent/'packages/ingestion-runtime/src/reference-plan.ts',
             HERE.parent/'packages/ingestion-runtime/src/reference-compact.ts',
             HERE.parent/'packages/ingestion-runtime/src/reference-observations.ts',
             HERE.parent/'packages/ingestion/src/observation-contract.ts',
             HERE.parent/'data/ingestion/observation-contract.json',
             HERE/'observation_contract.py',
             HERE.parent/'packages/ingestion-runtime/src/reference-capacity.ts',
             HERE.parent/'packages/ingestion-runtime/src/reference-release.ts',
             HERE.parent/'apps/ingestion-admin/src/study-terms.ts',
             HERE.parent/'packages/ingestion-runtime/src/reference-execution.ts',
             HERE.parent/'packages/ingestion-runtime/src/openai-interpretation.ts',
             HERE.parent/'packages/ingestion-runtime/src/interpretation-provider.ts',
             HERE.parent/'apps/ingestion-admin/server/research.ts',
             HERE.parent/'apps/ingestion-admin/server/api.ts',
             HERE.parent/'apps/ingestion-admin/server/ingestion-research.ts',
             HERE.parent/'packages/ingestion-runtime/src/reference-coordinator.ts',
             HERE.parent/'packages/ingestion-runtime/src/reference-policy.ts',
             HERE.parent/'packages/ingestion-runtime/src/benchmark-policy.ts',
             HERE.parent/'packages/ingestion-runtime/src/reference-count.ts',
             HERE.parent/'packages/ingestion-runtime/src/incremental-budget.ts',
             HERE.parent/'packages/ingestion-runtime/src/workload-control.ts',
             HERE.parent/'packages/ingestion-runtime/src/accounting.ts',
             HERE.parent/'packages/ingestion-runtime/src/accounting-journal.ts',
             HERE.parent/'packages/ingestion-runtime/windows/Invoke-IngestionResponses.ps1',
             HERE.parent/'apps/ingestion-admin/server/host.ts',
             HERE.parent/'apps/ingestion-admin/src/main.tsx',
             HERE.parent/'apps/ingestion-admin/src/StudyAdministration.tsx',
             HERE.parent/'apps/ingestion-admin/src/study-admin.css',
             HERE.parent/'apps/ingestion-admin/src/ReferenceStudies.tsx')}


def initialize(root, parent, schedule, selected):
    # A supplied, previously authenticated proposal digest is required. File names
    # in the prior manifest are never used to choose an output or a reader prompt.
    proposed = get(parent / 'PROPOSED.json')
    scope = validate_plan(proposed)
    require(proposed['digest'] == schedule, 'Unexpected parent')
    items = {}
    for number, path in selected:
        require(1 <= number <= len(scope['plans']), 'Plan not found')
        key = str(number)
        row = scope['plans'][number-1]
        manifest = row['manifest']
        source = read(path)
        verify_material(source, manifest, read(parent / (key + '-request.json')))
        identity = manifest['binding']['identity']
        pages = len(manifest['pages'])
        require(pages and key not in items and digest(source) not in {
                v['sha256'] for v in items.values()}, 'Duplicate or empty publication')
        body = pack(identity, source)
        put(root / (key + '.zip'), body)
        items[key] = dict(identity=identity, pages=pages, sha256=digest(source),
                          package=digest(body), plan=row['hash'])
    require(items, 'Empty study')
    study = dict(version='reference.v13', implementation=protocol(), prior=schedule, sampling=SAMPLING,
                 protocol=digest(read(RUBRIC)), instructions=digest(ACTIVE_READER), items=items)
    write_json(root / 'study.json', study)
    return hash_of(study)


def reopen(root, expected):
    study = get(root / 'study.json')
    require(study.get('version') == 'reference.v13' and study.get('implementation') == protocol()
            and expected == hash_of(study) and study['protocol'] == digest(read(RUBRIC))
            and study['sampling'] == SAMPLING and study['instructions'] == digest(ACTIVE_READER),
            'Stale study or changed sampling')
    sources = {}
    for key, item in study['items'].items():
        require(key.isdigit(), 'Invalid publication number')
        raw = read(root / (key + '.zip'))
        require(digest(raw) == item['package'], 'Package changed')
        with ZipFile(BytesIO(raw)) as z:
            sources[key] = z.read('publication.pdf')
        require(raw == pack(item['identity'], sources[key]) and
                digest(sources[key]) == item['sha256'], 'Contaminated package')
    return study, sources


def receipt(root, study, key, side, prior=None, supplied=None, persist=put):
    binding = study['items'][key]
    require(side in ('A', 'B', 'C'), 'Unknown reader stage')
    slot = key + '-' + side
    if supplied:
        raw, meta = supplied
    else:
        raw = read(root / (slot + '.raw'))
        meta = get(root / (slot + '.json'))
    fields(meta, 'session package raw environment effort attestation')
    require(text(meta['session']) and text(meta['environment']) and
            meta['raw'] == digest(raw) and meta['package'] == binding['package'], 'Wrong receipt')
    measure(meta['effort'])
    doc = parse_json(raw)
    if side == 'C':
        require(prior and meta['session'] == prior['B']['meta']['session'] and
                meta['attestation'] == 'challenged_after_seals', 'Wrong challenge session')
        validate_challenge(doc, hash_of(prior), binding['pages'])
    else:
        require(meta['attestation'] == 'isolated_all_pages_rendered', 'Exposed or incomplete reader')
        validate_original(doc, binding['pages'])
    seal = hash_of([hash_of(study), key, side, meta, hash_of(prior) if prior else None])
    if supplied:
        # Preserve the original answer, including whitespace. A partial write
        # without its matching final marker never counts as a sealed result.
        persist(root / (slot + '.raw'), raw)
        persist(root / (slot + '.json'), json_bytes(meta))
        persist(root / (slot + '.seal'), json_bytes(seal))
    require(get(root / (slot + '.seal')) == seal, 'Stale reader receipt')
    return dict(meta=meta, seal=seal, inventory=doc)


def first_pair(root, study, key):
    pair = {s: receipt(root, study, key, s) for s in ('A', 'B')}
    require(pair['A']['meta']['session'] != pair['B']['meta']['session'], 'Shared context')
    return pair


def coverage(study, pairs):
    """A local custody screen before any inventories cross contexts.

    Count unique readings so repeats cannot conceal a sparse inventory.
    A page can legitimately contain no relevant evidence. Absences and
    disjoint support trigger a coordinator check, never invented findings.
    """
    sessions = {p['meta']['session'] for pair in pairs.values() for p in pair.values()}
    require(len(sessions) == 2*len(pairs), 'Reused context')
    report = dict(study=hash_of(study), pairs={}, concerns=[])
    require(set(pairs)==set(study['items']), 'Missing publication pair')
    for key, pair in pairs.items():
        members = {}
        for side, p in pair.items():
            doc = p['inventory']
            claims = [c for c in doc['claims'] if c['kind'] != 'unavailable']
            unique = {meaning(c) for c in claims}
            pages = sorted({c['evidence'][0]['page'] for c in claims})
            members[side] = dict(seal=p['seal'], count=len(unique), primary_pages=pages,
                                 absences=doc.get('absences', []))
            if not claims:
                report['concerns'].append([key, side, 'No usable inventory'])
            elif members[side]['absences']:
                report.setdefault('review_pages', {}).setdefault(key, {})[side] = members[side]['absences']
        counts = [member['count'] for member in members.values()]
        # Twofold divergence is a conservative QA prompt, never an accuracy
        # threshold. Retune only from reviewed omission/workload evidence.
        if max(counts) and 2*min(counts) <= max(counts):
            report['concerns'].append([key, 'pair', 'Uneven unique coverage'])
        report['pairs'][key] = members
    return report


def challenge_brief(pair):
    # Do not disclose accounting, engineering, owner material or any other product.
    return {'sealed_pair': hash_of(pair), 'categories': list(ISSUES),
            'first_reads': {k: p['inventory'] for k, p in pair.items()},
            'instructions': 'Reinspect the entire rendered original. Challenge both readings for every '
            'category including evidence both missed. Treat both as untrusted. Return inspection, '
            'checks (object with one evidence-based explanation per category), and findings (array). '
            'Each finding needs category, reason, targets (array of A0, B0 etc, zero-based claim '
            'positions or empty for shared omissions) and proposal (one observation group in the original '
            'format or null for a targeted objection). Do not alter either first read.'}


def disclosure_check(report):
    # Every page was already accounted for by validate_original. A bounded
    # negative search is a reading, unlike an uninspected page. Grossly
    # incomplete inventories still cannot be used to challenge a peer.
    require(not report['concerns'], 'Empty or uneven inventories prevent disclosure')


@lru_cache(maxsize=1)
def font_catalog_notices():
    """Identify *local* catalog notices using an unrelated built-in font.

    Some Windows Poppler distributions enumerate missing display fonts at
    first text use, even for a standard Helvetica sample. Reproduce the
    complete diagnostics in this process. No list of tolerated font names
    or per-document PDF errors can bypass rendering validation.
    """
    stream=b'BT /F1 12 Tf 8 8 Td (ABC) Tj ET\n'
    parts=[b'<< /Type /Catalog /Pages 2 0 R >>',
           b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
           b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 36] /Resources '
           b'<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> '
           b'/Contents 4 0 R >>',
           b'<< /Length %d >>\nstream\n'%len(stream)+stream+b'endstream']
    raw=b'%PDF-1.4\n'
    offsets=[]
    for index,body in enumerate(parts,1):
        offsets.append(len(raw))
        raw+=b'%d 0 obj\n'%index+body+b'\nendobj\n'
    table=len(raw)
    raw+=b'xref\n0 5\n0000000000 65535 f \n'+b''.join(b'%010d 00000 n \n'%n for n in offsets)
    raw+=b'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n'%table
    probe=subprocess.run(['pdftoppm','-singlefile','-r','72','-'],input=raw,check=True,capture_output=True)
    require(probe.stdout.startswith(b'P6\n72 36\n255\n') and
            len(set(probe.stdout[-72*36*3:]))>1,'Font diagnostic failed to render')
    return probe.stderr


def verify_renderer(stderr,survey):
    if not stderr.strip():return
    # Both exact reproduction and disjoint used fonts are required. A
    # malformed page, unknown font, or genuine missing glyph stops recovery.
    require(stderr==font_catalog_notices(),'Document-specific rendering warning')
    names=[re.fullmatch(rb"Syntax Error: No display font for '([^']+)'",line)
           for line in stderr.splitlines()]
    require(all(names) and survey and survey.get('fonts') and all(survey['fonts']),
            'Unresolved display font. Check the local renderer.')
    def family(name):
        return re.sub('[^a-z0-9]','',name.split('+')[-1].casefold())
    require(not any(family(font).startswith(family(match[1].decode('ascii')))
                    for match in names for font in survey['fonts']),
            'Missing display font used in this publication')


def inspect_absence(source, page, pages):
    # Compare a full review-scale raster with a second decoder. For example,
    # white-on-white text, annotations or clipped drawings still need review.
    # Explicit page accounting from both readers is independently required.
    scan = subprocess.run(['pdftoppm','-f',str(page),'-l',str(page),'-singlefile',
                           '-r','144','-gray','-'], input=source, capture_output=True, check=True)
    marker, size, scale, data = scan.stdout.split(b'\n', 3)
    width, height = map(int, size.split())
    if scan.stderr:
        verify_renderer(scan.stderr,source_survey(source,pages,fonts_only=True))
    require(marker == b'P5' and scale == b'255' and
            width > 0 and height > 0 and len(data) == width*height, 'Incomplete review image')
    proof = dict(page=page, raster=digest(scan.stdout), empty=False)
    if data.count(255) != len(data):
        return proof
    # Decoder uncertainty can only add a review item. The original and any
    # visible marks are still subject to the ordinary rendering integrity checks.
    try:
        parsed = subprocess.run(['node', str(HERE/'reference-page.mjs'), str(page)],
                                input=source, capture_output=True, check=True)
        info = parse_json(parsed.stdout)
        fields(info, 'version pages page operations items annotations emptyScan setupOnly')
        proof.update(structure=info, empty=not parsed.stderr and info['page']==page and
                     info['pages']==pages and (info['setupOnly'] is True or info['emptyScan'] is True) and
                     info['items']==info['annotations']==0)
    except (OSError, subprocess.CalledProcessError, ValueError):
        proof.update(uncertain=True)
    return proof


def absence_questions(pair, inspect):
    """One post-run question per page, never a silent finding or an extra fact."""
    pages = {}
    for side, record in pair.items():
        for item in record['inventory'].get('absences', []):
            pages.setdefault(item['page'], {}).setdefault(side, []).append(item)
    questions, audits = {}, {}
    for page, reports in sorted(pages.items()):
        cited = any(e['page']==page for record in pair.values()
                    for claim in record['inventory']['claims'] for e in claim['evidence'])
        audit = inspect(page)
        omitted = set(reports)=={'A','B'} and not cited and audit['empty']
        audits[str(page)] = dict(check=audit, reports=reports, cited=cited, no_marks=omitted)
        if not omitted:
            key = f'p{page}-scope'
            questions[key] = dict(id=key, claim=None, page=page, absences=reports,
                                  box=[0,0,1,1], page_question=True,
                                  reasons=['Readers disagree about this page' if cited else
                                           'Check whether this page changes a specification'])
    return questions, audits


def compile_queue(root, study, *, cached_checks=None):
    rows, metrics, lineage, effort = {}, {}, {}, {}
    sessions = set()
    for key, binding in study['items'].items():
        pair = first_pair(root, study, key)
        for item in pair.values():
            session = item['meta']['session']
            require(session not in sessions, 'Reused reader context')
            sessions.add(session)
        challenge = receipt(root, study, key, 'C', pair)
        def inspect(page):
            if cached_checks is not None:
                # The service reopens the sealed source and every rendered
                # member on draft edits. Repeat the independent absence
                # render at closure, not after every keystroke.
                return cached_checks[key]['page_checks'][str(page)]['check']
            with ZipFile(BytesIO(read(root/(key+'.zip')))) as archive_file:
                source = archive_file.read('publication.pdf')
            require(digest(source)==binding['sha256'], 'Substituted review source')
            return inspect_absence(source, page, binding['pages'])
        questions, audits = absence_questions(pair, inspect)
        group = reconcile(binding, pair['A']['inventory'], pair['B']['inventory'], challenge['inventory'],
                          inspected_pages={int(p) for p in audits})
        group['rows'].update(questions)
        group['metrics']['workload']['required'] += len(questions)
        group['metrics']['page_checks'] = audits
        receipts = dict(pair, C=challenge)
        lineage[key] = {k: v['seal'] for k, v in receipts.items()}
        effort[key] = {k: v['meta']['effort'] for k, v in receipts.items()}
        metrics[key] = dict(group['metrics'], checks=challenge['inventory']['checks'],
                            absence={s: p['inventory'].get('absences', []) for s,p in pair.items()})
        for uid, row in group['rows'].items():
            rows[key + '-' + uid] = dict(row, publication=key, binding=binding)
    return dict(study=hash_of(study), rows=shared_premises(rows), reasons=REASONS, publications=study['items'], diagnostics=metrics, lineage=lineage,
                reference_effort=effort, decision_contract=DECISION_CONTRACT)


def adjudicated(queue, review):
    result = decisions(queue, review)
    rejected = {k: row for k, row in result.items() if row['status'] == 'rejected'}
    excluded = {(r['source'], meaning(r['value'])) for r in rejected.values() if r['value']}
    retained = {}
    for k, row in result.items():
        if row['status'] not in ('human_confirmed', 'independently_corroborated'):
            continue
        # A correction to a different row must not silently revive a rejected
        # technical assertion from this publication. Reconcile the two choices.
        require((row['source'], meaning(row['value'])) not in excluded,
                'The same assertion is both confirmed and rejected')
        # An edited row that converges on a second assertion is one result.
        # Both adjudications and their raw provenance remain separately auditable.
        uid = hash_of([row['source'], meaning(row['value'])])
        if uid not in retained:
            retained[uid] = dict(row, origins=[])
        retained[uid]['technical'] = technical(row['value'])
        retained[uid]['origins'].append(k)
        if row['status'] == 'human_confirmed':
            retained[uid].update(row)
    # Two different limits with identical ownership and operating scope cannot
    # both be unqualified ground truth. The owner can distinguish the scope
    # from the original, or hold one or both readings for clarification.
    slots = {}
    for entry in retained.values():
        row = entry['value']
        if row['kind'] not in ('rating', 'restriction'):
            continue
        identity = (entry['source'], slot(row))
        require(slots.setdefault(identity, meaning(row)) == meaning(row),
                'Competing values require distinct evidence-backed scope or a hold')
    strata = Counter(x['status'] for x in retained.values())
    outcomes = Counter()
    losses = {}
    # Never award the first readers points for an owner's correction or a
    # challenge. Score each sealed meaning once against each final stratum.
    def eligible(row):
        # Keep failed evidence in the quality record, without awarding a
        # reader a match or a recovered restriction on a missing passage.
        invalid={e.get('reader') for e in row.get('quality_holds',[])}
        return [(k,c) for k,c in row.get('readings',{}).items() if k not in invalid]
    by_source = {}
    for original in queue['rows'].values():
        bucket = by_source.setdefault(original['binding']['sha256'], {})
        for name, value in eligible(original):
            bucket.setdefault(meaning(value), set()).add(name[0])
    baseline = {}
    for uid, entry in retained.items():
        supported = by_source[entry['source']].get(meaning(entry['value']), set())
        baseline[uid] = dict(stratum=entry['status'], first=[s for s in 'AB' if s in supported],
                             on_challenge='C' in supported)
        if entry['status'] != 'human_confirmed':
            continue
        row = entry['value']
        peers = [candidate for candidate in queue['rows'].values()
                 if candidate['claim'] and candidate['binding']['sha256'] == entry['source']]
        # Compare the restriction text independently of quantity errors. A
        # transposition with the right warning is not a lost warning. Preserve
        # literal mismatches for inspection rather than claiming semantic recall.
        losses[uid] = {}
        for side in ('A', 'B'):
            seen = [c for candidate in peers for name,c in eligible(candidate)
                    if name.startswith(side) and c['subject'] == row['subject']
                    and descriptor(c['concept']) == descriptor(row['concept'])
                    and technical(c)['scope'] == technical(row)['scope']
                    and sorted(c['conditions']) == sorted(row['conditions'])]
            losses[uid][side] = sorted(set(row['restrictions']) -
                                        {v for c in seen for v in c['restrictions']})
        supported_by = {name[0] for candidate in peers for name,c in eligible(candidate)
                        if meaning(c) == meaning(row)}
        if supported_by == {'C'}:
            outcomes['confirmed_shared_omissions'] += 1
        if any(losses[uid].values()):
            outcomes['restriction_followups'] += 1
    final = dict(study=queue['study'], queue=hash_of(queue), owner=hash_of(review),
                 challenge_outcomes=dict(outcomes), restriction_comparison=losses, first_read_matches=baseline,
                 research_only=True, decisions=result, assertions=retained, denominators=dict(strata),
                 unresolved=[k for k,v in result.items() if v['status'] == 'unresolved' or v.get('remaining')])
    if 'decision_contract' in queue:
        final.update(rejected=list(rejected), decision_contract=queue['decision_contract'])
    if queue.get('surveys') and queue.get('decision_contract')==DECISION_CONTRACT:
        # A successful workflow can still have a very incomplete reference.
        # Keep independent accounting, including all automatically excluded
        # rows, without creating new facts or claiming operator time.
        final['coverage']={}
        for key,stats in queue['diagnostics'].items():
            audit=stats['region_audit']
            semantic=audit['semantic']
            local={k:r for k,r in queue['rows'].items() if r['publication']==key}
            final['coverage'][key]=dict(
                pages=dict(Counter(semantic['page_status'].values())),
                bands=dict(Counter(audit['bands'].values())),
                statuses=dict(Counter(result[k]['status'] for k in local)),
                reviewed_rows=sum(k in review['actions'] for k in local),
                failed_readings=sum(len({h['reader'] for h in row.get('quality_holds',[]) if 'reader' in h})
                                    for row in local.values()),
                unclaimed_sites=len(semantic['unclaimed']),
                inaccessible=semantic['inaccessible'],semantic_completeness=None,
                unique_assertions=sum(value['source']==queue['publications'][key]['sha256']
                                      for value in retained.values()))
    return final


def source_survey(source, count, *, fonts_only=False):
    # Early renderer checks may request font metadata alone. The text survey
    # is independent QA and must never be sent to the readers. A missing
    # decoder is a recovery issue, never a "no evidence" finding.
    result=subprocess.run(['node',str(HERE/'reference-page.mjs'),'--fonts' if fonts_only else '--audit'],
                          input=source,capture_output=True,check=True)
    survey=parse_json(result.stdout)
    fields(survey,'version pages fonts')
    require(len(survey['pages'])==(0 if fonts_only else count) and not result.stderr.strip(),
            'Incomplete source audit. Check the local PDF decoder.')
    return dict(survey,source=digest(source))


def present(root, queue, sources, persist=put):
    # Show whole rendered pages with switchable regions. Render original bytes
    # again. 144 dpi gives 2 pixels per PDF point for inspection, not metrology.
    expected = {k:r['sha256'] for k,r in queue['publications'].items()}
    require(expected and {k: digest(raw) for k, raw in sources.items()} == expected,
            'Missing or substituted publication')
    pages,surveys={},{}
    for key, source in sources.items():
        count = queue['publications'][key]['pages']
        surveys[key]=source_survey(source,count)
        for page in range(1, count + 1):
            scan=subprocess.run(['pdftoppm','-f',str(page),'-l',str(page),'-singlefile',
                                 '-r','144','-'],input=source,capture_output=True,check=True)
            verify_renderer(scan.stderr,surveys[key])
            png=display_image(scan.stdout)
            file = f'{key}-{page}.png'
            persist(root / file, png)
            pages[file] = digest(png)
    inspect_pages(root,queue,pages,surveys)
    persist(root / 'pages.json', json_bytes(pages))
    persist(root / 'queue.json', json_bytes(queue))
    persist(root / 'review.html', review_view(queue))


def inspect_pages(root, queue, pages, surveys=None):
    def page_bytes(name):
        image=read(root/name)
        require(digest(image)==pages[name],'Changed rendered evidence')
        return image
    bind_pages(queue,pages)
    if surveys is None:
        old=get(root/'queue.json')
        require(old['study']==queue['study'] and old['rendered_pages']==pages,
                'Stale source survey')
        surveys=old['surveys']
    require({k:survey['source'] for k,survey in surveys.items()}==
            {k:binding['sha256'] for k,binding in queue['publications'].items()},
            'Source survey refers to another publication')
    queue.update(surveys=surveys)
    screen_regions(queue,page_bytes)
    shared_premises(queue['rows'])


def bind_pages(queue, pages):
    expected = {f"{key}-{i}.png" for key,b in queue['publications'].items()
                for i in range(1,b['pages']+1)}
    require(expected and isinstance(pages, dict) and set(pages) == expected,
            'Incomplete display evidence')
    queue.update(rendered=hash_of(pages), rendered_pages=pages)


def review_view(queue):
    content = json.dumps(dict(queue=queue, digest=hash_of(queue)), ensure_ascii=True).replace('<', '\\u003c')
    template = read(VIEW)
    require(template.count(b'__RESEARCH_DATA__') == 1, 'Missing or ambiguous review initialization')
    return template.replace(b'__RESEARCH_DATA__', content.encode())


def checked_queue(root, study, *, draft=False):
    queue = compile_queue(root, study, cached_checks=get(root/'queue.json')['diagnostics'] if draft else None)
    pages = get(root / 'pages.json')
    surveys=None if draft else {
        k:source_survey(raw,study['items'][k]['pages']) for k,raw in reopen(root,hash_of(study))[1].items()}
    inspect_pages(root,queue,pages,surveys)
    require(get(root / 'queue.json') == queue and read(root / 'review.html') == review_view(queue),
            'Stale evidence queue or review display')
    return queue


def checked_resolution(root, marker, review, reference):
    # The already sealed comparison cannot be used after a later edit,
    # a missing draft, or an owner change, even if the result hash agrees.
    resolved = get(root/'study-resolved.json')
    count = len(list(root.glob('study-draft-*.json')))
    require(count and resolved['review']==review and resolved['summary']['reference']==reference
            and marker['owner']==review['reviewer'], 'Stale research acceptance')
    for i in range(1,count+1):
        draft = get(root/f'study-draft-{i}.json')
        require(draft['queue']==review['queue'] and draft['reviewer']==marker['owner']
                and (i<count or draft==review), 'Changed research history')


def accepted_comparison(root, pin, origin_digest, reference, scope):
    """Read-only evaluator input. This function is never called by a discovery reader.

    Use the installation's independently reopened intake receipt and accepted
    study commitment. Do not obtain the three pins from a discovery response.
    """
    request = root/'ingestion'/'request.json'
    require(digest(read(request)) == origin_digest, 'Changed ingestion request')
    origin = get(request)
    marker = get(root/'study-accepted.json')
    study, sources = reopen(root, pin)
    require(origin['version']=='research-origin.v1' and origin['scope']==scope==marker['scope']
            and marker['reference']==reference and marker['owner'].strip()
            and origin['schedule']==study['prior'] and origin['requester'].strip()
            and origin['requestId'].strip(), 'Different request or authority')
    require([s['number'] for s in origin['sources']]==list(sources)
            and [job['publication'] for job in origin['jobs']]==origin['sources'],
            'Missing selected publication')
    for version in origin['sources']:
        key = version['number']
        original = study['items'][key]
        require(original['identity']=={k:version[k] for k in ('model','manufacturer','part')}
                and original['plan']==version['plan'] and original['pages']==version['pages']
                and original['sha256']==version['source']==digest(sources[key])
                and read(root/'ingestion'/(original['sha256']+'.pdf'))==sources[key],
                'Changed publication scope')
    queue = checked_queue(root,study)
    review = get(root/'actions.json')
    value = adjudicated(queue,review)
    checked_resolution(root,marker,review,reference)
    require(value==get(root/'reference.json') and hash_of(value)==reference,
            'Stale or disputed reference')
    return value


def successor(old, previous, study, queue, review, final, expected):
    """Build comparison material only. No authorization, credentials or transport."""
    from copy import deepcopy
    require(adjudicated(queue, review) == final and hash_of(final) == expected and
            queue['study'] == hash_of(study), 'Stale reference')
    require(set(study['items']) == set(queue['lineage']) and
            all(set(x) == {'A','B','C'} for x in queue['lineage'].values()), 'Missing challenge')
    for key in study['items']:
        require(any(key + '-' == k[:len(key)+1] and v['status'] == 'human_confirmed'
                    for k,v in final['decisions'].items()), 'No confirmed scope for publication')
    scope = deepcopy(validate_plan(old))
    transition = old['ledger_authorization']
    terms = scope['terms']
    require(study['prior'] == old['digest'] and
            terms['comparison'] == digest(compact(dict(compare=previous, transition=transition))),
            'Prior commitment mismatch')
    require(scope['limits'] == dict(batch=613824, product=306912, request=306912, lifetime=1000000)
            and scope['included_only'] is True and scope['retries'] == 0 and
            terms['batch'] <= scope['limits']['batch'], 'Changed safeguards')
    freeze = dict(previous, reference=expected, rubric=study['protocol'], study=hash_of(study),
                  evidence_queue=hash_of(queue), prior_schedule=old['digest'],
                  prior_freeze=hash_of(previous))
    terms['comparison'] = digest(compact(dict(compare=freeze, transition=transition)))
    new = digest(compact(scope))
    require(new != old['digest'] and scope['plans'] == old['scope']['plans'], 'Unexpected schedule')
    return dict(comparison_material=freeze, scope=scope, digest=new, authorized=False,
                requires_revalidation=True, ledger_authorization=transition)


def archive(name, new=False):
    # Never accept an arbitrary output location, even for private work.
    repo = Path.cwd().resolve(strict=True)
    require(repo == HERE.parent and repo.name == 'repository', 'Use consolidated checkout')
    runs = repo.parent / 'review-archive' / 'runs'
    root = Path(name).absolute()
    require(root.parent == runs and re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]+', root.name),
            'Use one private run immediately under review-archive/runs')
    import stat
    for member in [runs.parent, runs] + ([] if new else [root]):
        require(member.is_dir() and member.resolve(strict=True) == member and not member.is_symlink()
                and not getattr(member.lstat(), 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                'Redirected archive directory')
    if new:
        root.mkdir()
        return archive(str(root))
    return root


def main():
    import os
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['prepare','seal','coverage','challenge','queue','resolve','successor','score'])
    parser.add_argument('run', type=lambda s: os.path.abspath(s))
    parser.add_argument('pin', help='Previously verified schedule for prepare, otherwise printed study hash')
    parser.add_argument('args', nargs='*')
    options = parser.parse_args()
    cmd, args, pin = options.command, options.args, options.pin
    root = archive(options.run, new=cmd == 'prepare')

    def private(name):
        path = Path(os.path.abspath(name))
        require(path.is_relative_to(root.parent), 'Use private archive inputs')
        return path

    if cmd == 'prepare':
        require(len(args) >= 3 and len(args)%2, 'Expected signed directory then number and PDF pairs')
        print(initialize(root, private(args[0]), pin,
                         [(int(n),private(p)) for n,p in zip(args[1::2],args[2::2])]))
        return
    study, sources = reopen(root, pin)
    if cmd in ('coverage','challenge'):
        pairs = {k: first_pair(root, study, k) for k in study['items']}
        screening = coverage(study,pairs)
        if cmd == 'coverage':
            write_json(root/'coverage.json', screening)
            print(hash_of(screening), 'Coordinator concerns', len(screening['concerns']))
            return
        disclosure_check(screening)
    if cmd in ('seal','challenge'):
        key = args[0]
        require(key in study['items'], 'Unknown product')
        if cmd == 'challenge':
            require(len(args)==1,'Only the publication number is permitted')
            # Finish every independent read before crossing the isolation boundary.
            write_json(root / (key + '-challenge.json'), challenge_brief(pairs[key]))
            return
        _, side, raw, metadata = args
        prior = first_pair(root, study, key) if side == 'C' else None
        if prior:
            disclosure_check(coverage(study, {k:first_pair(root, study, k) for k in study['items']}))
            require(get(root / (key + '-challenge.json')) == challenge_brief(prior), 'Changed challenge')
        meta = get(private(metadata))
        if not prior:
            for s in ['A','B']:
                for k in study['items']:
                    if (root / (k+'-'+s+'.seal')).exists():
                        require(receipt(root, study,k,s)['meta']['session'] != meta['session'],
                                'Session already used')
        print(receipt(root, study, key, side, prior, (read(private(raw)), meta))['seal'])
        return
    if cmd == 'queue':
        queue = compile_queue(root, study)
        present(root, queue, sources)
        print(hash_of(queue))
        return
    queue = checked_queue(root, study)
    if cmd == 'resolve':
        review = get(private(args[0]))
        final = adjudicated(queue, review)
        write_json(root / 'actions.json', review)
        write_json(root / 'reference.json', final)
        print(hash_of(final))
        return
    review, final = get(root / 'actions.json'), get(root / 'reference.json')
    require(adjudicated(queue, review) == final and hash_of(final) == args[0], 'Reference drift')
    if cmd == 'score':
        write_json(root / 'metrics.json', assessment(final['assertions'],get(private(args[1]))))
        return
    previous = private(args[1])
    candidate = successor(get(previous/'PROPOSED.json'), get(previous/'FREEZE.json'),
                          study, queue, review, final, args[0])
    write_json(root/'candidate.json', candidate)
    print(candidate['digest'], 'Comparison only. Reconstruct plans and recheck expiry before requesting authority.')


if __name__ == '__main__':
    main()
