import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { ComponentLibraryRecord } from '../../engineering-core/src/component-library.js';
import { designDcSystems } from '../../engineering-core/src/dc-system-design.js';
import { evaluateInstalledSystem } from '../../engineering-core/src/engineering-passport.js';
import { elevatedStartupReference } from '../../engineering-core/tests/fixtures/ac-design-products.js';
import { captureEngineeringProof } from '../../engineering-core/tests/fixtures/engineering-proof.js';
import { admitTestProduct, prepareHtmlProduct } from './fixtures/ordinary-product.js';

// Re-publish the needed properties of the fictional E5 control. The tests
// never copy its canonical battery into the source-backed result.
function batteryPublication(
  control: ComponentLibraryRecord,
  options: {
    repeat?: number;
    duration?: number;
    continuousCircuitOnly?: boolean;
    hardCeiling?: number;
    omitOperatingConditions?: boolean;
  } = {},
) {
  const port = control.battery_discharge_service!.port_id;
  const supply = `DC operating service supply at port ${port}`;
  const duty = 'Battery recurring discharge duty startup';
  const rows: [string, string][] = [
    ['Battery type', 'LiFePO4 battery'],
    ['Nominal voltage', '24 V'],
    ['Nominal capacity', `${control.battery!.nominal_capacity_ah} Ah`],
    ['Nominal energy', `${control.battery!.nominal_energy_wh} Wh`],
    ['Battery pure parallel assembly permission', 'Permitted with 1 to 2 identical units'],
    [`DC bidirectional power port ${port}`, '23 to 25 VDC'],
    [`Energy storage at DC port ${port}`, 'Stores and delivers DC energy'],
    [`DC bidirectional port ${port}: maximum operating current`, `${options.hardCeiling ?? 50} A`],
    [`${supply}: Service type`, 'Supplies the circuit'],
    [`${supply}: Operating voltage`, '23 to 25 VDC'],
    [`${supply}: Continuous current`, '30 A'],
    ['Battery discharge service: Port', port],
    ['Battery discharge service: Terminal voltage', '24 to 24.5 VDC'],
    ['Battery discharge service: BMS state', 'Requires reported discharge permission'],
    ['Battery discharge service: Continuous current', '30 A'],
    [`${duty}: Port`, port],
    [`${duty}: Operating envelope`, 'Same as continuous discharge service'],
    [`${duty}: Maximum current`, '45 A'],
    [`${duty}: Maximum duration`, `${options.duration ?? 2} s`],
  ];
  if (!options.omitOperatingConditions)
    rows.splice(
      rows.findIndex(([label]) => label === 'Battery discharge service: BMS state'),
      0,
      ['Battery discharge service: Cell temperature', '10 to 35 °C'],
      ['Battery discharge service: State of charge', '10 to 80 %'],
    );
  if (!options.continuousCircuitOnly)
    rows.push([
      `${supply}: Timed service`,
      'Repeating: 45 A for 2 s; minimum repeat interval 60 s',
    ]);
  if (options.repeat !== undefined)
    rows.push([`${duty}: Minimum repeat interval`, `${options.repeat} s`]);
  for (const { point_id, conductor } of control.physical_connection_model!.terminals) {
    const rating = control.connection_points!.find(
      ({ id }) => id === point_id,
    )!.termination_rating!;
    rows.push(
      [`Connection point ${point_id} on port ${port}`, 'Field conductor terminal'],
      [
        `Connection point ${point_id} tightening torque`,
        `${rating.torque_nm!.min} to ${rating.torque_nm!.max} N·m`,
      ],
      [`Terminal ${point_id}: conductor role`, conductor],
      [
        `Terminal ${point_id}: conductor area`,
        `${rating.area_mm2!.min} to ${rating.area_mm2!.max} mm²`,
      ],
      [`Terminal ${point_id}: conductor material`, rating.materials!.join(', ')],
      [`Terminal ${point_id}: insulation type`, rating.insulation_types!.join(', ')],
      [`Terminal ${point_id}: working DC voltage`, `${rating.working_voltage_v} VDC`],
      [`Terminal ${point_id}: continuous DC current`, `${rating.continuous_a} A`],
      [`Terminal ${point_id}: DC fault energy withstand`, `${rating.withstand_a2s} A²s`],
      [`Terminal ${point_id}: terminal mating family`, rating.mating_family!],
      [`Terminal ${point_id}: terminal rating temperature`, `${rating.rating_temperature_c} °C`],
      [`Terminal ${point_id}: maximum conductor temperature`, `${rating.maximum_temperature_c} °C`],
      [
        `Terminal ${point_id}: operating ambient temperature`,
        `${rating.ambient_c!.min} to ${rating.ambient_c!.max} °C`,
      ],
    );
  }
  for (const rating of control.integral_source_protection ?? []) {
    const prefix = `Integral source protection ${rating.port_id}`;
    rows.push(
      [`${prefix}: Working voltage`, `${rating.working_voltage_v} VDC`],
      [`${prefix}: Maximum fault current`, `${rating.maximum_fault_a} A`],
      [`${prefix}: Maximum clearing time`, `${rating.maximum_clearing_s} s`],
      [
        `${prefix}: Minimum protected conductor ampacity`,
        `${rating.protected_conductor_minimum_a} A`,
      ],
      [`${prefix}: Maximum DC time constant`, `${rating.dc_time_constant_max_ms} ms`],
    );
  }
  return rows;
}

it('binds admitted recurring battery service to the independently fitted AC startup', async () => {
  const project = elevatedStartupReference();
  const baseline = designDcSystems(project);
  const passport = baseline.candidates[0]?.scenarios?.find(
    ({ demand }) => !!demand.ac?.inverter_input_w,
  )?.recommendation.options[0]?.passport;
  if (!passport) throw Error('Expected an independently fitted AC startup control.');
  const control = passport.component_bindings.find(
    ({ record }) => record.battery_discharge_service,
  )!.record;
  const root = await mkdtemp(join(tmpdir(), 'expedition-ic1-ac-battery-'));
  try {
    const admit = async (options: Parameters<typeof batteryPublication>[1]) => {
      const prepared = await prepareHtmlProduct(
        'Alder 24',
        'AL-24',
        batteryPublication(control, options),
        'Fictional Alder Storage',
        'metadata',
        options?.omitOperatingConditions ? undefined : 'engineering-ingestion-contract.v8',
      );
      return admitTestProduct(prepared, await mkdtemp(join(root, 'edition-')), {
        approved_fields: Object.keys(prepared.bridge.candidate!.field_evidence),
        product_role: 'battery',
        category: 'battery',
      });
    };
    const ordinary = await admit({ repeat: 60 });
    const alternate = await admit({ repeat: 120 });
    const continuousCircuit = await admit({ repeat: 60, continuousCircuitOnly: true });
    const hardCeiling = await admit({ repeat: 60, hardCeiling: 30 });
    const durationLimit = await admit({ repeat: 60, duration: 1 });
    const noRecurrence = await admit({});
    const input = JSON.parse(
      JSON.stringify(passport.input, (_key, value) =>
        value === control.id ? ordinary.verified.id : value,
      ),
    ) as typeof passport.input;
    const topology = input.architecture.power_topology;
    const ac = topology.ac_system!;
    const assembly = topology.storage_assembly!;
    const load = ac.requirements.loads.find(({ id }) => id === ac.point.startup_load_id)!;
    if (load.startup?.kind !== 'event') throw Error('Expected exact project startup duty.');
    const event = load.startup;
    const observations = assembly.strings
      .flatMap(({ members }) => members)
      .map((member) => ({
        assumption_id: event.dc_supply!.assumption_id,
        bank_binding_id: assembly.bank_binding_id,
        instance_id: member.instance_id,
        port_id: member.port_id,
        load_id: load.id,
        duration_s: event.duration_s,
        minimum_repeat_interval_s: event.minimum_repeat_interval_s!,
        source: ac.point.source,
        permission: 'confirmed' as 'confirmed' | 'inhibited',
      }));
    const run = (
      reported: NonNullable<
        typeof ac.startup_storage
      >['member_discharge_observations'] = observations,
      record = ordinary.verified,
      fittedTopology = topology,
    ) =>
      evaluateInstalledSystem(
        {
          ...input,
          architecture: {
            ...input.architecture,
            power_topology: {
              ...fittedTopology,
              ac_system: {
                ...fittedTopology.ac_system!,
                startup_storage: {
                  ...fittedTopology.ac_system!.startup_storage!,
                  member_discharge_observations: reported,
                },
              },
            },
          },
        },
        passport.component_bindings.map(({ record: prior }) =>
          prior.id === control.id ? record : prior,
        ),
      );
    const members = (fit: ReturnType<typeof run>) =>
      fit.decisions.filter(({ id }) => id.startsWith('installed-ac:startup-dc.member.'));
    const positive = run();
    const startup = positive.decisions.filter(({ id }) =>
      id.startsWith('installed-ac:startup-dc.'),
    );
    expect(startup.filter(({ status }) => status !== 'satisfied')).toEqual([]);
    expect(startup.map(({ id }) => id)).toEqual(
      expect.arrayContaining([
        'installed-ac:startup-dc.basis',
        'installed-ac:startup-dc.duty',
        'installed-ac:startup-dc.reserve',
        'installed-ac:startup-dc.receiving-voltage',
        'installed-ac:startup-dc.string.storage.string-1',
      ]),
    );
    expect(
      positive.decisions.find(({ id }) => id === 'installed-ac:service-event.service-tool')?.status,
    ).toBe('satisfied');
    const nominal = positive.calculations.find(({ id }) => id.startsWith('bank:'));
    expect(nominal?.output).toMatchObject({
      nominal_voltage_v: 24,
      nominal_energy_wh: 2 * control.battery!.nominal_energy_wh!,
    });
    const produced = designDcSystems({
      ...project,
      storage: {
        ...project.storage,
        operation: {
          ...project.storage.operation!,
          bms_discharge_permission: 'confirmed',
          member_discharge_observations: observations,
        },
      },
      fixed_equipment: project.fixed_equipment.map((row) =>
        row.component_id === control.id ? { ...row, component_id: ordinary.verified.id } : row,
      ),
      catalog: project.catalog.map((record) =>
        record.id === control.id ? ordinary.verified : record,
      ),
    });
    const reproduced = produced.candidates[0]?.scenarios?.find(
      ({ demand }) => !!demand.ac?.inverter_input_w,
    )?.recommendation.options[0]?.passport;
    expect(
      reproduced?.decisions
        .filter(({ id }) => id.startsWith('installed-ac:startup-dc.'))
        .map(({ id, status }) => [id, status]),
      JSON.stringify(produced.candidates.map(({ status, issue }) => ({ status, issue }))),
    ).toEqual(startup.map(({ id }) => [id, 'satisfied']));
    expect(
      members(positive).map(({ status }) => status),
      JSON.stringify(members(positive)),
    ).toEqual(['satisfied', 'satisfied']);
    const missing = run([]);
    const inhibited = run(observations.map((row) => ({ ...row, permission: 'inhibited' })));
    const wrongPort = run(observations.map((row) => ({ ...row, port_id: 'other-port' })));
    const wrongBank = run(observations.map((row) => ({ ...row, bank_binding_id: 'other-bank' })));
    const wrongMember = run(
      observations.map((row) => ({ ...row, instance_id: row.instance_id + '.other' })),
    );
    const wrongSource = run(observations.map((row) => ({ ...row, source: 'shore' })));
    const wrongEvent = run(observations.map((row) => ({ ...row, duration_s: row.duration_s + 1 })));
    const wrongLoad = run(observations.map((row) => ({ ...row, load_id: 'other-load' })));
    const conflicting = run([...observations, { ...observations[0]!, permission: 'inhibited' }]);
    const unknownMatching = run(observations, ordinary.verified, {
      ...topology,
      storage_assembly: { ...assembly, matching: 'unestablished' },
    });
    const stale = run(observations, ordinary.unverified);
    const unavailable = run(observations, ordinary.verified, {
      ...topology,
      storage_assembly: {
        ...assembly,
        point: { ...assembly.point, active_string_ids: [assembly.strings[0]!.id] },
      },
    });
    const { current_sharing: _, ...unbounded } = event.dc_supply!;
    const noShare = run(observations, ordinary.verified, {
      ...topology,
      ac_system: {
        ...ac,
        requirements: {
          ...ac.requirements,
          loads: ac.requirements.loads.map((row) =>
            row.id === load.id ? { ...row, startup: { ...event, dc_supply: unbounded } } : row,
          ),
        },
      },
    });
    const changed = run(observations, alternate.verified);
    const tooLong = run(observations, durationLimit.verified);
    const intervalUnknown = run(observations, noRecurrence.verified);
    const circuitTimedUnknown = run(observations, continuousCircuit.verified);
    const portCeilingExceeded = run(observations, hardCeiling.verified);
    const unconditioned = await admit({ repeat: 60, omitOperatingConditions: true });
    const { cell_temperature_c: omittedTemperature, ...inventory } = ac.startup_storage!;
    expect(omittedTemperature).toBeDefined();
    const noTemperature = { ...topology, ac_system: { ...ac, startup_storage: inventory } };
    const noPublishedConditions = run(observations, unconditioned.verified, noTemperature);
    const noPermissionWithoutConditions = run([], unconditioned.verified, noTemperature);
    expect(members(noPublishedConditions).map(({ status }) => status)).toEqual([
      'satisfied',
      'satisfied',
    ]);
    expect(members(noPermissionWithoutConditions).map(({ status }) => status)).toEqual([
      'unresolved',
      'unresolved',
    ]);
    expect(noPublishedConditions.result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'published_rating_conditions_unstated' }),
      ]),
    );
    for (const fit of [
      missing,
      wrongPort,
      wrongBank,
      wrongMember,
      wrongSource,
      wrongEvent,
      wrongLoad,
      stale,
      intervalUnknown,
      circuitTimedUnknown,
    ]) {
      expect(members(fit).map(({ status }) => status)).toEqual(['unresolved', 'unresolved']);
    }
    expect(members(conflicting).map(({ status }) => status)).toEqual(['unresolved', 'satisfied']);
    expect(
      unknownMatching.decisions.find(
        ({ id }) => id === 'storage-layout:' + assembly.bank_binding_id,
      )?.status,
    ).toBe('unresolved');
    expect(
      unavailable.decisions.find(({ id }) => id === 'installed-ac:startup-dc.duty')?.status,
    ).toBe('blocked');
    expect(noShare.decisions.find(({ id }) => id === 'installed-ac:startup-dc.duty')?.status).toBe(
      'unresolved',
    );
    for (const fit of [inhibited, changed, tooLong, portCeilingExceeded]) {
      expect(members(fit).map(({ status }) => status)).toEqual(['blocked', 'blocked']);
    }
    const receipt = (fit: ReturnType<typeof run>) => {
      const scoped = fit.input.architecture.power_topology;
      return {
        passport_digest: fit.passport_digest,
        input_digest: fit.input_digest,
        result: fit.result.status,
        battery_snapshot:
          fit.component_bindings.find(({ component_id }) => component_id === ordinary.verified.id)
            ?.record_digest ?? null,
        project: {
          observations: scoped.ac_system?.startup_storage?.member_discharge_observations,
          loads: scoped.ac_system?.requirements.loads,
          storage_point: scoped.storage_assembly?.point,
          matching: scoped.storage_assembly?.matching,
        },
        decisions: fit.decisions.filter(
          ({ id }) =>
            id.startsWith('installed-ac:startup-dc.') ||
            id.startsWith('installed-ac:service-event.') ||
            id.startsWith('storage-') ||
            id === 'bank:storage',
        ),
        calculations: fit.calculations.filter(
          ({ id }) => id === 'bank:storage' || id === 'installed-ac:startup-inverter-power',
        ),
      };
    };
    // Repeated fitted Passports include their complete requests, fitted
    // catalogs and earlier decisions. Store the common request and catalog
    // once, then retain the changed premises, evidence and exact output digests.
    captureEngineeringProof('ic1-fitted-ac-startup', {
      source: ordinary.review,
      alternate: alternate.review,
      continuousCircuit: continuousCircuit.review,
      durationLimit: durationLimit.review,
      hardCeiling: hardCeiling.review,
      noRecurrence: noRecurrence.review,
      project: { input: positive.input, catalog: positive.component_bindings },
      alternate_records: {
        stale: ordinary.unverified,
        changed: alternate.verified,
        tooLong: durationLimit.verified,
        intervalUnknown: noRecurrence.verified,
        circuitTimedUnknown: continuousCircuit.verified,
        portCeilingExceeded: hardCeiling.verified,
      },
      production_design: {
        input: produced.input,
        result_digest: produced.result_digest,
        startup: receipt(reproduced!),
      },
      outcomes: Object.fromEntries(
        Object.entries({
          positive,
          missing,
          inhibited,
          wrongPort,
          wrongBank,
          wrongMember,
          wrongSource,
          wrongEvent,
          wrongLoad,
          conflicting,
          unknownMatching,
          unavailable,
          noShare,
          stale,
          changed,
          tooLong,
          intervalUnknown,
          circuitTimedUnknown,
          portCeilingExceeded,
        }).map(([name, fit]) => [name, receipt(fit)]),
      ),
    });
    captureEngineeringProof('engineering-first-unconditioned-startup', {
      review: unconditioned.review,
      project: {
        input: noPublishedConditions.input,
        catalog: noPublishedConditions.component_bindings,
      },
      outcomes: [receipt(noPublishedConditions), receipt(noPermissionWithoutConditions)],
    });
  } finally {
    await rm(root, { recursive: true });
  }
  // Two independent public designs and the fitted counterexamples run under
  // full-suite worker contention. Use the ordinary lifecycle suite's budget.
}, 240_000);
