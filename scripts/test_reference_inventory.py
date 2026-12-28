"""Fictional research-only controls discovered by the normal archive validation."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from reference_inventory import (ISSUES, assessment, compact, decisions,
                                 hash_of, reconcile, validate_original)
from reference_study import (adjudicated, challenge_brief, compile_queue, digest, first_pair,
                             initialize, pack, receipt, reopen, successor, validate_plan)


def claim(concept='output', literal='47 A', **changes):
    row = dict(concept=concept, subject='QX', literal=literal, unit='A', meaning=literal,
               scope='output', conditions=['low range'], restrictions=['dry'],
               uncertainty='', kind='rating', evidence=[dict(page=1, locator=concept,
               passage=literal, box=[.12, .11, .28, .05])])
    return {**row, **changes}


def original(*rows):
    return dict(rendered_pages=[1], claims=list(rows))


def challenge(pair, findings=None):
    return dict(sealed_pair=hash_of(pair), checks={k:'Rechecked figure' for k in ISSUES},
                findings=findings or [])


def meta(raw, binding, session, second=False):
    return dict(session=session, package=binding['package'], raw=digest(raw),
                environment='fictional offline',
                effort=dict(seconds=None, micro_usd=None, basis='unobserved'),
                attestation='challenged_after_seals' if second else 'isolated_all_pages_rendered')


def sample_study(root, pdf=b'%PDF-fixture'):
    import base64
    parent = root/'prior'
    parent.mkdir()
    identity = dict(model='QX', manufacturer='Fixture', part=None)
    wire = compact(dict(input=[dict(content=[dict(text=compact(identity).decode()),
                  dict(type='input_file', file_data='data:application/pdf;base64,'+
                       base64.b64encode(pdf).decode())])]))
    manifest = dict(binding=dict(identity=identity, media='application/pdf', bytes=len(pdf),
                         digest='sha256:'+digest(pdf)), pages=[1], wire_bytes=len(wire),
                         quote=dict(payload_sha256=digest(wire)))
    historical = {'version':'fictional'}
    transition = digest(b'test')
    scope = dict(plans=[dict(manifest=manifest,hash=digest(compact(manifest)))],
                 terms=dict(batch=613824, comparison=digest(compact(dict(compare=historical,
                                                                         transition=transition)))),
                 limits=dict(batch=613824,product=306912,request=306912,lifetime=1000000),
                 included_only=True, retries=0)
    old = dict(scope=scope, digest=digest(compact(scope)), ledger_authorization=transition)
    (parent/'PROPOSED.json').write_bytes(compact(old))
    (parent/'1-request.json').write_bytes(wire)
    (parent/'source.pdf').write_bytes(pdf)
    pin = initialize(root, parent, old['digest'], [(1,parent/'source.pdf')])
    return pin, reopen(root,pin)[0], old, historical


class ReferenceInventoryTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.pin, self.study, self.old, self.previous = sample_study(self.root)
        self.binding = self.study['items']['1']

    def add(self, side, value, prior=None, session=None):
        raw = compact(value)
        m = meta(raw,self.binding, session or ('A' if side=='A' else 'B'),side=='C')
        return receipt(self.root,self.study,'1',side,prior,(raw,m))

    def filled(self):
        self.add('A',original(claim()))
        self.add('B',original(claim()))
        pair = first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair),pair)
        q = compile_queue(self.root,self.study)
        review = dict(queue=hash_of(q), actions={k:dict(action='confirm',reason='',correction=None)
                      for k in q['rows']}, reviewer='fictional',effort=dict(
                      seconds=None, micro_usd=None, basis='unknown'))
        return q, review

    def test_only_three_clean_members_and_contamination(self):
        with ZipFile(self.root/'1.zip') as z:
            self.assertEqual(z.namelist(),['identity.json','publication.pdf','instructions.md'])
            self.assertEqual(z.read('publication.pdf'),b'%PDF-fixture')
        with ZipFile(self.root/'1.zip','a') as z:
            z.writestr('history.txt','exposed')
        with self.assertRaises(ValueError):
            reopen(self.root,self.pin)
        with self.assertRaises(ValueError):
            pack(dict(self.binding['identity'],expected='47'),b'%PDF-x')
        with self.assertRaises(ValueError):
            self.add('A',dict(original(),prior_results=[]))

    def test_rejects_changed_scope_and_incomplete_render(self):
        with self.assertRaises(ValueError):
            reopen(self.root, '0'*64)
        for sample in [dict(original(),rendered_pages=[]),original(claim(evidence=[])),
                       original(claim(evidence=[dict(page=1,locator='a',passage='b',box=[.9,0,.3,1])]))]:
            with self.assertRaises(ValueError):
                validate_original(sample,1)
        self.old['scope']['plans'][0]['manifest']['pages'].append(2)
        with self.assertRaises(ValueError):
            validate_plan(self.old)

    def test_missing_second_seal_session_reuse_and_immutable_read(self):
        self.add('A',original(claim()))
        with self.assertRaises(FileNotFoundError):
            first_pair(self.root,self.study,'1')
        with self.assertRaises(FileExistsError):
            self.add('A',original())
        self.add('B',original(claim()),session='A')
        with self.assertRaises(ValueError):
            first_pair(self.root,self.study,'1')
        (self.root/'1-A.raw').write_bytes(compact(original()))
        with self.assertRaises(ValueError):
            receipt(self.root,self.study,'1','A')

    def test_challenge_comes_after_both_and_can_find_shared_omission(self):
        self.add('A',original(claim(),claim()))
        self.add('B',original(claim()))
        pair=first_pair(self.root,self.study,'1')
        brief=challenge_brief(pair)
        self.assertEqual(set(brief['first_reads']),{'A','B'})
        c=challenge(pair,[dict(category='restriction',reason='p1 note',targets=[],
                     proposal=claim('new warning','Do not connect',kind='warning'))])
        with self.assertRaises(ValueError):
            self.add('C',dict(c,sealed_pair='stale'),pair)
        with self.assertRaises(ValueError):
            self.add('C',c,pair,session='A')
        self.add('C',c,pair)
        q=compile_queue(self.root,self.study)
        dx=q['diagnostics']['1']
        self.assertEqual(dx['duplicate_occurrences'],1)
        self.assertEqual(len(dx['challenge_only']),1)
        self.assertEqual(dx['challenge_categories'],{'restriction':1})
        self.assertIn('Challenged',q['rows']['1-'+dx['challenge_only'][0]]['reasons'])

    def test_false_agreement(self):
        for v in [claim(subject='QY'),claim(literal='74 A'),claim(unit='V'),claim(meaning='74 A'),
                  claim(conditions=[]),claim(restrictions=[]),claim(scope='input'),
                  claim(evidence=[dict(page=1,locator='output',passage='47 A',box=[.6,.1,.1,.1])])]:
            x=reconcile(self.binding,original(claim()),original(v),challenge({}))
            self.assertFalse(x['metrics']['matched_evidence'])
            self.assertTrue(all(r['reasons'] for r in x['rows'].values()))
        same=claim(subject='QY')
        q=reconcile(self.binding,original(same),original(same),challenge({}))
        self.assertTrue(any('Check model ownership' in row['reasons']for row in q['rows'].values()))

    def test_predetermined_sampler_is_order_independent_and_no_authority(self):
        rows=[claim('label'+letter,letter,unit='',kind='description',conditions=[],restrictions=[])
              for letter in 'abcdefg']
        def sample(readings):
            report=reconcile(self.binding,original(*readings),original(*rows),challenge({}))
            return {k for k,v in report['rows'].items() if v['reasons']}
        self.assertEqual(sample(rows),sample(rows[::-1]))
        self.assertEqual(len(sample(rows)),5)
        self.add('A',original(*rows))
        self.add('B',original(*rows))
        pair=first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair),pair)
        q=compile_queue(self.root,self.study)
        review=dict(queue=hash_of(q),reviewer='fictional',effort=meta(b'',self.binding,'a')['effort'],
                    actions={k:dict(action='confirm',reason='',correction=None)
                             for k,v in q['rows'].items() if v['reasons']})
        r=adjudicated(q,review)
        self.assertTrue(r['research_only'])
        self.assertEqual(r['denominators'],dict(human_confirmed=3,independently_corroborated=4))

    def test_stale_owner_review_and_targeted_resolution(self):
        q,review=self.filled()
        key=next(k for k,row in q['rows'].items() if row['claim'])
        for action in ('insufficient','clarification'):
            review['actions'][key]=dict(action=action,reason='unclear',correction=None)
            self.assertEqual(decisions(q,review)[key]['status'],'unresolved')
        review['actions'][key]=dict(action='correct',reason='p1 scope',correction=claim(scope='DC'))
        self.assertEqual(decisions(q,review)[key]['value']['scope'],'DC')
        review['actions'][key]['reason']=''
        with self.assertRaises(ValueError):
            decisions(q,review)
        q['rows'][key]['reasons'].append('dispute')
        with self.assertRaisesRegex(ValueError,'Stale'):
            decisions(q,review)

    def test_successor_rejects_stale_seal_and_preserves_individual_plans(self):
        q,review=self.filled()
        final=adjudicated(q,review)
        args=(self.old,self.previous,self.study,q,review,final)
        with self.assertRaises(ValueError):
            successor(*args,'wrong')
        x=successor(*args,hash_of(final))
        self.assertNotEqual(x['digest'],self.old['digest'])
        self.assertFalse(x['authorized'])
        self.assertEqual(self.old['scope']['plans'],x['scope']['plans'])
        self.assertEqual(self.old['scope']['limits'],x['scope']['limits'])
        final['assertions'].clear()
        with self.assertRaises(ValueError):
            successor(*args,hash_of(final))

    def test_distinct_denominators_and_missing_evidence(self):
        data={k:dict(value=claim(k),status=s,source='paper') for k,s in
              [('a','human_confirmed'),('b','independently_corroborated'),('c','unresolved')]}
        use=dict(request='one',alternative='one',decision='check')
        observed=dict(ordinary='missed',independent='missed',causes=['extraction','interpretation'],
                      evidence='p1',restriction_lost=True,uses=[use,use,dict(use,request='two')])
        r=assessment(data,dict(a=observed,b=dict(observed,ordinary='unavailable',independent='unavailable',
                     restriction_lost=False,causes=['unavailable'],uses=[])))
        self.assertEqual(r['human_confirmed']['both_missed'],['a'])
        self.assertEqual(r['human_confirmed']['uses'],2)
        self.assertEqual(r['independently_corroborated']['paired_denominator'],0)
        self.assertEqual(r['independently_corroborated']['both_missed'],[])

    def test_conflicting_readings_need_real_resolution(self):
        self.add('A',original(claim()))
        self.add('B',original(claim(literal='74 A')))
        pair=first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair,[dict(category='quantity',reason='transposed',targets=['B0'],
                                         proposal=claim())]),pair)
        q=compile_queue(self.root,self.study)
        review=dict(queue=hash_of(q),reviewer='fictional',effort=meta(b'',self.binding,'a')['effort'],
                    actions={k:dict(action='confirm',reason='p1 selected',correction=None)
                             for k in q['rows']})
        with self.assertRaisesRegex(ValueError,'Competing values'):
            adjudicated(q,review)
        target=next(k for k,row in q['rows'].items()if 'B0' in row.get('readings',{}))
        review['actions'][target].update(action='insufficient',reason='transposed at p1')
        final=adjudicated(q,review)
        self.assertEqual(final['unresolved'],[target])
        self.assertEqual(final['denominators'],{'human_confirmed':1})
        review['actions'][target].update(action='correct',correction=claim())
        self.assertEqual(len(adjudicated(q,review)['assertions']),1)

    def test_quantity_dispute_does_not_duplicate_restriction_loss(self):
        self.add('A',original(claim()))
        self.add('B',original(claim(literal='74 A')))
        pair=first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair),pair)
        q=compile_queue(self.root,self.study)
        actions={k:dict(action='confirm',reason='p1',correction=None) for k in q['rows']}
        for k,row in q['rows'].items():
            if 'B0' in row.get('readings',{}):
                actions[k].update(action='correct',correction=claim())
        review=dict(actions=actions,queue=hash_of(q),reviewer='fictional',
                    effort=meta(b'',self.binding,'a')['effort'])
        report=adjudicated(q,review)
        self.assertEqual(len(report['assertions']),1)
        self.assertEqual(report['challenge_outcomes'],{})
        self.assertEqual(list(report['restriction_comparison'].values()),[dict(A=[],B=[])])
