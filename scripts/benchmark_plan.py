"""Create equivalent offline request bodies and an explicitly inert cost proposal.

This module has no provider client. The price sensitivity depends on measured
PDF and request characteristics and on assumptions identified in the result.
The annotation inventory is deliberately absent from the wire constructor.
"""
from base64 import b64encode
from decimal import Decimal
from math import ceil
from pathlib import Path
import re
import subprocess

from benchmark_scoring import fields, parse, string
from observation_contract import TAGS, observer_instructions, observer_schema
from recovery import digest, encode, require
from reference_regions import display_image, raster

HERE = Path(__file__).resolve().parent
VERSION = 'offline-publication-plan.v3'
MODELS = ('gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra')
PROMPT = observer_instructions('benchmark')
SHAPE = observer_schema()


def wire(pdf, model, effort, output):
    require(pdf.startswith(b'%PDF-') and model in MODELS and effort in ('medium', 'high', 'xhigh')
            and type(output) is int and output > 0, 'Invalid offline proposal')
    part = dict(type='input_file', filename='publication.pdf', detail='high',
                file_data='data:application/pdf;base64,' + b64encode(pdf).decode('ascii'))
    return encode(dict(model=model, store=False, stream=False, service_tier='default',
                       truncation='disabled', reasoning=dict(effort=effort),
                       prompt_cache_options=dict(mode='implicit', ttl='30m'),
                       instructions=PROMPT, input=[dict(role='user', content=[part])],
                       max_output_tokens=output, text=dict(format=dict(type='json_schema',
                       name='published_observations', strict=True, schema=SHAPE))))


def inspect(pdf, expected_pages, sites):
    # Same lossless 144 dpi display as ordinary research. Verify each page
    # sequentially. Ink is a diagnostic, never evidence of a number or node.
    from reference_study import source_survey, verify_renderer
    survey = source_survey(pdf, expected_pages)
    def tool(*args):
        r = subprocess.run([*args, '-'], input=pdf, check=True, capture_output=True)
        verify_renderer(r.stderr,survey)
        return r.stdout

    pages = int(next(s.split()[-1] for s in tool('pdfinfo').splitlines() if s.startswith(b'Pages:')))
    require(pages == expected_pages, 'Page count does not match inventory')
    text = '\n'.join(' '.join(s['text'] for s in p['spans']) for p in survey['pages'])
    seen = []
    for page in range(1, pages+1):
        ppm = tool('pdftoppm', '-f', str(page), '-l', str(page), '-singlefile', '-r', '144')
        w, h = map(int, ppm.split(b'\n', 2)[1].split())
        png = display_image(ppm)
        marks = raster(png)
        locations = {k: marks(s['box']) for k, s in sites.items() if s['page'] == page}
        seen.append(dict(page=page, width=w, height=h, rgb_sha256=digest(ppm), display_sha256=digest(png),
                         visible=marks([0, 0, 1, 1]), locations=locations))
        del ppm, marks, png
    return dict(pdf_bytes=len(pdf), sha256=digest(pdf), pages=pages, survey=survey,
                text_utf8_bytes=len(text.encode('utf8')), renders=seen)


def budget(payload):
    # A local computation through the same economic functions as the
    # platform, using a fresh synthetic balance and no ledger directory.
    result = subprocess.run(['node', str(HERE/'benchmark-budget.mjs')], input=encode(payload),
                            capture_output=True)
    if result.returncode:
        # A malformed body may be present in the exception. Report only
        # the stack location and keep document bytes out of diagnostics.
        where = next((s.strip() for s in result.stderr.decode('utf8','replace').splitlines()
                      if s.lstrip().startswith('at ') and 'benchmark-budget.mjs:' in s), 'unknown location')
        raise ValueError('Offline budget failed '+where)
    return parse(result.stdout)


def parse_prices(snapshot):
    fields(snapshot, 'models observed', 'notes')
    string(snapshot['observed'])
    models = snapshot['models']
    require(isinstance(models, list) and len(models) == len(MODELS)
            and {row['id'] for row in models} == set(MODELS), 'Missing or repeated comparison arm')
    tariffs = {}
    for row in models:
        key = row['id']
        require(row['reasoning'] in ('medium', 'high', 'xhigh'), 'Unknown reasoning effort')
        rates = ['input', 'output', 'write', 'long_input', 'long_output', 'long_write']
        caps = ['context', 'max_input', 'max_output', 'threshold']
        if any(row.get(k) is None for k in [*rates, *caps, 'source']):
            tariffs[key] = None
            continue
        string(row['source'])
        require(all(type(row[k]) is int and 0 < row[k] <= 10**8 for k in caps), 'Invalid token window')
        def nano(name):
            # Local policy stores integer nano-dollars/token. Do not round
            # uncertain prices down on the way to the common charge function.
            value = str(row[name])
            require(re.fullmatch(r'[0-9]{1,6}(?:\.[0-9]{1,3})?', value)
                    and Decimal(value) > 0, 'Invalid rate')
            return int(Decimal(value)*1000)
        short = {k: nano(k) for k in ('input', 'output', 'write')}
        long = {k: nano('long_'+k) for k in short}
        require(all(short[k] <= long[k] for k in short), 'Review nonmonotone tariff')
        tariffs[key] = dict(id=key, short=short, long=long, **{k: row[k] for k in caps})
    return tariffs


ASSUMPTIONS = {
    'version': VERSION,
    'basis': 'Offline sensitivity only. No usage meter, provider count, confirmation of eligibility or authority.',
    'framing': '128 tokens for hidden framing plus one token per three non-PDF serialized UTF-8 bytes.',
    'text': 'One token per three located PDF.js UTF-8 bytes including delimiters. Text outside '
            'the positioned span survey is unmeasured. Empty text never removes the page image.',
    'image': 'One planning tile per started 1024 px in each dimension of the measured 144 dpi render, '
             '256 tokens per tile. A stress scenario doubles this proxy. Neither is a provider formula.',
    'visible': 'Reserve the common compact inventory cap. For demand sensitivity use 4,096 visible '
               'tokens per original plus 768 per page. Allow twice the original visible scenario for source quotes, domain fields and contexts.',
    'reasoning': 'Allow 2,048 reasoning tokens per original plus 256 per page for interpretation, '
                 'inside the shared output budget. No split or completion is guaranteed.',
    'assumptions': 'Round illustrative ratios toward higher consumption. Choose a denser code-like text '
                   'ratio than one token per four bytes, include a start allowance on short sheets, and '
                   'vary the image contribution. No empirical tokenizer or effort calibration available. '
                   'Revisit after measured per-request counts, usage classes and truncation checks.',
    'prices': 'Supplied dated USD per million snapshot. No discounts. Use the maximum supplied cache '
              'write price for peak sensitivity, even if the proposed 30-minute class is cheaper. '
              'A comparison at another tariff is not a quote, bound or model capability declaration.',
    'billing': 'All costs in integer micro-USD, rounded upward at the individual request. '
               'The entire context is never treated as the independent maximum input.',
    'simulation': 'Only in the intercepted runs, substitute the indicated demand curve for the unknown '
                  'provider observation. Assume a separately authorized free count, accepted 10% risk '
                  'and $10 exclusive included funding. None of those permissions exists. Bind both bodies.',
    'admission': 'Reserve the full output cap and all padded input as 30-minute writes. '
                 'A count is an observation and can differ from generation even inside padding. '
                 'The strict no-count comparison uses context less requested output for Luna and Terra '
                 'and the separate input maximum for Sol and Astra. Pricing changes above 272,000.',
    'recovery': 'Stop on uncertain settlement. Resume only with the matching receipt and fresh eligibility. '
                'An incomplete or failed response with usage still costs money. Never retry automatically.',
}


def propose(assets, metrics, snapshot):
    rates = parse_prices(snapshot)
    docs = sorted(assets)
    allocation = budget(dict(mode='size', pages=[metrics[k]['pages'] for k in docs]))
    tasks, requests = [], {}
    for entry in snapshot['models']:
        model = entry['id']
        for doc, output in zip(docs, allocation, strict=True):
            pdf, item = assets[doc], metrics[doc]
            body = wire(pdf, model, entry['reasoning'], output['limit'])
            key = digest(body)
            require(key not in requests and digest(pdf) == item['sha256'], 'Duplicate request or changed PDF')
            requests[key] = body
            payload = len(body)-len(b64encode(pdf))
            tiles = sum(ceil(r['width']/1024)*ceil(r['height']/1024) for r in item['renders'])
            inputs = 128 + ceil(payload/3) + ceil(item['text_utf8_bytes']/3) + 256*tiles
            tasks.append(dict(key=key, doc=doc, model=model, effort=entry['reasoning'], pdf_sha256=item['sha256'],
                              bytes=len(body), non_file_bytes=payload, tiles=tiles, input=inputs,
                              double_image_input=inputs+256*tiles, visible=4096+768*item['pages'],
                              reasoning=2048+256*item['pages'], output=output, price=rates[model]))
    # Compare unpriced arms against each available schedule independently.
    # No one of these comparators enters the admission calculation.
    scenarios = [p for p in rates.values() if p]
    result = budget(dict(mode='exercise', tasks=tasks, scenarios=scenarios, version=VERSION,
                         requests={key:body.decode() for key,body in requests.items()}))
    counts = result['counts']
    require(requests.keys()==counts.keys(), 'Incomplete count projections')
    for task, estimate in zip(tasks, result['tasks'], strict=True):
        key = task['key']
        binding = estimate['count_binding']
        body = counts[key].encode()
        require(key == estimate['key'] == binding['generation_sha256']
                and binding['count_sha256']==digest(body) and binding['bytes']==len(body)
                and parse(body)=={k:v for k,v in parse(requests[key]).items() if k not in binding['omitted']},
                'Count or generation drift')
        task.update(estimate)
    return requests, dict(proposal='inactive', funding='included credits only', new_authority=0, retries=0,
        assumptions=ASSUMPTIONS, prices=snapshot, tasks=tasks, admission=result['sequence'],
        variations=result['variations'], safeguards=result['safeguards'], count_bodies=counts,
        summary=totals(tasks), workload=workload(tasks))


def totals(tasks):
    priced = [t for t in tasks if t['priced']]
    full = len(tasks) == len(priced)
    metrics = ('expected', 'expected_all_writes', 'output_cap_at_estimated_input', 'peak')
    sums = {k: sum(t['priced'][k] for t in priced) for k in metrics}
    choices = {t['id'] for r in tasks for t in r['sensitivity']}
    return dict(tasks=len(tasks), priced=len(priced), proposed_micro_usd=10_000_000,
                wire_bytes=sum(t['bytes'] for t in tasks), estimated_input=sum(t['input'] for t in tasks),
                expected_output=sum(t['visible']+t['reasoning'] for t in tasks),
                output_cap=sum(t['output']['limit'] for t in tasks),
                unpriced=sorted({t['model'] for t in tasks if not t['priced']}),
                priced_subset=sums, all_priced=sums if full else None,
                maximum_priced_request=max((t['priced']['peak'] for t in priced), default=None),
                double_image_priced_expected=sum(t['stress']['expected'] for t in priced),
                priced_by_model={m: {k: sum(t['priced'][k] for t in priced if t['model']==m)
                                    for k in metrics} for m in sorted({t['model'] for t in priced})},
                if_unpriced_used_comparator={key: {
                    k: sum((t['priced'] or next(c['cost'] for c in t['sensitivity'] if c['id']==key))[k]
                           for t in tasks) for k in metrics} for key in sorted(choices)},
                live_eligibility='Unknown project access, credit period, exclusive balance, credential headroom, '
                                 'expiry, model support, rights, permissible output, service tier and current price.')


def workload(tasks):
    # A catalogue projection has no empirical throughput. Keep assumed yield,
    # document reuse, review effort and every monetary amount independently visible.
    projections = []
    for usable_percent in (100, 75, 50):
        for products_per_manual in (1, 4):
            candidates = ceil(1000 * 100 / usable_percent)
            documents = ceil(candidates/products_per_manual)
            for model in sorted({t['model'] for t in tasks}):
                group = [t for t in tasks if t['model']==model]
                projected = [t['priced']['expected'] for t in group if t['priced']]
                spend = ceil(documents*sum(projected)/len(projected)) if len(projected)==len(group) else None
                projections.append(dict(usable=1000, model=model, yield_percent=usable_percent,
                    products_per_manual=products_per_manual, candidates=candidates, documents=documents,
                    recurring_micro_usd=spend, break_even_micro_usd_per_usable=ceil(spend/1000) if spend else None,
                    interpretation_actions=None, active_review_seconds=None, measured_engineering_value=None))
    return dict(basis='Sensitivity cases, one reading per manual at equal fixture mix. Full, three-quarter '
                      'and half yield vary the losses. A family example assumes four products per manual '
                      'instead of one. Revisit after measuring actual yield, share and inspection effort. '
                      'Dollar break-even covers only modeled recurring API expense. One historical queue '
                      'with 74 simulated actions cannot supply a rate for other populations.',
                value='Net value requires measured incremental usable products or saved hours, valuation, '
                      'review and rework costs, and annual refresh frequency. All are unmeasured.',
                cases=projections)
