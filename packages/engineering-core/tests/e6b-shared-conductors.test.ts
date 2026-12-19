import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import type { EngineeringPassport } from '../src/engineering-passport-contracts.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import {
  revisedFixture,
  sharedInverterReference,
  usefulStockId,
} from './fixtures/parallel-conductor-products.js';

function fit(input: DcDesignInput) {
  const result = designDcSystems(input);
  const candidate = result.candidates[0]!;
  const scenarios = candidate.scenarios;
  if (!scenarios)
    throw new Error(
      JSON.stringify({
        status: candidate.status,
        issue: candidate.issue,
        search: candidate.search,
      }),
    );
  const first = scenarios[0]!;
  const passport = first.recommendation.options[0]!.passport;
  const normal = passport.decisions.find(({ code }) => code === 'parallel_normal_and_leg_loss');
  const combined = passport.decisions.find(({ code }) => code === 'dc_simultaneous_fault');
  const issues = () =>
    JSON.stringify({
      status: candidate.status,
      search: candidate.search,
      proof: normal,
      combined,
      decisions: passport.decisions.filter(
        ({ code, status }) => code !== 'project_default_missing' && status !== 'satisfied',
      ),
      attachments: first.attachment_decisions.filter(({ status }) => status !== 'satisfied'),
      charging: first.charging.status,
      mission: candidate.mission?.status,
    });
  return { result, candidate, first, passport, normal, combined, issues };
}

const withFeeder = (
  input: DcDesignInput,
  changes: Partial<NonNullable<DcDesignInput['parallel_feeders']>[number]>,
): DcDesignInput => ({
  ...input,
  parallel_feeders: [{ ...input.parallel_feeders![0]!, ...changes }],
});

const withInverter = (
  input: DcDesignInput,
  change: Parameters<typeof revisedFixture>[1],
): DcDesignInput => ({
  ...input,
  catalog: input.catalog.map((record) =>
    record.id.endsWith('.e5-inverter') ? revisedFixture(record, change) : record,
  ),
});

const attachmentPermission = (input: DcDesignInput, rejection: 'missing' | 'prohibited') => {
  const model = input.catalog.find(({ id }) =>
    id.endsWith('.e5-inverter'),
  )!.physical_connection_model!;
  return withInverter(input, {
    physical_connection_model: {
      ...model,
      parallel_dc_connections: model.parallel_dc_connections!.flatMap((permission) =>
        permission.conductor === 'negative'
          ? [permission]
          : rejection === 'missing'
            ? []
            : [{ ...permission, disposition: 'prohibited' }],
      ),
    },
  });
};

describe('E6B independently bounded shared-current conductors', () => {
  it('uses ordinary source-rated parallel terminals and open-leg shutdown in the fitted inverter', async () => {
    const dcPoints = ['positive', 'negative'].flatMap((pole) => [
      [pole, pole],
      [pole + '.1', pole],
    ]);
    const acPoints = [
      ['ac_line', 'Line'],
      ['ac_neutral', 'Neutral'],
      ['protective_earth', 'Protective earth'],
    ];
    const rows = [
      ['DC input port dc', '23 to 25 VDC'],
      ['DC input port dc: maximum operating current', '65 A'],
      ['AC output port output', '112 to 126 VAC'],
      ['AC inversion path invert', 'From dc to output'],
      ...[
        ['equipment role', 'inverter'],
        ['output port', 'output'],
        ['dc port', 'dc'],
        ['voltage range', '112 to 126 VAC'],
        ['frequency range', '59 to 61 Hz'],
        ['ambient temperature', '0 to 40 °C'],
        ['waveform', 'Sinusoidal'],
        ['continuous real power', '1200 W'],
        ['continuous apparent power', '1500 VA'],
        ['continuous RMS current', '12.5 A'],
      ].map(([key, value]) => ['Single-phase AC service: ' + key, value]),
      ['Inverter: path', 'invert'],
      ['Inverter: continuous rating', '1200 W, 1500 VA, 12.5 A RMS'],
      ['Inverter: battery voltage', '23 to 25 VDC'],
      ['Inverter: maximum battery current', '65 A'],
      ['Inverter: fixed efficiency', '90%'],
      ['AC inverter: regulated output voltage', '120 to 120 VAC'],
      ['AC inverter: regulated output frequency', '60 to 60 Hz'],
      [
        'Conductive contact bond',
        'Connection point output.ac_neutral to connection point output.protective_earth',
      ],
      ['AC connection service: bond relationship', 'bond'],
      ...['positive', 'negative'].flatMap((pole) => {
        const terminal = 'dc.' + pole;
        const rail = terminal + '.rail';
        const group = 'Parallel DC terminals at port dc ' + pole + ': ';
        return [
          [
            'Conductive contact ' + rail,
            `Connection point ${terminal} to connection point ${terminal}.1`,
          ],
          ['Conductive contact ' + rail + ': maximum DC voltage', '60 VDC'],
          ['Conductive contact ' + rail + ': continuous DC current', '80 A'],
          [group + 'terminal pair', terminal + ', ' + terminal + '.1'],
          [group + 'common conductive contact', rail],
          [group + 'connection authorization', 'Permitted'],
          [group + 'fault working voltage', '60 VDC'],
          [group + 'fault energy withstand', '300 A²s'],
          [group + 'fault duration', '0.03 s'],
          [group + 'fault maximum DC time constant', '2 ms'],
        ];
      }),
      [
        'Open leg response at DC port dc: operation',
        'Detects an open leg and latches off until reset',
      ],
      ['Open leg response at DC port dc: maximum current', '55 A'],
      ['Open leg response at DC port dc: maximum shutdown time', '0.1 s'],
      ...dcPoints.flatMap(([id, pole]) => [
        ['Connection point dc.' + id + ' on port dc', 'Field conductor terminal'],
        ['Terminal dc.' + id + ': conductor role', pole],
        ['Terminal dc.' + id + ': working DC voltage', '60 VDC'],
        ['Terminal dc.' + id + ': continuous DC current', id.endsWith('.1') ? '42 A' : '65 A'],
        ['Terminal dc.' + id + ': timed DC service', '55 A for 0.2 s'],
        ['Terminal dc.' + id + ': DC fault energy withstand', '300 A²s'],
      ]),
      ...acPoints.flatMap(([id, pole]) => [
        ['Connection point output.' + id + ' on port output', 'Field conductor terminal'],
        ['Terminal output.' + id + ': conductor role', pole],
        ['Terminal output.' + id + ': working AC voltage', '300 VAC'],
        ['Terminal output.' + id + ': AC fault energy withstand', '900 A²s'],
        ['Terminal output.' + id + ': continuous AC current', '20 A RMS'],
      ]),
      ...[...dcPoints.map(([id]) => 'dc.' + id), ...acPoints.map(([id]) => 'output.' + id)].flatMap(
        (id) => [
          ['Terminal ' + id + ': terminal mating family', 'fictional compression terminal'],
          ['Terminal ' + id + ': conductor material', 'Copper'],
          ['Terminal ' + id + ': conductor area', '1 to 25 mm²'],
          ['Terminal ' + id + ': insulation type', 'fictional jacket'],
          ['Terminal ' + id + ': operating ambient temperature', '0 to 40 °C'],
          ['Terminal ' + id + ': terminal rating temperature', '75 °C'],
          ['Terminal ' + id + ': maximum conductor temperature', '90 °C'],
          ['Connection point ' + id + ' tightening torque', '1 to 2 N·m'],
        ],
      ),
    ] as readonly (readonly [string, string])[];
    const draft = await prepareHtmlProduct(
      'Briar Quad Inverter',
      'BQ-60',
      rows,
      'Fictional Briar Equipment',
      'metadata',
      'engineering-ingestion-contract.v5',
    );
    const root = await mkdtemp(join(tmpdir(), 'ordinary-shared-connection-'));
    try {
      const publication = await admitTestProduct(draft, root, {
        approved_fields: [
          'ports',
          'capabilities',
          'power_paths',
          'ac_equipment',
          'connection_points',
          'physical_connection_model',
          'conductive_relationships',
        ],
        category: 'other',
        product_role: 'inverter',
      });
      const reference = sharedInverterReference();
      const fitted = fit(reference);
      const owner = fitted.passport.component_bindings.find(({ record }) =>
        record.id.endsWith('.e5-inverter'),
      )!.record;
      const input = JSON.parse(
        JSON.stringify(fitted.passport.input, (_key, value) =>
          value === owner.id ? publication.verified.id : value,
        ),
      ) as EngineeringPassport['input'];
      const assess = (substitute: ComponentLibraryRecord) => {
        const passport = evaluateInstalledSystem(
          input,
          fitted.passport.component_bindings.map(({ record }) =>
            record.id === owner.id ? substitute : record,
          ),
        );
        return {
          passport,
          decision: passport.decisions.find(({ code }) => code === 'parallel_normal_and_leg_loss'),
        };
      };
      const result = assess(publication.verified);
      expect(result.decision).toMatchObject({
        status: 'satisfied',
        inputs: {
          aggregate_current_a: 50,
          shutdown: { maximum_response_s: 0.1, post_event_current_a: 0 },
        },
      });
      const pending = assess(publication.unverified);
      expect(pending.decision?.status).toBe('unresolved');
      captureEngineeringProof('ordinary-fitted-parallel-conductors', {
        source: rows,
        review: publication.review,
        passport: result.passport,
        pre_verification: pending.decision,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 90_000);
  it('fits high-current inverter conductors with unequal polarity bounds and timed latch-off', () => {
    const { result, candidate, first, normal, passport, issues } = fit(sharedInverterReference());
    expect(candidate.status, issues()).toBe('satisfied');
    expect(result.schema_version).toBe('dc-system-design-result.v12');
    expect(normal?.rule_revision).toBe('1.38.0');
    expect(passport.result.installation_safety).toBe('not_evaluated');
    // 1057.5 W / 0.9 efficiency / (24 V - 0.5 V) is 50 A.
    // A 0.5 m, 10 mm² copper leg has 0.9–0.936 mΩ before its two contacts.
    const positiveShare = 1.436 / (1.0 + 1.436);
    const negativeShare = 1.236 / (1.0 + 1.236);
    const loopDrop = (50 * (1.436 / 2 + 1.236 / 2)) / 1_000;
    const lossDrop = (50 * (1.436 + 1.236 / 2)) / 1_000;
    expect(normal?.inputs).toMatchObject({
      aggregate_current_a: 50,
      independently_routed_current_a: 50,
      receiving_voltage_v: expect.closeTo(24 - loopDrop, 10),
      maximum_loop_drop_v: expect.closeTo(loopDrop, 10),
      maximum_loss_of_leg_drop_v: expect.closeTo(lossDrop, 10),
      shutdown: {
        binding_id: 'ac.inverter.dc',
        maximum_response_s: 0.1,
        post_event_current_a: 0,
        availability: 'unavailable_until_reset',
      },
      poles: [
        {
          conductor: 'positive',
          maximum_fractions: [expect.closeTo(positiveShare, 10), expect.closeTo(positiveShare, 10)],
          continuous_duty_a: [
            expect.closeTo(50 * positiveShare, 10),
            expect.closeTo(50 * positiveShare, 10),
          ],
          continuous_ampacity_a: [32, 32],
          loss_of_leg: { status: 'satisfied', event: { current_a: 50, duration_s: 0.1 } },
        },
        {
          conductor: 'negative',
          maximum_fractions: [expect.closeTo(negativeShare, 10), expect.closeTo(negativeShare, 10)],
          continuous_duty_a: [
            expect.closeTo(50 * negativeShare, 10),
            expect.closeTo(50 * negativeShare, 10),
          ],
          continuous_ampacity_a: [32, 32],
          loss_of_leg: { status: 'satisfied', event: { current_a: 50, duration_s: 0.1 } },
        },
      ],
    });
    expect(normal?.evidence_refs.length).toBeGreaterThan(4);
    expect(candidate.mission?.version).toBe('dc-design-mission.v2');
    if (candidate.mission?.version !== 'dc-design-mission.v2')
      throw new Error('Missing fitted mission');
    expect(candidate.mission.runtime.with_charging_qualification).toMatchObject({
      status: 'satisfied',
      physical_configuration_digest: candidate.physical_configuration_digest,
      points: expect.arrayContaining([
        expect.objectContaining({ status: 'satisfied', path_witness_h: 0 }),
      ]),
    });
    const exact = first.attachment_decisions.filter(
      ({ binding_id }) => binding_id === 'ac.inverter.dc',
    );
    expect(exact).toHaveLength(2);
    for (const pole of exact) {
      expect(pole.aggregate_a).toBe(50);
      expect(pole.rating_a).toBe(80);
      expect(pole.attachments.map(({ point_id }) => point_id).sort()).toEqual([
        'dc.' + pole.conductor,
        'dc.' + pole.conductor + '.1',
      ]);
    }
    const circuit = candidate.physical_circuits!.find(({ parallel_feeder }) => parallel_feeder)!;
    const quantities = candidate.fitted_inventory!.conductors.filter(
      ({ circuit_id }) => circuit_id === circuit.id,
    );
    expect(quantities.map(({ leg }) => leg.length_m)).toEqual([0.5, 0.5, 0.5, 0.5]);
    expect(new Set(quantities.map(({ conductor_id }) => conductor_id)).size).toBe(4);
    expect(parseDcDesign(JSON.stringify(result))).toEqual(result);
  }, 300_000);

  it.each([
    ['inadequate individual ampacity', 'blocked'],
    ['excessive sharing imbalance', 'blocked'],
    ['missing contact bound', 'unresolved'],
    ['ampacity established at a different ambient', 'unresolved'],
    ['unsupported terminal pair', 'blocked'],
    ['unestablished terminal permission', 'unresolved'],
    ['missing shutdown response', 'unresolved'],
    ['inadequate timed withstand', 'blocked'],
    ['inadequate independent source protection', 'blocked'],
    ['missing independent source clearing range', 'unresolved'],
  ] as const)(
    'holds %s as %s',
    (variant, expected) => {
      let input = sharedInverterReference();
      const sharing = input.parallel_feeders![0]!.shared_current!;
      switch (variant) {
        case 'inadequate individual ampacity':
        case 'inadequate timed withstand':
          // 2 × 27 A still exceeds the 50 A aggregate. Individual duty is 29.47 A.
          input = {
            ...input,
            cables: input.cables.map((row) =>
              row.id === usefulStockId
                ? {
                    ...row,
                    cable: {
                      ...row.cable,
                      thermal: {
                        ...row.cable.thermal!,
                        ...(variant === 'inadequate individual ampacity'
                          ? { ampacity_a: 27 }
                          : {
                              service_transient: {
                                ...row.cable.thermal!.service_transient!,
                                maximum_s: 0.05,
                              },
                            }),
                      },
                    },
                  }
                : row,
            ),
          };
          break;
        case 'excessive sharing imbalance':
          input = withFeeder(input, {
            shared_current: { ...sharing, positive_contacts: { min_ohm: 0.0001, max_ohm: 0.003 } },
          });
          break;
        case 'ampacity established at a different ambient':
          input = { ...input, installation: { ...input.installation, ambient_c: 25 } };
          break;
        case 'missing contact bound': {
          const { positive_contacts: _missing, ...incomplete } = sharing;
          input = withFeeder(input, { shared_current: incomplete });
          break;
        }
        case 'unsupported terminal pair':
        case 'unestablished terminal permission':
          input = attachmentPermission(
            input,
            variant === 'unsupported terminal pair' ? 'prohibited' : 'missing',
          );
          break;
        case 'missing shutdown response': {
          const { loss_of_leg_assumption_id: _missing, ...incomplete } = sharing;
          input = withFeeder(input, { shared_current: incomplete });
          break;
        }
        case 'inadequate independent source protection':
        case 'missing independent source clearing range':
          input = {
            ...input,
            catalog: input.catalog.map((record) =>
              record.battery
                ? revisedFixture(record, {
                    integral_source_protection: record.integral_source_protection!.map(
                      ({ minimum_fault_a, ...row }) =>
                        variant === 'inadequate independent source protection'
                          ? { ...row, minimum_fault_a, maximum_fault_a: 80 }
                          : row,
                    ),
                  })
                : record,
            ),
          };
          break;
      }
      const { candidate, first, normal, passport, issues } = fit(input);
      expect(first.physical_status, issues()).toBe(expected);
      expect(candidate.search.attempts[0]!.status, issues()).toBe(expected);
      if (
        variant === 'inadequate independent source protection' ||
        variant === 'missing independent source clearing range'
      ) {
        expect(normal?.status).toBe('satisfied');
        expect(
          passport.decisions.find(({ id }) => id === 'source-protection:storage.dc')?.status,
        ).toBe(expected);
      } else {
        expect(normal?.status, issues()).toBe(expected);
      }
    },
    300_000,
  );

  it('chooses a qualified single cable after rejecting the initial parallel arrangement', () => {
    const initial = sharedInverterReference({ alternatives: ['parallel', 'single'] });
    const input = attachmentPermission({ ...initial, max_design_attempts: 2 }, 'prohibited');
    const { candidate, normal, issues } = fit(input);
    expect(candidate.status, issues()).toBe('satisfied');
    expect(candidate.search.attempts.map(({ status }) => status)).toEqual(['blocked', 'satisfied']);
    expect(candidate.search.selected['feeder-conductors:inverter-supply']).toBe('single');
    expect(normal).toBeUndefined();
    const fitted = candidate.physical_circuits!.find(({ directions }) =>
      directions.some(({ to }) => to === 'ac.inverter.dc'),
    )!;
    expect(fitted.positive_conductor.thermal!.ampacity_a).toBeGreaterThanOrEqual(50);
    expect(fitted.parallel_feeder).toBeUndefined();
  }, 300_000);

  it.each([
    ['qualified', 'satisfied', 225],
    ['excessive', 'blocked', 484],
    ['missing', 'unresolved', null],
  ] as const)(
    'checks %s simultaneous fault exposure independently of each source',
    (joint, expected, energy) => {
      const { candidate, first, normal, combined, passport, issues } = fit(
        sharedInverterReference({ simultaneous: joint }),
      );
      expect(normal?.status, issues()).toBe('satisfied');
      expect(combined?.status, issues()).toBe(expected);
      expect(first.physical_status, issues()).toBe(expected);
      if (expected === 'satisfied') expect(candidate.status, issues()).toBe(expected);
      expect(combined?.inputs).toMatchObject({
        worst_case_a2s: energy,
        discovered_sources: expect.arrayContaining([
          expect.objectContaining({ source_endpoint_id: 'storage.dc' }),
          expect.objectContaining({ source_endpoint_id: 'charging.remote-array.dc' }),
          expect.objectContaining({ source_endpoint_id: 'charging.dark-array.dc' }),
        ]),
      });
      const wireId = (combined!.inputs as { wire_edge_id: string }).wire_edge_id;
      for (const source of ['storage.dc', 'charging.remote-array.dc', 'charging.dark-array.dc']) {
        expect(
          passport.decisions.find(({ id }) => id === 'source-protection:' + source)?.inputs,
        ).toMatchObject({
          coverage: expect.arrayContaining([
            expect.objectContaining({
              wire_edge_id: wireId,
              status: 'satisfied',
              disposition: 'qualified_integral',
            }),
          ]),
        });
      }
      expect(first.demand.source_dispatch).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source_id: 'dark-array', delivered_output_w: 0 }),
          expect.objectContaining({ source_id: 'remote-array', delivered_output_w: 50 }),
        ]),
      );
      const radial = candidate.physical_circuits!.find(({ directions }) =>
        directions.some(({ from }) => from === 'domain.distribution.secondary.remote'),
      )!;
      expect(radial.directions).toHaveLength(2);
      expect(
        radial.directions.find(({ from }) => from === 'domain.distribution.secondary.remote')
          ?.continuous_case_currents_a,
      ).toEqual([25 / 23.5]);
      expect(
        candidate.fitted_inventory!.conductors.filter(({ circuit_id }) => circuit_id === radial.id),
      ).toHaveLength(2);
    },
    300_000,
  );

  it('keeps the primary terminal fault check on the current full-duty option', () => {
    const input = sharedInverterReference();
    const inverter = input.catalog.find(({ id }) => id.endsWith('.e5-inverter'))!;
    const { shared_current: _sharing, ...full } = input.parallel_feeders![0]!;
    const lowerDuty = {
      ...input,
      ac: {
        ...input.ac!,
        loads: input.ac!.loads.map((load) => ({ ...load, running_w: 432 })),
      },
      parallel_feeders: [full],
    };
    const qualified = fit(lowerDuty);
    expect(qualified.candidate.status, qualified.issues()).toBe('satisfied');
    const bad = fit(
      withInverter(lowerDuty, {
        connection_points: inverter.connection_points!.map((point) =>
          point.id === 'dc.positive.1'
            ? { ...point, termination_rating: { ...point.termination_rating!, withstand_a2s: 10 } }
            : point,
        ),
      }),
    );
    expect(bad.first.physical_status, bad.issues()).toBe('blocked');
    expect(bad.first.attachment_decisions).toContainEqual(
      expect.objectContaining({
        binding_id: 'ac.inverter.dc',
        conductor: 'positive',
        status: 'blocked',
      }),
    );
  }, 300_000);

  it('keeps the joint exposure when a single conductor is selected', () => {
    const result = fit(
      sharedInverterReference({ simultaneous: 'excessive', alternatives: ['single'] }),
    );
    expect(result.candidate.search.selected['feeder-conductors:inverter-supply']).toBe('single');
    expect(result.normal).toBeUndefined();
    expect(result.combined?.status, result.issues()).toBe('blocked');
    expect(result.first.physical_status, result.issues()).toBe('blocked');
  }, 300_000);

  it('keeps a required procurement accessory and unknown commercial values visible', () => {
    const accessory = {
      id: 'fixture.aster.mounting-tray',
      label: 'Separate mounting tray for procurement',
    };
    const input = withInverter(sharedInverterReference(), { required_accessories: [accessory] });
    const { candidate, issues } = fit(input);
    expect(candidate.status, issues()).toBe('satisfied');
    const inventory = candidate.fitted_inventory!;
    expect(inventory.completeness).toBe('unresolved');
    expect(inventory.accessory_requirements).toContainEqual({
      requesting_instance_id: 'ac.inverter',
      requirement: accessory,
      supplied_instance_id: null,
    });
    expect(inventory.equipment).toContainEqual(
      expect.objectContaining({
        instance_id: 'ac.inverter',
        acquisition: 'retained',
        unit_weight_kg: null,
        unit_price_observations: [],
      }),
    );
    expect(inventory.equipment).toContainEqual(expect.objectContaining({ acquisition: 'new' }));
  }, 300_000);
});
