"""Independent research controls. No ingestion, provider, authority or product-store imports."""
from collections import Counter, defaultdict
from math import isfinite
import json
import re

from owner_review import digest, require
from observation_contract import CONTRACT, canonical_condition

ISSUES = tuple(CONTRACT['forms']['checks'])
KINDS = tuple(CONTRACT['kinds'])
# Version the human decision independently of the frozen technical identity,
# workload sampler and scoring strata. Old sealed reviews keep their earlier
# action set and mandatory explanation rules when replayed.
OPTIONAL_NOTES = 'maintainer.v1'
REQUIRED_NOTES = 'maintainer.v2'
SCOPED_DISPUTES = 'maintainer.v3'
DECISION_CONTRACT = 'maintainer.v4'
LEGACY_ACTIONS = ('confirm', 'correct', 'insufficient', 'clarification')
ACTIONS = ('confirm', 'correct', 'reject', 'insufficient')
# Three routine checks and two unoccupied bands bound the extra inspection
# effort per publication. Mandatory disputes and exceptions have no quota.
SAMPLING = {'version': 'risk.bands.v7', 'bands': 3, 'agreements': 3, 'empty': 2}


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
    fields(doc, 'rendered_pages claims' + (' absences' if 'absences' in doc else ''))
    require(all(type(x) is int for x in items(doc['rendered_pages'])) and
            doc['rendered_pages'] == list(range(1, pages + 1)), 'Incomplete page coverage')
    for row in items(doc['claims']):
        validate_claim(row, pages)
    # A repeated heading on every page cannot stand in for reading every page.
    # Each page needs a primary observation or an explicit, bounded search.
    covered = {row['evidence'][0]['page'] for row in doc['claims']
               if row['kind'] != 'unavailable'}
    for entry in items(doc.get('absences', [])):
        fields(entry, 'page locator reason')
        page = entry['page']
        require(type(page) is int and 1 <= page <= pages and page not in covered
                and text(entry['locator']) and text(entry['reason']), 'Invalid absence declaration')
        covered.add(page)
    require(len(covered) == pages, 'Unaccounted page or empty inventory before disclosure')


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


# Keep a closed scalar grammar. Consume the entire expression or preserve
# it verbatim. Never strip modifiers, negate signs, fold SI case, reorder
# prose tokens or convert units to obtain apparent agreement.
NUMBER = r'[+-]?(?:\d+(?:\.\d+)?|\.\d+)'
BASIS = r'(?:rated|nominal|continuous|peak|maximum|minimum|typical)'
QUALIFIER = r'(?:<|>|<=|>=|≤|≥|=|±|~)'


def scalar(row):
    unit = row['unit']
    if row['kind'] != 'rating' or not unit or unit != unit.strip():
        return None
    token = rf'(?P<op>{QUALIFIER})?\s*(?P<number>{NUMBER})\s*{re.escape(unit)}'
    # Keep printed signs and precision separately, including where one
    # interpretation disagrees with the literal. Only the grammar words
    # are case-insensitive.
    match = re.fullmatch(
        rf'(?:(?P<before>(?i:{BASIS}))\s+(?:(?i:at|of)\s+)?)?{token}'
        rf'(?:\s+(?P<after>(?i:{BASIS})))?', row['meaning'].strip())
    if not match or (match['before'] and match['after']):
        return None
    return dict(value=match['number'], operator=match['op'],
                basis=(match['before'] or match['after'] or '').lower(), unit=unit)


# Fold only the role and quantity vocabulary of a complete descriptor.
# Preserve opaque channel codes, punctuation, SI unit case and model tokens.
PROPERTY = {'A':'current', 'V':'voltage', 'W':'power', 'Ah':'capacity',
            'Wh':'capacity', 'Hz':'frequency'}
ROLE = r'(?i:input|output|channel|port|terminal)'
DESCRIPTOR = re.compile(rf'(?:(AC|DC) )?({ROLE})(?: ([A-Za-z]|\d+))?'
                        r'(?: ((?i:current|voltage|power|capacity|frequency)))?')


def descriptor(text):
    m = DESCRIPTOR.fullmatch(text.strip())
    if not m:
        return text
    return dict(domain=m[1], role=m[2].lower(), channel=m[3],
                property=m[4].lower() if m[4] else None)


def ownership(row):
    """Identify an independently checkable printed owner, or abstain.

    A numeric/letter channel is significant even when the two readers
    independently make the same transposition. Never parse the next
    measured quantity as an endpoint label.
    """
    concept = descriptor(row['concept'])
    if not isinstance(concept,dict) or not concept['property']:
        return 'unknown'
    e = row['evidence'][0]
    place = descriptor(e['locator'])
    printed = re.match(rf'^(?:(AC|DC)\s+)?({ROLE})\b(?:\s+([A-Za-z]|\d+)\b'
                       r'(?!\s*(?:V|A|W|Ah|Wh|Hz)\b))?',e['passage'].strip())
    if not printed:
        return 'unknown'
    observed = dict(domain=printed[1],role=printed[2].lower(),channel=printed[3])
    if any(concept[k] and v and concept[k]!=v for k,v in observed.items()):
        return 'contradiction'
    if not isinstance(place,dict):
        return 'unknown'
    if any(place[k] and concept[k] and place[k]!=concept[k] for k in concept):
        return 'contradiction'
    if (observed['channel']!=concept['channel'] or place['channel']!=concept['channel']
            or observed['domain']!=concept['domain'] or place['role']!=concept['role']
            or PROPERTY.get(row['unit']) != concept['property']):
        return 'unknown'
    return 'bound'


def printed_member(row):
    """An affirmative independent measurement can share a table row."""
    q = scalar(row)
    if not q:
        return None
    # Independent printed dimensions defeat a forced choice even when a
    # heading is opaque. They do not establish ownership or corroboration.
    prop = PROPERTY.get(q['unit'])
    passage = row['evidence'][0]['passage']
    atom = re.escape(q['value'])+r'\s*'+re.escape(q['unit'])
    if not re.search(r'(?<![\w.+-])'+atom+r'(?!\w)',passage):
        return None
    return prop


def technical(row):
    # One definition for grouping, decisions, corrected identities and scoring.
    # Natural-language residuals require adjudication. A scope noun is
    # redundant only when the same rating basis is established independently.
    result = {k: v for k,v in row.items() if k != 'evidence'}
    # Fold only complete standalone thermal conditions in the research
    # identity. Preserve prose restrictions and opaque model labels verbatim.
    result['restrictions'] = sorted(set(row['restrictions']))
    result['conditions'] = sorted(set(
        canonical_condition(s) if re.fullmatch(r'[−+-]?\d+(?:\.\d+)?\s*(?:°\s*C|Celsius|deg C)',s)
        else s for s in row['conditions']))
    result['concept'] = descriptor(row['concept'])
    quantity = scalar(row)
    if quantity:
        result['meaning'] = quantity
        endpoint = re.fullmatch(r'(input|output)( rating)?', row['scope'].strip(), re.I)
        if endpoint and (not endpoint[2] or quantity['basis'] == 'rated'):
            result['scope'] = {'endpoint': endpoint[1].lower()}
    return result


def meaning(row):
    return hash_of(technical(row))


def slot(row):
    value = technical(row)
    q = scalar(row)
    return hash_of([value['subject'], value['concept'], value['scope'], value['conditions'],
                    value['kind'], q and q['basis']])


def routine(row):
    # Sample only uncomplicated, direct readings. Free interpretations,
    # safety exceptions, limits and qualifications always get inspection.
    if row['conditions'] or row['restrictions'] or text(row['uncertainty']):
        return False
    if len(row['evidence']) != 1:
        return False
    if row['kind'] in ('description','identification'):
        return (row['concept'].lower().startswith(('label','identifier')) and not row['unit'] and row['literal'] == row['meaning'] and
                re.fullmatch(r'[A-Za-z]+', row['meaning']) is not None and
                row['literal'] == row['evidence'][0]['passage'].strip())
    q = scalar(row)
    if ownership(row) != 'bound':
        return False
    properties = PROPERTY
    if not (q and not q['operator'] and q['basis'] in ('rated','nominal')
            and q['unit'] in properties and
            isinstance(technical(row)['scope'], dict)):
        return False
    # Limit sampling to simple tabulated observations with an explicit
    # manufacturer basis. Anything outside this vocabulary is review work.
    e = row['evidence'][0]
    atom = re.escape(q['value']) + r'\s*' + re.escape(q['unit'])
    if not re.fullmatch(atom, row['literal'].strip()):
        return False
    tokens = re.findall(r'[A-Za-z]+|[^\sA-Za-z\d]', row['concept']+' '+e['locator']+' '+e['passage'])
    allowed = {'input','output','current','voltage','power','frequency','capacity',
               'channel','port','dc','ac','rating',q['basis'],'at','of',':','.',q['unit'].lower()}
    endpoint = technical(row)['scope']['endpoint']
    words = {x.lower() for x in tokens}
    return (words <= allowed and
            words & set(properties.values()) == {properties[q['unit']]} and
            words & {'input','output'} == {endpoint} and
            re.search(r'\b'+endpoint+r'\b',e['passage'],re.I) is not None and
            len(re.findall(r'(?<!\w)'+NUMBER+r'\s*(?:V|A|W|Hz|Ah|Wh)\b', e['passage'])) == 1 and
            re.search(r'\b'+q['basis']+r'\b',e['passage'],re.I) is not None and
            re.search(r'(?<![\w.+-])'+atom+r'(?!\w)',e['passage']) is not None)


def overlaps(left, right):
    if left['page'] != right['page']:
        return False
    x, y, w, h = left['box']
    u, v, s, t = right['box']
    return max(x, u) < min(x+w, u+s) and max(y, v) < min(y+h, v+t)


def aligned(a, b):
    # Match primary and secondary printed locations, including geometry.
    # Even identical words in disjoint variant columns are not corroboration.
    def matches(x, y):
        return (descriptor(x['locator']) == descriptor(y['locator']) and x['passage'] == y['passage']
                and overlaps(x,y))
    aa, bb = a['evidence'], b['evidence']
    return (matches(aa[0],bb[0]) and
            all(any(matches(x,y) for y in bb) for x in aa) and
            all(any(matches(x,y) for x in aa) for y in bb))


def sample(rows, source, group):
    # Sample only after the first reads and challenges are sealed. Using the
    # original digest and stable IDs keeps random seeds and row order out.
    return sorted(rows, key=lambda k: hash_of([source, group, k]))[:SAMPLING[group]]


def applicable_points(claims):
    """Separate printed operating points from incompatible readings of one point.

    The primary region may cover a whole sentence or table row. Require a
    literal scalar and its distinct applicability witness in the same clause.
    Ambiguity stays mandatory. Co-location never establishes a second basis.
    """
    witnesses = []
    for c in claims:
        q = scalar(c)
        if not q or not printed_member(c):
            return False
        line = c['evidence'][0]['passage']
        value = re.escape(q['value']) + r'\s*' + re.escape(q['unit'])
        clauses = [part for part in re.split(r'[,;\n|]',line)
                   if re.search(r'(?<![\w.+-])'+value+r'(?!\w)',part)]
        # Do not borrow a qualifier from another value in the same cell.
        if len(clauses)!=1 or len(re.findall(r'(?<![\w.])'+NUMBER+r'\s*'+
                re.escape(q['unit'])+r'(?!\w)',clauses[0]))!=1:
            return False
        def visible(term):
            return term.strip() and any(re.search(r'(?<!\w)'+re.escape(term.strip())+r'(?!\w)',v)
                                        for v in clauses)
        # Only the closed basis vocabulary folds case. Preserve opaque
        # mode and model codes, units, qualifiers and conditions exactly.
        basis = q['basis']
        printed = basis and any(re.search(r'\b'+basis+r'\b',v,re.I) for v in clauses)
        witnesses.append(dict(basis=basis if printed else None,
            scope=technical(c)['scope'] if visible(c['scope']) else None,
            conditions=tuple(sorted(set(c['conditions']))) if c['conditions'] and
                all(visible(x) for x in c['conditions']) else None,
            concept=descriptor(c['concept']) if visible(c['concept']) else None))
    # Require a positive distinction on both sides for every pair. A lost
    # qualifier is a dispute, not a second confirmed rating.
    return all(any(a[k] and b[k] and a[k]!=b[k] for k in a)
               for i,a in enumerate(witnesses) for b in witnesses[i+1:])


def heading_witness(claim):
    """Find an exact common printed heading for review, never for automatic agreement.

    A reader can normalize the capitalization of an opaque heading in both
    the concept and its locator. Without a single case-sensitive original
    behind them this is unsafe: circuit codes can differ only by case.
    Require the same interpretation and all the same evidence, including
    geometry and footnotes. Retain the original keys for adjudication.
    """
    e = claim['evidence'][0]
    label = e['locator']
    words = claim['concept']
    if (not label or not (words == label or words.startswith(label + ' ')) or
            not isinstance(descriptor(words), str)):
        return None
    matches = list(re.finditer(r'(?<!\w)' + re.escape(label) + r'(?!\w)',
                              e['passage'], re.IGNORECASE))
    if len(matches) != 1:
        return None
    heading = matches[0].group()
    return hash_of(dict(claim, concept=heading + words[len(label):],
                        evidence=[dict(e, locator=heading), *claim['evidence'][1:]]))


def alternatives(rows):
    """One explicit choice for incompatible readings of one printed assertion.

    This is a presentation group only. Distinct technical identities remain in
    the ledger. Multiple readings by one reader may be simultaneous or
    conditioned assertions and retain separate judgments. No transitive fuzzy
    matching of neighbouring cells.
    """
    candidates = defaultdict(list)
    witnesses = defaultdict(list)
    for key,row in rows.items():
        witness = heading_witness(row['claim'])
        if witness:
            witnesses[witness].append(key)
    # Never split an existing competing-value group to resolve a label.
    for key, row in rows.items():
        e = row['claim']['evidence'][0]
        candidates[(e['page'],hash_of(descriptor(e['locator'])),e['passage'])].append(key)
    independent = {keys[0] for keys in candidates.values() if len(keys)==1}
    for witness,keys in witnesses.items():
        if len(keys)>1 and set(keys)<=independent:
            candidates[witness]=keys
    result = dict(rows)
    for location,keys in candidates.items():
        if len(keys) < 2:
            continue
        # Same pixels do not prove exclusion. Keep different quantities
        # (and distinct kinds) available for joint confirmation. Unknown
        # semantics are reviewed separately unless the same slot is disputed.
        claims = [rows[k]['claim'] for k in keys]
        if (len({c['kind'] for c in claims}) != 1 or
            len({prop for c in claims if (prop := printed_member(c))}) > 1 or
            applicable_points(claims) or
            (location not in witnesses and
             len({hash_of(descriptor(c['concept'])) for c in claims})>1 and
             any(not scalar(c) for c in claims))):
            continue
        counts = Counter(side for key in keys for side in
                         {name[0] for name in rows[key]['readings']})
        if counts['A'] > 1 or counts['B'] > 1 or counts['C'] > 1:
            continue
        if not all(overlaps(rows[x]['claim']['evidence'][0],rows[y]['claim']['evidence'][0])
                   for x in keys for y in keys):
            continue
        # A challenge can introduce a second fact even on the same line.
        # Only a targeted alternative belongs in a first-read dispute.
        if any(not any(name[0] in 'AB' for name in rows[k]['readings'])
               and not any(set(v['targets']) & set(rows[j]['readings'])
                           for v in rows[k]['challenge'] for j in keys) for k in keys):
            continue
        alias = hash_of(['choice', sorted(keys)])
        options = {k: rows[k]['claim'] for k in sorted(keys)}
        first = dict(result[keys[0]])
        first.update(id=alias, alternatives=options, agreement=False,
                     contradictory_choices=sorted(k for k,v in options.items() if ownership(v)=='contradiction'),
                     reasons=['Choose one interpretation or hold the disputed passage'] +
                             sorted({reason for k in keys for reason in rows[k]['reasons']}),
                     readings={n:r for k in keys for n,r in rows[k]['readings'].items()},
                     challenge=[c for k in keys for c in rows[k]['challenge']],
                     related=sorted(set().union(*(result[k]['related'] for k in keys))-set(keys)))
        for k in keys:
            result.pop(k)
        for row in result.values():
            row['related'] = sorted({alias if x in keys else x for x in row['related']})
        result[alias] = first
    return result


def reconcile(binding, left, right, challenge, *, inspected_pages=()):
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
    slots = {k: slot(readings[ns[0]]) for k,ns in groups.items()}
    primary = {k: tuple(readings[ns[0]]['evidence'][0][field]
                        for field in ('page','locator','passage')) for k,ns in groups.items()}
    for key, names in sorted(groups.items()):
        row = readings[names[0]]
        sources = {n: readings[n] for n in names}
        agreed = key in a & b and all(aligned(row, x) for n,x in sources.items()
                                      if not n.startswith('C'))
        reasons = []
        if not agreed:
            reasons.append('Different evidence' if key in a & b else
                           'First reported on challenge' if key not in a | b else 'One reader only')
        if any(ownership(x)=='contradiction' for x in sources.values()):
            reasons.append('Assigned endpoint conflicts with printed owner. Correct or hold.')
        if row['subject'] != binding['identity']['model']:
            reasons.append('Check model ownership')
        if text(row['uncertainty']) or row['kind'] == 'unavailable':
            reasons.append('Uncertain or unavailable')
        if any(issues[n] for n in names):
            reasons.append('Challenged')
        # Preserve competing assertions individually. Different conditions may be
        # legitimate alternatives, never collapse them or vote on a common value.
        # Link printed alternatives and conflicts by their primary location.
        # A shared title or variant header is not a conflict between every
        # pair of cells in a table.
        related = [k for k, ns in groups.items() if key != k and
                   (slots[key] == slots[k] or primary[key] == primary[k])]
        if related:
            reasons.append('Check alternative, contradiction or lost qualification')
        if not all(routine(item) for item in sources.values()):
            reasons.append('Engineering exception or interpretation outside routine scope')
        if not reasons:
            eligible.append(key)
        rows[key] = dict(id=key, claim=row, contradiction=ownership(row)=='contradiction',
                         readings=sources, related=sorted(related), agreement=agreed,
                         challenge=[issue for n in names for issue in issues[n]], reasons=reasons)

    matched = sorted(k for k in a & b if rows[k]['agreement'])
    competing = sorted([k, peer] for k in groups for peer in rows[k]['related'] if k < peer)
    rows = alternatives(rows)
    for key in sample(eligible, source, 'agreements'):
        rows[key]['reasons'].append('Predetermined agreement sample')
    empty = {f'p{page}-band{band+1}': (page, band)
             for page in range(1, pages+1) for band in range(SAMPLING['bands'])
             if page not in inspected_pages and (page, band) not in occupied}
    # The display renderer accounts for every band and samples only
    # unclaimed visible content. QA samples are never maintainer actions.
    # Stable identities rather than count differences. Challenge additions never
    # enter either original reader's score.
    return dict(binding=binding, rows=rows, metrics=dict(
        workload=dict(disputes=sum('alternatives' in r for r in rows.values()),
                      routine=len(eligible), sampled=min(len(eligible),SAMPLING['agreements']),
                      required=sum(bool(r['reasons']) for r in rows.values())),
        first_only=sorted(a-b), second_only=sorted(b-a), shared_meanings=sorted(a & b),
        matched_evidence=matched,
        duplicate_occurrences=len(original)-len(a)-len(b),
        challenge_only=sorted(set(groups)-a-b), empty_candidates=len(empty),
        competing_pairs=competing,
        challenge_categories=dict(Counter(x['category'] for x in challenge['findings']))))


# A premise is tied to evidence, not a keyword in the operator's note.
from pathlib import Path
REASON_FILE=Path(__file__).resolve().parents[1]/'data'/'ingestion'/'review-reasons.json'
REASONS=json.loads(REASON_FILE.read_bytes())


def names(sentence, term):
    # Opaque identifiers are case sensitive. Part X, X-A and X1 are different.
    return bool(term and re.search(r'(?<![\w-])'+re.escape(term)+r'(?![\w-])', sentence))


def same_site(a,b):
    # Two narrow crops can straddle the same heading. A shared edge or a
    # broad enclosing page is insufficient. Require both centres inside.
    def contains(box, other):
        x,y,w,h=box
        u,v,s,t=other
        return x<u+s/2<x+w and y<v+t/2<y+h
    return (a['page']==b['page'] and contains(a['box'],b['box']) and
            contains(b['box'],a['box']))


def premise_sites(c):
    """Role of a passage within the reading, independent of locator wording."""
    for index,e in enumerate(c['evidence']):
        passage=' '.join(e['passage'].split())
        if not index:
            yield 'statement',passage,e
            continue
        # A printed heading can identify a model and constrain all values
        # beneath it. Preserve each applicable role independently.
        if names(passage,c['subject']):
            yield 'owner',passage,e
        if any(names(q,passage) or names(passage,q) for q in c['restrictions']):
            yield 'restriction',passage,e
        if (any(names(q,passage) or names(passage,q) for q in c['conditions']) or
            any(names(q,measured) for q in c['conditions']
                for measured in re.findall(rf'{NUMBER}\s*(?:deg\s+|°)?[A-Za-z]+\b',passage))):
            yield 'qualification',passage,e


def shared_premises(rows):
    """Direct, typed provenance edges. Do not take a transitive closure.

    A current and voltage can share a heading without sharing their digit,
    unit, or a footnote attached only to current. A repeated claim is one
    assertion but its independently cited passages remain separate sites.
    """
    by_passage=defaultdict(list)
    by_model=defaultdict(list)
    edges=defaultdict(set)
    proof=defaultdict(set)

    def link(left,right,issues,why):
        if left==right:return
        for a,b in [(left,right),(right,left)]:
            edges[a,b].update(issues)
            proof[a,b].add(why)

    for key,row in rows.items():
        row.update(dependencies={},dependency_evidence={})
        if not row.get('claim') or row.get('quality_only'):continue
        binding=row['binding']
        invalid={e.get('reader') for e in row.get('quality_holds',[])}
        for reader,c in row.get('readings',{}).items():
            if reader in invalid:continue
            identity=binding['identity']
            owner=(identity.get('manufacturer'),identity.get('part'),c['subject'])
            by_model[owner].append((key,c,binding['sha256']))
            for kind,passage,e in premise_sites(c):
                family=(binding['sha256'],c['subject'],e['page'],passage,kind)
                for other,prior,previous in by_passage[family]:
                    if not same_site(prior,e):continue
                    issues={'applicability','unavailable'}
                    if kind in ('statement','owner'):issues.update(['model','heading','column'])
                    if kind!='owner':issues.add('condition')
                    if kind=='restriction' or (kind=='statement' and any(
                            item['kind']=='restriction' or any(names(passage,q) for q in item['restrictions'])
                            for item in (c,previous))):
                        issues.add('restriction')
                    link(key,other,issues,f"Shared {kind} on page {e['page']} · {passage}")
                by_passage[family].append((key,e,c))

    for owner,entries in by_model.items():
        for key,c,source in entries:
            # Require an explicit cited identifier in the qualification and
            # the corresponding named restriction. A locator, shared page
            # number, repeated unit or coincidentally equal value won't do.
            for e in c['evidence'][1:]:
                refs=re.findall(r'(?<![\w-])[A-Za-z]+-?\d+[A-Za-z]*(?![\w-])',e['passage'])
                for ref in refs:
                    if ref==c['subject'] or not any(names(q,ref) for q in c['conditions']+c['restrictions']):
                        continue
                    for other,related,target in entries:
                        if not names(related['concept'],ref):continue
                        if target==source:
                            if not any(same_site(v,e) for v in related['evidence']):continue
                        elif (not owner[0] or not owner[1] or
                              not any(names(v['passage'],ref) and names(v['passage'],c['subject'])
                                      for v in related['evidence'])):
                            continue
                        link(key,other,{'condition','restriction','applicability','unavailable'},
                             f"Named qualification {ref} · page {e['page']}")
    for (a,b),types in sorted(edges.items()):
        rows[a]['dependencies'][b]=sorted(types)
        rows[a]['dependency_evidence'][b]=sorted(proof[a,b])
    return rows


def disputes(rows, key, code):
    if code=='source':
        # One sealed source per research publication. A separately retained
        # edition or document cannot inherit this source dispute.
        return {k for k,r in rows.items() if k!=key and r.get('claim') and not r.get('quality_only')
                and rows[key]['publication']==r['publication']}
    if code=='revision':
        return {k for k,r in rows.items() if k!=key and r.get('claim') and not r.get('quality_only')
                and rows[key]['binding']['sha256']==r['binding']['sha256']}
    return {k for k,reasons in rows[key].get('dependencies',{}).items() if code in reasons}


def apply_disputes(queue, actions, results):
    # Evaluate the complete current snapshot after collecting all decisions.
    # Preserve the selected action even when a shared premise suspends credit.
    for key,action in sorted(actions.items()):
        code=action.get('issue')
        if not code:continue
        affected=disputes(queue['rows'],key,code)
        exceptions=action.get('independent',{})
        require(isinstance(exceptions,dict) and set(exceptions)<=affected and
                all(text(note) for note in exceptions.values()),'Explain independent support for each exception')
        results[key].update(issue=code,independent=exceptions,affected=sorted(affected-set(exceptions)))
        for target in sorted(affected-set(exceptions)):
            if target not in results:continue
            r=results[target]
            r.setdefault('disputes',[]).append(dict(key=key,issue=code))
            if r['status'] in ('human_confirmed','independently_corroborated'):
                r.update(status='unresolved',remaining=1)
    return results

def decisions(queue, review, *, draft=False):
    """Validate a local draft against the same evidence as a final judgment.

    A draft returns only its explicit choices. In particular, it cannot supply
    an unsampled agreement, implicit disposition or scoring denominator.
    """
    fields(review, 'queue actions effort reviewer')
    require(hash_of(queue) == review['queue'] and text(review['reviewer']), 'Stale or unsigned review')
    current = 'decision_contract' in queue
    scoped=queue.get('decision_contract') in (SCOPED_DISPUTES,DECISION_CONTRACT)
    require(not current or scoped or queue['decision_contract'] in (OPTIONAL_NOTES, REQUIRED_NOTES), 'Unknown decision contract')
    measure(review['effort'])
    actions = review['actions']
    pending = {k for k, row in queue['rows'].items() if row['reasons']}
    require(isinstance(actions, dict) and (actions or not pending) and set(actions) <= pending
            and (draft or set(actions) == pending), 'Incomplete or foreign actions')
    results = {}
    for key, row in queue['rows'].items():
        if draft and key not in actions:
            continue
        if row.get('disposition')=='blank_notice_only' and queue.get('decision_contract')==DECISION_CONTRACT:
            results[key]=dict(status='automatic_absence',value=None,source=row['binding']['sha256'],
                              remaining=0,disposition=row['disposition'])
            continue
        if row.get('quality_only'):
            results[key]=dict(status='unresolved', value=None, source=row['binding']['sha256'],
                              remaining=1,quality_holds=row['quality_holds'])
            continue
        value = row['claim']
        options = row.get('alternatives')
        if key not in pending:
            require(row['agreement'] and value and not options, 'Missing corroboration')
            status = 'independently_corroborated'
        else:
            action = actions[key]
            # The queue hash selects the decision rules. Keep old optional notes
            # replayable without silently filling a gap in a new judgment.
            note = ' reason' if not current or isinstance(action, dict) and 'reason' in action else ''
            extra=''
            if scoped and isinstance(action,dict) and action.get('action') in ('reject','insufficient'):
                require(isinstance(action.get('issue'),str) and action['issue'] in queue.get('reasons',REASONS),
                        'Explain which evidence is disputed')
                extra=' issue'+(' independent' if 'independent' in action else '')
            fields(action, 'action correction' + note + extra + (' selection' if options else ''))
            verb = action['action']
            require(verb in (ACTIONS if current else LEGACY_ACTIONS) and
                    isinstance(action.get('reason', ''), str), 'Invalid action')
            if options:
                selection = action['selection']
                require(selection is None or isinstance(selection, str) and selection in options,
                        'Foreign reading')
                if verb in ('confirm','correct','reject'):
                    require(selection in options, 'Select an interpretation')
                    value = options[selection]
                else:
                    require(selection is None, 'Hold the entire dispute')
                    value = None
            if queue.get('decision_contract') == REQUIRED_NOTES and verb in ('reject','insufficient'):
                why = action.get('reason', '')
                require(any(not ch.isspace() and ch not in '\u200b\ufeff' for ch in why),
                        'Explain the rejection or uncertainty')
            if not current and (verb != 'confirm' or row.get('challenge') or row.get('related') or options):
                require(text(action['reason']), 'Explain the judgment')
            if verb == 'correct':
                require(value is not None and (not current or value['kind'] != 'unavailable'),
                        'Request a new reading of an empty region or unavailable evidence')
                validate_claim(action['correction'], row['binding']['pages'])
                # Edit the interpretation only. A new quote, rectangle or page
                # needs a new reading and cannot inherit this inspection.
                if current:
                    require(action['correction']['evidence'] == value['evidence'],
                            'Correction changed original evidence')
                if queue.get('decision_contract')==DECISION_CONTRACT:
                    require(action['correction']['subject']==value['subject'],
                            'A correction cannot change the cited model')
                require(action['correction'] != value, 'Unchanged correction')
                value = action['correction']
            else:
                require(action['correction'] is None, 'Unexpected correction')
            status = 'human_confirmed' if verb in ('correct', 'confirm') else 'unresolved'
            if verb == 'reject':
                status = 'rejected'
            elif value is None:
                status = 'sample_inspected' if verb == 'confirm' else 'unresolved'
            elif status == 'human_confirmed':
                require(ownership(value)!='contradiction','Correct the printed endpoint or hold')
                require(value['subject'] == row['binding']['identity']['model'] and
                        value['kind'] != 'unavailable' and not text(value['uncertainty']),
                        'Hold ambiguous, absent or wrong-subject evidence')
        results[key] = dict(status=status, value=value, source=row['binding']['sha256'])
        if options:
            results[key]['selection'] = action['selection']
            results[key]['unselected'] = sorted(set(row['alternatives']) - {action['selection']})
        if current and key in pending:
            # Rejecting one reading does not settle its rivals. Rejecting an
            # apparent absence leaves a gap, never a synthetic new assertion.
            remaining = 0
            if status == 'unresolved':
                remaining = len(options) if options else 1
            elif status == 'rejected':
                remaining = (len(options) - 1 if options else
                             int(value is None or value['kind'] == 'unavailable'))
            results[key].update(action=verb, remaining=remaining)
    return apply_disputes(queue,actions,results) if scoped else results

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
        outcomes = Counter()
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
            require(('unavailable' in pair) == ('unavailable' in reasons),
                    'Availability and stage evidence disagree')
            if 'unavailable' in pair:
                metrics['unavailable'].append(key)
            elif 'untested' in pair:
                metrics['unmeasured'].append(key)
            else:
                metrics['compared'].append(key)
                outcomes['_'.join(pair)] += 1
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
                             uses=len(uses), paired_results=dict(outcomes), causes=dict(causes), **metrics)
    return strata
