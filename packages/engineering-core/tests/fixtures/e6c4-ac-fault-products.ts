import type {
  AcAutomaticFaultBasis,
  AcFaultClass,
  AcFaultResponse,
  AcFaultStudy,
} from '../../src/ac-fault-contracts.js';
import type { ComponentLibraryRecord } from '../../src/component-library.js';
import type { DcDesignInput } from '../../src/dc-system-design.js';
import {
  fittedBasis,
  nativeSplitPhaseReference,
  physicalPowerAssistReference,
} from './e6c3-ac-products.js';
import { missionAcReference } from './mission-design-products.js';
import { revisedFixture } from './parallel-conductor-products.js';

export const range = (min: number, max: number) => ({ min, max });
export const acDynamics = 'published_rms_pf_test_conditions';
type Variant = 'shore' | 'split' | 'inverter' | 'assist';
export function fixtureAcFaultStudy(
  assumption_id: string,
  voltage = range(110, 130),
  energy = 65,
): AcFaultStudy {
  return {
    assumption_id,
    prospective_a: range(50, 900),
    working_voltage_v: voltage,
    frequency_hz: range(59, 61),
    power_factor: range(0.5, 0.98),
    dynamics: acDynamics,
    maximum_clearing_s: 0.035,
    let_through: { maximum_a2s: energy, maximum_clearing_s: 0.025 },
  };
}

export function acFaultBreaker(
  record: ComponentLibraryRecord,
  upperInterruption = 1000,
  lowerClearing = 40,
) {
  const spec = record.circuit_protection;
  if (spec?.kind !== 'breaker' || !record.ac_equipment) return record;
  return revisedFixture(record, {
    circuit_protection: {
      ...spec,
      applications: spec.applications.map((app) => ({
        ...app,
        working_voltage_v: 300,
        interruption: {
          ...app.interruption,
          voltage_v: range(100, 260),
          prospective_a: range(1, upperInterruption),
          ac_power_factor: range(0.45, 1),
          ac_fault_dynamics: acDynamics,
        },
        ...(app.total_clearing
          ? {
              total_clearing: {
                ...app.total_clearing,
                voltage_v: range(100, 260),
                prospective_a: range(lowerClearing, 990),
                ac_power_factor: range(0.45, 1),
                ac_fault_dynamics: acDynamics,
                maximum_s: 0.025,
                maximum_a2s: 85,
              },
            }
          : {}),
      })),
    },
  });
}

export function automaticAcReference(variant: Variant): DcDesignInput {
  const base =
    variant === 'split'
      ? nativeSplitPhaseReference()
      : variant === 'assist'
        ? physicalPowerAssistReference()
        : missionAcReference(variant === 'shore' ? 'shore-service' : 'inverter');
  const catalog = base.catalog.map((record) => {
    const profile = record.ac_equipment;
    const isolation = profile?.power_assist?.input_fault_isolation;
    return isolation && profile?.power_assist
      ? revisedFixture(record, {
          ac_equipment: {
            ...profile,
            power_assist: {
              ...profile.power_assist,
              input_fault_isolation: {
                ...isolation,
                input_prospective_a: range(50, 850),
                output_prospective_a: range(50, 950),
              },
            },
          },
        })
      : acFaultBreaker(record);
  });
  const ac = base.ac!;
  const assumption = base.installation.assumption_id;
  const classes: AcFaultClass[] =
    variant === 'split'
      ? ['l1_neutral', 'l2_neutral', 'l1_l2', 'l1_pe', 'l2_pe']
      : ['l1_neutral', 'l1_pe'];
  const sources: AcFaultResponse[] = [];
  for (const record of catalog) {
    const role = record.ac_equipment?.role;
    if (
      !role ||
      !(
        (role === 'shore' && variant !== 'inverter') ||
        (role === 'inverter' && (variant === 'inverter' || variant === 'split')) ||
        (role === 'combined' && variant === 'assist')
      )
    )
      continue;
    for (const fault_class of classes) {
      const ll = fault_class === 'l1_l2';
      const mode = role === 'shore' ? role : 'inverter';
      const voltage_v = ll ? range(240, 240) : range(120, 120);
      const equipmentProjectId = ac.installation.assumption_id;
      sources.push({
        assumption_id: assumption,
        source_instance_id: 'ac.' + role,
        component_id: record.id,
        port_id: mode === 'shore' ? 'source' : 'output',
        mode,
        fault_class,
        voltage_v,
        frequency_hz: range(60, 60),
        available_s: 0.04,
        dynamics: acDynamics,
        upstream_protection: {
          ...fixtureAcFaultStudy(equipmentProjectId, ll ? range(235, 245) : range(115, 125)),
          prospective_a: range(40, 1000),
        },
        response:
          variant === 'inverter'
            ? {
                kind: 'current_limited_output',
                prospective_a: range(80, 105),
                compliance_voltage_v: range(0, 8),
                power_factor: range(0.7, 0.9),
                recovery: 'latched',
                upper_exposure: { maximum_a2s: 72, maximum_clearing_s: 0.035 },
              }
            : {
                kind: 'series_voltage_source',
                internal: ll
                  ? { resistance_ohm: range(0.22, 0.25), reactance_ohm: range(0.24, 0.28) }
                  : {
                      resistance_ohm: mode === 'shore' ? range(0.12, 0.16) : range(0.16, 0.2),
                      reactance_ohm: range(0.09, 0.12),
                    },
              },
      });
    }
  }
  const limits = { working_voltage_v: 300, maximum_clearing_s: 0.055, withstand_a2s: 900 };
  const basis: AcAutomaticFaultBasis = {
    version: 'automatic-ac-fault-basis.v1',
    assumption_id: assumption,
    ...(variant === 'assist'
      ? {
          assist_output_study: {
            // The fictional study applies to all named output-side faults in this
            // exact layout and to both source states through total clearing.
            scope_digest: 'sha256:5625b7af896170e0acf83f7606d7c38e5137f8a754b9594399e3a29325f9ea1b',
            interruption: 'joint_envelope_through_total_clearing' as const,
            nonshared_let_through: { maximum_a2s: 90, maximum_clearing_s: 0.025 },
            study: {
              ...fixtureAcFaultStudy(assumption, range(116, 124), 140),
              prospective_a: range(550, 900),
            },
          },
        }
      : {}),
    frequency_hz: range(59, 61),
    ambient_c: range(15, 25),
    conductor_temperature_c: range(15, 85),
    maximum_clearing_s: 0.04,
    cases: classes.map((fault_class) => ({
      id: fault_class,
      fault_class,
      fault: { kind: 'bolted' },
      qualification: 'automatic_required',
    })),
    sources,
    cables: base.cables
      .filter(({ cable }) => cable.ac_impedance_ohm_per_m !== undefined)
      .map(({ id, cable }) => ({
        cable_id: id,
        area_mm2: cable.area_mm2,
        material: cable.material,
        resistance_ohm_per_m: range(0.001, 0.0015),
        reactance_ohm_per_m: range(0.0005, 0.0008),
      })),
    field_contacts: [
      {
        mating_family: 'fictional compression terminal',
        material: 'copper',
        impedance: {
          resistance_ohm: range(0.0001, 0.00015),
          reactance_ohm: range(0.00005, 0.00007),
        },
        ...limits,
      },
    ],
    passive_paths: catalog.flatMap((record) =>
      !record.ac_equipment
        ? []
        : (record.conductive_relationships ?? []).map(({ id }) => ({
            component_id: record.id,
            relationship_id: id,
            ...limits,
            impedance: {
              resistance_ohm: range(0.0002, 0.00025),
              reactance_ohm: range(0.0001, 0.00012),
            },
          })),
    ),
  };
  const inputs = {
    ...base,
    schema_version: 'dc-system-design.v18' as const,
    catalog,
    automatic_ac_fault_basis: basis,
    max_design_attempts: 1,
  };
  return { ...inputs, fitted_operation: base.fitted_operation ?? fittedBasis(inputs) };
}
