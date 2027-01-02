import tempfile
import unittest
import warnings
from pathlib import Path, PureWindowsPath
from unittest.mock import patch
from zipfile import ZipFile

from owner_review import (
    BLIND_SECTIONS, BUILD_ROOTS, DATA, FREEZE, MANIFEST, MARKDOWN, SOURCE_GROUPS, ZIP,
    deliver, read_transfer, build, digest, freeze_paths, json_bytes, verify,
)


class OwnerReviewTest(unittest.TestCase):
    head, tree = 'a' * 40, 'b' * 40

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name).resolve() / 'handoff'
        self.folder.mkdir()
        self.ident = {'head': self.head, 'tree': self.tree}
        self.entries = {
            MARKDOWN: b'# INCOMPLETE checkpoint\n\n[One](evidence/facts.json#/points/0)\n',
            'evidence/facts.json': b'{"points":[{"value":1}],"a/b":true}',
            'continuation/resume.md': b'# Resume\n\n[Evidence](../evidence/facts.json#/a~1b)\n',
        }
        self.data = {'version': 'owner-review.v2', **self.ident, 'status': 'INCOMPLETE',
                     'checkpoints': [self.ident], 'artifacts': [
                         {'path': name, **self.ident, 'origin': {'kind': 'recovered',
                          'location': 'prior/' + name, 'bytes': len(body), 'sha256': digest(body)}}
                         for name, body in self.entries.items() if name != MARKDOWN],
                     'sections': [{'id': name, 'path': 'evidence/facts.json', 'pointer': '/points/0'}
                                  for name in ('results', 'validation', 'holds', 'authority')] +
                         [{'id': 'resume', 'path': 'continuation/resume.md', 'pointer': ''}]}

    def evidence(self, path, body):
        contents = json_bytes(body)
        self.entries[path] = contents
        origin = {'kind': 'recovered', 'location': 'test/' + path,
                  'bytes': len(contents), 'sha256': digest(contents)}
        row = {'path': path, **self.ident, 'origin': origin}
        self.data['artifacts'] = [r for r in self.data['artifacts'] if r['path'] != path] + [row]

    def blind_freeze(self):
        def group(paths):
            files = [{'path': path, 'bytes': 7, 'sha256': 'f' * 64} for path in sorted(paths)]
            return {'files': files, 'sha256': digest(json_bytes(files))}
        return {'version': 'blind-freeze.v1', **self.ident, 'signed': True,
                'population': {'products': 24, 'scenarios': 6}, 'builds_from': self.ident,
                'tools': {'node': 'v22', 'python': '3'}, 'inputs_received': False,
                'expected_answers_received': False,
                'settings': {'version': 'blind-workflow-settings.v1',
                             'automatic_model': None, 'review_model': None,
                             'acquisition': 'Ordinary retained capture', 'review': 'Human review',
                             'configuration': 'Defaults'},
                'inventory': {**{name: group(['input/' + name]) for name in SOURCE_GROUPS},
                              'builds': group([root + '/artifact.js' for root in BUILD_ROOTS])}}

    def test_blind_freeze_requires_exact_unexposed_inputs_and_digests(self):
        frozen = self.blind_freeze()
        self.evidence(FREEZE, frozen)
        self.pack()
        with self.assertRaisesRegex(ValueError, 'Unbound blind freeze'):
            self.verify()
        self.data['blind_qualification'] = {'version': 'blind-qualification.v1', 'stage': 'awaiting_inputs'}
        self.pack()
        self.assertEqual(self.verify()['blind_stage'], 'awaiting_inputs')
        for key, value in [('head', 'c' * 40), ('expected_answers_received', True), ('inputs_received', True)]:
            self.evidence(FREEZE, {**frozen, key: value})
            self.pack()
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'stale blind freeze'):
                self.verify()
        frozen['inventory']['rules']['files'][0]['sha256'] = 'a' * 64
        self.evidence(FREEZE, frozen)
        self.pack()
        with self.assertRaisesRegex(ValueError, 'Unsealed blind inventory rules'):
            self.verify()

    def test_freeze_inventory_uses_portable_order_for_windows_paths(self):
        checkout = PureWindowsPath('C:/project/repository')
        steps = [checkout / 'pkg' / name for name in ('beta.ts', 'Gamma.ts', 'alpha.ts')]
        self.assertEqual(freeze_paths(checkout, steps), ['pkg/Gamma.ts', 'pkg/alpha.ts', 'pkg/beta.ts'])

    def test_blind_first_pass_seals_input_manifest_and_distinct_report_outputs(self):
        frozen = self.blind_freeze()
        self.evidence(FREEZE, frozen)
        outputs = {name: 'evidence/' + name + '.json' for name in BLIND_SECTIONS}
        for name, path in outputs.items():
            self.evidence(path, {'recorded': name})
        inputs, sealed, compared = ('evidence/inputs.json', 'evidence/sealed.json', 'evidence/compared.json')
        self.evidence(inputs, {'exact_inputs': ['owner-supplied test fixture']})
        first = {'version': 'blind-first-pass.v1', 'freeze_sha256': digest(self.entries[FREEZE]),
                 'population': frozen['population'], 'input_manifest': inputs,
                 'input_manifest_sha256': digest(self.entries[inputs]),
                 'expected_answers_seen': False, 'outputs': outputs}
        binding = {'version': 'blind-qualification.v1', 'stage': 'first_pass_sealed', 'first_pass': sealed}
        self.data['blind_qualification'] = binding
        self.evidence(sealed, first)
        self.pack()
        self.assertEqual(self.verify()['blind_stage'], 'first_pass_sealed')
        self.evidence(sealed, {**first, 'expected_answers_seen': True})
        self.pack()
        with self.assertRaisesRegex(ValueError, 'stale, exposed'):
            self.verify()
        self.evidence(sealed, first)
        self.evidence(inputs, {'different_inputs': []})
        self.pack()
        with self.assertRaisesRegex(ValueError, 'changed blind input manifest'):
            self.verify()
        self.evidence(inputs, {'exact_inputs': ['owner-supplied test fixture']})
        self.data['status'] = 'COMPLETE'
        self.entries[MARKDOWN] = b'# COMPLETE checked\n'
        self.pack()
        with self.assertRaisesRegex(ValueError, 'still pending'):
            self.verify()
        self.data['blind_qualification'] = {**binding, 'stage': 'compared', 'comparison': compared}
        comparison = {'version': 'blind-comparison.v1', 'first_pass_sha256': digest(self.entries[sealed]),
                      'remaining_blind_holds': 1}
        self.evidence(compared, comparison)
        self.pack()
        with self.assertRaisesRegex(ValueError, 'obligations remain'):
            self.verify()
        self.evidence(compared, {**comparison, 'remaining_blind_holds': 0})
        self.pack()
        self.assertEqual(self.verify()['blind_stage'], 'compared')

    def pack(self, mutate=None, extra=None):
        entries = {**self.entries, DATA: json_bytes(self.data)}
        entries[MANIFEST] = json_bytes({'version': 'owner-review.manifest.v2', **self.ident,
                                       'members': [{'path': name, 'bytes': len(body), 'sha256': digest(body)}
                                                   for name, body in entries.items()]})
        if mutate:
            mutate(entries)
        (self.folder / MARKDOWN).write_bytes(self.entries[MARKDOWN])
        with ZipFile(self.folder / ZIP, 'w') as archive:
            for name, body in entries.items():
                archive.writestr(name, body)
            if extra:
                with warnings.catch_warnings():
                    warnings.simplefilter('ignore', UserWarning)
                    archive.writestr(*extra)

    def verify(self):
        return verify(self.folder, (self.head, self.tree))

    @patch('owner_review.checked_archive')
    def test_unique_standalone_without_producer_or_previous_delivery(self, guard):
        self.pack()
        run, expected = self.folder.parent, (self.head, self.tree)
        result = deliver(run.parent, run, expected, 'PR91-20270101-Inspection')
        guard.assert_called_once_with(run.parent, run)
        with self.assertRaises(FileExistsError):
            deliver(run.parent, run, expected, 'PR91-20270101-Inspection')
        with self.assertRaises(ValueError):
            deliver(run.parent, run, expected, '../elsewhere')
        self.assertEqual(len(list(self.folder.iterdir())), 2)
        with tempfile.TemporaryDirectory() as workspace:
            source = Path(result['transfer']['path'])
            isolated = Path(workspace).resolve() / source.name
            isolated.write_bytes(source.read_bytes())
            self.folder.rename(run / 'hidden')
            self.assertEqual(result['standalone'],read_transfer(isolated,expected)['standalone'])
            with self.assertRaises(ValueError):
                read_transfer(isolated,(self.head,'c'*40))
            isolated.write_bytes(isolated.read_bytes()+b'changed')
            with self.assertRaises(ValueError):
                read_transfer(isolated,expected)

    def test_reopen_without_sources_and_check_both_link_forms(self):
        self.pack()
        result = self.verify()
        self.assertEqual(result['members'], 5)
        self.assertEqual(result['member_hashes_checked'], 4)
        self.assertEqual(result['json_pointers_checked'], 6)
        self.assertEqual(result['evidence_paths_checked'], 7)
        self.assertTrue(result['markdown_identical'])

    def test_extra_file_and_markdown_mismatch(self):
        self.pack()
        other = self.folder / 'EXTRA'
        other.touch()
        with self.assertRaisesRegex(ValueError, 'only the pair'):
            self.verify()
        other.unlink()
        (self.folder / MARKDOWN).write_bytes(b'# INCOMPLETE other')
        with self.assertRaisesRegex(ValueError, 'Markdown differs'):
            self.verify()

    def test_duplicate_unsafe_and_uninventoried_members(self):
        for name, pattern in [(DATA, 'Duplicate'), ('evidence/../escape', 'Unsafe'),
                              ('evidence/unlisted.json', 'inventory differs')]:
            with self.subTest(name=name):
                self.pack(extra=(name, b'{}'))
                with self.assertRaisesRegex(ValueError, pattern):
                    self.verify()

    def test_modified_bytes_fail_even_with_a_valid_zip_crc(self):
        self.pack(lambda entries: entries.__setitem__('evidence/facts.json', b'{"changed":true}'))
        with self.assertRaisesRegex(ValueError, 'size or SHA-256'):
            self.verify()

    def test_stale_head_missing_section_and_dangling_pointer(self):
        self.pack()
        with self.assertRaisesRegex(ValueError, 'Stale manifest'):
            verify(self.folder, ('c' * 40, self.tree))
        section = self.data['sections'].pop()
        self.pack()
        with self.assertRaisesRegex(ValueError, 'required section'):
            self.verify()
        self.data['sections'].append(section)
        self.data['sections'][0]['pointer'] = '/points/01'
        self.pack()
        with self.assertRaisesRegex(ValueError, 'Unresolved JSON Pointer'):
            self.verify()

    def test_evidence_link_must_stay_in_zip_and_resolve(self):
        for destination, pattern in [(b'../outside', 'escapes'), (b'evidence/no.json', 'Missing reference')]:
            self.entries[MARKDOWN] = b'# INCOMPLETE checkpoint\n\n[One](' + destination + b')\n'
            self.pack()
            with self.assertRaisesRegex(ValueError, pattern):
                self.verify()

    def test_compact_alias_preserves_pointer_and_direct_link_offline(self):
        from owner_review import compact, logical_members, parse_json
        self.evidence('evidence/alias.json', parse_json(self.entries['evidence/facts.json']))
        # Make the two sources byte-identical, not merely equal objects.
        self.entries['evidence/facts.json'] = self.entries['evidence/alias.json']
        self.data['artifacts'][0]['origin'].update(bytes=len(self.entries['evidence/facts.json']),
                                                   sha256=digest(self.entries['evidence/facts.json']))
        self.data['sections'][0]['path'] = 'evidence/alias.json'
        expected = (self.head, self.tree)
        def reduce(entries):
            entries.pop(MANIFEST)
            packed = compact(entries, expected)
            entries.clear()
            entries.update(packed)
        self.pack(reduce)
        self.assertEqual(self.verify()['content_references'], 1)
        with ZipFile(self.folder / ZIP) as z:
            entries = {n: z.read(n) for n in z.namelist()}
        self.assertNotIn('evidence/alias.json', entries)
        manifest = parse_json(entries[MANIFEST])
        self.assertEqual(logical_members(entries, manifest, expected)['evidence/alias.json'],
                         entries['evidence/facts.json'])
        alias = next(x for x in manifest['members'] if 'stored_as' in x)
        for target in ['../outside', 'evidence/alias.json', 'continuation/resume.md']:
            alias['stored_as'] = target
            with self.assertRaises(ValueError):
                logical_members(entries, manifest, expected)

    def test_compact_shared_payload_corruption_is_detected(self):
        from owner_review import compact
        def corrupt(entries):
            entries.pop(MANIFEST)
            stored = compact(entries, (self.head, self.tree))
            stored['evidence/facts.json'] = b'{}'
            entries.clear()
            entries.update(stored)
        self.pack(corrupt)
        with self.assertRaises(ValueError):
            self.verify()

    def test_cleanup_requires_verified_successor_and_recovers_only_bound_interruption(self):
        import owner_delivery as deliveries
        import os
        import shutil
        self.pack()
        repo = self.folder.parent / 'repository'
        repo.mkdir()
        runs = repo.parent / 'review-archive' / 'runs'
        old, new, work = [runs / ('pr91-' + k) for k in ['old', 'new', 'work']]
        work.mkdir(parents=True)
        for run in [old, new]:
            shutil.copytree(self.folder, run / 'handoff')
            receipt = verify(run / 'handoff', (self.head, self.tree))
            (run / 'PACKAGE_READBACK.json').write_bytes(json_bytes(receipt))
        os.utime(old / 'handoff' / ZIP, (5, 5))
        (old / 'keep').write_text('original')
        with patch('owner_delivery.recoverable'):
            info = deliveries.inventory(repo, work, new.name, {})
            self.assertEqual(len(info['eligible']), 1)
            pin = digest(json_bytes(info))
            (work / 'DELIVERIES.json').write_bytes(json_bytes(info))
            with patch('owner_delivery.verify', side_effect=ValueError):
                with self.assertRaises(ValueError):
                    deliveries.apply(repo, work, pin)
            self.assertEqual(len(list((old / 'handoff').iterdir())), 2)
            unlink = Path.unlink
            def stop(path):
                if path.name == MARKDOWN:
                    raise OSError('interruption')
                unlink(path)
            with patch.object(Path, 'unlink', stop):
                with self.assertRaises(OSError):
                    deliveries.apply(repo, work, pin)
            self.assertFalse((old / 'handoff' / ZIP).exists())
            self.assertTrue((old / 'handoff' / MARKDOWN).exists())
            self.assertEqual(deliveries.apply(repo, work, pin)['files'], 2)
            self.assertTrue((old / 'keep').exists())
            self.assertTrue((new / 'handoff' / ZIP).is_file())
            self.assertFalse(any((old / 'handoff').iterdir()))

    def test_cleanup_rejects_ambiguous_or_changed_pairs(self):
        import owner_delivery as deliveries
        self.pack()
        for name in ['../pr91-old', 'pr91-old/handoff', 'pr91-old.', 'pr91-/']:
            with self.assertRaises(ValueError):
                deliveries.inside(self.folder.parent, name)
        expected = {n: deliveries.file_id(self.folder / n) for n in (MARKDOWN, ZIP)}
        (self.folder / 'extra').write_text('protected')
        with self.assertRaises(ValueError):
            deliveries.check_files(self.folder.parent, expected)
        (self.folder / 'extra').unlink()
        (self.folder / ZIP).write_bytes(b'altered')
        with self.assertRaises(ValueError):
            deliveries.check_files(self.folder.parent, expected)

    def milestone(self):
        self.data['version']='owner-review.v3'
        register='evidence/fixed.json'
        report='evidence/MILESTONE.json'
        balance=dict(opening=None, baseline=1, new=0, reopened=0, resolved=1, remaining=0)
        points=[dict(id=key, before={'status':'unresolved'}, after={'status':'satisfied'},
                     dependencies=['range']) for key in ('supply','load')]
        dep=dict(id='range', owner='software', classification='binding', actionable=True,
                 first_loss='projection', needed='class', existing='published range',
                 closure_test='remove and restore', unrelated='current unchanged', state='resolved',
                 origin='baseline', products=['converter'], affected=[dict(case='A',id=q['id']) for q in points])
        results=dict(before=dict(satisfied=0, unresolved=2, blocked=0, total=2),
                     after=dict(satisfied=2, unresolved=0, blocked=0, total=2),
                     changed_ids=['load','supply'])
        self.evidence(register,dict(**self.ident,cases={'A':dict(results, decisions=points)},dependencies=[dep],
                                   dependency_balance=balance))
        self.evidence(report,dict(**self.ident,version='milestone.v1',status='INCOMPLETE',
            milestone='Fixture',register=register,scope=[dict(id='1',title='Converter',
            prior='open', current='demonstrated', change='Recovered class', remaining='None',
            evidence=[register+'#/cases/A'])], engineering=dict(dependency_balance=balance,
            fixed={'A':results}), defects=dict(corrected=['class'],discovered=[],remaining=[]),
            findings=[dict(obligation='1',impact='Missing input',disposition='Corrected',evidence=register)],
            external=dict.fromkeys(('manufacturer','human','project','installation','inspection'),'None'),
            critical_path=dict(next='Review',proof='Unchanged scope',route='Owner decision'),
            scope_control=dict(backlog='None',authorization='Unchanged'),
            operations=dict.fromkeys(('execution','measured','simulation','permission','liabilities','unperformed'),'None')))
        self.data['sections'].append(dict(id='milestone',path=report,pointer=''))
        return register, report

    def test_milestone_reconciles_shared_causes_and_separate_decisions(self):
        import json
        register,report=self.milestone()
        self.pack()
        self.assertEqual(self.verify()['remaining_dependencies'],0)
        for path,mutate in [
            (register,lambda v:v['dependency_balance'].update(remaining=1)),
            (register,lambda v:v.update(tree='d'*40)),
            (report,lambda v:v.update(findings=[])),
            (report,lambda v:v['findings'][0].update(evidence=report)),
            (register,lambda v:v['cases']['A']['changed_ids'].pop()),
            (register,lambda v:v['dependencies'][0]['affected'].pop()),
            (register,lambda v:v['cases']['A']['decisions'].pop()),
            (report,lambda v:v.update(milestone='PR #91')),
            (report,lambda v:v.update(tree='c'*40)),
            (report,lambda v:v['findings'][0].update(obligation='missing')),
            (report,lambda v:v['scope'][0].update(evidence=['evidence/fixed.json#/lost'])),
            (report,lambda v:v['operations'].update(liabilities='')),
        ]:
            with self.subTest(path=path):
                original=json.loads(self.entries[path])
                wrong=json.loads(self.entries[path])
                mutate(wrong)
                self.evidence(path,wrong)
                self.pack()
                with self.assertRaises(ValueError):
                    self.verify()
                self.evidence(path,original)
        self.pack()
        self.assertEqual(self.verify()['obligations'],1)

    def test_writer_validates_staged_pair_and_refuses_an_existing_handoff(self):
        self.milestone()
        checkout = self.folder.parent / 'repository'
        checkout.mkdir()
        run = checkout.parent / 'review-archive' / 'runs' / 'current'
        run.mkdir(parents=True)
        inputs = run / 'inputs'
        inputs.mkdir()
        artifacts = []
        for name, body in self.entries.items():
            source = inputs / Path(name).name
            source.write_bytes(body)
            if name != MARKDOWN:
                artifacts.append({'path': name, 'source': source.relative_to(checkout.parent).as_posix(),
                                  'kind': 'recovered', **self.ident})
        plan = run / 'PLAN.json'
        plan.write_bytes(json_bytes({**self.data, 'artifacts': artifacts,
                                    'markdown': (inputs / MARKDOWN).relative_to(checkout.parent).as_posix()}))

        def git(args, **_):
            return self.head if args[-1] == 'HEAD' else self.tree

        with patch('owner_review.subprocess.run'), patch('owner_review.subprocess.check_output', side_effect=git):
            self.assertEqual(build(checkout, run, plan)['members'], 7)
            with self.assertRaises(FileExistsError):
                build(checkout, run, plan)
        self.assertEqual(verify(run / 'handoff', (self.head, self.tree))['members'], 7)


# The contributor and hosted packaging gate also owns the offline research
# lifecycle. A clean reader package must never become an authority channel.
def load_tests(loader, tests, pattern):
    from test_observation_contract import ObservationContract
    tests.addTests(loader.loadTestsFromTestCase(ObservationContract))
    from test_benchmark import Benchmark
    tests.addTests(loader.loadTestsFromTestCase(Benchmark))
    from test_recovery import RecoveryTest
    tests.addTests(loader.loadTestsFromTestCase(RecoveryTest))
    from test_reference_review import DependencyChecks
    tests.addTests(loader.loadTestsFromTestCase(DependencyChecks))
    from test_reference_inventory import ReferenceInventoryTest
    tests.addTests(loader.loadTestsFromTestCase(ReferenceInventoryTest))
    return tests
