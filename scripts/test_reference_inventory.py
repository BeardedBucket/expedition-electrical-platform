"""Fictional research-only controls discovered by the normal archive validation."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from reference_inventory import (ISSUES, assessment, compact, decisions,
                                 hash_of, meaning, reconcile, validate_original)
from reference_service import execute
from reference_study import (adjudicated, challenge_brief, compile_queue, coverage, digest, first_pair,
                             get, initialize, pack, present, receipt, reopen, successor, validate_plan)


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
            self.add('A',original(claim('second')))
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
        self.assertEqual(len(sample(rows)),3)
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

    def test_review_reasons_bound_to_choice_and_contract(self):
        q,review=self.filled()
        key=next(k for k,row in q['rows'].items() if row['claim'])
        self.assertEqual(q['decision_contract'],'maintainer.v4')
        q['decision_contract']='maintainer.v2'
        review['queue']=hash_of(q)
        old=dict(q,decision_contract='maintainer.v1')
        for verb in ['reject','insufficient']:
            action=review['actions'][key]=dict(action=verb,correction=None)
            for partial in [True,False]:
                action.pop('reason',None)
                for raw in [None,'',' \t\n','\u200b\ufeff\u0085']:
                    if raw is not None:
                        action['reason']=raw
                    with self.assertRaisesRegex(ValueError,'Explain'):
                        decisions(q,review,draft=partial)
                    # Historical optional reasons remain optional on old bytes.
                    decisions(old,dict(review,queue=hash_of(old)),draft=partial)
                action['reason']='No applicable condition'
                self.assertNotIn(decisions(q,review,draft=partial)[key]['status'],
                                 ['human_confirmed','independently_corroborated'])
                with self.assertRaisesRegex(ValueError,'Stale'):
                    decisions(old,review,draft=partial)
        review['actions'][key]=dict(action='confirm',correction=None)
        self.assertEqual(decisions(q,review)[key]['status'],'human_confirmed')

    def test_stale_owner_review_and_targeted_resolution(self):
        q,review=self.filled()
        key=next(k for k,row in q['rows'].items() if row['claim'])
        legacy=dict(q)
        del legacy['decision_contract']
        review['actions'][key]=dict(action='clarification',reason='unclear',correction=None)
        self.assertEqual(decisions(legacy,dict(review,queue=hash_of(legacy)))[key]['status'],'unresolved')
        with self.assertRaisesRegex(ValueError,'Invalid action'):
            decisions(q,review)
        review['actions'][key]=dict(action='insufficient',issue='measurement',reason='missing duty',correction=None)
        self.assertEqual(decisions(q,review)[key]['status'],'unresolved')
        review['actions'][key]=dict(action='correct',reason='p1 scope',correction=claim(scope='DC'))
        self.assertEqual(decisions(q,review)[key]['value']['scope'],'DC')
        review['actions'][key]['reason']=''
        self.assertEqual(decisions(q,review)[key]['value']['scope'],'DC')
        with self.assertRaisesRegex(ValueError,'Explain'):
            decisions(legacy,dict(review,queue=hash_of(legacy)))
        with self.assertRaisesRegex(ValueError,'Invalid action'):
            decisions(legacy,dict(review,queue=hash_of(legacy),actions={
                **review['actions'],key:dict(action='reject',correction=None,reason='inspected')}))
        other=dict(q,decision_contract='unsupported')
        with self.assertRaisesRegex(ValueError,'contract'):
            decisions(other,dict(review,queue=hash_of(other)))
        q['rows'][key]['reasons'].append('dispute')
        with self.assertRaisesRegex(ValueError,'Stale'):
            decisions(q,review)

    def test_draft_excludes_automatic_credit_and_foreign_actions(self):
        q,review=self.filled()
        key=next(k for k,row in q['rows'].items() if row['claim'])
        q['rows']['second']=dict(q['rows'][key])
        review['actions']['second']=dict(review['actions'][key])
        review['queue']=hash_of(q)
        single=dict(review,actions={key:dict(action='insufficient',issue='measurement',reason='No duty stated',correction=None)})
        held=decisions(q,single,draft=True)
        self.assertEqual(set(held),{key})
        self.assertEqual(held[key]['status'],'unresolved')
        self.assertEqual(held[key]['remaining'],1)
        for actions in [{},{'foreign':single['actions'][key]},review['actions'] | {'x':{}}]:
            with self.assertRaisesRegex(ValueError,'foreign'):
                decisions(q,dict(single,actions=actions),draft=True)
        with self.assertRaisesRegex(ValueError,'Incomplete'):
            adjudicated(q,single)
        with self.assertRaisesRegex(ValueError,'Stale'):
            decisions(q,dict(single,queue=hash_of({})),draft=True)
        for change in [dict(passage='987 A'),dict(locator='sibling row'),dict(box=[0,0,1,1])]:
            foreign=claim(scope='DC',evidence=[dict(claim()['evidence'][0],**change)])
            single['actions'][key].pop('issue',None)
            single['actions'][key].update(action='correct',correction=foreign)
            for draft in (False,True):
                with self.assertRaisesRegex(ValueError,'original evidence'):
                    decisions(q,dict(review,actions=review['actions']|single['actions']),draft=draft)
        single['actions'][key]['correction']=claim()
        with self.assertRaisesRegex(ValueError,'Unchanged'):
            decisions(q,single,draft=True)
        single['actions'][key]['correction']=claim(conditions=['low range','test bench'])
        edit=decisions(q,single,draft=True)[key]
        self.assertEqual(edit['value']['conditions'],['low range','test bench'])
        self.assertEqual(q['rows'][key]['claim'],claim())

    def test_unavailable_evidence_cannot_be_promoted_by_editing_its_kind(self):
        absent=claim(kind='unavailable',uncertainty='No model attribution on the page')
        for side in ('A','B'):
            self.add(side,original(claim(concept='input'),absent))
        pair=first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair),pair)
        q=compile_queue(self.root,self.study)
        key=next(k for k,row in q['rows'].items() if row['claim']==absent)
        action=dict(action='correct',correction=claim())
        draft=dict(queue=hash_of(q),reviewer='fictional',actions={key:action},
                   effort=meta(b'',self.binding,'a')['effort'])
        with self.assertRaisesRegex(ValueError,'unavailable evidence'):
            decisions(q,draft,draft=True)
        action.update(action='reject',issue='measurement',reason='The model is missing',correction=None)
        self.assertEqual(decisions(q,draft,draft=True)[key]['remaining'],1)

    def test_reject_is_targeted_and_disputed_absence_is_never_credit(self):
        true=claim()
        sibling=dict(true,subject='QY')
        separate=claim(concept='input',literal='9 A',scope='input')
        self.add('A',original(true,separate))
        self.add('B',original(sibling,separate))
        pair=first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair),pair)
        q=compile_queue(self.root,self.study)
        q['rows']['page']=dict(claim=None,binding=self.binding,reasons=['Readers disagree about this page'])
        actions={k:dict(action='confirm',reason='',correction=None) for k in q['rows']}
        review=dict(queue=hash_of(q),reviewer='fictional',actions=actions,
                    effort=meta(b'',self.binding,'a')['effort'])
        disputed,=[k for k,r in q['rows'].items() if r.get('alternatives')]
        absence=next(k for k,r in q['rows'].items() if r['claim'] is None)
        actions[disputed]['selection']=meaning(sibling)
        with self.assertRaisesRegex(ValueError,'wrong-subject'):
            adjudicated(q,review)
        actions[disputed].update(action='reject',selection=None,issue='measurement',reason='Other model')
        with self.assertRaisesRegex(ValueError,'Select'):
            adjudicated(q,review)
        actions[disputed]['selection']=meaning(sibling)
        actions[absence].update(action='reject',issue='measurement',reason='One region missed')
        final=adjudicated(q,review)
        self.assertEqual(set(final['rejected']),{absence,disputed})
        self.assertEqual(set(final['unresolved']),{absence,disputed})
        row=final['decisions'][disputed]
        self.assertEqual(row['status'],'rejected')
        self.assertEqual(row['value'],sibling)
        self.assertEqual(row['unselected'],[meaning(true)])
        self.assertEqual(row['remaining'],1)
        self.assertEqual([v['value'] for v in final['assertions'].values()],[separate])
        self.assertEqual(final['denominators'],{'human_confirmed':1})
        actions[absence].pop('issue',None)
        actions[absence].update(action='correct',correction=claim())
        with self.assertRaisesRegex(ValueError,'empty region'):
            adjudicated(q,review)
        actions[absence].update(action='confirm',correction=None)
        actions[disputed].update(action='insufficient',selection=None)
        held=adjudicated(q,review)
        self.assertEqual(held['decisions'][disputed]['remaining'],2)
        self.assertEqual(held['decisions'][absence]['status'],'sample_inspected')
        self.assertEqual(held['assertions'],final['assertions'])
        self.assertFalse(held['rejected'])
        actions[disputed].pop('issue',None)
        actions[disputed].update(action='confirm',selection=meaning(true))
        restored=adjudicated(q,review)
        self.assertEqual(restored['denominators'],{'human_confirmed':2})
        self.assertEqual(restored['unresolved'],[])
        self.assertEqual(restored['rejected'],[])
        self.assertEqual(q['rows'][disputed]['readings']['B0'],sibling)

    @patch('reference_study.source_survey')
    def test_service_binds_exact_pages_reopens_final_and_rejects_damaged_evidence(self,survey):
        q,review=self.filled()
        survey.return_value=dict(source=self.binding['sha256'],version='test',
                                 pages=[dict(spans=[],unlocated=0)])
        from reference_regions import display_image
        ppm=b'P6\n8 8\n255\n'+bytes(8*8*3)
        png=display_image(ppm)
        with self.assertRaisesRegex(ValueError,'publication'):
            present(self.root,q,{'1':b'other'})
        with patch('reference_study.subprocess.run') as run:
            run.return_value.stdout=ppm
            run.return_value.stderr=b""
            display=execute(self.root,self.pin,'queue',{})
        queue=get(self.root/'queue.json')
        with patch('reference_study.subprocess.run',side_effect=AssertionError('Re-rendered review')):
            self.assertEqual(display,execute(self.root,self.pin,'queue',{}))
        self.assertEqual(survey.call_count,1)
        self.assertEqual(display['queue'],hash_of(queue))
        self.assertEqual(queue['rendered_pages'],{'1-1.png':digest(png)})
        self.assertEqual(queue['rendered'],hash_of(queue['rendered_pages']))
        html=(self.root/'review.html').read_bytes()
        self.assertIn(digest(png).encode(),html)
        self.assertEqual(display['view'],digest(html))
        self.assertNotIn(b'__RESEARCH_DATA__',html)
        key=next(k for k,row in queue['rows'].items() if row['claim'])
        single=dict(queue=hash_of(queue),actions={key:dict(action='reject',issue='measurement',reason='Incorrect reading',correction=None)},
                    reviewer='fictional',effort=review['effort'])
        for command in ('draft','review'):
            with self.assertRaisesRegex(ValueError,'Explain'):
                execute(self.root,self.pin,command,dict(review=dict(single if command=='draft' else
                    dict(review,queue=hash_of(queue)),actions={
                        **({} if command=='draft' else review['actions']),
                        key:dict(action='reject',correction=None,reason=' ')})))
        saved=execute(self.root,self.pin,'draft',dict(review=single))
        self.assertEqual(saved,dict(queue=hash_of(queue),saved=1,
                         dispositions={key:dict(action='reject',status='rejected',remaining=0)}))
        self.assertFalse((self.root/'actions.json').exists())
        self.assertFalse((self.root/'reference.json').exists())
        for member,data in [('1-1.png',png),('review.html',html)]:
            path=self.root/member
            path.write_bytes(data+b'changed')
            with self.assertRaisesRegex(ValueError,'Changed rendered|Stale evidence'):
                execute(self.root,self.pin,'draft',dict(review=single))
            path.write_bytes(data)
            self.assertEqual(execute(self.root,self.pin,'draft',dict(review=single)),saved)
        review.update(queue=hash_of(queue))
        review['actions'].update(single['actions'])
        rejected=execute(self.root,self.pin,'review',dict(review=review))
        self.assertEqual((rejected['held'],rejected['rejected'],rejected['assertions']),(0,1,0))
        review['actions'][key]=dict(action='correct',reason='',correction=claim(scope='DC output'))
        with self.assertRaisesRegex(ValueError,'Stale review'):
            execute(self.root,self.pin,'accept',dict(review=review,reference=rejected['reference']))
        preview=execute(self.root,self.pin,'review',dict(review=review))
        before=survey.return_value
        survey.return_value=dict(before,version='changed')
        with self.assertRaisesRegex(ValueError,'Stale evidence'):
            execute(self.root,self.pin,'accept',dict(review=review,reference=preview['reference']))
        survey.return_value=before
        accepted=execute(self.root,self.pin,'accept',dict(review=review,reference=preview['reference']))
        self.assertEqual(accepted,preview)
        self.assertEqual((accepted['held'],accepted['rejected'],accepted['assertions']),(0,0,1))
        self.assertEqual(accepted['dispositions'][key],dict(action='correct',status='human_confirmed',remaining=0))
        self.assertEqual(get(self.root/'reference.json'),adjudicated(queue,get(self.root/'actions.json')))
        self.assertEqual(get(self.root/'queue.json'),queue)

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

    def test_same_printed_region_different_applicability(self):
        for x,y,kind in [('continuous','peak','basis'),('nominal','maximum','basis'),
                         ('charge','discharge','scope'),('10 s','30 s','condition'),
                         ('Mode A','Mode B','condition'),('12 V','24 V','condition'),
                         ('0 °C','25 °C','condition'),('dry','wet','condition'),
                         ('continuous','continuous','basis')]:
            with self.subTest(x=x,y=y), TemporaryDirectory() as directory:
                self.root=Path(directory).resolve()
                self.pin,self.study,*_=sample_study(self.root)
                self.binding=self.study['items']['1']
                line=f'Output 01 {x} current 5 A, {y} current 10 A.'
                for side,literal,basis in [('A','5 A',x),('B','10 A',y)]:
                    c=claim('Output 01 current',literal,
                        scope=basis if kind=='scope' else 'Output',
                        conditions=[basis] if kind=='condition' else [],restrictions=[],
                        meaning=basis+' '+literal if kind=='basis' else literal,
                        evidence=[dict(page=1,locator='Output 01',passage=line,box=[.05,.1,.85,.04])])
                    self.add(side,original(c))
                pair=first_pair(self.root,self.study,'1')
                self.add('C',challenge(pair),pair)
                q=compile_queue(self.root,self.study)
                actions={}
                for k,row in q['rows'].items():
                    if row['reasons']:
                        action=dict(action='confirm',reason='p1 inspected',correction=None)
                        if 'alternatives' in row:
                            self.assertEqual(x,y)
                            action['selection']=next(iter(row['alternatives']))
                        actions[k]=action
                final=adjudicated(q,dict(queue=hash_of(q),reviewer='fixture',actions=actions,
                                  effort=meta(b'',self.binding,'a')['effort']))
                self.assertEqual(len(final['assertions']),1 if x==y else 2)
                # Unclaimed regions are separate quality evidence.
                self.assertEqual(len(actions),1 if x==y else 2)
                self.assertEqual(sum('alternatives' in row for row in q['rows'].values()),int(x==y))

    def test_conflicting_readings_need_real_resolution(self):
        self.add('A',original(claim()))
        wrong=claim(literal='74 A',evidence=[dict(claim()['evidence'][0],passage='Output 47 A')])
        self.add('B',original(wrong))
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
        review['actions'][target].update(action='insufficient',issue='measurement',reason='transposed at p1')
        final=adjudicated(q,review)
        self.assertEqual(final['unresolved'],[target])
        self.assertEqual(final['denominators'],{'human_confirmed':1})
        review['actions'][target].pop('issue',None)
        review['actions'][target].update(action='correct',correction=claim(evidence=wrong['evidence']))
        self.assertEqual(len(adjudicated(q,review)['assertions']),1)
        first=next(k for k,row in q['rows'].items() if 'A0' in row.get('readings',{}))
        review['actions'][first].update(action='reject',issue='measurement')
        with self.assertRaisesRegex(ValueError,'both confirmed and rejected'):
            adjudicated(q,review)

    def test_quantity_dispute_does_not_duplicate_restriction_loss(self):
        self.add('A',original(claim()))
        self.add('B',original(claim(literal='74 A',evidence=[dict(claim()['evidence'][0],
                                                                  passage='Output 47 A')])))
        pair=first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair),pair)
        q=compile_queue(self.root,self.study)
        actions={k:dict(action='confirm',reason='p1',correction=None) for k in q['rows']}
        for k,row in q['rows'].items():
            if 'B0' in row.get('readings',{}):
                actions[k].update(action='correct',correction=claim(evidence=row['claim']['evidence']))
        review=dict(actions=actions,queue=hash_of(q),reviewer='fictional',
                    effort=meta(b'',self.binding,'a')['effort'])
        report=adjudicated(q,review)
        self.assertEqual(len(report['assertions']),1)
        self.assertEqual(report['challenge_outcomes'],{})
        self.assertEqual(list(report['restriction_comparison'].values()),[dict(A=[],B=[])])

    def worksheet(self, variant='original'):
        rows = []
        for i in range(24):
            val = f'{i+5} A'
            label = f'Output {i+1}'
            rows.append(claim(label+' current',val,conditions=[],restrictions=[],
                              meaning='Rated at '+val if variant=='meaning' else val+' rated',
                              scope='Output rating' if variant=='scope' else 'Output',
                              evidence=[dict(page=1,locator=label,passage=label+' Rated current '+val,
                                             box=[.1,i/24,.7,.03])]))
        return rows

    def test_workload_and_both_denominators(self):
        a = self.worksheet()
        expected = None
        for v in ('original','meaning','scope'):
            b = self.worksheet(v)
            group = reconcile(self.binding,original(*a),original(*b[::-1]),challenge({}))
            self.assertEqual(len(group['metrics']['matched_evidence']),24)
            rows = {k:dict(row,binding=self.binding) for k,row in group['rows'].items()}
            self.assertTrue(all(len(x['readings'])==2 for x in rows.values()))
            queue = dict(rows=rows,study=self.pin)
            actions = {k:dict(action='confirm',reason='',correction=None)
                       for k,row in rows.items() if row['reasons']}
            self.assertEqual(len(actions),3)
            if expected is None:
                expected = set(actions)
            self.assertEqual(set(actions),expected)
            review = dict(queue=hash_of(queue),reviewer='fictional',actions=actions,
                          effort=meta(b'',self.binding,'A')['effort'])
            result = adjudicated(queue,review)
            self.assertEqual(result['denominators'],dict(human_confirmed=3,independently_corroborated=21))
            scores = {k:dict(ordinary='missed',independent='found',causes=['extraction'],
                             evidence='p1',restriction_lost=False,uses=[]) for k in result['assertions']}
            report = assessment(result['assertions'],scores)
            self.assertEqual(sum(g['paired_results']['missed_found'] for g in report.values()),24)
            del scores[next(iter(scores))]
            with self.assertRaises(ValueError):
                assessment(result['assertions'],scores)

    def test_equivalent_edit_and_repeated_challenge_cannot_inflate_total(self):
        a = self.worksheet()[0]
        b = self.worksheet('meaning')[0]
        self.add('A',original(a,a))
        self.add('B',original(b))
        pair=first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair,[dict(category='scope',reason='Recheck output',
                 targets=['B0'],proposal=self.worksheet('scope')[0])]),pair)
        q=compile_queue(self.root,self.study)
        actions={k:dict(action='confirm',reason='Verified on p1',correction=None)
                 for k in q['rows']}
        key=next(k for k,r in q['rows'].items() if r['claim'])
        actions[key].update(action='correct',correction=b)
        review=dict(queue=hash_of(q),actions=actions,reviewer='fixture',
                    effort=meta(b'',self.binding,'A')['effort'])
        result=adjudicated(q,review)
        self.assertEqual(len(result['assertions']),1)
        self.assertFalse(result['challenge_outcomes'])
        self.assertEqual(set(q['rows'][key]['readings']),{'A0','A1','B0','C0'})

    def test_disputes_are_explicit_and_never_sampled(self):
        a=self.worksheet()[0]
        for delta in [dict(subject='QY'),dict(scope='Input'),dict(scope='Output, wet'),
                      dict(meaning='<5 A'),dict(meaning='≤5 A'),dict(meaning='5 A continuous'),
                      dict(meaning='5 A peak'),dict(meaning='50 A rated'),dict(unit='mA'),
                      dict(conditions=['at 30 C']),dict(restrictions=['dry']),
                      dict(meaning='up to 5 A under load'),dict(concept='input power')]:
            b=dict(a,**delta)
            self.assertNotEqual(meaning(a),meaning(b))
            report=reconcile(self.binding,original(a),original(b),challenge({}))
            self.assertFalse(report['metrics']['matched_evidence'])
            q=dict(rows={k:dict(row,binding=self.binding) for k,row in report['rows'].items()},
                   study=self.pin)
            k,= [k for k,r in q['rows'].items() if r['claim']]
            self.assertTrue(q['rows'][k]['reasons'])
            self.assertEqual(set(q['rows'][k]['alternatives']),{meaning(a),meaning(b)})
            actions={name:dict(action='confirm',reason='P1',correction=None) for name in q['rows']}
            review=dict(queue=hash_of(q),actions=actions,reviewer='fixture',
                        effort=meta(b'',self.binding,'A')['effort'])
            with self.assertRaises(ValueError):
                adjudicated(q,review)
            actions[k].update(action='clarification',selection=None)
            self.assertFalse(adjudicated(q,review)['assertions'])
            actions[k].update(action='confirm',selection=meaning(a))
            final=adjudicated(q,review)
            self.assertEqual(final['denominators'],{'human_confirmed':1})
            self.assertEqual(final['decisions'][k]['unselected'],[meaning(b)])

    def test_conditional_points_survive_and_exceptions_stay_mandatory(self):
        rows=self.worksheet()
        for i,delta in enumerate([dict(conditions=['low range']),dict(meaning='5 A peak'),
                                   dict(restrictions=['dry']),dict(kind='warning'),
                                   dict(meaning='>5 A'),dict(scope='Fuse interrupt'),
                                   dict(uncertainty='variant unclear')]):
            rows[i].update(delta)
        rows.append(dict(rows[0],conditions=['high range']))
        rows.append(dict(rows[0],conditions=['medium range']))
        q=reconcile(self.binding,original(*rows),original(*rows),challenge({}))
        self.assertEqual(len(q['rows']),26)
        for row in rows[:7]+rows[-2:]:
            reasons=q['rows'][meaning(row)]['reasons']
            self.assertTrue(reasons)
            self.assertNotIn('Predetermined agreement sample',reasons)

    def test_absence_and_sparse_coverage_precede_challenge(self):
        a=original(*self.worksheet())
        with self.assertRaisesRegex(ValueError,'Unaccounted'):
            self.add('A',original())
        self.assertFalse((self.root/'1-A.raw').exists())
        with self.assertRaisesRegex(ValueError,'Unaccounted'):
            validate_original(dict(a,rendered_pages=[1,2]),2)
        absent=dict(original(),absences=[dict(page=1,locator='Index',reason='No target statements')])
        self.add('A',a)
        self.add('B',absent)
        pair=first_pair(self.root,self.study,'1')
        report=coverage(self.study,{'1':pair})
        self.assertEqual(len(report['concerns']),2)
        self.assertEqual(report['pairs']['1']['B']['absences'],absent['absences'])
        self.assertFalse((self.root/'1-challenge.json').exists())
        q=reconcile(self.binding,absent,absent,challenge({}))
        self.assertTrue(all(r['claim'] is None for r in q['rows'].values()))

    def test_old_version_fails_even_when_rehashed(self):
        old=dict(self.study,version='reference.v1')
        (self.root/'study.json').write_bytes(compact(old))
        with self.assertRaisesRegex(ValueError,'Stale'):
            reopen(self.root,hash_of(old))

    def test_mixed_inventory_keeps_exceptions_outside_sample(self):
        left=self.worksheet()
        right=self.worksheet('meaning')
        right[0].update(literal='50 A',meaning='50 A rated')
        right[1].update(conditions=['configured series only'])
        right.pop()
        pair=challenge({},[dict(category='omission',reason='Line 24',targets=['A23'],proposal=None)])
        report=reconcile(self.binding,original(*left),original(*right),pair)
        self.assertEqual(report['metrics']['workload'],
                         dict(disputes=2,routine=21,sampled=3,required=6))
        for n in ('A0','A1','A23'):
            self.assertTrue(any(n in row['readings'] and row['reasons'] and
                            'Predetermined agreement sample' not in row['reasons']
                            for row in report['rows'].values()))

    def test_shared_restrictions_do_not_make_a_distant_region_equal(self):
        a=self.worksheet()[0]
        e=a['evidence'][0]
        left=dict(a,evidence=[e,dict(e,locator='Note',box=[.1,.35,.1,.02])])
        right=dict(a,evidence=[e,dict(e,locator='Note',box=[.7,.35,.1,.02])])
        report=reconcile(self.binding,original(left),original(right),challenge({}))
        self.assertFalse(report['metrics']['matched_evidence'])
        self.assertIn('Different evidence',report['rows'][meaning(left)]['reasons'])

    def test_technical_restrictions_are_not_routine_by_agreement(self):
        from reference_inventory import routine
        a=self.worksheet()[0]
        self.assertTrue(routine(a))
        for text in ['Output 1 Rated voltage 5 A','Rated current 5 A',
                     'Output 1 Rated current <5 A','Output 1 Rated current 5 A dry only',
                     'Output 1 Rated current 5 A 20 V','Output 1 Rated current 5 mA']:
            self.assertFalse(routine(dict(a,evidence=[dict(a['evidence'][0],passage=text)])))

    def test_descriptor_case_and_printed_channel_are_independent(self):
        a=self.worksheet()
        b=[dict(c,concept=c['concept'].lower(),
                evidence=[dict(c['evidence'][0],locator=c['evidence'][0]['locator'].lower())]) for c in a]
        report=reconcile(self.binding,original(*a),original(*b),challenge({}))
        self.assertEqual(len(report['rows']),24)
        self.assertEqual(report['metrics']['workload']['required'],3)
        for c in a:
            self.assertEqual(len(report['rows'][meaning(c)]['readings']),2)
        self.assertNotEqual(meaning(dict(a[0],concept='Output A current')),
                            meaning(dict(a[0],concept='Output a current')))
        # Counted agreement cannot override the primary evidence.
        a[0]['concept'],a[1]['concept']=a[1]['concept'],a[0]['concept']
        both=original(*a)
        report=reconcile(self.binding,both,both,challenge({}))
        rows={k:dict(row,binding=self.binding) for k,row in report['rows'].items()}
        q=dict(study=self.pin,rows=rows)
        actions={k:dict(action='confirm',reason='p1',correction=None)
                 for k,row in rows.items() if row['reasons']}
        self.assertEqual(len(actions),5)
        review=dict(queue=hash_of(q),reviewer='test',actions=actions,
                    effort=meta(b'',self.binding,'A')['effort'])
        with self.assertRaisesRegex(ValueError,'printed endpoint'):
            adjudicated(q,review)
        for i in range(2):
            actions[meaning(a[i])].update(action='correct',correction=self.worksheet()[i])
        self.assertEqual(len(adjudicated(q,review)['assertions']),24)

    def test_single_printed_heading_cannot_count_twice(self):
        from reference_inventory import heading_witness
        a=claim('Auxiliary feed current',meaning='47 A limit')
        a['evidence'][0].update(locator='Auxiliary feed',passage='Auxiliary feed 47 A')
        b=dict(a,concept='auxiliary feed current',
               evidence=[dict(a['evidence'][0],locator='auxiliary feed')])
        self.assertNotEqual(meaning(a),meaning(b))
        self.assertEqual(heading_witness(a),heading_witness(b))
        self.assertIsNone(heading_witness(dict(b,evidence=[dict(b['evidence'][0],
                          passage='Auxiliary feed 47 A and auxiliary feed 47 A')])))
        for change in [dict(subject='QX-1'),dict(conditions=['other']),dict(scope='input'),
                       dict(unit='mA'),dict(restrictions=[]),
                       dict(evidence=[dict(b['evidence'][0],box=[.4,.2,.4,.1])])]:
            self.assertNotEqual(heading_witness(a),heading_witness(dict(b,**change)))
        self.add('A',original(a))
        self.add('B',original(b))
        pair=first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair,[]),pair)
        q=compile_queue(self.root,self.study)
        [(key,row)]=[(k,r) for k,r in q['rows'].items() if r['claim']]
        self.assertEqual(set(row['alternatives']),{meaning(a),meaning(b)})
        self.assertTrue(row['reasons'])
        review=dict(queue=hash_of(q),reviewer='test',effort=meta(b'',self.binding,'A')['effort'],
                    actions={key:dict(action='confirm',selection=meaning(a),correction=None)})
        for sample,other in q['rows'].items():
            if not other['claim']:
                review['actions'][sample]=dict(action='confirm',correction=None)
        self.assertEqual(len(adjudicated(q,review)['assertions']),1)
        review['actions'][key].update(action='insufficient',selection=None,issue='measurement',reason='No unambiguous reading')
        self.assertFalse(adjudicated(q,review)['assertions'])

    def test_same_printed_line_can_support_two_independent_measurements(self):
        a=self.worksheet()[0]
        a['evidence'][0]['passage']+=' Rated voltage 12 V'
        b=dict(a,concept='Output 1 voltage',unit='V',literal='12 V',meaning='12 V rated')
        self.add('A',original(a))
        self.add('B',original(b))
        pair=first_pair(self.root,self.study,'1')
        self.add('C',challenge(pair,[dict(category='omission',targets=['A0'],
                 reason='Same printed cell also carries voltage',proposal=b)]),pair)
        q=compile_queue(self.root,self.study)
        self.assertFalse(any('alternatives' in row for row in q['rows'].values()))
        actions={k:dict(action='confirm',reason='verified on p1',correction=None) for k in q['rows']}
        review=dict(queue=hash_of(q),reviewer='test',actions=actions,
                    effort=meta(b'',self.binding,'A')['effort'])
        result=adjudicated(q,review)
        self.assertEqual(result['denominators'],dict(human_confirmed=2))
        self.assertFalse(result['challenge_outcomes'])
        self.assertEqual(len(q['diagnostics']['1']['first_only']),1)
        self.assertEqual(len(q['diagnostics']['1']['second_only']),1)

    def test_opaque_parameters_and_ambiguous_roles_stay_targeted(self):
        rows=[dict(c,concept='Parameter '+chr(65+i)) for i,c in enumerate(self.worksheet())]
        report=reconcile(self.binding,original(*rows),original(*rows),challenge({}))
        self.assertEqual(report['metrics']['workload']['required'],24)

    def test_shared_region_with_opaque_heading_preserves_both_dimensions(self):
        a=self.worksheet()[0]
        a['evidence'][0]['passage']='Output 1 5 A / 12 V'
        b=dict(a,concept='Rail potential',unit='V',literal='12 V',meaning='12 V rated')
        self.assertFalse(any('alternatives' in r for r in
            reconcile(self.binding,original(a),original(b),challenge({}))['rows'].values()))

    def test_unattended_evidence_screen_and_deferred_scope(self):
        from reference_study import absence_questions, disclosure_check
        left = dict(original(claim()), rendered_pages=[1,2],
                    absences=[dict(page=2,locator='Supplement',reason='Mounting option uncertain')])
        validate_original(left, 2)
        def reading(session, doc):
            return dict(meta=dict(session=session),seal=hash_of(doc),inventory=doc)
        pair={'A':reading('a',left),'B':reading('b',left)}
        report=coverage(self.study, {'1':pair})
        self.assertEqual(report['concerns'],[])
        self.assertEqual(report['review_pages']['1']['B'],left['absences'])
        disclosure_check(report)
        rows, checked=absence_questions(pair,lambda n:dict(page=n,empty=False))
        self.assertEqual(list(rows),['p2-scope'])
        self.assertEqual(set(rows['p2-scope']['absences']),{'A','B'})
        self.assertFalse(checked['2']['no_marks'])
        row=dict(rows['p2-scope'],publication='1',binding=dict(self.binding,pages=2))
        from reference_inventory import DECISION_CONTRACT
        q=dict(rows={'gap':row},decision_contract=DECISION_CONTRACT)
        for verb,remaining in [('confirm',0),('insufficient',1),('reject',1)]:
            choice=dict(queue=hash_of(q),reviewer='test',effort=meta(b'',self.binding,'A')['effort'],
                        actions=dict(gap=dict(action=verb,correction=None,reason='Check scope')))
            if verb!='confirm':choice['actions']['gap']['issue']='applicability'
            result=decisions(q,choice)['gap']
            self.assertEqual(result['remaining'],remaining)
            self.assertIsNone(result['value'])
        # Clearing a mechanically empty page does not attest to a fact.
        rows, checked=absence_questions(pair,lambda n:dict(page=n,empty=True))
        self.assertFalse(rows)
        self.assertTrue(checked['2']['no_marks'])
        one=dict(original(claim(),claim('frequency','50 Hz',unit='Hz',
                 evidence=[dict(page=2,locator='footnote',passage='50 Hz',box=[.1,.2,.3,.4])])),
                 rendered_pages=[1,2])
        validate_original(one,2)
        pair['B']=reading('b',one)
        rows,checked=absence_questions(pair,lambda n:dict(page=n,empty=True))
        self.assertTrue(checked['2']['cited'])
        self.assertIn('p2-scope',rows)
        with self.assertRaisesRegex(ValueError,'prevent disclosure'):
            disclosure_check(coverage(self.study,{'1':pair}))

    def test_screen_hash_never_waives_an_absence(self):
        from reference_service import screen
        self.add('A',original(claim()))
        self.add('B',dict(rendered_pages=[1],claims=[],
                         absences=[dict(page=1,locator='table',reason='No matching variant')]))
        for _ in range(2):
            with self.assertRaisesRegex(ValueError,'prevent disclosure'):
                screen(self.root,self.study)
        self.assertTrue((self.root/'coverage.json').is_file())
        self.assertFalse((self.root/'1-challenge.json').exists())
