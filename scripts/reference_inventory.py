"""Independent research controls. No ingestion, provider, authority or product-store imports."""
from collections import Counter, defaultdict
from math import isfinite
import json
import re

from owner_review import digest, require

ISSUES = ('omission', 'quantity', 'sibling', 'restriction', 'conflict', 'scope', 'diagram', 'assumption')
KINDS = ('rating', 'restriction', 'relationship', 'instruction', 'warning', 'option',
         'description', 'identification', 'unavailable')
ACTIONS = ('confirm', 'correct', 'insufficient', 'clarification')
SAMPLING = {'version': 'bands.v1', 'bands': 3, 'agreements': 3, 'empty': 2}


def compact(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()


def hash_of(value):
    return digest(compact_ordered(value))


def compact_ordered(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False,
                      separators=(',', ':')).encode()


def fields(value, keys):
    require(isinstance(value, dict) and set(value) == set(keys.split()), 'Unexpected or missing fields')


def text(value):
    return isinstance(value, str) and bool(value.strip())


def items(value):
    require(isinstance(value, list), 'Expected array')
    return value


def measure(row):
    fields(row, 'seconds micro_usd basis')
    for key in ('seconds', 'micro_usd'):
        v = row[key]
        require(v is None or type(v) is int and v >= 0, 'Expected measured integer or null')
    require(text(row['basis']), 'Describe measurement basis or unknowns')


def validate_claim(row, pages):
    fields(row, 'concept subject literal unit meaning scope conditions restrictions uncertainty kind evidence')
    require(all(text(row[k]) for k in ('concept', 'subject', 'literal', 'meaning', 'scope')),
            'Missing interpretation')
    require(row['kind'] in KINDS and isinstance(row['unit'], str) and
            isinstance(row['uncertainty'], str), 'Missing basis')
    if row['kind'] == 'unavailable':
        require(text(row['uncertainty']), 'Describe the limits of the search')
    for k in ('conditions', 'restrictions'):
        require(all(map(text, items(row[k]))), 'Missing qualification')
    require(items(row['evidence']), 'Missing evidence')
    for e in row['evidence']:
        fields(e, 'page locator passage box')
        require(type(e['page']) is int and 1 <= e['page'] <= pages and
                text(e['locator']) and text(e['passage']), 'Missing source location')
        box = items(e['box'])
        require(len(box) == 4 and all(type(v) in (int, float) and 0 <= v <= 1 and
                                        isfinite(v) for v in box), 'Invalid page coordinates')
        x, y, w, h = box
        require(w > 0 and h > 0 and x + w <= 1 and y + h <= 1, 'Outside the rendered page')


def validate_original(doc, pages):
    fields(doc, 'rendered_pages claims')
    require(all(type(x) is int for x in items(doc['rendered_pages'])) and
            doc['rendered_pages'] == list(range(1, pages + 1)), 'Incomplete page coverage')
    for row in items(doc['claims']):
        validate_claim(row, pages)


def validate_challenge(doc, pair, pages):
    fields(doc, 'sealed_pair checks findings')
    require(doc['sealed_pair'] == pair, 'Wrong first reads')
    require(isinstance(doc['checks'], dict) and set(doc['checks']) == set(ISSUES)
            and all(map(text, doc['checks'].values())), 'Incomplete second pass')
    for item in items(doc['findings']):
        fields(item, 'category reason targets proposal')
        require(item['category'] in ISSUES and text(item['reason']), 'Explain challenge')
        ids = items(item['targets'])
        require(all(text(i) for i in ids) and len(ids) == len(set(ids)), 'Repeated challenge target')
        require(ids or item['proposal'] is not None, 'No challenged reading or omission')
        if item['proposal'] is not None:
            validate_claim(item['proposal'], pages)


def meaning(row):
    # Preserve inequality, case-sensitive units and significant wording. Unequal
    # normalization goes to review. Evidence is compared independently below.
    return hash_of({k: sorted(set(v)) if k in ('restrictions', 'conditions') else v
                    for k, v in row.items() if k != 'evidence'})


def anchors(row):
    return {(v['page'], v['locator'], v['passage']) for v in row['evidence']}


def aligned(a, b):
    # Equal numbers on different table cells are never enough. Allow differences
    # in the margins of two drawn boxes on the same printed statement.
    if anchors(a) != anchors(b):
        return False
    left, right = a['evidence'][0], b['evidence'][0]
    if left['page'] != right['page'] or left['passage'] != right['passage']:
        return False
    x, y, w, h = left['box']
    u, v, s, t = right['box']
    return max(x, u) < min(x+w, u+s) and max(y, v) < min(y+h, v+t)


def sample(rows, source, group):
    # Sample only after the first reads and challenges are sealed. Using the
    # original digest and stable IDs keeps random seeds and row order out.
    return sorted(rows, key=lambda k: hash_of([source, group, k]))[:SAMPLING[group]]


def reconcile(binding, left, right, challenge):
    pages, source = binding['pages'], binding['sha256']
    readings = {}
    for side, doc in [('A', left), ('B', right)]:
        validate_original(doc, pages)
        for i, claim in enumerate(doc['claims']):
            readings[side + str(i)] = claim
    original = set(readings)
    issues = defaultdict(list)
    for i, finding in enumerate(challenge['findings']):
        affected = set(finding['targets'])
        require(affected <= original, 'Unbound challenge')
        if finding['proposal'] is not None:
            name = 'C' + str(i)
            readings[name] = finding['proposal']
            affected.add(name)
        for name in affected:
            issues[name].append(finding)
    groups = defaultdict(list)
    occupied = set()
    for name, row in readings.items():
        groups[meaning(row)].append(name)
        for evidence in row['evidence']:
            _, y, _, height = evidence['box']
            for band in range(SAMPLING['bands']):
                if y < (band + 1) / SAMPLING['bands'] and y + height > band / SAMPLING['bands']:
                    occupied.add((evidence['page'], band))

    def side_ids(side):
        return {key for key, names in groups.items() if any(n.startswith(side) for n in names)}

    a, b = side_ids('A'), side_ids('B')
    rows, eligible = {}, []
    for key, names in sorted(groups.items()):
        row = readings[names[0]]
        sources = {n: readings[n] for n in names}
        agreed = key in a & b and all(aligned(row, x) for x in sources.values())
        reasons = []
        if not agreed:
            reasons.append('Different evidence' if key in a & b else
                           'First reported on challenge' if key not in a | b else 'One reader only')
        if row['subject'] != binding['identity']['model']:
            reasons.append('Check model ownership')
        if text(row['uncertainty']) or row['kind'] == 'unavailable':
            reasons.append('Uncertain or unavailable')
        if any(issues[n] for n in names):
            reasons.append('Challenged')
        # Preserve competing assertions individually. Different conditions may be
        # legitimate alternatives, never collapse them or vote on a common value.
        related = [k for k, ns in groups.items() if key != k and
                   (row['concept'].casefold() == readings[ns[0]]['concept'].casefold() or
                    anchors(row) & anchors(readings[ns[0]]))]
        if related:
            reasons.append('Check alternative, contradiction or lost qualification')
        if row['kind'] not in ('description', 'identification') or row['conditions'] or row[
                'restrictions'] or row['unit'] or re.search(r'\d', row['meaning']):
            reasons.append('Potential engineering consequence')
        if not reasons:
            eligible.append(key)
        rows[key] = dict(id=key, claim=row, readings=sources, related=sorted(related), agreement=agreed,
                         challenge=[issue for n in names for issue in issues[n]], reasons=reasons)

    for key in sample(eligible, source, 'agreements'):
        rows[key]['reasons'].append('Predetermined agreement sample')
    empty = {f'p{page}-band{band+1}': (page, band)
             for page in range(1, pages+1) for band in range(SAMPLING['bands'])
             if (page, band) not in occupied}
    for key in sample(empty, source, 'empty'):
        page, band = empty[key]
        rows[key] = dict(id=key, claim=None, page=page, box=[0, band/SAMPLING['bands'], 1,
                         1/SAMPLING['bands']], reasons=['Apparently empty section sample'])
    # Stable identities rather than count differences. Challenge additions never
    # enter either original reader's score.
    return dict(binding=binding, rows=rows, metrics=dict(
        first_only=sorted(a-b), second_only=sorted(b-a), shared_meanings=sorted(a & b),
        matched_evidence=sorted(k for k in a & b if rows[k]['agreement']),
        duplicate_occurrences=len(original)-len(a)-len(b),
        challenge_only=sorted(set(groups)-a-b), empty_candidates=len(empty),
        competing_pairs=sorted([k, peer] for k in groups for peer in rows[k]['related'] if k < peer),
        challenge_categories=dict(Counter(x['category'] for x in challenge['findings']))))


def decisions(queue, review):
    fields(review, 'queue actions effort reviewer')
    require(hash_of(queue) == review['queue'] and text(review['reviewer']), 'Stale or unsigned review')
    measure(review['effort'])
    actions = review['actions']
    pending = {k for k, row in queue['rows'].items() if row['reasons']}
    require(pending and isinstance(actions, dict) and set(actions) == pending, 'Incomplete or foreign actions')
    results = {}
    for key, row in queue['rows'].items():
        value = row['claim']
        if key not in pending:
            require(row['agreement'] and value, 'Missing corroboration')
            status = 'independently_corroborated'
        else:
            action = actions[key]
            fields(action, 'action reason correction')
            verb = action['action']
            require(verb in ACTIONS and isinstance(action['reason'], str), 'Invalid action')
            if verb != 'confirm' or row.get('challenge') or row.get('related'):
                require(text(action['reason']), 'Explain the judgment')
            if verb == 'correct':
                require(value is not None, 'Request a new reading of an empty region')
                validate_claim(action['correction'], row['binding']['pages'])
                require(action['correction'] != value, 'Unchanged correction')
                value = action['correction']
            else:
                require(action['correction'] is None, 'Unexpected correction')
            status = 'human_confirmed' if verb in ('correct', 'confirm') else 'unresolved'
            if value is None:
                status = 'sample_inspected' if verb == 'confirm' else 'unresolved'
            elif status == 'human_confirmed':
                require(value['subject'] == row['binding']['identity']['model'] and
                        value['kind'] != 'unavailable' and not text(value['uncertainty']),
                        'Hold ambiguous, absent or wrong-subject evidence')
        results[key] = dict(status=status, value=value, source=row['binding']['sha256'])
    return results

def assessment(results, scores):
    """Post-discovery analysis only. Stage diagnosis is explicit and evidence backed."""
    eligible = {k: v for k, v in results.items()
                if v['status'] in ('human_confirmed', 'independently_corroborated')}
    require(set(scores) == set(eligible), 'Missing or extra reference assessment')
    strata = {}
    seen = set()
    for group in ('human_confirmed', 'independently_corroborated'):
        cohort = [k for k, v in eligible.items() if v['status'] == group]
        metrics = {name: [] for name in ['both_missed', 'unavailable', 'restriction_lost',
                                        'unmeasured', 'compared']}
        causes, uses = Counter(), set()
        for key in cohort:
            exact = (eligible[key]['source'], meaning(eligible[key]['value']))
            require(exact not in seen, 'Duplicate resolved assertion')
            seen.add(exact)
            row = scores[key]
            fields(row, 'ordinary independent causes evidence uses restriction_lost')
            require(text(row['evidence']) and type(row['restriction_lost']) is bool, 'Missing audit')
            pair = [row['ordinary'], row['independent']]
            require(all(x in ('found', 'missed', 'untested', 'unavailable') for x in pair), 'Bad outcome')
            reasons = items(row['causes'])
            require(set(reasons) <= {'extraction', 'interpretation', 'validator', 'schema',
                    'consumer', 'unavailable', 'uncertain'}, 'Unknown failure stage')
            if 'unavailable' in pair:
                require('unavailable' in reasons, 'Document missing evidence')
                metrics['unavailable'].append(key)
            elif 'untested' in pair:
                metrics['unmeasured'].append(key)
            else:
                metrics['compared'].append(key)
                if pair == ['missed', 'missed']:
                    metrics['both_missed'].append(key)
            if 'missed' in pair or row['restriction_lost']:
                require(reasons, 'Identify earliest loss')
            if row['restriction_lost']:
                require('unavailable' not in pair and 'untested' not in pair, 'Unsupported restriction loss')
                metrics['restriction_lost'].append(key)
            causes.update(set(reasons))
            for use in items(row['uses']):
                fields(use, 'request alternative decision')
                require(all(map(text, use.values())), 'Unbound operating use')
                uses.add((key, use['request'], use['alternative'], use['decision']))
        strata[group] = dict(denominator=len(cohort), paired_denominator=len(metrics['compared']),
                             uses=len(uses), causes=dict(causes), **metrics)
    return strata
