import type { ComponentLibraryRecord } from '../../src/component-library.js';
import type { DcDesignInput } from '../../src/dc-system-design.js';
import type { ParallelDcConnection } from '../../src/physical-connections.js';
import { missionAcReference, missionReference } from './mission-design-products.js';
import { verifySyntheticRecord } from './verification.js';

export function revisedFixture(
  record: ComponentLibraryRecord,
  changes: Partial<ComponentLibraryRecord>,
): ComponentLibraryRecord {
  const { engineering_verification_history: _history, ...content } = record;
  return verifySyntheticRecord({ ...content, ...changes });
}

const response = { maximum_a: 55, maximum_s: 0.2 };
const usefulStockId = 'fictional-paired-copper-10';
const heavyStockId = 'fictional-single-copper-25';

export function fittedPort(record: ComponentLibraryRecord, portId: string) {
  const model = record.physical_connection_model!;
  const points = [...record.connection_points!];
  const terminals = [...model.terminals];
  const sourceRef = record.source_refs!.at(-1)!.id;
  const relationships = [...(record.conductive_relationships ?? [])];
  const permissions: ParallelDcConnection[] = [];
  for (const conductor of ['positive', 'negative'] as const) {
    const first = portId + '.' + conductor;
    const second = first + '.1';
    const position = points.find(({ id }) => id === first)!;
    const desired = record.product_role === 'distribution_panel' ? 7 : 2;
    const positions = Array.from({ length: desired }, (_, i) => (i ? first + '.' + i : first));
    for (const id of positions) {
      if (points.some((point) => point.id === id)) continue;
      points.push({ ...position, id });
      terminals.push({ ...terminals.find(({ point_id }) => point_id === first)!, point_id: id });
    }
    const relationshipId = portId + '.' + conductor + '.rail';
    const index = relationships.findIndex(({ id }) => id === relationshipId);
    const relationship = {
      id: relationshipId,
      participants: positions.map((id) => ({ id, kind: 'connection_point' as const })),
      constraints: [
        {
          id: 'carry',
          kind: 'continuous_rating' as const,
          quantity: 'current' as const,
          unit: 'A' as const,
          domain: 'dc' as const,
          value: 80,
        },
        {
          id: 'voltage',
          kind: 'absolute_maximum' as const,
          quantity: 'voltage' as const,
          unit: 'V' as const,
          domain: 'dc' as const,
          value: 60,
        },
      ],
    };
    if (index < 0) relationships.push(relationship);
    else relationships[index] = relationship;
    permissions.push({
      port_id: portId,
      conductor,
      point_ids: [first, second],
      relationship_id: relationshipId,
      disposition: 'permitted',
      source_ref_id: sourceRef,
      fault: {
        working_voltage_v: 60,
        maximum_a2s: 300,
        maximum_s: 0.03,
        maximum_dc_time_constant_ms: 2,
      },
    });
  }
  return revisedFixture(record, {
    ports: record.ports?.map((port) =>
      port.id === portId ? { ...port, voltage_v: { min: 23, max: 25 }, current_a: 65 } : port,
    ),
    conductive_relationships: relationships,
    connection_points: points.map((point) =>
      point.port_id === portId
        ? {
            ...point,
            termination_rating: {
              ...point.termination_rating!,
              area_mm2: { min: 1, max: 25 },
              continuous_a: record.ac_equipment?.inversion && point.id.endsWith('.1') ? 42 : 65,
              withstand_a2s: record.ac_equipment?.inversion ? 300 : 900,
              service_transient: response,
            },
          }
        : point,
    ),
    physical_connection_model: {
      ...model,
      terminals,
      groups: model.groups.map((group) =>
        group.port_id === portId
          ? {
              ...group,
              terminal_ids: terminals
                .filter(({ point_id }) =>
                  points.some(({ id, port_id }) => id === point_id && port_id === portId),
                )
                .map(({ point_id }) => point_id),
            }
          : group,
      ),
      parallel_dc_connections: permissions,
      ...(record.ac_equipment?.inversion
        ? {
            parallel_dc_shutdown: [
              {
                port_id: portId,
                source_ref_id: sourceRef,
                mode: 'detect_open_leg_and_latch_off',
                maximum_current_a: response.maximum_a,
                maximum_response_s: 0.1,
              },
            ],
          }
        : {}),
    },
  });
}

export function sharedInverterReference(
  options: {
    simultaneous?: 'qualified' | 'excessive' | 'missing';
    alternatives?: readonly ('single' | 'parallel')[];
  } = {},
): DcDesignInput {
  const base = missionAcReference('inverter');
  const project = base.installation.assumption_id;
  const pvReference = options.simultaneous
    ? missionReference({
        id: 'fictional-connected-pv',
        horizon_h: 1,
        initialAboveReserveWh: 1_500,
        solarBusW: 0,
      })
    : undefined;
  const solar = pvReference?.solar;
  const remoteLoad = pvReference && { ...pvReference.loads[0]!, running_power_w: 25 };
  const combinedBasis =
    options.simultaneous === 'qualified'
      ? { aggregate: 150, contributions: [90, 85, 72] }
      : { aggregate: 220, contributions: [115, 110, 95] };
  const catalog = base.catalog.map((record) => {
    if (record.id.endsWith('.e5-inverter')) return fittedPort(record, 'dc');
    if (record.product_role === 'distribution_panel' && record.ports?.[0]?.voltage_v === 24)
      return fittedPort(record, record.ports[0].id);
    if (record.product_role === 'solar_charge_controller')
      return revisedFixture(record, {
        integral_source_protection: record.integral_source_protection?.map((row) => ({
          ...row,
          minimum_fault_a: 10,
        })),
      });
    if (!record.battery) return record;
    const updated = fittedPort(record, record.ports![0]!.id);
    return revisedFixture(updated, {
      battery_discharge_service: { ...record.battery_discharge_service!, continuous_a: 65 },
      integral_source_protection: record.integral_source_protection?.map((row) => ({
        ...row,
        minimum_fault_a: 10,
      })),
    });
  });
  const normal = base.cables.find(({ id }) => id === 'fictional-copper-4')!;
  const power = 1_057.5;
  const inverter = catalog.find(({ id }) => id.endsWith('.e5-inverter'))!;
  return {
    ...base,
    schema_version: 'dc-system-design.v11',
    id: 'fictional-high-current-inverter',
    max_design_attempts: 1,
    mission: { horizon_h: 1 },
    ...(solar && remoteLoad
      ? {
          solar_groups: [
            { ...solar, id: 'remote-array' },
            { ...solar, id: 'dark-array' },
          ],
          loads: [remoteLoad],
          distribution_groups: [
            {
              id: 'remote',
              load_ids: [remoteLoad.id],
              feeder_length_m: 2,
              charging_source_id: 'remote-array',
            },
          ],
        }
      : {}),
    ac: {
      ...base.ac!,
      loads: base.ac!.loads.map((load) => ({ ...load, running_w: power })),
      fixed_equipment: { ...base.ac!.fixed_equipment, inverter: inverter.id },
    },
    storage: { ...base.storage, initial_soc: 0.6 },
    operating_cases: [
      {
        ...base.operating_cases[0]!,
        hours: 1,
        ...(solar && remoteLoad
          ? {
              active_load_ids: [remoteLoad.id],
              solar_available_fractions: { 'dark-array': 0, 'remote-array': 0.15625 },
            }
          : {}),
      },
    ],
    parallel_feeders: [
      {
        feeder_id: 'inverter-supply',
        equipment_binding: 'ac.inverter.dc',
        alternatives: options.alternatives ?? ['parallel'],
        positive_count: 2,
        negative_count: 2,
        assumption_id: project,
        ...(options.simultaneous && options.simultaneous !== 'missing'
          ? {
              simultaneous_fault: {
                assumption_id: 'coincident-fault-loop',
                source_contributions: [
                  'storage.dc',
                  'charging.remote-array.dc',
                  'charging.dark-array.dc',
                ].map((source_endpoint_id, i) => ({
                  source_endpoint_id,
                  prospective_a: { min: 15, max: combinedBasis.contributions[i]! },
                })),
                working_voltage_v: { min: 23, max: 25 },
                prospective_a: { min: 80, max: combinedBasis.aggregate },
                dc_time_constant_ms: 1,
                maximum_clearing_s: 0.01,
              },
            }
          : {}),
        shared_current: {
          resistance_assumption_id: 'measured-installed-resistance',
          conductor_temperature_c: { min: 20, max: 30 },
          conductor_profile: {
            area_mm2: 10,
            material: 'copper',
            insulation_type: 'fictional jacket',
            routing: 'individual',
            bundle_size: 1,
          },
          positive_contacts: { min_ohm: 0.0001, max_ohm: 0.0005 },
          negative_contacts: { min_ohm: 0.0001, max_ohm: 0.0003 },
          loss_of_leg_assumption_id: 'commissioned-latched-shutdown',
        },
      },
    ],
    assumptions: [
      ...base.assumptions,
      ...(options.simultaneous && options.simultaneous !== 'missing'
        ? [
            {
              id: 'coincident-fault-loop',
              origin: 'project' as const,
              statement: `Fictional coincident DC fault study for the exact inverter circuit and three named available feed paths, including both installed PV controllers. The study bounds current at any single affected leg and rail at ${combinedBasis.aggregate} A throughout sequential clearing and redistribution within 10 ms. The concurrently attainable individual source ranges depend on common loop impedance. They are not derived by adding individual maximum fault values.`,
            },
          ]
        : []),
      {
        id: 'measured-installed-resistance',
        origin: 'project',
        statement:
          'Fictional fixture measurements bound each complete two-contact resistance over the stated copper, termination, load, routing and temperature envelope. Measured conductor temperatures are bounded between 20 and 30 C in the controlled fixture.',
      },
      {
        id: 'commissioned-latched-shutdown',
        origin: 'project',
        statement:
          'Fictional commissioning opens each fitted positive and negative leg in turn. The inverter monitors all four exact positions, interrupts DC demand within 100 ms and stays unavailable with zero input current until inspection and manual reset. Only one event can occur in that interval.',
      },
    ],
    cables: [
      ...base.cables,
      {
        id: usefulStockId,
        cable: {
          ...normal.cable,
          area_mm2: 10,
          thermal: {
            ...normal.cable.thermal!,
            ampacity_a: 32,
            withstand_a2s: 300,
            service_transient: {
              ...response,
              source: {
                url: 'https://example.com/fictional-cable-control',
                locator: 'Fictional two-leg timed test',
              },
            },
          },
        },
      },
      {
        id: heavyStockId,
        cable: {
          ...normal.cable,
          area_mm2: 25,
          thermal: { ...normal.cable.thermal!, ampacity_a: 65, withstand_a2s: 300 },
        },
      },
    ],
    catalog,
  };
}
export { usefulStockId };
