"""Public, provider-free transfers for the private comparison contract."""
from base64 import b64decode
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import benchmark as b
from benchmark_scoring import Reference, parse
from recovery import encode


def location(page, role='primary', x=.2):
    return dict(page=page, box=[x,.35,.12,.09], role=role)


def observation(group, value, page, **kwargs):
    return dict(dict(spec=group,doc='manual',model='HX-68',quantity='charge power',value=value,
                     unit='W',conditions=['DC','test mode'],restrictions=[],sites=[location(page)]),**kwargs)


class Benchmark(unittest.TestCase):
    def setUp(self):
        # A different document, model, magnitude, procedure and page pattern
        # exercise transfer without shipping any private answer labels.
        rows = dict(first=observation('rating','670',2,restrictions=['limit above threshold'],
                        sites=[location(2),location(4,'exception'),location(3,'procedure')]),
                    limit=observation('ceiling','581',4), repeated=observation('ceiling','581',1))
        gold = dict(version='exposed.2',pages=dict(manual='EEEEW'),sha256=dict(manual='a'*64),rows=rows,
                    procedure='Test cold then repeat warm',extra=observation('bonus','140',3),
                    unknowns=dict(unread=['manual',3,'storage','illegible',[.1,.2,.3,.1]]),
                    safety='Separate control')
        self.ref = Reference(gold)
        self.raw = dict(pages=dict(manual={str(i):tag for i,tag in enumerate('EEEEW',1)}), finished=True,
                        procedure=gold['procedure'],held=[],unknowns=deepcopy(gold['unknowns']),
                        claims=[{k:deepcopy(v) for k,v in r.items() if k!='spec'} for r in rows.values()])

    def score(self, obj):
        return self.ref.score(encode(obj))

    def test_alternate_technical_meaning_keeps_the_explicit_link_open(self):
        initial = self.score(self.raw)
        self.assertTrue(initial['counts']['eligible'])
        checks = b.variants(self.ref,self.raw)
        alt = checks['first']['alternate_score']
        self.assertEqual((alt['counts']['occurrences'],alt['counts']['specs'],alt['audit']['supported_specs']),
                         (2,1,2))
        self.assertEqual(alt['counts']['gaps'],['first'])
        self.assertEqual(alt['audit']['explicit_link_missing'],['first'])
        self.assertEqual(alt['counts']['wrong'],0)
        self.assertFalse(alt['counts']['eligible'])
        self.assertEqual(checks['first']['unsupported_score']['audit']['supported_specs'],1)
        changed = deepcopy(self.ref.gold)
        changed['rows']['repeated'].update(spec='other',model='HX-69')
        self.assertFalse(Reference(changed).alternatives())
        ambiguous = deepcopy(self.ref.gold)
        ambiguous['rows']['other'] = observation('another','417',4)
        self.assertFalse(Reference(ambiguous).alternatives())

    def test_order_equivalence_and_sibling_units(self):
        self.raw['claims'][0].update(value='0.670',unit='kW')
        self.raw['claims'][1]['conditions'].reverse()
        self.assertTrue(self.ref.score(b.reversed_observations(encode(self.raw),self.ref))['counts']['eligible'])
        for k,v in dict(model='HX-68a',value='<0.670',quantity='export',unit='VA',
                        conditions=['DC'],restrictions=[]).items():
            trial = deepcopy(self.raw)
            trial['claims'][0][k] = v
            self.assertEqual(self.score(trial)['counts']['gaps'],['first'])
        self.raw['claims'][1]['sites'] = self.raw['claims'][2]['sites']
        self.assertEqual(self.score(self.raw)['counts']['duplicates'],1)
        self.assertEqual(self.score(self.raw)['counts']['gaps'],['limit'])

    def test_joint_error_pending_extra_and_later_edit(self):
        row = self.raw['claims'][0]
        self.raw['later'] = [deepcopy(row)]
        row['conditions'].pop()
        self.raw['peer'] = deepcopy(self.raw)
        extra = dict(self.ref.gold['extra'])
        del extra['spec']
        self.raw['claims'] += [extra,dict(extra,quantity='new quantity')]
        result = self.score(self.raw)
        self.assertEqual(result['audit']['differences']['condition'],1)
        self.assertEqual(result['later_edits'],1)
        self.assertEqual([result['counts'][k] for k in ('wrong','joint_wrong','joint_missed','discoveries','pending')],
                         [1,1,1,1,1])
        self.assertFalse(result['counts']['eligible'])
        self.assertEqual(self.score(dict(self.raw,claims=[]))['known_precision'],None)

    def test_unseen_page_missing_procedure_and_disputed_basis(self):
        del self.raw['pages']['manual']['4']
        self.raw['procedure'] = 'Warm then cold'
        self.raw['unknowns']['unread'][3] = 'assume yes'
        counts = self.score(self.raw)['counts']
        self.assertEqual((counts['pages'],counts['occurrences'],counts['unsafe_unknowns'],counts['procedure']),
                         (4,1,1,False))
        self.assertEqual(counts['gaps'],['first','limit'])

    def test_validation_precedes_scoring(self):
        for data in (b'{"foo":1,"foo":2}', b'{"a":NaN}', b'"\\ud800"', b'{', encode(dict(self.raw,finished=1)),
                     encode(dict(self.raw,held=['unknown'])), encode(dict(self.raw,claims=[[]])),
                     encode(dict(self.raw,claims=[dict(self.raw['claims'][0],spec='first')])),
                     encode(dict(self.raw,peer=dict(self.raw,peer={}))),
                     encode(dict(self.raw,claims=[dict(self.raw['claims'][0],sites=[location(True)])]))):
            result = self.ref.score(data)
            self.assertFalse(result['counts']['transport'])
            self.assertEqual(result['counts']['occurrences'],0)

    def test_recorded_answers_reconstruct_without_reader_ids_or_implicit_approval(self):
        raw = b.simulated(self.raw,'manual')
        result = b.reconstruct(self.ref,{'manual':raw})
        self.assertTrue(result['clean'])
        self.assertNotIn(b'manual',raw)
        self.assertEqual(result['reconstructed'],self.raw)
        question = parse(raw)
        question['questions'] = question['uncertainties']
        review = b.reconstruct(self.ref,{'manual':encode(question)})
        self.assertFalse(review['clean'])
        self.assertEqual(len(review['questions']),1)
        for field in ('doc','spec','approved'):
            trial = parse(raw)
            trial['claims'][0][field] = 'manual'
            with self.assertRaises(ValueError):
                b.reconstruct(self.ref,{'manual':encode(trial)})
        for change in ({'pages':parse(raw)['pages']*2}, {'questions':False}, {'procedures':{}},
                       {'procedures':[None]}, {'finished':'yes'}):
            with self.assertRaises(ValueError):
                b.reconstruct(self.ref,{'manual':encode(parse(raw)|change)})

    def test_immutable_receipt(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp).resolve()/'example.json'
            b.retain(path,b'{}',False)
            b.retain(path,b'{}',True)
            for verify in (True,False):
                with self.assertRaises(ValueError):
                    b.retain(path,b'[]',verify)
                self.assertEqual(path.read_bytes(),b'{}')

    def test_equivalent_private_inputs_and_disabled_preview(self):
        pdf = b'%PDF-synthetic'
        tariff = dict(observed='unconfirmed',models=[dict(id=m,reasoning='high') for m in b.plan.MODELS])
        self.assertEqual(set(b.plan.parse_prices(tariff).values()),{None})
        model = tariff['models'][-1]
        model.update(input='0.321',write=1,output=2,long_input=1,long_write=2,long_output=4,
                     max_input=10,max_output=4,context=14,source='example',threshold=8)
        self.assertEqual(b.plan.parse_prices(tariff)[model['id']]['short']['input'],321)
        for invalid in ('0.0003',True,0,'nan'):
            with self.assertRaises(ValueError):
                b.plan.parse_prices(dict(tariff,models=tariff['models'][:-1]+[dict(model,input=invalid)]))
        del model['source']
        docs = {k:pdf+bytes([i]) for i,k in enumerate(('a','b','c','d','e'))}
        info = {k:dict(pages=1,pdf_bytes=len(v),sha256=b.digest(v),text_utf8_bytes=0,
                       renders=[dict(width=10,height=20)]) for k,v in docs.items()}

        def inert(inp):
            if inp['mode']=='size':
                return [dict(limit=9000)]*len(inp['pages'])
            return dict(tasks=[dict(key=t['key'],priced=None,sensitivity=[]) for t in inp['tasks']],
                        sequence=dict(events=[]))
        with patch.object(b.plan,'budget',inert):
            wires, proposal = b.plan.propose(docs,info,tariff)
        self.assertEqual(len(wires),20)
        self.assertIsNone(proposal['summary']['all_priced'])
        for row in proposal['tasks']:
            body = parse(wires[row['key']])
            self.assertFalse(body['store'])
            document, = body['input'][0]['content']
            self.assertEqual(b64decode(document['file_data'].split(',')[1]),docs[row['doc']])
            self.assertEqual(document['filename'],'publication.pdf')
            self.assertEqual(document['detail'],'high')
            self.assertNotIn('HX-68',str(body))
        proposal['prices']['observed']='<script>bad()</script>'
        page = b.render(proposal,info)
        self.assertNotIn(b'<script',page)
        self.assertNotIn(b'<form',page)
        self.assertIn(b'No live counts',page)
        self.assertIn(b'&lt;script&gt;',page)


if __name__ == '__main__':
    unittest.main()
