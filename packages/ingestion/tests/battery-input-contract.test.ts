import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { designDcSystems, parseDcDesign } from '../../engineering-core/src/dc-system-design.js';
import { missionBatteryLimit } from '../../engineering-core/src/mission-storage.js';
import { captureEngineeringProof } from '../../engineering-core/tests/fixtures/engineering-proof.js';
import { missionReference } from '../../engineering-core/tests/fixtures/mission-design-products.js';
import { verifySyntheticRecord } from '../../engineering-core/tests/fixtures/verification.js';
import { composeComponentStructure } from '../src/production-component-structure.js';
import { admitTestProduct, prepareHtmlProduct } from './fixtures/ordinary-product.js';

const ratings = [
  ['DC bidirectional power port battery', '21 to 29 VDC'],
  ['Battery discharge service: Port', 'battery'],
  ['Battery discharge service: Terminal voltage', '21 to 29 VDC'],
  ['Battery discharge service: Cell temperature', '-10 to 55 °C'],
  ['Battery discharge service: State of charge', '20 to 100 %'],
  ['Battery discharge service: BMS state', 'Permits discharge'],
  ['Battery discharge service: Continuous current', '95 A'],
] as const;
const recurring = [
  ['Battery recurring discharge duty start: Port', 'battery'],
  [
    'Battery recurring discharge duty start: Operating envelope',
    'Same as continuous discharge service',
  ],
  ['Battery recurring discharge duty start: Maximum current', '126 A'],
  ['Battery recurring discharge duty start: Maximum duration', '10 s'],
  ['Battery recurring discharge duty start: Minimum repeat interval', '60 s'],
] as const;
const prepare = (
  rows: readonly (readonly [string, string])[],
  revision?: 'engineering-ingestion-contract.v6' | 'engineering-ingestion-contract.v7',
) =>
  prepareHtmlProduct('Acacia 24', 'AC-24', rows, 'Fictional Acacia Storage', 'metadata', revision);

const fitted = {
  port_id: 'battery',
  cell_temperature_c: 20,
  soc: { min: 0.3, max: 0.8 },
  nominal_bank_voltage_v: 24,
  maximum_feeder_drop_v: 0.5,
  series_count: 1,
  active_strings: 1,
  bms_discharge_permission: 'confirmed' as const,
};
const timed = { ...fitted, timed: { duration_s: 10, minimum_repeat_interval_s: 60 } };
const reportedBmsRatings = ratings.map(
  ([label, value]) =>
    [
      label,
      value === 'Permits discharge' ? 'Requires reported discharge permission' : value,
    ] as const,
);

describe('Recurring discharge input contract', () => {
  it('admits independently bound duty claims and executes the existing mission consumer', async () => {
    const prepared = await prepare([...reportedBmsRatings, ...recurring]);
    expect(prepared.preparation_revision).toBe('engineering-ingestion-contract.v7');
    const root = await mkdtemp(join(tmpdir(), 'expedition-ic1-battery-'));
    try {
      const admitted = await admitTestProduct(prepared, root, {
        approved_fields: ['ports', 'battery_discharge_service'],
        product_role: 'battery',
        category: 'battery',
      });
      const { unverified, verified } = admitted;
      const service = verified.battery_discharge_service!;
      const reference = verifySyntheticRecord({
        id: 'fixture.synthetic-ic1',
        manufacturer: 'Fictional Acacia Storage',
        model: 'Independent synthetic control',
        category: 'battery',
        product_role: 'battery',
        source_type: 'synthetic',
        verification_status: 'verified',
        source_refs: [{ id: 'synthetic', title: 'Independent engineering control' }],
        battery_discharge_service: {
          port_id: 'battery',
          terminal_voltage_v: { min: 21, max: 29 },
          cell_temperature_c: { min: -10, max: 55 },
          soc: { min: 0.2, max: 1 },
          bms: 'requires_observed_permission',
          continuous_a: 95,
          timed: { maximum_a: 126, maximum_s: 10, minimum_repeat_interval_s: 60 },
          source_ref_ids: ['synthetic'],
        },
      });
      const points = {
        continuous: fitted,
        timed,
        tooLong: { ...timed, timed: { ...timed.timed, duration_s: 11 } },
        tooSoon: { ...timed, timed: { ...timed.timed, minimum_repeat_interval_s: 59 } },
        tooHot: { ...timed, cell_temperature_c: 56 },
        withoutTemperature: { ...timed, cell_temperature_c: undefined },
        wrongPort: { ...timed, port_id: 'charge-only' },
        unknownBms: { ...timed, bms_discharge_permission: undefined },
        inhibitedBms: { ...timed, bms_discharge_permission: 'inhibited' as const },
        noActiveStrings: { ...timed, active_strings: 0 },
        unknownSharing: { ...timed, active_strings: 2 },
        impossibleSharing: { ...timed, active_strings: 2, maximum_string_fraction: 0.49 },
        boundedSharing: { ...timed, active_strings: 2, maximum_string_fraction: 0.75 },
      };
      const outcomes = Object.fromEntries(
        Object.entries(points).map(([id, point]) => {
          const result = missionBatteryLimit(verified, point);
          expect(result).toEqual(missionBatteryLimit(reference, point));
          return [id, result];
        }),
      );
      expect(outcomes.continuous).toMatchObject({ status: 'satisfied', maximum_bus_w: 1947.5 });
      expect(outcomes.timed).toMatchObject({ status: 'satisfied', maximum_bus_w: 2583 });
      expect(outcomes.tooLong?.status).toBe('blocked');
      expect(outcomes.tooSoon?.status).toBe('blocked');
      expect(outcomes.tooHot?.status).toBe('blocked');
      expect(outcomes.withoutTemperature?.status).toBe('unresolved');
      expect(outcomes.wrongPort?.status).toBe('unresolved');
      expect(outcomes.unknownBms).toMatchObject({
        status: 'unresolved',
        reason: 'member_bms_permission_missing',
      });
      expect(outcomes.inhibitedBms?.status).toBe('blocked');
      expect(outcomes.noActiveStrings).toMatchObject({
        maximum_bus_w: 0,
        reason: 'no_active_storage_strings',
      });
      expect(outcomes.unknownSharing?.status).toBe('unresolved');
      expect(outcomes.impossibleSharing?.status).toBe('blocked');
      expect(outcomes.boundedSharing?.maximum_bank_a).toBe(168);
      expect(missionBatteryLimit(unverified, timed).status).toBe('unresolved');
      const stale = { ...verified, battery_discharge_service: { ...service, continuous_a: 96 } };
      expect(missionBatteryLimit(stale, timed).status).toBe('unresolved');
      const slowerEdition = await prepare([
        ...reportedBmsRatings,
        ...recurring.slice(0, -1),
        [recurring[4][0], '90 s'],
      ]);
      const alternateRoot = await mkdtemp(join(root, 'edition-'));
      const alternate = await admitTestProduct(slowerEdition, alternateRoot, {
        approved_fields: ['ports', 'battery_discharge_service'],
        product_role: 'battery',
        category: 'battery',
      });
      const changedEvidence = missionBatteryLimit(alternate.verified, timed);
      expect(changedEvidence).toMatchObject({
        status: 'blocked',
        reason: 'member_discharge_event_outside_recovery_or_duration',
        maximum_bus_w: 0,
      });
      captureEngineeringProof('ic1-split-recurring-discharge', {
        consumer: 'missionBatteryLimit',
        preparation: prepared.preparation_revision,
        proposals: prepared.proposals.filter(({ target }) =>
          target.startsWith('battery_discharge_service'),
        ),
        record: verified,
        source_review: admitted.review,
        project_points: points,
        outcomes,
        changed_source_edition: {
          review: alternate.review,
          record: alternate.verified,
          point: timed,
          outcome: changedEvidence,
        },
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it('binds an admitted battery to requirements-driven design, installed evaluation and recommendation', async () => {
    const prepared = await prepare([
      ...reportedBmsRatings,
      ...recurring,
      ['Battery type', 'Deep-cycle LiFePO4 battery'],
      ['Nominal voltage', '24 V'],
      ['Nominal capacity', '200 Ah'],
      ['Nominal energy', '4800 Wh'],
      ['Energy storage at DC port battery', 'Stores and delivers DC energy'],
      ['DC bidirectional port battery: maximum operating current', '30 A'],
      ['DC operating service supply at port battery: Service type', 'Supplies the circuit'],
      ['DC operating service supply at port battery: Operating voltage', '21 to 29 VDC'],
      ['DC operating service supply at port battery: Continuous current', '30 A'],
      ['Integral source protection battery: Working voltage', '60 VDC'],
      ['Integral source protection battery: Maximum fault current', '45 A'],
      ['Integral source protection battery: Maximum clearing time', '0.01 s'],
      ['Integral source protection battery: Minimum protected conductor ampacity', '10 A'],
      ['Integral source protection battery: Maximum DC time constant', '2 ms'],
      ...(['positive', 'negative'] as const).flatMap((polarity) => {
        const point = `battery.${polarity}`;
        return [
          [`Connection point ${point} on port battery`, 'Field conductor terminal'],
          [`Terminal ${point}: conductor role`, polarity],
          [`Terminal ${point}: conductor area`, '1 to 10 mm²'],
          [`Terminal ${point}: conductor material`, 'Copper'],
          [`Terminal ${point}: insulation type`, 'fictional jacket'],
          [`Terminal ${point}: working DC voltage`, '60 VDC'],
          [`Terminal ${point}: continuous DC current`, '40 A'],
          [`Terminal ${point}: DC fault energy withstand`, '100 A²s'],
          [`Connection point ${point} tightening torque`, '1 to 2 N·m'],
        ] as const;
      }),
    ]);
    expect(
      prepared.bridge.candidate?.component_data,
      JSON.stringify(prepared.bridge.candidate?.component_data),
    ).toMatchObject({
      electrical: { nominal_voltage_v: 24 },
      battery: { nominal_capacity_ah: 200 },
      battery_discharge_service: { continuous_a: 95, bms: 'requires_observed_permission' },
    });
    const root = await mkdtemp(join(tmpdir(), 'expedition-ic1-design-'));
    try {
      const admitted = await admitTestProduct(prepared, root, {
        approved_fields: Object.keys(prepared.bridge.candidate!.field_evidence),
        product_role: 'battery',
        category: 'battery',
      });
      const base = missionReference({
        id: 'fictional-acacia-battery-design',
        horizon_h: 2,
        initialAboveReserveWh: 200,
      });
      const fittedInput = {
        ...base,
        storage: {
          ...base.storage,
          minimum_soc: 0.2,
          initial_soc: 0.2 + 200 / 4800,
          operation: { ...base.storage.operation!, bms_discharge_permission: 'confirmed' as const },
        },
        fixed_equipment: [{ role: 'storage' as const, component_id: admitted.verified.id }],
        catalog: base.catalog.map((record) => (record.battery ? admitted.verified : record)),
      };
      const run = designDcSystems(fittedInput);
      const candidate = run.candidates[0]!;
      const decisions = candidate.scenarios?.flatMap(
        (scenario) => scenario.recommendation.options[0]?.passport.decisions ?? [],
      );
      expect(
        candidate.mission?.finite_duration?.status,
        JSON.stringify({
          issue: candidate.issue,
          selection: candidate.selection,
          decisions: decisions?.filter((d) => d.status !== 'satisfied'),
        }),
      ).toBe('satisfied');
      expect(decisions).toContainEqual(
        expect.objectContaining({ id: 'mission-battery-discharge:storage', status: 'satisfied' }),
      );
      expect(run.mission_recommendation?.[0]).toMatchObject({ finite_duration: 'satisfied' });
      expect(parseDcDesign(JSON.stringify(run)).result_digest).toBe(run.result_digest);
      const withoutBms = designDcSystems({
        ...fittedInput,
        storage: { ...fittedInput.storage, operation: base.storage.operation! },
      });
      expect(withoutBms.candidates[0]?.mission?.finite_duration?.status).toBe('unresolved');
      const exhausted = designDcSystems({
        ...fittedInput,
        storage: { ...fittedInput.storage, initial_soc: 0.21 },
      });
      expect(exhausted.candidates[0]?.mission?.finite_duration?.status).toBe('blocked');
      captureEngineeringProof('ic1-admitted-battery-designed-mission', {
        review: admitted.review,
        outcomes: { run, withoutBms, exhausted },
      });
    } finally {
      await rm(root, { recursive: true });
    }
    // The public producer evaluates fitted scenarios, then the portable parser
    // reconstructs them independently. Allow the same budget as the short
    // reserve-margin design replay test, including the two adverse variants.
  }, 90_000);

  it('retains continuous service when the exact recurrence evidence is incomplete or incompatible', async () => {
    const variations = [
      recurring.slice(0, -1),
      recurring.filter(([, value]) => value !== 'Same as continuous discharge service'),
      recurring.map(
        ([label, value]) => [label, value === 'battery' ? 'charge-only' : value] as const,
      ),
      recurring.map(
        ([label, value]) =>
          [value === '60 s' ? label.replace('start', 'other') : label, value] as const,
      ),
      [...recurring, [recurring[4][0], '90 s'] as const],
      recurring.map(([label, value]) => [label, value === '10 s' ? '10 A' : value] as const),
    ];
    for (const duty of variations) {
      const prepared = await prepare([...ratings, ...duty]);
      const service = prepared.bridge.candidate?.component_data.battery_discharge_service;
      expect(service).toMatchObject({ continuous_a: 95 });
      expect(service).not.toHaveProperty('timed');
      expect(prepared.proposals).toContainEqual(
        expect.objectContaining({
          target: 'battery_discharge_service.timed',
          disposition: 'unresolved',
        }),
      );
    }
    const archived = await prepare([...ratings, ...recurring], 'engineering-ingestion-contract.v6');
    const service = archived.bridge.candidate?.component_data.battery_discharge_service;
    expect(service).toMatchObject({ continuous_a: 95 });
    expect(service).not.toHaveProperty('timed');
    expect(archived.proposals).not.toContainEqual(
      expect.objectContaining({ target: 'battery_discharge_service.timed' }),
    );
    const wrongDirection = await prepare([
      ['DC input power port battery', '21 to 29 VDC'],
      ...ratings.slice(1),
      ...recurring,
    ]);
    expect(wrongDirection.bridge.candidate?.component_data).not.toHaveProperty(
      'battery_discharge_service',
    );
    const current = await prepare([...ratings, ...recurring]);
    const differentEdition = await prepare([
      ...ratings,
      ...recurring.slice(0, -1),
      [recurring[4][0], '90 s'],
    ]);
    const rateEvidence = current.qualified_facts.filter(({ metadata }) =>
      /^(?:Battery discharge service|Battery recurring discharge duty)/i.test(
        metadata.source_label ?? '',
      ),
    );
    const detachedRepeat = differentEdition.qualified_facts.find(
      ({ metadata }) => metadata.source_label === recurring[4][0],
    )!;
    expect(
      composeComponentStructure('battery_discharge_service', rateEvidence, true, true),
    ).toMatchObject({
      timed: { minimum_repeat_interval_s: 60 },
    });
    expect(
      composeComponentStructure(
        'battery_discharge_service',
        [
          ...rateEvidence.filter(({ metadata }) => metadata.source_label !== recurring[4][0]),
          detachedRepeat,
        ],
        true,
        true,
      ),
    ).toBeUndefined();
  });

  it('admits the nominal nameplate only when the exact battery claim has no additional qualification', async () => {
    const ownership = ['Battery type', 'Deep-cycle LiFePO4 battery'] as const;
    const nominal = ['Nominal capacity', '200 Ah'] as const;
    const current = await prepare([ownership, nominal, ...ratings]);
    expect(current.bridge.candidate?.component_data).toMatchObject({
      battery: { nominal_capacity_ah: 200 },
    });
    const historical = await prepare(
      [ownership, nominal, ...ratings],
      'engineering-ingestion-contract.v6',
    );
    expect(historical.bridge.candidate?.component_data).not.toHaveProperty(
      'battery.nominal_capacity_ah',
    );
    expect(historical.bridge.candidate?.component_data.qualified_values).toContainEqual(
      expect.objectContaining({ target: 'battery.nominal_capacity_ah', value: 200 }),
    );
    for (const rows of [
      [nominal],
      [ownership, ['Nominal capacity', '200 Ah at 25 °C'] as const],
      [ownership, nominal, ['Nominal capacity', '180 Ah'] as const],
    ]) {
      const held = await prepare([...ratings, ...rows]);
      expect(held.bridge.candidate?.component_data).not.toHaveProperty(
        'battery.nominal_capacity_ah',
      );
    }
  });
});
