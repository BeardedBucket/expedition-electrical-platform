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
