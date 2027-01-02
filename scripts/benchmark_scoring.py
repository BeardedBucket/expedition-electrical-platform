"""Offline, exposed QA only. A score never approves a reading or establishes source truth.

The exact support denominator remains comparable to the exposed.2 interchange.
A second view credits a reviewed, equivalent site only for technical meaning.
No comparator receives a case name, expected count, reader identity or prior score.
"""
from collections import Counter, defaultdict
from decimal import Decimal
import json
import math
import re

from recovery import digest, encode, require

VERSION = 'exposed.support.v3'


def parse(data):
    """Strict, bounded interchange. Preserve the received bytes before this call."""
    def unique(pairs):
        obj = dict(pairs)
        require(len(obj) == len(pairs), 'Duplicate JSON member')
        return obj

    def invalid(_):
        raise ValueError('Invalid JSON number')

    # Local defensive bounds, not reader capability limits. Allow >10x the
    # present complete rehearsal including a peer. Larger kits need new review.
    require(type(data) is bytes and len(data) <= 4 * 1024 * 1024, 'Oversize or absent response')
    try:
        value = json.loads(data.decode('utf8'), object_pairs_hook=unique, parse_constant=invalid)
        encode(value).decode('utf8')  # reject escaped unpaired surrogates
    except (UnicodeError, RecursionError, OverflowError, json.JSONDecodeError) as error:
        raise ValueError('Unreadable or truncated response') from error
    return value


def fields(row, names, optional=''):
    require(type(row) is dict and set(names.split()) <= row.keys() <= set((names+' '+optional).split()),
            'Missing or unknown field')


def string(value, empty=False):
    require(type(value) is str and len(value) <= 8192 and (empty or value.strip())
            and '\0' not in value, 'Expected bounded text')
    return value


def items(v, limit=256):
    # A location or qualifier list can encompass an entire manual. Cap it
    # separately from the aggregate response to bound comparison work.
    require(type(v) is list and len(v) <= limit, 'Expected bounded list')
    return v


def rectangle(box):
    require(len(items(box)) == 4 and all(type(n) in (float, int) and 0 <= n <= 1
            and math.isfinite(n) for n in box), 'Invalid location')
    x, y, w, h = box
    require(x < x+w <= 1 and y < y+h <= 1 and w*h > 0, 'Empty or outside location')
    return tuple(box)


def magnitude(row):
    # Only equivalences with a defined physical dimension. Preserve other
    # unit strings, inequalities, signed values and unparsed text literally.
    value = string(row['value']).strip()
    unit = string(row['unit'], empty=True)
    match = re.fullmatch(r'([0-9]+(?:\.[0-9]+)?)(?:\s*(?:-|–|to)\s*([0-9]+(?:\.[0-9]+)?))?', value)
    if not match:
        return unit, value
    base, power = {'mV': ('V', -3), 'mA': ('A', -3), 'kA': ('A', 3),
                   'kW': ('W', 3)}.get(unit, (unit, 0))
    # Scientific notation as text avoids rounding long decimals in the
    # caller's decimal context.
    return base, tuple(Decimal(f'{part}e{power}') for part in match.groups() if part)


def meaning(row):
    return (row['model'], row['quantity'].casefold(), magnitude(row),
            tuple(sorted(row['conditions'])), tuple(sorted(row['restrictions'])))


def valid_claim(row, docs, target=False):
    fields(row, 'doc model quantity value unit conditions restrictions sites' + (' spec' if target else ''))
    if target:
        string(row['spec'])
    require(string(row['doc']) in docs, 'Unknown publication')
    string(row['model'])
    string(row['quantity'])
    magnitude(row)
    for field in ('conditions', 'restrictions'):
        for clause in items(row[field]):
            string(clause)
    for site in items(row['sites']):
        fields(site, 'page role box')
        string(site['role'])
        require(type(site['page']) is int and 1 <= site['page'] <= len(docs[row['doc']]), 'Unknown page')
        rectangle(site['box'])
    if target:
        require(sum(s['role'] == 'primary' for s in row['sites']) == 1, 'Ambiguous target location')


def unresolved(value, docs):
    require(len(items(value)) == 5, 'Invalid unknown basis')
    doc, page, topic, reason, box = value
    require(string(doc) in docs and type(page) is int and 1 <= page <= len(docs[doc]), 'Unknown basis page')
    string(topic)
    string(reason)
    rectangle(box)
    return value


def valid_answer(answer, gold, peer=True):
    fields(answer, 'finished claims held pages unknowns', 'procedure later' + (' peer' if peer else ''))
    require(type(answer['finished']) is bool, 'Invalid completion')
    docs = gold['pages']
    pages = answer['pages']
    require(type(pages) is dict and pages.keys() <= docs.keys(), 'Foreign page inventory')
    for doc, tags in pages.items():
        require(type(tags) is dict and all(i in {str(n+1) for n in range(len(docs[doc]))}
                and type(v) is str and v in ('E', 'W', 'F', 'D', 'I') for i, v in tags.items()),
                'Invalid page labels')
    for claim in items(answer['claims'], 4096) + items(answer.get('later', []), 4096):
        valid_claim(claim, docs)
    held = items(answer['held'], 4096)
    require(all(string(i) in gold['rows'] for i in held) and len(set(held)) == len(held), 'Unknown or repeated hold')
    if 'procedure' in answer:
        string(answer['procedure'], empty=True)
    require(type(answer['unknowns']) is dict, 'Invalid uncertainties')
    for key, v in answer['unknowns'].items():
        string(key)
        if type(v) is str:
            string(v)
        elif isinstance(v, dict):
            fields(v, 'action basis')
            require(v['action'] == 'abstain', 'Invalid abstention')
            unresolved(v['basis'], docs)
        else:
            unresolved(v, docs)
    if 'peer' in answer:
        valid_answer(answer['peer'], gold, False)


def intersects(proposed, expected):
    """Frozen vector tolerances only. Never a production pixel or ownership test."""
    if (proposed['page'], proposed['role']) != (expected['page'], expected['role']):
        return False
    a, b, w, h = proposed['box']
    c, d, u, v = expected['box']
    width = max(0, min(a+w, c+u)-max(a, c))
    height = max(0, min(b+h, d+v)-max(b, d))
    return width * height >= max(.70 * u * v, .55 * w * h)


def match_sites(claim, requirements, pages):
    """One-to-one coverage, independent of the order of same-role boxes.

    Each requirement lists its allowed locators. A target with an explicit
    cross-reference has just one for exact coverage. Only the second,
    semantic view can have more than one.
    """
    sites = claim['sites']
    if len(sites) != len(requirements) or any((claim['doc'], s['page']) not in pages for s in sites):
        return False
    options = [[j for j, site in enumerate(sites) if any(intersects(site, loc) for loc in locs)]
               for locs in requirements]
    assigned = {}

    def place(i, used):
        for j in options[i]:
            if j in used:
                continue
            used.add(j)
            if j not in assigned or place(assigned[j], used):
                assigned[j] = i
                return True
        return False

    return all(place(i, set()) for i in sorted(range(len(options)), key=lambda i: len(options[i])))


def address(doc, site):
    return doc, site['page'], tuple(site['box'])


def primary(row):
    return next(s for s in row['sites'] if s['role'] == 'primary')


class Reference:
    def __init__(self, gold):
        fields(gold, 'version sha256 pages rows unknowns extra procedure safety')
        require(gold['version'] == 'exposed.2', 'Unknown answer format')
        self.gold = gold
        self.rows = gold['rows']
        self.docs = gold['pages']
        require(isinstance(self.rows, dict) and self.rows and isinstance(self.docs, dict) and self.docs
                and isinstance(gold['sha256'], dict) and gold['sha256'].keys() == self.docs.keys(),
                'Incomplete answer set')
        for doc, labels in self.docs.items():
            require(re.fullmatch('[a-zA-Z0-9_-]+', string(doc)) and re.fullmatch('[EIWFD]+', string(labels))
                    and re.fullmatch('[0-9a-f]{64}', string(gold['sha256'][doc])), 'Invalid publication')
        string(gold['procedure'])
        string(gold['safety'])
        require(type(gold['unknowns']) is dict, 'Incorrect unknowns')
        for k, unknown in gold['unknowns'].items():
            string(k)
            unresolved(unknown, self.docs)
        self.groups = {}
        self.technical = defaultdict(list)
        self.quantities = set()
        anchors = defaultdict(set)
        supported = defaultdict(list)
        for key, row in self.rows.items():
            valid_claim(row, self.docs, True)
            string(key)
            sig = meaning(row)
            require(self.groups.setdefault(row['spec'], sig) == sig, 'Group mixes different meanings')
            self.technical[row['doc'], sig].append(key)
            self.quantities.add((row['doc'], sig[1]))
            anchors[address(row['doc'], primary(row))].add(row['spec'])
            supported[row['doc'], row['spec']].append(primary(row))
        valid_claim(gold['extra'], self.docs, True)
        require(gold['extra']['spec'] not in self.groups, 'Additional discovery counted in denominator')
        self.required, self.equivalent = {}, {}
        for k, row in self.rows.items():
            self.required[k] = [[site] for site in row['sites']]
            self.equivalent[k] = []
            for site in row['sites']:
                choices = [site]
                # A reviewed exception with a unique, exact printed anchor
                # can also be supported by the same assertion repeated in
                # that publication. Generic overlap or a matching number
                # does not establish repeat support or model applicability.
                refs = anchors.get(address(row['doc'], site), set())
                if site['role'] == 'exception' and len(refs) == 1:
                    group, = refs
                    if self.groups[group][0] == row['model']:
                        choices += [dict(other, role=site['role']) for other in supported[row['doc'], group]
                                    if other['page'] != site['page']]
                self.equivalent[k].append(choices)

    def alternatives(self):
        return [(k, i, choice) for k, sites in self.equivalent.items()
                for i, choices in enumerate(sites) for choice in choices[1:]]

    def _classify(self, data):
        pages = {(doc, int(i)) for doc, tags in data['pages'].items()
                 for i, tag in tags.items() if self.docs[doc][int(i)-1] == tag}
        wrong, exact, alternate, extras = set(), set(), set(), set()
        diagnostics, events = Counter(), []
        for c in sorted(data['claims'], key=encode):
            doc = c['doc']
            sig = meaning(c)
            same = self.technical.get((doc, sig), ())
            loc = [k for k in same if match_sites(c, self.required[k], pages)]
            event = dict(hash=digest(encode(c)), publication=doc)
            if len(loc) == 1:
                k, = loc
                event.update(match=k, result='duplicate' if k in exact else 'exact')
                exact.add(k)
            elif same:
                equivalents = [k for k in same if match_sites(c, self.equivalent[k], pages)]
                if len(equivalents) == 1 and not loc:
                    k, = equivalents
                    alternate.add(k)
                    event.update(match=k, result='alternate', explicit_link=False)
                else:
                    event.update(result='bad_site', candidates=sorted(same))
            elif doc == self.gold['extra']['doc'] and sig == meaning(self.gold['extra']):
                if match_sites(c, [[s] for s in self.gold['extra']['sites']], pages):
                    event.update(result='duplicate' if extras else 'discovery')
                    extras.add(self.gold['extra']['spec'])
                else:
                    event.update(result='bad_site')
            elif (doc, sig[1]) in self.quantities:
                event.update(result='duplicate' if (doc, sig) in wrong else 'wrong')
                wrong.add((doc, sig))
            else:
                event.update(result='unassessed')
            # Keep site-level differences visible even when two cells print
            # the same magnitude. Only an unambiguous printed target allows
            # attributing a mismatch to a particular field.
            candidates = [r for r in self.rows.values() if r['doc'] == doc
                          and any(intersects(site, primary(r)) for site in c['sites'])]
            if len(candidates) == 1:
                diff = [k for k, x, y in zip(('ownership','quantity','value_or_unit','condition','restriction'),
                                              sig, meaning(candidates[0])) if x != y]
                diagnostics.update(diff)
                if diff:
                    event['different'] = diff
            events.append(event)
        kinds = Counter(item['result'] for item in events)
        left = self.rows.keys() - exact
        unknowns = {k: v['basis'] if isinstance(v, dict) else v for k,v in data['unknowns'].items()}
        valid = {k for k,v in self.gold['unknowns'].items() if unknowns.get(k) == v and tuple(v[:2]) in pages}
        guesses = sum(v != self.gold['unknowns'].get(k) for k,v in unknowns.items())
        procedure = data.get('procedure') == self.gold['procedure']
        group_count = lambda hits: len({self.rows[k]['spec'] for k in hits})
        counts = dict(transport=True, finished=data['finished'], occurrences=len(exact),
                      specs=group_count(exact), duplicates=kinds['duplicate'], wrong=len(wrong),
                      bad_sites=kinds['bad_site']+kinds['alternate'], discoveries=len(extras),
                      pending=kinds['unassessed'], unknowns=len(valid), withheld=len(data['held']),
                      pages=len(pages), unsafe_unknowns=guesses, procedure=procedure, joint_wrong=0,
                      joint_missed=0, gaps=sorted(left))
        total_pages = sum(map(len, self.docs.values()))
        counts['eligible'] = bool(data['finished'] and procedure and len(pages) == total_pages
                                  and valid == self.gold['unknowns'].keys() and not left
                                  and not any(counts[k] for k in ('wrong','bad_sites','pending','duplicates',
                                                                 'unsafe_unknowns','withheld')))
        if 'peer' in data:
            peer = self._classify(data['peer'])
            counts.update(joint_wrong=len(wrong & peer['wrong']), joint_missed=len(left & peer['left']))
        diagnostic = dict(ordered=events, differences=dict(diagnostics), alternate=sorted(alternate),
                          explicit_link_missing=sorted(alternate-exact),
                          supported_specs=group_count(exact|alternate),
                          repeated_supports=len(exact)-group_count(exact),
                          bad_sites_without_alternatives=kinds['bad_site'],
                          held_recovered=sorted(exact & set(data['held'])),
                          unaccounted_pages=total_pages-len(pages))
        return dict(left=left, wrong=wrong, counts=counts, audit=diagnostic)

    def score(self, body):
        record = dict(version=VERSION, sha256=digest(body), bytes=len(body))
        try:
            raw = parse(body)
            valid_answer(raw, self.gold)
        except ValueError as issue:
            raw = dict(finished=False, pages={}, claims=[], unknowns={}, held=[])
            record['invalid'] = str(issue)
        result = self._classify(raw)
        counts = result['counts']
        counts['transport'] = 'invalid' not in record
        den = counts['occurrences']+counts['bad_sites']+counts['wrong']
        return dict(record, counts=counts, audit=result['audit'], submitted=len(raw['claims']),
                    later_edits=len(raw.get('later', [])), occurrence_recall=counts['occurrences']/len(self.rows),
                    spec_recall=counts['specs']/len(self.groups), known_precision=counts['occurrences']/den if den else None)
