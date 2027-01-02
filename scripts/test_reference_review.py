import unittest
from copy import deepcopy
from reference_inventory import DECISION_CONTRACT, hash_of, shared_premises
from reference_regions import display_image, raster, screen_regions
from reference_study import adjudicated
from test_reference_inventory import claim


def build():
    rows = {}
    for key, number, unit, page, publication in [
            ('current', '5', 'A', 1, 'a'), ('voltage', '12', 'V', 1, 'a'),
            ('temperature', '40', 'C', 2, 'a'), ('other', '50', 'V', 1, 'b')]:
        v = claim(key, number+' '+unit, unit=unit, evidence=[dict(page=page, locator='Head 2',
                  passage='Branch 9: 5 A and 12 V' if page==1 else '40 C',
                  box=[0,.01,1,.30])])
        rows[key]=dict(claim=v,readings=dict(A=v,B=deepcopy(v)),publication=publication,
                       agreement=True,reasons=['check'] if key!='temperature' else [],
                       binding=dict(identity={'model':'QX'},sha256=publication,pages=2))
    return dict(rows=shared_premises(rows),decision_contract=DECISION_CONTRACT,study='synthetic',
        diagnostics={k:{'workload':{}} for k in 'ab'},
        publications={k:dict(sha256=k,pages=2) for k in 'ab'})


def assess(q,why,exceptions=None):
    actions={k:dict(action='confirm',correction=None) for k,r in q['rows'].items() if r['reasons']}
    if why:
        actions['current']=dict(action='reject',issue=why,correction=None, independent=exceptions or {})
    return adjudicated(q,dict(queue=hash_of(q),actions=actions,reviewer='fictional',
                     effort=dict(seconds=None,micro_usd=None,basis='unknown')))


def pixels(*marks):
    data=bytearray([255]*3*12*9)
    for n in marks:data[n]=254
    return display_image(b'P6\n12 9\n255\n'+bytes(data))


class DependencyChecks(unittest.TestCase):
    def test_one_heading_with_two_roles_and_mixed_restriction_in_both_orders(self):
        rows=build()['rows']
        for c in rows['current']['readings'].values():c['restrictions']=[]
        for key in ['current','voltage']:
            for c in rows[key]['readings'].values():
                c['evidence'][0]['passage']+=' dry only'
        for order in (rows,dict(reversed(rows.items()))):
            self.assertIn('restriction',shared_premises(order)['current']['dependencies']['voltage'])
        for key in ['current','voltage']:
            for c in rows[key]['readings'].values():
                c['evidence'][0]['passage']=c['literal']
                c['conditions']=['40 C']
                c['evidence'].append(dict(page=1,box=[.1,.2,.2,.04],passage='QX 40 C',locator=key))
        links=shared_premises(rows)['current']['dependencies']['voltage']
        self.assertTrue({'model','condition'}<=set(links))
        self.assertNotIn('restriction',links)

    def test_renderer_notices_need_exact_reproduction_and_disjoint_fonts(self):
        from unittest.mock import patch
        from reference_study import verify_renderer
        catalog=b"Syntax Error: No display font for 'Example'\n"
        with patch('reference_study.font_catalog_notices',return_value=catalog):
            verify_renderer(b'',None)
            verify_renderer(catalog,dict(fonts=['Different']))
            for text,fonts in [(catalog,[]),(catalog,[None]),(catalog,['ABCDEF+Example-Bold']),
                    (catalog+b'Syntax Error: Bad page', ['Different'])]:
                with self.assertRaises(ValueError):verify_renderer(text,dict(fonts=fonts))

    def test_named_tick_alignment_and_positive_independent_context(self):
        from reference_regions import axis_site
        voltage=claim('output','3.2',unit='V',evidence=[
            dict(page=1,box=[.38,.3,.05,.06]),dict(page=1,box=[0,0,1,1])])
        ticks=[dict(text=s,box=[x,y,.04,.03]) for s,x,y in
               [('3.2',.1,.32),('1',.1,.46),('4',.38,.7),('12',.68,.7)]]
        self.assertEqual(axis_site(voltage,ticks),ticks[0])
        self.assertIsNone(axis_site(voltage,ticks[:-1]))
        voltage['evidence'][0]['box'][0]=.15
        self.assertIsNone(axis_site(voltage,ticks))
        voltage['evidence']=voltage['evidence'][:1]
        self.assertIsNone(axis_site(voltage,ticks))

    def test_blank_notice_needs_paired_absence_and_no_distant_ink(self):
        from reference_regions import page_status
        note=dict(text='This sheet is deliberately blank.',box=[.35,.42,.3,.11])
        info=dict(reports=dict(A=[],B=[]))
        text=dict(spans=[note],unlocated=0,onlyText=True)
        marked=3*(4*12+5)
        self.assertEqual(page_status(info,raster(pixels(marked)),[note],text),'blank_notice_only')
        self.assertNotEqual(page_status(info,raster(pixels(marked,0)),[note],text),'blank_notice_only')
        self.assertNotEqual(page_status(info,raster(pixels(marked)),[note],dict(text,onlyText=False)),
                            'blank_notice_only')
        self.assertNotEqual(page_status({},raster(pixels(marked)),[note],text),'blank_notice_only')
        self.assertEqual(page_status({},raster(pixels()),[],{}),'no_visible_support')
        self.assertEqual(page_status({'no_marks':True},raster(pixels()),[],{}),'verified_blank')

    def test_column_from_secondary_support_not_location_or_generic_label(self):
        q=build()
        rows=q['rows']
        for key,y in [('current',.2),('voltage',.3),('temperature',.6)]:
            for c in rows[key]['readings'].values():
                c['evidence']=[dict(page=1,box=[.2,y,.2,.08],passage=c['literal'],locator='page 1')]
                if key!='temperature':
                    c['evidence'].append(dict(page=1,box=[.2,.1,.2,.08],passage='QX',locator=key))
        shared_premises(rows)
        self.assertEqual(set(rows['current']['dependencies']),{'voltage'})
        self.assertIn('Shared owner',rows['current']['dependency_evidence']['voltage'][0])
        self.assertEqual(assess(q,'column')['unresolved'],['voltage'])
        self.assertEqual(assess(q,'source')['unresolved'],['voltage','temperature'])
        self.assertFalse(assess(q,'condition')['unresolved'])
        for c in rows['voltage']['readings'].values():
            c['evidence'][1]['box']=[.52,.1,.2,.08]
        shared_premises(rows)
        self.assertFalse(assess(q,'column')['unresolved'])
        # Even identical rectangles and labels cannot create an owner.
        for c in rows['temperature']['readings'].values():
            c['evidence'][0]['box']=[.2,.2,.2,.08]
        shared_premises(rows)
        self.assertFalse(assess(q,'column')['unresolved'])

    def test_distant_restriction_is_scoped_to_the_named_rating(self):
        q=build()
        current=q['rows']['current']
        limit=q['rows']['temperature']
        for c in current['readings'].values():
            c['evidence'][0]['passage']='5 A'
            c['conditions']=['if R-62 applies']
            c['evidence'].append(dict(page=2,box=[0,.01,1,.30],passage='R-62',locator='note'))
        for c in limit['readings'].values():
            c['concept']='R-62 charge temperature'
        shared_premises(q['rows'])
        for issue in ['condition','restriction']:
            self.assertEqual(assess(q,issue)['unresolved'],['temperature'])
        self.assertFalse(assess(q,'heading')['unresolved'])
        self.assertFalse(assess(q,'measurement')['unresolved'])
        # A second publication needs both a bound product identity and
        # its own explicit witness. Repetition of a note number is insufficient.
        limit.update(publication='b',binding=q['rows']['other']['binding'])
        shared_premises(q['rows'])
        self.assertFalse(assess(q,'condition')['unresolved'])
        for r in (current,limit):r['binding']['identity'].update(manufacturer='Invented',part='AA')
        for c in limit['readings'].values():c['evidence'][0]['passage']='QX R-62 40 C'
        shared_premises(q['rows'])
        self.assertEqual(assess(q,'condition')['unresolved'],['temperature'])
        self.assertEqual(assess(q,'revision')['unresolved'],['voltage'])
        self.assertFalse(assess(q,'condition',{'temperature':'Different drawing 12'})['unresolved'])

    def test_blocked_decoy_conflict_and_named_omission_do_not_score(self):
        def prepare(passage,spans,where=[.1,.1,.3,.2]):
            q=build()
            row=q['rows']['current']
            q['rows']={'current':row}
            for c in row['readings'].values():
                c['evidence']=[dict(page=1,passage=passage,locator='p.1',box=where)]
            q['surveys']={'a':dict(pages=[dict(spans=spans,unlocated=0),dict(spans=[],unlocated=0)])}
            image=display_image(b'P6\n12 9\n255\n'+bytes(3*12*9))
            screen_regions(q,lambda _:image)
            return q
        measurement=dict(box=[.15,.1,.2,.05],text='5 A')
        restriction=dict(box=[.13,.18,.22,.03],text='Read exception K9 on page 2')
        for cause,q in [
                 ('literal_conflicts_with_cited_passage',prepare('8 A',[measurement])),
                 ('value_located_outside_citation',prepare('5 A',[measurement],[.7,.7,.2,.1])),
                 ('unaccounted_named_exception',prepare('5 A',[measurement,restriction]))]:
            self.assertIn(cause,{h['cause'] for h in q['rows']['current']['quality_holds']})
            self.assertFalse(assess(q,None)['assertions'])
            self.assertEqual(assess(q,None)['unresolved'],['current'])
        q=prepare('5 A',[measurement,dict(box=[.12,.17,.2,.05],text='If enclosed, limit to 3 A')],[0,0,1,1])
        audit=q['diagnostics']['a']['region_audit']
        self.assertEqual(len(assess(q,None)['assertions']),1)
        self.assertEqual(assess(q,None)['decisions']['a-p1-scope']['status'],'sample_inspected')
        self.assertEqual(q['diagnostics']['a']['workload']['required'],2)
        self.assertNotIn('claimed',audit['bands'].values())
        self.assertEqual([m['value'] for m in audit['semantic']['unclaimed']],['3'])
        self.assertIsNone(audit['semantic']['complete'])

    def test_bridge_and_gap_keep_relationship_but_empty_margin_never_qualifies(self):
        for mark,flanks in [(True,True),(False,True),(False,False)]:
            q=build()
            c=q['rows']['current']
            for reading in c['readings'].values():
                reading.update(kind='relationship',literal='link',unit='',meaning='path')
                reading['evidence'][0].update(box=[.42,.45,.16,.1])
            # 12x9 synthetic image with faint neighbouring traces. An
            # unrelated distant mark is present in every control.
            points=[0]+([3*(4*12+5)] if mark else [])+([3*(4*12+4),3*(4*12+7)] if flanks else [])
            screen_regions(q,lambda _:pixels(*points))
            context=q['diagnostics']['a']['region_audit']['semantic']['contextual']
            self.assertEqual(bool(context),flanks)
            if flanks:
                self.assertEqual(context[0]['centre_marks'],mark)
                self.assertTrue(any('legend' in v for v in c['reasons']))
            self.assertEqual(bool(c.get('quality_only')),not flanks)

    def test_orders_replacement_revision_and_recovery(self):
        q=build()
        self.assertEqual(len(assess(q,None)['assertions']),4)
        for why in ['heading','condition','model','applicability','column','unavailable']:
            result=assess(q,why)
            self.assertEqual(result['unresolved'],['voltage'])
            self.assertEqual(result['decisions']['voltage']['action'],'confirm')
            self.assertEqual(len(result['assertions']),2)
            q['rows']=dict(reversed(q['rows'].items()))
            self.assertEqual(result['decisions'],assess(q,why)['decisions'])
            self.assertFalse(assess(q,why,dict(voltage='Independent diagram on p2'))['unresolved'])
        for issue in ['measurement','unit']:
            self.assertFalse(assess(q,issue)['unresolved'])
        for issue,exception in [('revision',dict(other='different publication')),
                                ('unit',dict(voltage='spurious')),('other',{}),('model',dict(voltage=' '))]:
            with self.assertRaises(ValueError):assess(q,issue,exception)
        self.assertEqual(set(assess(q,'revision')['unresolved']),{'temperature','voltage'})
        self.assertEqual(len(assess(q,None)['assertions']),4)

    def test_bands_are_about_marks_inside_the_intersection(self):
        q=build()
        # A narrow, tall locator over a faint top-left mark ends in
        # whitespace. A separate bottom-right footnote remains unsampled
        # by the readers even though it is at the same vertical position.
        for reading in q['rows']['other']['readings'].values():
            reading['evidence'][0]['box']=[0,0,.5,1]
        screen_regions(q,lambda name:pixels(0,-1))
        audit=q['diagnostics']['b']['region_audit']
        self.assertEqual([audit['bands'][f'p1-band{i}'] for i in (1,2,3)],
                         ['claimed','blank_at_review_scale','unclaimed_marks'])
        self.assertIn('p1-band3',audit['sample'])

    def test_return_rejects_a_different_reviewer_or_a_superseding_draft(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        import json
        from reference_study import checked_resolution
        with TemporaryDirectory() as tmp:
            root=Path(tmp).resolve(strict=True)
            def write(name,data):
                (root/(name+'.json')).write_text(json.dumps(data),encoding='utf8')
            review=dict(reviewer='operator',queue='pinned',actions=dict(one='confirm'))
            write('study-draft-1',review)
            write('study-resolved',dict(review=review,summary=dict(reference='sealed')))
            marker=dict(owner='operator')
            checked_resolution(root,marker,review,'sealed')
            with self.assertRaises(ValueError):
                checked_resolution(root,dict(owner='different'),review,'sealed')
            with self.assertRaises(ValueError):
                checked_resolution(root,marker,review,'different')
            write('study-draft-2',dict(review,actions=dict(one='reject')))
            with self.assertRaises(ValueError):
                checked_resolution(root,marker,review,'sealed')

    def test_graphical_without_text_and_failed_mapping(self):
        self.assertFalse(raster(pixels())([0,0,1,1]))
        for mark in (0,32,190,-1):
            self.assertTrue(raster(pixels(mark))([0,0,1,1]))
        for broken in (b'',pixels()[:-1],pixels()+b'changed'):
            with self.assertRaises(ValueError):raster(broken)
        q=build()
        q['rows']['current']['readings']['A']['evidence'][0]['box']=[0,.7,1,.25]
        screen_regions(q,lambda name:pixels(0,-1) if name=='b-1.png' else pixels(0))
        self.assertEqual(q['diagnostics']['a']['region_audit']['bands']['p1-band3'],'blank_at_review_scale')
        self.assertIn('p1-band3',q['diagnostics']['b']['region_audit']['sample'])
        self.assertEqual(q['rows']['current']['quality_holds'][0]['reader'],'A')
        matches=assess(q,None)['first_read_matches']
        self.assertEqual(sum(r['first']==['B'] for r in matches.values()),1)
        q=build()
        screen_regions(q,lambda name:pixels() if name=='a-1.png' else pixels(0))
        self.assertTrue(q['rows']['current']['quality_only'])
        self.assertEqual(len(assess(q,None)['assertions']),2)
        with self.assertRaises(FileNotFoundError):
            def broken(name):raise FileNotFoundError(name)
            screen_regions(build(),broken)
