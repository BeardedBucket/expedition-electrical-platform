import tempfile
import unittest
import warnings
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from owner_review import DATA, MANIFEST, MARKDOWN, ZIP, build, digest, json_bytes, verify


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

    def test_writer_validates_staged_pair_and_refuses_an_existing_handoff(self):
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
            self.assertEqual(build(checkout, run, plan)['members'], 5)
            with self.assertRaises(FileExistsError):
                build(checkout, run, plan)
        self.assertEqual(verify(run / 'handoff', (self.head, self.tree))['members'], 5)
