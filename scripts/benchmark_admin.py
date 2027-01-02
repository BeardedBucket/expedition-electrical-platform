"""Read-only, self-contained administration for the intercepted comparison.

No embedded script, third-party assets, grant, server, links to operators or
network submission. Reopen the result after the separate local rehearsal.
"""
from html import escape


def table(headers, rows):
    def cell(v):
        return escape(str(v))
    head = ''.join(f'<th scope="col">{cell(k)}</th>' for k in headers)
    body = ''.join('<tr>' + ''.join(f'<td>{cell(v)}</td>' for v in row)+'</tr>' for row in rows)
    return f'<div class="scroll"><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>'


def money(x):
    return f'${x / 1_000_000:,.6f}' if x is not None else 'Unknown'


def card(title, number, note):
    return f'<div class="metric">{escape(title)}<b>{escape(str(number))}</b><small>{escape(note)}</small></div>'


def calibration_tables(audit, paired):
    def precision(record):
        p = record['precision']
        return f"{p['lower']:.2%} – {p['upper']:.2%}" if p['denominator'] else 'No assertions'

    text = """<h3>Independent calibration</h3>
    <p>Partial responses were written from original pages and frozen before comparison.
    Each was replayed against all four plans. A match to the first reading tests consistency.
    It cannot establish that the reading is true. Full source and assessment remain in
    <code>calibration.json</code>.</p>"""
    text += table(['Trial','Contract','First reading','Same technical claim','Same location',
                   'Same procedure','Plans'],
        [(key,row['compliant'],row['anchor'],r['same_technical'] and r['same_uncertainty'],
          r['same_sites'] and r['uncertainty_site'],r['procedure_preserved'],len(row['plan_replays']))
         for key,row in audit['independent'].items() for r in [row['relative']]])
    text += """<h3>Changes to a known complete answer</h3>
    <p>These controls test scoring only. Precision counts unique grounded assertions once.
    Its bounds treat pending items as all wrong or all right. The original single estimate
    can exclude unclassified claims. Missing required links remain open even when another
    printing supports the meaning.</p>"""
    text += table(['Change','Prior exact supports','Technical groups','Required supports',
                   'Questions located','Procedure','Pending','Precision bounds','Complete'],
        [(key,row['legacy']['counts']['occurrences'],v['technical']['specs'],v['citations']['required'],
          sum(q['supported'] for q in v['coverage']['uncertainties'].values()),
          v['coverage']['procedure'],v['precision']['pending'],precision(v),v['complete'])
         for key,row in audit['exposed_controls'].items() for v in [row['calibrated']]])
    text += """<h3>Reconstructed scripted replies</h3>
    <p>Exact replay can still lose support when historical labels lack literal evidence.
    Inspect holds and original quotations in <code>paired.json</code>. No engineering
    decisions, provider tokens, human time or usable yield were measured here.</p>"""
    text += table(['Plan','Legacy exact','Grounded groups','Pending','Precision bounds','Complete'],
        [(model,r['comparison']['counts']['occurrences'],v['citations']['supported_specs'],
          v['precision']['pending'],precision(v),r['clean'])
         for model,r in paired['arms'].items() for v in [r['calibrated']]])
    text += """<h3>Output sensitivity</h3>
    <p>Each plan used identical scripted replies. One token per three serialized bytes
    estimates visible demand. The illustrative margin includes the reasoning scenario.
    It cannot guarantee completion.</p>"""
    by_doc = {item['document']:item for item in audit['capacity'].values()}
    text += table(['Document','Scripted bytes','Estimated visible','With reasoning','Shared cap','Margin'],
        [(doc,r['reply_bytes'],r['visible_proxy'],r['proxy_plus_reasoning'],r['limit'],r['proxy_margin'])
         for doc,r in by_doc.items()])
    return text


def render(proposal, metrics, vectors=None, citations=None, audit=None, paired=None):
    summary = proposal['summary']
    priced = summary['priced_subset']
    plan = table(['Model','Reasoning','Expected','Maximum write rate¹','Peak per request'],
        [(m['id'],m['reasoning'],money(t.get('expected')),money(t.get('expected_all_writes')),
          money(max((r['priced']['peak'] for r in proposal['tasks'] if r['model']==m['id'] and r['priced']),
                    default=None))) for m in proposal['prices']['models']
         for t in [summary['priced_by_model'].get(m['id'],{})]])
    arms = table(['Alternative calculation','Combined expected','Combined high write rate','Sum of peaks'],
        [(k,money(v['expected']),money(v['expected_all_writes']),money(v['peak']))
         for k,v in summary['if_unpriced_used_comparator'].items()])
    tasks = table(['Model','Document','Estimated input','Visible','Reasoning','Output cap','Expected','Peak'],
        [(t['model'],t['doc'],t['input'],t['visible'],t['reasoning'],t['output']['limit'],
          money((t['priced'] or {}).get('expected')),money((t['priced'] or {}).get('peak')))
         for t in proposal['tasks']])
    pricing = table(['Assumption','Method'],[(k,v) for k,v in proposal['assumptions'].items()])
    documents = table(['Original','Pages','PDF bytes','Text bytes','SHA-256 prefix'],
        [(k,m['pages'],m['pdf_bytes'],m['text_utf8_bytes'],m['sha256'][:16]) for k,m in metrics.items()])
    events = proposal['admission']['events']
    limits = table(['Order','Request prefix','Simulated result','Reserved or required','Settlement','Shortfall'],
        [(i,r['key'][:12],r.get('stop','Restored and settled'),money(r.get('maximum')),money(r.get('simulatedSettlement')),
          money(r.get('shortfall'))) for i,r in enumerate(events,1)])
    modes = dict(baseline='10% counted margin', strict='Without counts', double_image='Double image estimate',
                 writes='All 30-minute writes', reads='All cache reads', full_cap='Full output, incomplete replies')
    curves = table(['Simulation','Settled','Skipped','Incomplete','Usage cost','Highest commitment'],
        [(modes[v['mode']],v['settled'],v['skipped'],v['incomplete'],money(v['state']['spent']),
          money(v['greatestCommitment'])) for v in [proposal['admission'], *proposal['variations']] if 'mode' in v])
    workload = table(['Model','Usable yield','Products per manual','Originals','Recurring API scenario'],
        [(r['model'],str(r['yield_percent'])+'%',r['products_per_manual'],r['documents'],
          money(r['recurring_micro_usd'])) for r in proposal['workload']['cases']])
    step = 'Scripted rehearsal complete' if vectors else 'Plan prepared'
    results = '<p>Replies have not been opened in this preview. Run the intercepted rehearsal to seal them first.</p>'
    if vectors:
        results = f"""<p>All {vectors['challenges']} challenges reproduced. {vectors['named_counters']} named
        counters checked, {vectors['differences']} differences. Reversed {vectors['reversals']} valid
        readings and replayed the original malformed transport separately.</p>"""
        results += table(['Citation','Exact supports','Exact groups','Supported meanings','Wrong','Missing explicit link'],
            [(f"{key}, page {row[site]['page']}",score['counts']['occurrences'],score['counts']['specs'],
              score['audit']['supported_specs'],score['counts']['wrong'],', '.join(score['counts']['gaps']))
             for key,row in citations.items()
             for site,score in [('equivalent',row['alternate_score']),('unsupported',row['unsupported_score'])]])
        results += '<p>A valid alternate printing preserves meaning. The explicitly referenced page still counts separately.</p>'
        if audit:
            results += calibration_tables(audit,paired)
        results += '<details><summary>See original failures and challenge outcomes</summary>'
        results += table(['Challenge','Supports','Groups','Wrong','Bad sites','Withheld','Eligible'],
            [(k,s['occurrences'],s['specs'],s['wrong'],s['bad_sites'],s['withheld'],s['eligible'])
             for k,r in vectors['results'].items() for s in [r['first']['counts']]]) + '</details>'
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Publication benchmark · {step}</title>
<style>
body{{font:1rem/1.58 system-ui,sans-serif;margin:0;background:#eaf0f3;color:#163246;--paper:white;
 --line:#bed0d9;--tint:#e6f4ef;--accent:#0a6153}}
main{{width:min(65rem,94%);margin:2rem auto}}a,summary{{color:var(--accent);font-weight:650}}
nav,.grid{{display:flex;flex-wrap:wrap;gap:1rem}}nav{{margin-bottom:1.3rem}}section,.metric{{
 background:var(--paper);border:1px solid var(--line);border-radius:.75rem;padding:1.3rem;margin:1.2rem 0}}
.metric{{flex:1 1 10rem;margin:0;padding:1rem}}.metric b{{display:block;font-size:1.55rem}}
h1,h2,h3{{line-height:1.2;margin:.6rem 0}}.flag{{color:var(--accent);font-weight:700}}
.scroll{{overflow:auto}}table{{border-collapse:collapse;width:100%}}th,td{{border-bottom:1px solid var(--line);
 text-align:left;padding:.5rem;vertical-align:top;font-variant-numeric:tabular-nums}}th{{background:var(--tint)}}
summary{{cursor:pointer;padding:.65rem 0}}details{{border-top:1px solid var(--line)}}code{{overflow-wrap:anywhere}}
@media (prefers-color-scheme:dark){{body{{background:#111e29;color:#edf4f7;--paper:#192d3c;
 --line:#39566a;--tint:#143d3b;--accent:#8ce7ca}}}}
</style></head><body><main>
<div class="flag">Offline administration · {step}</div>
<h1>Publication benchmark</h1>
<p>Read-only comparison. All requests stay on this computer. Nothing here can start generation or approve a product.</p>
<nav aria-label="Benchmark sections"><a href="#plan">Plan and costs</a><a href="#evidence">Documents</a>
<a href="#results">Results</a><a href="#continuation">Resume</a></nav>
<div class="grid">{card('Proposed requests',summary['tasks'],'Four readers, one pass each')}
{card('Proposed ceiling','$10','Shared included credits only')}{card('Spending authority','$0','No live counts or retries')}
{card('Combined estimate',money((summary['all_priced'] or {}).get('expected')),'Current terms unverified')}</div>
<section id="plan"><h2>Funding and limits</h2>
<p>{summary['priced']} of {summary['tasks']} requests have rate snapshots. Their modeled subtotal is
<strong>{money(priced['expected'])}</strong>. A low expected cost does not guarantee that even one request can be reserved.</p>
{plan}<p>¹ Same modeled usage billed at the maximum supplied input write price.
The peak uses full output and the highest input compatible with the independent token limits.</p>
<p>{escape(proposal['prices']['observed'])} {escape(summary['live_eligibility'])}</p>
<p>{escape(str(proposal['prices'].get('notes','')))}</p>
<h3>What can fit one request at a time?</h3>
<p>Simulated counts only. A count sends the complete publication separately. It cannot cap the later bill.
The comparison assumes a separately accepted 10% margin and includes all allowed reasoning and output.
Each request reserves the full output limit and the highest applicable 30-minute write rate.
The higher 12-hour write price above is a stress comparison.</p>
{curves}
<p>A settled charge can pay for an incomplete reply. Missing usage, a changed count or an uncertain
dispatch stops further work until reconciled. None of these examples grants access or reserves real funds.</p>
<details><summary>Inspect cost assumptions and missing prices</summary>
<p>These comparisons apply one supplied alternative to every unpriced arm. They cannot establish actual eligibility or price.</p>
{arms}{pricing}</details>
<details><summary>Inspect all proposed requests</summary>{tasks}</details>
<details><summary>See simulated stops, reservations and recovery</summary>
<p>Only a single request can hold funds. An interrupted request keeps its hold until reconciled.
Completed receipts survive a stop. A later affordable request can be assessed separately.</p>{limits}</details>
</section>
<section id="evidence"><h2>Original publications</h2>{documents}
<p>The five exposed fixtures stay separate from private tests and product records. Overprint remains a mandatory,
separate offline safety control. It is excluded from the twenty proposed requests.</p></section>
<section id="results"><h2>Comparison results</h2>{results}
<p>Replayed answers can test reconstruction. They provide no model ranking, measured labor savings or engineering approval.</p>
<details><summary>Explore 1,000 usable products</summary><p>{escape(proposal['workload']['basis'])}</p>{workload}</details></section>
<section id="continuation"><h2>Continue offline</h2>
<p>Use <code>python -B scripts/benchmark.py --run &lt;private-run&gt;</code> with
<code>--prepare</code> to inspect the frozen scope, <code>--rehearse</code> to seal scripted replies or
<code>--verify</code> to check the saved result. Open <code>admin.html</code> after rehearsal.</p>
<p>Changed files require a new comparison. Keep this run and its original receipts. Live execution would
need separate review of pricing, recipient, scope, access, retention, funding, expiry and exact permission.</p>
<a href="#plan">Return to plan</a></section></main></body></html>""".encode()
