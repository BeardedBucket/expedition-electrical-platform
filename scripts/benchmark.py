"""Intercepted publication benchmark. No network, credential or accounting store.

Run --prepare, --rehearse, then --verify against the same private run. A
partly written receipt is an inspection stop, never authority to overwrite.
The public tests use independently constructed documents and readings.
"""
import argparse
from copy import deepcopy
import os
from pathlib import Path
import time

import benchmark_plan as plan
import benchmark_scoring as scoring
import benchmark_calibration as calibration
from observation_contract import (VERSION as OBSERVATIONS, decode_observations,
                                  encode_observations)
from benchmark_admin import render
from benchmark_scoring import (Reference, fields, items, parse, primary, string, unresolved,
                               valid_answer, valid_claim)
from owner_review import checked_archive
from recovery import direct, digest, encode, relative, require


def read(path):
    return direct(path).read_bytes()


def retain(path, data, verify):
    """Each immutable phase can resume at a missing file, never a changed one."""
    direct(path.parent)
    if not verify and not path.exists():
        with path.open('xb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
    require(read(path) == data, 'Changed receipt ' + path.name)


def asset(body):
    return dict(bytes=len(body), sha256=digest(body))


def sources(run):
    """Reconcile the original target identities before evaluating any answer."""
    kit = run/'02-replay'/'unpacked'
    manifest = read(kit/'MANIFEST.json')
    members = {r['path']: r for r in parse(manifest)['members']}
    pins = {'MANIFEST.json': asset(manifest)}

    def supplied(name):
        relative(name)
        body = read(kit/name)
        pins[name] = asset(body)
        require(members[name] == dict(path=name, **pins[name]), 'Archive member changed ' + name)
        return body

    def data(name):
        return parse(supplied('evidence/kit/' + name + '.json'))

    ref, original, safety = Reference(data('answers')), data('original'), data('safety')
    cases, oracle = data('cases'), data('observed')
    cross = parse(supplied('evidence/results/crosswalk.json'))
    require(cases['version'] == ref.gold['version'] and len(cases['cases']) == 31
            and cases['cases'].keys() == oracle.keys(), 'Exposed challenge set changed')
    require((len(ref.docs), sum(map(len, ref.docs.values())), len(ref.rows), len(ref.groups),
             len(ref.gold['unknowns'])) == (5, 55, 70, 61, 4) and cross.keys() == ref.rows.keys(),
            'Unreviewed comparison denominator')
    assets, audit, previous = {}, {}, set()
    for doc, pages in ref.docs.items():
        name = doc + '.pdf'
        assets[doc] = supplied('evidence/fixtures/' + name)
        require(digest(assets[doc]) == ref.gold['sha256'][doc] == original['sha256'][name]
                and original['documents'][doc]['pages'] == pages, 'Publication or page identity changed')
    require(len(set(ref.gold['sha256'].values())) == len(assets), 'Shared original in two arms')
    for key, row in ref.rows.items():
        doc, link = row['doc'], cross[key]
        found = [r for r in original['documents'][doc]['targets'] if r['id'] == link['previous']]
        require(len(found) == 1 and (doc, link['previous']) not in previous, 'Ambiguous original target')
        previous.add((doc, link['previous']))
        old = found[0]
        require([old['model'],old['literal'],old['unit']] == link['previousValue']
                and [row['model'],row['value'],row['unit']] == link['currentValue']
                and primary(row)['page'] == old['page'], 'Original crosswalk changed')
        audit[key] = dict(document=doc, predecessor=old, current=row,
                          original_sha256=ref.gold['sha256'][doc],
                          changed_fields=link['previousValue'] != link['currentValue'])
    safety_pdf = supplied('evidence/fixtures/' + safety['source'])
    require(digest(safety_pdf) == safety['sha256'] == original['sha256'][safety['source']]
            and safety['mandatory'] is True and safety['comparison_denominator'] is False
            and safety['sha256'] not in ref.gold['sha256'].values(), 'Separate safety control missing')
    rows = dict(ref.rows, additional_discovery=ref.gold['extra'])
    procedures = sum(s['role']=='procedure' for r in ref.rows.values() for s in r['sites'])
    require(procedures == 28, 'Changed shared procedure scope')
    locations = {doc: {f'{key}.{i}': site for key, row in rows.items() if row['doc']==doc
                       for i,site in enumerate(row['sites'])} for doc in ref.docs}
    for key,(doc,page,_,_,box) in ref.gold['unknowns'].items():
        locations[doc]['question.'+key] = dict(page=page,box=box)
    vectors = {}
    for name in cases['cases']:
        relative(name+'.json')
        vectors[name] = read(run/'vectors'/(name+'.json'))
    require({p.name for p in direct(run/'vectors').iterdir()} == {k+'.json' for k in vectors},
            'Missing or added vector')
    tariff = read(run/'tariff.json')
    files = ['scripts/'+name for name in ('benchmark.py', 'benchmark_scoring.py', 'benchmark_plan.py',
             'benchmark_admin.py', 'benchmark-budget.mjs', 'reference_regions.py', 'reference_study.py',
             'reference-page.mjs')]
    files += ['scripts/benchmark_calibration.py', 'scripts/observation_contract.py',
              'data/ingestion/observation-contract.json']
    files += ['packages/ingestion-runtime/dist/'+name+'.js' for name in (
              'accounting', 'incremental-budget', 'reference-policy', 'benchmark-policy',
              'reference-count', 'interpretation-provider')]
    code = {name: asset(read(plan.HERE.parent/name)) for name in files}
    inventory = dict(version=scoring.VERSION, exposed_only=True, originals=pins, rules=code,
        terms=asset(tariff), vectors={name:asset(body) for name,body in vectors.items()},
        crosswalk=audit, procedure_sites=procedures, unknowns=ref.gold['unknowns'], safety=safety,
        supplemental=ref.gold['extra'], alternate_citations=ref.alternatives())
    return ref, assets, inventory, locations, cases, oracle, vectors, parse(tariff)


def simulated(complete, doc, metrics=None):
    """Intercepted output, built only after freezing the reader-visible request.

    Rehearse the response schema without sending the document ID or labelled
    targets into the body. Only the scoring side knows the exposed inventory.
    """
    tags = {v:k for k,v in plan.TAGS.items()}
    pages = sorted([dict(page=int(i),kind=tags[kind]) for i,kind in complete['pages'][doc].items()],
                   key=lambda row:row['page'])
    claims = [{k:v for k,v in row.items() if k != 'doc'} for row in complete['claims'] if row['doc']==doc]
    for row in claims:
        # Find actual positioned strings, including disagreement, blanks and
        # neighboring content. Never assert that older labels are quotes.
        # Public unit fixtures without PDF assets supply their own literals.
        literal = row['value']
        if metrics is None:
            literal = (literal+' '+row['unit']).strip()
            sites = [dict(s, quote=literal if s['role']=='primary' else s['role']) for s in row['sites']]
        else:
            trace = calibration.quote_trace(doc, [dict(s,quote='') for s in row['sites']], metrics)
            sites = [dict(r['site'], quote=r['text']) for r in trace]
            literal = calibration.cited_literal(row, sites)
        row.update(sites=sites, literal=literal, context_ids=[], ambiguity='', basis='',
                   direction='', mode='', domain='', comparator='')
    unknowns = [dict(page=p,topic=t,basis=b,box=box)
                for d,p,t,b,box in complete['unknowns'].values() if d == doc]
    shared = any(s['role']=='procedure' for c in claims for s in c['sites'])
    return encode_observations(dict(finished=complete['finished'], pages=pages, claims=claims, contexts=[],
                       uncertainties=unknowns, questions=[],
                       procedures=[complete['procedure']] if shared else []))


def reconstruct(ref, by_doc, metrics=None):
    """Bind model output to the enclosing task. Never trust a supplied label."""
    require(by_doc.keys()==ref.docs.keys(), 'Incomplete reply set')
    answer = dict(finished=True, claims=[], pages={}, held=[], unknowns={})
    questions, procedures, lineage, typed = [], {}, [], []
    unrepresented = []
    basis = {tuple(row[:3]):key for key,row in ref.gold['unknowns'].items()}
    require(len(basis)==len(ref.gold['unknowns']), 'Ambiguous uncertainty')
    for doc, raw in sorted(by_doc.items()):
        candidate = decode_observations(raw)
        answer['finished'] &= candidate['finished']
        pages = answer['pages'][doc] = {}
        for page in items(candidate['pages']):
            fields(page,'page kind')
            i = page['page']
            require(type(i) is int and 0<i<=len(ref.docs[doc]) and str(i) not in pages
                    and string(page['kind']) in plan.TAGS, 'Repeated or invalid page')
            pages[str(i)] = plan.TAGS[page['kind']]
        for i,claim in enumerate(items(candidate['claims'],4096)):
            expanded = calibration.grounded_view(doc, claim, candidate['contexts'], metrics)
            row = calibration.legacy_row(expanded)
            try:
                valid_claim(row, ref.docs)
            except ValueError as issue:
                unrepresented.append(dict(document=doc,index=i,reason=str(issue),expanded=expanded))
                continue
            typed.append(expanded)
            answer['claims'].append(row)
            lineage.append(dict(document=doc, index=i, raw=digest(encode(claim)),
                           bound=digest(encode(row)), added=['doc'], changed_technical_fields=['unit'] if '_reported_unit' in expanded else [],
                           expanded=expanded, legacy_omits=sorted(expanded.keys()-row.keys()),
                           legacy_sites_omit='quote'))
        for name in ('uncertainties','questions'):
            for item in items(candidate[name]):
                fields(item,'page topic basis box')
                entry = unresolved([doc,item['page'],item['topic'],item['basis'],item['box']],ref.docs)
                key = basis.get(tuple(entry[:3]))
                if name == 'questions' or key is None or key in answer['unknowns']:
                    questions.append(dict(kind=name, entry=entry))
                else:
                    answer['unknowns'][key] = entry
        if candidate['procedures']:
            procedures[doc] = [string(s) for s in items(candidate['procedures'])]
        else:
            items(candidate['procedures'])
    owners = {r['doc'] for r in ref.rows.values() for s in r['sites'] if s['role']=='procedure'}
    if len(owners)==1 and owners == procedures.keys():
        steps, = procedures.values()
        answer['procedure'] = ' '.join(steps)
    valid_answer(answer, ref.gold)
    result = ref.score(encode(answer))
    current = calibration.dimensions(ref,encode(answer),typed)
    return dict(reconstructed=answer, lineage=lineage, questions=questions, procedures=procedures,
                unrepresented=unrepresented, contract=OBSERVATIONS,
                clean=not (questions or unrepresented) and current['complete'],
                comparison=result, calibrated=current)


def reversed_observations(raw, ref):
    try:
        obj = parse(raw)
        valid_answer(obj, ref.gold)
    except ValueError:
        return None
    for answer in [obj] + ([obj['peer']] if 'peer' in obj else []):
        answer['claims'].reverse()
        for claim in answer['claims']:
            claim['sites'].reverse()
    return encode(obj)


def compare_vectors(ref, vectors, cases, oracle):
    def normalized(audit):
        # Reversing site order necessarily changes the submitted row hash.
        # Preserve both byte receipts but compare the per-occurrence outcomes.
        return dict(audit, ordered=sorted(encode({k:v for k,v in event.items() if k!='hash'})
                                         for event in audit['ordered']))
    scored, checks = {}, 0
    for name, raw in sorted(vectors.items()):
        expected = cases['default'] | cases['cases'][name][1]
        if expected['gaps']=='all':
            expected['gaps'] = sorted(ref.rows)
        got = ref.score(raw)
        require(encode(expected)==encode(oracle[name]['counts']), 'Conflicting supplied expectations')
        diff = sorted(k for k in oracle[name] if k not in got or encode(got[k]) != encode(oracle[name][k]))
        require(not diff, f'{name} disagrees on {diff}')
        checks += len(expected)
        reversed_raw = reversed_observations(raw, ref)
        inverted = ref.score(reversed_raw or raw)
        require(encode(inverted['counts'])==encode(got['counts'])
                and normalized(inverted['audit'])==normalized(got['audit']),
                'Order affected interpretation')
        scored[name] = dict(first=got, original=oracle[name], discrepancies=diff,
            reversed_claims_and_sites=reversed_raw is not None, reversed_sha256=inverted['sha256'],
            reversed_counts=inverted['counts'], reversed_audit_sha256=digest(encode(inverted['audit'])))
    return dict(results=scored, challenges=len(scored), named_counters=checks,
                reversals=sum(r['reversed_claims_and_sites'] for r in scored.values()), differences=0)


def variants(ref, complete):
    tests = {}
    for key, idx, loc in ref.alternatives():
        changed = deepcopy(complete)
        row = ref.rows[key]
        claim, = [r for r in changed['claims'] if r == {k:v for k,v in row.items() if k!='spec'}]
        site = claim['sites'].index(row['sites'][idx])
        claim['sites'][site] = loc
        alt = ref.score(encode(changed))
        require(alt['counts']['gaps']==[key] and alt['counts']['wrong']==0
                and alt['audit']['supported_specs']==len(ref.groups)
                and alt['audit']['explicit_link_missing']==[key], 'Alternative erased explicit obligation')
        white = next(i for i,tag in enumerate(ref.docs[row['doc']],1) if tag=='W')
        unsupported = deepcopy(changed)
        unsupported['claims'][changed['claims'].index(claim)]['sites'][site] = dict(loc,page=white)
        absent = ref.score(encode(unsupported))
        require(absent['counts']['gaps']==[key] and not absent['audit']['alternate']
                and absent['audit']['supported_specs'] < len(ref.groups), 'Unjustified alternative credit')
        tests[key] = dict(required=row['sites'][idx], equivalent=loc, unsupported=dict(loc,page=white),
                          alternate_score=alt, unsupported_score=absent)
    require(tests, 'No equivalent citation exercised')
    return tests


def paired(ref, proposal, answers, metrics):
    reports = {}
    for model in plan.MODELS:
        tasks = [r for r in proposal['tasks'] if r['model']==model]
        by_doc = {r['doc']:answers[r['key']] for r in tasks}
        result = reconstruct(ref, by_doc, metrics)
        require(result['comparison']['counts']['eligible'] and not result['unrepresented'],
                'Scripted legacy interchange failed')
        per_doc = {}
        for doc, raw in by_doc.items():
            hits = [r for r in result['comparison']['audit']['ordered']
                    if r['publication']==doc and r['result']=='exact']
            per_doc[doc] = dict(**asset(raw), pages=len(result['reconstructed']['pages'][doc]),
                occurrences=len(hits), groups=len({ref.rows[r['match']]['spec'] for r in hits}),
                unknowns=sum(r[0]==doc for r in result['reconstructed']['unknowns'].values()))
        reports[model] = dict(result, documents=per_doc,
                              pending_audit=calibration.pending_audit(ref,result,metrics))
    pairs = []
    for i, model in enumerate(plan.MODELS):
        for other in plan.MODELS[:i]:
            for doc, current in reports[model]['documents'].items():
                prior = reports[other]['documents'][doc]
                pairs.append(dict(document=doc, first=other, second=model,
                    identical=current['sha256']==prior['sha256'],
                    delta={k:current[k]-prior[k] for k in current if k!='sha256'}))
    return dict(scripted=True, ranking=None, real_usage=None, real_cost=None, human_seconds=None,
                human_actions=None, consumer_decisions=None, authority=0, pairs=pairs, arms=reports)


def receipt(run, step):
    start = time.perf_counter()
    run = direct(run)
    checked_archive(direct(plan.HERE.parent), run)
    folder = run/'benchmark'
    if step=='prepare':
        folder.mkdir(exist_ok=True)
    direct(folder)
    ref, assets, inventory, locations, cases, oracle, raw, tariff = sources(run)

    def stage(name, data, phase):
        retain(folder/name, data, step != phase)
        return asset(data)

    independent = read(run/'independent.json')
    package = parse(independent)
    require(package['version']=='independent-source-challenges.1' and len(package['responses'])==28
            and package['fixtures']=={doc:digest(assets[doc]) for doc in package['fixtures']}
            and set(package['fixtures'])=={r['document'] for r in package['responses']},
            'Independent challenge scope changed')
    pins = {'sources.json':stage('sources.json', encode(inventory),'prepare'),
            'independent.json':stage('independent.json',independent,'prepare')}
    metrics = {}
    for doc in sorted(assets):
        name = doc + '.json'
        path = folder/name
        if step=='prepare' and not path.exists():
            info = plan.inspect(assets[doc],len(ref.docs[doc]),locations[doc])
            retain(path, encode(info), False)
        body = read(path)
        info = metrics[doc] = parse(body)
        require(info['sha256']==ref.gold['sha256'][doc] and info['pages']==len(ref.docs[doc])
                and [p['page'] for p in info['renders']]==list(range(1,info['pages']+1))
                and {k for p in info['renders'] for k in p['locations']}==locations[doc].keys(),
                'Incomplete metrics')
        pins[name] = asset(body)
    requests, proposal = plan.propose(assets, metrics, tariff)
    counts = {key:value.encode() for key,value in proposal.pop('count_bodies').items()}
    pins['plan.json'] = stage('plan.json', encode(proposal),'prepare')
    # Exercise the durable history as saved, separately from regeneration.
    admission = parse(read(folder/'plan.json'))['admission']
    replayed = plan.budget(dict(mode='replay',sequence=admission))
    require(replayed['recognized_micro_usd']==admission['state']['spent']
            and replayed['reservations']==admission['settled']
            and not replayed['unresolved'] and not replayed['authorized_micro_usd'],
            'Persisted benchmark simulation failed replay')
    pins['financial-replay.json'] = stage('financial-replay.json', encode(replayed),'prepare')
    pins['preview.html'] = stage('preview.html', render(proposal,metrics),'prepare')

    def collection(name, artifacts, phase):
        if step==phase:
            (folder/name).mkdir(exist_ok=True)
        target = direct(folder/name)
        meta = {key:stage(f'{name}/{key}.json', body, phase) for key,body in artifacts.items()}
        require({p.name for p in target.iterdir()}=={k+'.json' for k in meta}, 'Unexpected artifact')
        return meta

    freeze = dict(preparation=pins, requests=collection('requests',requests,'prepare'),
                  counts=collection('counts',counts,'prepare'),
                  comparison=scoring.VERSION, calibration=calibration.VERSION, observations=OBSERVATIONS,
                  protocol=plan.VERSION, live_authority=0, script='intercepted')
    frozen = stage('freeze.json', encode(freeze), 'prepare')
    summary = dict(step=step, freeze=frozen, tasks=len(requests), authority=0)
    if step=='prepare':
        return summary
    # The scripted, reader-shaped interchange first appears after the request
    # freeze. Reopen every sealed raw output before any comparison or edits.
    complete = parse(raw['complete'])
    bodies = {t['key']:simulated(complete,t['doc'],metrics) for t in proposal['tasks']}
    controls = calibration.amendments(ref,complete)
    seal = dict(frozen=frozen, replies=collection('replies', bodies, 'rehearse'), scripted=True,
                controls=stage('controls.json',encode(controls),'rehearse'))
    sealed = stage('seal.json', encode(seal),'rehearse')
    replies = {key:read(folder/'replies'/(key+'.json')) for key in seal['replies']}
    require({k:asset(v) for k,v in replies.items()}==seal['replies'], 'Drift after seal')
    results = paired(ref, proposal, replies, metrics)
    vectors = compare_vectors(ref, raw, cases, oracle)
    alternatives = variants(ref,complete)
    audit = calibration.calibrate(ref, parse(read(folder/'independent.json')), metrics, proposal,
                                  raw, parse(read(folder/'controls.json')), replies)
    outputs = {'paired.json':encode(results),'challenges.json':encode(vectors),
               'citations.json':encode(alternatives),
               'calibration.json':encode(audit),
               'admin.html':render(proposal,metrics,vectors,alternatives,audit,results)}
    results_pin = {k:stage(k,v,'rehearse') for k,v in outputs.items()}
    # Local elapsed time belongs to the first complete rehearsal, never
    # fabricated per-arm usage, volunteer time or provider latency.
    elapsed = folder/'elapsed.json'
    if step=='rehearse' and not elapsed.exists():
        retain(elapsed, encode(dict(rehearsal_seconds=time.perf_counter()-start, seal=sealed,
               includes='local reconstruction and scoring, excludes initial PDF preparation')), False)
    timing = read(elapsed)
    require(parse(timing)['seal']==sealed, 'Unmatched timing')
    scored = stage('result.json', encode(dict(seal=sealed, timing=asset(timing), outputs=results_pin)), 'rehearse')
    return dict(summary, seal=sealed, result=scored, challenges=vectors['challenges'],
                named_counters=vectors['named_counters'], reversals=vectors['reversals'],
                paired_documents=len(results['pairs']), discrepancies=vectors['differences'],
                independent=len(audit['independent']), controls=len(audit['exposed_controls']))


if __name__=='__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--run', required=True, type=Path)
    phase = cli.add_mutually_exclusive_group(required=True)
    for choice in ('prepare','rehearse','verify'):
        phase.add_argument('--'+choice, action='store_const', const=choice, dest='step')
    args = cli.parse_args()
    print(encode(receipt(args.run,args.step)).decode())
