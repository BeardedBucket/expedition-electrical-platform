"""Versioned source-observation interchange. No key, transport, authority or scoring data.

The received bytes remain the evidence. Expansion is a separate, reversible
view. A consistent interpretation is still a proposal, never proof of the
literal's presence in the PDF, its owner or the adequacy of a locator.
"""
import json
import math
from pathlib import Path
import re

from recovery import encode, require

CONTRACT = json.loads((Path(__file__).resolve().parents[1] / 'data' / 'ingestion' /
                       'observation-contract.json').read_text(encoding='utf8'))
VERSION = CONTRACT['version']
TAGS = CONTRACT['pages']


def observer_schema(profile='report', version=VERSION, **bindings):
    require(version in {VERSION, 'source-observations.v2'}, 'Unknown observation contract')
    def schema(form):
        if isinstance(form, list):
            return dict(type='array', items=schema(form[0]))
        if isinstance(form, dict):
            return (dict(type='string', enum=form['enum']) if 'enum' in form else
                    dict(anyOf=[schema(s) for s in form['anyOf']]))
        if form.startswith('$'):
            require(bindings.get(form[1:]), 'Missing observation vocabulary')
            return dict(type='string', enum=bindings[form[1:]])
        if form in CONTRACT['forms']:
            parts = {k: v for k, v in CONTRACT['forms'][form].items()
                     if version == VERSION or form != 'statement' or k != 'interpretation'}
            return dict(type='object', required=list(parts), additionalProperties=False,
                        properties={k: schema(v) for k, v in parts.items()})
        if form == 'pages':
            return dict(type='string', enum=list(TAGS))
        return dict(type=form)
    require(profile in CONTRACT['forms'], 'Unknown observation profile')
    return schema(profile)


def observer_instructions(task='benchmark', version=VERSION):
    require(version in {VERSION, 'source-observations.v2'}, 'Unknown observation contract')
    current = version == VERSION
    keys = ('comparisons', 'domains', 'directions', 'basis')
    if task == 'benchmark' or (current and task == 'publication'):
        keys = ('roles', *keys)
    vocab = ' | '.join(key+' '+', '.join(CONTRACT[key]) for key in keys)
    profile = ([CONTRACT['research'], 'Kinds '+', '.join(CONTRACT['kinds'])]
               if task == 'research' else [])
    language = [*CONTRACT['language'], CONTRACT['reading'][task]] if current else []
    concepts = ['Preferred concepts include '+', '.join(CONTRACT['quantities'])] if current else []
    return '\n'.join([version, *CONTRACT['instructions'], *language,
                      CONTRACT['tasks'][task], *profile,
                      'Preferred labels when applicable. '+vocab, *concepts, *CONTRACT['examples']])


def _strict(value, schema):
    expected = schema['type']
    if expected == 'object':
        require(type(value) is dict and set(value) == set(schema['required']),
                'Missing or unknown observation field')
        for name, child in schema['properties'].items():
            _strict(value[name], child)
    elif expected == 'array':
        require(type(value) is list, 'Observation list expected')
        for element in value:
            _strict(element, schema['items'])
    elif expected == 'string':
        # Same bounded text and total wire budget as the original offline
        # comparator. These are parser guards, not extraction quotas.
        require(type(value) is str and len(value) <= 8192 and '\0' not in value
                and ('enum' not in schema or value in schema['enum']), 'Invalid observation string')
    elif expected == 'number':
        require(type(value) in (int, float) and 0 <= value <= 1 and math.isfinite(value),
                'Invalid observation coordinate')
    else:
        require(type(value) is {'boolean': bool, 'integer': int}[expected], 'Invalid observation scalar')


def decode_observations(raw):
    def unique(pairs):
        obj = dict(pairs)
        require(len(obj) == len(pairs), 'Duplicate observation key')
        return obj

    require(type(raw) is bytes and len(raw) <= 4 * 1024 * 1024, 'Outside offline response bound')
    try:
        row = json.loads(raw.decode('utf8'), object_pairs_hook=unique)
        _strict(row, observer_schema())
        encode(row).decode('utf8')
    except (UnicodeError, RecursionError, OverflowError, json.JSONDecodeError) as error:
        raise ValueError('Invalid observation interchange') from error
    pages = [page['page'] for page in row['pages']]
    # A bounded incomplete response can start mid-book. Coverage scoring
    # independently compares declared pages against the entire publication.
    require(pages == sorted(set(pages)) and all(page > 0 for page in pages)
            and (not row['finished'] or pages == list(range(1, len(pages)+1))),
            'Invalid page audit')
    contexts = {group['id']: group for group in row['contexts']}
    require(len(contexts) == len(row['contexts']) and all(k.strip() for k in contexts),
            'Missing or competing context')
    for claim in row['claims']:
        ids = set(claim['context_ids'])
        require(len(ids) == len(claim['context_ids']) and ids <= contexts.keys(),
                'Dangling or repeated context')
    for item in [*row['uncertainties'], *row['questions'],
                 *(s for r in row['contexts']+row['claims'] for s in r['sites'])]:
        require(item['page'] in pages, 'Undeclared supporting page')
        require(len(item['box']) == 4, 'Missing rectangle')
        x, y, w, h = item['box']
        require(x < x+w <= 1 and y < y+h <= 1, 'Empty or outside rectangle')
    return row


def encode_observations(row):
    raw = encode(row)
    decode_observations(raw)
    return raw


def _space(raw):
    return ' '.join(raw.split()).replace('−', '-')


def _word(raw):
    return _space(raw.replace('_', ' ')).casefold()


def _lookup(group, raw):
    for key, alternatives in CONTRACT[group].items():
        if _word(raw) in {_word(k) for k in [key, *alternatives]}:
            return key
    return _word(raw)


def canonical_role(text):
    return _lookup('roles', text)


def canonical_term(label):
    """Only a technical label is eligible for spelling normalization."""
    return next((name for name, variants in CONTRACT['terminology'].items()
                 if _space(label).casefold() in [name, *variants]), label)


def canonical_quantity(text):
    words = _word(text).split()
    # Move an explicit domain without losing it or silently adding one.
    if len(words) > 1:
        for i in (0, -1):
            if words[i] in CONTRACT['domains']:
                domain = words.pop(i)
                return domain+'_'+canonical_quantity(' '.join(words))
    return _lookup('quantities', canonical_term(text)).replace(' ', '_')


def canonical_comparator(text):
    return _lookup('comparisons', text)


def canonical_domain(text):
    return _lookup('domains', text)


def canonical_unit(text, quantity=''):
    unit = _space(text)
    if unit == 'C' and re.search(r'\b(?:temp|temperature)\b', _word(quantity)):
        return '°C'
    for symbol, aliases in CONTRACT['units'].items():
        if unit == symbol or any(unit.casefold() == alt.casefold() for alt in aliases):
            return symbol
    # SI prefixes are case sensitive. A novel symbol remains literal.
    return unit


def _aliases(group, text):
    vocabulary = sorted(((form, key) for key, variants in CONTRACT[group].items()
                         for form in variants), key=lambda x: -len(x[0]))
    for form, key in vocabulary:
        if not any(c.isalpha() for c in form):
            text = text.replace(form, key)
        else:
            text = re.sub(r'(?<!\w)'+re.escape(form)+r'(?!\w)', lambda _: key, text, flags=re.I)
    return text


def canonical_procedure(text):
    return _aliases('procedure', _space(text).casefold()).rstrip('.')


def canonical_condition(text):
    """Recognize a printed temperature suffix without conflating battery C-rate."""
    normalized = _aliases('comparisons', _space(text))
    normalized = _aliases('units', normalized)
    if not re.search(r'\b(?:battery|charge|discharge|rate|capacity|C-rate)\b', normalized, re.I):
        normalized = re.sub(r'(?<=\d)\s*C(?![\w/-])', ' °C', normalized)
    return re.sub(r'(?<=\d)\s*(°[CF])\b', r' \1', normalized)


_NUMBER = r'[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)'
# Compare signed members of an interpreted range. A connector never supplies
# the quantity, boundary inclusivity or operating basis.
_JOIN = r'(?:\s*[–-]\s*|\s+[^\W\d_]+\s+)'
_SCALAR = re.compile(r'(?P<cmp><=|>=|≈|<|>|=)?\s*(?P<num>'+_NUMBER+
                     r'(?:'+_JOIN+_NUMBER+r')?)\s*(?P<unit>.*)')


def _symbols_in_heading(heading, quantity):
    tokens = re.findall(r'°\s*[CF]|[\w-]+(?:[·³/][\w-]+)*|%', _aliases('units', heading))
    symbols = (canonical_unit(token, quantity) for token in tokens)
    # A nearby number with its own suffix is not an omitted-column header.
    if re.search(r'(?<!\w)\d+(?:\.\d+)?\s*[°%\w]', heading):
        return set()
    return set(symbols) & CONTRACT['units'].keys()


def _members(value):
    parsed = re.fullmatch('('+_NUMBER+r')(?:'+_JOIN+'('+_NUMBER+'))?', _space(value))
    return (tuple(x.replace(',', '.') if x else None for x in parsed.groups())
            if parsed else (_space(value),))


def _quoted(quote, literal):
    # Check the complete printed member. A positive substring of a negative
    # limit or the last digit of a neighbouring reading is not its literal.
    if not literal.strip():
        return
    for match in re.finditer(re.escape(literal), quote):
        before, after = quote[:match.start()], quote[match.end():]
        if ((literal[0].isdigit() and re.search(r'[\d.,]$', before))
                or (literal[0].isdigit() and re.search(r'[-−+<>=≤≥≈~]\s*$', before))
                or (literal[-1].isdigit() and re.match(r'\d|[.,]\d', after))):
            continue
        yield after.lstrip()


def _attached(text, quantity):
    for symbol, aliases in CONTRACT['units'].items():
        for variant in [symbol, *aliases]:
            if text.startswith(variant) and not re.match(r'[\w/·]', text[len(variant):]):
                return symbol
    if re.match(r'C(?![\w/-])', text):
        return canonical_unit('C', quantity)
    return None


_CONTRADICTIONS = {
    'value': 'signed value differs from literal',
    'unit': 'unit differs from literal',
    'operator': 'comparator differs from literal',
    'domain': 'domain differs from literal',
}


def literal_conflict(expanded):
    return any(issue in _CONTRADICTIONS.values() for issue in expanded['_issues'])


def expand_claim(claim, contexts):
    """Expand only referenced groups. Preserve local clauses and original order."""
    groups = {r['id']: r for r in contexts}
    linked = [groups[k] for k in claim['context_ids']]
    view = {**claim, **{k: [v for group in [claim, *linked] for v in group[k]]
                       for k in ('conditions', 'restrictions', 'sites')}}
    issues = []
    view['_issues'] = issues
    if view['ambiguity'].strip():
        issues.append('declared ambiguity')
    for key in ('literal', 'value', 'model', 'quantity'):
        if not view[key].strip():
            issues.append('missing '+key)
    sites = view['sites']
    primary = [s for s in sites if canonical_role(s['role']) == 'primary']
    tails = [tail for site in primary for tail in _quoted(site['quote'], view['literal'])]
    if not tails:
        issues.append('literal lacks primary quotation')
    if any(not s['quote'].strip() for s in sites):
        issues.append('missing supporting quotation')
    for key, group in [('direction', 'directions'), ('basis', 'basis'), ('domain', 'domains'),
                       ('comparator', 'comparisons')]:
        raw = view[key]
        value = _lookup(group, raw) if isinstance(CONTRACT[group], dict) else _word(raw)
        if value and value not in CONTRACT[group]:
            issues.append('unsupported '+key)
    literal = _aliases('comparisons', _space(view['literal']))
    parsed = _SCALAR.fullmatch(literal)
    quantity = view['quantity']
    symbol = canonical_unit(view['unit'], quantity)
    if parsed:
        if _members(parsed['num']) != _members(view['value']):
            issues.append(_CONTRADICTIONS['value'])
        if (parsed['cmp'] or '=') != (canonical_comparator(view['comparator']) or '='):
            issues.append(_CONTRADICTIONS['operator'])
        printed = re.sub(r'(?:\s*\b(?:DC|AC)\b)$', '', parsed['unit'])
        if printed and not symbol:
            symbol = canonical_unit(printed, quantity)
            if symbol in CONTRACT['units']:
                view.update(unit=symbol, _reported_unit=view['unit'])
        if printed and canonical_unit(printed, quantity) != symbol:
            issues.append(_CONTRADICTIONS['unit'])
        domains = {s.casefold() for s in re.findall(r'\b(?:DC|AC)\b', parsed['unit'])}
        if domains and domains != {canonical_domain(view['domain'])}:
            issues.append(_CONTRADICTIONS['domain'])
        if not printed:
            attached = {_attached(tail, quantity) for tail in tails} - {None}
            cited = [site['quote'] for site in sites
                     if canonical_role(site['role']) in {'heading', 'unit', 'column', 'row', 'legend'}]
            headings = set().union(*(
                _symbols_in_heading(quote, quantity) for quote in cited))
            words = set(_word(quantity).split())
            scope = words | set(re.findall(r'\w+', ' '.join(cited).casefold()))
            mixed = {'input','output'} <= scope or {'ac','dc'} <= scope
            # The cited symbol is the source. A matching dimension only
            # rules out unrelated units, and cannot supply a missing one.
            if not symbol and len(headings) == 1 and not mixed and not issues and any(
                    key in words and headings <= set(values)
                    for key,values in CONTRACT['dimensions'].items()):
                symbol, = headings
                view.update(unit=symbol, _reported_unit=view['unit'])
            if mixed and not attached:
                issues.append('conflicting heading scope')
            elif attached and attached != {symbol}:
                issues.append(_CONTRADICTIONS['unit'])
            elif not attached and headings != {symbol}:
                issues.append('conflicting unit headings' if len(headings) > 1 else 'missing unit heading')
        if symbol not in CONTRACT['units']:
            issues.append('unit unknown or unsupported')
    elif _space(view['value']) not in literal:
        issues.append('value missing from literal')
    return view
