from pathlib import Path
import os
import tempfile
import unittest

from recovery import (inspect_point, save, close_point, digest, encode, evidence_scope, health, quarantine, relative,
                      scan, verify_recovery)


class RecoveryTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.source = self.root / 'source'
        self.source.mkdir()
        self.out = quarantine(self.root / 'new installation')
        self.head = {'authority': digest(b'approved'), 'book': digest(b'prefix')}
        for root in [self.source, self.out]:
            (root / 'A').write_bytes(b'ticket')
            os.link(root / 'A', root / 'A.admitting')
            (root / '1.event').write_bytes(b'{}')
        self.initial = scan(self.source, {})
        self.deps = {'A': ['A.admitting'], 'A.admitting': ['A'], '1.event': []}
        self.point = close_point(self.initial, scan(self.source, {}), self.deps, self.head)
        self.pin = digest(encode(self.point))

    def verify(self, history=None):
        return verify_recovery(self.out, self.point, self.pin, self.head if history is None else history)

    def test_portable_inactive_history(self):
        self.assertEqual(self.verify(), self.verify())
        self.assertEqual(self.verify()['identities'], 2)
        latest = dict(authority=digest(b'withdrawn'), book=digest(b'charged'))
        report = self.verify(latest)
        self.assertEqual(report['divergent_history'], ['authority', 'book'])
        self.assertEqual(self.verify({})['state'], 'history hold')
        self.assertFalse(report['dispatch'] or report['approval'] or report['settlement'])
        self.point['frontier'] = latest
        with self.assertRaises(ValueError):
            self.verify(latest)
        with self.assertRaises(FileExistsError):
            quarantine(self.out)

    def test_external_witness(self):
        witness = self.root / 'witness.json'
        manifest = self.root / 'point.json'
        save(witness, dict(expected=self.pin, frontier=self.head))
        save(manifest, self.point)
        self.assertEqual(inspect_point(self.out, manifest, witness), self.verify())
        with self.assertRaises(ValueError):
            inspect_point(self.out, manifest, self.out / 'A')

    def test_no_same_content_witness(self):
        f = self.out / 'A.admitting'
        f.unlink()
        f.write_bytes(b'ticket')
        with self.assertRaises(ValueError):
            self.verify()

    def test_failures(self):
        f = self.out / '1.event'
        f.unlink()
        with self.assertRaises(ValueError):
            self.verify()
        for data in (b'[]', b'{'):
            f.write_bytes(data)
            with self.assertRaises(ValueError):
                self.verify()

    def test_incomplete_journal(self):
        (self.source / '3.event').touch()
        self.deps['3.event'] = []
        stage = scan(self.source, {})
        with self.assertRaisesRegex(ValueError, 'Noncontiguous'):
            close_point(stage, stage, self.deps, self.head)

    def test_cut(self):
        with self.assertRaises(ValueError):
            close_point(self.initial, self.initial, dict(self.deps, A=['absent']), self.head)
        (self.source / '1.event').write_bytes(b'[]')
        with self.assertRaises(ValueError):
            close_point(self.initial, scan(self.source, {}), self.deps, self.head)
        (self.source / '1.pending').touch()
        with self.assertRaises(ValueError):
            scan(self.source, {})

    def test_portable_runtime_is_evidence(self):
        for folder in ('repository', 'retained', 'portable/runtime'):
            modules = self.source / folder / 'node_modules'
            modules.mkdir(parents=True)
            (modules / 'native.node').write_bytes(b'non-interchangeable')
        view = scan(self.source, {}, inventory=True)
        self.assertEqual([f['path'] for f in view['files'] if f['path'].endswith('.node')],
                         ['portable/runtime/node_modules/native.node', 'retained/node_modules/native.node'])
        self.assertEqual([f[0] for f in view['excluded']], ['repository/node_modules/native.node'])

    def test_exclusions(self):
        for private in ('secrets', 'blind-answer-key', 'expected-answers.json'):
            (self.source / private).mkdir()
            (self.source / private / 'excluded').touch()
        view = scan(self.source, {})
        self.assertEqual(len(view['files']), 3)
        self.assertEqual(len(view['excluded']), 3)
        with self.assertRaises(ValueError):
            close_point(view, view, self.deps, self.head)
        for path in ('../outside', '/tmp', 'x:y', 'c:\\', 'a/../b', 'aux.txt', 'a//b', 'x.'):
            with self.assertRaises(ValueError):
                relative(path)

    def test_retention(self):
        src = self.initial['files'][0]
        data = (self.source / src['path']).read_bytes()
        def scope(status='unchanged', content=data):
            return evidence_scope(self.source, src, content, status)
        self.assertEqual(scope()['mode'], 'receipt')
        for status in ('failed', 'disputed', 'new'):
            self.assertEqual(scope(status)['mode'], 'full')
        self.assertEqual(scope(content=b'changed')['mode'], 'full')
        (self.source / src['path']).write_bytes(b'substituted')
        self.assertEqual(scope()['comparison'], 'blocked')
        (self.source / src['path']).unlink()
        self.assertEqual(scope()['historical'], 'missing')

    def test_health(self):
        self.assertEqual(health(14400, 0, 74_999_999_999, 1, 1),
                         dict(stale=False, warning=True, destination='fits', offline_design=True))
        self.assertTrue(health(14401, 0, 0, 1, 0)['stale'])
        self.assertEqual(health(0, None, 0, 1, 0)['destination'], 'full')
        self.assertEqual(health(0, None, 0, 1, None)['destination'], 'unavailable')
