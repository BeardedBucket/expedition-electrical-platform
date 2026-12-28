"""Content-bound local bridge for the opt-in research coordinator.

The caller selects a private study. No paths or principals come from a reader.
Standard input carries JSON only. The process has no network or model client.
"""
import base64
import os
import subprocess
import sys
import tempfile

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
    return dict(**item,render=screens,pdf=base64.b64encode(raw).decode('ascii'))


def screen(root, study):
    pairs = {k:first_pair(root,study,k) for k in study['items']}
    proof = coverage(study,pairs)
    publish(root/'coverage.json',json_bytes(proof))
    # No digest or self-report can override an unresolved coverage flag.
    require(not proof['concerns'], 'Coverage concerns prevent disclosure')
    return pairs


def execute(root, pin, command, payload):
    study,sources=reopen(root,pin)
    if command=='preflight':
        return hash_of(study)
    if command=='open':
        return dict(instructions=read(READER).decode(),items={
            k:publication(raw,study['items'][k]) for k,raw in sources.items()})
    if command=='seal':
        key,side=payload['key'],payload['side']
        prior=screen(root,study)[key] if side=='C' else None
        if prior:
            require(get(root/(key+'-challenge.json'))==challenge_brief(prior),'Stale brief')
        raw=payload['answer'].encode()
        meta=dict(payload['meta'],raw=digest(raw),package=study['items'][key]['package'])
        record=receipt(root,study,key,side,prior,(raw,meta),publish)
        require(record==receipt(root,study,key,side,prior),'Seal readback failed')
        return record['seal']
    if command=='screen':
        briefs={}
        for key,pair in screen(root,study).items():
            brief=challenge_brief(pair)
            publish(root/(key+'-challenge.json'),json_bytes(brief))
            briefs[key]=brief
        return briefs
    if command=='queue':
        screen(root,study)
        present(root,compile_queue(root,study),sources,publish)
    q=checked_queue(root,study)
    if command=='queue':
        return dict(queue=hash_of(q),view=digest(read(root/'review.html')),
                    pages=get(root/'pages.json'),pending=sum(bool(row['reasons']) for row in
                    q['rows'].values()),count=len(q['rows']))
    if command in ('review','accept'):
        review=payload['review']
        result=adjudicated(q,review)
        identity=hash_of(result)
        if command=='accept':
            require(payload['reference']==identity,'Stale review')
            publish(root/'actions.json', json_bytes(review))
            publish(root/'reference.json', json_bytes(result))
            require(get(root/'reference.json')==adjudicated(q,get(root/'actions.json')),
                    'Changed final reference')
        return dict(reference=identity,groups=result['denominators'],
                    held=len(result['unresolved']),assertions=len(result['assertions']))
    raise ValueError('Unknown operation')


if __name__=='__main__':
    run=archive(os.path.abspath(sys.argv[1]))
    result=execute(run,sys.argv[2],sys.argv[3],parse_json(sys.stdin.buffer.read()))
    sys.stdout.buffer.write(json_bytes(result))
