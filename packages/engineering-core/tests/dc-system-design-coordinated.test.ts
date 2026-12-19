import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { proposeDcDispatch, type DcSourceEquipment } from '../src/dc-system-design-operating.js';
import { planDcStorageAssembly, storageAssemblyDuty } from '../src/dc-system-design-storage.js';
import {
  designBank,
  designBidirectionalConverter,
  designExternalDcSource,
  designHighDutyRequirements,
  designRequirements,
  designStorageRail,
  designStringProtector,
} from './fixtures/dc-design-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

function coordinatedRequirements(): DcDesignInput {
  const base = designRequirements();
  const { fault, combined_fault_basis_id: assumption_id, ...installation } = base.installation;
  const atVoltage = (volts: number, max = 40) => ({
    ...fault!,
    prospective_a: { min: 35, max },
    working_voltage_v: { min: volts, max: volts },
    assumption_id: assumption_id!,
  });
  const source = {
    ...base.source,
    regulation: {
      voltage_target_v: 24,
      stage: 'bulk' as const,
      reverse_current_blocking: 'confirmed' as const,
    },
    input_fault: atVoltage(12),
    output_fault: atVoltage(24),
  };
  return {
    ...base,
    schema_version: 'dc-system-design.v2',
    source,
    additional_sources: [{ ...source, id: 'auxiliary', output_fault: atVoltage(24, 37) }],
    operating_cases: [
      {
        ...base.operating_cases[0]!,
        source_available_w: 100,
        additional_source_available_w: { auxiliary: 100 },
        changes: [
          { offset_h: 0.5, active_load_ids: ['light'], requested_charge_a: 1 },
          {
            offset_h: 0.75,
            source_available_w: 0,
            additional_source_available_w: { auxiliary: 0 },
          },
        ],
      },
      { ...base.operating_cases[1]!, additional_source_available_w: { auxiliary: 0 } },
    ],
    installation: {
      ...installation,
      storage_fault: atVoltage(24),
      combined_house_fault: atVoltage(24, 43),
      converter_faults: [{ load_id: 'light', output: atVoltage(12) }],
    },
  };
}

describe('coordinated requirements-driven DC design', () => {
  it('qualifies 70 A, 50 A and 20 A through a generated parallel bank and two installed sources', () => {
    const result = designDcSystems(designHighDutyRequirements());
    const system = result.candidates[0]!;
    const steps = system.scenarios;
    expect(steps, system.issue).toHaveLength(3);
    expect(system.storage_assembly).toMatchObject({
      series_count: 1,
      parallel_count: 2,
      nominal_energy_wh: 2400,
    });
    expect(steps?.map((scenario) => scenario.charging.source_output_a)).toEqual([70, 50, 20]);
    expect(
      steps?.map((scenario) =>
        scenario.demand.source_dispatch?.map((row) => row.delivered_output_w),
      ),
    ).toEqual([
      [960, 720],
      [960, 240],
      [480, 0],
    ]);
    expect(
      steps?.map((scenario) => scenario.storage_member_duty?.maximum_member_current_a),
    ).toEqual([26, 13, 13]);
    expect(system.energy).toMatchObject({
      complete: true,
      ending_wh: 1128,
      generation_bus_wh: 1260,
      demand_bus_wh: 540,
      delivered_wh: 540,
      storage_loss_wh: 72,
      unserved_wh: 0,
    });
    const sourceLossWh = steps!.reduce(
      (total, scenario) =>
        total +
        scenario.demand.hours *
          scenario.demand.source_dispatch!.reduce((loss, row) => loss + row.conversion_loss_w, 0),
      0,
    );
    expect(sourceLossWh).toBeCloseTo(770 / 3, 10);
    expect(parseDcDesign(JSON.stringify(result)).result_digest).toEqual(result.result_digest);
    expect(new Set(steps?.map((scenario) => scenario.physical_configuration_digest)).size).toBe(1);
    expect(
      system.status,
      JSON.stringify({
        energy:
          system.energy && 'curtailed_wh' in system.energy ? system.energy.curtailed_wh : null,
        cases: steps?.map((scenario) => ({
          physical: scenario.physical_status,
          dispatch: scenario.dispatch_status,
          short: scenario.shortfall,
          charging: scenario.charging.checks.filter((check) => check.status !== 'satisfied'),
          unknownWire: scenario.proposed
            .filter((wire) => wire.adequate !== true)
            .map((wire) => wire.wire.id),
          attachment: scenario.attachment_decisions
            .filter((row) => row.status !== 'satisfied')
            .map((row) => row.binding_id),
          held: scenario.recommendation.options[0]?.passport.decisions
            .filter((row) => row.status !== 'satisfied' && row.code !== 'project_default_missing')
            .map(({ id, status }) => ({ id, status })),
        })),
      }),
    ).toBe('satisfied');
  });

  it('blocks a remaining member overload and a one-way breaker in a reversible storage string', () => {
    const base = designHighDutyRequirements();
    const wrong = base.catalog.find((row) => row.switching)!;
    const { engineering_verification_history: _, ...rest } = wrong;
    const spec = wrong.circuit_protection!;
    if (spec.kind !== 'breaker') throw Error('Expected the selected fictional string breaker');
    const oneWay = verifySyntheticRecord({
      ...rest,
      circuit_protection: {
        ...spec,
        applications: spec.applications.map((rating) => ({
          ...rating,
          breaker: { ...rating.breaker!, direction: 'line_to_load' as const },
        })),
      },
    });
    const { changes: _events, ...first } = base.operating_cases[0]!;
    const candidate = designDcSystems({
      ...base,
      operating_cases: [
        { ...first, hours: 0.125, unavailable_strings: [2], isolated_strings: [2] },
      ],
      catalog: base.catalog
        .filter(
          (row) =>
            row.id !== wrong.id &&
            !(
              row.circuit_protection?.kind === 'breaker' &&
              row.ports?.some((port) => port.voltage_v === 24)
            ),
        )
        .concat(oneWay),
    }).candidates[0]!;
    const point = candidate.scenarios?.[0];
    expect(point?.storage_member_duty).toMatchObject({ maximum_member_current_a: 40 });
    expect(candidate.energy?.steps[0]).toMatchObject({ accessible_capacity_wh: 1200 });
    const proof = point?.recommendation.options[0]?.passport;
    expect(
      proof?.decisions.find((d) => d.id === 'storage-member:storage.string-1.unit-1')?.status,
    ).toBe('blocked');
    expect(proof?.decisions.find((d) => d.id === 'storage-string:storage.string-1')).toMatchObject({
      status: 'blocked',
      inputs: { protection: 'blocked' },
    });
  });

  it('retains actual delivered and unserved energy through design when the battery discharge branch is disabled', () => {
    const base = coordinatedRequirements();
    const result = designDcSystems({
      ...base,
      schema_version: 'dc-system-design.v3',
      max_design_attempts: 1,
      loads: [base.loads[0]!],
      installation: { ...base.installation, converter_faults: [] },
      storage: {
        ...base.storage,
        operation: { ...base.storage.operation!, discharge_enabled: false },
      },
      operating_cases: [
        {
          id: 'disabled',
          hours: 1,
          active_load_ids: ['ventilation'],
          source_available_w: 30,
          additional_source_available_w: { auxiliary: 0 },
          requested_charge_a: 0,
        },
      ],
    });
    const system = result.candidates[0]!;
    expect(system.energy).toMatchObject({
      complete: true,
      demand_bus_wh: 48,
      delivered_wh: 24,
      unserved_wh: 24,
      initial_wh: 288,
      ending_wh: 288,
      storage_loss_wh: 0,
    });
    expect(system.energy?.steps[0]?.battery_delta_wh).toBe(0);
    const scenario = system.scenarios?.[0];
    expect(scenario?.demand.battery_current_a).toBe(0);
    expect(scenario?.physical_status).toBe('blocked');
    const balance = scenario?.recommendation.options[0]?.passport.decisions.find(
      (row) => row.id === 'operating-bank-balance:storage',
    );
    expect(balance).toMatchObject({
      status: 'blocked',
      inputs: {
        requested_load_w: 48,
        delivered_load_w: 24,
        unserved_load_w: 24,
        declared_battery_w: 0,
        balance_residual_w: 0,
        discharge_enabled: false,
      },
    });
    const reserve = designDcSystems({
      ...result.input,
      storage: {
        ...result.input.storage,
        initial_soc: result.input.storage.minimum_soc,
        operation: { ...result.input.storage.operation!, discharge_enabled: true },
      },
    }).candidates[0]!;
    expect(reserve.energy).toMatchObject({
      complete: true,
      first_reserve_h: 0,
      delivered_wh: 24,
      unserved_wh: 24,
    });
    expect(reserve.scenarios?.[0]?.demand.battery_current_a).toBe(0);

    const satisfied = designDcSystems({
      ...result.input,
      storage: {
        ...result.input.storage,
        initial_soc: 0.75,
        operation: { ...result.input.storage.operation!, discharge_enabled: true },
      },
      operating_cases: [
        {
          ...result.input.operating_cases[0]!,
          source_available_w: 120,
          requested_charge_a: 2,
          changes: [
            { offset_h: 0.25, charge_enabled: false },
            { offset_h: 0.5, charge_enabled: true },
          ],
        },
      ],
    }).candidates[0]!;
    expect(satisfied.energy).toMatchObject({
      complete: true,
      ending_wh: 384,
      demand_bus_wh: 48,
      unserved_wh: 0,
    });
    expect(satisfied.scenarios?.map((scenario) => scenario.charging.battery_charge_a)).toEqual([
      2, 0, 2, 0,
    ]);
    expect(satisfied.status).toBe('satisfied');
  });

  it('fits, protects and operates a published series-parallel bank with one explicitly opened string', () => {
    const base = coordinatedRequirements();
    const { engineering_verification_history: _, ...record } = designBank(12);
    const battery = verifySyntheticRecord({
      ...record,
      product_role: 'battery' as const,
      conditional_engineering: {
        kind: 'battery_bank' as const,
        source_ref_id: 'fictional.specification',
        model: record.model!,
        locator: 'Fictional tested assembly chapter',
        dc_class_v: 12,
        continuous_discharge_a: 30,
        peak_discharge_a: 60,
        peak_duration_s: 5,
        recommended_charge_a: 30,
        max_series: 2,
        max_parallel: 2,
        combined_supported: true,
        observations: ['Exact matching and separately protected strings.'],
      },
    });
    const { changes: _changes, ...first } = base.operating_cases[0]!;
    const storageFault = base.installation.storage_fault!;
    const system = designDcSystems({
      ...base,
      schema_version: 'dc-system-design.v3',
      max_design_attempts: 1,
      operating_cases: [
        { ...first, hours: 0.5 },
        {
          ...first,
          id: 'isolated',
          hours: 0.25,
          requested_charge_a: 0,
          active_load_ids: ['light'],
          source_available_w: 0,
          additional_source_available_w: { auxiliary: 0 },
          unavailable_strings: [2],
          isolated_strings: [2],
        },
      ],
      storage: {
        ...base.storage,
        initial_soc: 0.75,
        minimum_nominal_energy_wh: 700,
        assembly: {
          assumption_id: base.installation.assumption_id,
          maximum_units: 4,
          matching: 'required',
          member_fault: { ...storageFault, working_voltage_v: { min: 12, max: 12 } },
          string_fault: storageFault,
          routing: {
            end_lead_length_m: 0.25,
            series_link_length_m: 0.15,
            maximum_string_drop_v: 0.2,
          },
          sharing: [
            {
              available_strings: 2,
              maximum_charge_fraction: 0.65,
              maximum_discharge_fraction: 0.6,
            },
          ],
        },
      },
      catalog: [
        ...base.catalog.filter((row) => !row.battery),
        battery,
        designStorageRail(24, 60),
        designStringProtector(24, 10),
      ],
    }).candidates[0]!;
    expect(
      system.storage_assembly,
      JSON.stringify({
        issue: system.issue,
        energy: system.energy,
        choices: system.selection?.roles
          .find((row) => row.role.id === 'storage')
          ?.candidates.filter((row) => row.component_id === battery.id)
          .map(({ assembly, status, reasons, bindings }) => ({
            assembly,
            status,
            reasons,
            gates: bindings.map(({ gates, assembly_gates }) => ({
              gates: gates.map(({ constraint, truth, reason }) => [constraint.kind, truth, reason]),
              assembly_gates,
            })),
          })),
      }),
    ).toMatchObject({ series_count: 2, parallel_count: 2, nominal_energy_wh: 960 });
    const parked = system.scenarios?.at(-1);
    const decisions = parked?.recommendation.options[0]?.passport.decisions;
    const details = JSON.stringify(
      decisions
        ?.filter((row) => row.status !== 'satisfied' && row.code !== 'project_default_missing')
        .map(({ id, status }) => ({ id, status })),
    );
    expect(
      decisions?.find((row) => row.id === 'storage-string:storage.string-2'),
      details,
    ).toMatchObject({
      status: 'satisfied',
      inputs: { active: false, open: true, isolation: 'satisfied' },
    });
    expect(parked?.storage_member_duty).toMatchObject({
      maximum_member_current_a: 1.25,
      status: 'satisfied',
    });
    expect(system.energy?.steps.at(-1)).toMatchObject({
      accessible_capacity_wh: 480,
      excluded_storage_wh: 480,
    });
    expect(system.status, details).toBe('satisfied');
    const passport = parked!.recommendation.options[0]!.passport;
    const records = passport.component_bindings.map((binding) => binding.record);
    const topology = passport.input.architecture.power_topology;
    const storage = topology.storage_assembly!;
    const reprove = (storage_assembly: typeof storage) =>
      evaluateInstalledSystem(
        {
          ...passport.input,
          architecture: {
            ...passport.input.architecture,
            power_topology: { ...topology, storage_assembly },
          },
        },
        records,
      );
    const unconfirmed = reprove({ ...storage, point: { ...storage.point, open_string_ids: [] } });
    expect(
      unconfirmed.decisions.find((row) => row.id === 'storage-string:storage.string-2')?.status,
    ).toBe('unresolved');
    const [string, ...peers] = storage.strings;
    const [firstWire, ...wires] = string!.wires;
    const wrongTerminal = reprove({
      ...storage,
      strings: [
        {
          ...string!,
          wires: [
            {
              ...firstWire!,
              from: {
                ...firstWire!.from,
                point_id: string!.wires[1]!.from.point_id!,
              },
            },
            ...wires,
          ],
        },
        ...peers,
      ],
    });
    expect(
      wrongTerminal.decisions.find((row) => row.id === 'storage-wire:' + firstWire!.id)?.status,
    ).toBe('blocked');
  });

  it('fits and evaluates a physical series bank through the installed recommendation', () => {
    const base = coordinatedRequirements();
    const { engineering_verification_history: _, ...record } = designBank(12);
    const battery = verifySyntheticRecord({
      ...record,
      battery: {
        ...record.battery!,
        allowed_series_count: { min: 1, max: 2 },
        allowed_parallel_count: { min: 1, max: 1 },
      },
    });
    const { changes: _events, ...first } = base.operating_cases[0]!;
    const mainFault = base.installation.storage_fault!;
    const result = designDcSystems({
      ...base,
      schema_version: 'dc-system-design.v3',
      max_design_attempts: 1,
      operating_cases: [first],
      storage: {
        ...base.storage,
        assembly: {
          assumption_id: base.installation.assumption_id,
          maximum_units: 2,
          matching: 'required',
          member_fault: { ...mainFault, working_voltage_v: { min: 12, max: 12 } },
          string_fault: mainFault,
          routing: {
            end_lead_length_m: 0.25,
            series_link_length_m: 0.15,
            maximum_string_drop_v: 0.1,
          },
        },
      },
      catalog: [
        ...base.catalog.filter((row) => !row.battery),
        battery,
        designStorageRail(24, 60),
        designStringProtector(24, 10),
      ],
    });
    const candidate = result.candidates[0]!;
    const passport = candidate.scenarios?.[0]?.recommendation.options[0]?.passport;
    const proof = passport?.input.architecture.power_topology.storage_assembly;
    expect(proof?.strings.map((row) => [row.members.length, row.wires.length])).toEqual([[2, 4]]);
    expect(
      passport?.decisions.find((row) => row.id === 'storage-string:storage.string-1')?.status,
    ).toBe('satisfied');
    expect(
      candidate.status,
      JSON.stringify(
        passport?.decisions
          .filter((row) => row.status !== 'satisfied' && row.code !== 'project_default_missing')
          .map(({ id, status, inputs }) => ({ id, status, inputs })),
      ),
    ).toBe('satisfied');
  });

  // Each route is evaluated first on the independent reference and then on
  // the ordinary admitted equipment within the same two operating states.
  it('selects one reversible converter and sizes its shared wires from separately rated paths', async () => {
    const base = coordinatedRequirements();
    const bidirectional = designBidirectionalConverter();
    const generator = designExternalDcSource(12, 20, 'reverse-test-source');
    const { changes: _events, ...first } = base.operating_cases[0]!;
    const requirements: DcDesignInput = {
      ...base,
      schema_version: 'dc-system-design.v3',
      max_design_attempts: 1,
      loads: [
        ...base.loads,
        {
          id: 'remote-radio',
          voltage_v: 12,
          running_power_w: 24,
          branch_length_m: 1,
          requires_isolation: true,
        },
      ],
      source: {
        ...base.source,
        component_id: generator.id,
        requires_isolation: true,
        reversible: {
          load_id: 'remote-radio',
          assumption_id: base.installation.assumption_id,
          reverse_fault: base.source.input_fault!,
          combined_fault: base.source.input_fault!,
          source_separation: 'confirmed',
        },
      },
      fixed_equipment: [
        { role: 'charging', component_id: bidirectional.id },
        {
          role: 'charging',
          source_id: 'auxiliary',
          component_id: base.catalog.find((row) =>
            row.engineering_profile?.functional_model?.functions.some(
              (fn) => fn.kind === 'charge_controller',
            ),
          )!.id,
        },
      ],
      catalog: [...base.catalog, bidirectional, generator],
      operating_cases: [
        first,
        {
          ...first,
          id: 'reverse',
          active_load_ids: ['remote-radio'],
          source_available_w: 0,
          additional_source_available_w: { auxiliary: 0 },
          requested_charge_a: 0,
        },
      ],
    };
    const result = designDcSystems(requirements);
    const candidate = result.candidates[0]!;
    const passports = candidate.scenarios?.map(
      (point) => point.recommendation.options[0]!.passport,
    );
    expect(passports, candidate.issue).toHaveLength(2);
    expect(
      passports?.[1]?.calculations.find((row) =>
        row.id.startsWith('conversion:supply.remote-radio:'),
      )?.output,
    ).toMatchObject({ inputPowerW: 32, currentA: 32 / 24 });
    expect(candidate.physical_circuits?.filter((row) => row.directions.length === 2)).toHaveLength(
      3,
    );
    expect(new Set(candidate.scenarios?.map((row) => row.physical_configuration_digest)).size).toBe(
      1,
    );
    expect(
      candidate.status,
      JSON.stringify(
        passports?.map((passport) =>
          passport.decisions
            .filter((row) => row.status !== 'satisfied' && row.code !== 'project_default_missing')
            .map(({ id, status, inputs }) => ({
              id,
              status,
              inputs:
                id === 'inherited:architecture' ||
                id.startsWith('installed-zone:') ||
                id.startsWith('source-protection:')
                  ? inputs
                  : null,
            })),
        ),
      ),
    ).toBe('satisfied');
    const publication: [string, string][] = [
      ['DC bidirectional port remote', '11 to 13 VDC'],
      ['DC bidirectional port house', '23 to 25 VDC'],
      ['DC charging path forward', 'From remote to house; isolated'],
      ['DC conversion path reverse', 'From house to remote; isolated'],
    ];
    for (const [prefix, fields] of [
      [
        'DC charging path forward: ',
        [
          ['Mode', 'Charge'],
          ['Input voltage range', '11 to 13 VDC'],
          ['Output voltage range', '23 to 25 VDC'],
          ['Maximum input current', '20 A'],
          ['Maximum input power', '240 W'],
          ['Maximum output current', '12 A'],
          ['Maximum output power at ambient', '192 W at 0 to 40 °C'],
          ['Fixed efficiency', '80%'],
        ],
      ],
      [
        'DC conversion path reverse: ',
        [
          ['Mode', 'Supply'],
          ['Input voltage range', '23 to 25 VDC'],
          ['Output voltage range', '11 to 13 VDC'],
          ['Maximum input current', '8 A'],
          ['Maximum input power', '120 W'],
          ['Maximum output current', '8 A'],
          ['Maximum output power at ambient', '80 W at 0 to 40 °C'],
          ['Fixed efficiency', '75%'],
        ],
      ],
    ] as const)
      for (const [field, value] of fields) publication.push([prefix + field, value]);
    for (const [id, voltage] of [
      ['remote', '11 to 13 VDC'],
      ['house', '23 to 25 VDC'],
    ] as const) {
      publication.push(
        [`DC bidirectional port ${id}: maximum operating current`, '20 A'],
        [`DC bidirectional port ${id}: maximum operating power`, '240 W'],
        [`DC operating service supply at port ${id}: service type`, 'Supplies the circuit'],
        [`DC operating service supply at port ${id}: operating voltage`, voltage],
        [`DC operating service supply at port ${id}: continuous current`, '20 A'],
        [`DC operating service acceptance at port ${id}: service type`, 'Draws from the circuit'],
        [`DC operating service acceptance at port ${id}: operating voltage`, voltage],
        [`DC operating service acceptance at port ${id}: maximum receiving current`, '20 A'],
        [`Integral source protection ${id}: Working voltage`, '60 VDC'],
        [`Integral source protection ${id}: Maximum fault current`, '45 A'],
        [`Integral source protection ${id}: Maximum clearing time`, '0.01 s'],
        [`Integral source protection ${id}: Minimum protected conductor ampacity`, '10 A'],
        [`Integral source protection ${id}: Maximum DC time constant`, '2 ms'],
      );
      for (const pole of ['positive', 'negative']) {
        const rail = id + '.' + pole;
        publication.push(
          [
            `Conductive relationship ${rail}.rail`,
            `Connection points ${rail}, ${rail}.1, ${rail}.2`,
          ],
          [`Conductive relationship ${rail}.rail: maximum DC voltage`, '60 VDC'],
          [`Conductive relationship ${rail}.rail: continuous DC current`, '40 A'],
        );
        for (const suffix of ['', '.1', '.2']) {
          const point = id + '.' + pole + suffix;
          publication.push(
            [`Connection point ${point} on port ${id}`, 'Field conductor terminal'],
            [`Terminal ${point}: conductor role`, pole],
            [`Terminal ${point}: conductor material`, 'Copper'],
            [`Terminal ${point}: conductor area`, '1 to 10 mm²'],
            [`Terminal ${point}: insulation type`, 'fictional jacket'],
            [`Connection point ${point} tightening torque`, '1 to 2 N·m'],
            [`Terminal ${point}: terminal rating temperature`, '75 °C'],
            [`Terminal ${point}: maximum conductor temperature`, '90 °C'],
            [`Terminal ${point}: terminal mating family`, 'fictional compression terminal'],
            [`Terminal ${point}: working DC voltage`, '60 VDC'],
            [`Terminal ${point}: DC fault energy withstand`, '100 A²s'],
            [`Terminal ${point}: continuous DC current at ambient`, '40 A at 0 to 40 °C'],
          );
        }
      }
    }
    const root = await mkdtemp(join(tmpdir(), 'ordinary-reversible-vehicle-'));
    try {
      const ordinary = await admitTestProduct(
        await prepareHtmlProduct(
          'Kestrel Two Circuit Converter',
          'KTC-20',
          publication,
          'Fictional Kestrel Systems',
        ),
        root,
        {
          approved_fields: [
            'ports',
            'power_paths',
            'capabilities',
            'connection_points',
            'physical_connection_model',
            'conductive_relationships',
            'integral_source_protection',
          ],
          category: 'other',
          product_role: 'dc_dc_converter',
        },
      );
      expect(ordinary.verified.capabilities).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'forward', type: 'charging' }),
          expect.objectContaining({ id: 'reverse', type: 'dc_to_dc_conversion' }),
        ]),
      );
      const ordinaryResult = designDcSystems({
        ...requirements,
        catalog: requirements.catalog.map((record) =>
          record.id === bidirectional.id ? ordinary.verified : record,
        ),
        fixed_equipment: [
          ...requirements.fixed_equipment.map((fixed) =>
            fixed.component_id === bidirectional.id
              ? { ...fixed, component_id: ordinary.verified.id }
              : fixed,
          ),
          {
            role: 'conversion',
            load_id: 'light',
            component_id: 'fixture.aster.dc_to_dc_conversion-24-12',
          },
        ],
      });
      const fitted = ordinaryResult.candidates[0]!;
      const ordinaryPassports = fitted.scenarios?.map(
        (scenario) => scenario.recommendation.options[0]!.passport,
      );
      expect(ordinaryPassports, fitted.issue).toHaveLength(2);
      expect(
        fitted.status,
        JSON.stringify({
          issue: fitted.issue,
          scenarios: fitted.scenarios?.map(
            ({ dispatch_status, charging, physical_status, demand }) => ({
              dispatch_status,
              charging,
              physical_status,
              source_dispatch: demand.source_dispatch,
            }),
          ),
          outstanding: ordinaryPassports?.flatMap(({ decisions }) =>
            decisions
              .filter(
                ({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing',
              )
              .map(({ id, status }) => [id, status]),
          ),
        }),
      ).toBe('satisfied');
      const scoped = ordinaryPassports!.map(({ decisions }) =>
        decisions.find(
          ({ id, code, status }) =>
            (id.startsWith('directional-dc:charge.vehicle:') ||
              id.startsWith('directional-dc:supply.remote-radio:')) &&
            code === 'independent_directional_dc_conversion' &&
            status === 'satisfied',
        ),
      );
      expect(scoped.every(Boolean)).toBe(true);
      const supply = ordinaryPassports![1]!;
      const revise = (ambient: number | undefined, record = ordinary.verified) => {
        const input = structuredClone(supply.input);
        const topology = input.architecture.power_topology;
        return evaluateInstalledSystem(
          {
            ...input,
            architecture: {
              ...input.architecture,
              power_topology: {
                ...topology,
                directional_dc_conversion: topology.directional_dc_conversion?.map((point) => {
                  if (!point.enabled || point.mode !== 'supply') return point;
                  const { ambient_c: _, ambient_assumption_id: _assumption, ...rest } = point;
                  return ambient === undefined
                    ? rest
                    : {
                        ...rest,
                        ambient_c: ambient,
                        ambient_assumption_id: base.installation.assumption_id,
                      };
                }),
              },
            },
          },
          supply.component_bindings.map(({ record: current }) =>
            current.id === record.id ? record : current,
          ),
        );
      };
      const rating = (passport: typeof supply) =>
        passport.decisions.find(({ id }) => id.startsWith('directional-dc:supply.remote-radio:'));
      const outside = revise(50);
      const missing = revise(undefined);
      const pending = revise(20, ordinary.unverified);
      expect(rating(supply)?.status).toBe('satisfied');
      expect(rating(outside)?.status).toBe('unresolved');
      expect(rating(missing)?.status).toBe('unresolved');
      expect(rating(pending)?.status).toBe('unresolved');
      captureEngineeringProof('ordinary-fitted-reversible-vehicle-ambient', {
        review: ordinary.review,
        ordinaryPassports,
        outside,
        missing,
        pending,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 120_000);

  it('proposes distinct source interfaces and redispatches real load and source changes on one fit', () => {
    const result = designDcSystems(coordinatedRequirements());
    const candidate = result.candidates[0]!;
    expect(candidate.scenarios, candidate.issue).toHaveLength(4);
    expect(
      candidate.status,
      JSON.stringify(
        candidate.scenarios?.[0]?.recommendation.options[0]?.passport.decisions
          .filter(
            (d) =>
              d.status !== 'satisfied' &&
              /^(termination:.*light.*\.load|source-protection:storage\.dc|circuit:.*(?:clearing|overload|interruption))$/.test(
                d.id,
              ),
          )
          .map(({ id, status, inputs }) => ({ id, status, inputs })),
      ),
    ).toBe('satisfied');
    const [initial, adjusted, disabled] = candidate.scenarios!;
    expect(
      initial!.demand.source_dispatch?.map((source) => [
        source.source_id,
        source.delivered_output_w,
      ]),
    ).toEqual([
      ['vehicle', 80],
      ['auxiliary', 46],
    ]);
    expect(adjusted!.demand.source_dispatch?.map((source) => source.delivered_output_w)).toEqual([
      54, 0,
    ]);
    expect(disabled!.demand.battery_current_a).toBe(1.25);
    expect(new Set(candidate.scenarios!.map((row) => row.physical_configuration_digest)).size).toBe(
      1,
    );
    const passport = initial!.recommendation.options[0]!.passport;
    expect(passport.input.requirements.operating_point?.external_supplies).toHaveLength(2);
    expect(
      passport.input.requirements.supplies.find((route) => route.id === 'charge.auxiliary')
        ?.required_power_w,
    ).toBe(46);
    expect(
      passport.decisions.find(
        (decision) => decision.id === 'source-protection:charging.auxiliary.dc',
      ),
    ).toBeDefined();
    const shared = candidate.physical_circuits?.find((circuit) => circuit.id === 'storage-pair');
    expect(shared?.directions).toHaveLength(2);
    expect(shared?.directions[0]?.from).toBe(shared?.directions[1]?.to);
    expect(shared?.directions[0]?.to).toBe(shared?.directions[1]?.from);
    expect(initial!.fault_findings?.every((finding) => finding.status === 'established')).toBe(
      true,
    );
    expect(result.schema_version).toBe('dc-system-design-result.v3');
    expect(parseDcDesign(JSON.stringify(result))).toEqual(result);
  });

  it('retains source-specific fault and charging-control holds when both chargers can serve the dispatch', () => {
    const base = coordinatedRequirements();
    const source = base.additional_sources![0]!;
    const { output_fault: _fault, ...auxiliary } = source;
    const { changes: _changes, ...first } = base.operating_cases[0]!;
    const candidate = designDcSystems({
      ...base,
      max_design_attempts: 1,
      operating_cases: [first],
      additional_sources: [
        {
          ...auxiliary,
          regulation: {
            ...source.regulation!,
            reverse_current_blocking: 'unresolved',
          },
        },
      ],
    }).candidates[0]!;
    const [scenario] = candidate.scenarios ?? [];
    expect(scenario?.demand.charge_output_w).toBe(126);
    expect(scenario?.charging.status).toBe('unresolved');
    expect(scenario?.fault_findings).toContainEqual({
      source_endpoint_id: 'charging.auxiliary.dc',
      premise: null,
      status: 'unresolved',
    });
    expect(scenario?.physical_status).toBe('unresolved');
    expect(candidate.status).toBe('unresolved');
  });

  it('recomputes 70 A, 50 A and 20 A across an analytical SOC boundary and subsequent load removal', () => {
    const input = coordinatedRequirements();
    const requirement = {
      ...input,
      operating_cases: [
        {
          id: 'shift',
          hours: 1,
          active_load_ids: ['ventilation'],
          source_available_w: 1200,
          additional_source_available_w: { auxiliary: 1200 },
          requested_charge_a: 40,
          changes: [{ offset_h: 0.75, active_load_ids: [] }],
        },
      ],
      source: { ...input.source, voltage_v: 48, maximum_current_a: 25 },
      additional_sources: [
        { ...input.additional_sources![0]!, voltage_v: 48, maximum_current_a: 25 },
      ],
    };
    const equipment: DcSourceEquipment[] = [
      {
        source: requirement.source,
        output_max_w: 960,
        efficiency: 0.8,
        operating_status: 'satisfied',
      },
      {
        source: requirement.additional_sources[0]!,
        output_max_w: 840,
        efficiency: 0.9,
        operating_status: 'satisfied',
      },
    ];
    const proposed = proposeDcDispatch(
      requirement,
      24,
      {
        nominal_wh: 2400,
        initial_soc: 0.2,
        minimum_soc: 0.1,
        maximum_soc: 0.8,
        usable_fraction: 1,
        voltage_v: 24,
        charge_efficiency: 0.9,
        discharge_efficiency: 0.9,
        acceptance: [
          { lower_soc: 0.1, upper_soc: 0.38, max_current_a: 40 },
          { lower_soc: 0.38, upper_soc: 0.8, max_current_a: 20 },
        ],
      },
      equipment,
      (point) => (point.active_load_ids.length ? 720 : 0),
    );
    expect(proposed.windows.map((window) => [window.start_h, window.end_h])).toEqual([
      [0, 0.5],
      [0.5, 0.75],
      [0.75, 1],
    ]);
    expect(proposed.windows.map((window) => window.charge.source_output_a)).toEqual([70, 50, 20]);
    expect(proposed.windows.map((window) => window.charge.battery_charge_a)).toEqual([40, 20, 20]);
    expect(
      proposed.windows.map((window) => window.dispatch.map((source) => source.delivered_output_w)),
    ).toEqual([
      [960, 720],
      [960, 240],
      [480, 0],
    ]);
    expect(proposed.windows.map((window) => window.charge.status)).toEqual([
      'satisfied',
      'satisfied',
      'satisfied',
    ]);
    expect(proposed.trajectory).toMatchObject({
      complete: true,
      ending_wh: 1128,
      storage_loss_wh: 72,
    });
    expect(
      proposed.trajectory.steps.every((step) => Math.abs(step.conservation_error_wh) < 1e-10),
    ).toBe(true);
  });

  it('keeps uncovered load demand separate from actual battery current at reserve or with discharge disabled', () => {
    const input = coordinatedRequirements();
    const requirement = {
      ...input,
      operating_cases: [
        {
          id: 'uncovered',
          hours: 1,
          active_load_ids: ['ventilation'],
          source_available_w: 30,
          additional_source_available_w: { auxiliary: 0 },
          requested_charge_a: 0,
        },
      ],
    };
    const equipment: DcSourceEquipment[] = [
      { source: input.source, output_max_w: 100, efficiency: 0.8, operating_status: 'satisfied' },
      {
        source: input.additional_sources![0]!,
        output_max_w: 100,
        efficiency: 0.8,
        operating_status: 'satisfied',
      },
    ];
    const store = {
      nominal_wh: 480,
      initial_soc: 0.2,
      minimum_soc: 0.2,
      maximum_soc: 0.8,
      usable_fraction: 1,
      voltage_v: 24,
      charge_efficiency: 0.9,
      discharge_efficiency: 0.9,
    };
    const reserve = proposeDcDispatch(requirement, 24, store, equipment, () => 48);
    const open = proposeDcDispatch(
      {
        ...requirement,
        storage: {
          ...input.storage,
          operation: { ...input.storage.operation!, discharge_enabled: false },
        },
      },
      24,
      { ...store, initial_soc: 0.6 },
      equipment,
      () => 48,
    );
    for (const proposed of [reserve, open]) {
      expect(proposed.windows[0]).toMatchObject({
        load: 48,
        servedLoad: 24,
        output: 24,
        unserved_wh: 24,
      });
      expect(proposed.windows[0]?.charge.battery_discharge_a).toBe(0);
      expect(proposed.trajectory.steps[0]?.battery_delta_wh).toBe(0);
    }
    expect(open.windows[0]?.dispatch_status).toBe('blocked');
  });

  it('selects a requirements-driven series bank and preserves the open member-protection and isolation decisions', () => {
    const base = coordinatedRequirements();
    const { engineering_verification_history: _prior, ...native } = designBank(12);
    const battery = verifySyntheticRecord({
      ...native,
      battery: {
        ...native.battery!,
        allowed_series_count: { min: 1, max: 2 },
        allowed_parallel_count: { min: 1, max: 1 },
      },
    });
    const { changes: _changes, ...first } = base.operating_cases[0]!;
    const selected = designDcSystems({
      ...base,
      max_design_attempts: 1,
      operating_cases: [first],
      storage: {
        ...base.storage,
        assembly: {
          assumption_id: base.installation.assumption_id,
          maximum_units: 2,
          matching: 'required',
          routing: {
            end_lead_length_m: 0.2,
            series_link_length_m: 0.15,
            maximum_string_drop_v: 0.1,
          },
        },
      },
      catalog: base.catalog.filter((component) => !component.battery).concat(battery),
    }).candidates[0]!;
    expect(selected.storage_assembly).toMatchObject({
      component_id: battery.id,
      series_count: 2,
      parallel_count: 1,
      nominal_energy_wh: 480,
    });
    expect(selected.storage_interconnections?.conductors).toHaveLength(3);
    expect(selected.storage_interconnections?.open_decisions).toContain(
      'member-and-string-protection',
    );
    expect(selected.scenarios?.[0]?.storage_member_duty?.maximum_member_current_a).toBe(2);
    expect(selected.status).toBe('unresolved');
  });

  it('retains the same string current through series members and refuses unsupported or impossible sharing', () => {
    const base = coordinatedRequirements();
    const input = {
      ...base,
      storage: {
        ...base.storage,
        assembly: {
          assumption_id: base.installation.assumption_id,
          maximum_units: 4,
          matching: 'required' as const,
          sharing: [
            {
              available_strings: 2,
              maximum_charge_fraction: 0.65,
              maximum_discharge_fraction: 0.6,
            },
          ],
        },
      },
    };
    const { engineering_verification_history: _previous, ...original } = designBank(12);
    const battery = verifySyntheticRecord({
      ...original,
      battery: {
        ...original.battery!,
        allowed_series_count: { min: 1, max: 2 },
        allowed_parallel_count: { min: 1, max: 2 },
      },
    });
    const intent = { kind: 'homogeneous' as const, component_id: battery.id };
    const port = battery.ports![0]!.id;
    const series = planDcStorageAssembly(input, battery, port, {
      ...intent,
      series_count: 2,
      parallel_count: 1,
    })!;
    const parallel = planDcStorageAssembly(input, battery, port, {
      ...intent,
      series_count: 1,
      parallel_count: 2,
    })!;
    const combined = planDcStorageAssembly(input, battery, port, {
      ...intent,
      series_count: 2,
      parallel_count: 2,
    })!;
    expect(series).toMatchObject({
      nominal_voltage_v: 24,
      nominal_energy_wh: 480,
      permission: 'satisfied',
    });
    expect(series.strings[0]!.proposed_conductors).toHaveLength(3);
    expect(parallel).toMatchObject({
      nominal_voltage_v: 12,
      nominal_energy_wh: 480,
      permission: 'satisfied',
    });
    expect(combined.permission).toBe('unresolved');
    expect(storageAssemblyDuty(series, input, 30, []).maximum_member_current_a).toBe(30);
    expect(storageAssemblyDuty(parallel, input, -40, []).maximum_member_current_a).toBe(26);
    expect(storageAssemblyDuty(parallel, input, 40, [2])).toMatchObject({
      maximum_member_current_a: 40,
      status: 'unresolved',
    });
    expect(storageAssemblyDuty(parallel, input, 40, [1, 2]).status).toBe('blocked');
    const noSharing = {
      ...input,
      storage: { ...input.storage, assembly: { ...input.storage.assembly, sharing: [] } },
    };
    expect(storageAssemblyDuty(parallel, noSharing, 40, [])).toMatchObject({
      maximum_member_current_a: null,
      status: 'unresolved',
    });
    expect(
      planDcStorageAssembly(input, battery, port, { ...intent, series_count: 3, parallel_count: 1 })
        ?.permission,
    ).toBe('blocked');
  });
});
