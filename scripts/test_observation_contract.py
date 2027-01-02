"""Original fictional readings. Exercise the public interchange without a provider."""
import unittest
from copy import deepcopy

from observation_contract import (CONTRACT, canonical_comparator, canonical_condition,
                                  canonical_domain, canonical_procedure, canonical_quantity,
                                  canonical_role, canonical_term, canonical_unit, decode_observations,
                                  encode_observations, expand_claim, literal_conflict,
                                  observer_instructions, observer_schema)


def site(quote, role='primary', page=1):
    return dict(quote=quote, role=role, page=page, box=[0.1, 0.3, 0.4, 0.1])


def reading(literal, value='25', quantity='test_temperature', unit='°C', **kwargs):
    return dict(dict(model='AR-95', quantity=quantity, value=value, literal=literal,
                     unit=unit, sites=[site(literal)], comparator='=', basis='',
                     restrictions=[], conditions=[], context_ids=[], mode='', ambiguity='',
                     direction='', domain=''), **kwargs)


def complete(claim, contexts=None):
    return dict(finished=True, pages=[dict(page=1, kind='technical')], contexts=contexts or [],
                claims=[claim], uncertainties=[], questions=[], procedures=[])


class ObservationContract(unittest.TestCase):
    def test_language_profile_and_signed_members(self):
        for profile in ('publication', 'benchmark', 'research', 'evidence', 'excerpt'):
            self.assertIn('en-US', observer_instructions(profile))
            self.assertNotIn('en-US', observer_instructions(profile, 'source-observations.v2'))
        self.assertIn('interpretation', observer_schema('statement')['required'])
        self.assertNotIn('interpretation',
                         observer_schema('statement', 'source-observations.v2')['required'])
        self.assertEqual(canonical_term('Protective earthing'), 'protective grounding')
        for token in ('earthing', 'chassis bonding', 'neutral', 'negative return', 'A-Centre 9'):
            self.assertEqual(canonical_term(token), token)
        interval = '−10 a 45'
        heading = 'Temperatura ambiente de funcionamiento (°C)'
        raw = reading(interval, '-10–45', 'ambient_temperature_range', '',
                      sites=[site(interval), site(heading, 'heading')])
        interpreted = expand_claim(raw, [])
        self.assertEqual(interpreted['_issues'], [])
        self.assertEqual(interpreted['literal'], interval)
        self.assertEqual(interpreted['unit'], '°C')
        self.assertEqual(raw['unit'], '')
        self.assertTrue(literal_conflict(expand_claim(dict(raw, value='10–45'), [])))
        self.assertEqual(expand_claim(reading('1,5 A', '1.5', 'current', 'A'), [])['_issues'], [])
    def test_symbol_support_and_preserved_raw(self):
        common = [dict(id='row', sites=[site('Test temperature (°C)', 'heading')],
                       restrictions=['indoor'], conditions=['sealed'])]
        variants = [reading('25 '+unit) for unit in ['°C', 'C', 'Celsius', 'deg C']]
        variants.append(reading('25', context_ids=['row']))
        variants.append(reading('25', context_ids=['row'], unit=''))
        for claim in variants:
            doc = complete(claim, common)
            self.assertEqual(decode_observations(encode_observations(doc)), doc)
            expanded = expand_claim(claim, common)
            self.assertEqual(expanded['_issues'], [])
            self.assertEqual(expanded['unit'],'°C')
            self.assertEqual(expanded['literal'], claim['literal'])
            self.assertEqual(expanded['restrictions'], ['indoor'] if claim['context_ids'] else [])
        for token in ('25 C', '25 °C', '25 Celsius', '25 deg C'):
            self.assertEqual(canonical_condition(token), '25 °C')
        for other in ('25', '25 C-rate', 'battery 25 C', '25 °F', '-25 °C', '<25 °C'):
            self.assertNotEqual(canonical_condition(other), '25 °C')
        for bad in (reading('25'), reading('25', unit=''), reading('25', context_ids=['row'],
                    unit='°F'), reading('25 C', quantity='battery_rate'), reading('25 °F'),
                    reading('25', sites=[site('25 mA'), site('Current (A)', 'heading')], unit='A'),
                    reading('25', sites=[site('25'), site('Output 25 V', 'heading')], unit='V'),
                    reading('25', sites=[site('25'), site('Temperature (°F / °C)', 'heading')]),
                    reading('25', unit='', sites=[site('25'), site('Voltage (V)', 'heading')]),
                    reading('25', quantity='input_voltage', unit='', sites=[site('25'), site('Output voltage (V)', 'heading')]),
                    reading('25', sites=[site('−25')]), reading('25', sites=[site('125')])):
            self.assertTrue(expand_claim(bad, common)['_issues'], bad)

    def test_identity_modes_and_losses(self):
        for changed in (reading('−25 °C'), reading('≤25 °C'), reading('25 °F'),
                        reading('25 mA', unit='A'), reading('25 V DC', unit='V', domain='ac')):
            self.assertTrue(literal_conflict(expand_claim(changed, [])))
        self.assertNotEqual(canonical_domain('AC'), canonical_domain('dc'))
        self.assertNotEqual(canonical_unit('mA'), canonical_unit('MA'))
        self.assertNotEqual(canonical_comparator('below'), canonical_comparator('at most'))
        self.assertNotEqual(canonical_condition('25 A continuous'), canonical_condition('25 A peak'))
        self.assertEqual(canonical_quantity('output voltage DC'), 'dc_output_voltage')
        self.assertEqual(canonical_role('value'), 'primary')
        self.assertEqual(canonical_procedure('Confirm the measurement point.'),
                         canonical_procedure('Verify the point of measurement.'))
        self.assertNotEqual(canonical_procedure('Trace then record'), canonical_procedure('Log then follow'))
        self.assertEqual(expand_claim(reading('32 to 64 V', '32–64', 'input_voltage', 'V'), [])['_issues'], [])
        novel = reading('25 btr', unit='btr', ambiguity='No glossary')
        self.assertEqual(expand_claim(novel, [])['_issues'],
                         ['declared ambiguity', 'unit unknown or unsupported'])
        for symbol, aliases in CONTRACT['units'].items():
            for alias in aliases:
                self.assertEqual(canonical_unit(alias), symbol)
                row = complete(reading('25 '+alias, unit=symbol))
                self.assertEqual(decode_observations(encode_observations(row)), row)
                self.assertEqual(expand_claim(row['claims'][0], [])['_issues'], [])

    def test_closed_forms_and_replay(self):
        for profile in ('original','challenge','report','excerpt','evidence','publication'):
            envelope = observer_schema(profile, properties=['unclassified'], evidence=['e-1'])
            self.assertEqual(envelope['required'], list(envelope['properties']))
            self.assertFalse(envelope['additionalProperties'])
        for task in CONTRACT['tasks']:
            instructions = observer_instructions(task)
            self.assertTrue(instructions.startswith(CONTRACT['version']))
            self.assertNotIn('AR-95', instructions)
        doc = complete(reading('25 °C'))
        raw = encode_observations(doc)
        with self.assertRaises(ValueError):
            decode_observations(b'{"finished":false,'+raw[1:])
        for update in (dict(extra=True), dict(context_ids=['lost']), dict(sites=[site('25 °C', page=2)])):
            sample = deepcopy(doc)
            sample['claims'][0].update(update)
            with self.assertRaises(ValueError):
                encode_observations(sample)
        partial = dict(doc, finished=False, pages=[dict(page=2, kind='technical')],
                       claims=[reading('25 °C', sites=[site('25 °C', page=2)])])
        self.assertEqual(decode_observations(encode_observations(partial)), partial)
        with self.assertRaises(ValueError):
            encode_observations(dict(partial, finished=True))
