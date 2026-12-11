import type { ComponentLibraryRecord } from '../../src/component-library.js';
import type { DcDesignInput } from '../../src/dc-system-design.js';
import { designHistoricalDcSystems } from './historical-operating-evaluation.js';
import type {
  ProposedInstallation,
  Millimetres3,
} from '../../src/practical-installation-contracts.js';
import { coordinatedSplitReference } from './e6d-ac-products.js';
import { qualifiedParallelReference } from './e6d-completion-products.js';
import { designCorrectedPvRequirements } from './dc-design-products.js';
import { verifySyntheticRecord } from './verification.js';

export const premise = 'fictional.proposed-installation';
export const primary = 'ac.inverter';
export const line = 'ac.branch.l1-native.output.ac_line';
export const neutral = 'ac.branch.l1-native.output.ac_neutral';
export const earth = 'ac.branch.l1-native.output.protective_earth';
export const location = 'fictional-electrical-panel';
export const controlOutgoing = 'branch-protector.controls.out:positive';
export const controlReturn = 'branch-protector.controls.out:negative';
const origin: Millimetres3 = [0, 0, 0];

export function publishedInstallationFixture(
  record: ComponentLibraryRecord,
  override: Partial<ComponentLibraryRecord> = {},
): ComponentLibraryRecord {
  const { engineering_verification_history: _, ...body } = record;
  const locator = {
    id: 'fictional.e9-installation-publication',
    title: 'Project-authored fictional E9 equipment installation schedule',
    content_hash: 'sha256:' + '6'.repeat(64),
    fact_ids: ['mounting', 'connection', 'thermal', 'kit'],
  };
  return verifySyntheticRecord({
    ...body,
    source_refs: [...(record.source_refs ?? []).filter(({ id }) => id !== locator.id), locator],
    dimensions_mm: { x: 40, y: 30, z: 20 },
    weight_kg: 1.5,
    installation_requirements: {
      version: 'equipment-installation-requirements.v2' as const,
      source_ref_ids: [locator.id],
      mounting: {
        orientations: [
          {
            id: 'base-down',
            body_axis_order: 'xyz' as const,
            surface_kinds: ['cabinet-floor'],
            clearances: [
              {
                id: 'duty-clearance',
                purpose: 'operation' as const,
                before_mm: [0, 0, 0] as const,
                after_mm: [15, 0, 0] as const,
                requirement: 'mandatory' as const,
              },
              {
                id: 'service-clearance',
                purpose: 'cover_removal' as const,
                before_mm: [0, 0, 0] as const,
                after_mm: [0, 0, 25] as const,
                requirement: 'mandatory' as const,
              },
            ],
          },
        ],
      },
      thermal:
        record.ac_equipment?.role === 'inverter'
          ? {
              operating_ambient_c: { min: 5, max: 50 },
              allowed_airflow: ['crossflow'],
              allowed_enclosures: ['ventilated'],
              heat_rejection: [{ mode_id: 'inverter', maximum_w: 140 }],
              output_limits: [
                { ambient_c: { min: 5, max: 30 }, maximum_w: 1800 },
                { ambient_c: { min: 31, max: 50 }, maximum_w: 100 },
              ],
            }
          : record.product_role === 'solar_charge_controller'
            ? {
                operating_ambient_c: { min: 5, max: 50 },
                allowed_airflow: ['crossflow'],
                allowed_enclosures: ['ventilated'],
                heat_rejection: [{ mode_id: 'operating', maximum_w: 46 }],
              }
            : ('not_applicable' as const),
      terminations:
        record.connection_points?.map(({ id, termination_rating, connection_kind }) => ({
          point_id: id,
          construction: 'fixture-terminal',
          permitted_terminations: ['fixture-compression'],
          required_fasteners: [],
          torque_applicability:
            termination_rating?.torque_nm && connection_kind !== 'mating_connector'
              ? ('required' as const)
              : ('not_applicable' as const),
        })) ?? [],
      required_parts: [],
      settings:
        record.ac_equipment?.role === 'inverter'
          ? [
              {
                id: 'coordination-role',
                setting: { kind: 'choice' as const, values: ['primary', 'secondary'] },
                electrical_binding: { kind: 'ac_coordination_role' as const },
                dependencies: [
                  {
                    setting_id: 'transfer-output',
                    value: 'enabled',
                    when: { source_modes: ['inverter' as const] },
                  },
                ],
              },
              {
                id: 'transfer-output',
                setting: { kind: 'choice' as const, values: ['enabled', 'disabled'] },
              },
            ]
          : [],
      inspection: ['measurement' as const],
      ...(record.ac_equipment?.role === 'inverter'
        ? {
            inspection_measurement: { unit: 'V', accepted_range: { min: 119, max: 121 } },
          }
        : {}),
    },
    ...override,
  });
}

function preparedPlan(base: DcDesignInput): { input: DcDesignInput; plan: ProposedInstallation } {
  const designed = designHistoricalDcSystems(base).candidates[0]!;
  if (!('scenarios' in designed) || !designed.scenarios || !designed.fitted_inventory)
    throw Error('The reference baseline must produce a fitted system: ' + designed.issue);
  const { equipment, conductors } = designed.fitted_inventory;
  const catalog = base.catalog.map((record) => publishedInstallationFixture(record));
  const placements = equipment.map(({ instance_id, component_id }, i) => ({
    instance_id,
    component_id,
    location_id: location,
    orientation_id: 'base-down',
    origin_mm: [20 + 60 * i, 10, 0] as Millimetres3,
  }));
  const plan: ProposedInstallation = {
    version: 'proposed-installation.v2',
    id: 'ventilated-panel',
    assumption_id: premise,
    locations: [
      {
        id: location,
        surface_kind: 'cabinet-floor',
        volume: { origin_mm: origin, size_mm: [equipment.length * 60 + 200, 100, 100] },
        obstructions: [{ id: 'latch', volume: { origin_mm: [800, 50, 0], size_mm: [50, 10, 20] } }],
        thermal: {
          ambient_c: { min: 15, max: 30 },
          airflow: 'crossflow',
          enclosure: 'ventilated',
          cooling_capacity: [
            { mode_id: 'inverter', maximum_w: 320, assumption_id: premise },
            { mode_id: 'operating', maximum_w: 125, assumption_id: premise },
          ],
        },
      },
    ],
    placements,
    fixed_placements: placements.filter(
      ({ instance_id }) =>
        instance_id === 'storage' ||
        (instance_id.startsWith('storage.string-') && instance_id.includes('.unit-')),
    ),
    retained_instance_ids: placements
      .filter(
        ({ instance_id }) =>
          instance_id === 'storage' ||
          (instance_id.startsWith('storage.string-') && instance_id.includes('.unit-')),
      )
      .map(({ instance_id }) => instance_id),
    routes: conductors.map(({ conductor_id, leg }) => ({
      conductor_id,
      assumption_id: premise,
      length: { kind: 'proposed', one_way_m: conductor_id === line ? 2.5 : leg.length_m },
      location_ids: [location],
    })),
    terminations: conductors.flatMap(({ conductor_id, endpoints }) =>
      endpoints.flatMap(({ endpoint_id, point_id }) =>
        point_id
          ? [
              {
                conductor_id,
                endpoint_id,
                point_id,
                construction: 'fixture-compression',
              },
            ]
          : [],
      ),
    ),
    settings: placements
      .filter(({ instance_id }) => [primary, primary + '.secondary'].includes(instance_id))
      .flatMap(({ instance_id, component_id }) => [
        {
          instance_id,
          component_id,
          setting_id: 'coordination-role',
          proposed: instance_id === primary ? 'primary' : 'secondary',
        },
        { instance_id, component_id, setting_id: 'transfer-output', proposed: 'enabled' },
      ]),
    fitted_parts: [],
    purchasing: [
      ...equipment.map(({ instance_id }, i) => ({
        item_id: instance_id,
        source: { reference: 'Fictional project quote' },
        package: { unit: 'each' as const, quantity: 1 },
        ...(i < 5 ? { price: { currency: 'USD', per_package: 15 }, package_mass_kg: 1.8 } : {}),
      })),
      ...conductors.map(({ conductor_id }) => ({
        item_id: conductor_id,
        source: { reference: 'Fictional project cable quote' },
        package: { unit: 'm' as const, quantity: 1 },
        cut_allowance_m: 0.2,
        installed_mass_per_unit_kg: 0.05,
      })),
    ],
    commissioning: [],
  };
  return { input: { ...base, catalog, max_design_attempts: 2 }, plan };
}

export const e9AcReference = () => preparedPlan(qualifiedParallelReference());
export const e9MixedSplitReference = () => preparedPlan(coordinatedSplitReference());

export function e9PvReference(): { input: DcDesignInput; plan: ProposedInstallation } {
  const base = designCorrectedPvRequirements(false, true);
  const prepared = preparedPlan({
    ...base,
    schema_version: 'dc-system-design.v10',
    mission: { horizon_h: base.operating_cases.reduce((hours, row) => hours + row.hours, 0) },
    max_design_attempts: 2,
  });
  const kitOwner = prepared.plan.placements.find(
    ({ instance_id }) => instance_id === 'charging.solar',
  )!;
  const clip = 'fixture.aster.e9-mounting-clip';
  const sleeve = 'fixture.aster.e9-extra-sleeve';
  const catalog = prepared.input.catalog.map((record) =>
    record.id !== kitOwner.component_id
      ? record
      : publishedInstallationFixture(record, {
          installation_requirements: {
            ...record.installation_requirements!,
            required_parts: [
              { id: 'clip', component_id: clip, quantity: 1, kind: 'mounting_hardware' },
              { id: 'sleeve', component_id: sleeve, quantity: 2, kind: 'accessory' },
            ],
            kit: {
              contents: [{ id: 'clips', component_id: clip, quantity: 2, kind: 'kit_part' }],
              mass_basis: 'assembly_includes_constituents',
            },
          },
        }),
  );
  const cables = prepared.input.cables.map((entry) => {
    if (entry.assembly_component_id || !entry.cable.thermal) return entry;
    const { cable } = entry;
    const thermal = cable.thermal!;
    const installed = {
      environment: 'fixture-open',
      current_carrying_conductors: 1,
      insulation_temperature_c: 90,
    };
    const publication = {
      assumption_id: premise,
      source: {
        url: 'https://example.invalid/fixtures/thermal',
        locator: 'Fictional cable installation test matrix',
      },
      material: cable.material,
      area_mm2: cable.area_mm2,
      insulation_type: cable.insulation_type,
      terminal_temperature_basis_c: thermal.terminal_temperature_basis_c,
      ambient_c: { min: 15, max: 30 },
      conductor_temperature_c: { min: 15, max: 30 },
      base_ampacity_a: thermal.ampacity_a,
    };
    return {
      ...entry,
      cable: {
        ...cable,
        thermal: {
          ...thermal,
          ampacity_correction: {
            version: 'scoped-conductor-ampacity.v1' as const,
            installed,
            publications: [
              {
                ...publication,
                installation: installed,
                routing: thermal.routing,
                bundle_size: thermal.bundle_size,
                factor: 1,
              },
              {
                ...publication,
                installation: {
                  ...installed,
                  environment: 'fixture-conduit',
                  current_carrying_conductors: 2,
                },
                routing: 'conduit',
                bundle_size: 2,
                factor: 0.5,
              },
              {
                ...publication,
                installation: {
                  ...installed,
                  environment: 'fixture-insulated-conduit',
                  current_carrying_conductors: 2,
                },
                routing: 'conduit',
                bundle_size: 2,
                factor: 0.1,
              },
            ],
          },
        },
      },
    };
  });
  return {
    input: { ...prepared.input, catalog, cables },
    plan: {
      ...prepared.plan,
      id: 'photovoltaic-installation',
      fitted_parts: [
        {
          owner_instance_id: kitOwner.instance_id,
          requirement_id: 'clip',
          component_id: clip,
          quantity: 1,
          included_from: { owner_instance_id: kitOwner.instance_id, constituent_id: 'clips' },
        },
        {
          owner_instance_id: kitOwner.instance_id,
          requirement_id: 'sleeve',
          component_id: sleeve,
          quantity: 2,
        },
      ],
      purchasing: [
        ...prepared.plan.purchasing,
        {
          item_id: 'part:' + JSON.stringify([kitOwner.instance_id, 'sleeve']),
          source: { reference: 'Fictional mounting hardware quote' },
          package: { unit: 'each', quantity: 3 },
          price: { currency: 'USD', per_package: 8 },
        },
      ],
    },
  };
}

export function bundledPvAlternative(plan: ProposedInstallation): ProposedInstallation {
  return {
    ...plan,
    id: 'photovoltaic-conduit-installation',
    routes: plan.routes.map((route) =>
      route.conductor_id === controlOutgoing || route.conductor_id === controlReturn
        ? {
            ...route,
            bundle_id: 'controls-conduit',
            bundle_size: 2,
            current_carrying_count: 2,
            routing: 'conduit',
            environment: 'fixture-conduit',
            length:
              route.conductor_id === controlOutgoing
                ? { kind: 'measured', one_way_m: 2 }
                : route.length,
          }
        : route,
    ),
  };
}

export function compactPanelAlternative(input: DcDesignInput, plan: ProposedInstallation) {
  const owner = 'anchor.demand.controls';
  const pocket = 'controls-access-pocket';
  const placed = plan.placements.find(({ instance_id }) => instance_id === owner)!;
  const original = input.catalog.find(({ id }) => id === placed.component_id)!;
  const compactPanel = publishedInstallationFixture(
    { ...original, id: 'fixture.aster.zz-e9-compact-panel', model: 'Fictional compact panel' },
    { dimensions_mm: { x: 40, y: 30, z: 20 } },
  );
  const tallPanel = publishedInstallationFixture(original, {
    dimensions_mm: { x: 40, y: 30, z: 120 },
  });
  const scopedRoutes = new Set(
    plan.terminations
      .filter(({ endpoint_id }) => endpoint_id === 'demand.controls' || endpoint_id === owner)
      .map(({ conductor_id }) => conductor_id),
  );
  const alternative: ProposedInstallation = {
    ...plan,
    id: 'compact-controls-panel',
    locations: [
      ...plan.locations.map((row) => ({
        ...row,
        volume: { ...row.volume, size_mm: [row.volume.size_mm[0], row.volume.size_mm[1], 200] },
      })),
      {
        id: pocket,
        surface_kind: 'cabinet-floor',
        volume: { origin_mm: origin, size_mm: [100, 100, 80] },
        obstructions: [],
      },
    ],
    placements: plan.placements.filter(({ instance_id }) => instance_id !== owner),
    placement_search: [{ instance_id: owner, allowed_location_ids: [pocket] }],
    routes: plan.routes.map((row) =>
      scopedRoutes.has(row.conductor_id)
        ? { ...row, location_ids: [...row.location_ids, pocket] }
        : row,
    ),
  };
  return {
    owner,
    compactPanelId: compactPanel.id,
    input: {
      ...input,
      catalog: [
        ...input.catalog.map((row) => (row.id === tallPanel.id ? tallPanel : row)),
        compactPanel,
      ],
      max_design_attempts: 2,
      installation_alternatives: [alternative],
    } satisfies DcDesignInput,
  };
}
