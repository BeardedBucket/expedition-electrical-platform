"""Content-bound local bridge for the opt-in research coordinator.

The caller selects a private study. No paths or principals come from a reader.
Standard input carries JSON only. The process has no network or model client.
"""
import base64
import os
import subprocess
import sys
import tempfile

from reference_inventory import decisions
from reference_study import (archive, reopen, read, get, digest, hash_of, json_bytes, require,
                             parse_json, first_pair, receipt, coverage, disclosure_check, challenge_brief,
                             compile_queue, present, checked_queue, adjudicated, ACTIVE_READER,
                             source_survey, verify_renderer)


def publish(path, raw):
    # Resume after a crash between publishing a body and its final marker.
    # Never replace or reinterpret a different answer under the same name.
    if not path.exists():
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
            temp.write(raw)
            temp.flush()
            os.fsync(temp.fileno())
        try:
            try:
                os.link(temp.name, path)
            except FileExistsError:
                pass
        finally:
            os.unlink(temp.name)
    require(read(path)==raw,'Changed study member')


def complexity(raw, page, fonts=None):
    # Content-blind planning only. At 36 dpi two-pixel strokes still
    # distinguish dense rasters from whitespace. Never classify a page
    # as read, blank or irrelevant from this low-resolution proxy.
    scan=subprocess.run(['pdftoppm','-f',str(page),'-l',str(page),'-singlefile',
                         '-gray','-r','36','-'],input=raw,check=True,capture_output=True)
    fmt,dimensions,scale,pixels=scan.stdout.split(b'\n',3)
    width,height=map(int,dimensions.split())
    verify_renderer(scan.stderr,fonts)
    require(fmt==b'P5' and scale==b'255' and
            len(pixels)==width*height and width*height,'Missing planning raster')
    mask=pixels.translate(bytes(int(i<224) for i in range(256)))
    # A single measure (such as dark area) would miss tables of fine print
    # or overestimate solid backgrounds. Count both edges and occupied rows.
    return dict(area=len(mask),ink=mask.count(1),runs=mask.count(b'\0\1'),
                lines=sum(1 for i in range(0,len(mask),width) if 1 in mask[i:i+width]),
                height=height)


def publication(raw, item):
    inspection = subprocess.run(['pdfinfo','-'],input=raw,check=True,capture_output=True)
    lines = inspection.stdout.splitlines()
    pages = int(next(v.split()[-1] for v in lines if v.startswith(b'Pages:')))
    require(pages==item['pages'], 'Missing original pages')
    # This is a low-resolution decode preflight only. Full original bytes go
    # to the reader and the owner workflow renders again at inspection scale.
    screens=[]
    fonts=None
    for page in range(1,pages+1):
        image=subprocess.run(['pdftoppm','-f',str(page),'-l',str(page),'-singlefile',
                              '-png','-r','72','-'],input=raw,check=True,capture_output=True)
        if image.stderr and fonts is None:
            fonts=source_survey(raw,pages,fonts_only=True)
        verify_renderer(image.stderr,fonts)
        require(image.stdout.startswith(b'\x89PNG') and
                image.stdout.endswith(b'IEND\xaeB\x60\x82'), 'Incomplete render')
        screens.append(digest(image.stdout))
    return dict(**item,render=screens,layout=[complexity(raw,p,fonts) for p in range(1,pages+1)],pdf=base64.b64encode(raw).decode('ascii'))


def screen(root, study, sources=None):
    # Recompute the proof on every disclosure and readback. A prior version's
    # human clearance cannot replace current custody or waive a failed check.
    pairs={k:first_pair(root,study,k) for k in study['items']}
    proof=coverage(study,pairs)
    publish(root/'coverage.json',json_bytes(proof))
    disclosure_check(proof)
    return pairs


def execute(root, pin, command, payload):
    study,sources=reopen(root,pin)
    if command=='preflight':
        return hash_of(study)
    if command=='open':
        return dict(instructions=ACTIVE_READER.decode(),items={
            k:publication(raw,study['items'][k]) for k,raw in sources.items()})
    if command=='seal':
        key,side=payload['key'],payload['side']
        prior=screen(root,study,sources)[key] if side=='C' else None
        if prior:
            require(get(root/(key+'-challenge.json'))==challenge_brief(prior),'Stale brief')
        raw=payload['answer'].encode()
        meta=dict(payload['meta'],raw=digest(raw),package=study['items'][key]['package'])
        record=receipt(root,study,key,side,prior,(raw,meta),publish)
        require(record==receipt(root,study,key,side,prior),'Seal readback failed')
        return record['seal']
    if command=='screen':
        briefs={}
        for key,pair in screen(root,study,sources).items():
            brief=challenge_brief(pair)
            publish(root/(key+'-challenge.json'),json_bytes(brief))
            briefs[key]=brief
        return briefs
    screen(root,study,sources)
    if command=='queue' and not (root/'review.html').exists():
        present(root,compile_queue(root,study),sources,publish)
    # The rendered originals are immutable. All revision saves bind the
    # original queue hash. Final resolution and acceptance read and derive
    # the source survey again even when all stored hashes match.
    q=checked_queue(root,study,draft=command in ('queue','draft'))
    if command=='queue':
        return dict(queue=hash_of(q),view=digest(read(root/'review.html')),
                    pages=get(root/'pages.json'),pending=sum(bool(row['reasons']) for row in
                    q['rows'].values()),count=len(q['rows']))
    if command in ('draft','review','accept'):
        review=payload['review']
        # Leave revision persistence to the coordinator. Validation here
        # reopens the sealed queue and pages on every action, including a
        # draft, but never turns a partial save into research acceptance.
        def dispositions(rows):
            return {k: {field: rows[k][field] for field in ('action','status','remaining')}
                    for k in review['actions']}
        if command=='draft':
            saved=decisions(q,review,draft=True)
            return dict(queue=hash_of(q),saved=len(saved),dispositions=dispositions(saved))
        result=adjudicated(q,review)
        identity=hash_of(result)
        if command=='accept':
            require(payload['reference']==identity,'Stale review')
            publish(root/'actions.json', json_bytes(review))
            publish(root/'reference.json', json_bytes(result))
            require(get(root/'reference.json')==adjudicated(q,get(root/'actions.json')),
                    'Changed final reference')
        # Read-only drill-down, derived from the same adjudication as the
        # reference. Preserve all row decisions and their many-to-one links.
        # Never count a correction, sample or repeated origin a second time.
        origins={origin:uid for uid,assertion in result['assertions'].items()
                 for origin in assertion['origins']}
        findings=[]
        for key, decision in result['decisions'].items():
            row=q['rows'][key]
            identity_row=row['binding']['identity']
            findings.append(dict(key=key,publication=row['publication'],
                model=identity_row['model'],manufacturer=identity_row['manufacturer'],
                source=row['binding']['sha256'],status=decision['status'],action=decision.get('action','routine'),
                reason=review['actions'].get(key,{}).get('reason') or '',
                issue=decision.get('issue'),disputes=decision.get('disputes',[]),quality=row.get('quality_holds',[]),
                original=row.get('claim'),value=decision['value'],
                readings=row.get('readings',{}),page=row.get('page'),
                assertion=origins.get(key),remaining=decision.get('remaining',0)))
        return dict(reference=identity,groups=result['denominators'],findings=findings,
                    held=len(result['unresolved']),assertions=len(result['assertions']),
                    rejected=len(result['rejected']),dispositions=dispositions(result['decisions']))
    raise ValueError('Unknown operation')


if __name__=='__main__':
    run=archive(os.path.abspath(sys.argv[1]))
    result=execute(run,sys.argv[2],sys.argv[3],parse_json(sys.stdin.buffer.read()))
    sys.stdout.buffer.write(json_bytes(result))
