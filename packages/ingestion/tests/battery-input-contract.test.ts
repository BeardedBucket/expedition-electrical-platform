import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateArchitectures } from '../../engineering-core/src/architecture-generation.js';
import { evaluateCanonicalBatteryChargeAcceptance } from '../../engineering-core/src/canonical-battery-charge.js';
import { evaluateChargingSourceScenario } from '../../engineering-core/src/charging-sources.js';
import {
  bindProductSelection,
  evaluateProductSelection,
} from '../../engineering-core/src/product-selection.js';
import { designDcSystems, parseDcDesign } from '../../engineering-core/src/dc-system-design.js';
import { batteryPureAxisPermission } from '../../engineering-core/src/conditional-engineering.js';
import { planDcStorageAssembly } from '../../engineering-core/src/dc-system-design-storage.js';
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
  revision?: Parameters<typeof prepareHtmlProduct>[5],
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

const installationRatings = [
  ['Battery type', 'Deep-cycle LiFePO4 battery'],
  ['Nominal voltage', '24 V'],
  ['Nominal capacity', '200 Ah'],
  ['Nominal energy', '4800 Wh'],
  ['Battery pure parallel assembly permission', 'Permitted with 1 to 3 identical units'],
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
] as const;

describe('Published battery discharge rating conditions', () => {
  it('admits an unconditioned rating and binds it to fitted discharge without an invented cell temperature', async () => {
    const rows = reportedBmsRatings.filter(
      ([label]) => !/temperature|state of charge/i.test(label),
    );
    const prepared = await prepareHtmlProduct(
      'Tamarack 24',
      'TM-24',
      [
        ...rows,
        ...installationRatings,
        ['DC bidirectional port battery: recommended operating current', '10 to 15 A'],
      ],
      'Fictional Tamarack Power',
    );
    expect(prepared.preparation_revision).toBe('engineering-ingestion-contract.v10');
    const root = await mkdtemp(join(tmpdir(), 'expedition-unconditioned-discharge-'));
    try {
      const admitted = await admitTestProduct(prepared, root, {
        approved_fields: Object.keys(prepared.bridge.candidate!.field_evidence),
        product_role: 'battery',
        category: 'battery',
      });
      expect(admitted.verified.battery_discharge_service).toMatchObject({
        condition_basis: 'published-operating-conditions.v1',
        continuous_a: 95,
        terminal_voltage_v: { min: 21, max: 29 },
      });
      expect(admitted.verified.battery_discharge_service).not.toHaveProperty('cell_temperature_c');
      expect(admitted.verified.battery_discharge_service).not.toHaveProperty('soc');
      expect(admitted.verified.ports).toContainEqual(
        expect.objectContaining({
          id: 'battery',
          constraints: [
            expect.objectContaining({
              kind: 'recommended_range',
              quantity: 'current',
              range: { min: 10, max: 15 },
            }),
          ],
        }),
      );
      const base = missionReference({
        id: 'fictional-tamarack-unconditioned-discharge',
        horizon_h: 2,
        initialAboveReserveWh: 200,
      });
      const input = {
        ...base,
        storage: {
          ...base.storage,
          minimum_soc: 0.2,
          initial_soc: 0.2 + 200 / 4800,
          operation: {
            charge_enabled: true,
            discharge_enabled: true,
            bms_discharge_permission: 'confirmed' as const,
          },
        },
        fixed_equipment: [{ role: 'storage' as const, component_id: admitted.verified.id }],
        catalog: base.catalog.map((record) => (record.battery ? admitted.verified : record)),
      };
      const result = designDcSystems(input);
      const candidate = result.candidates[0]!;
      const recommendation = candidate.scenarios?.[0]?.recommendation;
      const passport = recommendation?.options[0]?.passport;
      const selection = recommendation?.input.sources[0]?.selection;
      expect(selection?.selector_revision).toBe('product-selection/1.2.0');
      expect(
        candidate.mission?.finite_duration?.status,
        JSON.stringify({
          issue: candidate.issue,
          roles: candidate.selection?.roles.map(({ role }) => role.id),
          holds: passport?.decisions.filter(({ status }) => status !== 'satisfied'),
        }),
      ).toBe('satisfied');
      const boundRoles = recommendation?.options[0]?.choice.bindings;
      expect(boundRoles).toHaveLength(selection?.roles.length ?? -1);
      for (const selected of boundRoles ?? []) {
        expect(
          selection?.roles.find(({ role }) => role.id === selected.role_id)?.candidates,
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ component_id: selected.component_id, status: 'ELIGIBLE' }),
          ]),
        );
      }
      expect(passport?.decisions).toContainEqual(
        expect.objectContaining({
          id: 'mission-battery-discharge:storage',
          status: 'satisfied',
          inputs: expect.objectContaining({
            limit: expect.objectContaining({
              native_member_service_a: 95,
              member_a: 30,
              rating_applicability: expect.objectContaining({
                status: 'applicable',
                evidence: expect.arrayContaining([
                  expect.objectContaining({ result: 'unstated', published: null, operating: null }),
                ]),
              }),
            }),
          }),
        }),
      );
      expect(passport?.result.warnings).toContainEqual(
        expect.objectContaining({
          code: 'published_rating_conditions_unstated',
          instance_id: 'storage',
        }),
      );
      expect(passport?.decisions).toContainEqual(
        expect.objectContaining({ id: 'binding:storage.dc', status: 'satisfied' }),
      );
      expect(passport?.result.warnings).toContainEqual(
        expect.objectContaining({
          code: 'published_port_operating_recommendation',
          instance_id: 'storage',
        }),
      );
      expect(passport?.result.installation_safety).toBe('not_evaluated');
      const earlierSelection = evaluateProductSelection(
        selection!.input,
        selection!.policy,
        undefined,
        true,
        false,
      );
      expect(
        earlierSelection.roles.find(({ role }) => role.id === 'storage')?.candidates[0]?.status,
      ).toBe('UNRESOLVED');
      expect(parseDcDesign(JSON.stringify(result)).result_digest).toBe(result.result_digest);
      const excessiveDuty = designDcSystems({
        ...input,
        storage: { ...input.storage, initial_soc: 0.7 },
        loads: input.loads.map((load) => ({ ...load, running_power_w: 616 })),
      });
      expect(excessiveDuty.candidates[0]?.scenarios?.[0]?.dispatch_status).toBe('blocked');

      const withoutTemperature = { ...fitted, cell_temperature_c: undefined };
      expect(missionBatteryLimit(admitted.unverified, withoutTemperature).status).toBe(
        'unresolved',
      );
      expect(
        missionBatteryLimit(admitted.verified, {
          ...withoutTemperature,
          bms_discharge_permission: undefined,
        }),
      ).toMatchObject({
        status: 'unresolved',
        reason: 'member_bms_permission_missing',
        logical_port_ceiling_a: 30,
      });
      expect(
        missionBatteryLimit(admitted.verified, {
          ...withoutTemperature,
          bms_discharge_permission: 'inhibited',
        }),
      ).toMatchObject({ status: 'blocked', reason: 'member_bms_discharge_inhibited' });
      captureEngineeringProof('engineering-first-unconditioned-discharge', {
        review: admitted.review,
        earlierSelection,
        result,
        excessiveDuty,
      });
    } finally {
      await rm(root, { recursive: true });
    }
    // The same fitted scenario search runs twice through public design and portable replay.
  }, 120_000);

  it('withholds credit outside a published interval and retains independent rejection and ambiguous evidence', async () => {
    const rows = reportedBmsRatings.filter(([label]) => !/state of charge/i.test(label));
    const prepared = await prepare(rows);
    const root = await mkdtemp(join(tmpdir(), 'expedition-conditioned-discharge-'));
    try {
      const admitted = await admitTestProduct(prepared, root, {
        approved_fields: ['ports', 'battery_discharge_service'],
        product_role: 'battery',
        category: 'battery',
      });
      const covered = missionBatteryLimit(admitted.verified, fitted);
      const outside = missionBatteryLimit(admitted.verified, { ...fitted, cell_temperature_c: 56 });
      const unknown = missionBatteryLimit(admitted.verified, {
        ...fitted,
        cell_temperature_c: undefined,
      });
      const inhibited = missionBatteryLimit(admitted.verified, {
        ...fitted,
        cell_temperature_c: 56,
        bms_discharge_permission: 'inhibited',
      });
      expect(covered).toMatchObject({ status: 'satisfied', maximum_bus_w: 1947.5 });
      expect(outside).toMatchObject({
        status: 'unresolved',
        reason: 'member_discharge_rating_outside_scope',
        rating_applicability: {
          evidence: [
            {
              published: { min: -10, max: 55 },
              operating: { min: 56, max: 56 },
              result: 'outside_scope',
            },
            { published: null, result: 'unstated' },
          ].map((condition) => expect.objectContaining(condition)),
        },
      });
      expect(unknown).toMatchObject({
        status: 'unresolved',
        reason: 'member_discharge_rating_unconfirmed',
      });
      expect(inhibited).toMatchObject({
        status: 'blocked',
        reason: 'member_bms_discharge_inhibited',
      });
      const ambiguous = await prepare(
        rows.map(([label, value]) => [
          label.replace('Continuous current', 'Maximum current'),
          value,
        ]),
      );
      const conflicting = await prepare([
        ...rows,
        ['Battery discharge service: Cell temperature', '0 to 36 °C'],
      ]);
      for (const rejected of [ambiguous, conflicting]) {
        expect(rejected.bridge.candidate?.component_data.battery_discharge_service).toBeUndefined();
        expect(rejected.bridge.candidate?.component_data.ports).toBeDefined();
      }
      const detachedRecommendation = await prepare([
        ...rows,
        ['DC input port battery: recommended operating current', '10 to 15 A'],
      ]);
      expect(detachedRecommendation.proposals).toContainEqual(
        expect.objectContaining({
          target: 'ports.recommended_operating_current',
          disposition: 'unresolved',
        }),
      );
      expect(detachedRecommendation.bridge.candidate?.component_data.ports).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'battery', direction: 'bidirectional' }),
        ]),
      );
      const historical = await prepare(rows, 'engineering-ingestion-contract.v8');
      expect(historical.bridge.candidate?.component_data.battery_discharge_service).toBeUndefined();
      captureEngineeringProof('engineering-first-conditioned-discharge', {
        review: admitted.review,
        outcomes: { covered, outside, unknown, inhibited },
        ambiguous: ambiguous.proposals,
        conflicting: conflicting.proposals,
        detached_recommendation: detachedRecommendation.proposals,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });
});

describe('Recurring discharge input contract', () => {
  it('admits independently bound duty claims and executes the existing mission consumer', async () => {
    const prepared = await prepare(
      [...reportedBmsRatings, ...recurring],
      'engineering-ingestion-contract.v7',
    );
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
      const slowerEdition = await prepare(
        [...reportedBmsRatings, ...recurring.slice(0, -1), [recurring[4][0], '90 s']],
        'engineering-ingestion-contract.v7',
      );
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
    const prepared = await prepare(
      [...reportedBmsRatings, ...recurring, ...installationRatings],
      'engineering-ingestion-contract.v8',
    );
    expect(
      prepared.bridge.candidate?.component_data,
      JSON.stringify(prepared.bridge.candidate?.component_data),
    ).toMatchObject({
      electrical: { nominal_voltage_v: 24 },
      battery: {
        nominal_capacity_ah: 200,
        chemistry: 'lifepo4',
        pure_axis_permissions: { parallel: { min: 1, max: 3 } },
      },
      battery_discharge_service: { continuous_a: 95, bms: 'requires_observed_permission' },
    });
    const root = await mkdtemp(join(tmpdir(), 'expedition-ic1-design-'));
    try {
      const admitted = await admitTestProduct(prepared, root, {
        approved_fields: Object.keys(prepared.bridge.candidate!.field_evidence),
        product_role: 'battery',
        category: 'battery',
      });
      expect(missionBatteryLimit(admitted.verified, fitted)).toMatchObject({
        native_member_service_a: 95,
        member_a: 30,
        maximum_bus_w: 615,
      });
      expect(missionBatteryLimit(admitted.verified, timed)).toMatchObject({
        native_member_service_a: 126,
        logical_port_ceiling_a: 30,
        member_a: 30,
        maximum_bus_w: 615,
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
        expect.objectContaining({
          id: 'mission-battery-discharge:storage',
          status: 'satisfied',
          inputs: expect.objectContaining({
            limit: expect.objectContaining({
              native_member_service_a: 95,
              member_a: 30,
              maximum_bus_w: 615,
            }),
          }),
        }),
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
      const pure = admitted.verified.battery!.pure_axis_permissions!;
      expect(pure.series).toBeUndefined();
      expect(batteryPureAxisPermission(pure, undefined, 2).status).toBe('unresolved');
      expect(batteryPureAxisPermission(pure, 2, 2).status).toBe('unresolved');
      const assemblyFor = (series_count: number, parallel_count: number) =>
        planDcStorageAssembly(fittedInput, admitted.verified, 'battery', {
          kind: 'homogeneous',
          component_id: admitted.verified.id,
          series_count,
          parallel_count,
        });
      const parallel = assemblyFor(1, 2);
      expect(parallel).toMatchObject({
        permission: 'satisfied',
        nominal_voltage_v: 24,
        nominal_energy_wh: 9600,
      });
      expect(parallel?.strings).toHaveLength(2);
      expect(assemblyFor(2, 1)?.permission).toBe('unresolved');
      expect(assemblyFor(1, 4)?.permission).toBe('blocked');
      const demandCases = [614, 615, 616].map((running_power_w) => {
        const fit = designDcSystems({
          ...fittedInput,
          storage: { ...fittedInput.storage, initial_soc: 0.7 },
          loads: fittedInput.loads.map((load) => ({ ...load, running_power_w })),
        });
        const scope = fit.candidates[0]?.scenarios?.[0];
        const checked = scope?.recommendation.options[0]?.passport.decisions.find(
          ({ id }) => id === 'mission-battery-discharge:storage',
        );
        expect(checked?.inputs).toMatchObject({
          limit: { maximum_bus_w: 615, native_member_service_a: 95, member_a: 30 },
        });
        expect(scope?.dispatch_status).toBe(running_power_w > 615 ? 'blocked' : 'satisfied');
        return { running_power_w, scope };
      });
      captureEngineeringProof('ic1-admitted-battery-designed-mission', {
        review: admitted.review,
        outcomes: { run, withoutBms, exhausted, parallel, demandCases },
      });
    } finally {
      await rm(root, { recursive: true });
    }
    // The public producer evaluates fitted scenarios, then the portable parser
    // reconstructs them independently. Allow the same budget as the short
    // reserve-margin design replay test, including the two adverse variants.
  }, 120_000);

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

  it('carries exact source chemistry and independent pure-series permission into Phase 5 and installed design', async () => {
    const rows = [
      ['Product role', 'Battery'],
      ['Battery type', 'Deep-cycle LiFePO4 battery'],
      ['Nominal voltage', '12 V'],
      ['Nominal capacity', '200 Ah'],
      ['Nominal energy', '2400 Wh'],
      ['Battery charging voltage range', '11 to 14 VDC'],
      ['Maximum continuous charge current', '8 A'],
      ['Energy storage at DC port battery', 'Stores and delivers DC energy'],
      ...ratings.map(([label, value]) => [
        label,
        value === '21 to 29 VDC' ? '10.5 to 14.5 VDC' : value,
      ]),
      ['DC operating service supply at port battery: Service type', 'Supplies the circuit'],
      ['DC operating service supply at port battery: Operating voltage', '10.5 to 14.5 VDC'],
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
        ];
      }),
    ].map(([label, value]) => [label!, value!] as const);
    const axis = 'Battery pure series assembly permission';
    const root = await mkdtemp(join(tmpdir(), 'expedition-ic1-series-'));
    try {
      const admit = async (label: string, source: typeof rows) => {
        const prepared = await prepareHtmlProduct(
          'Juniper ' + label,
          'JU-12-' + label,
          source,
          'Fictional Juniper Storage',
          'metadata',
          'engineering-ingestion-contract.v8',
        );
        return admitTestProduct(prepared, await mkdtemp(join(root, 'edition-')), {
          approved_fields: Object.keys(prepared.bridge.candidate!.field_evidence),
          product_role: 'battery',
          category: 'battery',
        });
      };
      const series = await admit('series', [
        ...rows,
        [axis, 'Permitted with 1 to 2 identical units'],
      ]);
      const native = await admit(
        'native',
        rows.map(([label, value]) => [
          label,
          label === 'Battery type' ? 'Deep-cycle storage battery' : value,
        ]),
      );
      const prohibited = await admit('prohibited', [...rows, [axis, 'Prohibited']]);
      const ceiling = await admit('ceiling', [...rows, [axis, 'Maximum 2 units in series']]);
      const seriesClaim = [axis, 'Permitted with 1 to 2 identical units'] as const;
      const parallel = await admit('parallel', [
        ...rows,
        ['Battery pure parallel assembly permission', seriesClaim[1]],
      ]);
      const withoutChemistry = await admit('unknown-chemistry', [
        ...rows.map(
          ([label, value]) =>
            [label, label === 'Battery type' ? 'Deep-cycle storage battery' : value] as const,
        ),
        seriesClaim,
      ]);
      const withPortRating = (voltage: string) => [
        ...rows.map(
          ([label, value]) =>
            [label, label === 'DC bidirectional power port battery' ? voltage : value] as const,
        ),
        seriesClaim,
      ];
      const withoutVoltage = await admit('unknown-voltage', withPortRating('Power connection'));
      const contradictory = await admit('contradictory-voltage', withPortRating('13 to 14 VDC'));
      // The normal publication exercises range ingestion. A verified synthetic
      // control checks the independent scalar form of the same selection gate.
      const scalar = verifySyntheticRecord({
        id: 'fixture.ic1-series-scalar-port',
        manufacturer: 'Fictional scalar interface control',
        model: 'Independent scalar interface control',
        product_role: 'battery',
        source_type: 'synthetic',
        verification_status: 'verified',
        source_refs: [{ id: 'control', title: 'Independent synthetic interface rating' }],
        electrical: { nominal_voltage_v: 12 },
        battery: {
          chemistry: 'lifepo4',
          nominal_capacity_ah: 200,
          pure_axis_permissions: {
            version: 'battery-pure-axis-permissions.v1',
            source_ref_id: 'control',
            series: { min: 1, max: 2 },
          },
        },
        ports: [{ id: 'battery', domain: 'dc', direction: 'bidirectional', voltage_v: 12 }],
        capabilities: [{ id: 'storage.battery', type: 'energy_storage', port_ids: ['battery'] }],
      } as const);
      const select = (
        record: typeof series.verified,
        series_count: number,
        parallel_count: number,
        required_chemistry?: 'lifepo4' | 'agm',
        required_voltage_v = series_count * 12,
        currentSeriesVoltage = true,
      ) => {
        const generation = generateArchitectures({
          schema_version: '2.0.0',
          assumptions: [],
          requirements: {
            id: 'fictional-juniper-selection',
            fixed_house_voltage_v: required_voltage_v,
            loads: [],
            charging_sources: [],
            storage: {
              required: true,
              minimum_nominal_energy_wh: 2000,
              ...(required_chemistry ? { required_chemistry } : {}),
            },
          },
        });
        const role_id = 'storage';
        const assembly = {
          kind: 'homogeneous' as const,
          component_id: record.id,
          series_count,
          parallel_count,
        };
        const selection = evaluateProductSelection(
          {
            schema_version: '1.0.0',
            generation,
            candidate_id: generation.candidates[0]!.id,
            corpus: [record],
            fixed_existing: [{ role_id, component_id: record.id, assembly }],
            assemblies: [],
          },
          undefined,
          undefined,
          currentSeriesVoltage,
        );
        const product = selection.roles
          .find(({ role }) => role.id === role_id)!
          .candidates.find(
            ({ assembly: entry }) =>
              entry?.series_count === series_count && entry?.parallel_count === parallel_count,
          )!;
        const binding = product.bindings.find(
          ({ witness }) => witness.interfaces.dc === 'battery',
        )!;
        const handoff = bindProductSelection(selection, [
          { role_id, component_id: record.id, binding_id: binding.id, assembly },
        ]);
        return {
          binding,
          handoff: handoff.input.requirements.mandatory_conditions,
          bank: handoff.input.requirements.battery_banks[0],
          selector_revision: selection.selector_revision,
          selection_digest: selection.result_digest,
        };
      };
      expect(series.verified.battery?.pure_axis_permissions?.parallel).toBeUndefined();
      expect(native.verified.battery?.pure_axis_permissions).toBeUndefined();
      expect(ceiling.verified.battery?.pure_axis_permissions).toBeUndefined();
      const cases = {
        native: select(native.verified, 1, 1),
        series: select(series.verified, 2, 1, 'lifepo4'),
        historicalSeries: select(series.verified, 2, 1, 'lifepo4', 24, false),
        pureParallel: select(parallel.verified, 1, 2),
        parallelAtSeriesVoltage: select(parallel.verified, 1, 2, undefined, 24),
        scalar: select(scalar, 2, 1, 'lifepo4'),
        belowRange: select(series.verified, 2, 1, 'lifepo4', 20.99),
        lowerEndpoint: select(series.verified, 2, 1, 'lifepo4', 21),
        upperEndpoint: select(series.verified, 2, 1, 'lifepo4', 29),
        aboveRange: select(series.verified, 2, 1, 'lifepo4', 29.01),
        missingVoltage: select(withoutVoltage.verified, 2, 1, 'lifepo4'),
        contradictoryVoltage: select(contradictory.verified, 2, 1, 'lifepo4'),
        unverifiedVoltage: select(series.unverified, 2, 1, 'lifepo4'),
        mismatch: select(series.verified, 2, 1, 'agm'),
        unknownChemistry: select(withoutChemistry.verified, 2, 1, 'lifepo4'),
        aboveCeiling: select(series.verified, 3, 1),
        ceilingOnly: select(ceiling.verified, 2, 1),
        prohibited: select(prohibited.verified, 2, 1),
        mixed: select(series.verified, 2, 2),
        wrongAxis: select(series.verified, 1, 2),
      };
      expect(cases.native.binding.assembly_gates).toEqual([]);
      expect(cases.series.binding.assembly_gates).toMatchObject([
        { axis: 'series', count: 2, truth: 'YES' },
      ]);
      expect(cases.series.binding.status).toBe('ELIGIBLE');
      expect(cases.series.handoff?.find(({ id }) => id === 'storage')).toBeUndefined();
      expect(cases.series.bank?.port_voltage_basis).toBe('pure-series-port-voltage.v1');
      expect(cases.historicalSeries).toMatchObject({
        selector_revision: 'product-selection/1.0.0',
        binding: { status: 'BLOCKED' },
      });
      expect(cases.series.selector_revision).toBe('product-selection/1.1.0');
      expect(cases.ceilingOnly.binding.status).toBe('UNRESOLVED');
      const staleVerdict = (() => {
        try {
          select(
            {
              ...series.verified,
              ports: series.verified.ports!.map((port) =>
                port.id === 'battery' ? { ...port, voltage_v: { min: 11, max: 14.5 } } : port,
              ),
            },
            2,
            1,
            'lifepo4',
          );
        } catch (error) {
          return String(error);
        }
      })();
      expect(staleVerdict).toContain('Canonical engineering verification is stale or invalid');
      const voltage = (name: keyof typeof cases) =>
        cases[name].binding.gates.find(({ constraint }) => constraint.kind === 'nominal_voltage')!;
      for (const name of [
        'native',
        'series',
        'pureParallel',
        'scalar',
        'lowerEndpoint',
        'upperEndpoint',
        'mismatch',
        'unknownChemistry',
      ] as const)
        expect(voltage(name).truth, name).toBe('YES');
      for (const name of [
        'historicalSeries',
        'parallelAtSeriesVoltage',
        'belowRange',
        'aboveRange',
        'contradictoryVoltage',
      ] as const)
        expect(voltage(name).truth, name).toBe('NO');
      for (const name of ['missingVoltage', 'unverifiedVoltage', 'ceilingOnly', 'mixed'] as const)
        expect(voltage(name).truth, name).toBe('UNKNOWN');
      expect(cases.pureParallel.binding.status).toBe('ELIGIBLE');
      expect(cases.native.binding.status).toBe('ELIGIBLE');
      expect(
        cases.mismatch.binding.gates
          .filter(({ truth }) => truth !== 'YES')
          .map(({ constraint }) => constraint.kind),
      ).toEqual(['battery_chemistry']);
      expect(
        cases.unknownChemistry.binding.gates
          .filter(({ truth }) => truth !== 'YES')
          .map(({ constraint }) => constraint.kind),
      ).toEqual(['battery_chemistry']);
      expect(cases.mismatch.binding.status).toBe('BLOCKED');
      expect(cases.unknownChemistry.binding.status).toBe('UNRESOLVED');
      const chemistry = (caseName: keyof typeof cases) =>
        cases[caseName].binding.gates.find(
          ({ constraint }) => constraint.kind === 'battery_chemistry',
        );
      expect(chemistry('series')).toMatchObject({ truth: 'YES' });
      expect(chemistry('mismatch')).toMatchObject({ truth: 'NO' });
      expect(chemistry('unknownChemistry')).toMatchObject({ truth: 'UNKNOWN' });
      expect(cases.mismatch.handoff).toContainEqual(
        expect.objectContaining({ id: 'storage', status: 'blocked' }),
      );
      expect(cases.unknownChemistry.handoff).toContainEqual(
        expect.objectContaining({ id: 'storage', status: 'unresolved' }),
      );
      for (const name of ['aboveCeiling', 'prohibited'] as const)
        expect(cases[name].binding.assembly_gates[0]?.truth).toBe('NO');
      for (const name of ['ceilingOnly', 'mixed', 'wrongAxis'] as const)
        expect(cases[name].binding.assembly_gates[0]?.truth).toBe('UNKNOWN');

      const base = missionReference({
        id: 'fictional-juniper-series-design',
        horizon_h: 2,
        initialAboveReserveWh: 200,
      });
      const design = designDcSystems({
        ...base,
        storage: {
          ...base.storage,
          minimum_soc: 0.2,
          maximum_soc: 0.8,
          initial_soc: 0.2 + 200 / 4800,
          assembly: { ...base.storage.assembly!, maximum_units: 2 },
        },
        fixed_equipment: [
          {
            role: 'storage',
            component_id: series.verified.id,
            assembly: { series_count: 2, parallel_count: 1 },
          },
        ],
        catalog: base.catalog.map((record) => (record.battery ? series.verified : record)),
      });
      const recommendation = design.candidates[0]?.scenarios?.[0]?.recommendation;
      const option = recommendation?.options[0];
      const fitted = option?.passport;
      const selectedStorage = option?.choice.bindings.find(({ role_id }) => role_id === 'storage');
      const fittedBinding = recommendation?.input.sources[0]?.selection.roles
        .find(({ role }) => role.id === 'storage')
        ?.candidates.find(({ component_id }) => component_id === selectedStorage?.component_id)
        ?.bindings.find(({ id }) => id === selectedStorage?.binding_id);
      expect(fittedBinding).toMatchObject({ status: 'ELIGIBLE' });
      const nominal = fitted?.calculations.find(({ id }) => id === 'bank:storage');
      expect(
        nominal?.output,
        JSON.stringify(design.candidates.map(({ issue, status }) => ({ issue, status }))),
      ).toMatchObject({ nominal_voltage_v: 24, nominal_energy_wh: 4800 });
      const assembly = fitted?.input.architecture.power_topology.storage_assembly;
      expect(assembly?.strings.map((string) => string.members.length)).toEqual([2]);
      expect(fitted?.decisions.find(({ id }) => id === 'inherited:storage')).toBeUndefined();
      expect(fitted?.decisions.find(({ id }) => id === 'binding:storage.dc')?.status).toBe(
        'satisfied',
      );
      expect(fitted?.calculations.find(({ id }) => id === 'bank-port:storage.dc')?.output).toEqual({
        min: 21,
        max: 29,
      });
      for (const id of ['edge:e1', 'edge:e2', 'supply:storage.supply', 'supply:storage.charge'])
        expect(fitted?.decisions.find((row) => row.id === id)?.status, id).toBe('satisfied');
      expect(
        fitted?.decisions.find(({ id }) => id === 'source-protection:storage.dc'),
      ).toMatchObject({ status: 'unresolved', code: 'source_derived_protection' });
      expect(
        fitted?.decisions.find(({ id }) => id === 'storage-member:storage.string-1.unit-1'),
      ).toMatchObject({
        status: 'blocked',
        inputs: {
          member_fault: { prospective_a: { max: 135 } },
          member_discharge_service: { status: 'satisfied' },
        },
      });
      expect(fitted?.result.status).toBe('blocked');
      expect(parseDcDesign(JSON.stringify(design)).result_digest).toBe(design.result_digest);
      expect(
        fitted?.decisions.find(({ id }) => id === 'storage-layout:' + assembly!.bank_binding_id)
          ?.status,
      ).toBe('satisfied');
      expect(
        fitted?.decisions.find(({ id }) => id === 'mission-battery-discharge:storage')?.inputs,
      ).toMatchObject({
        limit: { member_a: 30, maximum_bank_a: 30, receiving_floor_v: 20.5, maximum_bus_w: 615 },
      });
      const charging = (current: number, terminalVoltages: readonly number[]) =>
        evaluateCanonicalBatteryChargeAcceptance({
          component: series.verified,
          instanceId: 'storage',
          selectedTopology: { seriesCount: 2, parallelCount: 1 },
          chargingScenario: evaluateChargingSourceScenario({
            scenarioId: 'fictional-juniper-charge-source',
            batteryVoltageV: 24,
            sources: [
              {
                id: 'source',
                sourceType: 'shore_charger',
                active: true,
                availability: 'available',
                installedCurrentA: 15,
              },
            ],
          }),
          fittedBasis: {
            assumption_id: 'fictional-exact-juniper-charge-point',
            instance_id: 'storage',
            matched_installation: 'confirmed',
            members: assembly!.strings[0]!.members.map((member, index) => ({
              unit_id: member.instance_id,
              component_id: series.verified.id,
              publication_applicability: 'confirmed',
              ...(terminalVoltages[index] === undefined
                ? {}
                : { observed_terminal_voltage_v: terminalVoltages[index] }),
            })),
            charge: { version: 'conditional-battery-charge.v1', operating_envelope: 'established' },
          },
          operatingPoint: {
            bus_voltage_v: 24,
            source_dispatched_w: (current + 2) * 24,
            load_bus_w: 48,
            battery_current_limit_a: 8,
            charge_enabled: true,
            active_source_ids: ['source'],
            control: {
              version: 'shared-charging-control.v1',
              assumption_id: 'fictional-exact-juniper-charge-point',
              bank_id: 'storage',
              coordination: 'battery_current_feedback',
              load_step_response: 'confirmed',
              bms_response: 'confirmed',
              intervals: [],
              sources: [
                {
                  source_id: 'source',
                  voltage_target_v: 24,
                  stage: 'bulk',
                  reverse_current_blocking: 'confirmed',
                },
              ],
            },
          },
        });
      const charge = {
        accepted: charging(8, [12, 12]),
        exceeded: charging(9, [12, 12]),
        memberVoltageUnresolved: charging(8, [12]),
        incompatibleMemberVoltage: charging(8, [10, 14]),
      };
      expect(series.verified.battery).toMatchObject({
        charge_current: { maximum_continuous_a: 8 },
        charging_voltage_range_v: { min: 11, max: 14 },
      });
      expect(charge.accepted, JSON.stringify(charge.accepted.unresolvedFacts)).toMatchObject({
        hardAcceptanceResolved: true,
        currentBalance: { battery_charge_a: 8 },
      });
      expect(charge.exceeded).toMatchObject({
        severity: 'FAIL',
        currentBalance: { battery_charge_a: 9 },
      });
      expect(charge.memberVoltageUnresolved.hardAcceptanceResolved).toBe(false);
      expect(charge.incompatibleMemberVoltage).toMatchObject({
        severity: 'FAIL',
        hardAcceptanceResolved: false,
      });
      captureEngineeringProof('ic1-pure-series-and-chemistry', {
        source: {
          series: series.review,
          native: native.review,
          ceiling: ceiling.review,
          prohibited: prohibited.review,
          parallel: parallel.review,
          withoutVoltage: withoutVoltage.review,
          contradictory: contradictory.review,
          withoutChemistry: withoutChemistry.review,
        },
        cases,
        staleVerdict,
        design,
        charge,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 120_000);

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
