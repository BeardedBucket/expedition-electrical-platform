import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type { JsonValue } from './contracts.js';
import type { ProductionSemanticBridgeInput } from './production-semantic-bridge.js';
import {
  artifactDigest,
  artifactReference,
  deterministicSerialize,
  PRODUCTION_SCHEMA_VERSION,
  type QualifiedFactArtifact,
  type SemanticProposal,
} from './production-contracts.js';
import { isQualificationProvenance } from './qualified-context.js';
import {
  CONTACT_CARRY_COMPOSITION_REVISION,
  composeContactCarry,
  isContactCarryFact,
} from './production-contact-carry.js';
import { parseExactUnitValue } from './units.js';
import { canonicalIdForIdentity } from './product-canonical-identity.js';
import {
  BATTERY_INTERFACE_COMPOSITION_REVISION,
  batteryInterfaceEvidence,
  batteryVoltageMembers,
  composeBatteryInterface,
} from './production-battery-interface.js';
import {
  REVIEWED_STRUCTURE_COMPOSITION_REVISION,
  reviewedStructureView,
} from './reviewed-structure-source.js';
import {
  TESTED_PROTECTION_COMPOSITION_REVISION,
  composeTestedProtection,
  testedProtectionGroup,
} from './production-tested-protection.js';
import {
  EXCLUSION_CONTROL_COMPOSITION_REVISION,
  composeExclusionControls,
  exclusionControlGroup,
} from './production-exclusion-control.js';
import {
  BREAKER_COMPOSITION_REVISION,
  breakerApplicationMember,
  composeBreakerApplication,
  composeBreakerTopology,
  isBreakerApplication,
  isBreakerTopology,
} from './production-breaker-application.js';
import {
  composeTerminalConstraints,
  composeCableConstraints,
  hasCableConstraintLabel,
  hasTerminalConstraintLabel,
  hasScopedTerminalConstraintLabel,
  hasTimedDcServiceLabel,
  qualifyTerminalConstraints,
  scopedTerminalPointId,
  TERMINAL_ATTRIBUTE_SCOPE_REVISION,
} from './production-terminal-constraints.js';
export { TERMINAL_ATTRIBUTE_SCOPE_REVISION } from './production-terminal-constraints.js';
import {
  hasFuseApplicationLabel,
  hasFuseCurveLabel,
  hasFuseTopologyLabel,
  projectFuseApplication,
  projectFuseTopology,
  PROTECTION_ENVIRONMENT_COMPOSITION_REVISION,
} from './production-fuse-application.js';
export { PROTECTION_ENVIRONMENT_COMPOSITION_REVISION } from './production-fuse-application.js';
import {
  composeFuseHolder,
  FUSE_HOLDER_COMPOSITION_REVISION,
  holderAssemblyMember,
  isFuseHolderFact,
} from './production-fuse-holder.js';
import {
  INSTALLATION_LAYOUT_REVISION,
  isKitObservation,
  isMountingObservation,
  composeKit,
  composeMounting,
} from './production-installation-layout.js';
import {
  AC_OPERATION_COMPOSITION_REVISION,
  acOperationGroup,
  composeAcOperation,
  isAcOperationObservation,
} from './production-ac-service.js';
import {
  AC_CONNECTION_COMPOSITION_REVISION,
  acConnectionGroup,
  acConnectionIsBound,
  composeAcConnection,
} from './production-ac-connection.js';
import { composeSplitPhase, splitPhaseObservationGroup } from './production-ac-split-phase.js';
import { acCoordinationGroup, composeAcCoordination } from './production-ac-coordination.js';
import { AC_CONTACT_SCOPE_REVISION, acDutyGroup, composeAcDuty } from './production-ac-duty.js';
export { AC_CONTACT_SCOPE_REVISION } from './production-ac-duty.js';
import { circuitEnvelopeMember, composeCircuitEnvelopes } from './production-circuit-envelope.js';
import { composeParallelDc, parallelDcAtom } from './production-parallel-dc.js';
import {
  composeSourceConnectors,
  composeSourceConnectorAssociations,
  groupSourceConnectorRows,
  isSourceConnector,
  isSourceConnectorAssociation,
} from './production-connector-inventory.js';
import {
  composePublicationDeclarations,
  isProductDeclarationTarget,
  productDeclarationTargets,
  publicationDeclaration,
  unsupportedFunction,
} from './production-product-declarations.js';
import {
  composeInstallationSettings,
  isAdvancedInstallationSetting,
} from './production-installation-settings.js';

export const COMPONENT_STRUCTURE_REVISION = 'production-component-structure.v1';
export const COMPONENT_CONSTRAINTS_REVISION = 'production-component-structure.v2';
export const INDEPENDENT_CONDITIONAL_REVISION = 'production-independent-conditions.v1';
export const BATTERY_BANK_COMPOSITION_REVISION = 'production-battery-bank.v1';
export const RECURRING_DISCHARGE_COMPOSITION_REVISION = 'production-battery-discharge.v2';
export const FITTED_DISCHARGE_COMPOSITION_REVISION = 'production-battery-discharge.v3';
export const PUBLISHED_DISCHARGE_CONDITIONS_REVISION = 'production-battery-discharge.v4';
export const PORT_RECOMMENDATION_COMPOSITION_REVISION = 'production-port-recommendation.v1';
export const AC_RATING_ENVIRONMENT_REVISION = 'production-ac-rating-environment.v1';
export const PURE_BATTERY_ASSEMBLY_COMPOSITION_REVISION = 'production-battery-pure-axis.v1';
export const BATTERY_CHEMISTRY_COMPOSITION_REVISION = 'production-battery-chemistry.v1';
export const DC_OPERATING_COMPOSITION_REVISION = 'production-dc-operating.v1';
export const DC_OPERATING_SCOPE_REVISION = 'production-dc-operating-scope.v1';
export const DC_CHARGING_PATH_REVISION = 'production-dc-charging-path.v1';
export const CONDUCTIVE_GROUP_COMPOSITION_REVISION = 'production-conductive-group.v1';
export const INSTALLATION_THERMAL_SCOPE_REVISION = 'production-installation-thermal-scope.v1';
export const GENERATION_COMPOSITION_REVISION = 'production-generation.v1';
export const STORAGE_COMPOSITION_REVISION = 'production-energy-storage.v1';
export const CONNECTOR_COMPOSITION_REVISION = 'production-connector-inventory.v1';
export const INSTALLATION_PART_IDENTITY_REVISION = 'production-installation-parts.v1';
export const PHYSICAL_TERMINAL_COMPOSITION_REVISION = 'production-physical-terminals.v1';
export const isProductionComponentStructure = (revision: string | undefined) =>
  revision === COMPONENT_STRUCTURE_REVISION ||
  revision === COMPONENT_CONSTRAINTS_REVISION ||
  revision === INDEPENDENT_CONDITIONAL_REVISION ||
  revision === BATTERY_BANK_COMPOSITION_REVISION ||
  revision === RECURRING_DISCHARGE_COMPOSITION_REVISION ||
  revision === FITTED_DISCHARGE_COMPOSITION_REVISION ||
  revision === PUBLISHED_DISCHARGE_CONDITIONS_REVISION ||
  revision === PORT_RECOMMENDATION_COMPOSITION_REVISION ||
  revision === AC_RATING_ENVIRONMENT_REVISION ||
  revision === TERMINAL_ATTRIBUTE_SCOPE_REVISION ||
  revision === AC_CONTACT_SCOPE_REVISION ||
  revision === PROTECTION_ENVIRONMENT_COMPOSITION_REVISION ||
  revision === PURE_BATTERY_ASSEMBLY_COMPOSITION_REVISION ||
  revision === BATTERY_CHEMISTRY_COMPOSITION_REVISION ||
  revision === CONTACT_CARRY_COMPOSITION_REVISION ||
  revision === INSTALLATION_LAYOUT_REVISION ||
  revision === INSTALLATION_PART_IDENTITY_REVISION ||
  revision === PHYSICAL_TERMINAL_COMPOSITION_REVISION ||
  revision === REVIEWED_STRUCTURE_COMPOSITION_REVISION ||
  revision === TESTED_PROTECTION_COMPOSITION_REVISION ||
  revision === BREAKER_COMPOSITION_REVISION ||
  revision === FUSE_HOLDER_COMPOSITION_REVISION ||
  revision === EXCLUSION_CONTROL_COMPOSITION_REVISION ||
  revision === AC_OPERATION_COMPOSITION_REVISION ||
  revision === AC_CONNECTION_COMPOSITION_REVISION ||
  revision === GENERATION_COMPOSITION_REVISION ||
  revision === STORAGE_COMPOSITION_REVISION ||
  revision === BATTERY_INTERFACE_COMPOSITION_REVISION ||
  revision === CONNECTOR_COMPOSITION_REVISION ||
  revision === DC_OPERATING_COMPOSITION_REVISION ||
  revision === DC_OPERATING_SCOPE_REVISION ||
  revision === DC_CHARGING_PATH_REVISION ||
  revision === CONDUCTIVE_GROUP_COMPOSITION_REVISION ||
  revision === INSTALLATION_THERMAL_SCOPE_REVISION;

const identifier = '[a-z0-9][a-z0-9._-]*';
const connectionLabel = new RegExp(
  `^(ac|dc) (input|output|bidirectional) (?:power )?port (${identifier})$`,
  'i',
);
const reversePortLabel = new RegExp(
  `^(?:dc )?(?:power )?port (${identifier})\\s*[:–-]\\s*reverse (?:input |current )?blocking$`,
  'i',
);
const pvPhysicalPortLabel = new RegExp(
  `^pv input port (${identifier}): maximum (open[- ]circuit voltage|short[- ]circuit current)$`,
  'i',
);
const dcPortDutyLabel = new RegExp(
  `^dc (input|output|bidirectional) (?:power )?port (${identifier}): maximum operating (current|power)$`,
  'i',
);
const portRecommendationLabel = new RegExp(
  `^(AC|DC) (input|output|bidirectional) port (${identifier})\\s*:\\s*recommended operating current$`,
  'i',
);
const pathLabel = new RegExp(
  `^(dc conversion|dc charging|ac inversion|ac charging|ac transfer|solar conversion) path (${identifier})$`,
  'i',
);
const generationLabel = new RegExp(`^(ac|dc) generation at port (${identifier})$`, 'i');
const storageLabel = new RegExp(`^energy storage at dc port (${identifier})$`, 'i');
const fixedDcEfficiencyLabel = new RegExp(
  `^fixed efficiency on dc conversion path (${identifier})$`,
  'i',
);
const readStorage = (fact: QualifiedFactArtifact) => {
  const port = storageLabel.exec(fact.metadata.source_label?.trim() ?? '')?.[1].toLowerCase();
  if (
    !port ||
    fact.metadata.source_unit ||
    !allowOwnedRow(fact, /^(?:battery terminal functions|energy storage specifications)$/i) ||
    !/^stores and delivers dc energy$/i.test(String(fact.metadata.raw_value).trim())
  )
    return undefined;
  // A bidirectional interface alone establishes neither energy storage nor
  // charge or discharge ratings. The source declares the function explicitly.
  return { id: 'storage.' + port, type: 'energy_storage', port_ids: [port] };
};
const readGeneration = (fact: QualifiedFactArtifact) => {
  const label = generationLabel.exec(fact.metadata.source_label?.trim() ?? '');
  if (
    !label ||
    fact.metadata.source_unit ||
    !allowOwnedRow(
      fact,
      /^(?:(?:ac|dc) )?(?:generator ratings|generation specifications|power output specifications)$/i,
    )
  )
    return undefined;
  const domain = label[1].toLowerCase() as 'ac' | 'dc';
  const port = label[2].toLowerCase();
  if (String(fact.metadata.raw_value).trim().toLowerCase() !== `supplies ${domain} power`)
    return undefined;
  return {
    port,
    domain,
    generation: { id: 'generation.' + port, type: 'generation', port_ids: [port] },
  };
};
const pathValue = new RegExp(
  `^from (${identifier}) to (${identifier})(?:; (isolated|non-isolated))?$`,
  'i',
);
const dcOperatingLabel = new RegExp(
  `^(?:dc conversion|dc charging|solar conversion) path (${identifier})\\s*:\\s*(.+)$`,
  'i',
);
const isSolarPathDuty = (fact: QualifiedFactArtifact) =>
  /^solar conversion path /i.test(fact.metadata.source_label?.trim() ?? '');
const isDcChargingPath = (fact: QualifiedFactArtifact) =>
  /^dc charging path /i.test(fact.metadata.source_label?.trim() ?? '');
const capability = {
  'dc conversion': 'dc_to_dc_conversion',
  'dc charging': 'charging',
  'ac inversion': 'inversion',
  'ac charging': 'charging',
  'ac transfer': 'ac_transfer',
  'solar conversion': 'solar_energy_conversion',
} as const;

const auxiliaryTargets = [
  ...productDeclarationTargets,
  'efficiency_fraction',
  'connection_points',
  'physical_connection_model',
  'interaction_endpoints',
  'physical_connectors',
  'physical_connector_associations',
  'conductive_relationships',
  'switching',
  'installation_requirements',
  'integral_source_protection',
  'ac_equipment',
  'preterminated_dc_cable',
  'protection',
  'circuit_protection',
  'conditional_engineering',
  'tested_dc_protection_combinations',
  'operating_exclusion_controls',
] as const;
type AuxiliaryRoot = (typeof auxiliaryTargets)[number];
const isAuxiliaryRoot = (target: string): target is AuxiliaryRoot =>
  auxiliaryTargets.some((item) => item === target);
type Root =
  | 'ports'
  | 'power_paths'
  | 'capabilities'
  | 'battery_discharge_service'
  | 'battery.pure_axis_permissions'
  | 'battery.chemistry'
  | AuxiliaryRoot;
export const isComponentStructureTarget = (target: string): target is Root =>
  [
    'ports',
    'power_paths',
    'capabilities',
    'battery_discharge_service',
    'battery.pure_axis_permissions',
    'battery.chemistry',
    ...auxiliaryTargets,
  ].includes(target);
type Port = NonNullable<ComponentLibraryRecord['ports']>[number];
type Path = {
  id: string;
  type: (typeof capability)[keyof typeof capability];
  from_port: string;
  to_port: string;
  isolated?: boolean;
  dc_charging?: true;
};
type Range = { min: number; max: number };
type DischargePart = { name: string; value: JsonValue };

// The component bridge publishes this interface as structural evidence
// with multiple source references. The rating review must validate those
// exact owners again, independently of any assembled candidate values.
export function storageInterfaceRange(
  facts: readonly QualifiedFactArtifact[],
  proposals: readonly SemanticProposal[],
  projected: readonly string[],
) {
  const options = proposals.filter(
    (p) =>
      p.target === 'ports' &&
      p.disposition === 'mapped' &&
      p.provenance.rule_version === BATTERY_INTERFACE_COMPOSITION_REVISION &&
      projected.includes(p.id),
  );
  if (options.length !== 1) return;
  const proposal = options[0]!;
  const rows = batteryInterfaceEvidence(facts, allowOwnedRow);
  const ports = composeBatteryInterface('ports', rows, allowOwnedRow);
  if (
    !ports ||
    !Array.isArray(ports) ||
    deterministicSerialize(ports) !== deterministicSerialize(proposal.proposed_value) ||
    rows.length !== proposal.fact_refs?.length ||
    !rows.every((f) =>
      proposal.fact_refs?.some((r) => r.reference === f.id && r.digest === artifactDigest(f)),
    )
  )
    return;
  const owners = batteryVoltageMembers(rows, allowOwnedRow);
  const fact = owners[0];
  if (
    !fact ||
    owners.some((f) => !f.evidence?.some((e) => e.role === 'value' && e.locator?.path && e.text))
  )
    return;
  // The composer emits exactly one logical bidirectional battery interface.
  const value = (ports[0] as { voltage_v: Range }).voltage_v;
  return { fact, rows, owners, proposal, value };
}
function allowOwnedRow(fact: QualifiedFactArtifact, headings: RegExp) {
  const m = fact.metadata;
  return (
    ['exact', 'structurally_supported'].includes(fact.qualification_state ?? '') &&
    ['exact_product', 'exact_mpn_or_sku', 'exact_sku'].includes(m.applicability.kind) &&
    !!m.applicability.value &&
    !m.alternative_interpretations?.length &&
    !m.derivation &&
    m.derived_value === undefined &&
    !m.duration &&
    !m.temperature_context &&
    !m.revision_context &&
    !fact.human_source &&
    !!fact.evidence?.some((item) => item.role === 'value' && item.locator) &&
    (m.conditions ?? []).every((text) => headings.test(text)) &&
    (fact.evidence ?? []).every(
      (item) =>
        (item.role !== 'qualifier' && item.role !== 'context') ||
        isQualificationProvenance(item, fact) ||
        (item.context?.kind === 'source_semantic' && !!item.text && headings.test(item.text)),
    )
  );
}

function readPort(fact: QualifiedFactArtifact): Port | undefined {
  const match = connectionLabel.exec(fact.metadata.source_label?.trim() ?? '');
  if (!match || !allowOwnedRow(fact, /^(?:electrical )?(?:power )?(?:ports|interfaces)$/i))
    return undefined;
  const domain = match[1].toLowerCase() as 'ac' | 'dc';
  const direction = match[2].toLowerCase() as 'input' | 'output' | 'bidirectional';
  const id = match[3].toLowerCase();
  const raw = String(fact.metadata.raw_value).trim();
  if (/^power connection$/i.test(raw) && !fact.metadata.source_unit)
    return { id, domain, direction };
  const voltage_v = readRange(raw, domain === 'ac' ? 'vac' : 'vdc');
  if (!voltage_v || voltage_v.min <= 0 || fact.metadata.source_unit) return undefined;
  return { id, domain, direction, voltage_v };
}

function readReverseBlocking(fact: QualifiedFactArtifact) {
  const owner = reversePortLabel.exec(fact.metadata.source_label?.trim() ?? '');
  const statement =
    /^(?:blocks reverse current|non-sinking) in all operating states up to (\d+(?:\.\d+)?)\s*VDC$/i.exec(
      String(fact.metadata.raw_value).trim(),
    );
  const maximum_voltage_v = Number(statement?.[1]);
  if (
    !owner ||
    !Number.isFinite(maximum_voltage_v) ||
    maximum_voltage_v <= 0 ||
    !allowOwnedRow(fact, /^(?:dc |output )?port specifications$/i) ||
    (fact.metadata.source_unit && !/^VDC$/i.test(fact.metadata.source_unit))
  )
    return undefined;
  return {
    id: owner[1].toLowerCase(),
    reverse_input_blocking: { source_ref_id: sourceRefId(fact), maximum_voltage_v },
  };
}

function readPortRecommendation(fact: QualifiedFactArtifact) {
  const match = portRecommendationLabel.exec(fact.metadata.source_label?.trim() ?? '');
  if (
    !match ||
    !allowOwnedRow(fact, /^(?:(?:ac|dc) port specifications|operating recommendations)$/i)
  )
    return undefined;
  const domain = match[1]!.toLowerCase() as Port['domain'];
  const direction = match[2]!.toLowerCase();
  const id = match[3]!.toLowerCase();
  const unit = domain === 'ac' ? 'A RMS' : 'A';
  const raw = String(fact.metadata.raw_value).trim();
  const sourceUnit = fact.metadata.source_unit;
  if (sourceUnit && sourceUnit.toLowerCase() !== unit.toLowerCase()) return undefined;
  const stated =
    sourceUnit && !raw.toLowerCase().endsWith(unit.toLowerCase()) ? `${raw} ${unit}` : raw;
  if (!stated.toLowerCase().endsWith(unit.toLowerCase())) return undefined;
  const range = readRange(domain === 'ac' ? stated.replace(/\s+rms$/i, '') : stated, 'a');
  if (!range || range.min < 0 || range.max <= 0) return undefined;
  const constraint = {
    id: 'recommended-operating-current',
    kind: 'recommended_range',
    basis: 'operating',
    quantity: 'current',
    unit: 'A',
    domain,
    range,
  } as const;
  return { id, domain, direction, constraint };
}

function readPvPortLimit(fact: QualifiedFactArtifact) {
  const parsed = pvPhysicalPortLabel.exec(fact.metadata.source_label?.trim() ?? '');
  if (!parsed || !allowOwnedRow(fact, /^(?:pv input|pv terminal) specifications$/i))
    return undefined;
  const voltage = parsed[2].toLowerCase().endsWith('voltage');
  const sourceValue = String(fact.metadata.raw_value).trim();
  const unit = voltage ? 'VDC' : 'A';
  const value = exactAmount(sourceValue, fact.metadata.source_unit, unit, !voltage);
  if (value === undefined) return undefined;
  return {
    id: parsed[1].toLowerCase(),
    field: voltage ? ('maximum_open_circuit_v' as const) : ('maximum_short_circuit_a' as const),
    value,
    source_ref_id: sourceRefId(fact),
  };
}

function readDcPortDuty(fact: QualifiedFactArtifact) {
  const found = dcPortDutyLabel.exec(fact.metadata.source_label?.trim() ?? '');
  if (!found || !allowOwnedRow(fact, /^(?:dc port|pv input|dc output) specifications$/i))
    return undefined;
  const [, direction, id, quantity] = found;
  const current = quantity.toLowerCase() === 'current';
  const value = exactAmount(
    String(fact.metadata.raw_value).trim(),
    fact.metadata.source_unit,
    current ? 'A' : 'W',
  );
  if (value === undefined) return undefined;
  return {
    direction: direction.toLowerCase(),
    id: id.toLowerCase(),
    field: current ? 'current_a' : 'power_w',
    value,
  };
}

function readPath(fact: QualifiedFactArtifact, allowDcCharging = false): Path | undefined {
  const match = pathLabel.exec(fact.metadata.source_label?.trim() ?? '');
  const dcCharging = isDcChargingPath(fact);
  if (
    !match ||
    (dcCharging && !allowDcCharging) ||
    fact.metadata.source_unit ||
    !allowOwnedRow(fact, /^(?:electrical )?(?:power paths|conversion paths|power flow)$/i)
  )
    return undefined;
  const endpoints = pathValue.exec(String(fact.metadata.raw_value).trim());
  if (!endpoints || endpoints[1].toLowerCase() === endpoints[2].toLowerCase()) return undefined;
  return {
    id: match[2].toLowerCase(),
    type: capability[match[1].toLowerCase() as keyof typeof capability],
    from_port: endpoints[1].toLowerCase(),
    to_port: endpoints[2].toLowerCase(),
    ...(dcCharging ? { dc_charging: true as const } : {}),
    ...(endpoints[3] ? { isolated: endpoints[3].toLowerCase() === 'isolated' } : {}),
  };
}

function readRange(raw: string, unit: string): Range | undefined {
  const range = /^(-?\d+(?:\.\d+)?)\s*(?:to|–)\s*(-?\d+(?:\.\d+)?)\s*(\S+)$/i.exec(raw);
  if (!range || range[3].toLowerCase() !== unit) return undefined;
  const min = Number(range[1]);
  const max = Number(range[2]);
  return !Number.isFinite(min) || !Number.isFinite(max) || min > max ? undefined : { min, max };
}

const dischargePrefix = /^battery discharge service\s*[:–-]\s*(.+)$/i;
const pureAxisLabel = /^battery pure (series|parallel) assembly permission$/i;
const batteryTypeLabel = /^battery (?:type|chemistry)$/i;

function readBatteryChemistry(fact: QualifiedFactArtifact) {
  if (
    !batteryTypeLabel.test(fact.metadata.source_label?.trim() ?? '') ||
    fact.metadata.source_unit ||
    !allowOwnedRow(fact, /^(?:battery (?:specifications|chemistry)|general)$/i)
  )
    return undefined;
  // Match a self-description of the exact battery. A supported chemistry or
  // a mention embedded in a feature description does not establish identity.
  const value = String(fact.metadata.raw_value).trim().toLowerCase();
  const named =
    /^(?:deep[- ]cycle )?(lifepo4|lithium iron phosphate|agm|gel|flooded lead[- ]acid) battery$/.exec(
      value,
    )?.[1];
  switch (named) {
    case 'lifepo4':
    case 'lithium iron phosphate':
      return 'lifepo4';
    case 'agm':
    case 'gel':
      return named;
    case 'flooded lead-acid':
    case 'flooded lead acid':
      return 'flooded_lead_acid';
  }
}

function pureAxisPermission(fact: QualifiedFactArtifact) {
  const axis = pureAxisLabel.exec(fact.metadata.source_label?.trim() ?? '')?.[1].toLowerCase();
  if (
    !axis ||
    fact.metadata.source_unit ||
    !allowOwnedRow(fact, /^(?:battery )?assembly permissions$/i)
  )
    return undefined;
  const value = String(fact.metadata.raw_value).trim();
  if (/^prohibited$/i.test(value)) return { axis, value: false as const };
  // A maximum by itself establishes a ceiling. Positive assembly permission
  // requires an explicit range for identical members in the named pure layout.
  const permitted = /^permitted with (\d+) to (\d+) identical units$/i.exec(value);
  if (!permitted) return undefined;
  const min = Number(permitted[1]);
  const max = Number(permitted[2]);
  return Number.isSafeInteger(min) && Number.isSafeInteger(max) && min >= 1 && max >= min
    ? { axis, value: { min, max } }
    : undefined;
}
const recurringDischargeLabel = new RegExp(
  `^battery recurring discharge duty (${identifier})\\s*[:–-]\\s*(.+)$`,
  'i',
);
const requiredDischarge = ['port_id', 'terminal_voltage_v', 'bms', 'continuous_a'];
const historicalRequiredDischarge = [...requiredDischarge, 'cell_temperature_c', 'soc'];

function readDischarge(
  fact: QualifiedFactArtifact,
  currentContract = false,
): DischargePart | undefined {
  const label = dischargePrefix.exec(fact.metadata.source_label?.trim() ?? '')?.[1].toLowerCase();
  if (
    !label ||
    !allowOwnedRow(fact, /^(?:battery )?(?:discharge service|discharge operating conditions)$/i)
  )
    return undefined;
  const raw = String(fact.metadata.raw_value).trim();
  const unit = fact.metadata.source_unit;
  if (label === 'continuous current') {
    const amperes = parseExactUnitValue(raw, unit);
    if (amperes?.unit.dimension === 'current' && amperes.value > 0)
      return { name: 'continuous_a', value: amperes.unit.toCanonical(amperes.value) };
  }
  if (unit) return undefined;
  if (label === 'port' && new RegExp(`^${identifier}$`, 'i').test(raw))
    return { name: 'port_id', value: raw.toLowerCase() };
  if (label === 'terminal voltage') {
    const value = readRange(raw, 'vdc');
    if (value && value.min > 0) return { name: 'terminal_voltage_v', value };
  }
  if (label === 'cell temperature') {
    const value = readRange(raw, '°c');
    if (value) return { name: 'cell_temperature_c', value };
  }
  if (label === 'state of charge') {
    const value = readRange(raw, '%');
    if (value && value.min >= 0 && value.max <= 100)
      return { name: 'soc', value: { min: value.min / 100, max: value.max / 100 } };
  }
  if (label === 'bms state' && /^permits discharge$/i.test(raw))
    return { name: 'bms', value: 'permits_discharge' };
  if (
    currentContract &&
    label === 'bms state' &&
    /^requires reported discharge permission$/i.test(raw)
  )
    return { name: 'bms', value: 'requires_observed_permission' };
  if (label === 'timed current') {
    const duty =
      /^(\d+(?:\.\d+)?)\s*A for (\d+(?:\.\d+)?)\s*s(?:; minimum repeat interval (\d+(?:\.\d+)?)\s*s)?$/i.exec(
        raw,
      );
    if (
      duty &&
      duty
        .slice(1)
        .filter(Boolean)
        .every((term) => Number.isFinite(Number(term)) && Number(term) > 0)
    )
      return {
        name: 'timed',
        value: {
          maximum_a: Number(duty[1]),
          maximum_s: Number(duty[2]),
          ...(duty[3] ? { minimum_repeat_interval_s: Number(duty[3]) } : {}),
        },
      };
  }
  return undefined;
}

function readRecurringDischarge(fact: QualifiedFactArtifact): DischargePart | undefined {
  const member = recurringDischargeLabel.exec(fact.metadata.source_label?.trim() ?? '')?.[2];
  if (!member || !allowOwnedRow(fact, /^(?:battery )?recurring discharge duty$/i)) return undefined;
  const raw = String(fact.metadata.raw_value).trim();
  const unit = fact.metadata.source_unit;
  switch (member.toLowerCase()) {
    case 'port':
      return !unit && new RegExp(`^${identifier}$`, 'i').test(raw)
        ? { name: 'port_id', value: raw.toLowerCase() }
        : undefined;
    case 'operating envelope':
      // A timed duty may reuse the continuous service window only when the
      // publication explicitly applies that complete window to this duty.
      return !unit && /^same as continuous discharge service$/i.test(raw)
        ? { name: 'shared_envelope', value: true }
        : undefined;
    case 'maximum current':
    case 'maximum duration':
    case 'minimum repeat interval': {
      const quantity = parseExactUnitValue(raw, unit);
      if (!quantity || quantity.value <= 0) return undefined;
      const value = quantity.unit.toCanonical(quantity.value);
      if (member.toLowerCase() === 'maximum current')
        return quantity.unit.dimension === 'current' ? { name: 'maximum_a', value } : undefined;
      if (quantity.unit.dimension !== 'time') return undefined;
      return {
        name:
          member.toLowerCase() === 'maximum duration' ? 'maximum_s' : 'minimum_repeat_interval_s',
        value,
      };
    }
  }
}

function recurringDischargeValue(facts: readonly QualifiedFactArtifact[], port: JsonValue) {
  // A named recurring-duty group is local to a capture.
  const duties = new Set(
    facts.map((fact) =>
      recurringDischargeLabel.exec(fact.metadata.source_label?.trim() ?? '')?.[1].toLowerCase(),
    ),
  );
  if (duties.size !== 1) return undefined;
  const parts = facts.map(readRecurringDischarge);
  if (parts.some((part) => !part)) return undefined;
  const members = uniqueFacts(parts as DischargePart[], (part) => part.name);
  if (!members) return undefined;
  const byName = Object.fromEntries(members.map(({ name, value }) => [name, value]));
  return byName.port_id === port &&
    byName.shared_envelope === true &&
    typeof byName.maximum_a === 'number' &&
    typeof byName.maximum_s === 'number' &&
    typeof byName.minimum_repeat_interval_s === 'number'
    ? {
        maximum_a: byName.maximum_a,
        maximum_s: byName.maximum_s,
        minimum_repeat_interval_s: byName.minimum_repeat_interval_s,
      }
    : undefined;
}

function uniqueFacts<T>(items: readonly T[], key: (item: T) => string): T[] | undefined {
  const found = new Map<string, T>();
  for (const item of items) {
    const prior = found.get(key(item));
    if (prior && deterministicSerialize(item) !== deterministicSerialize(prior)) return undefined;
    found.set(key(item), item);
  }
  return [...found].sort(([a], [b]) => a.localeCompare(b)).map(([, item]) => item);
}

const pointLabel = new RegExp(`^connection point (${identifier}) on port (${identifier})$`, 'i');
const signalPointLabel = new RegExp(`^signal connection point (${identifier})$`, 'i');
const torqueLabel = new RegExp(`^connection point (${identifier}) tightening torque$`, 'i');
const terminalHeadings = /^(?:terminal|connection point|termination|connector) specifications$/i;
const fuseHeadings =
  /^(?:dc fuse specifications|fuse application|fuse ratings and tests|time[- ]current characteristics)$/i;
const ownedFuse = (fact: QualifiedFactArtifact) => allowOwnedRow(fact, fuseHeadings);
const ownedFuseHolder = (fact: QualifiedFactArtifact) =>
  allowOwnedRow(fact, /^(?:fuse holder (?:specifications|assemblies|ratings and tests))$/i);
const ownedBreaker = (fact: QualifiedFactArtifact) =>
  allowOwnedRow(
    fact,
    /^(?:(?:ac |dc )?breaker (?:specifications|applications|ratings and tests)|circuit breaker protection)$/i,
  );
const endpointLabel = new RegExp(
  `^(communication|control|sensing) (?:interface|endpoint) (${identifier})$`,
  'i',
);
const contactLabel = new RegExp(`^conductive (?:contact|relationship) (${identifier})$`, 'i');
const contactGroup = /^connection points (.+)$/i;
const contactVoltageLabel = new RegExp(
  `^conductive (?:contact|relationship) (${identifier}): maximum dc voltage$`,
  'i',
);
const contactCurrentLabel = new RegExp(
  `^conductive (?:contact|relationship) (${identifier}): continuous dc current$`,
  'i',
);
const positionLabel = new RegExp(`^switch position (${identifier})$`, 'i');
const controlledLabel = /^switch controlled (?:contacts|relationships)$/i;
const partLabel = new RegExp(
  `^required (accessory|mounting hardware|termination|factory lead) (${identifier})$`,
  'i',
);
const settingLabel = new RegExp(`^installation setting (${identifier})$`, 'i');
const installationTerminationLabel = new RegExp(`^installation termination (${identifier})$`, 'i');
const conductorLabel = new RegExp(
  `^(?:terminal|connection point) (${identifier})\\s*[:–-]\\s*conductor role$`,
  'i',
);
const acTerminalRatingLabel = new RegExp(
  `^(?:terminal|connection point) (${identifier})\\s*[:–-]\\s*continuous ac current$`,
  'i',
);
const identifiedPart =
  /^(\d+) required; manufacturer ([^;]+); model ([^;]+); (?:order code|part) ([a-z0-9][a-z0-9._-]*)$/i;
const installationThermalLabel =
  /^(?:operating ambient temperature(?: range)?|storage ambient temperature(?: range)?|(?:permitted|allowed) (?:cooling airflow|enclosure types?)|maximum heat (?:rejection|dissipation) in [a-z0-9][a-z0-9._-]*)$/i;
const ambientOutputLabel = /^maximum continuous output across ambient interval$/i;
const integralLabel = new RegExp(`^integral source protection (${identifier})\\s*:\\s*(.+)$`, 'i');
const acServiceLabel = /^single-phase ac service\s*:\s*(.+)$/i;
const acPortRole = /^(input|output|dc) port$/;
const extendedAcPortRole = /^(source|shore|generator|external|inverter|branch\.[1-9]\d*) port$/;
const acPortDirection = (role: string) =>
  role === 'source' || role === 'output' || role.startsWith('branch.') ? 'output' : 'input';
const idList = (raw: string) => {
  const values = raw
    .toLowerCase()
    .split(',')
    .map((item) => item.trim());
  return values.every((item) => new RegExp(`^${identifier}$`).test(item)) &&
    new Set(values).size === values.length
    ? values.sort()
    : undefined;
};
const sourceRefId = (fact: QualifiedFactArtifact) =>
  `production-source.${fact.source_capture.digest.slice(7, 31)}`;

function installationThermalValue(
  facts: readonly QualifiedFactArtifact[],
  allowUnstatedConditions = false,
): JsonValue | undefined {
  const members: { key: string; value: JsonValue }[] = [];
  for (const fact of facts) {
    if (
      !allowOwnedRow(
        fact,
        /^(?:thermal|equipment cooling|installation) (?:specifications|requirements)$/i,
      )
    )
      return undefined;
    const label = fact.metadata.source_label!.trim().toLowerCase();
    const raw = String(fact.metadata.raw_value).trim();
    const sourceUnit = fact.metadata.source_unit?.toLowerCase();
    let value: JsonValue | undefined;
    let key: string;
    if (ambientOutputLabel.test(label)) {
      const pair = /^(\d+(?:\.\d+)?)\s*W from (.+)$/i.exec(raw);
      const watts = Number(pair?.[1]);
      const ambient = pair && readRange(pair[2], '°c');
      if (!ambient || !Number.isFinite(watts) || (sourceUnit && sourceUnit !== 'w'))
        return undefined;
      key = 'output_limits.' + ambient.min + '.' + ambient.max;
      value = { ambient_c: ambient, maximum_w: watts };
    } else if (label.includes('ambient temperature')) {
      key = label.startsWith('operating') ? 'operating_ambient_c' : 'storage_ambient_c';
      if (!sourceUnit || sourceUnit === '°c') value = readRange(raw, '°c');
    } else if (label.startsWith('maximum heat')) {
      const mode_id = label.slice(label.lastIndexOf(' ') + 1);
      key = `heat_rejection.${mode_id}`;
      const heat = /^(\d+(?:\.\d+)?)\s*W$/i.exec(raw);
      if (heat && Number.isFinite(Number(heat[1])) && (!sourceUnit || sourceUnit === 'w'))
        value = { mode_id, maximum_w: Number(heat[1]) };
    } else {
      key = label.includes('airflow') ? 'allowed_airflow' : 'allowed_enclosures';
      if (!sourceUnit) value = idList(raw);
    }
    if (value === undefined) return undefined;
    members.push({ key, value });
  }
  const distinct = uniqueFacts(members, (member) => member.key);
  if (!distinct) return undefined;
  const simple = Object.fromEntries(
    distinct
      .filter(({ key }) => !key.startsWith('heat_rejection.') && !key.startsWith('output_limits.'))
      .map(({ key, value }) => [key, value]),
  );
  const completeEnvironment = [
    'operating_ambient_c',
    'allowed_airflow',
    'allowed_enclosures',
  ].every((key) => Object.hasOwn(simple, key));
  if (!distinct.length || (!completeEnvironment && !allowUnstatedConditions)) return undefined;
  const heat = distinct
    .filter(({ key }) => key.startsWith('heat_rejection.'))
    .map(({ value }) => value);
  const limits = distinct
    .filter(({ key }) => key.startsWith('output_limits.'))
    .map(({ value }) => value);
  return {
    ...simple,
    ...(!completeEnvironment
      ? { rating_environment_basis: 'published-installation-environment.v1' }
      : {}),
    ...(heat.length ? { heat_rejection: heat } : {}),
    ...(limits.length ? { output_limits: limits } : {}),
  };
}

function readPhysicalPoint(fact: QualifiedFactArtifact) {
  const label = pointLabel.exec(fact.metadata.source_label?.trim() ?? '');
  const signal = signalPointLabel.exec(fact.metadata.source_label?.trim() ?? '');
  const raw = String(fact.metadata.raw_value).trim().toLowerCase();
  if (
    signal &&
    !fact.metadata.source_unit &&
    raw === 'mating connector' &&
    allowOwnedRow(fact, /^(?:signal|communication) connections$/i)
  )
    return { id: signal[1].toLowerCase(), connection_kind: 'mating_connector' };
  if (
    !label ||
    !allowOwnedRow(fact, /^(?:terminal|connection point) specifications$/i) ||
    !['field conductor terminal', 'mating connector', 'cartridge contact'].includes(raw)
  )
    return undefined;
  return {
    id: label[1].toLowerCase(),
    port_id: label[2].toLowerCase(),
    connection_kind: raw.replaceAll(' ', '_'),
  };
}

function acServiceValue(
  facts: readonly QualifiedFactArtifact[],
  extended = false,
  ambientOptional = false,
  scopedRatings = false,
): JsonValue | undefined {
  const roles = [
    'shore',
    'generator',
    'selector',
    'transfer',
    'combined',
    'inverter',
    'charger',
    'panel',
    'outlet',
    'protection',
  ];
  const quantities = {
    'continuous real power': ['real_w', 'W'],
    'continuous apparent power': ['apparent_va', 'VA'],
    'continuous rms current': ['rms_a', 'A'],
  } as const;
  const ranges = {
    'voltage range': ['voltage_v', 'vac'],
    'frequency range': ['frequency_hz', 'hz'],
    'ambient temperature': ['ambient_c', '°c'],
  } as const;
  const result: Record<string, JsonValue> = {};
  const continuous: Record<string, number> = {};
  const ports: Record<string, string> = {};
  const configurations: Record<string, string> = {};
  const seen = new Set<string>();
  const operationRows = facts.filter(
    (fact) => isAcOperationObservation(fact) && !acDutyGroup(fact),
  );
  const operating = composeAcOperation(operationRows, ownedAcOperation);
  if (!operating) return undefined;
  const duty = composeAcDuty(
    facts.filter(acDutyGroup),
    operating,
    (fact) =>
      allowOwnedRow(
        fact,
        /^(?:(?:ac |inverter |transfer )?(?:operating limits|service ratings)|(?:single-phase )?ac service|split[- ]phase ac (?:service|ratings)|power assist (?:specifications|ratings))$/i,
      ),
    scopedRatings,
  );
  if (!duty) return undefined;
  const connection = composeAcConnection(
    facts.filter(acConnectionGroup),
    sourceRefId(facts[0]),
    (fact) =>
      allowOwnedRow(
        fact,
        /^(?:ac connection service|(?:single-phase )?ac (?:transfer|wiring|service)|ac differential protection specifications)$/i,
      ),
    scopedRatings,
  );
  if (!connection) return undefined;
  const { line2Residual, ...otherConnections } = connection;
  const splitRows = facts.filter(splitPhaseObservationGroup);
  const split = splitRows.length
    ? composeSplitPhase(
        splitRows,
        (fact) =>
          allowOwnedRow(
            fact,
            /^(?:split(?:-phase| phase) ac (?:service|wiring|ratings)|ac connection service)$/i,
          ),
        scopedRatings,
      )
    : undefined;
  if ((splitRows.length || line2Residual) && !split) return undefined;
  const coordination = composeAcCoordination(facts.filter(acCoordinationGroup), (fact) =>
    allowOwnedRow(fact, /^(?:ac coordination|inverter coordination|parallel inverter service)$/i),
  );
  if (!coordination) return undefined;
  for (const fact of facts.filter(
    (item) =>
      !isAcOperationObservation(item) &&
      !acConnectionGroup(item) &&
      !splitPhaseObservationGroup(item) &&
      !acCoordinationGroup(item) &&
      !acDutyGroup(item),
  )) {
    const key = acServiceLabel.exec(fact.metadata.source_label?.trim() ?? '')?.[1].toLowerCase();
    if (!key || seen.has(key) || !allowOwnedRow(fact, /^single-phase ac service$/i))
      return undefined;
    seen.add(key);
    const text = String(fact.metadata.raw_value).trim();
    if (Object.hasOwn(quantities, key)) {
      const [field, symbol] = quantities[key as keyof typeof quantities];
      const amount = exactAmount(text, fact.metadata.source_unit, symbol, true);
      if (amount === undefined) return undefined;
      continuous[field] = amount;
    } else if (fact.metadata.source_unit) {
      return undefined;
    } else if (Object.hasOwn(ranges, key)) {
      const [field, symbol] = ranges[key as keyof typeof ranges];
      const range = readRange(text, symbol);
      if (!range || (field !== 'ambient_c' && range.min <= 0)) return undefined;
      result[field] = range;
    } else if (key === 'equipment role' && roles.includes(text.toLowerCase())) {
      result.role = text.toLowerCase();
    } else if (key === 'waveform' && /^(?:pure sine wave|sinusoidal)$/i.test(text)) {
      result.waveform = 'sinusoidal';
    } else if (
      (acPortRole.test(key) || (extended && extendedAcPortRole.test(key))) &&
      new RegExp(`^${identifier}$`, 'i').test(text)
    ) {
      ports[key.split(' ')[0]] = text.toLowerCase();
    } else if (
      extended &&
      /^(shore|generator|inverter|off) configuration$/.test(key) &&
      new RegExp(`^${identifier}$`, 'i').test(text)
    ) {
      configurations[key.split(' ')[0]] = text.toLowerCase();
    } else {
      return undefined;
    }
  }
  if (
    Object.keys(continuous).length !== 3 ||
    !Object.keys(ports).length ||
    (!ambientOptional && !Object.hasOwn(result, 'ambient_c')) ||
    ['role', 'voltage_v', 'frequency_hz', 'waveform'].some((key) => !Object.hasOwn(result, key))
  )
    return undefined;
  if (
    operating.power_assist &&
    (result.role !== 'combined' ||
      !['inversion', 'charging', 'passthrough', 'shared_input'].every((required) =>
        Object.hasOwn(operating, required),
      ) ||
      (operating.charging as Record<string, JsonValue>).shared_input_response !== 'reduce_charge')
  )
    return undefined;
  const injection = (operating.power_assist as { injection?: Record<string, string> } | undefined)
    ?.injection;
  if (
    injection &&
    (
      [
        ['inverter_path_id', 'inversion'],
        ['charger_path_id', 'charging'],
        ['bypass_path_id', 'passthrough'],
      ] as const
    ).some(([key, path]) => injection[key] !== (operating[path] as { path_id?: string }).path_id)
  )
    return undefined;
  return {
    ...result,
    ...(!result.ambient_c
      ? { rating_environment_basis: 'published-ac-service-environment.v1' }
      : {}),
    ...operating,
    ...(duty as unknown as Record<string, JsonValue>),
    ...(otherConnections as unknown as Record<string, JsonValue>),
    ...(split
      ? {
          split_phase: {
            ...split,
            ...(line2Residual ? { line_2_residual: line2Residual } : {}),
          } as unknown as JsonValue,
        }
      : {}),
    ...(coordination.length ? { inverter_coordination: coordination as unknown as JsonValue } : {}),
    phases: 1,
    continuous,
    ports,
    ...(Object.keys(configurations).length ? { mode_configurations: configurations } : {}),
    source_ref_ids: [sourceRefId(facts[0])],
  };
}

function hasScopedAcCarry(value: JsonValue | undefined) {
  if (!value) return false;
  const profile = value as unknown as NonNullable<ComponentLibraryRecord['ac_equipment']>;
  return (
    Object.values(profile.contact_operating_ranges ?? {}).some(
      ({ attribute_conditions }) => attribute_conditions,
    ) ||
    !!profile.residual?.application?.continuous_conditions ||
    !!profile.split_phase?.line_2_residual?.application?.continuous_conditions ||
    !!profile.split_phase?.residual?.continuous_conditions
  );
}

const ownedAcOperation = (fact: QualifiedFactArtifact) =>
  allowOwnedRow(
    fact,
    /^(?:(?:single-phase )?ac (?:service|operating limits)|(?:power assist|inverter|charger|pass-through|transfer) (?:specifications|ratings))$/i,
  );

const ownedCircuitEnvelope = (fact: QualifiedFactArtifact) =>
  allowOwnedRow(
    fact,
    /^(?:(?:ac|dc) )?(?:operating service|circuit operating ratings|port ratings)$/i,
  );

function exactAmount(
  raw: string,
  metadataUnit: string | undefined,
  expectedUnit: string,
  zeroAllowed = false,
) {
  const match = /^(\d+(?:\.\d+)?)\s*([A-Za-z%]+)?$/.exec(raw);
  const value = Number(match?.[1]);
  return Number.isFinite(value) &&
    (zeroAllowed || value > 0) &&
    (match?.[2] ?? metadataUnit) === expectedUnit &&
    (!metadataUnit || metadataUnit === expectedUnit)
    ? value
    : undefined;
}

const dcOperatingAliases: Readonly<Record<string, string>> = {
  'input dc voltage range': 'input voltage range',
  'output dc voltage range': 'output voltage range',
  'input current limit': 'maximum input current',
  'input power limit': 'maximum input power',
  'output current limit': 'maximum output current',
  'output power limit': 'maximum output power',
  'efficiency across the stated operating range': 'fixed efficiency',
  'operating mode': 'mode',
};
const usesOrdinaryDcOperatingLabel = (fact: QualifiedFactArtifact) => {
  const label = dcOperatingLabel.exec(fact.metadata.source_label?.trim() ?? '')?.[2].toLowerCase();
  return !!label && Object.hasOwn(dcOperatingAliases, label);
};

function dcOperatingValue(
  facts: readonly QualifiedFactArtifact[],
  ordinaryWording = true,
  sourceContractV12 = false,
): JsonValue | undefined {
  const names = {
    'maximum input current': ['maximum_input_a', 'A'],
    'maximum input power': ['maximum_input_w', 'W'],
    'maximum output current': ['maximum_output_a', 'A'],
    'maximum output power': ['maximum_output_w', 'W'],
    'fixed efficiency': ['efficiency_fraction', '%'],
  } as const;
  const envelope: Record<string, JsonValue> = {};
  const attributeConditions: Record<string, JsonValue> = {};
  const seen = new Set<string>();
  for (const fact of facts) {
    const sourceLabel = dcOperatingLabel
      .exec(fact.metadata.source_label?.trim() ?? '')?.[2]
      .toLowerCase();
    const scopeSupported = sourceContractV12 && !isSolarPathDuty(fact);
    const scoped = scopeSupported && sourceLabel?.endsWith(' at ambient');
    const literal = scoped ? sourceLabel?.slice(0, -' at ambient'.length) : sourceLabel;
    const label =
      literal && ordinaryWording && Object.hasOwn(dcOperatingAliases, literal)
        ? dcOperatingAliases[literal]
        : literal;
    if (
      !label ||
      seen.has(label) ||
      !allowOwnedRow(
        fact,
        isSolarPathDuty(fact)
          ? /^solar conversion operating limits$/i
          : /^dc conversion operating limits$/i,
      )
    )
      return undefined;
    seen.add(label);
    const text = String(fact.metadata.raw_value).trim();
    if (Object.hasOwn(names, label)) {
      const [field, symbol] = names[label as keyof typeof names];
      const scope = scoped ? /^(.+?)\s+at\s+(.+)$/i.exec(text) : undefined;
      const ambient = scope && readRange(scope[2], '°c');
      if (scoped && !ambient) return undefined;
      const amount = exactAmount(scope?.[1] ?? text, fact.metadata.source_unit, symbol);
      if (amount === undefined || (symbol === '%' && amount > 100)) return undefined;
      envelope[field] = symbol === '%' ? amount / 100 : amount;
      if (ambient) attributeConditions[field] = { ambient_c: ambient };
    } else if (fact.metadata.source_unit) {
      return undefined;
    } else if (scopeSupported && label === 'operating ambient' && !scoped) {
      const range = readRange(text, '°c');
      if (!range) return undefined;
      envelope.ambient_c = range;
    } else if (scopeSupported && label === 'additional operating condition' && !scoped && text) {
      envelope.additional_conditions = [text];
    } else if (label === 'mode' && /^(?:charge|supply)$/i.test(text)) {
      if (scoped) return undefined;
      envelope.mode = text.toLowerCase();
    } else if (label === 'input voltage range' || label === 'output voltage range') {
      if (scoped) return undefined;
      const range = readRange(text, 'vdc');
      if (!range || range.min <= 0) return undefined;
      envelope[label.startsWith('input') ? 'input_voltage_v' : 'output_voltage_v'] = range;
    } else {
      return undefined;
    }
  }
  // The existing path consumer needs both independently published sides. Phase
  // and peak/typical efficiencies cannot fill the fixed operating assumption.
  const keys = [
    ...Object.values(names).map(([name]) => name),
    'mode',
    'input_voltage_v',
    'output_voltage_v',
  ];
  return keys.every((key) => Object.hasOwn(envelope, key))
    ? {
        ...envelope,
        source_ref_id: sourceRefId(facts[0]),
        ...(Object.keys(attributeConditions).length
          ? { attribute_conditions: attributeConditions }
          : {}),
      }
    : undefined;
}

function integralValue(facts: readonly QualifiedFactArtifact[]): JsonValue | undefined {
  const quantities = {
    'maximum fault current': ['maximum_fault_a', 'A'],
    'minimum fault current': ['minimum_fault_a', 'A'],
    'maximum clearing time': ['maximum_clearing_s', 's'],
    'minimum protected conductor ampacity': ['protected_conductor_minimum_a', 'A'],
    'maximum dc time constant': ['dc_time_constant_max_ms', 'ms'],
  } as const;
  const ports = new Map<string, Record<string, number | string>>();
  for (const fact of facts) {
    const label = integralLabel.exec(fact.metadata.source_label?.trim() ?? '');
    if (!label || !allowOwnedRow(fact, /^integral source protection$/i)) return undefined;
    const port = label[1].toLowerCase();
    const key = label[2].toLowerCase();
    const row = ports.get(port) ?? {};
    const raw = String(fact.metadata.raw_value).trim();
    if (key === 'working voltage') {
      const match = /^(\d+(?:\.\d+)?)\s*V(AC|DC)$/i.exec(raw);
      if (
        !match ||
        fact.metadata.source_unit ||
        !Number.isFinite(Number(match[1])) ||
        Number(match[1]) <= 0 ||
        row.working_voltage_v !== undefined
      )
        return undefined;
      row.working_voltage_v = Number(match[1]);
      row.domain = match[2].toLowerCase();
    } else {
      if (!Object.hasOwn(quantities, key)) return undefined;
      const [property, unit] = quantities[key as keyof typeof quantities];
      const token = /^(\d+(?:\.\d+)?)\s*([A-Za-z]+)?$/.exec(raw);
      const value = Number(token?.[1]);
      if (
        !Number.isFinite(value) ||
        value <= 0 ||
        (token?.[2] ?? fact.metadata.source_unit) !== unit ||
        (fact.metadata.source_unit && fact.metadata.source_unit !== unit) ||
        row[property] !== undefined
      )
        return undefined;
      row[property] = value;
    }
    ports.set(port, row);
  }
  const required = [
    'working_voltage_v',
    'maximum_fault_a',
    'maximum_clearing_s',
    'protected_conductor_minimum_a',
  ];
  // DC protection applicability requires the publication's time-constant bound
  // in milliseconds. Continuous duty and switch current cannot supply it.
  const incomplete = [...ports.values()].some(
    (row) =>
      required.some((field) => !Object.hasOwn(row, field)) ||
      (row.domain === 'dc') !== Object.hasOwn(row, 'dc_time_constant_max_ms') ||
      (typeof row.minimum_fault_a === 'number' &&
        Number(row.maximum_fault_a) < row.minimum_fault_a),
  );
  if (incomplete) return undefined;
  return [...ports]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([port_id, row]) => ({ port_id, source_ref_id: sourceRefId(facts[0]), ...row }));
}

const bankMembers = [
  ['dc_class_v', /^(?:nominal battery voltage|battery system voltage)$/i, 'V'],
  ['continuous_discharge_a', /^(?:maximum )?continuous discharge current$/i, 'A'],
  ['recommended_charge_a', /^(?:recommended charge current|recommended charging current)$/i, 'A'],
  ['timed', /^(?:peak|maximum pulse) discharge current$/i, 'A'],
  [
    'max_series',
    /^(?:max(?:imum)? (?:number of )?(?:batteries|units) in series|series connection limit)$/i,
    'series',
  ],
  [
    'max_parallel',
    /^(?:max(?:imum)? (?:number of )?(?:batteries|units) in parallel|parallel connection limit)$/i,
    'parallel',
  ],
  [
    'combined_supported',
    /^(?:combined series.parallel (?:connection|operation)|series and parallel in the same bank)$/i,
    '',
  ],
] as const;

const bankMember = (fact: QualifiedFactArtifact) =>
  bankMembers.find(([, label]) => label.test(fact.metadata.source_label?.trim() ?? ''));
const isBatteryBankRow = (fact: QualifiedFactArtifact) => bankMember(fact) !== undefined;

function batteryBankValue(
  facts: readonly QualifiedFactArtifact[],
  independent = false,
): JsonValue | undefined {
  const parts: { id: string; value: JsonValue }[] = [];
  const models = new Set(facts.map((fact) => fact.metadata.applicability.value));
  if (models.size !== 1) return undefined;
  for (const fact of facts) {
    const definition = bankMember(fact);
    if (
      !definition ||
      !allowOwnedRow(
        fact,
        /^(?:battery (?:bank |assembly )?(?:ratings|specifications|connections)|battery bank configuration|current ratings)$/i,
      )
    )
      return undefined;
    const [id, , unit] = definition;
    const raw = String(fact.metadata.raw_value).trim();
    const publishedUnit = fact.metadata.source_unit;
    if (id === 'combined_supported') {
      if (publishedUnit || !/^(?:permitted|prohibited|allowed|not allowed)$/i.test(raw))
        return undefined;
      parts.push({ id, value: /^(?:permitted|allowed)$/i.test(raw) });
    } else if (id === 'timed') {
      const timed =
        /^(\d+(?:\.\d+)?)\s*A\s+(?:for|up to)\s+(\d+(?:\.\d+)?)\s*(?:s|seconds?)$/i.exec(raw);
      const [amperes, seconds] = [Number(timed?.[1]), Number(timed?.[2])];
      if (
        (publishedUnit && !/^A$/i.test(publishedUnit)) ||
        ![amperes, seconds].every((x) => Number.isFinite(x) && x > 0)
      )
        return undefined;
      parts.push({ id, value: { amperes, seconds } });
    } else if (unit === 'series' || unit === 'parallel') {
      const count = new RegExp(
        `^(?:up to )?(\\d+)(?: (?:batteries|units)(?: in ${unit})?)?$`,
        'i',
      ).exec(raw);
      const value = Number(count?.[1]);
      if ((publishedUnit && publishedUnit !== 'count') || !Number.isSafeInteger(value) || value < 1)
        return undefined;
      parts.push({ id, value });
    } else {
      const amount = parseExactUnitValue(raw.replace(/VDC$/i, 'V'), publishedUnit);
      if (!amount || amount.unit.dimension !== (unit === 'V' ? 'voltage' : 'current'))
        return undefined;
      const value = amount.unit.toCanonical(amount.value);
      if (!Number.isFinite(value) || value <= 0) return undefined;
      parts.push({ id, value });
    }
  }
  const distinct = uniqueFacts(parts, (part) => part.id);
  if (!distinct) return undefined;
  const members = Object.fromEntries(distinct.map((part) => [part.id, part.value]));
  const timed = members.timed as { amperes: number; seconds: number } | undefined;
  const anchor =
    facts.find((fact) => bankMember(fact)?.[0] === 'max_series') ??
    (independent ? facts.find((f) => bankMember(f)?.[0] === 'dc_class_v') : undefined);
  const locator = anchor?.evidence?.find((item) => item.role === 'value')?.locator;
  if (
    (!independent &&
      bankMembers.some(([id]) => id !== 'combined_supported' && !Object.hasOwn(members, id))) ||
    !Object.hasOwn(members, 'dc_class_v') ||
    (timed &&
      members.continuous_discharge_a !== undefined &&
      timed.amperes < Number(members.continuous_discharge_a)) ||
    !anchor ||
    !locator
  )
    return undefined;
  // A missing combined-operation clause conveys no permission. Age, capacity,
  // matching and installed BMS state remain premises owned by the bank consumer.
  return {
    kind: 'battery_bank',
    model: anchor.metadata.applicability.value!,
    source_ref_id: sourceRefId(anchor),
    locator: deterministicSerialize(locator),
    dc_class_v: members.dc_class_v,
    ...Object.fromEntries(
      ['continuous_discharge_a', 'recommended_charge_a', 'max_series', 'max_parallel']
        .filter((k) => Object.hasOwn(members, k))
        .map((k) => [k, members[k]]),
    ),
    ...(timed ? { peak_discharge_a: timed.amperes, peak_duration_s: timed.seconds } : {}),
    ...(typeof members.combined_supported === 'boolean'
      ? { combined_supported: members.combined_supported }
      : {}),
    observations: [
      ...new Set(
        facts.map((fact) => `${fact.metadata.source_label}: ${String(fact.metadata.raw_value)}`),
      ),
    ].sort(),
  };
}

function auxiliaryValue(
  target: AuxiliaryRoot,
  facts: readonly QualifiedFactArtifact[],
  sourceContractV4: boolean,
  sourceContractV12: boolean,
  independent = false,
): JsonValue | undefined {
  if (target === 'efficiency_fraction') {
    const paths = facts.filter((fact) => pathLabel.test(fact.metadata.source_label?.trim() ?? ''));
    const path = paths.length === 1 ? readPath(paths[0]) : undefined;
    const ratings = facts.filter((fact) =>
      fixedDcEfficiencyLabel.test(fact.metadata.source_label?.trim() ?? ''),
    );
    if (
      path?.type !== 'dc_to_dc_conversion' ||
      !ratings.length ||
      paths.length + ratings.length !== facts.length
    )
      return undefined;
    const values = ratings.map((fact) => {
      const ratedPath = fixedDcEfficiencyLabel
        .exec(fact.metadata.source_label?.trim() ?? '')?.[1]
        .toLowerCase();
      const value = /^(\d+(?:\.\d+)?)\s*% across the stated operating range$/i.exec(
        String(fact.metadata.raw_value).trim(),
      );
      return ratedPath === path.id &&
        !fact.metadata.source_unit &&
        allowOwnedRow(fact, /^(?:fixed conversion ratings|dc conversion specifications)$/i)
        ? Number(value?.[1]) / 100
        : NaN;
    });
    // A product-wide scalar is only interpretable for its sole DC path.
    // Neither an isolated measurement nor a peak value can supply this loss model.
    return values[0] > 0 && values[0] <= 1 && values.every((value) => value === values[0])
      ? values[0]
      : undefined;
  }
  if (target === 'conditional_engineering') {
    if (facts.every(isContactCarryFact))
      return composeContactCarry(
        facts,
        sourceRefId,
        (fact) =>
          allowOwnedRow(
            fact,
            /^(?:switch|contact) (?:carry ratings|installation specifications)$/i,
          ),
        independent,
      ) as unknown as JsonValue;
    return batteryBankValue(facts, independent);
  }
  if (target === 'tested_dc_protection_combinations')
    return composeTestedProtection(
      facts,
      (fact) => allowOwnedRow(fact, /^tested dc (?:protection )?combinations$/i),
      sourceRefId,
    ) as unknown as JsonValue;
  if (target === 'operating_exclusion_controls')
    return composeExclusionControls(
      facts,
      (fact) => allowOwnedRow(fact, /^(?:operating exclusion controls|published control states)$/i),
      sourceRefId(facts[0]),
    ) as unknown as JsonValue;
  if (target === 'integral_source_protection') return integralValue(facts);
  if (target === 'physical_connection_model')
    return sourceContractV4 ? physicalTerminalModel(facts) : undefined;
  if (target === 'protection') {
    const result = facts.some(isBreakerTopology)
      ? composeBreakerTopology(facts, ownedBreaker)
      : projectFuseTopology(facts, ownedFuse);
    return result as JsonValue | undefined;
  }
  if (target === 'circuit_protection') {
    if (facts.some(isFuseHolderFact))
      return facts.every(isFuseHolderFact)
        ? (composeFuseHolder(facts, sourceRefId(facts[0]), ownedFuseHolder) as unknown as JsonValue)
        : undefined;
    if (facts.some(isBreakerTopology))
      return facts.every((fact) => isBreakerTopology(fact) || isBreakerApplication(fact))
        ? (composeBreakerApplication(
            facts,
            sourceRefId(facts[0]),
            ownedBreaker,
            sourceContractV12,
          ) as unknown as JsonValue)
        : undefined;
    return projectFuseApplication(facts, sourceRefId(facts[0]), ownedFuse, sourceContractV12);
  }
  if (target === 'preterminated_dc_cable')
    return composeCableConstraints(facts, sourceRefId(facts[0]), (fact) =>
      allowOwnedRow(fact, /^(?:factory |preterminated )?(?:dc )?cable specifications$/i),
    );
  const label = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
  const raw = (fact: QualifiedFactArtifact) => String(fact.metadata.raw_value).trim();
  if (target === 'connection_points') {
    const points = facts
      .filter(
        (fact) =>
          pointLabel.test(label(fact)) || (sourceContractV4 && signalPointLabel.test(label(fact))),
      )
      .map(readPhysicalPoint);
    const distinct =
      points.every((point) => point !== undefined) && uniqueFacts(points, (point) => point.id);
    if (!distinct || !distinct.length) return undefined;
    const torques = facts
      .filter((fact) => torqueLabel.test(label(fact)))
      .map((fact) => {
        const range = readRange(raw(fact), 'n·m');
        const point = torqueLabel.exec(label(fact))![1].toLowerCase();
        return range &&
          range.min > 0 &&
          allowOwnedRow(fact, /^(?:terminal|connection point) specifications$/i) &&
          distinct.some((item) => item.id === point)
          ? { id: point, torque_nm: range }
          : undefined;
      });
    const ratings =
      torques.every((item) => item !== undefined) && uniqueFacts(torques, (item) => item.id);
    if (!ratings) return undefined;
    const continuous = (sourceContractV4 ? facts : [])
      .filter((fact) => acTerminalRatingLabel.test(label(fact)))
      .map((fact) => {
        const id = acTerminalRatingLabel.exec(label(fact))![1].toLowerCase();
        const match = /^(\d+(?:\.\d+)?)\s*(?:A RMS|Arms)$/i.exec(raw(fact));
        const amount = Number(match?.[1]);
        return Number.isFinite(amount) &&
          amount > 0 &&
          !fact.metadata.source_unit &&
          allowOwnedRow(fact, terminalHeadings) &&
          distinct.some(
            (point) => point.id === id && point.connection_kind === 'field_conductor_terminal',
          )
          ? { id, amount }
          : undefined;
      });
    const acCurrents =
      continuous.every((item) => item !== undefined) && uniqueFacts(continuous, (item) => item.id);
    if (!acCurrents) return;
    const additional = facts.filter(
      (fact) =>
        hasTerminalConstraintLabel(fact) ||
        (sourceContractV12 && hasScopedTerminalConstraintLabel(fact)),
    );
    const combined = distinct.map((point) => {
      const rating = ratings.find((item) => item.id === point.id);
      const current = acCurrents.find((item) => item.id === point.id);
      const constraints = composeTerminalConstraints(
        point,
        sourceRefId(facts[0]),
        additional,
        (fact) => allowOwnedRow(fact, terminalHeadings),
        sourceContractV12,
      );
      if (!constraints) return undefined;
      const earth =
        sourceContractV4 &&
        facts.some(
          (fact) =>
            conductorLabel.exec(label(fact))?.[1].toLowerCase() === point.id &&
            /^protective earth$/i.test(raw(fact)) &&
            allowOwnedRow(fact, terminalHeadings) &&
            !fact.metadata.source_unit,
        );
      // The terminal can belong to the physical assembly at a port while it
      // remains independent of that port's line and normal-current return.
      const { port_id, ...physicalPoint } = point;
      return {
        ...physicalPoint,
        ...(!earth && port_id ? { port_id } : {}),
        ...(rating || current || Object.keys(constraints.rating).length
          ? {
              termination_rating: {
                ...(rating ? { torque_nm: rating.torque_nm } : {}),
                ...(current ? { domain: 'ac', continuous_a: current.amount } : {}),
                ...constraints.rating,
                source_ref_ids: [sourceRefId(facts[0])],
              },
            }
          : {}),
        ...(constraints.mating ? { dc_mating: constraints.mating } : {}),
      };
    });
    return combined.every((point) => point !== undefined) ? combined : undefined;
  }
  if (target === 'interaction_endpoints') {
    const endpoints = facts.map((fact) => {
      const named = endpointLabel.exec(label(fact));
      return named &&
        /^present$/i.test(raw(fact)) &&
        allowOwnedRow(fact, /^(?:logical |communication )?interfaces$/i)
        ? { id: named[2].toLowerCase(), kind: named[1].toLowerCase() }
        : undefined;
    });
    return endpoints.every((item) => item !== undefined)
      ? uniqueFacts(endpoints, (item) => item.id)
      : undefined;
  }
  if (target === 'physical_connectors')
    return composeSourceConnectors(facts, (fact) =>
      allowOwnedRow(fact, /^(?:physical connector inventory|connector specifications)$/i),
    ) as unknown as JsonValue;
  if (target === 'physical_connector_associations')
    return composeSourceConnectorAssociations(facts, (fact) =>
      allowOwnedRow(
        fact,
        /^(?:connector mounting|connector specifications|connector and interface inventory)$/i,
      ),
    ) as unknown as JsonValue;
  if (isProductDeclarationTarget(target))
    return composePublicationDeclarations(target, facts, (fact) =>
      allowOwnedRow(
        fact,
        /^(?:equipment functions|interface inventory|required companions|installation requirements)$/i,
      ),
    ) as JsonValue | undefined;
  if (target === 'conductive_relationships') {
    const relationships = facts
      .filter((fact) => contactLabel.test(label(fact)))
      .map((fact) => {
        const named = contactLabel.exec(label(fact));
        const endpoints = new RegExp(
          `^(port|connection point) (${identifier}) to (port|connection point) (${identifier})$`,
          'i',
        ).exec(raw(fact));
        const group = sourceContractV12 && contactGroup.exec(raw(fact));
        if (
          !named ||
          (!endpoints && !group) ||
          !allowOwnedRow(fact, /^(?:switching|conductive relationships)$/i)
        )
          return undefined;
        const cells = group
          ? group[1].split(',').map((id) => ['connection point', id.trim()])
          : [
              [endpoints![1], endpoints![2]],
              [endpoints![3], endpoints![4]],
            ];
        if (
          cells.length < 2 ||
          !cells.every(([, id]) => new RegExp(`^${identifier}$`, 'i').test(id))
        )
          return undefined;
        const participants = cells.map(([kind, id]) => ({
          kind: kind.toLowerCase().replace(' ', '_'),
          id: id.toLowerCase(),
        }));
        if (!uniqueFacts(participants, deterministicSerialize)) return undefined;
        return { id: named[1].toLowerCase(), participants };
      });
    const distinct =
      relationships.every((item) => item !== undefined) &&
      uniqueFacts(relationships, (item) => item.id);
    if (!distinct || !distinct.length) return undefined;
    const ratings = facts
      .filter((fact) => contactVoltageLabel.test(label(fact)))
      .map((fact) => {
        const id = contactVoltageLabel.exec(label(fact))![1].toLowerCase();
        const volts = exactAmount(raw(fact), fact.metadata.source_unit, 'VDC');
        return volts &&
          allowOwnedRow(fact, /^(?:switching|conductive relationships|contact carry ratings)$/i) &&
          distinct.some((item) => item.id === id)
          ? { id, volts }
          : undefined;
      });
    const limits =
      ratings.every((item) => item !== undefined) && uniqueFacts(ratings, (item) => item.id);
    if (!limits) return undefined;
    const currentRows = facts
      .filter((fact) => contactCurrentLabel.test(label(fact)))
      .map((fact) => {
        const id = contactCurrentLabel.exec(label(fact))![1].toLowerCase();
        const current = exactAmount(raw(fact), fact.metadata.source_unit, 'A');
        return current &&
          distinct.some((item) => item.id === id) &&
          allowOwnedRow(
            fact,
            /^(?:conductive relationships|contact carry ratings|parallel wiring specifications)$/i,
          )
          ? { id, current }
          : undefined;
      });
    const currentLimits =
      currentRows.every((item) => item !== undefined) &&
      uniqueFacts(currentRows, (item) => item.id);
    if (!currentLimits) return undefined;
    return distinct.map((relationship) => {
      const rating = limits.find(({ id }) => id === relationship.id);
      const current = currentLimits.find(({ id }) => id === relationship.id);
      return rating || current
        ? {
            ...relationship,
            constraints: [
              ...(rating
                ? [
                    {
                      id: 'maximum-dc-working-voltage',
                      domain: 'dc',
                      quantity: 'voltage',
                      kind: 'absolute_maximum',
                      unit: 'V',
                      value: rating.volts,
                    },
                  ]
                : []),
              ...(current
                ? [
                    {
                      id: 'continuous-dc-current',
                      domain: 'dc',
                      quantity: 'current',
                      kind: 'continuous_rating',
                      unit: 'A',
                      value: current.current,
                    },
                  ]
                : []),
            ],
          }
        : relationship;
    });
  }
  if (target === 'switching') {
    if (!facts.every((fact) => allowOwnedRow(fact, /^(?:switching|switch configurations)$/i)))
      return undefined;
    const controlRows = facts.filter((fact) => controlledLabel.test(label(fact)));
    const controlled = controlRows.length === 1 && idList(raw(controlRows[0]));
    if (!controlled) return undefined;
    const positions = facts
      .filter((fact) => positionLabel.test(label(fact)))
      .map((fact) => {
        const active = /^none$/i.test(raw(fact)) ? [] : idList(raw(fact));
        return active?.every((id) => controlled.includes(id))
          ? {
              id: positionLabel.exec(label(fact))![1].toLowerCase(),
              active_relationship_ids: active,
            }
          : undefined;
      });
    const configurations =
      positions.every((item) => item !== undefined) && uniqueFacts(positions, (item) => item.id);
    return configurations && configurations.length
      ? { controlled_relationship_ids: controlled, configurations }
      : undefined;
  }
  const parts = facts
    .filter((fact) => partLabel.test(label(fact)))
    .map((fact) => {
      const part = partLabel.exec(label(fact))!;
      const identity = sourceContractV4 ? identifiedPart.exec(raw(fact)) : null;
      const count = identity ?? /^(\d+) required$/i.exec(raw(fact));
      const componentId = identity
        ? canonicalIdForIdentity({
            manufacturer: identity[2].trim(),
            model: identity[3].trim(),
            manufacturer_part_number: identity[4],
          })
        : undefined;
      if (
        !Number.isSafeInteger(Number(count?.[1])) ||
        Number(count?.[1]) < 1 ||
        !allowOwnedRow(fact, /^installation (?:parts|requirements)$/i) ||
        (identity && !/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/.test(componentId ?? ''))
      )
        return undefined;
      return {
        id: part[2],
        kind: part[1].toLowerCase().replaceAll(' ', '_'),
        quantity: Number(count![1]),
        ...(componentId ? { component_id: componentId } : {}),
      };
    });
  const settings = facts
    .filter((fact) => settingLabel.test(label(fact)))
    .map((fact) => {
      const choices = /^choices\s*:\s*(.+)$/i.exec(raw(fact));
      const values = choices?.[1].split(',').map((item) => item.trim());
      if (
        !values?.every((item) => /^[a-z][a-z0-9._-]*$/i.test(item)) ||
        new Set(values).size !== values.length ||
        !allowOwnedRow(fact, /^installation (?:settings|requirements)$/i)
      )
        return undefined;
      return {
        id: settingLabel.exec(label(fact))![1].toLowerCase(),
        setting: { kind: 'choice' as const, values },
      };
    });
  const requiredParts =
    parts.every((item) => item !== undefined) && uniqueFacts(parts, (item) => item.id);
  const validSettings =
    settings.every((item) => item !== undefined) && uniqueFacts(settings, (item) => item.id);
  const advancedSettingRows = sourceContractV4 ? facts.filter(isAdvancedInstallationSetting) : [];
  const qualifiedSettings =
    validSettings &&
    composeInstallationSettings(validSettings, advancedSettingRows, (fact) =>
      allowOwnedRow(fact, /^installation (?:settings|requirements)$/i),
    );
  const terminationRows = sourceContractV4
    ? facts.filter((fact) => installationTerminationLabel.test(label(fact)))
    : [];
  const terminations = terminationRows.map((fact) => {
    const point = installationTerminationLabel.exec(label(fact))![1].toLowerCase();
    const matched = new RegExp(
      `^(${identifier}); accepts (.+); torque (required|not applicable); no separately required fasteners$`,
      'i',
    ).exec(raw(fact));
    const permitted = matched && idList(matched[2]);
    if (
      !matched ||
      !permitted?.length ||
      fact.metadata.source_unit ||
      !allowOwnedRow(fact, /^installation (?:terminations|requirements)$/i)
    )
      return;
    return {
      point_id: point,
      construction: matched[1].toLowerCase(),
      permitted_terminations: permitted.sort(),
      required_fasteners: [],
      torque_applicability: /^required$/i.test(matched[3]) ? 'required' : 'not_applicable',
    };
  });
  const validTerminations =
    terminations.every((item) => item !== undefined) &&
    uniqueFacts(terminations, (item) => item.point_id);
  const thermalRows = facts.filter(
    (fact) =>
      installationThermalLabel.test(label(fact)) ||
      (sourceContractV4 && ambientOutputLabel.test(label(fact))),
  );
  const mountingRows = facts.filter(isMountingObservation);
  const kitRows = facts.filter(isKitObservation);
  const thermal = thermalRows.length
    ? installationThermalValue(thermalRows, sourceContractV12)
    : undefined;
  const mounting = mountingRows.length ? composeMounting(mountingRows, allowOwnedRow) : undefined;
  const kit = kitRows.length ? composeKit(kitRows, allowOwnedRow) : undefined;
  if (
    !requiredParts ||
    !qualifiedSettings ||
    !validTerminations ||
    (thermalRows.length && !thermal) ||
    (mountingRows.length && !mounting) ||
    (kitRows.length && !kit)
  )
    return undefined;
  return {
    version: advancedSettingRows.length
      ? 'equipment-installation-requirements.v2'
      : 'equipment-installation-requirements.v1',
    source_ref_ids: [sourceRefId(facts[0])],
    ...(requiredParts.length ? { required_parts: requiredParts } : {}),
    ...(qualifiedSettings.length ? { settings: qualifiedSettings as unknown as JsonValue } : {}),
    ...(validTerminations.length ? { terminations: validTerminations } : {}),
    ...(thermal ? { thermal } : {}),
    ...(mounting ? { mounting } : {}),
    ...(kit ? { kit } : {}),
  };
}

function physicalTerminalModel(facts: readonly QualifiedFactArtifact[]): JsonValue | undefined {
  const ports = uniqueFacts(
    facts.map(readPort).filter((row) => row !== undefined),
    (row) => row.id,
  );
  const points = uniqueFacts(
    facts.map(readPhysicalPoint).filter((row) => row !== undefined),
    (row) => row.id,
  );
  if (!ports || !points) return;
  const mapping = new Map([
    ['line', ['ac', 'ac_line']],
    ['neutral', ['ac', 'ac_neutral']],
    ['protective earth', ['ac', 'protective_earth']],
    ['positive', ['dc', 'positive']],
    ['negative', ['dc', 'negative']],
    ['switch contact', ['dc', 'switch_contact']],
  ]);
  const declarations = facts
    .filter((fact) => conductorLabel.test(fact.metadata.source_label ?? ''))
    .sort((a, b) => a.id.localeCompare(b.id));
  const terminals = declarations.map((fact) => {
    const match = conductorLabel.exec(fact.metadata.source_label!)!;
    const kind = mapping.get(String(fact.metadata.raw_value).trim().toLowerCase());
    const point = points.find(({ id }) => id === match[1].toLowerCase());
    const port = ports.find(({ id }) => id === point?.port_id);
    if (
      !kind ||
      !point ||
      point.connection_kind !== 'field_conductor_terminal' ||
      !port ||
      kind[0] !== port.domain ||
      fact.metadata.source_unit ||
      !allowOwnedRow(fact, /^(?:terminal|connection point) specifications$/i)
    )
      return;
    return { port, point_id: point.id, conductor: kind[1], source_fact_ids: [fact.id] };
  });
  if (
    !terminals.length ||
    !terminals.every(Boolean) ||
    new Set(terminals.map((terminal) => terminal?.point_id)).size !== terminals.length
  )
    return;
  const groups = [
    ...new Map(terminals.map((terminal) => [terminal!.port.id, terminal!.port])).values(),
  ].sort((a, b) => a.id.localeCompare(b.id));
  const terminalModel = {
    version: 'physical-connection-model.v1',
    terminals: terminals.map((terminal) => {
      const { port, ...row } = terminal!;
      void port;
      return { ...row, label: null };
    }),
    groups: groups.map((port) => ({
      id: port.id,
      domain: port.domain,
      port_id: port.id,
      terminal_ids: terminals
        .filter((terminal) => terminal!.port.id === port.id)
        .map((terminal) => terminal!.point_id)
        .sort(),
      source_fact_ids: terminals
        .filter((terminal) => terminal!.port.id === port.id)
        .flatMap((terminal) => terminal!.source_fact_ids)
        .sort(),
    })),
  } as unknown as NonNullable<ComponentLibraryRecord['physical_connection_model']>;
  const declarationsOfParallel = facts.filter(parallelDcAtom);
  if (!declarationsOfParallel.length) return terminalModel as unknown as JsonValue;
  const contactFacts = facts.filter((fact) =>
    contactLabel.test(fact.metadata.source_label?.trim() ?? ''),
  );
  const contacts = composeComponentStructure(
    'conductive_relationships',
    contactFacts,
  ) as unknown as ComponentLibraryRecord['conductive_relationships'];
  const parallel = composeParallelDc(
    declarationsOfParallel,
    sourceRefId(facts[0]),
    terminalModel.groups,
    terminalModel.terminals,
    contacts ?? [],
    (fact) =>
      allowOwnedRow(
        fact,
        /^(?:parallel wiring specifications|terminal specifications|open leg response|fault test specifications)$/i,
      ),
  );
  return parallel ? ({ ...terminalModel, ...parallel } as unknown as JsonValue) : undefined;
}

/** The existing component schema owns these structures. Source rows establish
 * each member and its exact owner. The common capture scope prevents joining
 * product topology with a different edition's operating or fault assumptions. */
export function composeComponentStructure(
  target: Root,
  sourceFacts: readonly QualifiedFactArtifact[],
  sourceContractV4 = false,
  sourceContractV7 = false,
  sourceContractV8 = false,
  sourceContractV10 = false,
  sourceContractV11 = false,
  sourceContractV12 = false,
  batteryInterfaceContract = false,
  independentConditions = false,
): JsonValue | undefined {
  const facts = sourceFacts.map(reviewedStructureView);
  if (!facts.length || new Set(facts.map((fact) => fact.source_capture.digest)).size !== 1)
    return undefined;
  if (batteryInterfaceContract && (target === 'ports' || target === 'capabilities'))
    return composeBatteryInterface(target, facts, allowOwnedRow);
  if (target === 'ac_equipment')
    return acServiceValue(facts, sourceContractV4, sourceContractV11, sourceContractV12);
  if (target === 'ports') {
    const isPvPortLimit = (fact: QualifiedFactArtifact) =>
      pvPhysicalPortLabel.test(fact.metadata.source_label ?? '');
    const isDcPortDuty = (fact: QualifiedFactArtifact) =>
      dcPortDutyLabel.test(fact.metadata.source_label ?? '');
    const isRecommendation = (fact: QualifiedFactArtifact) =>
      sourceContractV10 && portRecommendationLabel.test(fact.metadata.source_label?.trim() ?? '');
    const ports = facts
      .filter(
        (fact) =>
          !reversePortLabel.test(fact.metadata.source_label ?? '') &&
          !isPvPortLimit(fact) &&
          !isDcPortDuty(fact) &&
          !isRecommendation(fact) &&
          !circuitEnvelopeMember(fact),
      )
      .map(readPort);
    if (!ports.every((port) => port !== undefined)) return undefined;
    const reverse = facts
      .filter((fact) => reversePortLabel.test(fact.metadata.source_label ?? ''))
      .map(readReverseBlocking);
    if (!reverse.every((value) => value !== undefined)) return undefined;
    if (
      !reverse.every((value) =>
        ports.some(
          (port) => port.id === value.id && port.domain === 'dc' && port.direction !== 'input',
        ),
      )
    )
      return undefined;
    const distinct = uniqueFacts(reverse, (value) => value.id);
    if (!distinct) return undefined;
    const pvAtoms = facts.filter(isPvPortLimit).map(readPvPortLimit);
    if (!pvAtoms.every((item) => item !== undefined)) return undefined;
    const pvLimits = uniqueFacts(pvAtoms, ({ id, field }) => id + '.' + field);
    if (
      !pvLimits?.every(({ id }) =>
        ports.some((port) => port.id === id && port.domain === 'dc' && port.direction === 'input'),
      )
    )
      return undefined;
    const dutyAtoms = facts.filter(isDcPortDuty).map(readDcPortDuty);
    if (!dutyAtoms.every((item) => item !== undefined)) return undefined;
    const duties = uniqueFacts(dutyAtoms, ({ id, field }) => id + '.' + field);
    const recommendations = facts.filter(isRecommendation).map(readPortRecommendation);
    if (!recommendations.every((item) => item !== undefined)) return undefined;
    const recommended = uniqueFacts(recommendations, ({ id }) => id);
    if (
      !recommended?.every(({ id, domain, direction }) =>
        ports.some(
          (port) => port.id === id && port.domain === domain && port.direction === direction,
        ),
      )
    )
      return undefined;
    if (
      !duties?.every(({ id, direction }) =>
        ports.some(
          (port) => port.id === id && port.domain === 'dc' && port.direction === direction,
        ),
      )
    )
      return undefined;
    const envelopes = composeCircuitEnvelopes(
      facts.filter(circuitEnvelopeMember),
      ports,
      sourceRefId,
      ownedCircuitEnvelope,
    );
    if (!envelopes) return undefined;
    return uniqueFacts(
      ports.map((port) => {
        const member = distinct.find(({ id }) => id === port.id);
        const limits = pvLimits.filter(({ id }) => id === port.id);
        const recommendation = recommended.find(({ id }) => id === port.id);
        return {
          ...port,
          ...Object.fromEntries(
            duties.filter(({ id }) => id === port.id).map(({ field, value }) => [field, value]),
          ),
          ...(member ? { reverse_input_blocking: member.reverse_input_blocking } : {}),
          ...(recommendation ? { constraints: [recommendation.constraint] } : {}),
          ...(envelopes.has(port.id)
            ? { circuit_operating_envelopes: envelopes.get(port.id) }
            : {}),
          ...(limits.length
            ? {
                pv_input_limits: {
                  source_ref_id: limits[0].source_ref_id,
                  ...Object.fromEntries(limits.map(({ field, value }) => [field, value])),
                },
              }
            : {}),
        };
      }),
      (port) => port.id,
    ) as unknown as JsonValue;
  }
  if (target === 'battery_discharge_service') {
    const duty = sourceContractV7
      ? facts.filter((fact) =>
          recurringDischargeLabel.test(fact.metadata.source_label?.trim() ?? ''),
        )
      : [];
    const observations = facts
      .filter((fact) => !duty.includes(fact))
      .map((fact) => readDischarge(fact, sourceContractV7));
    if (observations.some((part) => !part)) return undefined;
    const members = uniqueFacts(observations as DischargePart[], (part) => part.name);
    const required = sourceContractV10 ? requiredDischarge : historicalRequiredDischarge;
    if (!members || required.some((name) => !members.some((part) => part.name === name)))
      return undefined;
    const timed = members.find((part) => part.name === 'timed');
    const continuous = members.find((part) => part.name === 'continuous_a')!.value as number;
    if (timed && (timed.value as { maximum_a: number }).maximum_a < continuous) return undefined;
    const recurring =
      duty.length &&
      // Order-code evidence cannot silently expand to a model-wide claim.
      new Set(
        facts.map(({ metadata }) =>
          deterministicSerialize([metadata.applicability.kind, metadata.applicability.value]),
        ),
      ).size === 1 &&
      sourceFacts.every((fact) => {
        const mapping = fact.human_source?.statement.mapping;
        if (mapping?.kind !== 'component_structure') return true;
        const scoped = recurringDischargeLabel.exec(mapping.composition_label);
        return (
          !scoped ||
          scoped[1].toLowerCase() ===
            recurringDischargeLabel.exec(fact.human_source!.statement.label)?.[1].toLowerCase()
        );
      })
        ? recurringDischargeValue(duty, members.find(({ name }) => name === 'port_id')!.value)
        : undefined;
    if (duty.length && (timed || !recurring || recurring.maximum_a < continuous)) return undefined;
    return {
      ...Object.fromEntries(members.map((part) => [part.name, part.value])),
      ...(recurring ? { timed: recurring } : {}),
      ...(sourceContractV8 ? { fitted_limit_version: 'battery-discharge-fitted-limits.v1' } : {}),
      ...(sourceContractV10 ? { condition_basis: 'published-operating-conditions.v1' } : {}),
      source_ref_ids: [`production-source.${facts[0].source_capture.digest.slice(7, 31)}`],
    };
  }
  if (target === 'battery.pure_axis_permissions') {
    if (!sourceContractV8) return undefined;
    const rows = facts.map(pureAxisPermission);
    if (!rows.every((row) => row !== undefined)) return undefined;
    const distinct = uniqueFacts(rows, ({ axis }) => axis);
    return (
      distinct && {
        version: 'battery-pure-axis-permissions.v1',
        source_ref_id: sourceRefId(facts[0]),
        ...Object.fromEntries(distinct.map(({ axis, value }) => [axis, value])),
      }
    );
  }
  if (target === 'battery.chemistry') {
    if (!sourceContractV8) return undefined;
    const values = new Set(facts.map(readBatteryChemistry));
    return values.size === 1 ? [...values][0] : undefined;
  }
  if (isAuxiliaryRoot(target))
    return auxiliaryValue(
      target,
      facts,
      sourceContractV4,
      sourceContractV12,
      independentConditions,
    );
  const isGeneration = (fact: QualifiedFactArtifact) =>
    generationLabel.test(fact.metadata.source_label?.trim() ?? '');
  const isStorage = (fact: QualifiedFactArtifact) =>
    storageLabel.test(fact.metadata.source_label?.trim() ?? '');
  const generation =
    target === 'capabilities' && sourceContractV4
      ? facts.filter(isGeneration).map(readGeneration)
      : [];
  const storage =
    target === 'capabilities' && sourceContractV4 ? facts.filter(isStorage).map(readStorage) : [];
  if (!generation.every((claim) => claim !== undefined)) return undefined;
  if (!storage.every((claim) => claim !== undefined)) return undefined;
  const paths = facts
    .filter(
      (fact) =>
        !dcOperatingLabel.test(fact.metadata.source_label?.trim() ?? '') &&
        !(target === 'capabilities' && sourceContractV4 && (isGeneration(fact) || isStorage(fact))),
    )
    .map((fact) => readPath(fact, sourceContractV12));
  const distinct =
    paths.every((path) => path !== undefined) && uniqueFacts(paths, (path) => path.id);
  if (!distinct) return undefined;
  return target === 'power_paths'
    ? distinct.map((path) => {
        const rows = facts.filter(
          (fact) =>
            dcOperatingLabel.exec(fact.metadata.source_label?.trim() ?? '')?.[1].toLowerCase() ===
              path.id &&
            isSolarPathDuty(fact) === (path.type === 'solar_energy_conversion') &&
            isDcChargingPath(fact) === !!path.dc_charging,
        );
        const dcConversion =
          path.type === 'dc_to_dc_conversion' ||
          path.type === 'solar_energy_conversion' ||
          path.dc_charging
            ? dcOperatingValue(rows, true, sourceContractV12)
            : undefined;
        return {
          id: path.id,
          capability_id: path.id,
          from_port: path.from_port,
          to_port: path.to_port,
          ...(path.isolated !== undefined ? { isolated: path.isolated } : {}),
          ...(dcConversion &&
          (!path.dc_charging || (dcConversion as Record<string, JsonValue>).mode === 'charge')
            ? { dc_conversion: dcConversion }
            : {}),
        };
      })
    : uniqueFacts(
        [
          ...distinct.map((path) => ({
            id: path.id,
            type: path.type,
            port_ids: [path.from_port, path.to_port].sort(),
          })),
          ...generation.map((claim) => claim.generation),
          ...storage,
        ],
        (entry) => entry.id,
      );
}

export function productionComponentProposals(
  input: ProductionSemanticBridgeInput,
  extended = false,
  sourceBasis = false,
  sourceContractV4 = false,
  sourceContractV5 = false,
  sourceContractV7 = false,
  sourceContractV8 = false,
  sourceContractV10 = false,
  sourceContractV11 = false,
  sourceContractV12 = false,
  sourceContractV13 = false,
  independentConditions = false,
): SemanticProposal[] {
  const originalFacts = new Map(input.facts.map((fact) => [fact.id, fact]));
  const all = input.facts.map(reviewedStructureView).sort((a, b) => a.id.localeCompare(b.id));
  const labels = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
  const ports = all.filter((fact) => connectionLabel.test(labels(fact)));
  const reverseRows = (
    extended ? all.filter((fact) => reversePortLabel.test(labels(fact))) : []
  ).map((fact) => ({ fact, value: readReverseBlocking(fact) }));
  const reverseHeld = reverseRows.filter(
    ({ fact, value }) =>
      !value ||
      !ports.some((row) => {
        const port = readPort(row);
        return (
          port?.id === value.id &&
          port.domain === 'dc' &&
          port.direction !== 'input' &&
          row.source_capture.digest === fact.source_capture.digest
        );
      }) ||
      reverseRows.some(
        (other) =>
          other.value?.id === value.id &&
          deterministicSerialize(other.value) !== deterministicSerialize(value),
      ),
  );
  ports.push(...reverseRows.filter((row) => !reverseHeld.includes(row)).map(({ fact }) => fact));
  const pvPhysicalPortHeld: QualifiedFactArtifact[] = [];
  const pvPhysicalPortGroups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of sourceContractV4 ? all : []) {
    const pv = pvPhysicalPortLabel.exec(labels(fact));
    const duty = dcPortDutyLabel.exec(labels(fact));
    if (!pv && !duty) continue;
    const key = pv
      ? 'pv.' + pv[1].toLowerCase() + '.' + pv[2].toLowerCase()
      : 'dc.' + duty![2].toLowerCase() + '.' + duty![3].toLowerCase();
    pvPhysicalPortGroups.set(key, [...(pvPhysicalPortGroups.get(key) ?? []), fact]);
  }
  for (const members of pvPhysicalPortGroups.values()) {
    if (composeComponentStructure('ports', [...ports, ...members])) ports.push(...members);
    else pvPhysicalPortHeld.push(...members);
  }
  const readPublishedPath = (fact: QualifiedFactArtifact) => readPath(fact, sourceContractV12);
  const pathRows = all.filter(
    (fact) => pathLabel.test(labels(fact)) && (sourceContractV12 || !isDcChargingPath(fact)),
  );
  const storageRows = sourceContractV5 ? all.filter((fact) => storageLabel.test(labels(fact))) : [];
  const storageHeld = storageRows.filter((fact) => {
    const claim = readStorage(fact);
    return (
      !claim ||
      !ports.some((row) => {
        const port = readPort(row);
        return (
          port?.id === claim.port_ids[0] &&
          port.domain === 'dc' &&
          port.direction === 'bidirectional' &&
          row.source_capture.digest === fact.source_capture.digest
        );
      }) ||
      pathRows.some(
        (row) =>
          readPublishedPath(row)?.id === claim.id ||
          row.source_capture.digest !== fact.source_capture.digest,
      )
    );
  });
  // A generating port owns a source role independently from wiring, port
  // voltage and conversion. Exact same-publication output scope is required.
  const generationRows = sourceContractV4
    ? all.filter((fact) => generationLabel.test(labels(fact)))
    : [];
  const generationHeld = generationRows.filter((fact) => {
    const claim = readGeneration(fact);
    return (
      !claim ||
      !ports.some((value) => {
        const port = readPort(value);
        return (
          port?.id === claim.port &&
          port.direction === 'output' &&
          port.domain === claim.domain &&
          value.source_capture.digest === fact.source_capture.digest
        );
      }) ||
      pathRows.some((value) => {
        const path = readPublishedPath(value);
        return (
          path?.id === claim.generation.id ||
          value.source_capture.digest !== fact.source_capture.digest
        );
      })
    );
  });
  const envelopeGroups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of sourceContractV4 ? all : []) {
    const scope = circuitEnvelopeMember(fact);
    if (scope) envelopeGroups.set(scope.group, [...(envelopeGroups.get(scope.group) ?? []), fact]);
  }
  const envelopeHeld: QualifiedFactArtifact[] = [];
  for (const [group, members] of [...envelopeGroups].sort(([a], [b]) => a.localeCompare(b))) {
    const [, point, envelopeId] = group.split('/');
    const candidate = composeComponentStructure('ports', [...ports, ...members]) as unknown as
      ComponentLibraryRecord['ports'] | undefined;
    const envelope = candidate
      ?.find(({ id }) => id === point)
      ?.circuit_operating_envelopes?.find(({ id }) => id === envelopeId);
    if (
      envelope &&
      (!envelope.power_path_id ||
        pathRows.some((row) => {
          const path = readPublishedPath(row);
          return (
            path &&
            path.id === envelope.power_path_id &&
            (envelope.use === 'source' ? path.to_port : path.from_port) === point &&
            row.source_capture.digest === members[0].source_capture.digest
          );
        }))
    )
      ports.push(...members);
    else envelopeHeld.push(...members);
  }
  const dcRows = all.filter(
    (fact) =>
      dcOperatingLabel.test(labels(fact)) &&
      (sourceContractV4 || !isSolarPathDuty(fact)) &&
      (sourceContractV12 || !isDcChargingPath(fact)),
  );
  const byDcPath = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of dcRows) {
    const id = dcOperatingLabel.exec(labels(fact))![1].toLowerCase();
    const scope =
      (isSolarPathDuty(fact) ? 'solar.' : isDcChargingPath(fact) ? 'charging.' : 'dc.') + id;
    byDcPath.set(scope, [...(byDcPath.get(scope) ?? []), fact]);
  }
  const incompleteDc = [...byDcPath.values()]
    .filter((facts) => {
      const id = dcOperatingLabel.exec(labels(facts[0]))![1].toLowerCase();
      const composed = dcOperatingValue(facts, sourceBasis, sourceContractV12) as
        Record<string, JsonValue> | undefined;
      return (
        !composed ||
        (isDcChargingPath(facts[0]) && composed.mode !== 'charge') ||
        !pathRows.some((path) => {
          const owner = readPublishedPath(path);
          return (
            owner?.id === id &&
            owner.type ===
              (isSolarPathDuty(facts[0])
                ? 'solar_energy_conversion'
                : isDcChargingPath(facts[0])
                  ? 'charging'
                  : 'dc_to_dc_conversion') &&
            !!owner.dc_charging === isDcChargingPath(facts[0]) &&
            facts.every((fact) => fact.source_capture.digest === path.source_capture.digest)
          );
        })
      );
    })
    .flat();
  const discharge = all.filter((fact) => dischargePrefix.test(labels(fact)));
  const recurringRows = sourceContractV7
    ? all.filter((fact) => recurringDischargeLabel.test(labels(fact)))
    : [];
  const partialTimed = discharge.filter(
    (fact) => /timed current$/i.test(labels(fact)) && !readDischarge(fact),
  );
  const dischargeMembers = discharge.filter((fact) => !partialTimed.includes(fact));
  if (recurringRows.length) {
    const legacyDuty = discharge.filter((fact) => /timed current$/i.test(labels(fact)));
    // Competing alternatives and incomplete duty evidence withhold timed
    // credit while preserving the independently complete continuous claim.
    if (
      !legacyDuty.length &&
      composeComponentStructure(
        'battery_discharge_service',
        [...dischargeMembers, ...recurringRows].map((fact) => originalFacts.get(fact.id)!),
        sourceContractV4,
        true,
        sourceContractV8,
        sourceContractV10,
      )
    )
      dischargeMembers.push(...recurringRows);
    else {
      dischargeMembers.splice(
        0,
        dischargeMembers.length,
        ...dischargeMembers.filter((fact) => !legacyDuty.includes(fact)),
      );
      partialTimed.splice(0, partialTimed.length, ...legacyDuty, ...recurringRows);
    }
  }
  const auxiliaryLabels: Record<AuxiliaryRoot, readonly RegExp[]> = {
    efficiency_fraction: sourceContractV5 ? [fixedDcEfficiencyLabel] : [],
    unsupported_capabilities: [],
    required_accessories: [],
    required_converters: [],
    interfaces: [],
    connection_points: [pointLabel, torqueLabel, ...(sourceContractV4 ? [signalPointLabel] : [])],
    physical_connection_model: [],
    interaction_endpoints: [endpointLabel],
    physical_connectors: [],
    physical_connector_associations: [],
    conductive_relationships: [contactLabel],
    switching: [positionLabel, controlledLabel],
    installation_requirements: [partLabel, settingLabel],
    integral_source_protection: [integralLabel],
    ac_equipment: [acServiceLabel],
    preterminated_dc_cable: [],
    protection: [],
    circuit_protection: [],
    conditional_engineering: [],
    tested_dc_protection_combinations: [],
    operating_exclusion_controls: [],
  };
  const auxiliaryRows = auxiliaryTargets.map((target): [AuxiliaryRoot, QualifiedFactArtifact[]] => [
    target,
    all.filter((fact) =>
      target === 'preterminated_dc_cable'
        ? extended && hasCableConstraintLabel(fact)
        : target === 'protection'
          ? (extended && hasFuseTopologyLabel(fact)) ||
            (sourceContractV4 && isBreakerTopology(fact))
          : target === 'circuit_protection'
            ? (extended && (hasFuseApplicationLabel(fact) || hasFuseTopologyLabel(fact))) ||
              (sourceContractV4 &&
                (isBreakerApplication(fact) || isBreakerTopology(fact) || isFuseHolderFact(fact)))
            : target === 'physical_connectors'
              ? sourceContractV5 && isSourceConnector(fact)
              : target === 'physical_connector_associations'
                ? sourceContractV5 && isSourceConnectorAssociation(fact)
                : target === 'conditional_engineering'
                  ? (sourceContractV4 && isContactCarryFact(fact)) ||
                    (sourceBasis &&
                      isBatteryBankRow(fact) &&
                      all.some((row) =>
                        ['max_series', 'max_parallel', 'combined_supported'].includes(
                          bankMember(row)?.[0] ?? '',
                        ),
                      ))
                  : target === 'operating_exclusion_controls'
                    ? sourceContractV4 && !!exclusionControlGroup(fact)
                    : auxiliaryLabels[target].some((pattern) => pattern.test(labels(fact))),
    ),
  ]);
  const inferredBatteryInterface =
    sourceContractV13 &&
    !ports.length &&
    !storageRows.length &&
    !pathRows.length &&
    !generationRows.length &&
    !all.some((fact) => unsupportedFunction(fact) === 'energy_storage')
      ? batteryInterfaceEvidence(all, allowOwnedRow)
      : [];
  const portValues = (inferredBatteryInterface.length
    ? composeBatteryInterface('ports', inferredBatteryInterface, allowOwnedRow)
    : composeComponentStructure('ports', ports)) as unknown as Port[] | undefined;
  const efficiencies = auxiliaryRows.find(([target]) => target === 'efficiency_fraction')![1];
  if (efficiencies.length && pathRows.length === 1) {
    const path = readPublishedPath(pathRows[0]);
    const compatible = (id: string | undefined, direction: 'input' | 'output') =>
      portValues?.some(
        (port) =>
          port.id === id &&
          port.domain === 'dc' &&
          ['bidirectional', direction].includes(port.direction),
      );
    if (compatible(path?.from_port, 'input') && compatible(path?.to_port, 'output'))
      efficiencies.push(pathRows[0]);
  }
  const conflictingFunctions: QualifiedFactArtifact[] = [];
  if (sourceContractV5) {
    const available = new Set([
      ...pathRows.map((fact) => readPublishedPath(fact)?.type),
      ...(storageRows.some((fact) => !storageHeld.includes(fact)) ? ['energy_storage'] : []),
      ...(generationRows.some((fact) => !generationHeld.includes(fact)) ? ['generation'] : []),
    ]);
    for (const [target, selected] of auxiliaryRows) {
      if (!isProductDeclarationTarget(target)) continue;
      for (const fact of all.filter((row) => publicationDeclaration(target, row))) {
        const unavailable = target === 'unsupported_capabilities' && unsupportedFunction(fact);
        if (unavailable && available.has(unavailable)) conflictingFunctions.push(fact);
        else selected.push(fact);
      }
    }
  }
  const contactRows = auxiliaryRows.find(([target]) => target === 'conductive_relationships')![1];
  const contactLimits = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of sourceContractV4 ? all : []) {
    const voltage = contactVoltageLabel.exec(labels(fact));
    const current = sourceContractV5 ? contactCurrentLabel.exec(labels(fact)) : null;
    const contact = voltage
      ? 'voltage.' + voltage[1].toLowerCase()
      : current
        ? 'current.' + current[1].toLowerCase()
        : undefined;
    if (contact) contactLimits.set(contact, [...(contactLimits.get(contact) ?? []), fact]);
  }
  const contactRatingHeld: QualifiedFactArtifact[] = [];
  const composeContacts = (facts: readonly QualifiedFactArtifact[]) =>
    composeComponentStructure(
      'conductive_relationships',
      facts,
      sourceContractV4,
      sourceContractV7,
      sourceContractV8,
      sourceContractV10,
      sourceContractV11,
      sourceContractV12,
    );
  for (const ratings of contactLimits.values()) {
    if (composeContacts([...contactRows, ...ratings])) contactRows.push(...ratings);
    else contactRatingHeld.push(...ratings);
  }
  const pointRows = auxiliaryRows.find(([target]) => target === 'connection_points')![1];
  const pointOwners = pointRows.map(readPhysicalPoint).filter((point) => point !== undefined);
  const ownedTerminalRow = (fact: QualifiedFactArtifact) =>
    pointRows.every((row) => row.source_capture.digest === fact.source_capture.digest) &&
    allowOwnedRow(fact, terminalHeadings);
  const scopedPoints = new Set(
    sourceContractV12
      ? all.filter(ownedTerminalRow).map(scopedTerminalPointId).filter(Boolean)
      : [],
  );
  const competingAcPoints = new Set(
    all.flatMap((fact) => {
      const id = acTerminalRatingLabel.exec(labels(fact))?.[1].toLowerCase();
      return id && scopedPoints.has(id) && ownedTerminalRow(fact) ? [id] : [];
    }),
  );
  const competing = (fact: QualifiedFactArtifact) => {
    const id =
      scopedTerminalPointId(fact) ?? acTerminalRatingLabel.exec(labels(fact))?.[1].toLowerCase();
    return id !== undefined && competingAcPoints.has(id);
  };
  const currentRows = sourceContractV4
    ? all.filter((fact) => acTerminalRatingLabel.test(labels(fact)) && !competing(fact))
    : [];
  if (
    currentRows.length &&
    currentRows.every((fact) => {
      const point = pointOwners.find(
        ({ id }) => id === acTerminalRatingLabel.exec(labels(fact))![1].toLowerCase(),
      );
      return point && portValues?.some((port) => port.id === point.port_id && port.domain === 'ac');
    }) &&
    composeComponentStructure('connection_points', [...pointRows, ...currentRows], true)
  )
    pointRows.push(...currentRows);
  const conductorRows = sourceContractV4
    ? all.filter((fact) => conductorLabel.test(labels(fact)))
    : [];
  const parallelHeld: QualifiedFactArtifact[] = [];
  if (conductorRows.length)
    auxiliaryRows
      .find(([target]) => target === 'physical_connection_model')![1]
      .push(
        ...conductorRows,
        ...pointRows.filter((fact) => pointLabel.test(labels(fact))),
        ...ports.filter((fact) => connectionLabel.test(labels(fact))),
      );
  const physical = auxiliaryRows.find(([target]) => target === 'physical_connection_model')![1];
  const groupsByPort = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of sourceContractV5 ? all : []) {
    const atom = parallelDcAtom(fact);
    if (atom) groupsByPort.set(atom.group, [...(groupsByPort.get(atom.group) ?? []), fact]);
  }
  const declarations = [...groupsByPort.values()].sort(
    (a, b) => Number(!parallelDcAtom(a[0])?.pole) - Number(!parallelDcAtom(b[0])?.pole),
  );
  for (const rows of declarations) {
    const linkRow = rows.find((row) => parallelDcAtom(row)?.member === 'common conductive contact');
    const link = linkRow && String(linkRow.metadata.raw_value).trim().toLowerCase();
    const connectionFact =
      link &&
      contactRows.find((fact) => contactLabel.exec(labels(fact))?.[1]?.toLowerCase() === link);
    // The same reviewed port, conductor role and named contact anchor each
    // physically coupled pair. Optional fault tests can remain held alone.
    const anchor = connectionFact && !physical.includes(connectionFact) ? [connectionFact] : [];
    const usable = (claims: QualifiedFactArtifact[]) =>
      composeComponentStructure(
        'physical_connection_model',
        [...physical, ...anchor, ...claims],
        true,
      );
    if (physical.length && usable(rows)) physical.push(...anchor, ...rows);
    else {
      const faults = rows.filter((row) => parallelDcAtom(row)!.member.startsWith('fault '));
      const base = rows.filter((row) => !faults.includes(row));
      if (physical.length && faults.length && usable(base)) {
        physical.push(...anchor, ...base);
        parallelHeld.push(...faults);
      } else parallelHeld.push(...rows);
    }
  }
  pointRows.push(
    ...conductorRows.filter(
      (fact) =>
        /^protective earth$/i.test(String(fact.metadata.raw_value).trim()) &&
        pointOwners.some(({ id }) => id === conductorLabel.exec(labels(fact))?.[1].toLowerCase()) &&
        pointRows.every((point) => point.source_capture.digest === fact.source_capture.digest),
    ),
  );
  const constraints = qualifyTerminalConstraints(
    extended
      ? all.filter(
          (fact) =>
            (hasTerminalConstraintLabel(fact) &&
              (sourceContractV5 || !hasTimedDcServiceLabel(fact))) ||
            (sourceContractV12 && hasScopedTerminalConstraintLabel(fact) && !competing(fact)),
        )
      : [],
    pointOwners,
    (fact) =>
      pointRows.every((row) => row.source_capture.digest === fact.source_capture.digest) &&
      allowOwnedRow(fact, terminalHeadings),
    (point, fact, domain) =>
      ports.every((row) => row.source_capture.digest === fact.source_capture.digest) &&
      !!portValues?.some((port) => port.id === point.port_id && port.domain === domain),
    sourceContractV12,
  );
  pointRows.push(...constraints.projected);
  const thermalRows = extended
    ? all.filter((fact) => installationThermalLabel.test(labels(fact)))
    : [];
  const installationRows = auxiliaryRows.find(
    ([target]) => target === 'installation_requirements',
  )![1];
  const thermalComplete =
    thermalRows.length &&
    new Set([...thermalRows, ...installationRows].map((fact) => fact.source_capture.digest))
      .size === 1 &&
    installationThermalValue(thermalRows, sourceContractV12);
  if (thermalComplete) installationRows.push(...thermalRows);
  const mountingRows = sourceBasis ? all.filter(isMountingObservation) : [];
  const kitRows = sourceBasis ? all.filter(isKitObservation) : [];
  const appendInstallation = (rows: typeof mountingRows) => {
    if (
      !rows.length ||
      !composeComponentStructure(
        'installation_requirements',
        [...installationRows, ...rows],
        sourceContractV4,
        sourceContractV7,
        sourceContractV8,
        sourceContractV10,
        sourceContractV11,
        sourceContractV12,
      )
    )
      return false;
    installationRows.push(...rows);
    return true;
  };
  const mountingComplete = appendInstallation(mountingRows);
  const kitComplete = appendInstallation(kitRows);
  const advancedSettings = sourceContractV4 ? all.filter(isAdvancedInstallationSetting) : [];
  const settingsComplete = appendInstallation(advancedSettings);
  const ambientOutputRows = sourceContractV4
    ? all.filter((fact) => ambientOutputLabel.test(labels(fact)))
    : [];
  const outputLimitsComplete =
    (thermalComplete || (sourceContractV12 && !thermalRows.length)) &&
    appendInstallation(ambientOutputRows);
  const terminationRows = sourceContractV4
    ? all.filter((fact) => installationTerminationLabel.test(labels(fact)))
    : [];
  const terminationsComplete =
    terminationRows.every((row) => {
      const terminalId = installationTerminationLabel.exec(labels(row))![1].toLowerCase();
      return pointRows.some(
        (point) =>
          readPhysicalPoint(point)?.id === terminalId &&
          point.source_capture.digest === row.source_capture.digest,
      );
    }) && appendInstallation(terminationRows);
  const acRows = auxiliaryRows.find(([target]) => target === 'ac_equipment')![1];
  const acWiringGroups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of sourceContractV4 ? all : []) {
    const key =
      acConnectionGroup(fact) ??
      splitPhaseObservationGroup(fact) ??
      acCoordinationGroup(fact) ??
      acDutyGroup(fact);
    if (key) acWiringGroups.set(key, [...(acWiringGroups.get(key) ?? []), fact]);
  }
  const acGroups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of sourceBasis
    ? all.filter((row) => isAcOperationObservation(row) && !acDutyGroup(row))
    : []) {
    const group = acOperationGroup(fact)!;
    acGroups.set(group, [...(acGroups.get(group) ?? []), fact]);
  }
  const acHeld: QualifiedFactArtifact[] = [];
  const acPathKinds = new Map([
    ['inverter', 'inversion'],
    ['charger', 'charging'],
    ['pass-through', 'ac_transfer'],
  ]);
  const selectAcPath = (value: Record<string, JsonValue>) =>
    Object.values(value).find(
      (member) =>
        member &&
        typeof member === 'object' &&
        !Array.isArray(member) &&
        typeof member.path_id === 'string',
    ) as { path_id: string } | undefined;
  for (const [group, rows] of [...acGroups].sort(
    ([a], [b]) =>
      (a === 'power assist' ? 1 : 0) - (b === 'power assist' ? 1 : 0) || a.localeCompare(b),
  )) {
    const operations = composeAcOperation(rows, ownedAcOperation);
    const pathKind = acPathKinds.get(group);
    const matchingPath = operations && selectAcPath(operations);
    if (
      operations &&
      (!pathKind ||
        (matchingPath &&
          pathRows.some((fact) => {
            const knownPath = readPublishedPath(fact);
            return (
              knownPath?.id === matchingPath.path_id &&
              knownPath.type === pathKind &&
              rows.every((member) => member.source_capture.digest === fact.source_capture.digest)
            );
          }))) &&
      composeComponentStructure(
        'ac_equipment',
        [...acRows, ...rows],
        sourceContractV4,
        false,
        false,
        false,
        sourceContractV11,
        sourceContractV12,
      )
    )
      acRows.push(...rows);
    else acHeld.push(...rows);
  }
  if (acWiringGroups.size) {
    const factsFor = (target: AuxiliaryRoot) => auxiliaryRows.find(([key]) => key === target)![1];
    const orderedWiring = [...acWiringGroups].sort(
      ([left], [right]) =>
        Number(right === 'split.terminals') - Number(left === 'split.terminals') ||
        Number(right.endsWith('.timed output')) - Number(left.endsWith('.timed output')) ||
        left.localeCompare(right),
    );
    for (const [, rows] of orderedWiring) {
      const facts = [...acRows, ...rows];
      const equipment = composeComponentStructure(
        'ac_equipment',
        facts,
        true,
        false,
        false,
        false,
        sourceContractV11,
        sourceContractV12,
      ) as unknown as ComponentLibraryRecord['ac_equipment'];
      const take = <T extends AuxiliaryRoot | 'power_paths'>(
        target: T,
        dependencies: QualifiedFactArtifact[],
      ) =>
        dependencies.every((fact) => fact.source_capture.digest === rows[0].source_capture.digest)
          ? (composeComponentStructure(
              target,
              dependencies,
              true,
            ) as unknown as ComponentLibraryRecord[T])
          : undefined;
      if (
        equipment &&
        acConnectionIsBound(equipment, {
          connection_points: take('connection_points', factsFor('connection_points')),
          switching: take('switching', factsFor('switching')),
          conductive_relationships: take(
            'conductive_relationships',
            factsFor('conductive_relationships'),
          ),
          physical_connection_model: take(
            'physical_connection_model',
            factsFor('physical_connection_model'),
          ),
          power_paths: take('power_paths', [
            ...pathRows,
            ...dcRows.filter((fact) => !incompleteDc.includes(fact)),
          ]),
        })
      )
        acRows.push(...rows);
      else acHeld.push(...rows);
    }
  }
  const protectionRows = auxiliaryRows.find(([target]) => target === 'circuit_protection')![1];
  const breakerClaims = protectionRows.filter(isBreakerApplication);
  const breakerHeld: QualifiedFactArtifact[] = [];
  const holderHeld: QualifiedFactArtifact[] = [];
  if (protectionRows.length && protectionRows.every(isFuseHolderFact)) {
    const form = protectionRows.filter((fact) => !holderAssemblyMember(fact));
    const grouped = new Map<string, QualifiedFactArtifact[]>();
    for (const fact of protectionRows) {
      const member = holderAssemblyMember(fact);
      if (member) grouped.set(member.group, [...(grouped.get(member.group) ?? []), fact]);
    }
    protectionRows.splice(0, protectionRows.length, ...form);
    for (const rows of grouped.values()) {
      const compose = (claims: QualifiedFactArtifact[]) =>
        composeComponentStructure('circuit_protection', [...form, ...claims]);
      if (compose(rows)) {
        protectionRows.push(...rows);
        continue;
      }
      // Optional installation and fault evidence has separate authority. A
      // deficient test cannot expand the passive assembly's operating scope.
      const extra = rows.filter((fact) => {
        const member = holderAssemblyMember(fact)!.member;
        return member === 'tightening torque' || member.startsWith('short circuit ');
      });
      const base = rows.filter((fact) => !extra.includes(fact));
      if (!compose(base)) {
        holderHeld.push(...rows);
        continue;
      }
      for (const group of [
        extra.filter((fact) => holderAssemblyMember(fact)!.member === 'tightening torque'),
        extra.filter((fact) => holderAssemblyMember(fact)!.member.startsWith('short circuit ')),
      ]) {
        if (group.length && compose([...base, ...group])) base.push(...group);
        else holderHeld.push(...group);
      }
      protectionRows.push(...base);
    }
  }
  if (
    breakerClaims.length &&
    !protectionRows.some((fact) => hasFuseTopologyLabel(fact) || isFuseHolderFact(fact))
  ) {
    const topology = protectionRows.filter(isBreakerTopology);
    const grouped = new Map<string, QualifiedFactArtifact[]>();
    for (const claim of breakerClaims) {
      const { group } = breakerApplicationMember(claim)!;
      grouped.set(group, [...(grouped.get(group) ?? []), claim]);
    }
    protectionRows.splice(0, protectionRows.length, ...topology);
    for (const claims of grouped.values()) {
      const composeClaims = (members: QualifiedFactArtifact[]) =>
        composeComponentStructure(
          'circuit_protection',
          [...topology, ...members],
          sourceContractV4,
          sourceContractV7,
          sourceContractV8,
          sourceContractV10,
          sourceContractV11,
          sourceContractV12,
        );
      if (composeClaims(claims)) {
        protectionRows.push(...claims);
        continue;
      }
      // Withhold only the incomplete supplemental test or marked nominal
      // rating. Continuous applicability and valid neighboring tests survive.
      const optional = [
        'total clearing',
        'overload clearing',
        'pre-arcing',
        'peak let-through',
        'time-current curve',
        'ride-through',
        'ride-through minimum repeat interval',
        'ride-through service curve',
        'nominal overcurrent rating',
      ];
      const mostSpecificFirst = [...optional].sort((a, b) => b.length - a.length);
      const scoped = (fact: QualifiedFactArtifact) => {
        const { member } = breakerApplicationMember(fact)!;
        return mostSpecificFirst.find(
          (prefix) => member === prefix || member.startsWith(prefix + ' '),
        );
      };
      const base = claims.filter((fact) => !scoped(fact));
      if (!composeClaims(base)) {
        breakerHeld.push(...claims);
        continue;
      }
      for (const prefix of optional) {
        const group = claims.filter((fact) => scoped(fact) === prefix);
        if (group.length && composeClaims([...base, ...group])) base.push(...group);
        else breakerHeld.push(...group);
      }
      protectionRows.push(...base);
    }
  }
  const curveRows = extended ? all.filter(hasFuseCurveLabel) : [];
  const curveComplete =
    curveRows.length &&
    composeComponentStructure('circuit_protection', [...protectionRows, ...curveRows]);
  if (curveComplete) protectionRows.push(...curveRows);
  const testedRows = auxiliaryRows.find(
    ([target]) => target === 'tested_dc_protection_combinations',
  )![1];
  const testedGroups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of sourceContractV4 ? all : []) {
    const id = testedProtectionGroup(fact);
    if (id) testedGroups.set(id, [...(testedGroups.get(id) ?? []), fact]);
  }
  const testedHeld: QualifiedFactArtifact[] = [];
  const completeTests = [...testedGroups.values()]
    .filter((rows) => {
      if (composeComponentStructure('tested_dc_protection_combinations', rows)) return true;
      testedHeld.push(...rows);
      return false;
    })
    .flat();
  // One product-level structure cannot combine independently captured tests
  // until the review binds their document editions. Keep each claim available.
  if (new Set(completeTests.map((fact) => fact.source_capture.digest)).size === 1)
    testedRows.push(...completeTests);
  else testedHeld.push(...completeTests);
  const recommendationGroups = new Map<string, QualifiedFactArtifact[]>();
  if (sourceContractV10)
    for (const fact of all) {
      const owner = portRecommendationLabel.exec(labels(fact))?.[3]?.toLowerCase();
      if (owner)
        recommendationGroups.set(owner, [...(recommendationGroups.get(owner) ?? []), fact]);
    }
  const recommendations: QualifiedFactArtifact[] = [];
  const recommendationsHeld: QualifiedFactArtifact[] = [];
  for (const group of recommendationGroups.values()) {
    const sourceRows = [...ports, ...group].map((fact) => originalFacts.get(fact.id)!);
    const fits = composeComponentStructure(
      'ports',
      sourceRows,
      sourceContractV4,
      false,
      false,
      true,
    );
    (fits ? recommendations : recommendationsHeld).push(...group);
  }
  const sources: [
    (
      | Root
      | 'battery_discharge_service.timed'
      | 'power_paths.dc_conversion'
      | 'connection_points.constraints'
      | 'conductive_relationships.voltage'
      | 'ports.reverse_input_blocking'
      | 'ports.pv_input_limits'
      | 'ports.circuit_operating_envelopes'
      | 'ports.recommended_operating_current'
      | 'installation_requirements.thermal'
      | 'installation_requirements.thermal_output'
      | 'installation_requirements.mounting'
      | 'installation_requirements.kit'
      | 'installation_requirements.terminations'
      | 'installation_requirements.setting_contract'
      | 'circuit_protection.time_current'
      | 'circuit_protection.breaker_application'
      | 'circuit_protection.fuse_holder_assembly'
      | 'capabilities.generation'
      | 'capabilities.energy_storage'
      | 'physical_connection_model.parallel_dc'
      | 'physical_connector_associations.unresolved'
      | 'physical_connectors.unresolved'
      | 'unsupported_capabilities.conflicting'
      | 'conductive_relationships.current'
      | 'ac_equipment.operating_modes'
      | 'tested_dc_protection_combinations.publication'
    ),
    QualifiedFactArtifact[],
  ][] = [
    ['ports', [...ports, ...recommendations, ...inferredBatteryInterface]],
    [
      'capabilities',
      [
        ...pathRows,
        ...generationRows.filter((fact) => !generationHeld.includes(fact)),
        ...storageRows.filter((fact) => !storageHeld.includes(fact)),
        ...inferredBatteryInterface,
      ],
    ],
    ['capabilities.generation', generationHeld],
    ['capabilities.energy_storage', storageHeld],
    ['physical_connection_model.parallel_dc', parallelHeld],
    ['power_paths', [...pathRows, ...dcRows.filter((fact) => !incompleteDc.includes(fact))]],
    ['power_paths.dc_conversion', incompleteDc],
    ['battery_discharge_service', dischargeMembers],
    [
      'battery.chemistry',
      sourceContractV8 && all.some((fact) => readBatteryChemistry(fact) !== undefined)
        ? all.filter((fact) => batteryTypeLabel.test(labels(fact)))
        : [],
    ],
    [
      'battery.pure_axis_permissions',
      sourceContractV8 ? all.filter((fact) => pureAxisLabel.test(labels(fact))) : [],
    ],
    ['battery_discharge_service.timed', partialTimed],
    [
      'connection_points.constraints',
      [...constraints.held, ...(sourceContractV12 ? all.filter(competing) : [])],
    ],
    [
      'conductive_relationships.voltage',
      contactRatingHeld.filter((fact) => contactVoltageLabel.test(labels(fact))),
    ],
    [
      'conductive_relationships.current',
      contactRatingHeld.filter((fact) => contactCurrentLabel.test(labels(fact))),
    ],
    ['ports.reverse_input_blocking', reverseHeld.map(({ fact }) => fact)],
    ['ports.pv_input_limits', pvPhysicalPortHeld],
    ['ports.circuit_operating_envelopes', envelopeHeld],
    ['ports.recommended_operating_current', recommendationsHeld],
    ['installation_requirements.thermal', thermalComplete ? [] : thermalRows],
    ['installation_requirements.thermal_output', outputLimitsComplete ? [] : ambientOutputRows],
    ['installation_requirements.mounting', mountingComplete ? [] : mountingRows],
    ['installation_requirements.kit', kitComplete ? [] : kitRows],
    ['installation_requirements.terminations', terminationsComplete ? [] : terminationRows],
    ['installation_requirements.setting_contract', settingsComplete ? [] : advancedSettings],
    ['circuit_protection.time_current', curveComplete ? [] : curveRows],
    ['circuit_protection.breaker_application', breakerHeld],
    ['circuit_protection.fuse_holder_assembly', holderHeld],
    ['ac_equipment.operating_modes', acHeld],
    ['tested_dc_protection_combinations.publication', testedHeld],
    ...auxiliaryRows,
  ];
  const pointValues = composeComponentStructure(
    'connection_points',
    pointRows,
    sourceContractV4,
    false,
    false,
    false,
    false,
    sourceContractV12,
  ) as unknown as ComponentLibraryRecord['connection_points'];
  const contacts = composeContacts(
    contactRows,
  ) as unknown as ComponentLibraryRecord['conductive_relationships'];
  const rootFacts = (target: AuxiliaryRoot) => auxiliaryRows.find(([key]) => key === target)![1];
  const connectorRows = rootFacts('physical_connectors');
  const inventoryHeld = groupSourceConnectorRows(connectorRows, 'inventory')
    .filter((rows) => !composeComponentStructure('physical_connectors', rows))
    .flat();
  if (inventoryHeld.length) {
    connectorRows.splice(
      0,
      connectorRows.length,
      ...connectorRows.filter((row) => !inventoryHeld.includes(row)),
    );
    sources.push(['physical_connectors.unresolved', inventoryHeld]);
  }
  const connectors = composeComponentStructure(
    'physical_connectors',
    connectorRows,
  ) as unknown as ComponentLibraryRecord['physical_connectors'];
  const connectorAssociations = rootFacts('physical_connector_associations');
  const endpointIds = new Set(
    (
      composeComponentStructure(
        'interaction_endpoints',
        rootFacts('interaction_endpoints'),
      ) as unknown as ComponentLibraryRecord['interaction_endpoints']
    )?.map(({ id }) => id),
  );
  const missingAssociationOwner = (fact: QualifiedFactArtifact) => {
    const [association] =
      (composeComponentStructure('physical_connector_associations', [
        fact,
      ]) as unknown as ComponentLibraryRecord['physical_connector_associations']) ?? [];
    if (
      !association ||
      !connectors?.some(({ id }) => id === association.connector_id) ||
      rootFacts('physical_connectors').some(
        (connector) => connector.source_capture.digest !== fact.source_capture.digest,
      )
    )
      return true;
    const { id, kind } = association.target;
    if (kind === 'interaction_endpoint')
      return (
        !endpointIds.has(id) ||
        rootFacts('interaction_endpoints').some(
          (row) => row.source_capture.digest !== fact.source_capture.digest,
        )
      );
    if (kind === 'port')
      return (
        !portValues?.some((port) => port.id === id) ||
        ports.some((row) => row.source_capture.digest !== fact.source_capture.digest)
      );
    if (
      !pointValues?.some((point) => point.id === id) ||
      pointRows.some((row) => row.source_capture.digest !== fact.source_capture.digest)
    )
      return true;
    return (
      kind === 'terminal' &&
      !conductorRows.some(
        (row) =>
          conductorLabel.exec(labels(row))?.[1].toLowerCase() === id &&
          row.source_capture.digest === fact.source_capture.digest,
      )
    );
  };
  // A competing attachment cannot supply either owner. Isolate it without
  // dropping associations whose same-publication owner can be reconstructed.
  const associationHeld = groupSourceConnectorRows(connectorAssociations, 'attachment')
    .filter(
      (rows) =>
        rows.some(missingAssociationOwner) ||
        !composeComponentStructure('physical_connector_associations', rows),
    )
    .flat();
  connectorAssociations.splice(
    0,
    connectorAssociations.length,
    ...connectorAssociations.filter((fact) => !associationHeld.includes(fact)),
  );
  if (associationHeld.length)
    sources.push(['physical_connector_associations.unresolved', associationHeld]);
  if (conflictingFunctions.length)
    sources.push(['unsupported_capabilities.conflicting', conflictingFunctions]);
  return sources
    .filter(([, facts]) => facts.length)
    .map(([target, facts]) => {
      const sources = facts.map((fact) => originalFacts.get(fact.id)!);
      const dischargeContract = sourceContractV7 && target === 'battery_discharge_service';
      const pureAssemblyContract = sourceContractV8 && target === 'battery.pure_axis_permissions';
      const chemistryContract = sourceContractV8 && target === 'battery.chemistry';
      const recommendationContract = target === 'ports' && recommendations.length > 0;
      const batteryInterfaceContract =
        inferredBatteryInterface.length > 0 &&
        (target === 'ports' || target === 'capabilities') &&
        facts.every((fact) => inferredBatteryInterface.includes(fact));
      const compose = (partial = false) =>
        isComponentStructureTarget(target)
          ? composeComponentStructure(
              target,
              dischargeContract ||
                pureAssemblyContract ||
                chemistryContract ||
                recommendationContract
                ? sources
                : facts,
              sourceContractV4,
              dischargeContract,
              (sourceContractV8 && target === 'battery_discharge_service') ||
                pureAssemblyContract ||
                chemistryContract,
              (sourceContractV10 && dischargeContract) || recommendationContract,
              sourceContractV11,
              sourceContractV12,
              batteryInterfaceContract,
              partial,
            )
          : undefined;
      let proposed = compose();
      if (target === 'power_paths' || target === 'capabilities') {
        const accepts = (port: string, direction: 'input' | 'output', domain: 'ac' | 'dc') =>
          portValues?.some(
            (item) =>
              item.id === port &&
              item.domain === domain &&
              (item.direction === direction || item.direction === 'bidirectional'),
          );
        if (
          !pathRows.every((fact) => {
            const row = readPublishedPath(fact);
            return (
              row &&
              accepts(
                row.from_port,
                'input',
                (row.type === 'charging' && !row.dc_charging) || row.type === 'ac_transfer'
                  ? 'ac'
                  : 'dc',
              ) &&
              accepts(
                row.to_port,
                'output',
                row.type === 'inversion' || row.type === 'ac_transfer' ? 'ac' : 'dc',
              ) &&
              ports.every((port) => port.source_capture.digest === fact.source_capture.digest)
            );
          })
        )
          proposed = undefined;
      }
      // Keep the original revision and payload for complete compositions.
      // A partial record must still pass the very same subject, contact and
      // conflict checks. Never drop a supplied row to make the group fit.
      const partialConditions =
        independentConditions && target === 'conditional_engineering' && proposed === undefined;
      if (partialConditions) proposed = compose(true);
      if (target === 'battery_discharge_service' && proposed) {
        const service = proposed as { port_id: string };
        if (
          !portValues?.some(
            (port) =>
              port.domain === 'dc' && port.direction !== 'input' && port.id === service.port_id,
          ) ||
          ports.some((port) => port.source_capture.digest !== facts[0].source_capture.digest)
        )
          proposed = undefined;
      }
      if (
        target === 'connection_points' &&
        proposed &&
        (!pointValues?.every((point) =>
          point.port_id === undefined
            ? conductorRows.some(
                (fact) => conductorLabel.exec(labels(fact))?.[1].toLowerCase() === point.id,
              ) ||
              pointRows.some(
                (fact) => signalPointLabel.exec(labels(fact))?.[1].toLowerCase() === point.id,
              )
            : portValues?.some((port) => port.id === point.port_id),
        ) ||
          ports.some((fact) => fact.source_capture.digest !== facts[0].source_capture.digest))
      )
        proposed = undefined;
      if (target === 'preterminated_dc_cable' && proposed) {
        const cable = proposed as unknown as NonNullable<
          ComponentLibraryRecord['preterminated_dc_cable']
        >;
        if (
          !cable.end_point_ids.every((id) =>
            pointValues?.some(
              (point) =>
                point.id === id &&
                portValues?.some((port) => port.id === point.port_id && port.domain === 'dc'),
            ),
          ) ||
          (cable.field_end && !cable.end_point_ids.includes(cable.field_end.point_id)) ||
          [...ports, ...pointRows].some(
            (fact) => fact.source_capture.digest !== facts[0].source_capture.digest,
          )
        )
          proposed = undefined;
      }
      if (
        (target === 'protection' || target === 'circuit_protection') &&
        proposed &&
        !facts.every(isFuseHolderFact)
      ) {
        const isBreaker = facts.some(isBreakerTopology);
        const named = isBreaker
          ? composeBreakerTopology(facts.filter(isBreakerTopology), ownedBreaker)
          : projectFuseTopology(facts.filter(hasFuseTopologyLabel), ownedFuse);
        if (
          !named?.instances.every((instance) =>
            contacts?.some((row) => row.id === instance.target.id),
          ) ||
          contactRows.some((row) => row.source_capture.digest !== facts[0].source_capture.digest)
        )
          proposed = undefined;
        if (isBreaker && target === 'circuit_protection' && proposed) {
          const spec = proposed as unknown as NonNullable<
            ComponentLibraryRecord['circuit_protection']
          >;
          if (
            spec.kind !== 'breaker' ||
            !spec.applications.every((entry) =>
              portValues?.some(
                ({ id, domain }) => id === entry.breaker?.line_port_id && domain === entry.domain,
              ),
            )
          )
            proposed = undefined;
        }
      }
      if (
        target === 'conductive_relationships' &&
        proposed &&
        (!contacts?.every((contact) =>
          contact.participants.every((part) =>
            (part.kind === 'port' ? portValues : pointValues)?.some((item) => item.id === part.id),
          ),
        ) ||
          [...ports, ...pointRows].some(
            (fact) => fact.source_capture.digest !== facts[0].source_capture.digest,
          ))
      )
        proposed = undefined;
      if (target === 'conditional_engineering' && proposed && facts.every(isContactCarryFact)) {
        const carry = proposed as unknown as Extract<
          NonNullable<ComponentLibraryRecord['conditional_engineering']>,
          { kind: 'contact_carry' }
        >;
        const contact = contacts?.find(({ id }) => id === carry.relationship_id);
        if (
          !contact?.participants.every(
            ({ kind, id }) =>
              kind === 'connection_point' &&
              portValues?.some(
                (port) =>
                  port.domain === 'dc' &&
                  pointValues?.some((point) => point.id === id && point.port_id === port.id),
              ),
          ) ||
          [...contactRows, ...pointRows].some(
            ({ source_capture }) => source_capture.digest !== facts[0].source_capture.digest,
          )
        )
          proposed = undefined;
      }
      if (
        target === 'switching' &&
        proposed &&
        (!(proposed as { controlled_relationship_ids: string[] }).controlled_relationship_ids.every(
          (id) => contacts?.some((contact) => contact.id === id),
        ) ||
          contactRows.some((fact) => fact.source_capture.digest !== facts[0].source_capture.digest))
      )
        proposed = undefined;
      if (target === 'operating_exclusion_controls' && proposed) {
        const controls = proposed as unknown as NonNullable<
          ComponentLibraryRecord['operating_exclusion_controls']
        >;
        if (
          controls.some(
            (control) =>
              !control.captive_key &&
              (ports.some(
                (fact) => fact.source_capture.digest !== facts[0].source_capture.digest,
              ) ||
                control.states.some(({ enabled_outputs }) =>
                  enabled_outputs.some(
                    (id) =>
                      !portValues?.some((port) => port.id === id && port.direction !== 'input'),
                  ),
                )),
          )
        )
          proposed = undefined;
      }
      if (
        target === 'installation_requirements' &&
        proposed &&
        facts.some(isAdvancedInstallationSetting)
      ) {
        const installation =
          proposed as unknown as ComponentLibraryRecord['installation_requirements'];
        if (
          installation?.settings?.some(
            ({ electrical_binding }) =>
              electrical_binding?.kind === 'switch_configuration' &&
              !contacts?.some(({ id }) => id === electrical_binding.relationship_id),
          )
        )
          proposed = undefined;
      }
      if (
        target === 'integral_source_protection' &&
        proposed &&
        (!(proposed as { port_id: string; domain: 'ac' | 'dc' }[]).every((row) =>
          portValues?.some(
            (port) =>
              port.id === row.port_id && port.domain === row.domain && port.direction !== 'input',
          ),
        ) ||
          ports.some((fact) => fact.source_capture.digest !== facts[0].source_capture.digest))
      )
        proposed = undefined;
      if (
        target === 'ac_equipment' &&
        proposed &&
        (!Object.entries((proposed as { ports: Record<string, string> }).ports).every(
          ([role, id]) =>
            portValues?.some(
              (port) =>
                port.id === id &&
                port.domain === (role === 'dc' ? 'dc' : 'ac') &&
                (role === 'dc' ||
                  port.direction === acPortDirection(role) ||
                  port.direction === 'bidirectional'),
            ),
        ) ||
          !Object.values(
            (proposed as { mode_configurations?: Record<string, string> }).mode_configurations ??
              {},
          ).every((id) =>
            all.some(
              (fact) =>
                positionLabel.exec(labels(fact))?.[1].toLowerCase() === id &&
                fact.source_capture.digest === facts[0].source_capture.digest,
            ),
          ) ||
          ports.some((fact) => fact.source_capture.digest !== facts[0].source_capture.digest))
      )
        proposed = undefined;
      const reviewed = sources.some(
        (fact) => fact.human_source?.statement.mapping?.kind === 'component_structure',
      );
      const refs = sources.map((fact) =>
        artifactReference('qualified_fact', fact, fact.id, fact.schema_version),
      );
      const evidence = facts
        .flatMap((fact) => [
          fact.source_capture,
          fact.source_acquisition,
          fact.document_extraction,
          ...(fact.evidence ?? []).map((item) => item.source_reference),
        ])
        .filter((item) => item !== undefined);
      const item: Omit<SemanticProposal, 'id'> = {
        schema_version: PRODUCTION_SCHEMA_VERSION,
        artifact_kind: 'semantic_proposal',
        target,
        disposition: proposed === undefined ? 'unresolved' : 'mapped',
        ...(proposed !== undefined ? { proposed_value: proposed } : {}),
        provenance: {
          method: 'rule',
          rule_version:
            !reviewed &&
            facts.some((fact) => isSourceConnector(fact) || isSourceConnectorAssociation(fact))
              ? CONNECTOR_COMPOSITION_REVISION
              : !reviewed && facts.some((fact) => storageLabel.test(labels(fact)))
                ? STORAGE_COMPOSITION_REVISION
                : !reviewed && facts.some((fact) => generationLabel.test(labels(fact)))
                  ? GENERATION_COMPOSITION_REVISION
                  : !reviewed && facts.every(isFuseHolderFact)
                    ? FUSE_HOLDER_COMPOSITION_REVISION
                    : reviewed
                      ? REVIEWED_STRUCTURE_COMPOSITION_REVISION
                      : target.startsWith('tested_dc_protection_combinations')
                        ? TESTED_PROTECTION_COMPOSITION_REVISION
                        : target === 'operating_exclusion_controls'
                          ? EXCLUSION_CONTROL_COMPOSITION_REVISION
                          : facts.some(
                                (fact) => isBreakerApplication(fact) || isBreakerTopology(fact),
                              )
                            ? BREAKER_COMPOSITION_REVISION
                            : facts.some(
                                  (fact) =>
                                    acConnectionGroup(fact) ||
                                    splitPhaseObservationGroup(fact) ||
                                    acCoordinationGroup(fact) ||
                                    acDutyGroup(fact),
                                )
                              ? AC_CONNECTION_COMPOSITION_REVISION
                              : target === 'conditional_engineering'
                                ? partialConditions && proposed
                                  ? INDEPENDENT_CONDITIONAL_REVISION
                                  : facts.every(isContactCarryFact)
                                    ? CONTACT_CARRY_COMPOSITION_REVISION
                                    : BATTERY_BANK_COMPOSITION_REVISION
                                : target === 'physical_connection_model' ||
                                    (target.startsWith('ports') &&
                                      facts.some(
                                        (fact) =>
                                          pvPhysicalPortLabel.test(labels(fact)) ||
                                          dcPortDutyLabel.test(labels(fact)) ||
                                          circuitEnvelopeMember(fact),
                                      )) ||
                                    (target.startsWith('power_paths') &&
                                      facts.some(isSolarPathDuty)) ||
                                    (sourceContractV4 &&
                                      target === 'connection_points' &&
                                      facts.some(
                                        (fact) =>
                                          acTerminalRatingLabel.test(labels(fact)) ||
                                          conductorLabel.test(labels(fact)) ||
                                          signalPointLabel.test(labels(fact)),
                                      )) ||
                                    (sourceContractV4 &&
                                      target === 'ac_equipment' &&
                                      facts.some(
                                        (fact) =>
                                          extendedAcPortRole.test(
                                            acServiceLabel.exec(labels(fact))?.[1].toLowerCase() ??
                                              '',
                                          ) ||
                                          /^single-phase ac service\s*:\s*(?:shore|generator|inverter|off) configuration$/i.test(
                                            labels(fact),
                                          ),
                                      ))
                                  ? PHYSICAL_TERMINAL_COMPOSITION_REVISION
                                  : target === 'installation_requirements' &&
                                      sourceContractV4 &&
                                      facts.some(
                                        (fact) =>
                                          installationTerminationLabel.test(labels(fact)) ||
                                          isAdvancedInstallationSetting(fact) ||
                                          ambientOutputLabel.test(labels(fact)) ||
                                          (partLabel.test(labels(fact)) &&
                                            identifiedPart.test(
                                              String(fact.metadata.raw_value).trim(),
                                            )),
                                      )
                                    ? INSTALLATION_PART_IDENTITY_REVISION
                                    : facts.some(
                                          (fact) =>
                                            isKitObservation(fact) || isMountingObservation(fact),
                                        )
                                      ? INSTALLATION_LAYOUT_REVISION
                                      : facts.some(isAcOperationObservation)
                                        ? AC_OPERATION_COMPOSITION_REVISION
                                        : sourceBasis && facts.some(usesOrdinaryDcOperatingLabel)
                                          ? DC_OPERATING_COMPOSITION_REVISION
                                          : facts.some(
                                                (fact) =>
                                                  hasTerminalConstraintLabel(fact) ||
                                                  hasCableConstraintLabel(fact) ||
                                                  reversePortLabel.test(labels(fact)) ||
                                                  installationThermalLabel.test(labels(fact)) ||
                                                  hasFuseTopologyLabel(fact) ||
                                                  hasFuseApplicationLabel(fact) ||
                                                  hasFuseCurveLabel(fact),
                                              )
                                            ? COMPONENT_CONSTRAINTS_REVISION
                                            : COMPONENT_STRUCTURE_REVISION,
          ...(batteryInterfaceContract && proposed
            ? { rule_version: BATTERY_INTERFACE_COMPOSITION_REVISION }
            : sourceContractV12 &&
                target === 'installation_requirements' &&
                proposed &&
                (proposed as { thermal?: { rating_environment_basis?: string } }).thermal
                  ?.rating_environment_basis
              ? { rule_version: INSTALLATION_THERMAL_SCOPE_REVISION }
              : sourceContractV12 &&
                  target === 'conductive_relationships' &&
                  proposed &&
                  facts.some(
                    (fact) =>
                      contactLabel.test(labels(fact)) &&
                      contactGroup.test(String(fact.metadata.raw_value).trim()),
                  )
                ? { rule_version: CONDUCTIVE_GROUP_COMPOSITION_REVISION }
                : sourceContractV12 &&
                    (target === 'power_paths' || target === 'capabilities') &&
                    proposed &&
                    facts.some(isDcChargingPath)
                  ? { rule_version: DC_CHARGING_PATH_REVISION }
                  : sourceContractV12 &&
                      target === 'power_paths' &&
                      Array.isArray(proposed) &&
                      (
                        proposed as unknown as NonNullable<ComponentLibraryRecord['power_paths']>
                      ).some(
                        ({ dc_conversion }) =>
                          dc_conversion?.ambient_c ||
                          dc_conversion?.attribute_conditions ||
                          dc_conversion?.additional_conditions?.length,
                      )
                    ? { rule_version: DC_OPERATING_SCOPE_REVISION }
                    : sourceContractV12 &&
                        target === 'circuit_protection' &&
                        proposed &&
                        (
                          proposed as unknown as Extract<
                            NonNullable<ComponentLibraryRecord['circuit_protection']>,
                            {
                              kind: 'breaker' | 'fuse';
                            }
                          >
                        ).applications?.some(
                          ({ rating_environment_basis }) => rating_environment_basis,
                        )
                      ? { rule_version: PROTECTION_ENVIRONMENT_COMPOSITION_REVISION }
                      : sourceContractV12 &&
                          target.startsWith('connection_points') &&
                          facts.some(hasScopedTerminalConstraintLabel)
                        ? { rule_version: TERMINAL_ATTRIBUTE_SCOPE_REVISION }
                        : target === 'ac_equipment' && hasScopedAcCarry(proposed)
                          ? { rule_version: AC_CONTACT_SCOPE_REVISION }
                          : target === 'ac_equipment' &&
                              proposed &&
                              (proposed as Record<string, JsonValue>).rating_environment_basis
                            ? { rule_version: AC_RATING_ENVIRONMENT_REVISION }
                            : recommendationContract ||
                                target === 'ports.recommended_operating_current'
                              ? { rule_version: PORT_RECOMMENDATION_COMPOSITION_REVISION }
                              : chemistryContract
                                ? { rule_version: BATTERY_CHEMISTRY_COMPOSITION_REVISION }
                                : pureAssemblyContract
                                  ? { rule_version: PURE_BATTERY_ASSEMBLY_COMPOSITION_REVISION }
                                  : sourceContractV8 && target === 'battery_discharge_service'
                                    ? {
                                        rule_version: sourceContractV10
                                          ? PUBLISHED_DISCHARGE_CONDITIONS_REVISION
                                          : FITTED_DISCHARGE_COMPOSITION_REVISION,
                                      }
                                    : sourceContractV7 &&
                                        target.startsWith('battery_discharge_service') &&
                                        facts.some(
                                          (fact) =>
                                            recurringDischargeLabel.test(labels(fact)) ||
                                            readDischarge(fact, true)?.value ===
                                              'requires_observed_permission',
                                        )
                                      ? { rule_version: RECURRING_DISCHARGE_COMPOSITION_REVISION }
                                      : {}),
          rationale:
            proposed === undefined
              ? 'Incomplete or competing source members, publication scopes or referenced ports require review.'
              : 'Explicit same-publication product relationships compose into the existing component record.',
        },
        fact_refs: refs,
        evidence_refs: [
          ...new Map(evidence.map((ref) => [`${ref.kind}:${ref.digest}`, ref])).values(),
        ].sort((a, b) => a.digest.localeCompare(b.digest)),
        input_artifact_digests: [
          artifactDigest(input.reconciliation),
          ...refs.map((ref) => ref.digest),
        ].sort(),
      };
      return { ...item, id: `semantic-proposal.${artifactDigest(item).slice(7, 31)}` };
    });
}
