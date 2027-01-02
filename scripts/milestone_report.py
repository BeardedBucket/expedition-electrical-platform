"""Milestone reporting is an evidence projection and has no acceptance authority."""
from collections import Counter

REPORT = 'evidence/MILESTONE.json'
STATES = {'demonstrated', 'accepted_in_scope', 'open', 'scheduled', 'pending', 'reopened'}
# Owner-frozen register. These are identities and case sizes, never a weighted
# score. Subsequent milestones use their own independently frozen inventory.
SCOPE_91 = (
    'Core engineering capabilities',
    'Manufacturer evidence and governed review infrastructure',
    'Core human review workflow',
    'Evidence integrity and verification defects',
    'Mandatory validation and hosted CI',
    'Language-independent representation, interpretation and calibration',
    'Consequential operator assessment',
    'Model benchmark, independent reference study and discovery evaluation',
    'Publication-first family ingestion and consolidated review',
    'Complete real 12 V and 24 V designs',
    'Original engineering decision reconciliation',
    'Fresh blind qualification',
)
CASES_91 = {'A': 47, 'B': 56, 'C-direct-current': 77, 'C-AC-breaker-on-DC': 77, 'assembly': 78}


def check(ok, message):
    if not ok:
        raise ValueError(message)


def text(row, *keys):
    check(all(isinstance(row.get(key), str) and row[key].strip() for key in keys),
          'Missing milestone explanation: ' + ', '.join(keys))


def projection(register, frozen=None):
    """Join cause and effect in both directions. Incident counts are not debt."""
    dependencies = register['dependencies']
    causes = {d['id']: d for d in dependencies}
    check(len(causes) == len(dependencies), 'Duplicate dependency')
    balance = Counter()
    links = set()
    for key, row in causes.items():
        text(row, 'id', 'classification', 'owner', 'first_loss', 'needed', 'closure_test')
        check(row['state'] in ('open', 'resolved', 'control') and
              row['origin'] in ('baseline', 'new', 'reopened') and
              type(row['actionable']) is bool, 'Bad dependency disposition')
        check(row['affected'] and row['products'] and row['existing'] and row['unrelated'],
              'Incomplete dependency scope')
        for point in row['affected']:
            edge = (point['case'], point['id'], key)
            check(edge not in links, 'Duplicate affected decision')
            links.add(edge)
        if row['actionable']:
            check(row['state'] != 'control', 'A control cannot be counted as work')
            balance[row['origin']] += 1
            balance[row['state']] += 1
    cases = register['cases']
    if frozen is not None:
        check(set(cases) == set(frozen), 'Incorrect fixed case set')
    comparisons = {}
    outcomes = ('satisfied', 'unresolved', 'blocked')
    for case, record in cases.items():
        points = record['decisions']
        keys = {q['id'] for q in points}
        check(len(points) == len(keys) and (frozen is None or len(points) == frozen[case]),
              'Missing or duplicate fixed decision')
        for q in points:
            text(q, 'id')
            check(q['dependencies'] or (q['after']['status'] == 'satisfied' and
                                        q['before']['status'] == 'satisfied'),
                  'Missing dependency for a held, blocked or recovered decision')
            for cause in q['dependencies']:
                edge = (case, q['id'], cause)
                check(edge in links, 'Dependency relationship is incomplete')
                links.remove(edge)
        view = {}
        for stage in ('before', 'after'):
            counts = Counter(q[stage]['status'] for q in points)
            view[stage] = {**{s: counts[s] for s in outcomes}, 'total': len(points)}
            check(set(counts) <= set(outcomes) and record[stage] == view[stage],
                  'Fixed case counts do not match individual decisions')
        changed = sorted(q['id'] for q in points if q['before']['status'] != q['after']['status'])
        check(changed == sorted(record['changed_ids']), 'Incorrect changed ID list')
        comparisons[case] = dict(view, changed_ids=changed)
    check(not links, 'Unknown affected decision')
    stats = {k: balance[k] for k in ('baseline', 'new', 'reopened', 'resolved')}
    stats['remaining'] = balance['open']
    stats['opening'] = register['dependency_balance']['opening']
    check(stats['opening'] is None or (type(stats['opening']) is int and
                                       stats['opening'] == stats['baseline']),
          'Opening dependency balance does not reconcile')
    check(stats['baseline'] + stats['new'] + stats['reopened'] - stats['resolved'] ==
          stats['remaining'] and all(register['dependency_balance'][k] == v for k,v in stats.items()),
          'Unreconciled dependency arithmetic')
    return dict(dependency_balance=stats, fixed=comparisons)


def verify_report(data, entries, parse, reference):
    # Preserve byte-exact legacy readback. New builds always use v3.
    if data['version'] == 'owner-review.v2' and REPORT not in entries:
        return {}
    check(any(row == dict(id='milestone', path=REPORT, pointer='') for row in data['sections']),
          'Missing milestone completion report')
    report = parse(entries[REPORT])
    check(report['version'] == 'milestone.v1' and
          all(data[k] == report[k] for k in ('head', 'tree', 'status')), 'Stale milestone report')
    text(report, 'milestone')
    ids = set()
    for row in report['scope']:
        text(row, 'id', 'title', 'change', 'remaining')
        check(row['id'] not in ids and row['prior'] in STATES and row['current'] in STATES,
              'Duplicate obligation or invalid status')
        ids.add(row['id'])
        check(row['evidence'], 'Missing obligation evidence')
        for ref in row['evidence']:
            path, _, fragment = ref.partition('#')
            check(path in entries and path != REPORT, 'Unsubstantiated milestone evidence')
            reference(path, fragment)
    check(ids and not (data['status'] == 'COMPLETE' and
                       any(r['current'] not in ('demonstrated','accepted_in_scope')
                           for r in report['scope'])), 'Open milestone cannot be completed')
    pr91 = report['milestone'] == 'PR #91'
    if pr91:
        check({r['id']: r['title'] for r in report['scope']} ==
              {f'91-{i:02d}': title for i,title in enumerate(SCOPE_91,1)}, 'Frozen scope changed')
    path = report['register']
    reference(path)
    register = parse(entries[path])
    check(all(register.get(k) == data[k] for k in ('head', 'tree')), 'Stale dependency register')
    actual = projection(register, CASES_91 if pr91 else None)
    check(actual == report['engineering'], 'Milestone projection differs from evidence')
    check(not (data['status']=='COMPLETE' and actual['dependency_balance']['remaining']),
          'Actionable dependencies remain')
    for state in ('corrected', 'discovered', 'remaining'):
        check(isinstance(report['defects'][state],list), 'Missing defect inventory')
    check(not any(report['defects'].values()) or report['findings'],
          'Missing evidence for material findings')
    check(data['status'] != 'COMPLETE' or not report['defects']['remaining'],
          'Open material defects prevent completion')
    for row in report['findings']:
        check(row['obligation'] in ids, 'Unassigned finding')
        text(row, 'impact', 'disposition')
        check(row['evidence'] != REPORT, 'Circular finding evidence')
        reference(row['evidence'])
    text(report['external'], 'manufacturer', 'human', 'project', 'installation', 'inspection')
    text(report['scope_control'], 'backlog', 'authorization')
    text(report['critical_path'], 'next', 'proof', 'route')
    text(report['operations'], 'execution', 'measured', 'simulation', 'permission',
         'liabilities', 'unperformed')
    return {'milestone': report['milestone'], 'obligations': len(ids),
            'remaining_dependencies': actual['dependency_balance']['remaining']}
