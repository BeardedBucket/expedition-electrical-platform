import { designTerminalRating, hasTerminalRating } from './terminal-rating-applicability.js';
import {
  architectureGenerationPolicy,
  generateArchitectures,
  type ArchitectureCandidate,
  type ArchitectureGenerationResult,
} from './architecture-generation.js';
import type { AcArrangement, AcOperatingFlow } from './ac-design-contracts.js';
import {
  acChargerSource,
  acOperatingFlow,
  acPointInventory,
  planAcPoint,
  validateAcRequirements,
} from './ac-design-operating.js';
import { acInstallationInventory, fitAcSystem, qualifiedAcProfile } from './ac-design-fitting.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import { hasPublishedPvOperatingBasis } from './pv-operating-voltage-publication.js';
import { conversionPowerToCurrent } from './calculations.js';
import {
  applicableDirectionalDuty,
  directionalDesignAmbient,
  directionalDcRating,
  hasDirectionalScope,
  type InstalledDcConversionPoint,
} from './directional-dc-conversion.js';
import { evaluateChargingBus } from './charging-control.js';
import {
  assessDesignMission,
  assessProjectedDesignMission,
  storageReserveMargin,
  unestablishedSources,
  type MissionProjection,
} from './dc-design-mission.js';
import { missionBatteryLimit } from './mission-storage.js';
import {
  currentFittedOperatingModel,
  exactOperatingSnapshot,
  usesCorrectedFittedOperatingModel,
} from './fitted-operating-model.js';
import { fittedDcOperation } from './dc-design-fitted-operation.js';
import { planWithFittedAcLoss } from './ac-fitted-operation.js';
import { eventServiceInterval } from './scheduled-service-occurrence.js';
import type { ComponentLibraryRecord } from './component-library.js';
import {
  isInstalledDesign,
  usesExactPv,
  usesCurrentAc,
  usesMissionDesign,
  usesProjectedMission,
  usesExpandedFit,
  usesFittedOperation,
  usesCompleteFittedProof,
  usesAutomaticDcFaults,
  usesPhysicalDcFaultSites,
  usesProtectionCoordination,
  usesReconciledProtectionEvidence,
  usesAutomaticAcFaults,
  usesCompleteAcFaults,
  usesPracticalAc,
  usesCompletedPracticalAc,
  usesBroaderAc,
  usesExactBroaderAc,
  solarRequirement,
  solarRequirements,
  type DcDesignSolar,
  type DcDesignInput,
  type DcDemandCase,
} from './dc-system-design-contracts.js';
import {
  evaluateSolarArray,
  pvTerminalChoices,
  solarArrayChoices,
  withSolarSource,
  type DcSolarArrayChoice,
} from './dc-system-design-pv.js';
import {
  designSources,
  proposeDcDispatch,
  qualifyDcSource,
  sourceAvailability,
} from './dc-system-design-operating.js';
import {
  planDcStorageAssembly,
  storageAlternatives,
  storageAssemblyDuty,
  storageUnit,
} from './dc-system-design-storage.js';
import {
  fitDcDesign,
  wirePeaks,
  fitDcPvArray,
  fitDcStorageInterconnections,
} from './dc-system-design-fitting.js';
import { searchDcDesign, type ChooseDesignOption } from './dc-system-design-search.js';
import type { FunctionalEngineeringContext } from './engineering-functions.js';
import {
  simulateEnergyTrajectory,
  type EnergyStore,
  type OperationalCause,
  type OperationalSlice,
} from './operational-plan.js';
import {
  pureSeriesPortVoltageBasis,
  statusOf,
  usesPureSeriesPortVoltage,
} from './nominal-domain-semantics.js';
import {
  hasPortRecommendations,
  portRecommendationInterpretation,
} from './logical-port-recommendations.js';
import { passportDigest, serializePassportValue } from './portable-json.js';
import {
  bindProductSelection,
  evaluateProductSelection,
  type ProductSelectionResult,
  type SelectedRoleBinding,
} from './product-selection.js';
import { evaluateRecommendation } from './recommendation.js';
import { fittedDesignInventory } from './dc-design-inventory.js';
import { materializePlacement } from './installation-placement.js';
import { conductorSizingAdvisories } from './installation-conductor-advisory.js';
import {
  installationPreferenceFacts,
  practicalRecommendation,
} from './installation-recommendation.js';
import { assertRecommendationSchema } from './recommendation-validation.js';

export type * from './dc-system-design-contracts.js';
export type * from './ac-design-contracts.js';
export type * from './ac-fault-contracts.js';

type Case = DcDesignInput['operating_cases'][number];
type FixedRoles = NonNullable<Parameters<typeof evaluateProductSelection>[0]['fixed_existing']>;
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const dc = (nominal_voltage_v: number) => ({ kind: 'dc' as const, nominal_voltage_v });
const nonnegative = (n: number) => Number.isFinite(n) && n >= 0;
const positive = (n: number) => nonnegative(n) && n > 0;

function unique(ids: readonly string[]) {
  return (
    ids.every((id) => typeof id === 'string' && id.trim().length > 0) &&
    new Set(ids).size === ids.length
  );
}

function validate(input: DcDesignInput) {
  if (input.installation_alternatives) {
    const alternatives = input.installation_alternatives;
    const version = alternatives[0]?.version;
    const fixed = serializePassportValue(alternatives[0]?.fixed_placements ?? []);
    const retained = serializePassportValue(alternatives[0]?.retained_instance_ids ?? []);
    if (
      !usesExpandedFit(input) ||
      !unique(alternatives.map(({ id }) => id)) ||
      alternatives.some(
        (plan) =>
          plan.version !== version ||
          serializePassportValue(plan.fixed_placements) !== fixed ||
          serializePassportValue(plan.retained_instance_ids ?? []) !== retained ||
          !unique(plan.routes.map(({ conductor_id }) => conductor_id)),
      )
    )
      throw new TypeError(
        'Installation alternatives require expanded fitting, unique identities and common fixed equipment.',
      );
  }
  const standardsCircuits = input.standards_plan?.circuits ?? [];
  const protectedFeeders = input.protected_feeders ?? [];
  if (
    protectedFeeders.length &&
    (input.automatic_dc_fault_basis?.version !== 'automatic-dc-fault-basis.v4' ||
      !usesPhysicalDcFaultSites(input) ||
      !usesFittedOperation(input) ||
      !unique(protectedFeeders.map(({ feeder_id }) => feeder_id)) ||
      protectedFeeders.some(
        ({ feeder_id }) =>
          (feeder_id === 'main'
            ? !input.loads.length
            : !input.distribution_groups?.some(({ id }) => id === feeder_id)) ||
          input.parallel_feeders?.some((row) => row.feeder_id === feeder_id),
      ))
  )
    throw new TypeError('Protected feeders require exact, distinct fitted radial feeder scopes.');
  if (
    input.loads.some(
      ({ tested_protection_combination }) =>
        tested_protection_combination &&
        !protectedFeeders.some(
          ({ feeder_id }) => feeder_id === tested_protection_combination.feeder_id,
        ),
    )
  )
    throw new TypeError('Tested protection requires its exact selected feeder scope.');

  const scopedCircuits = [
    ...input.loads.map((load) => ({ id: load.standards_circuit_id, scope: 'branch' })),
    ...protectedFeeders.map((feeder) => ({ id: feeder.standards_circuit_id, scope: 'feeder' })),
  ]
    .filter(({ id }) => id !== undefined)
    .map((row) => ({ ...row, domain: 'dc' }))
    .concat(
      (input.ac?.standards_circuits ?? []).map(({ circuit_id, scope }) => ({
        id: circuit_id,
        scope,
        domain: 'ac',
      })),
    );
  const scopedIds = scopedCircuits.map(({ id }) => id);
  if (
    (input.standards_plan && (!isInstalledDesign(input) || !scopedIds.length)) ||
    new Set(scopedIds).size !== scopedIds.length ||
    !unique(
      (input.ac?.standards_circuits ?? []).map(
        ({ protection_instance_id }) => protection_instance_id,
      ),
    ) ||
    standardsCircuits.length !== scopedIds.length ||
    standardsCircuits.some(
      ({ id, scope, domain }) =>
        !scopedCircuits.some(
          (row) => row.id === id && row.scope === scope && row.domain === domain,
        ),
    )
  )
    throw new TypeError(
      'Each design standards circuit must bind one exact fitted DC or AC protection requirement.',
    );
  validateAcRequirements(input);
  const basis = input.installation;
  const sources = designSources(input);
  const mission = usesMissionDesign(input);
  const additional = (input.additional_sources ?? []).map(({ id }) => id);
  const solarGroups = solarRequirements(input);
  const parallelFeeders = input.parallel_feeders ?? [];
  const fractionsValid = (point: Pick<Case, 'solar_available_fractions'>) =>
    Object.entries(point.solar_available_fractions ?? {}).every(
      ([id, fraction]) =>
        solarGroups.some((group) => group.id === id) && nonnegative(fraction) && fraction <= 1,
    );
  const version2 = input.schema_version !== 'dc-system-design.v1';
  const validAvailability = (values: Readonly<Record<string, number>> | undefined) =>
    mission
      ? Object.entries(values ?? {}).every(
          ([id, watts]) => additional.includes(id) && nonnegative(watts),
        )
      : (values !== undefined ||
          ((input.solar !== undefined || input.ac !== undefined) && additional.length === 0)) &&
        Object.keys(values ?? {}).length === additional.length &&
        additional.every(
          (id) => values !== undefined && Object.hasOwn(values, id) && nonnegative(values[id]!),
        );
  // Operational replay embeds one exact selection and proof per case. These
  // conservative work bounds cap that portable expansion independently of
  // Phase 4's architecture search and Phase 6's per-recommendation budget.
  if (
    input.distribution_groups?.some(({ id }) => id === 'main') ||
    (!usesExpandedFit(input) &&
      solarGroups.some(({ existing, fixed_layout }) => existing || fixed_layout)) ||
    (input.operating_cases.some(
      (point) =>
        point.solar_available_fractions !== undefined ||
        point.changes?.some((change) => change.solar_available_fractions !== undefined),
    ) &&
      !input.solar_groups) ||
    (input.solar_groups !== undefined &&
      input.operating_cases.some(
        (point) =>
          point.solar_available_fraction !== undefined ||
          point.changes?.some((change) => change.solar_available_fraction !== undefined),
      )) ||
    !unique(parallelFeeders.map(({ feeder_id }) => feeder_id)) ||
    !unique(
      parallelFeeders.flatMap(({ equipment_binding }) =>
        equipment_binding ? [equipment_binding] : [],
      ),
    ) ||
    parallelFeeders.some(
      (feeder) =>
        (feeder.positive_count === 1 && feeder.negative_count === 1) ||
        ((feeder.feeder_id === 'main'
          ? input.loads.length === 0
          : !input.distribution_groups?.some(({ id }) => id === feeder.feeder_id)) &&
          ((input.schema_version !== 'dc-system-design.v11' &&
            !usesFittedOperation(input) &&
            !usesAutomaticDcFaults(input)) ||
            !feeder.equipment_binding)),
    ) ||
    (input.mission?.repeat &&
      !input.assumptions.some(
        (row) =>
          row.id === input.mission!.repeat!.assumption_id &&
          row.origin === 'project' &&
          row.statement.trim(),
      )) ||
    !unique([
      input.id,
      ...sources.map(({ id }) => id),
      ...solarGroups.map(({ id }) => id),
      ...(mission && input.ac ? Object.keys(input.ac.sources) : []),
    ]) ||
    (usesExpandedFit(input) &&
      solarGroups.some(
        (group) =>
          (group.existing?.controller && !group.fixed_controller_id) ||
          (group.existing?.modules && (!group.fixed_module_id || !group.fixed_layout)),
      )) ||
    solarGroups.some(
      ({ cell_conditions, string_fault }) =>
        (cell_conditions !== undefined && cell_conditions.cold_c > cell_conditions.hot_c) ||
        (string_fault !== undefined &&
          (string_fault.prospective_a.min > string_fault.prospective_a.max ||
            string_fault.working_voltage_v.min > string_fault.working_voltage_v.max)),
    ) ||
    (input.solar_groups !== undefined &&
      input.operating_cases.some(
        (point) =>
          !fractionsValid(point) || point.changes?.some((change) => !fractionsValid(change)),
      )) ||
    (version2 &&
      ((!mission && !input.solar && !input.ac && additional.length < 1) ||
        sources.some(
          (source) =>
            !positive(source.voltage_v) ||
            !positive(source.maximum_current_a) ||
            (source.voltage_range_v &&
              (source.voltage_range_v.min > source.voltage_v ||
                source.voltage_range_v.max < source.voltage_v)),
        ) ||
        !unique((basis.converter_faults ?? []).map((row) => row.load_id)) ||
        basis.converter_faults?.some(
          (row) => !input.loads.some((load) => load.id === row.load_id),
        ) ||
        !unique(
          (input.storage.assembly?.sharing ?? []).map((row) => String(row.available_strings)),
        ) ||
        [
          basis.storage_fault,
          basis.combined_house_fault,
          ...(basis.converter_faults ?? []).map((row) => row.output),
          ...sources.flatMap((source) => [source.input_fault, source.output_fault]),
        ].some(
          (fault) =>
            fault &&
            (fault.prospective_a.min > fault.prospective_a.max ||
              fault.working_voltage_v.min > fault.working_voltage_v.max),
        ) ||
        input.operating_cases.reduce((sum, row) => sum + 1 + (row.changes?.length ?? 0), 0) > 24 ||
        input.operating_cases.some(
          (row) =>
            !validAvailability(row.additional_source_available_w) ||
            row.changes?.some(
              (change, i, list) =>
                change.offset_h <= (list[i - 1]?.offset_h ?? 0) ||
                change.offset_h >= row.hours ||
                (mission && !input.source && (change.source_available_w ?? 0) > 0) ||
                (change.additional_source_available_w !== undefined &&
                  !validAvailability(change.additional_source_available_w)) ||
                change.active_load_ids?.some((id) => !input.loads.some((load) => load.id === id)),
            ),
        ))) ||
    !input.house_voltages_v.length ||
    input.house_voltages_v.length > 8 ||
    new Set(input.house_voltages_v).size !== input.house_voltages_v.length ||
    !input.house_voltages_v.every(positive) ||
    (!input.loads.length && !(mission && input.ac)) ||
    input.loads.length > 24 ||
    !input.operating_cases.length ||
    input.operating_cases.length > 24 ||
    input.catalog.length > 128 ||
    !input.cables.length ||
    input.cables.length > 12 ||
    !unique(input.loads.map((row) => row.id)) ||
    !unique(input.operating_cases.map((row) => row.id)) ||
    !unique(input.catalog.map((row) => row.id)) ||
    !unique(input.assumptions.map((row) => row.id)) ||
    !unique(input.cables.map((row) => row.id)) ||
    !input.assumptions.some((a) => a.id === basis.assumption_id && a.origin === 'project') ||
    ![
      basis.feeder_length_m,
      basis.converter_lead_length_m,
      basis.source_lead_length_m,
      basis.maximum_drop_v,
      basis.source_to_protector_length_m,
      ...(input.source ? [input.source.voltage_v, input.source.maximum_current_a] : []),
      input.storage.minimum_nominal_energy_wh,
    ].every(positive) ||
    !Number.isFinite(basis.ambient_c) ||
    (basis.fault && basis.fault.prospective_a.min > basis.fault.prospective_a.max) ||
    (basis.overload && basis.overload.current_a.min > basis.overload.current_a.max) ||
    ![input.storage.initial_soc, input.storage.minimum_soc].every(
      (n) => nonnegative(n) && n <= 1,
    ) ||
    input.storage.minimum_soc > input.storage.initial_soc ||
    input.storage.maximum_soc < input.storage.initial_soc ||
    input.storage.maximum_soc <= input.storage.minimum_soc ||
    ![
      input.storage.usable_fraction,
      input.storage.charge_efficiency,
      input.storage.discharge_efficiency,
    ].every((n) => positive(n) && n <= 1) ||
    input.loads.some(
      (row) =>
        ![row.voltage_v, row.running_power_w, row.branch_length_m].every(positive) ||
        (row.protection_design !== undefined && !isInstalledDesign(input)),
    ) ||
    input.operating_cases.some(
      (row) =>
        !positive(row.hours) ||
        (row.source_available_w === undefined ? !mission : !nonnegative(row.source_available_w)) ||
        (mission && !input.source && (row.source_available_w ?? 0) > 0) ||
        !nonnegative(row.requested_charge_a) ||
        !unique(row.active_load_ids) ||
        row.active_load_ids.some((id) => !input.loads.some((load) => load.id === id)),
    ) ||
    input.loads.some(
      (row) =>
        !input.operating_cases.some(
          (point) =>
            point.active_load_ids.includes(row.id) ||
            point.changes?.some((change) => change.active_load_ids?.includes(row.id)),
        ),
    ) ||
    !unique(
      input.fixed_equipment.map((row) =>
        JSON.stringify([
          row.role,
          row.load_id ?? null,
          row.source_id ?? (row.role === 'charging' ? (input.source?.id ?? null) : null),
        ]),
      ),
    ) ||
    input.fixed_equipment.some(
      (row) =>
        (row.source_id !== undefined &&
          (row.role !== 'charging' || !sources.some((source) => source.id === row.source_id))) ||
        (row.assembly !== undefined && row.role !== 'storage'),
    ) ||
    input.fixed_equipment.some((row) =>
      row.role === 'conversion'
        ? !input.loads.some((l) => l.id === row.load_id)
        : row.load_id !== undefined,
    ) ||
    (input.charging_control &&
      !input.assumptions.some(
        (a) => a.id === input.charging_control?.assumption_id && a.origin === 'project',
      ))
  )
    throw new TypeError('Invalid or out-of-bounds DC system design requirements.');
}

function generate(
  input: DcDesignInput,
  volts: number,
  point: Case,
  outputW: number | ReadonlyMap<string, number>,
  ac?: { arrangement: AcArrangement; flow?: AcOperatingFlow },
): ArchitectureGenerationResult {
  return generateArchitectures(
    {
      schema_version: '2.0.0',
      assumptions: input.assumptions,
      requirements: {
        id: input.id,
        fixed_house_voltage_v: volts,
        ...(input.standards_plan ? { standards_plan: input.standards_plan } : {}),
        ...(!usesMissionDesign(input) || input.loads.length
          ? {
              central_dc_feeder: {
                version: usesExpandedFit(input)
                  ? ('central-dc-feeder.v4' as const)
                  : input.mission
                    ? ('central-dc-feeder.v3' as const)
                    : input.solar
                      ? ('central-dc-feeder.v2' as const)
                      : ('central-dc-feeder.v1' as const),
                ...(input.distribution_groups
                  ? {
                      groups: input.distribution_groups.map(
                        ({ id, load_ids, charging_source_id }) => ({
                          id,
                          load_ids,
                          ...(charging_source_id ? { charging_source_id } : {}),
                        }),
                      ),
                    }
                  : {}),
              },
            }
          : {}),
        ...(ac && input.ac
          ? {
              ac_feeder: {
                version: input.ac.coordinated_inverters
                  ? ('broader-ac-feeder.v4' as const)
                  : usesAutomaticAcFaults(input)
                    ? ('broader-ac-feeder.v3' as const)
                    : usesExactBroaderAc(input)
                      ? ('broader-ac-feeder.v2' as const)
                      : usesBroaderAc(input)
                        ? ('broader-ac-feeder.v1' as const)
                        : input.ac.conversion
                          ? ('single-phase-ac-feeder.v3' as const)
                          : usesCurrentAc(input)
                            ? ('single-phase-ac-feeder.v2' as const)
                            : ('single-phase-ac-feeder.v1' as const),
                ...(input.ac.conversion ? { conversion: input.ac.conversion } : {}),
                ...(usesBroaderAc(input)
                  ? {
                      mode: input.ac.split_phase
                        ? ('split_phase' as const)
                        : input.ac.power_assist
                          ? ('power_assist' as const)
                          : ('single_phase' as const),
                    }
                  : {}),
                arrangement: ac.arrangement,
                voltage_v: input.ac.voltage_v,
                frequency_hz: input.ac.frequency_hz,
                // A held coordinated point supplies no exact per-unit load to
                // architecture generation. Preserve the hold in the operating
                // proof instead of passing a single-unit provisional demand.
                inverter_input_w:
                  usesCompletedPracticalAc(input) && input.ac.coordinated_inverters
                    ? (ac.flow?.coordinated_inverters?.reduce(
                        (sum, row) => sum + row.dc_input_w,
                        0,
                      ) ?? 0)
                    : (ac.flow?.inverter_input_w ?? 0),
                ...(input.ac.coordinated_inverters
                  ? {
                      coordinated_input_w: [
                        ac.flow?.coordinated_inverters?.[0]?.dc_input_w ?? 0,
                        ac.flow?.coordinated_inverters?.[1]?.dc_input_w ?? 0,
                      ] as const,
                    }
                  : {}),
                charger_output_w: ac.flow?.charger_output_w ?? 0,
              },
            }
          : {}),
        loads: input.loads.map((load) => ({
          id: load.id,
          domain: dc(load.voltage_v),
          required_power_w: point.active_load_ids.includes(load.id) ? load.running_power_w : 0,
          ...(load.requires_isolation === undefined
            ? {}
            : { requires_isolation: load.requires_isolation }),
        })),
        storage: {
          required: true,
          minimum_nominal_energy_wh: input.storage.minimum_nominal_energy_wh,
          ...(input.charging_control?.configured_chemistry
            ? { required_chemistry: input.charging_control.configured_chemistry }
            : {}),
        },
        charging_sources: designSources(input).map((source) => ({
          id: source.id,
          kind: solarRequirement(input, source.id) ? ('solar' as const) : ('vehicle' as const),
          domain: solarRequirement(input, source.id)
            ? { kind: 'pv_dc' as const, nominal_voltage_v: source.voltage_v }
            : dc(source.voltage_v),
          required_output_power_w:
            typeof outputW === 'number' ? outputW : (outputW.get(source.id) ?? 0),
          ...(source.requires_isolation === undefined
            ? {}
            : { requires_isolation: source.requires_isolation }),
          ...(source.reversible ? { reverse_load_id: source.reversible.load_id } : {}),
        })),
        operating_point: {
          version: 'engineering-operating-point.v1',
          // Zero-watt routes preserve topology for inactive loads and have no
          // demand. Phase 4 and 5 still see the full physical inventory.
          coincident_load_ids: input.loads.map((l) => l.id),
          external_supplies: designSources(input).flatMap((source) =>
            (solarRequirement(input, source.id) &&
              point.additional_source_available_w?.[source.id] === undefined) ||
            (input.mission && unestablishedSources(input, point).includes(source.id))
              ? []
              : [
                  {
                    domain_id: 'domain.source.' + source.id,
                    voltage_v: source.voltage_v,
                    current_limit_a: source.maximum_current_a,
                    power_limit_w: sourceAvailability(input, source, point),
                    assumption_id:
                      solarRequirement(input, source.id)?.resource_assumption_id ??
                      input.installation.assumption_id,
                  },
                ],
          ),
        },
      },
    },
    {
      ...architectureGenerationPolicy,
      candidate_house_voltages_v: [...input.house_voltages_v].sort((a, b) => a - b),
    },
  );
}

function fixedRoles(
  input: DcDesignInput,
  candidate: ArchitectureCandidate,
): FixedRoles | undefined {
  const fixed = input.fixed_equipment.map((row) => {
    const role =
      row.role === 'storage'
        ? 'storage'
        : row.role === 'charging'
          ? 'charging.' + (row.source_id ?? input.source?.id ?? '')
          : candidate.required_roles.find(
              (r) =>
                r.function === 'dc_conversion' &&
                r.output_capacity.some((c) =>
                  c.demand_endpoint_ids.includes('demand.' + row.load_id),
                ),
            )?.id;
    return role && candidate.required_roles.some((r) => r.id === role)
      ? {
          role_id: role,
          component_id: row.component_id,
          ...(row.assembly
            ? {
                assembly: {
                  kind: 'homogeneous' as const,
                  component_id: row.component_id,
                  ...row.assembly,
                },
              }
            : {}),
        }
      : undefined;
  });
  if (fixed.some((row) => row === undefined)) return;
  const owned = new Map<string, FixedRoles[number]>();
  for (const row of fixed) {
    if (!row) continue;
    if (owned.has(row.role_id) && owned.get(row.role_id)!.component_id !== row.component_id) return;
    owned.set(row.role_id, row);
  }
  for (const role of ['combined', 'inverter', 'charger'] as const) {
    const component_id = input.ac?.fixed_equipment?.[role];
    const role_id = 'ac.' + role;
    if (component_id && candidate.required_roles.some((entry) => entry.id === role_id))
      owned.set(role_id, { role_id, component_id });
  }
  const coordination = input.ac?.coordinated_inverters;
  if (coordination)
    for (const [slot, role_id] of [
      ['primary', 'ac.inverter'],
      ['secondary', 'ac.inverter.secondary'],
    ] as const) {
      const component_id = coordination[slot].component_id;
      if (!component_id) continue;
      const previous = owned.get(role_id);
      if (previous && previous.component_id !== component_id) return;
      owned.set(role_id, { role_id, component_id });
    }
  return [...owned.values()];
}

function select(input: DcDesignInput, generation: ArchitectureGenerationResult, fixed: FixedRoles) {
  const candidate = generation.candidates[0]!;
  return evaluateProductSelection(
    {
      schema_version: '1.0.0',
      generation,
      candidate_id: candidate.id,
      corpus: input.catalog,
      fixed_existing: fixed,
      assemblies:
        input.schema_version !== 'dc-system-design.v1' &&
        (!usesProjectedMission(input) || !fixed.some((entry) => entry.role_id === 'storage'))
          ? storageAlternatives(
              input,
              candidate.topology.domains.find((domain) => domain.id === 'house')!
                .nominal_voltage_v!,
            )
          : [],
    },
    undefined,
    undefined,
    input.storage.port_voltage_basis === pureSeriesPortVoltageBasis,
    input.port_constraint_interpretation === portRecommendationInterpretation,
  );
}

function exactChoices(
  selection: ProductSelectionResult,
  peers: readonly ProductSelectionResult[] = [],
  preferred?: { selection: ProductSelectionResult; choices: readonly SelectedRoleBinding[] },
  choose?: ChooseDesignOption,
  installedStorage = false,
) {
  const choices: SelectedRoleBinding[] = [];
  for (const { role, candidates } of selection.roles) {
    const prior = preferred?.choices.find((row) => row.role_id === role.id);
    const priorWitness = preferred?.selection.roles
      .find((r) => r.role.id === role.id)
      ?.candidates.find(
        (r) =>
          r.component_id === prior?.component_id &&
          serializePassportValue(r.assembly ?? null) ===
            serializePassportValue(prior?.assembly ?? null),
      )
      ?.bindings.find((b) => b.id === prior?.binding_id)?.witness;
    const physical = (witness: NonNullable<typeof priorWitness>) =>
      serializePassportValue([witness.interfaces, witness.paths]);
    const acRole =
      role.id === 'ac.combined' || role.id === 'ac.inverter' || role.id === 'ac.charger'
        ? role.id.slice(3)
        : role.id === 'ac.inverter.secondary'
          ? 'inverter'
          : undefined;
    const acProfile = (id: string | null) =>
      acRole ? selection.input.corpus.find((r) => r.id === id)?.ac_equipment : undefined;
    const exact = candidates.flatMap((item) =>
      item.component_id &&
      (!acRole || !acProfile(item.component_id) || acProfile(item.component_id)?.role === acRole) &&
      (!prior ||
        (item.component_id === prior.component_id &&
          serializePassportValue(item.assembly ?? null) ===
            serializePassportValue(prior.assembly ?? null)))
        ? item.bindings
            .filter(
              (b) =>
                Object.values(b.witness.interfaces).every(Boolean) &&
                Object.values(b.witness.paths).every(Boolean) &&
                (!priorWitness || physical(b.witness) === physical(priorWitness)),
            )
            .map((binding) => ({ item, binding }))
        : [],
    );
    const rank = { ELIGIBLE: 0, UNRESOLVED: 1, BLOCKED: 2 };
    const worst = ({ item, binding }: (typeof exact)[number]) =>
      Math.max(
        rank[binding.status],
        ...peers.map((p) => {
          const candidate = p.roles
            .find((r) => r.role.id === role.id)
            ?.candidates.find(
              (r) =>
                r.component_id === item.component_id &&
                serializePassportValue(r.assembly ?? null) ===
                  serializePassportValue(item.assembly ?? null),
            )
            ?.bindings.find((b) => physical(b.witness) === physical(binding.witness));
          return candidate ? rank[candidate.status] : rank.BLOCKED;
        }),
      );
    exact.sort(
      (a, b) =>
        worst(a) - worst(b) ||
        (acRole
          ? Number(!acProfile(a.item.component_id)) - Number(!acProfile(b.item.component_id))
          : 0) ||
        (installedStorage && role.function === 'storage'
          ? b.binding.gates.filter((gate) => gate.truth === 'YES').length -
            a.binding.gates.filter((gate) => gate.truth === 'YES').length
          : 0) ||
        order(a.item.component_id!, b.item.component_id!) ||
        order(a.binding.id, b.binding.id),
    );
    // Retain unresolved options as potential fits. A known mandatory role
    // failure cannot be repaired by a later wire or breaker choice.
    const plausible = exact.filter((option) => worst(option) !== rank.BLOCKED);
    const selected = choose
      ? choose('role:' + role.id, plausible.length ? plausible : exact.slice(0, 1), (option) =>
          JSON.stringify([
            option.item.component_id,
            option.binding.id,
            ...(option.item.assembly ? [option.item.assembly] : []),
          ]),
        )
      : exact[0];
    if (!selected?.item.component_id) return;
    choices.push({
      role_id: role.id,
      component_id: selected.item.component_id,
      binding_id: selected.binding.id,
      ...(selected.item.assembly ? { assembly: selected.item.assembly } : {}),
    });
  }
  return choices;
}

function missingExactStatus(selection: ProductSelectionResult) {
  return selection.roles.some(
    ({ candidates }) =>
      candidates.length > 0 &&
      candidates.every(
        (candidate) =>
          candidate.bindings.length > 0 &&
          candidate.bindings.every((binding) => binding.status === 'BLOCKED'),
      ),
  )
    ? ('blocked' as const)
    : ('unresolved' as const);
}

function record(input: DcDesignInput, choices: readonly SelectedRoleBinding[], role: string) {
  return input.catalog.find(
    (r) => r.id === choices.find((row) => row.role_id === role)?.component_id,
  );
}

function selectedPathId(
  selection: ProductSelectionResult,
  choices: readonly SelectedRoleBinding[],
  role: string,
  path: string,
) {
  const selected = choices.find((choice) => choice.role_id === role);
  return (
    selection.roles
      .find((entry) => entry.role.id === role)
      ?.candidates.filter((entry) => entry.component_id === selected?.component_id)
      .flatMap((entry) => entry.bindings)
      .find((row) => row.id === selected?.binding_id)?.witness.paths[path] ?? undefined
  );
}

function efficiency(record: ComponentLibraryRecord | undefined) {
  return record &&
    hasCurrentCanonicalVerification(record) &&
    record.power_paths?.length === 1 &&
    typeof record.efficiency_fraction === 'number' &&
    positive(record.efficiency_fraction) &&
    record.efficiency_fraction <= 1
    ? record.efficiency_fraction
    : undefined;
}

function loadBusPower(
  input: DcDesignInput,
  selection: ProductSelectionResult,
  choices: readonly SelectedRoleBinding[],
  point: Case,
  onUnavailable?: (cause: OperationalCause) => void,
) {
  const topology = selection.input.generation.candidates[0]!.topology;
  let total = 0;
  for (const load of input.loads) {
    if (!point.active_load_ids.includes(load.id)) continue;
    const route = topology.routes.find((r) => r.to === 'demand.' + load.id)!;
    let watts = load.running_power_w;
    for (const edgeId of [...route.edge_ids].reverse()) {
      const edge = topology.edges.find((row) => row.id === edgeId)!;
      if (edge.kind !== 'required_power_path') continue;
      const selected = record(input, choices, edge.role_id);
      const path = selectedPathId(selection, choices, edge.role_id, edge.path_id);
      const directed =
        selected && hasCurrentCanonicalVerification(selected)
          ? directionalDcRating(
              selected,
              selected.power_paths?.find((row) => row.id === path),
            )
          : undefined;
      const duty = applicableDirectionalDuty(directed, directionalDesignAmbient(input));
      const eff = directed ? duty?.applicable.efficiency_fraction : efficiency(selected);
      if (eff === undefined) {
        const identity = selected?.id ?? edge.role_id;
        const scope = duty?.scope.find(({ attribute }) => attribute === 'efficiency_fraction');
        const withoutAuthority = selected && !hasCurrentCanonicalVerification(selected);
        const noPath = !selected || !path;
        onUnavailable?.({
          code: noPath
            ? 'topology_missing'
            : withoutAuthority
              ? 'source_authority_pending'
              : scope?.status === 'unconfirmed'
                ? 'installed_context_missing'
                : 'manufacturer_fact_missing',
          owner: noPath
            ? 'engineering'
            : scope?.status === 'unconfirmed'
              ? 'installer'
              : 'manufacturer_review',
          subject: identity,
          input: (path ?? edge.path_id) + '.loaded_efficiency_fraction',
          explanation: noPath
            ? `Load ${load.id} in ${point.id} has no selected directed conversion route.`
            : withoutAuthority
              ? `Load ${load.id} in ${point.id} uses a converter without current content-bound verification.`
              : scope
                ? `Load ${load.id} in ${point.id} has no applicable loaded efficiency on the selected route (${scope.status}).`
                : `Load ${load.id} in ${point.id} requires an applicable loaded efficiency for the selected route. Output power and typical efficiency do not establish that input.`,
        });
        return;
      }
      const upstream = topology.bindings.find((binding) => binding.id === edge.from);
      const voltageV = topology.domains.find(
        (domain) => domain.id === upstream?.domain_id,
      )?.nominal_voltage_v;
      if (voltageV === undefined) {
        onUnavailable?.({
          code: 'topology_missing',
          owner: 'engineering',
          subject: load.id,
          input: edge.from + '.nominal_voltage_v',
          explanation: 'The directed conversion route has no upstream nominal voltage domain.',
        });
        return;
      }
      const calculation = conversionPowerToCurrent({ powerW: watts, voltageV, efficiency: eff });
      if (!calculation.ok) return;
      watts = calculation.value.inputPowerW;
    }
    total += watts;
  }
  return total;
}

function rankSolarChoices(
  input: DcDesignInput,
  volts: number,
  choices: readonly DcSolarArrayChoice[],
) {
  return choices
    .map((array) => ({
      array,
      fit: input.catalog.some(
        (controller) =>
          controller.engineering_profile?.trackers?.length &&
          pvTerminalChoices(controller, array).some(
            (placement) =>
              evaluateSolarArray(input, array, controller, placement, volts).status === 'satisfied',
          ),
      ),
    }))
    .sort((a, b) => Number(b.fit) - Number(a.fit))
    .map(({ array }) => array);
}

type OrderedSolarArray = {
  requirements: DcDesignSolar;
  array: DcSolarArrayChoice;
};

function evaluateVoltage(input: DcDesignInput, volts: number) {
  const groupAlternatives =
    input.solar_groups?.map((requirements) => {
      const scoped = { ...input, solar: requirements };
      const alternatives = solarArrayChoices(scoped);
      return {
        requirements,
        ...alternatives,
        choices: rankSolarChoices(scoped, volts, alternatives.choices),
      };
    }) ?? [];
  const unavailableGroup = groupAlternatives.find(({ choices }) => choices.length === 0);
  if (unavailableGroup)
    return {
      house_voltage_v: volts,
      status: unavailableGroup.missing ? ('unresolved' as const) : ('blocked' as const),
      issue: 'No supported PV module inventory for ' + unavailableGroup.requirements.id + '.',
    };
  const chooseGroups = (choose: ChooseDesignOption) =>
    groupAlternatives.map(({ requirements, choices }) => ({
      requirements,
      array: choose('pv:array:' + requirements.id, choices, (entry) => entry.id)!,
    }));
  const withGroups = (selected: readonly OrderedSolarArray[]) =>
    selected.reduce(
      (system, { requirements, array }) => withSolarSource(system, array, requirements),
      input,
    );
  const prioritizeFitted = input.mission
    ? (result: object) => ('mission' in result && result.mission !== undefined ? 1 : 0)
    : undefined;
  // Give the exact equipment owning an automatic placement a turn before
  // unrelated cable and protection alternatives consume the fit budget.
  // Every retry still goes through electrical selection and installed proof.
  const placementChoices = new Set(
    input.installation_alternatives?.flatMap((plan) =>
      (plan.placement_search ?? []).flatMap(({ instance_id }) =>
        instance_id.startsWith('anchor.')
          ? ['distribution:' + instance_id.slice('anchor.'.length)]
          : ['role:' + instance_id, 'ac:equipment:' + instance_id],
      ),
    ),
  );
  const prioritizeProtection =
    input.installation_alternatives || usesAutomaticDcFaults(input) || usesBroaderAc(input)
      ? (choice: string) =>
          choice.startsWith('installation:')
            ? 5
            : placementChoices.has(choice)
              ? 4
              : usesAutomaticAcFaults(input) &&
                  choice.startsWith('ac:equipment:') &&
                  choice.includes('-protection')
                ? 3
                : choice.startsWith('ac:line:')
                  ? 2
                  : Number(choice.startsWith('protector:'))
      : undefined;
  if (input.ac) {
    const design = input.ac;
    const arrays = input.solar ? solarArrayChoices(input) : undefined;
    // Rank known fit before exact Phase 5 replay. The controller and array
    // still require independently selected exact ports and tracker bindings.
    const rankedArrays = arrays && rankSolarChoices(input, volts, arrays.choices);
    return searchDcDesign(
      input.max_design_attempts ?? 8,
      (choose) => {
        const fixed = design.fixed_equipment;
        const arrangements = (design.arrangements ?? (['combined', 'separate'] as const)).filter(
          (kind) =>
            kind === 'combined'
              ? !fixed?.inverter &&
                !fixed?.charger &&
                !fixed?.transfer &&
                (!design.conversion ||
                  (design.conversion.inverter &&
                    design.conversion.charger &&
                    design.loads.length > 0))
              : !fixed?.combined,
        );
        const arrangement = choose('ac:arrangement', arrangements, (kind) => kind);
        if (
          !arrangement ||
          (input.mission &&
            Object.keys(fixed ?? {}).some(
              (kind) =>
                !acInstallationInventory(design, arrangement).roles.some(
                  (role) => role.kind === kind,
                ),
            ))
        )
          return {
            house_voltage_v: volts,
            status: 'blocked' as const,
            issue: 'Fixed AC equipment prevents any permitted arrangement.',
          };
        const array = rankedArrays && choose('pv:array', rankedArrays, (entry) => entry.id);
        if (arrays && !array)
          return {
            house_voltage_v: volts,
            status: arrays.missing ? ('unresolved' as const) : ('blocked' as const),
            issue: 'No supported PV module inventory fits the reference power and mounting area.',
          };
        const selectedGroups = chooseGroups(choose);
        const materialized = array ? withSolarSource(input, array) : withGroups(selectedGroups);
        const generation = generate(materialized, volts, materialized.operating_cases[0]!, 0, {
          arrangement,
        });
        const roles = fixedRoles(materialized, generation.candidates[0]!);
        if (!roles)
          return {
            house_voltage_v: volts,
            status: 'blocked' as const,
            issue: 'Fixed equipment does not bind the generated architecture.',
          };
        return evaluateCombination(
          materialized,
          volts,
          roles,
          select(materialized, generation, roles),
          [],
          choose,
          array,
          arrangement,
          selectedGroups,
        );
      },
      prioritizeFitted,
      prioritizeProtection,
      !!input.installation_alternatives,
    );
  }
  if (groupAlternatives.length) {
    return searchDcDesign(
      input.max_design_attempts ?? 8,
      (choose) => {
        const selectedGroups = chooseGroups(choose);
        const materialized = withGroups(selectedGroups);
        const generation = generate(materialized, volts, materialized.operating_cases[0]!, 0);
        const candidate = generation.candidates[0];
        const fixed = candidate && fixedRoles(materialized, candidate);
        if (!fixed)
          return {
            house_voltage_v: volts,
            status: 'blocked' as const,
            issue: 'Fixed equipment does not bind the independent solar architecture.',
          };
        return evaluateCombination(
          materialized,
          volts,
          fixed,
          select(materialized, generation, fixed),
          [],
          choose,
          undefined,
          undefined,
          selectedGroups,
        );
      },
      prioritizeFitted,
      prioritizeProtection,
      !!input.installation_alternatives,
    );
  }
  if (input.solar) {
    const arrays = solarArrayChoices(input);
    const options = input.mission ? rankSolarChoices(input, volts, arrays.choices) : arrays.choices;
    return searchDcDesign(
      input.max_design_attempts ?? 8,
      (choose) => {
        const array = choose('pv:array', options, (entry) => entry.id);
        if (!array)
          return {
            house_voltage_v: volts,
            status: arrays.missing ? ('unresolved' as const) : ('blocked' as const),
            issue:
              'No supported module inventory fits the required reference power and mounting area.',
          };
        const materialized = withSolarSource(input, array);
        const start = generate(materialized, volts, materialized.operating_cases[0]!, 0);
        const candidate = start.candidates[0];
        const fixed = candidate && fixedRoles(materialized, candidate);
        if (!fixed)
          return {
            house_voltage_v: volts,
            status: 'blocked' as const,
            issue: 'Fixed equipment does not bind a physical role in this solar architecture.',
          };
        return evaluateCombination(
          materialized,
          volts,
          fixed,
          select(materialized, start, fixed),
          [],
          choose,
          array,
        );
      },
      prioritizeFitted,
      prioritizeProtection,
      !!input.installation_alternatives,
    );
  }
  const seed = input.operating_cases[0]!;
  const start = generate(input, volts, seed, 0);
  const candidate = start.candidates[0];
  if (!candidate)
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'No architecture candidate.',
    };
  const fixed = fixedRoles(input, candidate);
  if (!fixed)
    return {
      house_voltage_v: volts,
      status: 'blocked' as const,
      issue: 'Fixed equipment does not bind a physical role in this architecture.',
    };
  const seedSelection = select(input, start, fixed);
  const otherCases = (input.schema_version === 'dc-system-design.v1' ? input.operating_cases : [])
    .slice(1)
    .map((point) =>
      select(
        input,
        generate(
          input,
          volts,
          point,
          (point.source_available_w ?? 0) > 0 ? point.requested_charge_a * volts : 0,
        ),
        fixed,
      ),
    );
  // Eight exact attempts bound default replay work. Callers can select up to
  // sixteen, independently of the number of retained operating cases.
  return searchDcDesign(
    input.max_design_attempts ?? 8,
    (choose) => evaluateCombination(input, volts, fixed, seedSelection, otherCases, choose),
    prioritizeFitted,
    prioritizeProtection,
    !!input.installation_alternatives,
  );
}

function evaluateCombination(
  input: DcDesignInput,
  volts: number,
  fixed: FixedRoles,
  seedSelection: ProductSelectionResult,
  otherCases: readonly ProductSelectionResult[],
  choose: ChooseDesignOption,
  solarArray?: DcSolarArrayChoice,
  acArrangement?: AcArrangement,
  selectedSolarGroups: readonly OrderedSolarArray[] = [],
) {
  if (input.installation_alternatives) {
    const active = choose('installation:plan', input.installation_alternatives, (plan) => plan.id);
    if (!active)
      return {
        house_voltage_v: volts,
        status: 'unresolved' as const,
        issue: 'The requested physical installation alternative is unavailable.',
      };
    input = { ...input, active_installation: active };
  }
  const choices = exactChoices(
    seedSelection,
    otherCases,
    undefined,
    choose,
    isInstalledDesign(input),
  );
  if (!choices)
    return {
      house_voltage_v: volts,
      status: missingExactStatus(seedSelection),
      issue: 'No exact product interfaces and paths for all mandatory roles.',
      selection: seedSelection,
    };
  const solarRole = input.solar && 'charging.' + input.solar.id;
  const solarController = solarRole && record(input, choices, solarRole);
  const seedBinding =
    solarArray || selectedSolarGroups.length
      ? bindProductSelection(seedSelection, choices)
      : undefined;
  const solarBinding =
    solarRole &&
    seedBinding?.input.architecture.power_topology.bindings.find(
      (binding) => binding.id === solarRole + '.input',
    );
  const placement =
    solarArray && solarController && solarBinding
      ? choose(
          'pv:tracker-assignments',
          pvTerminalChoices(solarController, solarArray)
            .filter((destinations) =>
              destinations.some((destination) => destination.terminal_id === solarBinding.port_id),
            )
            .sort((a, b) =>
              input.mission
                ? Number(
                    evaluateSolarArray(input, solarArray, solarController, b, volts).status ===
                      'satisfied',
                  ) -
                  Number(
                    evaluateSolarArray(input, solarArray, solarController, a, volts).status ===
                      'satisfied',
                  )
                : 0,
            ),
          (destinations) => destinations.map(({ terminal_id }) => terminal_id).join('+'),
        )
      : undefined;
  const solar =
    solarArray && solarController && placement
      ? evaluateSolarArray(input, solarArray, solarController, placement, volts)
      : undefined;
  if (solarArray && (!solar || solar.status !== 'satisfied'))
    return {
      house_voltage_v: volts,
      status: solar?.status ?? ('unresolved' as const),
      issue: 'The selected PV array lacks a compatible qualified controller or tracker assignment.',
      selection: seedSelection,
      ...(solar ? { solar } : {}),
    };
  const solarGroups = selectedSolarGroups.map(({ requirements, array }) => {
    const scoped = { ...input, solar: requirements };
    const role = 'charging.' + requirements.id;
    const controller = record(input, choices, role);
    const binding = seedBinding?.input.architecture.power_topology.bindings.find(
      (entry) => entry.id === role + '.input',
    );
    const options =
      controller && binding
        ? pvTerminalChoices(controller, array)
            .filter((terminals) =>
              terminals.some((terminal) => terminal.terminal_id === binding.port_id),
            )
            .map((terminals) => ({
              terminals,
              envelope: evaluateSolarArray(scoped, array, controller, terminals, volts),
            }))
            .sort(
              (a, b) =>
                Number(b.envelope.status === 'satisfied') -
                Number(a.envelope.status === 'satisfied'),
            )
        : [];
    const selected = choose('pv:tracker-assignments:' + requirements.id, options, ({ terminals }) =>
      terminals.map(({ terminal_id }) => terminal_id).join('+'),
    );
    return { requirements, array, scoped, controller, binding, envelope: selected?.envelope };
  });
  const heldArray = solarGroups.find((group) => group.envelope?.status !== 'satisfied');
  if (heldArray)
    return {
      house_voltage_v: volts,
      status: heldArray.envelope?.status ?? ('unresolved' as const),
      issue:
        'No qualified controller input and tracker arrangement for ' +
        heldArray.requirements.id +
        '.',
      selection: seedSelection,
      solar_groups: solarGroups.map(({ requirements, envelope }) => ({
        array_id: requirements.id,
        envelope: envelope ?? null,
      })),
    };
  const sourceEnvelopes = new Map(
    solarGroups.map(({ requirements, envelope }) => [requirements.id, envelope!]),
  );
  if (solar && input.solar) sourceEnvelopes.set(input.solar.id, solar);
  const bank = record(input, choices, 'storage');
  const primary = input.source;
  const charger = primary && record(input, choices, 'charging.' + primary.id);
  const chargerEfficiency = efficiency(charger);
  if (!bank || (input.schema_version === 'dc-system-design.v1' && chargerEfficiency === undefined))
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'Selected charger needs a verified single-path efficiency basis.',
      selection: seedSelection,
    };
  const controlInput = input.charging_control;
  const control = controlInput &&
    primary && {
      version: controlInput.version,
      bank_id: 'storage',
      assumption_id: controlInput.assumption_id,
      coordination: controlInput.coordination,
      load_step_response: controlInput.load_step_response,
      bms_response: controlInput.bms_response,
      sources: [
        {
          source_id: primary.id,
          voltage_target_v: volts,
          stage: 'bulk' as const,
          reverse_current_blocking: controlInput.reverse_current_blocking,
        },
      ],
      intervals: [],
    };

  const assembly = choices.find((choice) => choice.role_id === 'storage')?.assembly;
  const coordinated = input.schema_version !== 'dc-system-design.v1';
  const installedDispatch = isInstalledDesign(input);
  const unit = coordinated ? storageUnit(bank) : undefined;
  const storageProof = seedSelection.roles
    .find(({ role }) => role.id === 'storage')
    ?.candidates.find(
      (candidate) =>
        candidate.component_id === bank.id &&
        serializePassportValue(candidate.assembly ?? null) ===
          serializePassportValue(assembly ?? null),
    )
    ?.bindings.find(
      (binding) =>
        binding.id === choices.find((choice) => choice.role_id === 'storage')?.binding_id,
    );
  const storageProposal = coordinated
    ? planDcStorageAssembly(input, bank, storageProof?.witness.interfaces.dc ?? undefined, assembly)
    : undefined;
  const nominal = hasCurrentCanonicalVerification(bank)
    ? input.schema_version === 'dc-system-design.v1'
      ? bank.battery?.nominal_energy_wh
      : unit
        ? unit.nominalEnergyWh * (assembly ? assembly.series_count * assembly.parallel_count : 1)
        : undefined
    : undefined;
  const store: EnergyStore = {
    ...(typeof nominal === 'number' ? { nominal_wh: nominal } : {}),
    initial_soc: input.storage.initial_soc,
    minimum_soc: input.storage.minimum_soc,
    maximum_soc: input.storage.maximum_soc,
    usable_fraction: input.storage.usable_fraction,
    charge_efficiency: input.storage.charge_efficiency,
    discharge_efficiency: input.storage.discharge_efficiency,
    ...(input.storage.acceptance ? { acceptance: [...input.storage.acceptance] } : {}),
    voltage_v: volts,
    ...(usesProjectedMission(input) ? { reserve_basis: 'full_usable_storage' as const } : {}),
  };
  const inverterRole = acArrangement === 'combined' ? 'ac.combined' : 'ac.inverter';
  const secondary = input.ac?.coordinated_inverters
    ? record(input, choices, 'ac.inverter.secondary')
    : undefined;
  const chargerRole = acArrangement === 'combined' ? 'ac.combined' : 'ac.charger';
  const acInverterRecord = input.ac && record(input, choices, inverterRole);
  const acChargerRecord = input.ac && record(input, choices, chargerRole);
  const acInverter = qualifiedAcProfile(acInverterRecord);
  const acCharger = qualifiedAcProfile(acChargerRecord);
  const projected = usesProjectedMission(input);
  const normalAcDispatch = (point: Case, options?: MissionProjection) => {
    const selected = point.ac?.source;
    if (selected !== 'shore' && selected !== 'generator') return;
    if (options?.exclude_all_sources || selected === options?.exclude_source_id)
      return 'selected_supply_disabled' as const;
    if (options?.disable_charging) return 'charging_disabled' as const;
  };
  const selectAcFitting = () =>
    acArrangement && input.ac && (input.ac.conversion || (acInverterRecord && acChargerRecord))
      ? fitAcSystem(
          input,
          acArrangement,
          new Map([
            ...(acInverterRecord ? [[inverterRole, acInverterRecord] as const] : []),
            ...(secondary ? [['ac.inverter.secondary', secondary] as const] : []),
            ...(acChargerRecord ? [[chargerRole, acChargerRecord] as const] : []),
          ]),
          choose,
        )
      : undefined;
  // The AC fit is independent of DC branch stocks. Establish its loss and
  // scheduled service duty before sizing the new DC coupling. Legacy search
  // visits the AC choices in its original order.
  let exactAcFitting = usesFittedOperation(input) ? selectAcFitting() : undefined;
  const acCatalog = new Map(input.catalog.map((row) => [row.id, row]));
  const acOperatingPlans = new Map<string, ReturnType<typeof planWithFittedAcLoss>>();
  const acPlan = (
    point: Case,
    normal?: ReturnType<typeof normalAcDispatch>,
    chargerInputW?: number,
  ):
    | (NonNullable<ReturnType<typeof planAcPoint>> & {
        fitted_ac?: ReturnType<typeof planWithFittedAcLoss>['fitted_ac'];
        fitted_ac_loss_w?: number;
        fitted_ac_apparent_va?: number;
        coordinated_inverters?: NonNullable<DcDemandCase['ac']>['coordinated_inverters'];
      })
    | undefined => {
    if (!point.ac || !input.ac) return;
    const plan = planAcPoint(
      input.ac,
      point.ac,
      volts,
      acInverter,
      acCharger,
      usesCurrentAc(input),
      normal,
    );
    if (!plan) return;
    if (exactAcFitting && input.fitted_operation) {
      const key = usesCompleteFittedProof(input)
        ? serializePassportValue([
            point.ac,
            point.scheduled_event ?? null,
            normal ?? null,
            chargerInputW ?? null,
          ])
        : undefined;
      const saved = key ? acOperatingPlans.get(key) : undefined;
      if (saved) return saved;
      const fitted = planWithFittedAcLoss(
        exactAcFitting,
        point.ac,
        acCatalog,
        input.fitted_operation,
        plan,
        point.scheduled_event,
        chargerInputW,
        usesCompleteFittedProof(input),
        volts,
        normal === 'charging_disabled',
        input.published_rating_basis === 'published-rating-applicability.v2'
          ? designTerminalRating
          : undefined,
      );
      if (key) acOperatingPlans.set(key, fitted);
      return fitted;
    }
    const load =
      point.scheduled_event &&
      input.ac.loads.find((row) => row.id === point.scheduled_event?.load_id);
    const event = load?.startup?.kind === 'event' ? load.startup : undefined;
    const eta = acInverter?.inversion?.timed_dc?.minimum_efficiency;
    // Seed the stock search with scheduled service duty. The fitted replay
    // replaces this estimate with actual line, neutral and DC route losses.
    if (
      event &&
      load &&
      plan.inversion &&
      eta &&
      (!usesCompletedPracticalAc(input) || !input.ac.coordinated_inverters)
    ) {
      const inverter_input_w = (plan.demand.real_w + event.real_w - load.running_w) / eta;
      return { ...plan, inverter_input_w, inverter_input_a: inverter_input_w / volts };
    }
    return plan;
  };
  if (
    input.ac &&
    (acInverter?.inversion?.path_id !==
      selectedPathId(seedSelection, choices, inverterRole, 'invert') ||
      acCharger?.charging?.path_id !==
        selectedPathId(seedSelection, choices, chargerRole, 'charge') ||
      (acArrangement === 'combined' &&
        acInverter?.passthrough?.path_id !==
          selectedPathId(seedSelection, choices, inverterRole, 'bypass')) ||
      acPointInventory(input).some(
        (point) =>
          !planAcPoint(input.ac!, point, volts, acInverter, acCharger, usesCurrentAc(input)),
      ))
  )
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'AC demand or exact conversion evidence is incomplete.',
      selection: seedSelection,
    };
  const equipment = coordinated
    ? designSources(input).map((source) => {
        const pv = sourceEnvelopes.get(source.id);
        return qualifyDcSource(
          source,
          record(input, choices, 'charging.' + source.id),
          volts,
          source.reversible || pv
            ? selectedPathId(seedSelection, choices, 'charging.' + source.id, 'charge')
            : undefined,
          pv
            ? { maximum_w: pv.usable_input_w, trackers: pv.tracker_limits, status: pv.status }
            : undefined,
          directionalDesignAmbient(input),
        );
      })
    : [];
  if (equipment.some((source) => source === undefined))
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'Each selected source needs its own verified conversion path and efficiency.',
      selection: seedSelection,
    };
  const acCharging = input.ac && acCharger?.charging;
  const acSupply = acCharging && {
    source: {
      id: acChargerSource,
      voltage_v: input.ac!.voltage_v,
      maximum_current_a: input.ac!.maximum_input_a,
      regulation: acCharging.regulation,
    },
    efficiency: acCharging.efficiency,
    output_max_w: acCharging.maximum_output_w,
    operating_status: 'satisfied' as const,
    available_input_w: (point: Case) => acPlan(point)?.available_charger_input_w ?? 0,
  };
  const dispatchSources = [
    ...(acSupply ? [acSupply] : []),
    ...equipment.filter((source) => source !== undefined),
  ];
  const storageStrings = installedDispatch ? (storageProposal?.parallel_count ?? 1) : undefined;
  const dispatchBatteryLimit = (point: Case) => {
    const active = Math.max(0, (storageStrings ?? 1) - (point.unavailable_strings?.length ?? 0));
    const fraction = input.storage.assembly?.sharing?.find(
      (row) => row.available_strings === active,
    );
    const event =
      point.scheduled_event &&
      input.ac?.loads.find(({ id }) => id === point.scheduled_event?.load_id)?.startup;
    const serviceInterval =
      event?.kind === 'event'
        ? eventServiceInterval(event.minimum_repeat_interval_s, point.scheduled_event)
        : undefined;
    return missionBatteryLimit(bank, {
      port_id: storageProof?.witness.interfaces.dc ?? '',
      enforce_port_current_limit: usesCorrectedFittedOperatingModel(
        input.fitted_operation?.operating_model,
      ),
      ...(input.storage.operation?.cell_temperature_c !== undefined
        ? { cell_temperature_c: input.storage.operation.cell_temperature_c }
        : {}),
      ...(input.storage.operation?.bms_discharge_permission === undefined
        ? {}
        : { bms_discharge_permission: input.storage.operation.bms_discharge_permission }),
      soc: { min: input.storage.minimum_soc, max: input.storage.maximum_soc },
      nominal_bank_voltage_v: volts,
      maximum_feeder_drop_v: usesFittedOperation(input) ? 0 : input.installation.maximum_drop_v,
      ...(event?.kind === 'event' && point.scheduled_event?.status === 'satisfied'
        ? {
            timed: {
              duration_s: event.duration_s,
              ...(serviceInterval === undefined
                ? {}
                : { minimum_repeat_interval_s: serviceInterval }),
            },
          }
        : {}),
      series_count: storageProposal?.series_count ?? 1,
      active_strings: active,
      ...(fraction ? { maximum_string_fraction: fraction.maximum_discharge_fraction } : {}),
    });
  };
  let exactFittedOperation: ReturnType<typeof fittedDcOperation> | undefined;
  const replayDispatch = (options?: MissionProjection) =>
    proposeDcDispatch(
      input,
      volts,
      store,
      dispatchSources,
      (point, onUnavailable) => {
        const dcLoad = loadBusPower(input, seedSelection, choices, point, onUnavailable);
        return dcLoad === undefined ? undefined : dcLoad + (acPlan(point)?.inverter_input_w ?? 0);
      },
      storageStrings,
      input.mission
        ? {
            ...(options ? { horizon_h: options.horizon_h } : {}),
            ...(options?.disable_charging || options?.exclude_all_sources
              ? { disable_charging: true }
              : {}),
            ...(projected &&
            (options?.disable_charging ||
              options?.exclude_source_id ||
              options?.exclude_all_sources)
              ? {
                  normal_state: (point) => {
                    const excluded = (id: string) =>
                      options.disable_charging ||
                      options.exclude_all_sources ||
                      id === options.exclude_source_id;
                    return {
                      ...point,
                      ...(input.source && excluded(input.source.id)
                        ? { source_available_w: 0 }
                        : {}),
                      additional_source_available_w: {
                        ...point.additional_source_available_w,
                        ...Object.fromEntries(
                          (input.additional_sources ?? [])
                            .filter(({ id }) => excluded(id))
                            .map(({ id }) => [id, 0]),
                        ),
                      },
                      ...(input.solar && excluded(input.solar.id)
                        ? { solar_available_fraction: 0 }
                        : {}),
                    };
                  },
                }
              : {}),
            ...(options?.exclude_source_id
              ? {
                  exclude_source: (id: string, point: Case) =>
                    id === options.exclude_source_id ||
                    (id === acChargerSource && point.ac?.source === options.exclude_source_id),
                }
              : {}),
            battery_limit: dispatchBatteryLimit,
            ...(exactFittedOperation
              ? {
                  fitted_operation: exactFittedOperation,
                  inverter_power: (point: Case) =>
                    acPlan(point, normalAcDispatch(point, options))?.inverter_input_w ?? 0,
                  ...(input.ac?.coordinated_inverters
                    ? {
                        coordinated_inverter_power: (point: Case) =>
                          acPlan(point, normalAcDispatch(point, options))?.coordinated_inverters,
                      }
                    : {}),
                }
              : {}),
          }
        : undefined,
    );
  let operating = coordinated ? replayDispatch() : undefined;
  const windowAcFlow = (
    window: NonNullable<typeof operating>['windows'][number],
    excludeSource?: string,
    normal?: ReturnType<typeof normalAcDispatch>,
  ) => {
    const proposedAc = acPlan(
      window.point,
      normal,
      window.dispatch.find((entry) => entry.source_id === acChargerSource)?.delivered_input_w,
    );
    const flow =
      proposedAc &&
      acOperatingFlow(
        !normal && excludeSource && window.point.ac?.source === excludeSource
          ? { ...proposedAc, standby: true }
          : proposedAc,
        window.dispatch.find((entry) => entry.source_id === acChargerSource),
        window.load - window.servedLoad,
        window.point.hours,
      );
    const fallback = window.point.ac?.automatic_fallback;
    if (!flow || fallback?.phase !== 'interruption') return flow;
    const transition = input.ac?.transitions?.find(({ id }) => id === fallback.transition_id);
    const requestedW =
      input.ac?.loads
        .filter(({ id }) => transition?.load_ids.includes(id))
        .reduce((sum, load) => sum + load.running_w, 0) ?? 0;
    return {
      ...flow,
      automatic_interruption: {
        requested_wh: requestedW * window.point.hours,
        interrupted_h: window.point.hours,
        triggered_h: fallback.triggered_h,
      },
    };
  };
  if (operating && (!operating.trajectory.complete || !operating.windows.length))
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue:
        input.dispatch_diagnostic_basis && operating.trajectory.causes[0]
          ? operating.trajectory.causes[0].explanation
          : 'Ordered dispatch lacks a storage, acceptance or conversion basis.',
      selection: seedSelection,
      energy: operating.trajectory,
      ...(storageProposal ? { storage_assembly: storageProposal } : {}),
    };
  type Demand = {
    row: DcDemandCase;
    charge: ReturnType<typeof evaluateChargingBus>;
    selection: ProductSelectionResult;
    choices: SelectedRoleBinding[];
    shortfall: boolean;
    dispatch_status?: 'satisfied' | 'unresolved' | 'blocked';
    point?: NonNullable<typeof operating>['windows'][number]['point'];
    startupStorage?: NonNullable<typeof operating>['windows'][number]['startupStorage'];
    memberDischarge?: NonNullable<typeof operating>['windows'][number]['memberDischarge'];
    normal_ac_dispatch?: ReturnType<typeof normalAcDispatch>;
    fitted_ac?: NonNullable<ReturnType<typeof planWithFittedAcLoss>>['fitted_ac'];
    fitted_operation?: NonNullable<typeof operating>['windows'][number]['fitted_operation'];
    unfitted_load_w?: number;
  };
  const demand: Demand[] = [];
  // A recurring schedule often revisits an identical point. Cache only
  // exact Phase 4 snapshots within this fitted combination's fixed choices.
  const pointSelections = new Map<string, ProductSelectionResult>();
  const prepareWindow = (
    window: NonNullable<typeof operating>['windows'][number],
    options?: MissionProjection,
  ) => {
    const dispatch = window.dispatch;
    const normal = normalAcDispatch(window.point, options);
    const flow = windowAcFlow(window, undefined, normal);
    const plan =
      exactAcFitting &&
      acPlan(
        window.point,
        normal,
        window.dispatch.find((entry) => entry.source_id === acChargerSource)?.delivered_input_w,
      );
    const generation = generate(
      input,
      volts,
      window.point,
      new Map(dispatch.map((source) => [source.source_id, source.delivered_output_w])),
      acArrangement ? { arrangement: acArrangement, ...(flow ? { flow } : {}) } : undefined,
    );
    const selection =
      (input.mission && pointSelections.get(generation.result_digest)) ||
      select(input, generation, fixed);
    if (input.mission) pointSelections.set(generation.result_digest, selection);
    const exact = exactChoices(selection, [], { selection: seedSelection, choices });
    if (!exact) return { selection };
    const item: Demand = {
      row: {
        id: window.point.id,
        interval_id: window.interval_id,
        start_h: window.start_h,
        end_h: window.end_h,
        hours: window.point.hours,
        active_load_ids: window.point.active_load_ids,
        load_bus_w: window.load,
        served_load_bus_w: window.servedLoad,
        unserved_load_wh: window.unserved_wh,
        source_available_w: dispatch.reduce((sum, row) => sum + row.available_input_w, 0),
        requested_charge_a: window.chargeLimit,
        charge_output_w: window.output,
        charger_input_w: dispatch.reduce((sum, row) => sum + row.delivered_input_w, 0),
        battery_current_a: (window.servedLoad - window.output) / volts,
        source_dispatch: dispatch,
        ...(flow ? { ac: flow } : {}),
      },
      charge: window.charge,
      selection,
      choices: exact,
      point: window.point,
      ...(window.startupStorage ? { startupStorage: window.startupStorage } : {}),
      ...(window.memberDischarge ? { memberDischarge: window.memberDischarge } : {}),
      ...(normal ? { normal_ac_dispatch: normal } : {}),
      ...(window.fitted_operation ? { fitted_operation: window.fitted_operation } : {}),
      ...(window.unfitted_load_w === undefined ? {} : { unfitted_load_w: window.unfitted_load_w }),
      ...(plan?.fitted_ac ? { fitted_ac: plan.fitted_ac } : {}),
      shortfall: window.unserved_wh > 0 || window.charge_shortfall,
      dispatch_status:
        input.mission &&
        window.unserved_wh > 0 &&
        unestablishedSources(input, window.point).length > 0
          ? 'unresolved'
          : window.dispatch_status,
    };
    return { item, selection };
  };
  for (const window of operating?.windows ?? []) {
    const { item, selection } = prepareWindow(window);
    if (!item)
      return {
        house_voltage_v: volts,
        status: missingExactStatus(selection),
        issue: 'A required operating interval has no exact product choice.',
        selection,
      };
    demand.push(item);
  }
  for (const point of coordinated ? [] : input.operating_cases) {
    const watts = loadBusPower(input, seedSelection, choices, point);
    if (watts === undefined)
      return {
        house_voltage_v: volts,
        status: 'unresolved' as const,
        issue: 'A selected conversion path lacks an applicable efficiency basis.',
        selection: seedSelection,
      };
    const sourceAvailable = Math.min(
      point.source_available_w!,
      primary!.voltage_v * primary!.maximum_current_a,
    );
    const desired = sourceAvailable > 0 ? watts + volts * point.requested_charge_a : 0;
    const chargePort = charger?.ports?.find(
      (port) => port.id === charger.power_paths?.[0]?.to_port,
    );
    const maximum = (value: number | { max: number } | null | undefined) =>
      typeof value === 'number' ? value : value?.max;
    const outputA = maximum(chargePort?.current_a);
    const capacityW = Math.min(
      maximum(chargePort?.power_w) ?? Infinity,
      outputA === undefined ? Infinity : outputA * volts,
    );
    const chargeOutput = Math.min(desired, sourceAvailable * chargerEfficiency!, capacityW);
    const charge = evaluateChargingBus({
      bus_voltage_v: volts,
      source_available_w: sourceAvailable * chargerEfficiency!,
      source_dispatched_w: chargeOutput,
      load_bus_w: watts,
      battery_current_limit_a: point.requested_charge_a,
      ...(input.storage.operation
        ? { charge_enabled: input.storage.operation.charge_enabled }
        : {}),
      ...(control ? { control } : {}),
      active_source_ids: sourceAvailable > 0 ? [primary!.id] : [],
    });
    const row: DcDemandCase = {
      id: point.id,
      hours: point.hours,
      active_load_ids: point.active_load_ids,
      load_bus_w: watts,
      source_available_w: sourceAvailable,
      requested_charge_a: point.requested_charge_a,
      charge_output_w: chargeOutput,
      charger_input_w: chargeOutput / chargerEfficiency!,
      battery_current_a: (watts - chargeOutput) / volts,
    };
    const generation = generate(input, volts, point, chargeOutput);
    const selection =
      (input.mission && pointSelections.get(generation.result_digest)) ||
      select(input, generation, fixed);
    if (input.mission) pointSelections.set(generation.result_digest, selection);
    const exact = exactChoices(selection, [], { selection: seedSelection, choices });
    if (!exact)
      return {
        house_voltage_v: volts,
        status: missingExactStatus(selection),
        issue: 'A required operating case has no exact product choice.',
        selection,
      };
    demand.push({
      row,
      charge,
      selection,
      choices: exact,
      shortfall: sourceAvailable > 0 && chargeOutput < desired,
    });
  }

  const template = demand[0]!;
  // Preterminated PV assemblies are exact equipment, not general stock wire.
  const ordinaryInput = usesExactPv(input)
    ? { ...input, cables: input.cables.filter((cable) => !cable.assembly_component_id) }
    : input;
  if (!ordinaryInput.cables.length)
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'The DC house system needs ordinary field conductor alternatives.',
      selection: template.selection,
    };
  const storageCases = demand.map((item) => ({
    current_a: item.row.battery_current_a,
    unavailable_strings: item.point?.unavailable_strings ?? [],
  }));
  const realizedStorage =
    installedDispatch && storageProposal
      ? fitDcStorageInterconnections(ordinaryInput, bank, storageProposal, storageCases, choose)
      : undefined;
  const fittedBinding = bindProductSelection(template.selection, template.choices);
  const fitting = fitDcDesign(
    ordinaryInput,
    template.selection,
    fittedBinding,
    demand.map(({ row }) => row),
    choose,
    realizedStorage?.installed,
  );
  if (!('handoff' in fitting))
    return {
      house_voltage_v: volts,
      status: fitting.status ?? ('unresolved' as const),
      issue: fitting.issue,
      selection: template.selection,
    };
  const fittedSolar =
    solar && solarController && solarArray && solarBinding
      ? fitDcPvArray(input, solarArray, solar, solarController, solarBinding, choose)
      : undefined;
  if (solar && !fittedSolar)
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'The selected PV array lacks a complete fitted input circuit.',
      selection: template.selection,
      solar,
    };
  const fittedSolarGroups = solarGroups.map((group) => ({
    ...group,
    fit: fitDcPvArray(
      group.scoped,
      group.array,
      group.envelope!,
      group.controller!,
      group.binding!,
      choose,
    ),
  }));
  const heldFit = fittedSolarGroups.find(({ fit }) => !fit);
  if (heldFit)
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'No complete installed input circuit for ' + heldFit.requirements.id + '.',
      selection: template.selection,
    };
  const groupTopologies = fittedSolarGroups.map(({ fit }) => fit!.topology);
  const intermediateStorage = installedDispatch
    ? realizedStorage
    : storageProposal &&
      fitDcStorageInterconnections(input, bank, storageProposal, storageCases, choose);
  // A fitted v21 search has already consumed this attempt's AC choices.
  // A held fit must not replay the decision keys or change physical selection.
  const fittedAc = usesCompletedPracticalAc(input)
    ? exactAcFitting
    : (exactAcFitting ?? selectAcFitting());
  if (input.ac && !fittedAc)
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'AC distribution cannot be fitted with the exact equipment and cable inventory.',
      selection: template.selection,
    };
  if (usesFittedOperation(input)) {
    exactAcFitting = fittedAc;
    acOperatingPlans.clear();
    exactFittedOperation = fittedDcOperation(ordinaryInput, fittedBinding, fitting, {
      ...(realizedStorage?.installed ? { bank: realizedStorage.installed.topology } : {}),
      arrays: [
        ...(fittedSolar && input.solar
          ? [{ id: input.solar.id, topology: fittedSolar.topology }]
          : []),
        ...fittedSolarGroups.map(({ requirements, fit }) => ({
          id: requirements.id,
          topology: fit!.topology,
        })),
      ],
      instances: [
        ...(realizedStorage?.installed?.instances ?? []),
        ...(fittedSolar?.instances ?? []),
        ...fittedSolarGroups.flatMap(({ fit }) => fit!.instances),
      ],
    });
    const qualified = replayDispatch();
    if (!qualified.trajectory.complete || !qualified.windows.length)
      return {
        house_voltage_v: volts,
        status: 'unresolved' as const,
        issue: 'Fitted dispatch lacks a complete storage trajectory.',
        selection: template.selection,
      };
    const actual: Demand[] = [];
    for (const window of qualified.windows) {
      const { item, selection } = prepareWindow(window);
      if (!item)
        return {
          house_voltage_v: volts,
          status: missingExactStatus(selection),
          issue: 'Fitted dispatch exceeds the exact product selection envelope.',
          selection,
        };
      actual.push(item);
    }
    demand.splice(0, demand.length, ...actual);
    operating = qualified;
  }
  if (input.active_installation) {
    const physical = [
      ...(fittedBinding.input.architecture.installation.component_instances ?? []),
      ...(fitting.handoff.component_instances ?? []),
      ...(fittedSolar?.instances ?? []),
      ...fittedSolarGroups.flatMap(({ fit }) => fit!.instances),
    ].map(({ id, component_id }) => [id, component_id] as const);
    const exact = new Map([
      ...physical,
      ...(fittedAc?.equipment ?? []).map(
        ({ instance_id, component_id }) => [instance_id, component_id] as const,
      ),
    ]);
    input = {
      ...input,
      active_installation: materializePlacement(input, input.active_installation, exact, choose),
    };
  }
  const { route_refinement, ...physicalHandoff } = fitting.handoff;
  const physical_configuration_digest = passportDigest({
    ...physicalHandoff,
    ...(fittedAc
      ? {
          ac: input.mission
            ? {
                arrangement: fittedAc.arrangement,
                equipment: fittedAc.equipment,
                leads: fittedAc.leads,
              }
            : fittedAc,
        }
      : {}),
    ...(fittedSolar ? { pv_array: fittedSolar.topology } : {}),
    ...(groupTopologies.length ? { pv_arrays: groupTopologies } : {}),
    ...(storageProposal ? { storage_assembly: storageProposal } : {}),
    ...(intermediateStorage ? { storage_interconnections: intermediateStorage } : {}),
    route_segments: route_refinement?.segments ?? [],
    ...(input.active_installation ? { proposed_installation: input.active_installation } : {}),
  });
  const actualAcPoints =
    input.fitted_operation && fittedAc
      ? [
          ...new Map(
            [
              ...fittedAc.points,
              ...demand.flatMap(({ point }) => (point?.ac ? [point.ac] : [])),
            ].map((point) => [serializePassportValue(point), point]),
          ).values(),
        ]
      : undefined;
  const repeatedProofs = new Map<string, ReturnType<typeof evaluateRecommendation>>();
  const evaluateItem = (item: Demand) => {
    // E5 dispatch changes operating power but retains the exact role ports
    // and paths. The recommendation still replays each interval's selection.
    const bound =
      input.ac && seedBinding ? seedBinding : bindProductSelection(item.selection, item.choices);
    const fitted = fitting.handoff;
    // Only owner provenance changes. The selected equipment, attachment
    // positions, wire pairs and protection are the actual same proposal.
    const wiring = fitted.route_refinement
      ? {
          ...fitted,
          route_refinement: {
            ...fitted.route_refinement,
            selection_digest: item.selection.result_digest,
            candidate_id: item.selection.input.candidate_id,
          },
        }
      : fitted;
    const batteryFn = bank.engineering_profile?.functional_model?.functions.find(
      (f) => f.kind === 'battery',
    );
    // Current source-backed admission needs an independent project setting.
    // Historical design inputs retain the originally generated settings.
    const configuredChemistry =
      controlInput?.configured_chemistry ??
      (bank.battery_discharge_service?.fitted_limit_version ? undefined : bank.battery?.chemistry);
    const chargerUses: FunctionalEngineeringContext['uses'] = designSources(input).flatMap(
      (source) => {
        const chargeRole = 'charging.' + source.id;
        const selectedCharger = record(input, choices, chargeRole);
        const chargeEdge = bound.input.architecture.power_topology.edges.find(
          (edge) => edge.kind === 'power_path' && edge.instance_id === chargeRole,
        );
        const chargerFn = selectedCharger?.engineering_profile?.functional_model?.functions.find(
          (f) => f.kind === 'charge_controller',
        );
        const sourceOutput = (row: DcDemandCase) =>
          row.source_dispatch?.find((entry) => entry.source_id === source.id)?.delivered_output_w ??
          row.charge_output_w;
        const outputW = sourceOutput(item.row);
        return chargerFn && chargeEdge?.kind === 'power_path'
          ? [
              {
                id: coordinated
                  ? 'designed-charge-operation.' + source.id
                  : 'designed-charge-operation',
                instance_id: chargeRole,
                function_id: chargerFn.id,
                power_path_id: chargeEdge.power_path_id,
                mode: 'charge',
                direction: 'forward' as const,
                input_voltage_v: source.voltage_v,
                output_voltage_v: volts,
                output_power_w: outputW,
                current_a: outputW / volts,
                rating_basis: 'continuous' as const,
                ...(controlInput && configuredChemistry
                  ? {
                      charger_settings: {
                        chemistry: configuredChemistry,
                        max_voltage_v: volts,
                        max_current_a: Math.max(
                          ...demand.map(({ row }) => sourceOutput(row) / volts),
                        ),
                        equalization: controlInput.equalization,
                        temperature_compensation: controlInput.temperature_compensation,
                      },
                    }
                  : {}),
                ...(() => {
                  const configured =
                    selectedCharger?.engineering_profile?.source_specification?.facts.filter(
                      (fact) =>
                        fact.quantity === 'self_consumption' &&
                        fact.normalized.unit === 'W' &&
                        fact.conditions.length === 0 &&
                        fact.unresolved_conditions.length === 0 &&
                        ['operating', 'continuous', 'absolute'].includes(fact.basis),
                    );
                  const watts =
                    configured?.length === 1 ? configured[0]!.normalized.value : undefined;
                  return outputW === 0 && typeof watts === 'number'
                    ? { baseline_input_power_w: watts }
                    : {};
                })(),
                efficiency_assumption: {
                  fraction: efficiency(selectedCharger)!,
                  rationale: 'Verified selected single-path conversion efficiency',
                },
                conditions: [],
              },
            ]
          : [];
      },
    );
    const directionalPoints: InstalledDcConversionPoint[] = designSources(input).flatMap(
      (source) => {
        const plan = source.reversible;
        const selected = record(input, choices, 'charging.' + source.id);
        const assumption = plan?.assumption_id ?? input.charging_control?.assumption_id;
        if (!assumption || !installedDispatch) return [];
        const reverse = !!plan && item.row.active_load_ids.includes(plan.load_id);
        return bound.input.architecture.power_topology.edges.flatMap((edge) => {
          if (edge.kind !== 'power_path' || edge.instance_id !== 'charging.' + source.id) return [];
          const path = selected?.power_paths?.find((row) => row.id === edge.power_path_id);
          if (!plan && !path?.dc_conversion) return [];
          const charging = edge.from === 'charging.' + source.id + '.input';
          const duty = path?.dc_conversion;
          const ambient =
            duty && hasDirectionalScope(duty) ? directionalDesignAmbient(input) : undefined;
          return [
            {
              edge_id: edge.id,
              mode: charging ? ('charge' as const) : ('supply' as const),
              enabled: charging ? !reverse : reverse,
              assumption_id: assumption,
              source_separation:
                plan?.source_separation ??
                source.regulation?.reverse_current_blocking ??
                'unresolved',
              ...(plan ? { external_source_domain_id: 'domain.source.' + source.id } : {}),
              ...(ambient === undefined
                ? {}
                : { ambient_c: ambient, ambient_assumption_id: input.installation.assumption_id }),
            },
          ];
        });
      },
    );
    const discharge = item.row.battery_current_a >= 0;
    const memberDuty = storageProposal
      ? storageAssemblyDuty(
          storageProposal,
          input,
          item.row.battery_current_a,
          item.point?.unavailable_strings ?? [],
          installedDispatch ? (item.point?.isolated_strings ?? []) : [],
        )
      : undefined;
    const operativeCurrent = memberDuty
      ? memberDuty.maximum_member_current_a
      : Math.abs(item.row.battery_current_a);
    const operativeVoltage = storageProposal && unit ? unit.nominalVoltageV : volts;
    const installedAssembly = realizedStorage?.installed?.topology;
    const fittedAssembly = installedAssembly && {
      ...installedAssembly,
      point: {
        current_a: item.row.battery_current_a,
        terminal_voltage_v: volts,
        active_string_ids: memberDuty?.available_string_ids ?? [],
        open_string_ids: storageProposal!.strings
          .filter((string) => item.point?.isolated_strings?.includes(string.ordinal))
          .map((string) => string.id),
        ...(memberDuty?.maximum_branch_fraction == null
          ? {}
          : { maximum_string_fraction: memberDuty.maximum_branch_fraction }),
        ...(bank.battery_discharge_service?.fitted_limit_version && item.memberDischarge
          ? { member_discharge: item.memberDischarge }
          : {}),
      },
    };
    const memberInstances = fittedAssembly
      ? fittedAssembly.strings
          .filter((string) => fittedAssembly.point.active_string_ids.includes(string.id))
          .flatMap((string) => string.members.map((member) => member.instance_id))
      : ['storage'];
    const functional: FunctionalEngineeringContext | undefined =
      batteryFn || chargerUses.length > 0
        ? {
            version: 'functional-engineering.v2',
            operating_point: 'electrical-operating-point.v1',
            uses: [
              ...(batteryFn && (!coordinated || operativeCurrent !== 0)
                ? memberInstances.map((instance_id) => ({
                    id: installedAssembly
                      ? 'designed-storage-duty.' + instance_id
                      : 'designed-storage-duty',
                    instance_id,
                    function_id: batteryFn.id,
                    mode: discharge ? 'discharge' : 'charge',
                    direction: discharge ? ('forward' as const) : ('reverse' as const),
                    input_voltage_v: operativeVoltage,
                    output_voltage_v: operativeVoltage,
                    ...(operativeCurrent === null ? {} : { current_a: operativeCurrent }),
                    series_count: 1,
                    parallel_count: 1,
                    battery_source_protection_binding_id: 'storage.dc',
                    ...(input.storage.operation
                      ? {
                          ...(input.storage.operation.cell_temperature_c === undefined
                            ? {}
                            : {
                                temperature_c: input.storage.operation.cell_temperature_c,
                                temperature_point: 'battery_cell' as const,
                              }),
                          bms_state: {
                            charge_enabled:
                              item.point?.charge_enabled ?? input.storage.operation.charge_enabled,
                            discharge_enabled:
                              item.point?.discharge_enabled ??
                              input.storage.operation.discharge_enabled,
                          },
                        }
                      : {}),
                    conditions: [],
                  }))
                : []),
              ...chargerUses,
            ],
          }
        : undefined;
    const recommendationInput: Parameters<typeof evaluateRecommendation>[0] = {
      schema_version: '1.0.0',
      sources: [
        {
          selection: item.selection,
          handoff: {
            fitted_wiring: {
              ...wiring,
              ...(input.active_installation
                ? { proposed_installation: input.active_installation }
                : {}),
              ...(fittedAc && item.point?.ac && item.row.ac
                ? {
                    ac_system: {
                      ...fittedAc,
                      ...(actualAcPoints ? { points: actualAcPoints } : {}),
                      point: item.point.ac,
                      flow: item.row.ac,
                      hours: item.row.hours,
                      ...(input.fitted_operation
                        ? {
                            fitted_operating: {
                              version: usesExactBroaderAc(input)
                                ? ('fitted-ac-operating.v4' as const)
                                : usesBroaderAc(input)
                                  ? ('fitted-ac-operating.v3' as const)
                                  : usesCompleteFittedProof(input)
                                    ? ('fitted-ac-operating.v2' as const)
                                    : ('fitted-ac-operating.v1' as const),
                              basis: input.fitted_operation,
                              ...(item.point.scheduled_event
                                ? { scheduled_event: item.point.scheduled_event }
                                : {}),
                            },
                          }
                        : {}),
                      ...(item.startupStorage ? { startup_storage: item.startupStorage } : {}),
                    },
                  }
                : {}),
              ...(fittedSolar
                ? {
                    pv_array: fittedSolar.topology,
                  }
                : {}),
              ...(groupTopologies.length ? { pv_arrays: groupTopologies } : {}),
              ...(storageProposal &&
              input.assumptions.some(
                (a) =>
                  a.id === storageProposal.basis.assumption_id &&
                  a.origin === 'project' &&
                  a.statement.trim(),
              )
                ? { battery_bases: [{ bank_id: 'storage', basis: storageProposal.basis }] }
                : {}),
              ...(fittedSolar || fittedAc || fittedSolarGroups.length
                ? {
                    component_instances: [
                      ...(wiring.component_instances ?? []),
                      ...(fittedSolar?.instances ?? []),
                      ...fittedSolarGroups.flatMap(({ fit }) => fit!.instances),
                      ...(fittedAc?.equipment
                        .filter(
                          ({ instance_id }) =>
                            instance_id !== inverterRole &&
                            instance_id !== chargerRole &&
                            (!secondary || instance_id !== 'ac.inverter.secondary'),
                        )
                        .map(({ instance_id, component_id }) => ({
                          id: instance_id,
                          component_id,
                          status: 'selected' as const,
                        })) ?? []),
                    ],
                  }
                : {}),
              ...(fittedAssembly ? { storage_assembly: fittedAssembly } : {}),
              ...(directionalPoints.length ? { directional_dc_conversion: directionalPoints } : {}),
              ...(installedDispatch
                ? {
                    dc_dispatch: {
                      version: usesCompleteFittedProof(input)
                        ? ('installed-dc-dispatch.v5' as const)
                        : usesFittedOperation(input)
                          ? ('installed-dc-dispatch.v4' as const)
                          : projected
                            ? ('installed-dc-dispatch.v3' as const)
                            : input.mission
                              ? ('installed-dc-dispatch.v2' as const)
                              : ('installed-dc-dispatch.v1' as const),
                      ...(item.normal_ac_dispatch
                        ? { normal_ac_dispatch: item.normal_ac_dispatch }
                        : {}),
                      ...(input.mission && item.point
                        ? {
                            mission_basis: {
                              minimum_soc: input.storage.minimum_soc,
                              maximum_soc: input.storage.maximum_soc,
                              ...(input.storage.operation?.cell_temperature_c !== undefined
                                ? { cell_temperature_c: input.storage.operation.cell_temperature_c }
                                : {}),
                              ...(input.storage.operation?.bms_discharge_permission === undefined
                                ? {}
                                : {
                                    bms_discharge_permission:
                                      input.storage.operation.bms_discharge_permission,
                                  }),
                              maximum_feeder_drop_v: input.installation.maximum_drop_v,
                              unestablished_source_ids: unestablishedSources(input, item.point),
                            },
                          }
                        : {}),
                      assumption_id: input.installation.assumption_id,
                      ...(input.fitted_operation
                        ? {
                            fitted_operating: {
                              version: usesCompleteFittedProof(input)
                                ? ('fitted-dc-operating.v2' as const)
                                : ('fitted-dc-operating.v1' as const),
                              assumption_id: input.fitted_operation.assumption_id,
                              status: item.fitted_operation?.status ?? ('unresolved' as const),
                              house_adjustment_w:
                                item.row.load_bus_w - (item.unfitted_load_w ?? item.row.load_bus_w),
                              basis: input.fitted_operation,
                              ...(usesCompleteFittedProof(input)
                                ? {
                                    sources:
                                      item.fitted_operation &&
                                      'source_input_w' in item.fitted_operation
                                        ? Object.entries(
                                            item.fitted_operation.source_input_w ?? {},
                                          ).map(([id, resource_w]) => {
                                            const trace = item.row.source_dispatch?.find(
                                              ({ source_id }) => source_id === id,
                                            );
                                            return {
                                              domain_id: 'domain.source.' + id,
                                              terminal_w: trace?.delivered_input_w ?? 0,
                                              resource_w,
                                            };
                                          })
                                        : [],
                                  }
                                : {}),
                              ...(item.fitted_operation &&
                              'domains' in item.fitted_operation &&
                              item.fitted_operation.domains
                                ? {
                                    domains: item.fitted_operation.domains.map(
                                      ({ replay_input }) => replay_input,
                                    ),
                                  }
                                : {}),
                            },
                          }
                        : {}),
                      requested_load_w: item.row.load_bus_w,
                      delivered_load_w: item.row.served_load_bus_w!,
                      storage_current_a: item.row.battery_current_a,
                      ...(item.point?.discharge_enabled === undefined
                        ? {}
                        : { discharge_enabled: item.point.discharge_enabled }),
                    },
                  }
                : {}),
            },
            ...(functional ? { functional_engineering: functional } : {}),
          },
        },
      ],
      construction: {
        mode: 'explicit',
        choices: [
          {
            selection_digest: item.selection.result_digest,
            bindings: item.choices,
          },
        ],
      },
      preference: input.preference,
      context: input.recommendation_context,
    };
    const proofId = input.mission ? passportDigest(recommendationInput) : undefined;
    const recommendation =
      (proofId && repeatedProofs.get(proofId)) ||
      evaluateRecommendation(
        recommendationInput,
        undefined,
        exactOperatingSnapshot,
        input.published_rating_basis !== undefined,
        input.published_rating_basis !== undefined,
        input.published_rating_basis === 'published-rating-applicability.v2',
        input.functional_rating_duty !== undefined,
      );
    if (proofId) repeatedProofs.set(proofId, recommendation);
    const passport = recommendation.options[0]!.passport;
    const normative = passport.decisions.filter((d) => d.code === 'project_default_missing');
    const physical = passport.decisions.filter(
      (d) =>
        d.code !== 'project_default_missing' &&
        (!input.mission || d.code !== 'explicit_mission_delivery'),
    );
    const attachmentDecisions = [
      ...fitting.attachment_decisions,
      ...(fittedSolar?.attachment_decisions ?? []),
      ...fittedSolarGroups.flatMap(({ fit }) => fit!.attachment_decisions),
    ];
    const attachmentStates = attachmentDecisions.map((row) => row.status);
    // The branch event is evaluated by the existing circuit consumer. The
    // common scalar event has no independent feeder/converter-side waveform.
    const timedEnvelope =
      input.installation.startup.kind === 'single_event'
        ? ('unresolved' as const)
        : ('steady_only' as const);
    const undersized = fitting.proposed.some((wire) => wire.adequate === false);
    const unknownWire = fitting.proposed.some((wire) => wire.adequate === undefined);
    const physicalStatus =
      undersized ||
      memberDuty?.status === 'blocked' ||
      (coordinated && !storageProposal && Boolean(item.point?.unavailable_strings?.length)) ||
      intermediateStorage?.status === 'blocked' ||
      storageProposal?.permission === 'blocked' ||
      storageProposal?.quantity_status === 'blocked' ||
      attachmentStates.includes('blocked') ||
      physical.some((d) => d.status === 'blocked')
        ? ('blocked' as const)
        : !fitting.envelope_declared ||
            (storageProposal?.internal_fit_status === 'unresolved' && !fittedAssembly) ||
            (installedDispatch &&
              (memberDuty?.status === 'unresolved' ||
                storageProposal?.quantity_status === 'unresolved' ||
                (storageProposal &&
                  (storageProposal.matching !== 'required' ||
                    (!batteryFn &&
                      !(
                        fittedAssembly &&
                        bank.battery_discharge_service?.fitted_limit_version &&
                        (item.row.battery_current_a === 0 ||
                          (item.row.battery_current_a > 0 && item.memberDischarge))
                      )))))) ||
            (fitting.fault_findings?.some((finding) => finding.status === 'unresolved') ?? false) ||
            timedEnvelope === 'unresolved' ||
            unknownWire ||
            attachmentStates.includes('unresolved') ||
            physical.some((d) => d.status === 'unresolved')
          ? ('unresolved' as const)
          : ('satisfied' as const);
    // Keep the broader installed passport and all unresolved decisions. The
    // proposal's physical scope separately reports the independently evaluated
    // engineering facts while jurisdiction/authority remains an open task.
    return {
      demand: item.row,
      ...(item.fitted_operation ? { fitted_operation: item.fitted_operation } : {}),
      ...(item.fitted_ac ? { fitted_ac: item.fitted_ac } : {}),
      ...(item.point?.scheduled_event ? { scheduled_event: item.point.scheduled_event } : {}),
      physical_configuration_digest,
      charging: item.charge,
      shortfall: item.shortfall,
      ...(item.dispatch_status === undefined ? {} : { dispatch_status: item.dispatch_status }),
      proposed: fitting.proposed,
      ...(memberDuty ? { storage_member_duty: memberDuty } : {}),
      ...(fitting.fault_findings ? { fault_findings: fitting.fault_findings } : {}),
      attachment_decisions: attachmentDecisions,
      timed_envelope_status: timedEnvelope,
      operating_envelope_status: fitting.envelope_declared
        ? ('established' as const)
        : ('unresolved' as const),
      physical_status: physicalStatus,
      pending_normative_decision_ids: normative.map((d) => d.id),
      recommendation,
    };
  };
  const scenarios = demand.map(evaluateItem);
  let time = 0;
  const slices: OperationalSlice[] = scenarios.map((scenario) => {
    const start_h = time;
    time += scenario.demand.hours;
    const electrical = scenario.physical_status;
    const states = [
      electrical,
      scenario.charging.status,
      ...(scenario.dispatch_status ? [scenario.dispatch_status] : []),
      ...(scenario.shortfall ? ['blocked' as const] : []),
    ];
    return {
      start_h,
      end_h: time,
      load_bus_w: scenario.demand.load_bus_w,
      source_bus_w: scenario.demand.charge_output_w,
      charge_limit_a: scenario.demand.requested_charge_a,
      mandatory: states.includes('blocked')
        ? 'blocked'
        : states.includes('unresolved')
          ? 'unresolved'
          : 'satisfied',
      causes: [],
      trace: scenario.demand.id,
    };
  });
  // Qualification identifies whether the design meets its objectives. Its
  // blocked status does not turn power already delivered by a source into
  // curtailed generation. Replay the actual dispatch independently in v4.
  const energy =
    usesFittedOperation(input) && operating
      ? operating.trajectory
      : installedDispatch
        ? simulateEnergyTrajectory(
            slices.map((slice, i) => ({
              ...slice,
              mandatory: 'satisfied',
              ...(operating?.windows[i]?.battery_limit
                ? { maximum_discharge_bus_w: operating.windows[i]!.battery_limit!.maximum_bus_w }
                : {}),
              ...(operating?.windows[i]?.discharge_enabled === false
                ? { discharge_enabled: false }
                : {}),
              ...(operating?.windows[i]?.available_storage_fraction === undefined
                ? {}
                : { available_storage_fraction: operating.windows[i]!.available_storage_fraction }),
            })),
            store,
          )
        : simulateEnergyTrajectory(slices, store);
  const acEnergy = fittedAc
    ? scenarios.reduce(
        (sum, scenario) => {
          const ac = scenario.demand.ac!;
          const hours = scenario.demand.hours;
          return {
            requested_ac_wh:
              sum.requested_ac_wh +
              ac.requested_w * hours +
              (ac.automatic_interruption?.requested_wh ?? 0),
            delivered_ac_wh: sum.delivered_ac_wh + ac.delivered_w * hours,
            unserved_ac_wh:
              sum.unserved_ac_wh + ac.unserved_wh + (ac.automatic_interruption?.requested_wh ?? 0),
            external_input_wh: sum.external_input_wh + ac.external_input_w * hours,
            inverter_input_wh: sum.inverter_input_wh + ac.delivered_inverter_input_w * hours,
            inverter_loss_wh: sum.inverter_loss_wh + ac.inverter_loss_w * hours,
            charger_input_wh: sum.charger_input_wh + ac.charger_input_w * hours,
            charger_output_wh: sum.charger_output_wh + ac.charger_output_w * hours,
            charger_loss_wh: sum.charger_loss_wh + ac.charger_loss_w * hours,
          };
        },
        {
          requested_ac_wh: 0,
          delivered_ac_wh: 0,
          unserved_ac_wh: 0,
          external_input_wh: 0,
          inverter_input_wh: 0,
          inverter_loss_wh: 0,
          charger_input_wh: 0,
          charger_output_wh: 0,
          charger_loss_wh: 0,
        },
      )
    : undefined;

  const fittedInterval = (
    scenario: ReturnType<typeof evaluateItem>,
    step: import('./operational-plan.js').EnergyStep,
    reserve: number | undefined,
  ) => {
    const hours = step.end_h - step.start_h;
    const dc =
      scenario.fitted_operation && 'domains' in scenario.fitted_operation
        ? scenario.fitted_operation
        : undefined;
    const ac =
      scenario.fitted_ac && 'loss_upper_w' in scenario.fitted_ac ? scenario.fitted_ac : undefined;
    const output = scenario.demand.ac;
    const sources = scenario.demand.source_dispatch ?? [];
    const sourceW =
      sources
        .filter((row) => row.source_id !== acChargerSource)
        .reduce((sum, row) => sum + (row.fitted_source_input_w ?? row.delivered_input_w), 0) +
      (output?.external_input_w ?? 0);
    const availableResource = sources
      .filter(({ source_id }) => source_id !== acChargerSource)
      .reduce((sum, row) => sum + (row.resource_input_w ?? row.available_input_w), 0);
    const sourceConversion = sources.reduce((sum, row) => sum + row.conversion_loss_w, 0);
    const inverterConversion = output?.inverter_loss_w ?? 0;
    const loadConversion =
      dc?.conversions?.reduce((sum, row) => sum + row.conversion_loss_w, 0) ?? 0;
    const conversionW = sourceConversion + inverterConversion + loadConversion;
    const dcUseful = dc?.domains
      ?.flatMap(({ terminals }) => terminals)
      .filter(({ id }) => id.startsWith('demand.'))
      .reduce((sum, row) => sum + row.power_w, 0);
    const usefulAc = output?.delivered_w ?? 0;
    const conductor = (dc?.losses?.conductor_w ?? 0) + (ac?.conductor_loss_upper_w ?? 0);
    const contact = (dc?.losses?.contact_w ?? 0) + (ac?.contact_loss_upper_w ?? 0);
    const passive = (dc?.losses?.passive_w ?? 0) + (ac?.passive_loss_upper_w ?? 0);
    // A shortfall is an allocation diagnostic. The requested network
    // currents do not establish actual partial-supply terminal power.
    const completeAccounting = usesCompleteFittedProof(input);
    const fullService = step.unserved_wh === 0 && (!output || output.unserved_wh === 0);
    const stated =
      (completeAccounting ? fullService : step.unserved_wh === 0) &&
      dcUseful !== undefined &&
      dc?.status === 'satisfied' &&
      (!output || ac?.status === 'satisfied') &&
      (!completeAccounting ||
        (dc.battery_terminal_w !== undefined &&
          sources.every(
            (row) =>
              row.source_id === acChargerSource ||
              row.delivered_input_w === 0 ||
              row.fitted_source_input_w !== undefined,
          )));
    const balance = stated
      ? (sourceW - dcUseful - usefulAc - conversionW - conductor - contact - passive) * hours -
        step.storage_loss_wh -
        step.battery_delta_wh
      : undefined;
    const storageBalance =
      stated && dc?.battery_terminal_w !== undefined
        ? dc.battery_terminal_w * hours + step.storage_loss_wh + step.battery_delta_wh
        : undefined;
    return {
      start_h: step.start_h,
      end_h: step.end_h,
      available_dc_resource_wh: availableResource * hours,
      dispatched_resource_wh: sourceW * hours,
      source_conversion_loss_wh: sourceConversion * hours,
      inverter_conversion_loss_wh: inverterConversion * hours,
      dc_load_conversion_loss_wh: loadConversion * hours,
      ...(completeAccounting
        ? {
            source_conversion_output_wh:
              sources.reduce((sum, row) => sum + row.delivered_output_w, 0) * hours,
            clipped_dc_resource_wh:
              sources.reduce((sum, row) => sum + (row.clipped_input_w ?? 0), 0) * hours,
            battery_charge_terminal_wh: stated
              ? Math.max(0, -(dc?.battery_terminal_w ?? 0)) * hours
              : null,
            battery_discharge_terminal_wh: stated
              ? Math.max(0, dc?.battery_terminal_w ?? 0) * hours
              : null,
            storage_balance_error_wh: storageBalance ?? null,
          }
        : {}),
      ...(stated
        ? {
            useful_dc_wh: dcUseful * hours,
            useful_ac_wh: usefulAc * hours,
            conductor_loss_wh: conductor * hours,
            contact_loss_wh: contact * hours,
            passive_loss_wh: passive * hours,
            // The power/voltage solver converges to 1e-10 relative V. Allow
            // accumulated binary residual across independently solved domains.
            balance_status:
              Math.abs(balance!) <= 1e-7 * Math.max(1, Math.abs(sourceW) * hours, step.demand_wh) &&
              (!completeAccounting ||
                (storageBalance !== undefined &&
                  Math.abs(storageBalance) <= 1e-7 * Math.max(1, Math.abs(step.battery_delta_wh))))
                ? ('satisfied' as const)
                : ('unresolved' as const),
          }
        : { balance_status: 'unresolved' as const }),
      balance_error_wh: balance ?? null,
      battery_terminal_wh:
        dc?.battery_terminal_w === undefined || !stated ? null : dc.battery_terminal_w * hours,
      battery_delta_wh: step.battery_delta_wh,
      storage_loss_wh: step.storage_loss_wh,
      unserved_bus_wh: step.unserved_wh,
      curtailed_bus_wh: step.curtailed_wh,
      ending_stored_wh: step.ending_wh,
      reserve_wh: reserve,
      ...(scenario.scheduled_event && ac
        ? {
            event: {
              ...scenario.scheduled_event,
              incremental_useful_ac_wh:
                ac.incremental_event_w === undefined ? null : ac.incremental_event_w * hours,
              incremental_apparent_vah:
                ac.incremental_event_va === undefined ? null : ac.incremental_event_va * hours,
            },
          }
        : {}),
    };
  };
  const fittedEnergy =
    usesFittedOperation(input) && operating && energy.complete
      ? scenarios.map((scenario, i) =>
          fittedInterval(scenario, energy.steps[i]!, energy.reserve_wh),
        )
      : undefined;

  const checkIntervalEnergy = (
    scenario: ReturnType<typeof evaluateItem>,
    step: import('./operational-plan.js').EnergyStep | undefined,
  ): import('./engineering-passport-contracts.js').PassportStatus => {
    if (!step || !scenario.fitted_operation) return 'unresolved';
    if (scenario.fitted_operation.status !== 'satisfied') return scenario.fitted_operation.status;
    if (scenario.demand.ac && scenario.fitted_ac?.status !== 'satisfied')
      return scenario.fitted_ac?.status ?? 'unresolved';
    // Partial supply is a diagnostic allocation. Validate the requested
    // electrical network but only reconcile useful service for full delivery.
    if (step.unserved_wh > 0 || (scenario.demand.ac?.unserved_wh ?? 0) > 0) return 'satisfied';
    return fittedInterval(scenario, step, undefined).balance_status;
  };
  const mandatoryFittedEnergy = usesCompleteFittedProof(input)
    ? energy.complete && scenarios.length === energy.steps.length
      ? statusOf(scenarios.map((scenario, i) => checkIntervalEnergy(scenario, energy.steps[i])))
      : ('unresolved' as const)
    : undefined;

  const solarEnergy =
    solar && input.solar
      ? scenarios.reduce(
          (sum, scenario) =>
            sum +
            scenario.demand.hours *
              (scenario.demand.source_dispatch?.find((row) => row.source_id === input.solar!.id)
                ?.delivered_output_w ?? 0),
          0,
        )
      : undefined;
  const solarGoal = input.solar?.minimum_delivered_energy_wh;
  const fittedSolarResults = fittedSolarGroups.map(({ fit, array, requirements, envelope }) => ({
    array_id: requirements.id,
    ...envelope!,
    module_count: array.module_count,
    reference_power_w: array.reference_power_w,
    reference_vmp_v: array.reference_vmp_v,
    reference_imp_a: array.reference_imp_a,
    delivered_energy_wh: scenarios.reduce(
      (sum, scenario) =>
        sum +
        scenario.demand.hours *
          (scenario.demand.source_dispatch?.find(({ source_id }) => source_id === requirements.id)
            ?.delivered_output_w ?? 0),
      0,
    ),
    ...(requirements.minimum_delivered_energy_wh === undefined
      ? {}
      : { minimum_delivered_energy_wh: requirements.minimum_delivered_energy_wh }),
    fitted: fit!.topology,
  }));
  // Replaying the SOC-split schedule can leave one binary64 rounding unit
  // of apparent curtailed energy per interval. Preserve the exact trace
  // and apply this audit allowance only to the aggregate verdict.
  const energyRoundingWh =
    input.ac && energy.complete
      ? Number.EPSILON *
        Math.max(1, energy.generation_bus_wh, energy.demand_bus_wh) *
        energy.steps.length
      : 0;
  const electrical = statusOf(
    scenarios.flatMap((scenario, index) => [
      ...(fittedEnergy?.[index]?.balance_error_wh == null
        ? []
        : [fittedEnergy[index]!.balance_status]),
      ...(usesCompleteFittedProof(input) && mandatoryFittedEnergy ? [mandatoryFittedEnergy] : []),
      scenario.physical_status,
      scenario.charging.status,
      ...(scenario.dispatch_status ? [scenario.dispatch_status] : []),
    ]),
  );
  const fittedFlows = projected
    ? wirePeaks(
        input,
        fittedBinding,
        demand.map(({ row }) => row),
      )?.flows
    : undefined;
  const stringState = (point: Case | undefined) =>
    serializePassportValue([
      [...(point?.unavailable_strings ?? [])].sort((a, b) => a - b),
      [...(point?.isolated_strings ?? [])].sort((a, b) => a - b),
    ]);
  const fittedCurrentVector = (item: Demand | ReturnType<typeof evaluateItem>) => {
    const dc =
      item.fitted_operation && 'domains' in item.fitted_operation
        ? item.fitted_operation.domains
        : undefined;
    const ac = item.fitted_ac && 'sections' in item.fitted_ac ? item.fitted_ac.sections : undefined;
    return new Map([
      ...(dc ?? []).flatMap(({ circuits }) =>
        circuits.map(({ id, current_a }) => [id, current_a] as const),
      ),
      ...(ac ?? []).map(({ id, rms_current_upper_a }) => [id, rms_current_upper_a] as const),
    ]);
  };
  const qualifyProjection = (
    window: NonNullable<typeof operating>['windows'][number],
    options?: MissionProjection,
    step?: import('./operational-plan.js').EnergyStep,
  ) => {
    const { item, selection } = prepareWindow(window, options);
    if (!item)
      return {
        status: missingExactStatus(selection),
        path_witness_h: null,
        passport_digest: null,
        findings: [
          { id: 'exact_selected_interfaces_and_paths', status: missingExactStatus(selection) },
        ],
      };
    const scenario = evaluateItem(item);
    const projectedCurrents = usesFittedOperation(input) ? fittedCurrentVector(item) : undefined;
    const flow = wirePeaks(input, fittedBinding, [item.row])?.flows[0];
    // One established coincident directed vector bounds every fitted outgoing and
    // return leg and their shared rail sums. Taking independent maxima from
    // different cases would discard the simultaneous installation witness.
    const witness =
      flow &&
      fittedFlows?.findIndex(
        (baseline, index) =>
          scenarios[index]!.physical_status === 'satisfied' &&
          scenarios[index]!.charging.status === 'satisfied' &&
          (scenarios[index]!.dispatch_status ?? 'satisfied') === 'satisfied' &&
          stringState(demand[index]!.point) === stringState(item.point) &&
          (!projectedCurrents ||
            (() => {
              const reference = fittedCurrentVector(demand[index]!);
              return [...projectedCurrents].every(([id, current]) => {
                if (current === 0) return true;
                const previous = reference.get(id);
                return (
                  previous !== undefined &&
                  Math.sign(previous) === Math.sign(current) &&
                  Math.abs(current) <= Math.abs(previous) + Math.abs(previous) * Number.EPSILON
                );
              });
            })()) &&
          [...flow].every(([id, watts]) => {
            const covered = baseline.get(id) ?? 0;
            // Round-off of the same routed power, not a rating or sizing margin.
            return watts <= covered + Number.EPSILON * Math.max(1, covered);
          }),
      );
    const covered = witness !== undefined && witness >= 0;
    const findings = scenario.recommendation.options[0]!.passport.decisions.filter(
      (d) =>
        d.status !== 'satisfied' &&
        d.code !== 'project_default_missing' &&
        d.code !== 'explicit_mission_delivery',
    ).map(({ id, status }) => ({ id, status }));
    if (!covered)
      findings.push({ id: 'fitted_coincident_directional_envelope', status: 'unresolved' });
    const accounting = usesCompleteFittedProof(input)
      ? checkIntervalEnergy(scenario, step)
      : 'satisfied';
    if (accounting !== 'satisfied')
      findings.push({ id: 'fitted_interval_energy_balance', status: accounting });
    return {
      status: statusOf([
        scenario.physical_status,
        scenario.charging.status,
        scenario.dispatch_status ?? 'satisfied',
        accounting,
        covered ? 'satisfied' : 'unresolved',
      ]),
      path_witness_h: covered ? (demand[witness!]!.row.start_h ?? null) : null,
      passport_digest: scenario.recommendation.options[0]!.passport.passport_digest,
      findings,
    };
  };
  const storageMargin = storageReserveMargin(input, energy, store, electrical);
  const sourceIds = [
    ...designSources(input).map((source) => source.id),
    ...Object.keys(input.ac?.sources ?? {}),
  ];
  const mission =
    input.mission && operating
      ? projected
        ? assessProjectedDesignMission(
            input,
            operating,
            replayDispatch,
            (window, options) =>
              windowAcFlow(window, undefined, normalAcDispatch(window.point, options)),
            sourceIds,
            nominal ?? undefined,
            electrical,
            physical_configuration_digest,
            qualifyProjection,
            mandatoryFittedEnergy,
          )
        : assessDesignMission(
            input,
            operating,
            replayDispatch,
            windowAcFlow,
            sourceIds,
            nominal ?? undefined,
            electrical,
          )
      : undefined;
  const previousStatus: 'blocked' | 'unresolved' | 'satisfied' =
    (solarGoal !== undefined &&
      solarEnergy !== undefined &&
      solar?.status === 'satisfied' &&
      solarEnergy < solarGoal) ||
    slices.some((s) => s.mandatory === 'blocked') ||
    energy?.steps.some((s) => s.unserved_wh > 0)
      ? 'blocked'
      : !energy.complete ||
          energy.curtailed_wh > energyRoundingWh ||
          slices.some((s) => s.mandatory !== 'satisfied')
        ? 'unresolved'
        : 'satisfied';
  const status = mission
    ? statusOf([
        mission.electrical_capability,
        mission.finite_duration.status,
        ...fittedSolarResults.flatMap(
          ({ array_id, minimum_delivered_energy_wh, delivered_energy_wh }) =>
            minimum_delivered_energy_wh !== undefined &&
            delivered_energy_wh < minimum_delivered_energy_wh
              ? [
                  mission.finite_duration.unestablished_source_ids.includes(array_id)
                    ? ('unresolved' as const)
                    : ('blocked' as const),
                ]
              : [],
        ),
        ...(mission.repeated_cycle.required && mission.repeated_cycle.status !== 'not_requested'
          ? [mission.repeated_cycle.status]
          : []),
        ...(solarGoal !== undefined && solarEnergy !== undefined && solarEnergy < solarGoal
          ? [
              mission.finite_duration.unestablished_source_ids.length > 0
                ? ('unresolved' as const)
                : ('blocked' as const),
            ]
          : []),
      ])
    : previousStatus;
  const practicalReceipts = input.active_installation
    ? scenarios.flatMap(({ recommendation }) => {
        const receipt = recommendation.options[0]!.passport.practical_installation;
        return receipt ? [receipt] : [];
      })
    : [];
  const evaluated = practicalReceipts.map(({ status }) => status.practical);
  const proposedStatus = evaluated.includes('blocked')
    ? ('blocked' as const)
    : evaluated.length > 0 &&
        evaluated.every((value) => value === 'satisfied' || value === 'inapplicable')
      ? ('satisfied' as const)
      : ('unresolved' as const);
  const practical = input.active_installation
    ? {
        plan_id: input.active_installation.id,
        electrical: status,
        proposed_installation: proposedStatus,
        findings: [
          ...new Map(
            practicalReceipts
              .flatMap(({ findings }) => findings)
              .filter((finding) => finding.status === 'blocked' || finding.status === 'unresolved')
              .map((finding) => [finding.id + ':' + finding.status, finding]),
          ).values(),
        ],
        purchasing: practicalReceipts[0]?.purchasing.cost ?? null,
        installed_mass: practicalReceipts[0]?.purchasing.installed_mass ?? null,
        readiness: practicalReceipts.map(({ status }) => status),
        ...(input.active_installation.version === 'proposed-installation.v2'
          ? {
              procurement: practicalReceipts.length
                ? statusOf(
                    practicalReceipts.map(({ status }) =>
                      status.procurement === 'blocked'
                        ? 'blocked'
                        : status.procurement === 'unresolved'
                          ? 'unresolved'
                          : 'satisfied',
                    ),
                  )
                : ('unresolved' as const),
              unavailable_item_ids: [
                ...new Set(
                  practicalReceipts.flatMap(
                    ({ purchasing }) => purchasing.unavailable_item_ids ?? [],
                  ),
                ),
              ],
            }
          : {}),
        routed_conductors:
          practicalReceipts[0]?.conductors.map(({ id, conductor, leg, route }) => ({
            id,
            conductor,
            one_way_m: leg.length_m,
            area_mm2: leg.area_mm2,
            length_basis: route?.length.kind ?? 'unestablished',
          })) ?? [],
        advisory_eligible: scenarios.every(({ recommendation }) =>
          recommendation.options[0]!.recommendation_exclusions.every(
            ({ owner }) => owner !== 'advisory',
          ),
        ),
        preference_facts:
          practicalReceipts[0] && scenarios[0]
            ? installationPreferenceFacts(
                scenarios[0].recommendation.options[0]!,
                practicalReceipts[0],
              )
            : [],
        conductor_sizing_advisories: scenarios[0]
          ? conductorSizingAdvisories(
              input,
              scenarios[0].recommendation.options[0]!.passport,
              fitting.proposed,
            )
          : [],
      }
    : undefined;
  const physicalStorage =
    realizedStorage?.installed &&
    statusOf(
      scenarios.flatMap((scenario) =>
        scenario.recommendation.options[0]!.passport.decisions.filter(
          (decision) =>
            decision.code.startsWith('installed_storage_') ||
            decision.id.startsWith('functional:designed-storage-duty.'),
        ).map((decision) => decision.status),
      ),
    );
  return {
    house_voltage_v: volts,
    status: practical ? statusOf([status, proposedStatus]) : status,
    ...(practical ? { practical } : {}),
    ...(input.solar && status !== 'satisfied'
      ? {
          issue:
            [
              ...(solarGoal !== undefined && solarEnergy !== undefined && solarEnergy < solarGoal
                ? ['solar-energy-goal']
                : []),
              ...new Set(
                scenarios.flatMap((scenario) => [
                  ...(scenario.shortfall ? ['operating-shortfall'] : []),
                  ...scenario.attachment_decisions
                    .filter((decision) => decision.status !== 'satisfied')
                    .map((decision) => 'terminal:' + decision.binding_id),
                  ...scenario.recommendation.options[0]!.passport.decisions.filter(
                    (decision) =>
                      decision.status !== 'satisfied' &&
                      decision.code !== 'project_default_missing',
                  ).map((decision) => decision.id),
                ]),
              ),
            ]
              .slice(0, 8)
              .join(', ') || 'The assembled proposal has open operating obligations.',
        }
      : {}),
    physical_configuration_digest,
    ...(usesExpandedFit(input) && scenarios.length
      ? {
          fitted_inventory: fittedDesignInventory(
            input,
            scenarios[0]!.recommendation.options[0]!.passport,
            physical_configuration_digest,
            fitting.physical_circuits ?? [],
            fixed.map(({ role_id }) => role_id),
            electrical,
          ),
        }
      : {}),
    scenarios,
    energy,
    ...(mission ? { mission } : {}),
    ...(storageMargin ? { storage_reserve_margin: storageMargin } : {}),
    ...(solar && solarArray
      ? {
          solar: {
            ...solar,
            module_count: solarArray.module_count,
            reference_power_w: solarArray.reference_power_w,
            reference_vmp_v: solarArray.reference_vmp_v,
            reference_imp_a: solarArray.reference_imp_a,
            delivered_energy_wh: solarEnergy!,
            ...(fittedSolar ? { fitted: fittedSolar.topology } : {}),
          },
        }
      : {}),
    ...(fittedSolarResults.length ? { solar_groups: fittedSolarResults } : {}),
    ...(operating ? { proposed_trajectory: operating.trajectory } : {}),
    ...(fittedAc && acEnergy ? { ac: fittedAc, ac_energy: acEnergy } : {}),
    ...(fittedEnergy ? { fitted_energy: fittedEnergy } : {}),
    ...(fitting.physical_circuits ? { physical_circuits: fitting.physical_circuits } : {}),
    ...(storageProposal
      ? {
          storage_assembly: physicalStorage
            ? { ...storageProposal, internal_fit_status: physicalStorage }
            : storageProposal,
        }
      : {}),
    ...(intermediateStorage
      ? {
          storage_interconnections: physicalStorage
            ? {
                ...intermediateStorage,
                status: physicalStorage,
                open_decisions:
                  physicalStorage === 'satisfied' ? [] : intermediateStorage.open_decisions,
              }
            : intermediateStorage,
        }
      : {}),
  };
}

/** Portable producer for a proposed DC design. Phase 6 continues to own
 * recommendation, and its passports independently evaluate the emitted graph. */
export function designDcSystems(
  request: DcDesignInput,
  reconstruction?: typeof exactOperatingSnapshot,
) {
  if (request.schema_version === 'dc-system-design.v12')
    throw new TypeError(
      'Fitted design v12 is available through historical replay. Current independent fitted qualification requires v13.',
    );
  if (request.schema_version === 'dc-system-design.v8')
    throw new TypeError(
      'Mission design v8 is available through historical replay. Current projected mission qualification requires v9.',
    );
  if (request.schema_version === 'dc-system-design.v6')
    throw new TypeError(
      'AC design v6 is available through historical artifact replay. Current AC qualification requires v7.',
    );
  return buildDcDesign(request, reconstruction !== exactOperatingSnapshot);
}

function buildDcDesign(request: DcDesignInput, current = false) {
  assertRecommendationSchema(request, 'dcDesign');
  const snapshot = JSON.parse(serializePassportValue(request)) as DcDesignInput;
  const diagnosticInput: DcDesignInput =
    current && snapshot.mission
      ? { ...snapshot, dispatch_diagnostic_basis: 'dc-dispatch-diagnostics.v1' }
      : snapshot;
  const fittedInput =
    current && diagnosticInput.fitted_operation
      ? {
          ...diagnosticInput,
          fitted_operation: {
            ...diagnosticInput.fitted_operation,
            operating_model: currentFittedOperatingModel,
          },
        }
      : diagnosticInput;
  const operatingInput: DcDesignInput =
    current && snapshot.catalog.some((record) => record.ports?.some(hasPortRecommendations))
      ? { ...fittedInput, port_constraint_interpretation: portRecommendationInterpretation }
      : fittedInput;
  // Keep the interpretation in the portable request. Historical reconstruction
  // uses the recorded selector even if the same product is offered today.
  const seriesVoltage =
    current &&
    snapshot.catalog.some((record) => {
      if (!usesPureSeriesPortVoltage(record)) return false;
      const fixed = snapshot.fixed_equipment.find(({ role }) => role === 'storage');
      if (fixed && fixed.component_id !== record.id) return false;
      if (fixed?.assembly) return fixed.assembly.series_count > 1;
      const volts = record.electrical?.nominal_voltage_v;
      return (
        typeof volts === 'number' &&
        volts > 0 &&
        snapshot.house_voltages_v.some((bank) => bank > volts && Number.isSafeInteger(bank / volts))
      );
    });
  const ratedInput: DcDesignInput =
    current && snapshot.catalog.some(hasTerminalRating)
      ? { ...operatingInput, published_rating_basis: 'published-rating-applicability.v2' }
      : current &&
          (snapshot.source?.reversible ||
            snapshot.catalog.some(
              (record) =>
                record.engineering_profile?.functional_model?.version ===
                'functional-engineering.v2',
            ))
        ? { ...operatingInput, published_rating_basis: 'published-rating-applicability.v1' }
        : operatingInput;
  // New designs with functional equipment use the current duty interpretation.
  // Record it on the design input so archived designs replay as issued.
  const dutyInput: DcDesignInput =
    current &&
    snapshot.catalog.some(
      (record) =>
        record.engineering_profile?.functional_model?.version === 'functional-engineering.v2',
    )
      ? { ...ratedInput, functional_rating_duty: 'functional-rating-duty.v1' }
      : ratedInput;
  const input: DcDesignInput = seriesVoltage
    ? {
        ...dutyInput,
        storage: { ...dutyInput.storage, port_voltage_basis: pureSeriesPortVoltageBasis },
      }
    : dutyInput;
  validate(input);
  if (
    input.fitted_operation?.operating_model === currentFittedOperatingModel &&
    input.ac?.power_assist &&
    !usesExactBroaderAc(input)
  )
    throw new TypeError('Current fitted assist requires the exact common-output design contract.');
  const candidates = [...input.house_voltages_v]
    .sort((a, b) => a - b)
    .map((v) => evaluateVoltage(input, v));
  const existingVersion = usesProtectionCoordination(input)
    ? ('dc-system-design-result.v23' as const)
    : usesPracticalAc(input)
      ? usesCompletedPracticalAc(input)
        ? ('dc-system-design-result.v22' as const)
        : ('dc-system-design-result.v21' as const)
      : usesCompleteAcFaults(input)
        ? ('dc-system-design-result.v20' as const)
        : usesAutomaticAcFaults(input)
          ? ('dc-system-design-result.v19' as const)
          : usesExactBroaderAc(input)
            ? ('dc-system-design-result.v18' as const)
            : usesBroaderAc(input)
              ? ('dc-system-design-result.v17' as const)
              : usesPhysicalDcFaultSites(input)
                ? ('dc-system-design-result.v16' as const)
                : usesAutomaticDcFaults(input)
                  ? ('dc-system-design-result.v15' as const)
                  : usesCompleteFittedProof(input)
                    ? ('dc-system-design-result.v14' as const)
                    : usesFittedOperation(input)
                      ? ('dc-system-design-result.v13' as const)
                      : input.schema_version === 'dc-system-design.v11'
                        ? ('dc-system-design-result.v12' as const)
                        : usesExpandedFit(input)
                          ? ('dc-system-design-result.v11' as const)
                          : usesProjectedMission(input)
                            ? ('dc-system-design-result.v10' as const)
                            : usesMissionDesign(input)
                              ? ('dc-system-design-result.v9' as const)
                              : usesCurrentAc(input)
                                ? ('dc-system-design-result.v8' as const)
                                : input.schema_version === 'dc-system-design.v6'
                                  ? ('dc-system-design-result.v7' as const)
                                  : input.schema_version === 'dc-system-design.v5'
                                    ? ('dc-system-design-result.v6' as const)
                                    : input.schema_version === 'dc-system-design.v4'
                                      ? ('dc-system-design-result.v5' as const)
                                      : input.schema_version === 'dc-system-design.v3'
                                        ? ('dc-system-design-result.v4' as const)
                                        : input.schema_version === 'dc-system-design.v2'
                                          ? ('dc-system-design-result.v3' as const)
                                          : ('dc-system-design-result.v2' as const);
  const publishedPvBasis = solarRequirements(input).some((solar) =>
    input.catalog.some(
      (record) =>
        (!solar.fixed_controller_id || record.id === solar.fixed_controller_id) &&
        hasPublishedPvOperatingBasis(record),
    ),
  );
  const body = {
    schema_version: publishedPvBasis
      ? ('dc-system-design-result.v30' as const)
      : input.fitted_operation?.operating_model === currentFittedOperatingModel
        ? ('dc-system-design-result.v29' as const)
        : input.fitted_operation?.operating_model === 'fitted-operating-model.v2'
          ? ('dc-system-design-result.v28' as const)
          : input.installation_alternatives
            ? input.installation_alternatives[0]?.version === 'proposed-installation.v2'
              ? ('dc-system-design-result.v27' as const)
              : ('dc-system-design-result.v26' as const)
            : input.protected_feeders ||
                input.ac?.standards_circuits ||
                input.ac?.protection_selectivity?.version === 'ac-protection-selectivity.v3'
              ? ('dc-system-design-result.v25' as const)
              : usesReconciledProtectionEvidence(input)
                ? ('dc-system-design-result.v24' as const)
                : existingVersion,
    stage: 'proposed_design' as const,
    catalog_scope: input.catalog.every((record) => record.source_type === 'synthetic')
      ? ('synthetic_catalog' as const)
      : input.catalog.some((record) => record.source_type === 'synthetic')
        ? ('mixed_catalog' as const)
        : ('canonical_catalog' as const),
    assertion_scope: input.ac
      ? solarRequirements(input).length
        ? ('single-phase-ac-dc-electrical-storage-and-pv-design' as const)
        : ('single-phase-ac-dc-electrical-storage-design' as const)
      : solarRequirements(input).length
        ? ('dc-electrical-storage-and-pv-design' as const)
        : ('dc-electrical-and-storage-design' as const),
    installation_safety: 'not_evaluated' as const,
    input,
    candidates,
    ...(input.installation_alternatives
      ? { practical_recommendation: practicalRecommendation(candidates, input.preference) }
      : {}),
    ...(input.mission
      ? {
          mission_recommendation: candidates.map((candidate) => ({
            house_voltage_v: candidate.house_voltage_v,
            status: candidate.status,
            ...('mission' in candidate && candidate.mission
              ? {
                  electrical_capability: candidate.mission.electrical_capability,
                  finite_duration: candidate.mission.finite_duration.status,
                  repeated_cycle: candidate.mission.repeated_cycle,
                  external_source_dependencies: candidate.mission.external_source_dependencies,
                  ...(usesExpandedFit(input) && candidate.mission.version === 'dc-design-mission.v2'
                    ? {
                        physical_configuration_digest: candidate.physical_configuration_digest,
                        all_charging_sources: candidate.mission.all_charging_sources,
                        all_external_sources: candidate.mission.all_external_sources,
                        runtime: {
                          reserve: candidate.mission.runtime.reserve,
                          first_unserved: candidate.mission.runtime.first_unserved,
                          modeled_profile_h: candidate.mission.runtime.modeled_profile_h,
                        },
                        ...(candidate.fitted_inventory
                          ? {
                              fitted_inventory_completeness:
                                candidate.fitted_inventory.completeness,
                            }
                          : {}),
                      }
                    : {}),
                  advisories: candidate.mission.advisories,
                }
              : {}),
          })),
        }
      : {}),
  };
  return { ...body, result_digest: passportDigest(body) };
}

export type DcDesignResult = ReturnType<typeof designDcSystems>;

export function serializeDcDesign(result: DcDesignResult): string {
  if (
    result.schema_version !== 'dc-system-design-result.v2' &&
    result.schema_version !== 'dc-system-design-result.v3' &&
    result.schema_version !== 'dc-system-design-result.v4' &&
    result.schema_version !== 'dc-system-design-result.v5' &&
    result.schema_version !== 'dc-system-design-result.v6' &&
    result.schema_version !== 'dc-system-design-result.v7' &&
    result.schema_version !== 'dc-system-design-result.v8' &&
    result.schema_version !== 'dc-system-design-result.v9' &&
    result.schema_version !== 'dc-system-design-result.v10' &&
    result.schema_version !== 'dc-system-design-result.v11' &&
    result.schema_version !== 'dc-system-design-result.v12' &&
    result.schema_version !== 'dc-system-design-result.v13' &&
    result.schema_version !== 'dc-system-design-result.v14' &&
    result.schema_version !== 'dc-system-design-result.v15' &&
    result.schema_version !== 'dc-system-design-result.v16' &&
    result.schema_version !== 'dc-system-design-result.v17' &&
    result.schema_version !== 'dc-system-design-result.v18' &&
    result.schema_version !== 'dc-system-design-result.v19' &&
    result.schema_version !== 'dc-system-design-result.v20' &&
    result.schema_version !== 'dc-system-design-result.v21' &&
    result.schema_version !== 'dc-system-design-result.v22' &&
    result.schema_version !== 'dc-system-design-result.v23' &&
    result.schema_version !== 'dc-system-design-result.v24' &&
    result.schema_version !== 'dc-system-design-result.v25' &&
    result.schema_version !== 'dc-system-design-result.v26' &&
    result.schema_version !== 'dc-system-design-result.v27' &&
    result.schema_version !== 'dc-system-design-result.v28' &&
    result.schema_version !== 'dc-system-design-result.v29' &&
    result.schema_version !== 'dc-system-design-result.v30'
  )
    throw new TypeError('Unsupported DC design result schema version.');
  // The fresh reconstruction still owns the full comparison and the emitted bytes.
  const canonical = serializePassportValue(buildDcDesign(result.input));
  if (serializePassportValue(result) !== canonical)
    throw new TypeError('DC system design does not reproduce from its exact input.');
  return canonical;
}

export function parseDcDesign(json: string): DcDesignResult {
  const result = JSON.parse(json) as DcDesignResult;
  if (
    result?.schema_version !== 'dc-system-design-result.v2' &&
    result?.schema_version !== 'dc-system-design-result.v3' &&
    result?.schema_version !== 'dc-system-design-result.v4' &&
    result?.schema_version !== 'dc-system-design-result.v5' &&
    result?.schema_version !== 'dc-system-design-result.v6' &&
    result?.schema_version !== 'dc-system-design-result.v7' &&
    result?.schema_version !== 'dc-system-design-result.v8' &&
    result?.schema_version !== 'dc-system-design-result.v9' &&
    result?.schema_version !== 'dc-system-design-result.v10' &&
    result?.schema_version !== 'dc-system-design-result.v11' &&
    result.schema_version !== 'dc-system-design-result.v12' &&
    result.schema_version !== 'dc-system-design-result.v13' &&
    result.schema_version !== 'dc-system-design-result.v14' &&
    result.schema_version !== 'dc-system-design-result.v15' &&
    result.schema_version !== 'dc-system-design-result.v16' &&
    result.schema_version !== 'dc-system-design-result.v17' &&
    result.schema_version !== 'dc-system-design-result.v18' &&
    result.schema_version !== 'dc-system-design-result.v19' &&
    result.schema_version !== 'dc-system-design-result.v20' &&
    result.schema_version !== 'dc-system-design-result.v21' &&
    result.schema_version !== 'dc-system-design-result.v22' &&
    result.schema_version !== 'dc-system-design-result.v23' &&
    result.schema_version !== 'dc-system-design-result.v24' &&
    result.schema_version !== 'dc-system-design-result.v25' &&
    result.schema_version !== 'dc-system-design-result.v26' &&
    result.schema_version !== 'dc-system-design-result.v27' &&
    result.schema_version !== 'dc-system-design-result.v28' &&
    result.schema_version !== 'dc-system-design-result.v29' &&
    result.schema_version !== 'dc-system-design-result.v30'
  )
    throw new TypeError('Unsupported DC design result schema version.');
  return JSON.parse(serializeDcDesign(result)) as DcDesignResult;
}
