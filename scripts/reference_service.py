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
                             parse_json, first_pair, receipt, coverage, challenge_brief,
                             compile_queue, present, checked_queue, adjudicated, READER)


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


def complexity(raw, page):
    # Content-blind planning only. At 36 dpi two-pixel strokes still
    # distinguish dense rasters from whitespace. Never classify a page
    # as read, blank or irrelevant from this low-resolution proxy.
    scan=subprocess.run(['pdftoppm','-f',str(page),'-l',str(page),'-singlefile',
                         '-gray','-r','36','-'],input=raw,check=True,capture_output=True)
    fmt,dimensions,scale,pixels=scan.stdout.split(b'\n',3)
    width,height=map(int,dimensions.split())
    require(not scan.stderr and fmt==b'P5' and scale==b'255' and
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
    for page in range(1,pages+1):
        image=subprocess.run(['pdftoppm','-f',str(page),'-l',str(page),'-singlefile',
                              '-png','-r','72','-'],input=raw,check=True,capture_output=True)
        require(not image.stderr.strip() and image.stdout.startswith(b'\x89PNG') and
                image.stdout.endswith(b'IEND\xaeB\x60\x82'), 'Incomplete render')
        screens.append(digest(image.stdout))
    return dict(**item,render=screens,layout=[complexity(raw,p) for p in range(1,pages+1)],pdf=base64.b64encode(raw).decode('ascii'))


def coverage_gate(root, study, sources, resolution=None, preview=False):
    """Show only the affected source pages. A report hash cannot be a verdict."""
    pairs={k:first_pair(root,study,k) for k in study['items']}
    proof=coverage(study,pairs)
    publish(root/'coverage.json',json_bytes(proof))
    if not proof['concerns']:
        return None
    questions={}
    for key,side,_ in proof['concerns']:
        require(side in ('A','B') and proof['pairs'][key][side]['count'],
                'Empty or uneven inventories require a new investigation')
        for a in proof['pairs'][key][side]['absences']:
            page=str(a['page'])
            require(not any(e['page']==int(page) for p in pairs[key].values()
                    for c in p['inventory']['claims'] if c['kind']!='unavailable'
                    for e in c['evidence']), 'Absence disputes a cited page')
            name=key+'-'+page+'.png'
            if name in questions:
                continue
            args=['pdftoppm','-f',page,'-l',page,'-singlefile','-r','144']
            view=subprocess.run(args+['-png','-'],input=sources[key],capture_output=True,check=True)
            require(not view.stderr and view.stdout.startswith(b'\x89PNG') and
                    view.stdout.endswith(b'IEND\xaeB\x60\x82'),'Unusable coverage view')
            publish(root/name,view.stdout)
            # A positive blank claim additionally needs an all-white rendered
            # page. White pixels cannot by themselves establish inspection.
            gray=subprocess.run(args+['-gray','-'],input=sources[key],capture_output=True,check=True)
            pixels=gray.stdout.split(b'\n',3)
            require(not gray.stderr and len(pixels)==4 and pixels[0]==b'P5' and
                    pixels[2]==b'255' and pixels[3],'Missing page pixels')
            w,h=map(int,pixels[1].split())
            require(len(pixels[3])==w*h,'Partial coverage render')
            questions[name]=dict(model=study['items'][key]['identity']['model'],page=int(page),
                                 sha256=digest(view.stdout),white=pixels[3].count(255)==w*h)
    require(questions,'Unresolved material concern')
    gate=dict(screen=hash_of(proof),pages=questions)
    scope=hash_of(gate)
    record=root/'coverage-resolution.json'
    if resolution is None and not record.exists():
        return dict(**gate,scope=scope)
    review=resolution if resolution is not None else get(record)
    require(set(review)=={'scope','owner','actions'} and review['scope']==scope and
            isinstance(review['owner'],str) and review['owner'].strip() and
            set(review['actions'])==set(questions),'Missing scoped coverage judgments')
    held=False
    for name,item in questions.items():
        action=review['actions'][name]
        permitted=['blank'] if item['white'] else ['irrelevant','no_applicable_evidence']
        require(set(action)=={'page_hash','disposition','reason'} and
                action['page_hash']==item['sha256'] and action['disposition'] in permitted+['missing','unreadable','incomplete','contamination','unresolved'] and
                isinstance(action['reason'],str) and action['reason'].strip(),'Unresolved coverage')
        held |= action['disposition'] not in permitted
    if not preview:
        publish(record,json_bytes(review))
    if held:
        return dict(**gate,scope=scope,held=review['actions'])
    return None


def screen(root, study, sources=None):
    pairs = {k:first_pair(root,study,k) for k in study['items']}
    proof = coverage(study,pairs)
    publish(root/'coverage.json',json_bytes(proof))
    # No digest or self-report can override an unresolved coverage flag.
    if proof['concerns']:
        require(sources and coverage_gate(root,study,sources) is None,
                'Coverage concerns prevent disclosure')
    return pairs


def execute(root, pin, command, payload):
    study,sources=reopen(root,pin)
    if command=='preflight':
        return hash_of(study)
    if command=='open':
        return dict(instructions=read(READER).decode(),items={
            k:publication(raw,study['items'][k]) for k,raw in sources.items()})
    if command=='coverage':
        return coverage_gate(root,study,sources,payload.get('resolution'),payload.get('preview',False))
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
    if command=='queue':
        present(root,compile_queue(root,study),sources,publish)
    q=checked_queue(root,study)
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
        return dict(reference=identity,groups=result['denominators'],
                    held=len(result['unresolved']),assertions=len(result['assertions']),
                    rejected=len(result['rejected']),dispositions=dispositions(result['decisions']))
    raise ValueError('Unknown operation')


if __name__=='__main__':
    run=archive(os.path.abspath(sys.argv[1]))
    result=execute(run,sys.argv[2],sys.argv[3],parse_json(sys.stdin.buffer.read()))
    sys.stdout.buffer.write(json_bytes(result))
