"""Offline calibration, separate from the frozen exposed.support.v3 comparator.

A matching source location cannot prove a reading. A correct reading cannot
establish a mandatory reference, full page coverage or an installed decision.
Use the common observation vocabulary and the original geometry tolerances.
This module knows neither prompt targets nor model IDs.
"""
from collections import Counter, defaultdict
from copy import deepcopy
from math import ceil
import re

from benchmark_scoring import intersects, magnitude, match_sites, parse, valid_answer
from observation_contract import (TAGS, VERSION as OBSERVATIONS, canonical_comparator, canonical_condition,
                                  canonical_domain, canonical_procedure, canonical_quantity,
                                  canonical_role, canonical_unit, decode_observations, expand_claim,
                                  literal_conflict)
from recovery import digest, encode, require

VERSION = 'exposed.calibration.v2'


def signature(row):
    """Keep qualifiers even when redundant aliases occur in different fields.

    A direction, duty or domain provided separately must already be supported
    in the target or create a difference. An AC qualifier cannot overwrite DC.
    Never manufacture a condition on the basis of a model or common usage.
    """
    quantity = canonical_quantity(row['quantity'])
    conditions, restrictions = (tuple(sorted(canonical_condition(c) for c in row[key]))
                                 for key in ('conditions', 'restrictions'))
    words = ' '.join((quantity.replace('_', ' '), *conditions)).casefold()
    domains = set(re.findall(r'\b(?:ac|dc)\b', words))
    if row.get('domain'):
        domains.add(canonical_domain(row['domain']))
    # Keep the domain as a separate axis in both 'DC output voltage' and
    # 'output voltage' under a cited DC operating condition.
    quantity = re.sub('^(?:ac|dc)_', '', quantity)
    extra = []
    for key in ('direction', 'basis', 'mode'):
        term = row.get(key, '').strip().casefold()
        if term and not re.search(r'\b'+re.escape(term)+r'\b', words):
            extra.append((key, term))
    measure = magnitude(dict(row, unit=canonical_unit(row['unit'], row['quantity'])))
    return (row['model'], quantity, measure, conditions, restrictions, tuple(sorted(domains)),
            canonical_comparator(row.get('comparator', '')) or '=', tuple(extra))


def normalized_site(site):
    return dict(page=site['page'], role=canonical_role(site['role']), box=site['box'])


def locations(row):
    return [normalized_site(s) for s in row['sites']]


def pairs(options):
    return [[normalized_site(s) for s in group] for group in options]


def uncertainty_at(item, anchor):
    if not isinstance(item, list) or item[:2] != anchor[:2]:
        return False
    return intersects(dict(page=item[1], role='question', box=item[4]),
                      dict(page=anchor[1], role='question', box=anchor[4]))


def bounds(correct, wrong, pending):
    count = correct + wrong + pending
    return dict(supported=correct, wrong=wrong, pending=pending, denominator=count,
                lower=correct/count if count else None, upper=(correct+pending)/count if count else None)


def dimensions(ref, body, typed=None):
    """One grounded precision denominator per unique technical assertion.

    A duplicate support never increases precision. A wrong or missing site
    never disappears behind the better citation of a repeated assertion.
    Report these occurrence-level failures separately. No held question
    enters assertion precision as a guess. Never default bad wire to clean.
    """
    record = dict(version=VERSION, sha256=digest(body),
                  contract='legacy comparison' if typed is None else OBSERVATIONS+' comparison view')
    try:
        answer = parse(body)
        valid_answer(answer, ref.gold)
    except ValueError as issue:
        return dict(record, compliant=False, error=str(issue), technical=None,
                    citations=None, coverage=None, engineering=None)
    claims = answer['claims'] if typed is None else typed
    require(typed is None or [legacy_row(c) for c in claims]==answer['claims'],
            'Observation lineage changed')
    pages = {(doc, int(p)) for doc, audit in answer['pages'].items() for p, tag in audit.items()
             if ref.docs[doc][int(p)-1] == tag}
    targets = {**ref.rows, '+':ref.gold['extra']}
    require('+' not in ref.rows, 'Ambiguous supplemental identifier')
    definitions = defaultdict(list)
    quantities = set()
    required, alternate = {}, {}
    for key, row in targets.items():
        sig = signature(row)
        definitions[row['doc'], sig].append(key)
        quantities.add((row['doc'], sig[1]))
        required[key] = pairs([[s] for s in row['sites']])
        alternate[key] = pairs(ref.equivalent[key]) if key in ref.rows else required[key]
    technical, located, exact, repeated = set(), set(), set(), set()
    events, judgements = [], defaultdict(set)
    for i, reading in enumerate(claims):
        sig = signature(reading)
        doc = reading['doc']
        row = dict(reading, sites=locations(reading))
        same = definitions[doc, sig]
        direct = [k for k in required if targets[k]['doc']==doc and match_sites(row, required[k], pages)]
        other = [k for k in same if k not in direct and match_sites(row, alternate[k], pages)]
        if len(direct)==1:
            located.update(direct)
        reasons = reading.get('_issues', [])
        found = [k for k in same if k in direct]
        if reasons and literal_conflict(reading):
            status = 'wrong'
        elif reasons:
            status = 'pending'
        elif same:
            technical.update(same)
            if len(found)==1:
                exact.update(found)
                status = 'required'
            elif not found and len(other)==1:
                repeated.update(other)
                status = 'alternative'
            else:
                status = 'bad_site'
        elif (doc, sig[1]) in quantities:
            status = 'wrong'
        else:
            status = 'pending'
        # Use the same technical identity across publications. A second
        # occurrence at another printing adds a coverage obligation only.
        # Out-of-scope document attributions cannot borrow a supported group.
        judgements[(None if same else doc), sig].add(status)
        events.append(dict(index=i, publication=doc, result=status, matches=same, required_site=direct,
                           alternative_site=other, holds=reasons, sha256=digest(encode(reading))))
    grades = Counter()
    for outcomes in judgements.values():
        if outcomes & {'required','alternative'}:
            grades['supported'] += 1
        elif outcomes & {'wrong','bad_site'}:
            grades['wrong'] += 1
        else:
            grades['pending'] += 1
    uncertainties = {}
    for key, target in ref.gold['unknowns'].items():
        candidate = answer['unknowns'].get(key)
        if isinstance(candidate, dict):
            candidate = candidate['basis']
        at = tuple(target[:2]) in pages and uncertainty_at(candidate, target)
        same = isinstance(candidate, list) and candidate[:4]==target[:4]
        uncertainties[key] = dict(same_basis=same, location=at,
                                  exact=candidate==target, supported=same and at)
    issues = sorted(answer['unknowns'].keys()-ref.gold['unknowns'].keys())
    semantic = lambda ids: sorted({ref.rows[k]['spec'] for k in ids if k in ref.rows})
    distinct = semantic(technical)
    linked = semantic(exact|repeated)
    procedure = canonical_procedure(answer.get('procedure','')) == canonical_procedure(ref.gold['procedure'])
    coverage = dict(finished=answer['finished'], pages=len(pages), total_pages=sum(map(len, ref.docs.values())),
                    procedure=procedure, exact_procedure=answer.get('procedure')==ref.gold['procedure'],
                    uncertainties=uncertainties, extra_uncertainties=issues, held=answer['held'],
                    missing=sorted(ref.rows.keys()-exact))
    eligible = bool(coverage['finished'] and coverage['pages']==coverage['total_pages'] and procedure
                    and all(u['supported'] for u in uncertainties.values())
                    and not (issues or coverage['held'] or coverage['missing'])
                    and all(e['result']=='required' for e in events)
                    and len(events)==len(exact))
    return dict(record, compliant=True, technical=dict(specs=len(distinct), matched=distinct,
                missing=sorted(ref.groups.keys()-set(distinct))),
                citations=dict(located=sorted(located), required=len(exact & ref.rows.keys()),
                    required_specs=len(semantic(exact)), supported_specs=len(linked),
                    alternative=sorted(repeated), explicit_link_missing=sorted(repeated-exact),
                    supplemental='+' in exact, pending=[e['index'] for e in events if e['result']=='pending'],
                    occurrences=dict(Counter(e['result'] for e in events))),
                precision=bounds(grades['supported'], grades['wrong'], grades['pending']),
                coverage=coverage, complete=eligible, adjudication=events,
                engineering=dict(measured=False, decisions=None, authority=0,
                    reason='Requires paired ordinary engineering execution. No credit from calibration.'))


def comparison(ref, body, typed=None):
    baseline = ref.score(body)
    revised = dimensions(ref, body, typed)
    return dict(view_sha256=digest(body), legacy=dict(version=baseline['version'], counts=baseline['counts'],
                known_precision=baseline['known_precision']), calibrated=revised)


def amendments(ref, complete):
    """Counterfactuals on a known complete interchange, never independent reads.

    Scope is derived from the matched technical premises. Use every applicable
    document occurrence individually and preserve unrelated vector fields.
    """
    cases = {}
    first = min((i for i,r in enumerate(complete['claims'])
                 if canonical_quantity(r['quantity'])=='output_voltage'
                 and '25 C' in r['conditions'] and 'dc' in signature(r)[5]),
                key=lambda i: len(ref.docs[complete['claims'][i]['doc']]))
    for label, temp in (('degree','25 °C'), ('celsius','25 Celsius'), ('ambiguous','25'),
                        ('wrong_scale','25 °F'), ('battery','25 C-rate')):
        changed = cases[label] = deepcopy(complete)
        terms = changed['claims'][first]['conditions']
        terms[terms.index('25 C')] = temp
    for name, quantity in (('plain','output voltage'), ('qualified','DC output voltage'),
                           ('novel','uncatalogued voltage statistic')):
        changed = cases['extra_'+name] = deepcopy(complete)
        changed['claims'].append(dict(changed['claims'][first], quantity=quantity, value='52.9'))
    for name, term in (('domain','DC output voltage'), ('opposite','AC output voltage')):
        changed = cases[name] = deepcopy(complete)
        changed['claims'][first]['quantity'] = term
    changed = cases['value_role'] = deepcopy(complete)
    next(s for s in changed['claims'][first]['sites'] if s['role']=='primary')['role'] = 'value'
    for key in complete['unknowns']:
        changed = cases['shift_'+key] = deepcopy(complete)
        changed['unknowns'][key][4][0] += .001
    prose = complete['procedure']
    cases['procedure_paraphrase'] = dict(complete, procedure=prose.replace('confirm','verify')
                    .replace('trace','follow').replace('Log','Record'))
    parts = prose.split('. ')
    require(len(parts)>2, 'Need at least two ordered steps')
    reordered = [*parts[:-2], parts[-1].rstrip('.'), parts[-2]+'.']
    cases['procedure_reordered'] = dict(complete, procedure='. '.join(reordered))
    for key, idx, loc in ref.alternatives():
        changed = cases['alternate_'+key] = deepcopy(complete)
        source = {k:v for k,v in ref.rows[key].items() if k!='spec'}
        changed['claims'][changed['claims'].index(source)]['sites'][idx] = loc
    return cases


def response_view(document, raw, metrics=None):
    """Read an independently sealed partial submission with no answer key."""
    row = decode_observations(raw)
    claims = [grounded_view(document, c, row['contexts'], metrics) for c in row['claims']]
    return dict(claims=claims, procedures=row['procedures'], uncertainty=row['uncertainties'])


def relation(candidate, anchor):
    """Was the first reading preserved? This tests invariance, never truth."""
    readings, initial = candidate['claims'], anchor['claims']
    same = (len(readings)==len(initial) and
            all(signature(a)==signature(b) for a,b in zip(readings,initial)))
    holds = [r['_issues'] for r in readings]==[r['_issues'] for r in initial]
    cited = all(match_sites(dict(c, sites=locations(c)), [[s] for s in locations(a)],
                            {(c['doc'],s['page']) for s in c['sites']})
                for c,a in zip(readings,initial)) and len(readings)==len(initial)
    procedures = list(map(canonical_procedure, candidate['procedures'])) == list(
                        map(canonical_procedure, anchor['procedures']))
    proposed, first = candidate['uncertainty'], anchor['uncertainty']
    topic = ('page','topic','basis')
    meaning = (len(proposed)==len(first) and
               all(all(c[k]==a[k] for k in topic) for c,a in zip(proposed,first)))
    located = (len(proposed)==len(first) and
               all(intersects(dict(c,role='question'),dict(a,role='question')) for c,a in zip(proposed,first)))
    return dict(same_technical=same, same_sites=cited, same_holds=holds, procedure_preserved=procedures,
                same_uncertainty=meaning, uncertainty_site=located,
                equivalent=all((same,cited,holds,procedures,meaning,located)))


def quote_trace(doc, sites, metrics):
    """Independent local text-layer check only. Never an authority predicate.

    A span centered in the proposed region is reported verbatim. Displayed
    pixels can differ from the text layer, or have no text layer at all.
    """
    trace = []
    for site in sites:
        x,y,w,h = site['box']
        spans = metrics[doc]['survey']['pages'][site['page']-1]['spans']
        text = ' '.join(s['text'] for s in spans for a,b,u,v in [s['box']]
                        if x<=a+u/2<=x+w and y<=b+v/2<=y+h)
        trace.append(dict(site=site, text=text, contains=bool(site['quote']) and site['quote'] in text))
    return trace


def grounded_view(doc, claim, contexts, metrics):
    """A self-consistent answer and invented quotation cannot certify each other.

    Compare to the retained source survey only when it exists. The historical
    vector suite and public interchange probes deliberately have no PDF. Hold
    unverified visual readings for the separate visual evidence route. Never
    rewrite the received quotation or infer that an empty span means blank.
    """
    row = dict(expand_claim(claim, contexts), doc=doc)
    if metrics is not None:
        for i,site in enumerate(row['sites']):
            require(0 < site['page'] <= len(metrics[doc]['survey']['pages']), 'Page outside source')
            if site['quote'] and not quote_trace(doc, [site], metrics)[0]['contains']:
                row['_issues'].append(f'unconfirmed quotation at site {i}')
    return row


def pending_audit(ref, result, metrics):
    """Audit the submitted supports without borrowing a value or a text span.

    The observer uses span centers. Check full intersections separately to
    expose possible layout losses. Even a marked region or a matching answer
    cannot supply missing evidence. These classifications never change score.
    """
    records = []
    for event in result['calibrated']['adjudication']:
        if event['result']!='pending':
            continue
        reading = result['lineage'][event['index']]['expanded']
        doc = reading['doc']
        traces = []
        for trace in quote_trace(doc,reading['sites'],metrics):
            s = trace['site']
            p = s['page']-1
            survey = metrics[doc]['survey']['pages'][p]
            x,y,w,h = s['box']
            overlap = [r['text'] for r in survey['spans'] for a,b,u,v in [r['box']]
                       if x<a+u and a<x+w and y<b+v and b<y+h]
            if not survey['spans']:
                why = 'page_without_positioned_text'
            elif not overlap:
                why = 'region_without_positioned_text'
            elif not trace['text']:
                why = 'check_boundary_spans'
            elif not trace['contains']:
                why = 'missing_or_unconfirmed_quotation'
            elif canonical_role(s['role'])=='primary' and not reading['literal']:
                why = 'text_present_without_literal'
            else:
                why = 'cited_text'
            traces.append(dict(trace, diagnosis=why, intersection=overlap,
                          unlocated=survey['unlocated'], render=metrics[doc]['renders'][p]['display_sha256']))
        missing = next((t for t in traces if t['diagnosis']!='cited_text'),None)
        records.append(dict(index=event['index'], document=doc, source=metrics[doc]['sha256'],
                       cause=missing['diagnosis'] if missing else 'unresolved_interpretation',
                       first_role=missing['site']['role'] if missing else None, sites=traces,
                       holds=event['holds'], occurrence=event['required_site'], matches=event['matches']))
    score = result['calibrated']['precision']
    # A direct observation and another statement citing the same missing
    # region remain independent occurrences. Withhold each submission in
    # turn and both together. Restoration reuses only original sealed rows.
    index = defaultdict(set)
    for record in records:
        for trace in record['sites']:
            if trace['diagnosis']!='cited_text':
                s = trace['site']
                index[(record['document'],s['page'],tuple(s['box']))].add(record['index'])
    withdrawals = []
    for (doc,page,box),ids in index.items():
        if len(ids)<2:
            continue
        trials = []
        for removed in [[n] for n in sorted(ids)]+[sorted(ids),[]]:
            kept = [(i,c['expanded']) for i,c in enumerate(result['lineage']) if i not in removed]
            typed = [row for i,row in kept]
            answer = dict(result['reconstructed'], claims=[legacy_row(row) for row in typed])
            run = dimensions(ref,encode(answer),typed)
            expected = [dict(e,index=i) for i,e in enumerate(
                        e for e in result['calibrated']['adjudication'] if e['index'] not in removed)]
            require(run['adjudication']==expected, 'Unrelated occurrence changed after withdrawal')
            if not removed:
                require(run==result['calibrated'], 'Restored calibration drifted')
            trials.append(dict(withdrawn=removed, occurrences=run['citations']['occurrences'],
                               precision=run['precision'], unchanged=len(expected),
                               restoral=not removed, comparison=digest(encode(run))))
        withdrawals.append(dict(document=doc,page=page,box=list(box),dependent_rows=sorted(ids),trials=trials))
    return dict(pending_occurrences=len(records), pending_specifications=score['pending'],
                causes=dict(Counter(r['cause'] for r in records)), rows=records,
                shared_missing_region_trials=withdrawals)


def cited_literal(row, sites):
    """Rehearse exact inline quantities from the exposed script's primary.

    A response-side helper only. Preserve the exact text including joined
    units and range spelling. Require one unambiguous occurrence. Blank or
    discrepant spans remain visible as mismatches in the contract audit.
    """
    token = row['value']
    if row['unit']:
        # The interchange stores ordered, unsigned intervals with an en dash.
        # The literal must retain the source spelling.
        number = r'\s*(?:to|–|-)\s*'.join(map(re.escape, token.split('–')))
        pattern = r'(?<![\w.+−-])'+number+r'\s*'+re.escape(row['unit'])+r'(?!\w)'
        matches = [m.group() for s in sites if canonical_role(s['role'])=='primary'
                   for m in re.finditer(pattern,s['quote'])]
        if len(matches)==1:
            return matches[0]
    return token if any(canonical_role(s['role'])=='primary' and s['quote'].strip()==token
                        for s in sites) else ''


def independent_trials(ref, independent, metrics, arms):
    """Freeze first, then assess in the order in which they were authored.

    Predictions are read only for the report. Neither comparator reads them.
    Each partial answer stays partial. Compare to the first reading of that
    kind and document as well as to the full archived obligations.
    """
    records, anchors = {}, {}
    for row in independent['responses']:
        doc, body = row['document'], encode(row['raw'])
        name = doc+'/'+row['id']
        require(name not in records and doc in arms, 'Duplicate or unplanned calibration response')
        candidate = response_view(doc, body, metrics)
        kind = tuple(k for k,v in candidate.items() if v)
        key = (doc,kind)
        anchor_id, anchor = anchors.setdefault(key,(name,candidate))
        # The older format cannot express all of the current typed fields.
        # Preserve the full original and show the resulting loss explicitly.
        view = dict(finished=row['raw']['finished'], claims=[], held=[], unknowns={},
                    pages={doc:{str(s['page']):TAGS[s['kind']] for s in row['raw']['pages']}})
        traces = []
        for claim in candidate['claims']:
            view['claims'].append(legacy_row(claim))
            traces.append(dict(holds=claim['_issues'], source=quote_trace(doc,claim['sites'],metrics)))
        for i,item in enumerate(candidate['uncertainty']):
            matches = [k for k,v in ref.gold['unknowns'].items() if v[:3]==[doc,item['page'],item['topic']]]
            label = matches[0] if len(matches)==1 else 'unmatched.'+str(i)
            view['unknowns'][label] = [doc,item['page'],item['topic'],item['basis'],item['box']]
        if candidate['procedures']:
            view['procedure'] = ' '.join(candidate['procedures'])
        audit = comparison(ref,encode(view),candidate['claims'])
        records[name] = dict(sha256=digest(body), contract=OBSERVATIONS, compliant=True, anchor=anchor_id,
                  prediction=row['prediction'], relative=relation(candidate,anchor), literal_audit=traces,
                  comparison_view=view, full_inventory=audit,
                  plan_replays=replay_arms(ref, doc, body, arms[doc], audit, view, metrics))
    return records


def legacy_row(claim):
    return {key:claim[key] for key in ('doc','model','quantity','value','unit','conditions','restrictions')} | {
        'sites':[{key:s[key] for key in ('page','role','box')} for s in claim['sites']]}


def replay_arms(ref, doc, raw, tasks, audit, view, metrics=None):
    replays = []
    for task in tasks:
        require(task['pdf_sha256']==ref.gold['sha256'][doc], 'Mismatched publication arm')
        observed = response_view(doc, raw, metrics)
        require([legacy_row(c) for c in observed['claims']]==view['claims'], 'Arm lineage drift')
        score = comparison(ref,encode(view),observed['claims'])
        require(score==audit,'Reader label changed score')
        replays.append(dict(request=task['key'], model=task['model'], reply=digest(raw),
                            comparison=digest(encode(score))))
    return replays


def calibrate(ref, independent, metrics, proposal, historical, controls, replies):
    """Bind the exact same calibration bytes to every eligible model plan."""
    tasks = proposal['tasks']
    docs = {doc:[t for t in tasks if t['doc']==doc] for doc in ref.docs}
    require(all(len({t['model'] for t in rows})==len(rows)==4 for rows in docs.values()),
            'Need all four comparison arms')
    capacity = {}
    for task in tasks:
        n = len(replies[task['key']])
        proxy = ceil(n/3)
        capacity[task['key']] = dict(document=task['doc'], reply_bytes=n, visible_proxy=proxy,
            proxy_plus_reasoning=proxy+task['reasoning'], limit=task['output']['limit'],
            proxy_margin=task['output']['limit']-proxy-task['reasoning'], provider_tokens=None,
            completion_guaranteed=False)
    return dict(version=VERSION, observations=OBSERVATIONS, scripted=True, capacity=capacity,
                historical={name:comparison(ref,body) for name,body in historical.items()},
                exposed_controls={name:comparison(ref,encode(view)) for name,view in controls.items()},
                independent=independent_trials(ref, independent,metrics,docs),
                independent_origin=independent['origin'], engineering=None, ranking=None,
                authority=0)
