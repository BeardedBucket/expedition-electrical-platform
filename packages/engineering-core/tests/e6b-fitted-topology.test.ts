import { describe, expect, it } from 'vitest';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { missionAcReference, missionReference } from './fixtures/mission-design-products.js';
import { designCorrectedPvRequirements, designPanel } from './fixtures/dc-design-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

function retrofit(): DcDesignInput {
  const { solar, ...base } = missionReference({
    id: 'fictional-roof-and-portable',
    horizon_h: 2,
    initialAboveReserveWh: 800,
    solarBusW: 50,
  });
  const controller = base.catalog.find(
    (record) => record.product_role === 'solar_charge_controller',
  )!;
  const module = base.catalog.find((record) => record.id.endsWith('.e4-pv-module'))!;
  return {
    ...base,
    schema_version: 'dc-system-design.v10',
    max_design_attempts: 2,
    solar_groups: [
      {
        ...solar!,
        id: 'roof',
        fixed_controller_id: controller.id,
        fixed_module_id: module.id,
        fixed_layout: { series_count: 2, parallel_count: 2 },
        existing: { modules: true, controller: true },
      },
      { ...solar!, id: 'portable' },
    ],
    operating_cases: [
      {
        id: 'roof-out',
        hours: 1,
        active_load_ids: [base.loads[0]!.id],
        requested_charge_a: 0,
        solar_available_fractions: { roof: 0, portable: 0.15625 },
      },
      {
        id: 'both-out',
        hours: 1,
        active_load_ids: [base.loads[0]!.id],
        requested_charge_a: 2,
        solar_available_fractions: { roof: 0.15625, portable: 0.15625 },
      },
    ],
  };
}

function withMixedLeads(base: DcDesignInput) {
  const keyed = designCorrectedPvRequirements(false, true);
  const { engineering_verification_history: _moduleHistory, ...keyedModule } = keyed.catalog.find(
    (record) => record.id.endsWith('.e4-pv-module'),
  )!;
  const fieldModule = verifySyntheticRecord({
    ...keyedModule,
    connection_points: keyedModule.connection_points!.map((point) => {
      if (!point.id.endsWith('.positive')) return point;
      const { dc_mating: _mating, ...body } = point;
      return { ...body, connection_kind: 'field_conductor_terminal' as const };
    }),
  });
  const controller = keyed.catalog.find(
    (record) => record.product_role === 'solar_charge_controller',
  )!;
  const assemblies = keyed.catalog
    .filter((record) => record.preterminated_dc_cable)
    .map((record) => {
      if (record.id.endsWith('negative-negative')) return record;
      const { engineering_verification_history: _history, ...body } = record;
      return verifySyntheticRecord({
        ...body,
        preterminated_dc_cable: {
          ...body.preterminated_dc_cable!,
          field_end: { point_id: 'end-a', conductor: 'positive' },
        },
        connection_points: body.connection_points!.map((point) =>
          point.id === 'end-a' ? { id: point.id } : point,
        ),
      });
    });
  return {
    ...base,
    catalog: [
      ...base.catalog.filter(({ id }) => id !== fieldModule.id && id !== controller.id),
      fieldModule,
      controller,
      ...assemblies,
    ],
    cables: [
      ...base.cables,
      ...keyed.cables.filter(({ assembly_component_id }) => assembly_component_id),
    ],
  };
}

function portableModuleFor(base: DcDesignInput) {
  const { engineering_verification_history: _history, ...roofModule } = base.catalog.find((row) =>
    row.id.endsWith('.e4-pv-module'),
  )!;
  const portableId = 'fixture.aster.portable-104';
  const portableModel = 'fictional portable 104 W';
  const profile = structuredClone(roofModule.engineering_profile!);
  profile.component_id = portableId;
  profile.model = portableModel;
  profile.evidence = profile.evidence.map((row) => ({ ...row, model: portableModel }));
  profile.pv = {
    ...profile.pv!,
    voc_v: { ...profile.pv!.voc_v!, value: 31 },
    vmp_v: { ...profile.pv!.vmp_v!, value: 26 },
    pmax_w: { ...profile.pv!.pmax_w!, value: 104 },
  };
  const portableModule = verifySyntheticRecord({
    ...roofModule,
    id: portableId,
    model: portableModel,
    engineering_profile: profile,
    ports: roofModule.ports!.map((port) => ({ ...port, voltage_v: 26, power_w: 104 })),
  });
  return portableModule;
}

describe('E6B fitted topology', () => {
  it('fits a roof retrofit and a portable array on distinct physical copies of the same controller', () => {
    const result = designDcSystems(retrofit());
    expect(result.schema_version).toBe('dc-system-design-result.v11');
    const candidate = result.candidates[0]!;
    if (!('scenarios' in candidate) || !candidate.scenarios)
      throw new Error(JSON.stringify({ status: candidate.status, issue: candidate.issue }));
    const findings = candidate.scenarios.flatMap(({ recommendation }) =>
      recommendation.options[0]!.passport.decisions.filter(
        (row) => row.status !== 'satisfied' && row.code !== 'project_default_missing',
      ).map(({ id, status }) => ({ id, status })),
    );
    expect(candidate.status, JSON.stringify(findings)).toBe('satisfied');
    expect(candidate.solar_groups?.map(({ array_id }) => array_id)).toEqual(['roof', 'portable']);
    const passport = candidate.scenarios[0]!.recommendation.options[0]!.passport;
    const { installation, power_topology: topology } = passport.input.architecture;
    const arrays = topology.pv_arrays!;
    expect(arrays.map(({ controller_instance_id }) => controller_instance_id)).toEqual([
      'charging.roof',
      'charging.portable',
    ]);
    expect(
      new Set(
        arrays.flatMap(({ strings }) => strings.flatMap((string) => string.module_instance_ids)),
      ).size,
    ).toBe(8);
    const controllers = installation.component_instances!.filter((instance) =>
      arrays.some((array) => array.controller_instance_id === instance.id),
    );
    expect(new Set(controllers.map(({ component_id }) => component_id)).size).toBe(1);
    expect(
      candidate.scenarios[0]!.demand.source_dispatch?.map(({ source_id, delivered_output_w }) => [
        source_id,
        delivered_output_w,
      ]),
    ).toEqual([
      ['roof', 0],
      ['portable', 50],
    ]);
    expect(candidate.mission?.finite_duration.status).toBe('satisfied');
    expect(passport.evaluator_revision).toBe('installed-system-proof/1.15.0');
    const inventory = candidate.fitted_inventory!;
    expect(inventory.physical_configuration_digest).toBe(candidate.physical_configuration_digest);
    expect(
      inventory.equipment
        .filter(({ instance_id }) => instance_id.endsWith('.module.1'))
        .map(({ acquisition }) => acquisition),
    ).toEqual(['retained', 'retained', 'new', 'new']);
    expect(
      inventory.equipment.find(({ instance_id }) => instance_id === 'charging.roof')?.acquisition,
    ).toBe('retained');
    expect(
      inventory.equipment.find(({ instance_id }) => instance_id === 'charging.portable')
        ?.acquisition,
    ).toBe('new');
    const storagePair = inventory.conductors.filter(
      ({ circuit_id }) => circuit_id === 'storage-pair',
    );
    expect(storagePair).toHaveLength(2);
    expect(
      storagePair.every(
        ({ quantity, logical_edge_ids }) => quantity === 1 && logical_edge_ids.length === 2,
      ),
    ).toBe(true);
    expect(new Set(inventory.conductors.map(({ conductor_id }) => conductor_id)).size).toBe(
      inventory.conductors.length,
    );
    expect(
      candidate.scenarios.map(
        ({ recommendation }) =>
          recommendation.options[0]!.passport.input.architecture.power_topology.pv_arrays,
      ),
    ).toEqual([arrays, arrays]);
  }, 300_000);

  it('keeps an adverse fixed PV layout attached to its own array', () => {
    const base = retrofit();
    const design = designDcSystems({
      ...base,
      max_design_attempts: 1,
      solar_groups: [
        {
          ...base.solar_groups![0]!,
          fixed_layout: { series_count: 4, parallel_count: 1 },
        },
        base.solar_groups![1]!,
      ],
    });
    const candidate = design.candidates[0]!;
    expect(candidate.status).not.toBe('satisfied');
    expect(candidate.issue).toContain('roof');
    expect(candidate.solar_groups?.[0]).toMatchObject({
      array_id: 'roof',
      envelope: { status: 'blocked' },
    });
  }, 300_000);

  it('fits a keyed factory lead and field-terminated tail without double-counting its conductor', () => {
    const base = retrofit();
    const mixed = withMixedLeads(base);
    const design = designDcSystems({
      ...base,
      max_design_attempts: 2,
      solar_groups: [base.solar_groups![0]!],
      operating_cases: [
        { ...base.operating_cases[0]!, hours: 2, solar_available_fractions: { roof: 0.15625 } },
      ],
      catalog: mixed.catalog,
      cables: mixed.cables,
    });
    const candidate = design.candidates[0]!;
    const reconstructed = parseDcDesign(JSON.stringify(design));
    expect(reconstructed.result_digest).toBe(design.result_digest);
    expect(design.mission_recommendation?.[0]).toMatchObject({
      physical_configuration_digest: candidate.physical_configuration_digest,
      all_charging_sources: expect.objectContaining({ status: 'unresolved' }),
      runtime: expect.objectContaining({
        reserve: expect.any(Object),
        first_unserved: expect.any(Object),
      }),
    });
    if (!('scenarios' in candidate) || !candidate.scenarios)
      throw new Error(JSON.stringify({ issue: candidate.issue }));
    const undecided = candidate.scenarios.flatMap(({ recommendation }) =>
      recommendation.options[0]!.passport.decisions.filter(
        ({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing',
      ).map(({ id, status }) => ({ id, status })),
    );
    expect(candidate.status, JSON.stringify(undecided)).toBe('satisfied');
    const inventory = candidate.fitted_inventory!;
    const tails = inventory.equipment.filter(({ component_id }) =>
      component_id.endsWith('keyed-cable-positive-negative'),
    );
    expect(tails.length).toBe(2);
    for (const tail of tails)
      expect(
        inventory.conductors.filter(
          ({ assembly_instance_id }) => assembly_instance_id === tail.instance_id,
        ),
      ).toEqual([
        expect.objectContaining({
          classification: 'included_in_cable_assembly',
          leg: expect.objectContaining({ length_m: 0.3 }),
        }),
      ]);
  }, 300_000);

  it('preserves distinct module envelopes and nets a downstream charging source in both feeder directions', () => {
    const base = retrofit();
    const portableModule = portableModuleFor(base);
    const portableId = portableModule.id;
    const dcSource = missionReference({
      id: 'fictional-vehicle-source-only',
      horizon_h: 2,
      initialAboveReserveWh: 800,
      vehicle: true,
    }).source!;
    const load = base.loads[0]!;
    const lamp = { ...load, id: 'remote-lamp', running_power_w: 25 };
    const result = designDcSystems({
      ...base,
      catalog: [...base.catalog, portableModule],
      source: dcSource,
      solar_groups: [
        base.solar_groups![0]!,
        {
          ...base.solar_groups![1]!,
          fixed_module_id: portableId,
          fixed_module_count: 4,
        },
      ],
      loads: [load, lamp],
      distribution_groups: [
        {
          id: 'remote',
          load_ids: [load.id, lamp.id],
          feeder_length_m: 2,
          charging_source_id: 'portable',
        },
      ],
      operating_cases: [
        {
          ...base.operating_cases[0]!,
          source_available_w: 0,
          solar_available_fractions: { roof: 0, portable: 31.25 / 416 },
        },
        {
          ...base.operating_cases[1]!,
          active_load_ids: [lamp.id],
          source_available_w: 62.5,
          requested_charge_a: 6,
          solar_available_fractions: { roof: 0.15625, portable: 62.5 / 416 },
        },
      ],
    });
    const candidate = result.candidates[0]!;
    if (!('scenarios' in candidate) || !candidate.scenarios)
      throw new Error(JSON.stringify({ status: candidate.status, issue: candidate.issue }));
    const open = candidate.scenarios.flatMap(({ recommendation, attachment_decisions }) => [
      ...recommendation.options[0]!.passport.decisions.filter(
        ({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing',
      ).map(({ id, status }) => ({ id, status })),
      ...attachment_decisions.filter(({ status }) => status !== 'satisfied'),
    ]);
    expect(candidate.status, JSON.stringify(open)).toBe('satisfied');
    expect(candidate.solar_groups?.[0]).toMatchObject({
      array_id: 'roof',
      reference_vmp_v: 50,
      reference_power_w: 400,
      delivered_energy_wh: 50,
    });
    expect(candidate.solar_groups?.[1]).toMatchObject({
      array_id: 'portable',
      reference_vmp_v: 52,
      reference_power_w: 416,
      delivered_energy_wh: 75,
    });
    const feeder = candidate.physical_circuits?.find(({ directions }) =>
      directions.some(({ to }) => to === 'domain.distribution.secondary.remote'),
    );
    expect(feeder?.directions).toHaveLength(2);
    expect(
      feeder?.directions.find(({ to }) => to === 'domain.distribution.secondary.remote')
        ?.continuous_case_currents_a,
    ).toEqual([25 / 23.5, 0]);
    expect(
      feeder?.directions.find(({ from }) => from === 'domain.distribution.secondary.remote')
        ?.continuous_case_currents_a,
    ).toEqual([0, 25 / 23.5]);
    expect(candidate.mission?.finite_duration.ending_wh).toBeCloseTo(1380);
    if (candidate.mission?.version !== 'dc-design-mission.v2')
      throw new Error('Expected fitted mission v2');
    expect(candidate.mission.external_source_dependencies).toContainEqual(
      expect.objectContaining({
        source_id: 'portable',
        status: 'unresolved',
        first_unserved_without_source_h: null,
        qualification: expect.objectContaining({
          physical_configuration_digest: candidate.physical_configuration_digest,
        }),
      }),
    );
    const sourceProof = candidate.scenarios[0]!.recommendation.options[0]!.passport.decisions.find(
      ({ id }) => id === 'source-protection:charging.portable.dc',
    );
    expect(sourceProof?.status).toBe('satisfied');
  }, 300_000);

  it('generates a fitted PV retrofit with installed storage strings, radial loads, a parallel feeder and inverter service', () => {
    const base = withMixedLeads(retrofit());
    const portable = portableModuleFor(base);
    const ac = missionAcReference('inverter');
    const batteryAndVehicle = missionReference({
      id: 'fictional-expanded-equipment',
      horizon_h: 2,
      initialAboveReserveWh: 600,
      bankWh: 2400,
      vehicle: true,
    });
    const bankFix = base.fixed_equipment[0]!;
    const { engineering_verification_history: _history, ...bank } = batteryAndVehicle.catalog.find(
      (row) => row.id === bankFix.component_id,
    )!;
    const assemblyMember = verifySyntheticRecord({
      ...bank,
      product_role: 'battery',
      electrical: { nominal_voltage_v: 24 },
      battery: { nominal_capacity_ah: 100, nominal_energy_wh: 2400, chemistry: 'lifepo4' },
      conditional_engineering: {
        kind: 'battery_bank',
        source_ref_id: bank.source_refs!.find((source) => source.content_hash)!.id,
        model: (bank.part_number ?? bank.model)!,
        locator: 'Fictional tested parallel battery configuration',
        dc_class_v: 24,
        continuous_discharge_a: 20,
        peak_discharge_a: 40,
        peak_duration_s: 5,
        recommended_charge_a: 20,
        max_series: 1,
        max_parallel: 2,
        combined_supported: false,
        observations: ['Identical units with independently protected strings.'],
      },
    });
    const storageFault = base.installation.storage_fault!;
    const load = base.loads[0]!;
    const lamp = { ...load, id: 'remote-auxiliary', running_power_w: 25 };
    const duty = { ...ac.ac!.loads[0]!, running_w: 360 };
    const candidate = designDcSystems({
      ...base,
      max_design_attempts: 2,
      source: batteryAndVehicle.source!,
      solar_groups: [
        base.solar_groups![0]!,
        { ...base.solar_groups![1]!, fixed_module_id: portable.id },
      ],
      catalog: [
        ...new Map(
          [...ac.catalog, ...base.catalog, assemblyMember, portable].map((record) => [
            record.id,
            record,
          ]),
        ).values(),
      ],
      cables: [
        ...new Map([...ac.cables, ...base.cables].map((cable) => [cable.id, cable])).values(),
      ],
      fixed_equipment: [{ ...bankFix, assembly: { series_count: 1, parallel_count: 2 } }],
      storage: {
        ...base.storage,
        assembly: {
          ...base.storage.assembly!,
          maximum_units: 2,
          member_fault: storageFault,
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
      ac: { ...ac.ac!, loads: [duty] },
      loads: [load, lamp],
      distribution_groups: [{ id: 'remote', load_ids: [load.id, lamp.id], feeder_length_m: 2 }],
      parallel_feeders: [
        {
          feeder_id: 'remote',
          alternatives: ['parallel'],
          positive_count: 2,
          negative_count: 1,
          assumption_id: base.installation.assumption_id,
        },
      ],
      operating_cases: [
        {
          ...base.operating_cases[0]!,
          active_load_ids: [load.id],
          ac: { ...ac.operating_cases[0]!.ac!, active_load_ids: [duty.id] },
          source_available_w: 62.5,
          solar_available_fractions: { roof: 0.15625, portable: 62.5 / 416 },
        },
        {
          ...base.operating_cases[1]!,
          active_load_ids: [lamp.id],
          ac: { ...ac.operating_cases[0]!.ac!, active_load_ids: [] },
          source_available_w: 62.5,
          solar_available_fractions: { roof: 0, portable: 62.5 / 416 },
        },
      ],
    }).candidates[0]!;
    if (!('scenarios' in candidate) || !candidate.scenarios)
      throw new Error(JSON.stringify({ status: candidate.status, issue: candidate.issue }));
    const open = candidate.scenarios.flatMap(({ recommendation, attachment_decisions }) => [
      ...recommendation.options[0]!.passport.decisions.filter(
        ({ status, code }) => status !== 'satisfied' && code !== 'project_default_missing',
      ).map(({ id, status }) => ({ id, status })),
      ...attachment_decisions.filter(({ status }) => status !== 'satisfied'),
    ]);
    expect(candidate.status, JSON.stringify(open)).toBe('satisfied');
    expect(candidate.mission?.finite_duration.status).toBe('satisfied');
    expect(candidate.fitted_inventory?.storage_strings).toHaveLength(2);
    expect(
      candidate.fitted_inventory?.equipment.some(
        ({ instance_id }) => instance_id === 'ac.inverter',
      ),
    ).toBe(true);
    expect(
      candidate.fitted_inventory?.equipment.some(({ instance_id }) => instance_id === 'storage'),
    ).toBe(false);
    expect(candidate.physical_circuits?.some(({ parallel_feeder }) => parallel_feeder)).toBe(true);
    const first = candidate.scenarios[0]!.demand;
    const second = candidate.scenarios[1]!.demand;
    expect(first.ac?.requested_w).toBe(360);
    expect(first.ac?.inverter_input_w).toBeCloseTo(400);
    expect(first.ac?.inverter_input_a).toBeCloseTo(400 / 24);
    expect(first.charge_output_w).toBeCloseTo(150);
    expect(first.battery_current_a).toBeCloseTo(300 / 24);
    expect(second.charge_output_w).toBeCloseTo(73);
    expect(second.battery_current_a).toBeCloseTo(-2);
    const bySource = first.source_dispatch?.map(
      ({ source_id, available_input_w, delivered_output_w }) => [
        source_id,
        available_input_w,
        delivered_output_w,
      ],
    );
    expect(bySource).toEqual([
      ['main', 62.5, 50],
      ['roof', 62.5, 50],
      ['portable', 62.5, 50],
    ]);
    expect(candidate.mission?.finite_duration.ending_wh).toBeCloseTo(1028);
    expect(
      candidate.fitted_inventory?.conductors.some(
        ({ classification }) => classification === 'included_in_cable_assembly',
      ),
    ).toBe(true);
    const arrays = candidate.solar_groups!;
    expect(arrays.map(({ array_id }) => array_id)).toEqual(['roof', 'portable']);
    const roof = arrays[0]!;
    const portableResult = arrays[1]!;
    if (!('max_voc_v' in roof) || !('max_voc_v' in portableResult))
      throw new Error('Expected two fully fitted arrays');
    expect(roof.max_voc_v).toBeCloseTo(70.72);
    expect(roof.min_vmp_v).toBeCloseTo(43);
    expect(portableResult.max_voc_v).toBeCloseTo(68.51);
    expect(portableResult.min_vmp_v).toBeCloseTo(44.72);
    const roofInput = first.source_dispatch?.find(({ source_id }) => source_id === 'roof');
    const portableInput = first.source_dispatch?.find(({ source_id }) => source_id === 'portable');
    if (!roofInput || !portableInput) throw new Error('Expected both controller dispatches');
    expect(roofInput.delivered_input_w / roof.reference_vmp_v).toBeCloseTo(1.25);
    expect(portableInput.delivered_input_w / portableResult.reference_vmp_v).toBeCloseTo(62.5 / 52);
    const inventory = candidate.fitted_inventory!;
    expect(inventory.equipment.reduce((total, row) => total + row.quantity, 0)).toBe(41);
    expect(
      inventory.equipment.filter(({ acquisition }) => acquisition === 'retained'),
    ).toHaveLength(8);
    const field = inventory.conductors.filter(
      ({ classification }) => classification === 'field_conductor',
    );
    const assembled = inventory.conductors.filter(
      ({ classification }) => classification === 'included_in_cable_assembly',
    );
    expect(field).toHaveLength(41);
    expect(field.reduce((total, { leg }) => total + leg.length_m, 0)).toBeCloseTo(28.6);
    expect(assembled).toHaveLength(12);
    expect(assembled.reduce((total, { leg }) => total + leg.length_m, 0)).toBeCloseTo(17.2);
    expect(
      inventory.equipment.filter(({ instance_id }) =>
        /\.pv-string-\d+\.module\.\d+$/.test(instance_id),
      ),
    ).toHaveLength(8);
    const feeder = candidate.physical_circuits!.find(({ parallel_feeder }) => parallel_feeder)!;
    expect(
      inventory.conductors
        .filter(({ circuit_id }) => circuit_id === feeder.id)
        .map(({ leg }) => leg.length_m),
    ).toEqual([2, 2, 2]);
  }, 300_000);

  it('keeps a zero-output controller connected when its independent output-fault premise is missing', () => {
    const base = retrofit();
    const [roof, { output_fault: _unknown, ...portable }] = base.solar_groups as [
      NonNullable<DcDesignInput['solar']>,
      NonNullable<DcDesignInput['solar']>,
    ];
    const result = designDcSystems({
      ...base,
      max_design_attempts: 1,
      solar_groups: [roof, portable],
      operating_cases: base.operating_cases.map((point) => ({
        ...point,
        solar_available_fractions: { roof: 0.15625, portable: 0 },
      })),
    }).candidates[0]!;
    if (!('scenarios' in result) || !result.scenarios)
      throw new Error(JSON.stringify({ issue: result.issue }));
    expect(result.status).toBe('unresolved');
    for (const { demand, recommendation } of result.scenarios) {
      expect(
        demand.source_dispatch?.find(({ source_id }) => source_id === 'portable')
          ?.delivered_output_w,
      ).toBe(0);
      const proof = recommendation.options[0]!.passport;
      expect(
        proof.input.architecture.power_topology.pv_arrays?.some(
          ({ controller_instance_id }) => controller_instance_id === 'charging.portable',
        ),
      ).toBe(true);
      expect(proof.decisions).toContainEqual(
        expect.objectContaining({
          id: 'source-protection:charging.portable.dc',
          status: 'unresolved',
        }),
      );
    }
  }, 300_000);

  it('identifies the incompatible retained secondary panel', () => {
    const base = missionReference({
      id: 'fictional-fixed-panel-hold',
      horizon_h: 1,
      initialAboveReserveWh: 800,
    });
    const fixed = designPanel(12, { id: 'remote-fixed-12v' });
    const failed = designDcSystems({
      ...base,
      schema_version: 'dc-system-design.v10',
      max_design_attempts: 1,
      catalog: [...base.catalog, fixed],
      distribution_groups: [
        {
          id: 'remote',
          load_ids: [base.loads[0]!.id],
          feeder_length_m: 2,
          fixed_panel_id: fixed.id,
        },
      ],
    }).candidates[0]!;
    expect(failed.status).not.toBe('satisfied');
    expect(failed.issue).toContain(fixed.id);
  }, 300_000);

  it('withholds parallel-feeder qualification when its full-current premise is missing', () => {
    const base = missionReference({
      id: 'fictional-unestablished-parallel',
      horizon_h: 1,
      initialAboveReserveWh: 800,
    });
    const held = designDcSystems({
      ...base,
      schema_version: 'dc-system-design.v10',
      max_design_attempts: 1,
      distribution_groups: [{ id: 'remote', load_ids: [base.loads[0]!.id], feeder_length_m: 2 }],
      parallel_feeders: [
        {
          feeder_id: 'remote',
          alternatives: ['parallel'],
          positive_count: 2,
          negative_count: 1,
          assumption_id: 'unestablished-full-current-premise',
        },
      ],
    }).candidates[0]!;
    expect(held.status).toBe('unresolved');
    expect(held.fitted_inventory?.completeness).toBe('unresolved');
    expect(
      held.fitted_inventory?.conductors.some(({ conductor_id }) =>
        conductor_id.endsWith('.parallel-positive'),
      ),
    ).toBe(true);
    const withAlternatives = {
      ...base,
      schema_version: 'dc-system-design.v10' as const,
      distribution_groups: [{ id: 'remote', load_ids: [base.loads[0]!.id], feeder_length_m: 2 }],
      parallel_feeders: [
        {
          feeder_id: 'remote',
          alternatives: ['parallel', 'single'] as const,
          positive_count: 2 as const,
          negative_count: 1 as const,
          assumption_id: 'unestablished-full-current-premise',
        },
      ],
    };
    const bounded = designDcSystems({ ...withAlternatives, max_design_attempts: 1 }).candidates[0]!;
    expect(bounded.search.state).toBe('incomplete');
    const fallback = designDcSystems({ ...withAlternatives, max_design_attempts: 2 })
      .candidates[0]!;
    expect(fallback.search.attempts.map(({ status }) => status)).toEqual([
      'unresolved',
      'satisfied',
    ]);
    expect(fallback.search.selected['feeder-conductors:remote']).toBe('single');
  }, 300_000);

  it.each(['single', 'parallel'] as const)(
    'fits the %s remote feeder from actual independent load windows',
    (mode) => {
      const base = missionReference({
        id: 'fictional-remote-feeder',
        horizon_h: 2,
        initialAboveReserveWh: 800,
      });
      const first = base.loads[0]!;
      const second = { ...first, id: 'remote-lamp', running_power_w: 25 };
      const candidate = designDcSystems({
        ...base,
        schema_version: 'dc-system-design.v10',
        max_design_attempts: 2,
        loads: [first, second],
        distribution_groups: [
          { id: 'remote', load_ids: [first.id, second.id], feeder_length_m: 2 },
        ],
        parallel_feeders: [
          {
            feeder_id: 'remote',
            alternatives: [mode],
            positive_count: 2,
            negative_count: 1,
            assumption_id: base.installation.assumption_id,
          },
        ],
        operating_cases: [
          { ...base.operating_cases[0]!, hours: 1, active_load_ids: [first.id] },
          { ...base.operating_cases[1]!, hours: 1, active_load_ids: [second.id] },
        ],
      }).candidates[0]!;
      if (!('scenarios' in candidate) || !candidate.scenarios)
        throw new Error(JSON.stringify({ status: candidate.status, issue: candidate.issue }));
      const open = candidate.scenarios.flatMap(({ recommendation, attachment_decisions }) => [
        ...recommendation.options[0]!.passport.decisions.filter(
          (row) => row.status !== 'satisfied' && row.code !== 'project_default_missing',
        ).map(({ id, status, message }) => ({ id, status, message })),
        ...attachment_decisions.filter(({ status }) => status !== 'satisfied'),
      ]);
      expect(candidate.status, JSON.stringify(open)).toBe('satisfied');
      const feeder = candidate.physical_circuits?.find(({ directions }) =>
        directions.some(
          ({ from, to }) =>
            from === 'domain.distribution.house' && to === 'domain.distribution.secondary.remote',
        ),
      );
      expect(feeder?.directions[0]?.continuous_case_currents_a).toEqual([
        50 / (24 - base.installation.maximum_drop_v),
        25 / (24 - base.installation.maximum_drop_v),
      ]);
      expect(feeder?.positive_conductor.length_m).toBe(2);
      expect(feeder?.negative_conductor?.length_m).toBe(2);
      const conductors = candidate.fitted_inventory?.conductors.filter(
        ({ circuit_id }) => circuit_id === feeder?.id,
      );
      expect(conductors?.length).toBe(mode === 'parallel' ? 3 : 2);
      if (mode === 'parallel') {
        expect(feeder?.parallel_feeder?.sharing_basis).toBe('full_circuit_current_per_leg');
        expect(feeder?.parallel_feeder?.additional_legs).toEqual([
          expect.objectContaining({
            conductor: 'positive',
            leg: expect.objectContaining({ length_m: 2 }),
          }),
        ]);
        const leg = feeder!.positive_conductor.resistance!;
        const temperatureFactor =
          1 +
          leg.temperature_coefficient_per_c *
            (feeder!.positive_conductor.conductor_temperature_c! - leg.reference_temperature_c);
        const ohms =
          (leg.resistivity_ohm_mm2_per_m / feeder!.positive_conductor.area_mm2) *
          2 *
          temperatureFactor;
        expect(feeder?.modeled_conductor_loop_ohm).toBeCloseTo(1.5 * ohms);
      }
      expect(candidate.fitted_inventory?.equipment).toContainEqual(
        expect.objectContaining({
          instance_id: 'anchor.domain.distribution.secondary.remote',
        }),
      );
    },
    300_000,
  );
});
