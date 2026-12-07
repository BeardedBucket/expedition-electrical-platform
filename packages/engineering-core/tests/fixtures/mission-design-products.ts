import type { DcDesignInput } from '../../src/dc-system-design.js';
import { designBank, designCorrectedPvRequirements } from './dc-design-products.js';
import { currentAcReference } from './ac-design-products.js';
import { verifySyntheticRecord } from './verification.js';

const range = (min: number, max: number) => ({ min, max });

export function missionReference(options: {
  id: string;
  horizon_h: number;
  initialAboveReserveWh: number;
  bankWh?: number;
  loadW?: number;
  solarBusW?: number;
  batteryA?: number;
  repeat?: boolean;
  sustainableRequired?: boolean;
  vehicle?: boolean;
}): DcDesignInput {
  const original = designCorrectedPvRequirements();
  const { source, solar, ...fixture } = original;
  const { minimum_delivered_energy_wh: _, ...pv } = solar!;
  const { engineering_verification_history: _verification, ...bank } = fixture.catalog.find(
    (record) => record.battery,
  )!;
  const capacityWh = options.bankWh ?? 4800;
  const capacity = designBank(24, capacityWh / 24);
  const selectedBank = verifySyntheticRecord({
    ...bank,
    battery: {
      ...bank.battery!,
      nominal_capacity_ah: capacityWh / 24,
      nominal_energy_wh: capacityWh,
    },
    engineering_profile: capacity.engineering_profile,
    battery_discharge_service: {
      port_id: bank.ports![0]!.id,
      source_ref_ids: [bank.source_refs![0]!.id],
      terminal_voltage_v: range(24, 24),
      cell_temperature_c: range(10, 35),
      soc: range(0.1, 0.8),
      bms: 'permits_discharge',
      continuous_a: options.batteryA ?? 20,
    },
  });
  const load = { ...fixture.loads[0]!, running_power_w: options.loadW ?? 50 };
  const { converter_faults: _unusedConversion, ...installation } = fixture.installation;
  const daylight = options.solarBusW ?? 0;
  const availability = options.vehicle ? { source_available_w: 120 } : {};
  return {
    ...fixture,
    schema_version: 'dc-system-design.v9',
    id: options.id,
    mission: {
      horizon_h: options.horizon_h,
      ...(options.repeat
        ? {
            repeat: {
              assumption_id: fixture.installation.assumption_id,
              maximum_cycles: 6,
              sustainable_required: options.sustainableRequired ?? false,
            },
          }
        : {}),
    },
    loads: [load],
    installation,
    ...(options.vehicle && source ? { source } : {}),
    ...(options.solarBusW === undefined
      ? {}
      : {
          solar: { ...pv, fixed_module_count: 4 },
        }),
    operating_cases: [
      {
        id: 'dark',
        hours: 12,
        active_load_ids: [load.id],
        requested_charge_a: 6,
        ...(options.vehicle ? { source_available_w: 0 } : {}),
        ...(options.solarBusW === undefined ? {} : { solar_available_fraction: 0 }),
      },
      {
        id: 'daylight',
        hours: 12,
        active_load_ids: [load.id],
        requested_charge_a: 6,
        ...availability,
        ...(options.solarBusW === undefined
          ? {}
          : { solar_available_fraction: daylight / (400 * 0.8) }),
      },
    ],
    storage: {
      ...fixture.storage,
      minimum_nominal_energy_wh: capacityWh,
      initial_soc: 0.1 + options.initialAboveReserveWh / capacityWh,
      minimum_soc: 0.1,
      maximum_soc: 0.8,
      charge_efficiency: 1,
      discharge_efficiency: 1,
      acceptance: [{ lower_soc: 0.1, upper_soc: 0.8, max_current_a: 6 }],
      ...(fixture.storage.assembly
        ? { assembly: { ...fixture.storage.assembly, maximum_units: 1 } }
        : {}),
    },
    fixed_equipment: [{ role: 'storage', component_id: selectedBank.id }],
    catalog: fixture.catalog.map((record) => (record.battery ? selectedBank : record)),
    max_design_attempts: 4,
  };
}

export function missionAcReference(
  mode: 'shore-charge' | 'inverter' | 'shore-service' | 'generator-assisted',
  shore: 'available' | 'disconnected' | 'unknown' = 'available',
): DcDesignInput {
  const fixture = missionReference({
    id: 'fictional-' + mode,
    horizon_h: 4,
    initialAboveReserveWh: mode === 'inverter' ? 800 : 100,
  });
  const e5 = currentAcReference('separate');
  const ac = e5.ac!;
  const inverter = mode === 'inverter';
  const charging = mode === 'shore-charge' || mode === 'generator-assisted';
  const generator = mode === 'generator-assisted';
  const useOff = shore === 'disconnected' && !generator;
  const dcLoads = charging ? fixture.loads : [];
  const acLoads = charging ? [] : [ac.loads.find((load) => load.id === 'ac-fan')!];
  return {
    ...fixture,
    loads: dcLoads,
    catalog: [
      ...new Map([...e5.catalog, ...fixture.catalog].map((record) => [record.id, record])).values(),
    ],
    cables: [
      ...new Map([...e5.cables, ...fixture.cables].map((cable) => [cable.id, cable])).values(),
    ],
    ac: {
      ...ac,
      conversion: { inverter, charger: charging },
      sources: {
        ...(inverter ? {} : { shore: ac.sources.shore! }),
        ...(generator ? { generator: ac.sources.generator! } : {}),
      },
      loads: acLoads,
      autonomous_required: inverter,
    },
    operating_cases: [
      {
        id: 'mission',
        hours: 4,
        active_load_ids: dcLoads.map(({ id }) => id),
        requested_charge_a: 2,
        ac: {
          source: inverter ? 'inverter' : generator ? 'generator' : useOff ? 'off' : 'shore',
          ...(shore === 'unknown'
            ? {}
            : {
                available_sources: generator ? ['generator'] : inverter || useOff ? [] : ['shore'],
              }),
          active_load_ids: acLoads.map(({ id }) => id),
          charge_enabled: charging && !useOff,
        },
      },
    ],
  };
}
