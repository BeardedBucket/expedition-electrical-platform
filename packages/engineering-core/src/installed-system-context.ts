import type { InstalledPowerTopology } from './installed-power-topology.js';
import { upstreamProtectionBasis } from './distribution-upstream-protection.js';
import { hasCurrentTimeCurrentPublications } from './protective-device-time-current.js';
import {
  assertEvaluationContext,
  immutableEngineeringSnapshot,
  canUseEngineeringPath,
  type EngineeringEvaluationContext,
} from './evaluation-authority.js';
import {
  trustedProjectInstallation,
  type ProjectPolicyAuthority,
} from './project-policy-authority.js';
import type { ComponentLibraryRecord, ComponentLogicalPort } from './component-library.js';
import { validateComponentLibraryRecord } from './component-library.js';
import { usesPhysicalDcFaultGeometry } from './dc-fault-contracts.js';
import { hasPublishedPvOperatingBasis } from './pv-operating-voltage-publication.js';
import { coincidentDcOperatingPoint } from './operating-point-contract.js';
import {
  applicableTerminalRating,
  terminalExpectedDomain,
  terminalRatingBasis,
} from './terminal-rating-applicability.js';
import type { TerminalRating } from './installed-circuit.js';
import { assertFittedRouteRealization } from './fitted-route-refinement.js';
import {
  currentFittedOperatingModel,
  installedFittedOperatingModel,
} from './fitted-operating-model.js';
import { validateReferenceSystem } from './reference-system.js';
import baselineRuleData from '../../../data/rules/installed-system-proof.json' with { type: 'json' };
import { assertPortableValue } from './portable-json.js';
import {
  functionalDecisionBasis,
  referencePowerDecisionBasis,
  separatePowerDecisionBasis,
} from './engineering-functions.js';
import {
  assertPassportSchema,
  passportDigest,
  serializePassportValue,
} from './passport-integrity.js';
import type {
  ExaminedProductEvidence,
  EngineeringPassport,
  PassportCalculation,
  PassportDecision,
  PassportRuleData,
  PassportStatus,
  WholeSystemEvaluationInput,
} from './engineering-passport-contracts.js';
import type {
  InstalledElectricalDomain,
  InstalledPowerBinding,
} from './installed-power-topology.js';

// Version owns interpretation and composition, not manufacturer revision. Bump
// alongside rule data whenever behavior changes; replay requires exact equality.
export const WHOLE_SYSTEM_EVALUATOR_REVISION = 'installed-system-proof/1.7.1';
const freezeRuleData = (value: unknown): void => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeRuleData);
    Object.freeze(value);
  }
};
freezeRuleData(baselineRuleData);
export const installedSystemRuleData: PassportRuleData = baselineRuleData;
export const INSTALLED_STORAGE_EVALUATOR_REVISION = 'installed-system-proof/1.8.0';
const storageRuleData = {
  ...baselineRuleData,
  version: '1.8.0',
  assumptions: [
    ...baselineRuleData.assumptions,
    'Installed storage assembly v1 owns the physical series and parallel graph, fitted protection and external bank terminal.',
  ],
};
freezeRuleData(storageRuleData);
const pvRuleData = {
  ...storageRuleData,
  version: '1.9.0',
  assumptions: [
    ...storageRuleData.assumptions,
    'An installed PV array binds exact two-pole strings to the selected controller and its qualified solar operating envelope.',
  ],
};
freezeRuleData(pvRuleData);
const INSTALLED_PV_EVALUATOR_REVISION = 'installed-system-proof/1.9.0';
const PV_EXACT_EVALUATOR_REVISION = 'installed-system-proof/1.10.0';
const pvExactRuleData = {
  ...pvRuleData,
  version: '1.10.0',
  assumptions: [
    ...pvRuleData.assumptions,
    'Exact PV string proof independently applies clearing and sustained reverse-current bounds and verifies the installed input and connector ratings.',
  ],
};
freezeRuleData(pvExactRuleData);
const acRuleData = {
  ...pvExactRuleData,
  version: '1.11.0',
  assumptions: [
    ...pvExactRuleData.assumptions,
    'Bounded single-phase circuit fitting, protected source coverage and static conductor configuration are independently evaluated at each exact point.',
  ],
};
freezeRuleData(acRuleData);
const exactAcRuleData = {
  ...acRuleData,
  version: '1.12.0',
  assumptions: [
    ...acRuleData.assumptions,
    'Each possible AC feed retains exact isolation, voltage, frequency and protective-function obligations. Elevated startup uses its separate fitted DC service envelope.',
  ],
};
freezeRuleData(exactAcRuleData);
const missionRuleData = {
  ...exactAcRuleData,
  version: '1.13.0',
  assumptions: [
    ...exactAcRuleData.assumptions,
    'Optional AC source and conversion inventory retains the independently fitted source and service obligations.',
    'Mission dispatch independently applies the selected bank member continuous discharge envelope and distinguishes unresolved availability from delivered power.',
  ],
};
freezeRuleData(missionRuleData);
const projectedMissionRuleData = {
  ...missionRuleData,
  version: '1.14.0',
  assumptions: [
    ...missionRuleData.assumptions,
    'Projected normal dispatch preserves the exact installed source contacts and fault exposures. Partial delivered power is a diagnostic bound unless load control is established.',
  ],
};
freezeRuleData(projectedMissionRuleData);
const expandedFitRuleData = {
  ...projectedMissionRuleData,
  version: '1.15.0',
  assumptions: [
    ...projectedMissionRuleData.assumptions,
    'Independent PV arrays own separate source domains, controller instances and input wiring.',
    'A single-pole pre-device branch lead uses its exact downstream negative conductor as the modeled fault return.',
    'Each parallel feeder leg is qualified for full circuit current and its independent fitted exposure. Counts do not increase ampacity.',
  ],
};
freezeRuleData(expandedFitRuleData);
const parallelConductorRuleData = {
  ...expandedFitRuleData,
  version: '1.16.0',
  assumptions: [
    ...expandedFitRuleData.assumptions,
    'Bounded resistance sharing requires qualified contacts and independently supported interruption after loss of a leg.',
    'A simultaneous fault envelope applies independently of normal sharing and of each source’s protection verdict.',
  ],
};
freezeRuleData(parallelConductorRuleData);
const fittedOperatingRuleData = {
  ...parallelConductorRuleData,
  version: '1.17.0',
  assumptions: [
    ...parallelConductorRuleData.assumptions,
    'Fitted operating losses use physical sending and receiving power. Scheduled service demand replaces running duty over its declared interval.',
  ],
};
freezeRuleData(fittedOperatingRuleData);
const completeFittedRuleData = {
  ...fittedOperatingRuleData,
  version: '1.18.0',
  assumptions: [
    ...fittedOperatingRuleData.assumptions,
    'Fitted operating qualification independently reconciles the complete installed operating inventory and applicable energy boundaries.',
  ],
};
freezeRuleData(completeFittedRuleData);
const automaticFaultRuleData = {
  ...completeFittedRuleData,
  version: '1.19.0',
  assumptions: [
    ...completeFittedRuleData.assumptions,
    'Automatic DC fault premises use independently established source response and complete fitted outgoing and return paths. Interruption, clearing and withstand remain separately qualified.',
  ],
};
freezeRuleData(automaticFaultRuleData);
const physicalFaultRuleData = {
  ...automaticFaultRuleData,
  version: '1.20.0',
  assumptions: [
    ...automaticFaultRuleData.assumptions,
    'Fault sites bind exact positive connections to independently supported negative connections. Physical return and component duties retain coincident interruption-state evidence.',
  ],
};
freezeRuleData(physicalFaultRuleData);
const broaderAcRuleData = {
  ...physicalFaultRuleData,
  version: '1.21.0',
  assumptions: [
    ...physicalFaultRuleData.assumptions,
    'Split-phase and synchronous assist are independently checked on the installed conductor, equipment and source boundaries using explicit AC fault evidence.',
  ],
};
freezeRuleData(broaderAcRuleData);
const exactBroaderAcRuleData = {
  ...broaderAcRuleData,
  version: '1.22.0',
  assumptions: [
    ...broaderAcRuleData.assumptions,
    'Exact split-phase operating pairs and synchronous-assist voltage, current and fault boundaries must have independently applicable evidence.',
  ],
};
freezeRuleData(exactBroaderAcRuleData);
const automaticAcFaultRuleData = {
  ...exactBroaderAcRuleData,
  version: '1.23.0',
  assumptions: [
    ...exactBroaderAcRuleData.assumptions,
    'Automatic AC qualification resolves the exact installed source, fault site, return route and protection for each physical state.',
  ],
};
freezeRuleData(automaticAcFaultRuleData);
const completeAcFaultRuleData = {
  ...automaticAcFaultRuleData,
  version: '1.24.0',
  assumptions: [
    ...automaticAcFaultRuleData.assumptions,
    'Every required AC fault location has a disposition. Explicit studies and synchronized isolation own their exact applicable electrical envelopes.',
  ],
};
freezeRuleData(completeAcFaultRuleData);
const practicalAcRuleData = {
  ...completeAcFaultRuleData,
  version: '1.25.0',
  assumptions: [
    ...completeAcFaultRuleData.assumptions,
    'Split-phase charging uses its exact installed operating pair. Coincident line, neutral and aggregate duties are independently reconciled on fitted paths.',
  ],
};
freezeRuleData(practicalAcRuleData);
const completedPracticalAcRuleData = {
  ...practicalAcRuleData,
  version: '1.26.0',
  assumptions: [
    ...practicalAcRuleData.assumptions,
    'Parallel source fault duties, scheduled timed capabilities and automatic transfer depend on exact fitted evidence.',
  ],
};
freezeRuleData(completedPracticalAcRuleData);
const usesCompletedPracticalAcProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.ac_system?.version === 'installed-ac-system.v9';
const usesPracticalAcProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.ac_system?.version === 'installed-ac-system.v8' ||
  usesCompletedPracticalAcProof(input);
const usesCompleteAcFaultProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.ac_system?.version === 'installed-ac-system.v7';
const usesAutomaticAcFaultProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.ac_system?.version === 'installed-ac-system.v6';
const usesExactBroaderAcProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.ac_system?.version === 'installed-ac-system.v5';
const usesBroaderAcProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.ac_system?.version === 'installed-ac-system.v4';
const usesPhysicalFaultSites = (input: WholeSystemEvaluationInput) =>
  usesPhysicalDcFaultGeometry(input.architecture.power_topology.automatic_dc_faults?.basis);
const hasInstalledAmpacityCorrection = (topology: InstalledPowerTopology) => {
  const corrected = (leg: import('./installed-circuit.js').ConductorLeg | undefined) =>
    leg?.thermal?.ampacity_correction !== undefined;
  const runCorrected = (run: import('./installed-circuit.js').FittedConductorRun) =>
    corrected(run.outgoing) ||
    corrected(run.return_leg) ||
    run.parallel_feeder?.additional_legs.some(({ leg }) => corrected(leg));
  return (
    topology.fitted_conductors?.some(runCorrected) ||
    topology.installed_circuits?.some(({ runs }) => runs.some(runCorrected)) ||
    topology.ac_system?.leads.some(({ leg }) => corrected(leg)) ||
    topology.storage_assembly?.strings.some(({ wires }) =>
      wires.some(({ leg }) => corrected(leg)),
    ) ||
    topology.pv_array?.strings.some(({ wires }) => wires.some(({ leg }) => corrected(leg))) ||
    topology.pv_arrays?.some(({ strings }) =>
      strings.some(({ wires }) => wires.some(({ leg }) => corrected(leg))),
    )
  );
};
const usesReconciledProtectionProof = (
  input: WholeSystemEvaluationInput,
  records: Iterable<ComponentLibraryRecord>,
) => {
  const topology = input.architecture.power_topology;
  return (
    topology.automatic_dc_faults?.basis.version === 'automatic-dc-fault-basis.v4' ||
    topology.ac_system?.requirements.protection_selectivity?.version ===
      'ac-protection-selectivity.v2' ||
    input.requirements.standards_plan?.version === 'electrical-standards-plan.v2' ||
    hasInstalledAmpacityCorrection(topology) ||
    hasCurrentTimeCurrentPublications(records)
  );
};
const usesIntegratedProtectionProof = (input: WholeSystemEvaluationInput) => {
  const topology = input.architecture.power_topology;
  return (
    input.requirements.standards_plan?.registry_version === 'expedition-2026-12-09.v2' ||
    topology.automatic_dc_faults?.basis.version === 'automatic-dc-fault-basis.v3' ||
    topology.ac_system?.requirements.protection_selectivity !== undefined ||
    topology.ac_system?.requirements.fixed_protection !== undefined ||
    !!topology.installed_circuits?.some((circuit) => circuit.protection_design !== undefined)
  );
};
const usesAutomaticFaultProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.automatic_dc_faults !== undefined;
const usesCompleteFittedProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.dc_dispatch?.version === 'installed-dc-dispatch.v5';
const usesFittedOperatingProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.dc_dispatch?.version === 'installed-dc-dispatch.v4' ||
  input.architecture.power_topology.ac_system?.fitted_operating !== undefined;
const usesParallelConductorProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.fitted_conductors?.some(
    ({ parallel_feeder, fault_exposure }) =>
      fault_exposure?.scope === 'concurrent_feeds' ||
      parallel_feeder?.sharing_basis === 'bounded_resistance_sharing',
  );
const usesExpandedFitProof = (input: WholeSystemEvaluationInput) =>
  input.architecture.power_topology.pv_arrays !== undefined ||
  input.architecture.power_topology.fitted_conductors?.some(
    (run) => run.fault_return_wire_edge_id !== undefined || run.parallel_feeder !== undefined,
  );
const historicalInstalledProofRevision = (input: WholeSystemEvaluationInput) =>
  usesPracticalAcProof(input)
    ? usesCompletedPracticalAcProof(input)
      ? 'installed-system-proof/1.26.0'
      : 'installed-system-proof/1.25.0'
    : usesCompleteAcFaultProof(input)
      ? 'installed-system-proof/1.24.0'
      : usesAutomaticAcFaultProof(input)
        ? 'installed-system-proof/1.23.0'
        : usesExactBroaderAcProof(input)
          ? 'installed-system-proof/1.22.0'
          : usesBroaderAcProof(input)
            ? 'installed-system-proof/1.21.0'
            : usesPhysicalFaultSites(input)
              ? 'installed-system-proof/1.20.0'
              : usesAutomaticFaultProof(input)
                ? 'installed-system-proof/1.19.0'
                : usesCompleteFittedProof(input)
                  ? 'installed-system-proof/1.18.0'
                  : usesFittedOperatingProof(input)
                    ? 'installed-system-proof/1.17.0'
                    : usesParallelConductorProof(input)
                      ? 'installed-system-proof/1.16.0'
                      : usesExpandedFitProof(input)
                        ? 'installed-system-proof/1.15.0'
                        : input.architecture.power_topology.dc_dispatch?.version ===
                            'installed-dc-dispatch.v3'
                          ? 'installed-system-proof/1.14.0'
                          : input.architecture.power_topology.ac_system?.version ===
                                'installed-ac-system.v3' ||
                              input.architecture.power_topology.dc_dispatch?.version ===
                                'installed-dc-dispatch.v2'
                            ? 'installed-system-proof/1.13.0'
                            : input.architecture.power_topology.ac_system?.version ===
                                'installed-ac-system.v2'
                              ? 'installed-system-proof/1.12.0'
                              : input.architecture.power_topology.ac_system
                                ? 'installed-system-proof/1.11.0'
                                : input.architecture.power_topology.pv_array?.version ===
                                    'installed-pv-array.v2'
                                  ? PV_EXACT_EVALUATOR_REVISION
                                  : input.architecture.power_topology.pv_array
                                    ? INSTALLED_PV_EVALUATOR_REVISION
                                    : input.architecture.power_topology.storage_assembly ||
                                        input.architecture.power_topology
                                          .directional_dc_conversion ||
                                        input.architecture.power_topology.dc_dispatch ||
                                        input.architecture.power_topology.shared_dc_cables
                                      ? INSTALLED_STORAGE_EVALUATOR_REVISION
                                      : WHOLE_SYSTEM_EVALUATOR_REVISION;
const historicalInstalledProofRuleData = (input: WholeSystemEvaluationInput) =>
  usesPracticalAcProof(input)
    ? usesCompletedPracticalAcProof(input)
      ? completedPracticalAcRuleData
      : practicalAcRuleData
    : usesCompleteAcFaultProof(input)
      ? completeAcFaultRuleData
      : usesAutomaticAcFaultProof(input)
        ? automaticAcFaultRuleData
        : usesExactBroaderAcProof(input)
          ? exactBroaderAcRuleData
          : usesBroaderAcProof(input)
            ? broaderAcRuleData
            : usesPhysicalFaultSites(input)
              ? physicalFaultRuleData
              : usesAutomaticFaultProof(input)
                ? automaticFaultRuleData
                : usesCompleteFittedProof(input)
                  ? completeFittedRuleData
                  : usesFittedOperatingProof(input)
                    ? fittedOperatingRuleData
                    : usesParallelConductorProof(input)
                      ? parallelConductorRuleData
                      : usesExpandedFitProof(input)
                        ? expandedFitRuleData
                        : input.architecture.power_topology.dc_dispatch?.version ===
                            'installed-dc-dispatch.v3'
                          ? projectedMissionRuleData
                          : input.architecture.power_topology.ac_system?.version ===
                                'installed-ac-system.v3' ||
                              input.architecture.power_topology.dc_dispatch?.version ===
                                'installed-dc-dispatch.v2'
                            ? missionRuleData
                            : input.architecture.power_topology.ac_system?.version ===
                                'installed-ac-system.v2'
                              ? exactAcRuleData
                              : input.architecture.power_topology.ac_system
                                ? acRuleData
                                : input.architecture.power_topology.pv_array?.version ===
                                    'installed-pv-array.v2'
                                  ? pvExactRuleData
                                  : input.architecture.power_topology.pv_array
                                    ? pvRuleData
                                    : historicalInstalledProofRevision(input) ===
                                        INSTALLED_STORAGE_EVALUATOR_REVISION
                                      ? storageRuleData
                                      : installedSystemRuleData;

const usesExpandedProtectionProof = (input: WholeSystemEvaluationInput) => {
  const topology = input.architecture.power_topology;
  return (
    topology.installed_circuits?.some(
      (circuit) => circuit.sizing?.feeder || circuit.tested_protection_combination,
    ) ||
    topology.ac_system?.requirements.standards_circuits !== undefined ||
    topology.ac_system?.requirements.protection_selectivity?.version ===
      'ac-protection-selectivity.v3'
  );
};

function usesPublishedPvBasis(
  input: WholeSystemEvaluationInput,
  records: readonly ComponentLibraryRecord[],
) {
  const { installation, power_topology: topology } = input.architecture;
  const arrays = topology.pv_arrays ?? (topology.pv_array ? [topology.pv_array] : []);
  if (!arrays.length) return false;
  const controllers = new Set(arrays.map((array) => array.controller_instance_id));
  const componentIds = new Set(
    installation.component_instances
      ?.filter((instance) => controllers.has(instance.id))
      .map((instance) => instance.component_id),
  );
  return records.some(
    (record) => componentIds.has(record.id) && hasPublishedPvOperatingBasis(record),
  );
}

function usesIndependentInterfaces(input: WholeSystemEvaluationInput) {
  return (
    input.requirements.functional_engineering?.battery_interface_basis ===
      'battery-interface-voltage.v1' ||
    input.architecture.power_topology.published_domain_basis === 'logical-domain-evidence.v1'
  );
}

export function installedProofRevision(
  input: WholeSystemEvaluationInput,
  records: Iterable<ComponentLibraryRecord>,
) {
  // Callers use Map.values(). Revision selection and the fallback protection
  // rule must both see the complete record set.
  const snapshot = Array.from(records);
  if (usesActiveInterfaceProof(input)) return 'installed-system-proof/1.44.0';
  if (usesIndependentInterfaces(input)) return 'installed-system-proof/1.43.0';
  if (input.requirements.functional_engineering?.decision_basis === referencePowerDecisionBasis)
    return 'installed-system-proof/1.42.0';
  if (input.requirements.functional_engineering?.decision_basis === separatePowerDecisionBasis)
    return 'installed-system-proof/1.41.0';
  if (input.requirements.functional_engineering?.decision_basis === functionalDecisionBasis)
    return 'installed-system-proof/1.40.0';
  if (input.architecture.power_topology.terminal_rating_basis === terminalRatingBasis)
    return 'installed-system-proof/1.39.0';
  if (
    input.requirements.functional_engineering?.rating_applicability ||
    input.architecture.power_topology.directional_rating_basis ||
    input.architecture.power_topology.consumption_rating_basis ||
    usesSourceAcRatingEnvironment(input, snapshot)
  )
    return 'installed-system-proof/1.38.0';
  if (input.architecture.power_topology.upstream_protection_basis === upstreamProtectionBasis)
    return 'installed-system-proof/1.37.0';
  if (input.requirements.operating_point?.version === coincidentDcOperatingPoint)
    return 'installed-system-proof/1.36.0';
  if (input.requirements.battery_banks.some(({ port_voltage_basis }) => port_voltage_basis))
    return 'installed-system-proof/1.35.0';
  if (usesPublishedPvBasis(input, snapshot)) return 'installed-system-proof/1.34.0';
  const model = installedFittedOperatingModel(input.architecture.power_topology);
  if (model === currentFittedOperatingModel) return 'installed-system-proof/1.33.0';
  if (model === 'fitted-operating-model.v2') return 'installed-system-proof/1.32.0';
  return input.architecture.power_topology.proposed_installation
    ? input.architecture.power_topology.proposed_installation.version === 'proposed-installation.v2'
      ? 'installed-system-proof/1.31.0'
      : 'installed-system-proof/1.30.0'
    : usesExpandedProtectionProof(input)
      ? 'installed-system-proof/1.29.0'
      : usesReconciledProtectionProof(input, snapshot)
        ? 'installed-system-proof/1.28.0'
        : usesIntegratedProtectionProof(input)
          ? 'installed-system-proof/1.27.0'
          : historicalInstalledProofRevision(input);
}

export function installedProofRuleData(
  input: WholeSystemEvaluationInput,
  records: Iterable<ComponentLibraryRecord>,
) {
  const snapshot = Array.from(records);
  const established = fittedInstalledProofRuleData(input, snapshot);
  const productRules = usesPublishedPvBasis(input, snapshot)
    ? {
        ...established,
        version: '1.34.0',
        assumptions: [
          ...('assumptions' in established ? established.assumptions : []),
          'A PV operating maximum requires the exact applicable publication row and current canonical verification on its controller.',
        ],
      }
    : established;
  const batteryRules = input.requirements.battery_banks.some(
    ({ port_voltage_basis }) => port_voltage_basis,
  )
    ? {
        ...productRules,
        version: '1.35.0',
        assumptions: [
          ...('assumptions' in productRules ? productRules.assumptions : []),
          'The logical pure-series bank port projects the applicable verified member voltage through the fitted series count. Physical terminals and discharge service keep their original scope.',
        ],
      }
    : productRules;
  const pointRules =
    input.requirements.operating_point?.version === coincidentDcOperatingPoint
      ? {
          ...batteryRules,
          version: '1.36.0',
          assumptions: [
            ...('assumptions' in batteryRules ? batteryRules.assumptions : []),
            'At one explicit coincident DC point, shared converter demand applies to both exact ports with the same loss accounting as the individual routes.',
          ],
        }
      : batteryRules;
  const protectionRules =
    input.architecture.power_topology.upstream_protection_basis === upstreamProtectionBasis
      ? {
          ...pointRules,
          version: '1.37.0',
          assumptions: [
            ...('assumptions' in pointRules ? pointRules.assumptions : []),
            'Distribution feeder protection compares the exact upstream protector nameplate with the fitted panel input’s applicable published ceiling. Independent fault and normal-duty checks remain required.',
          ],
        }
      : pointRules;
  const applicableRules =
    input.requirements.functional_engineering?.rating_applicability ||
    input.architecture.power_topology.directional_rating_basis ||
    input.architecture.power_topology.consumption_rating_basis ||
    usesSourceAcRatingEnvironment(input, snapshot)
      ? {
          ...protectionRules,
          version: '1.38.0',
          assumptions: [
            ...('assumptions' in protectionRules ? protectionRules.assumptions : []),
            'Source-qualified functional and directed DC decisions retain rating applicability and independent hard restrictions on the exact fitted operating point.',
          ],
        }
      : protectionRules;
  const terminalRules =
    input.architecture.power_topology.terminal_rating_basis === terminalRatingBasis
      ? {
          ...applicableRules,
          version: '1.39.0',
          assumptions: [
            ...('assumptions' in applicableRules ? applicableRules.assumptions : []),
            'Terminal assertions apply at the fitted point within their verified individual and shared conditions. Missing or out-of-scope duty supplies no rating credit.',
          ],
        }
      : applicableRules;
  const referencePower =
    input.requirements.functional_engineering?.decision_basis === referencePowerDecisionBasis;
  const separatePower =
    referencePower ||
    input.requirements.functional_engineering?.decision_basis === separatePowerDecisionBasis;
  const inherited =
    separatePower ||
    input.requirements.functional_engineering?.decision_basis === functionalDecisionBasis
      ? {
          ...terminalRules,
          version: referencePower ? '1.42.0' : separatePower ? '1.41.0' : '1.40.0',
          assumptions: [
            ...('assumptions' in terminalRules ? terminalRules.assumptions : []),
            'Declared tracker membership and selected operating roles retain exact obligations when individual comparison premises are missing.',
            ...(referencePower
              ? [
                  'A complete series MPP on a single solar charging path is a reference power budget only. Tracker, cold, current and fitted conditions remain independent.',
                ]
              : []),
            ...(separatePower
              ? [
                  'Delivered DC conversion demand requires a loss premise independently of the voltage needed to derive input current.',
                ]
              : []),
          ],
        }
      : terminalRules;
  const interfaces = usesIndependentInterfaces(input)
    ? {
        ...inherited,
        version: '1.43.0',
        assumptions: [
          ...('assumptions' in inherited ? inherited.assumptions : []),
          'Nominal battery and switch voltage and published protection domain are independent of regulation, carry, fault interruption and fitted connections.',
        ],
      }
    : inherited;
  return usesActiveInterfaceProof(input)
    ? {
        ...interfaces,
        version: '1.44.0',
        assumptions: [
          ...('assumptions' in interfaces ? interfaces.assumptions : []),
          ...(input.requirements.functional_engineering?.battery_point_basis
            ? [
                'One native battery with one bidirectional DC interface needs only the declared active-side voltage. Competing voltages remain adverse.',
              ]
            : []),
          ...(input.requirements.functional_engineering?.solar_path_basis
            ? [
                'A separately sourced single solar input, battery output and selected path can establish a reference comparison independently of tracker ownership.',
              ]
            : []),
        ],
      }
    : interfaces;
}

function usesActiveInterfaceProof(input: WholeSystemEvaluationInput) {
  const functional = input.requirements.functional_engineering;
  return !!(functional?.battery_point_basis || functional?.solar_path_basis);
}

function usesSourceAcRatingEnvironment(
  input: WholeSystemEvaluationInput,
  records: readonly ComponentLibraryRecord[],
) {
  const equipment = input.architecture.power_topology.ac_system?.equipment;
  return equipment?.some(({ component_id }) =>
    records.some(
      (record) =>
        record.id === component_id &&
        record.ac_equipment?.rating_environment_basis === 'published-ac-service-environment.v1',
    ),
  );
}

function fittedInstalledProofRuleData(
  input: WholeSystemEvaluationInput,
  records: Iterable<ComponentLibraryRecord>,
) {
  const rules = establishedInstalledProofRuleData(input, records);
  const model = installedFittedOperatingModel(input.architecture.power_topology);
  if (!model) return rules;
  const current = model === currentFittedOperatingModel;
  return {
    ...rules,
    version: current ? '1.33.0' : '1.32.0',
    assumptions: [
      ...('assumptions' in rules ? rules.assumptions : []),
      'Fitted single-phase assist reconstructs receiving voltage using current capped at the physical bypass.',
      'Storage discharge respects the exact member logical port current ceiling as well as its service and sharing limits.',
      ...(current
        ? [
            'Current fitted AC and DC proofs use one operating interpretation. Unsupported parallel return ownership cannot establish fitted operating qualification.',
          ]
        : []),
    ],
  };
}

function establishedInstalledProofRuleData(
  input: WholeSystemEvaluationInput,
  records: Iterable<ComponentLibraryRecord>,
) {
  const legacy = historicalInstalledProofRuleData(input);
  const reconciled = usesReconciledProtectionProof(input, records);
  const feeder = input.architecture.power_topology.installed_circuits?.some(
    (circuit) => circuit.sizing?.feeder,
  );
  const expanded = usesExpandedProtectionProof(input);
  const practical = input.architecture.power_topology.proposed_installation;
  if (!practical && !expanded && !reconciled && !usesIntegratedProtectionProof(input))
    return legacy;
  return {
    ...legacy,
    version: practical
      ? practical.version === 'proposed-installation.v2'
        ? '1.31.0'
        : '1.30.0'
      : expanded
        ? '1.29.0'
        : reconciled
          ? '1.28.0'
          : '1.27.0',
    assumptions: [
      ...('assumptions' in legacy ? legacy.assumptions : []),
      ...(practical
        ? [
            'Proposed installation findings and actual commissioning evidence have independent scope. Settings affecting electrical duty must bind the exact electrical premise.',
          ]
        : []),
      ...(practical?.version === 'proposed-installation.v2'
        ? [
            'Outstanding purchase obligations, source-owned configuration and exact stable inspection scope are independently evaluated.',
          ]
        : []),
      'Declared project protection requirements and advisory margins have separate authority and qualification.',
      'A wider exact DC protector study constrains clearing and interruption. Its aggregate current leaves per-part exposure unresolved until that duty is established.',
      ...(feeder
        ? [
            'Protected radial feeder sizing reconstructs all connected load routes and exact installed operating envelopes.',
          ]
        : []),
      ...(reconciled
        ? [
            'An exact conflicting DC envelope can increase the upper interruption duty while clearing and physical distribution remain unresolved.',
            'Required AC selectivity accounts for fitted fault paths independently of whether timing comparisons were available.',
            'Continuous ampacity corrections require matching installed conditions and leave fault withstand independent.',
          ]
        : []),
    ],
  };
}

export { statusOf, dcKind } from './nominal-domain-semantics.js';
export const severityOf = (status: PassportStatus) =>
  status === 'blocked'
    ? ('FAIL' as const)
    : status === 'unresolved'
      ? ('CONDITIONAL' as const)
      : ('PASS' as const);
export const includesValue = (rating: unknown, value: number): boolean | undefined => {
  if (typeof rating === 'number') return rating === value;
  if (
    rating &&
    typeof rating === 'object' &&
    'min' in rating &&
    'max' in rating &&
    typeof rating.min === 'number' &&
    typeof rating.max === 'number'
  )
    return value >= rating.min && value <= rating.max;
  return undefined;
};
export const maximum = (rating: unknown): number | undefined => {
  if (typeof rating === 'number') return rating;
  if (rating && typeof rating === 'object' && 'max' in rating && typeof rating.max === 'number')
    return rating.max;
  return undefined;
};
export const unique = <T extends { readonly id: string }>(
  values: readonly T[],
  label: string,
): Map<string, T> => {
  const entries = new Map<string, T>();
  for (const value of values) {
    if (entries.has(value.id)) throw new TypeError(`Duplicate ${label} ID '${value.id}'.`);
    entries.set(value.id, value);
  }
  return entries;
};

/** Per-evaluation ownership of validated snapshots, evidence and trace. No shared mutable evaluation state. */
export const createInstalledSystemContext = (
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  evaluationContext?: EngineeringEvaluationContext,
  projectPolicyAuthority?: ProjectPolicyAuthority,
) => {
  assertEvaluationContext(evaluationContext, catalog, input.evaluation_provenance);
  assertPassportSchema(input, 'input');
  // Snapshot ownership: outputs retain independent JSON copies so later caller
  // mutation cannot rewrite evidence or alter an already evaluated passport.
  const request = JSON.parse(serializePassportValue(input)) as WholeSystemEvaluationInput;
  if (evaluationContext)
    (request as { evaluation_provenance: unknown }).evaluation_provenance =
      evaluationContext.provenance;
  if (request.requirements.operating_point && request.requirements.functional_engineering)
    request.requirements.functional_engineering.operating_point = 'electrical-operating-point.v1';
  const topology = request.architecture.power_topology;
  const installation = request.architecture.installation;
  const instances = unique(installation.component_instances ?? [], 'instance');
  const catalogById = unique(catalog, 'catalog component');
  const components = new Map<string, ComponentLibraryRecord>();
  for (const instance of instances.values()) {
    // The catalog index binds every instance of one component to the exact same record.
    if (components.has(instance.component_id)) continue;
    const record = catalogById.get(instance.component_id);
    if (!record) throw new TypeError(`Missing referenced component '${instance.component_id}'.`);
    assertPortableValue(record);
    const validation = validateComponentLibraryRecord(record);
    if (!validation.ok)
      throw new TypeError(`Invalid component '${record.id}': ${validation.errors.join('; ')}`);
    components.set(record.id, immutableEngineeringSnapshot(record));
  }
  const ruleData = installedProofRuleData(request, components.values());
  const validation = validateReferenceSystem(installation, {
    components: [...components.values()],
  });
  if (validation.status === 'invalid')
    throw new TypeError(`Invalid installation: ${validation.errors.join('; ')}`);
  const domains = unique(topology.domains, 'domain');
  const bindings = unique(topology.bindings, 'binding');
  const edges = unique(topology.edges, 'edge');
  const conversionPoints = unique(
    (topology.directional_dc_conversion ?? []).map((point) => ({ ...point, id: point.edge_id })),
    'directional DC operating point',
  );
  if (conversionPoints.size && !request.requirements.operating_point)
    throw TypeError('Directional DC operation requires the exact installed operating point.');
  for (const id of conversionPoints.keys())
    if (edges.get(id)?.kind !== 'power_path')
      throw TypeError('Directional DC operating point requires its exact path edge.');
  for (const point of conversionPoints.values()) {
    if (!point.external_source_domain_id) continue;
    const edge = edges.get(point.edge_id)!;
    if (edge.kind !== 'power_path') continue;
    const reverse = [...conversionPoints.values()].find((other) => {
      const opposite = edges.get(other.edge_id);
      return (
        other.mode !== point.mode &&
        other.external_source_domain_id === point.external_source_domain_id &&
        other.assumption_id === point.assumption_id &&
        opposite?.kind === 'power_path' &&
        opposite.instance_id === edge.instance_id &&
        opposite.from === edge.to &&
        opposite.to === edge.from
      );
    });
    const remote = point.mode === 'charge' ? edge.from : edge.to;
    if (
      !reverse ||
      (reverse.enabled && point.enabled) ||
      bindings.get(remote)?.domain_id !== point.external_source_domain_id
    )
      throw TypeError(
        'Reversible DC operation requires reciprocal exact paths and mutually exclusive modes.',
      );
  }
  const shared = unique(topology.shared_dc_cables ?? [], 'shared DC cable');
  const runs = [
    ...(topology.fitted_conductors ?? []),
    ...(topology.installed_circuits ?? []).flatMap((circuit) => circuit.runs),
  ];
  const seen = new Set<string>();
  const terms = (rows: readonly import('./installed-circuit.js').Termination[] | undefined) =>
    [...(rows ?? [])].map((row) => serializePassportValue(row)).sort();
  for (const group of shared.values()) {
    const [a, b] = group.wire_edge_ids.map((id) => edges.get(id));
    if (
      group.wire_edge_ids.length !== 2 ||
      a?.kind !== 'wire' ||
      b?.kind !== 'wire' ||
      a.id === b.id ||
      a.from !== b.to ||
      a.to !== b.from ||
      seen.has(a.id) ||
      seen.has(b.id)
    )
      throw TypeError('A shared DC cable must own two exact reciprocal wire views once.');
    const [first, second] = [a, b].map((edge) =>
      runs.filter((row) => row.wire_edge_id === edge.id),
    );
    const forward = first?.[0],
      reverse = second?.[0];
    const physical = (run: NonNullable<typeof forward>) => {
      const { outgoing, return_leg, terminations, return_terminations, return_basis_id } = run;
      return serializePassportValue([
        outgoing,
        return_leg ?? null,
        terms(terminations),
        terms(return_terminations),
        return_basis_id ?? null,
        [...(run.return_endpoints ?? [])].sort(),
        ...(run.fault_exposure ? [run.fault_exposure] : []),
        ...(run.parallel_feeder &&
        (run.fault_exposure || run.parallel_feeder.sharing_basis === 'bounded_resistance_sharing')
          ? [
              {
                ...run.parallel_feeder,
                additional_legs: run.parallel_feeder.additional_legs
                  .map((leg) => ({
                    ...leg,
                    terminations: terms(leg.terminations),
                  }))
                  .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
              },
            ]
          : []),
      ]);
    };
    if (
      first?.length !== 1 ||
      second?.length !== 1 ||
      !forward ||
      !reverse ||
      physical(forward) !== physical(reverse)
    )
      throw TypeError(
        'Reciprocal directions require the same conductors, terminations and fitted return endpoints.',
      );
    seen.add(a.id);
    seen.add(b.id);
  }
  const assumptions = unique(request.assumptions, 'assumption');
  const projectDemands = unique(request.requirements.project_demands ?? [], 'project demand');
  const point = request.requirements.operating_point;
  if (point) {
    if (
      serializePassportValue([...point.coincident_load_ids].sort()) !==
        serializePassportValue([...projectDemands.keys()].sort()) ||
      [...projectDemands.values()].some((d) => d.schedule !== undefined) ||
      request.requirements.evaluation_hours !== undefined ||
      request.requirements.load_states.length ||
      request.requirements.desired_autonomy_hours !== undefined
    )
      throw new TypeError('Instantaneous proof cannot retain a temporal/energy/autonomy claim');
    unique(
      point.external_supplies.map((s) => ({ id: s.domain_id })),
      'operating source',
    );
    for (const supply of point.external_supplies)
      if (!assumptions.has(supply.assumption_id) || !domains.has(supply.domain_id))
        throw new TypeError('Operating supply requires an exact domain and assumption');
  }

  unique(request.requirements.mandatory_conditions ?? [], 'mandatory condition');
  for (const demand of projectDemands.values()) {
    if (domains.has(demand.id) || bindings.has(demand.id) || instances.has(demand.id))
      throw new TypeError(
        'Project demand identity must remain distinct from product/domain identity.',
      );
    // Requirement ID/pointer are direct source locators, not references to an
    // invented requirement registry. Only actual assumption dependencies resolve here.
    if (!domains.has(demand.domain_id))
      throw new TypeError('Project demand requires an existing domain.');
    if (demand.provenance.assumption_ids?.some((id) => !assumptions.has(id)))
      throw new TypeError('Project demand cites a nonexistent assumption dependency.');
  }
  unique(request.requirements.supplies, 'supply');
  unique(request.requirements.load_states, 'load state');
  unique(request.requirements.battery_banks, 'battery bank');
  const banksByInstance = new Map<
    string,
    WholeSystemEvaluationInput['requirements']['battery_banks'][number]
  >();
  for (const bank of request.requirements.battery_banks) {
    if (banksByInstance.has(bank.instance_id))
      throw new TypeError('One instance cannot represent multiple battery-bank configurations.');
    banksByInstance.set(bank.instance_id, bank);
  }
  unique(topology.bonding_contexts ?? [], 'bonding context');
  for (const binding of bindings.values()) {
    if (domains.has(binding.id))
      throw new TypeError(`Domain and binding endpoint IDs collide: '${binding.id}'.`);
    if (!instances.has(binding.instance_id) || !domains.has(binding.domain_id))
      throw new TypeError(`Binding '${binding.id}' references a missing instance or domain.`);
  }
  const boundPorts = new Set<string>();
  for (const binding of bindings.values()) {
    const key = serializePassportValue([binding.instance_id, binding.port_id]);
    if (boundPorts.has(key))
      throw new TypeError('A logical port cannot be assigned to multiple installed domains.');
    boundPorts.add(key);
  }
  const endpointDomain = (id: string): InstalledElectricalDomain => {
    const domain =
      domains.get(id) ??
      domains.get(bindings.get(id)?.domain_id ?? projectDemands.get(id)?.domain_id ?? '');
    if (!domain) throw new TypeError(`Missing endpoint '${id}'.`);
    return domain;
  };
  assertFittedRouteRealization(
    topology,
    request.requirements.supplies,
    (id) => endpointDomain(id).id,
  );
  const componentFor = (instanceId: string): ComponentLibraryRecord => {
    const component = components.get(instances.get(instanceId)?.component_id ?? '');
    if (!component) throw new TypeError(`Missing component instance '${instanceId}'.`);
    return component;
  };
  const decisions: PassportDecision[] = [];
  const calculations: PassportCalculation[] = [];
  const facts = new Map<string, ExaminedProductEvidence>();
  const digests = new Map([...components].map(([id, record]) => [id, passportDigest(record)]));
  const warnings: EngineeringPassport['result']['warnings'][number][] = [];
  // Distinct trace IDs protect consumers that index observations by identity;
  // future additions must fail explicitly rather than overwrite stronger/weaker states.
  const decisionIds = new Set<string>();
  const calculationIds = new Set<string>();
  const evidenceReferences = (ids: readonly string[]) =>
    [...new Set(ids)].map((id) => {
      const evidence = facts.get(id);
      if (!evidence) throw new TypeError(`Missing trace evidence '${id}'.`);
      return { evidence_id: id, engineering_use: evidence.engineering_use.state };
    });
  const decide = (
    id: string,
    status: PassportStatus,
    code: string,
    message: string,
    inputs: unknown,
    factIds: readonly string[] = [],
    assumptionIds: readonly string[] = [],
    output?: unknown,
  ): PassportStatus => {
    if (decisionIds.has(id)) throw new TypeError(`Duplicate decision trace ID '${id}'.`);
    decisionIds.add(id);
    decisions.push({
      id,
      rule_id: ruleData.id,
      rule_revision: ruleData.version,
      status,
      code,
      message,
      inputs,
      evidence_refs: evidenceReferences(factIds),
      assumption_ids: assumptionIds,
      ...(output === undefined ? {} : { output }),
    });
    return status;
  };
  const derive = (
    id: string,
    formula: string,
    inputs: unknown,
    output: unknown,
    unit: string,
    factIds: readonly string[] = [],
    assumptionIds: readonly string[] = [],
  ) => {
    if (calculationIds.has(id)) throw new TypeError(`Duplicate calculation trace ID '${id}'.`);
    calculationIds.add(id);
    calculations.push({
      id,
      kind: 'derived',
      rule_id: ruleData.id,
      rule_revision: ruleData.version,
      formula,
      inputs,
      output,
      unit,
      evidence_refs: evidenceReferences(factIds),
      assumption_ids: assumptionIds,
    });
  };
  /** Record examined evidence separately from whether its value enters engineering interpretation. */
  const consume = <T>(
    component: ComponentLibraryRecord,
    path: string,
    value: T | undefined | null,
    factIds: string[],
    unit?: string,
  ): T | undefined => {
    if (value === undefined || value === null) return undefined;
    const id = `evidence:${component.id}:${path}`;
    const derivedFields = component.derived_fields as Record<string, unknown> | undefined;
    const productDerivation = derivedFields?.[path];
    facts.set(id, {
      id,
      component_id: component.id,
      record_digest: digests.get(component.id)!,
      path,
      canonical_value: value,
      origin: productDerivation === undefined ? 'canonical_assertion' : 'product_derivation',
      verification_status: component.verification_status,
      ...(evaluationContext ? { evaluation_provenance: evaluationContext.provenance } : {}),
      engineering_use: canUseEngineeringPath(component, path, evaluationContext)
        ? { state: 'accepted_input' }
        : { state: 'withheld', reason: 'record_not_verified' },
      source_refs: component.source_refs ?? [],
      source_native: { state: 'not_retained_in_canonical_record' },
      normalization: {
        kind: 'canonical_projection',
        value,
        ...(unit === undefined ? {} : { unit }),
      },
      ...(productDerivation === undefined ? {} : { product_derivation: productDerivation }),
    });
    factIds.push(id);
    return canUseEngineeringPath(component, path, evaluationContext) ? value : undefined;
  };
  const getPort = (binding: InstalledPowerBinding): ComponentLogicalPort | undefined =>
    componentFor(binding.instance_id).ports?.find((port) => port.id === binding.port_id);

  const currentTerminalRatings = topology.terminal_rating_basis === terminalRatingBasis;
  // The exact immutable record and fitted ambient own a single projection
  // within this evaluation, even when several fitted decisions reuse it.
  const terminalRatings = new Map<
    string,
    Map<number | undefined, ReturnType<typeof applicableTerminalRating>>
  >();
  const qualifyTerminal = (
    record: ComponentLibraryRecord,
    path: string,
    row: TerminalRating | undefined,
    ambient: number | undefined,
    factIds?: string[],
  ) => {
    if (!currentTerminalRatings || !row) return;
    const key = record.id + ':' + path;
    let points = terminalRatings.get(key);
    if (!points) {
      points = new Map();
      terminalRatings.set(key, points);
    }
    const cached = points.has(ambient);
    const canUse = (member: string) =>
      canUseEngineeringPath(record, path + '.' + member, evaluationContext);
    const verified = !cached && !evaluationContext && canUseEngineeringPath(record, path);
    const domain = cached
      ? undefined
      : terminalExpectedDomain(
          record,
          record.connection_points?.find(
            ({ id }) => path === `connection_points.${id}.termination_rating`,
          ),
        );
    const qualified = cached
      ? points.get(ambient)
      : applicableTerminalRating(
          record,
          row,
          ambient,
          (attribute) => {
            const local =
              attribute === 'ambient_c' || attribute === 'domain'
                ? undefined
                : row.attribute_conditions?.[attribute];
            return (
              verified ||
              (!!evaluationContext &&
                canUse(attribute) &&
                (!row.ambient_c || canUse('ambient_c')) &&
                (!row.additional_conditions?.length || canUse('additional_conditions')) &&
                (!local || canUse('attribute_conditions.' + attribute)))
            );
          },
          domain,
        );
    if (factIds) {
      // Canonical verification covers the entire content snapshot. Scope a
      // custom grant's evidence to the individual assertions it could admit.
      if (!evaluationContext) consume(record, path, row, factIds);
      else {
        consume(record, path + '.ambient_c', row.ambient_c, factIds, 'degC');
        consume(record, path + '.additional_conditions', row.additional_conditions, factIds);
        for (const { attribute } of qualified?.scope ?? []) {
          consume(record, path + '.' + attribute, row[attribute], factIds);
          if (attribute !== 'domain')
            consume(
              record,
              path + '.attribute_conditions.' + attribute,
              row.attribute_conditions?.[attribute],
              factIds,
            );
        }
      }
    }
    if (cached) return qualified;
    points.set(ambient, qualified);
    const groups = new Map<string, string[]>();
    for (const { attribute, status, conditions } of qualified?.scope ?? []) {
      if (status === 'unverified') continue;
      const condition =
        conditions.find(({ result }) => result === 'outside_scope') ??
        conditions.find(({ result }) => result === 'unconfirmed') ??
        conditions.find(({ result }) => result === 'unstated');
      if (status === 'applicable' && !condition) continue;
      const name =
        !condition && status === 'outside_scope'
          ? status
          : !condition || (condition.result === 'unstated' && status !== 'applicable')
            ? 'unconfirmed'
            : condition.result;
      const detail = condition?.published
        ? attribute + ' ' + JSON.stringify(condition.published)
        : !condition && status === 'outside_scope'
          ? `${attribute} (${row.domain} publication, ${domain} connection)`
          : attribute;
      groups.set(name, [...(groups.get(name) ?? []), detail]);
    }
    for (const [name, fields] of groups)
      warnings.push({
        code: 'published_rating_conditions_' + name,
        message:
          record.id +
          ' ' +
          path +
          ' has ' +
          name +
          ' conditions for ' +
          fields.join(', ') +
          '. Fitted ambient °C ' +
          (ambient ?? 'unknown') +
          '.',
      });
    return qualified;
  };

  return {
    evaluationContext,
    projectPolicyAuthority,
    projectInstallation: trustedProjectInstallation(projectPolicyAuthority),
    canUse: (component: ComponentLibraryRecord, path: string) =>
      canUseEngineeringPath(component, path, evaluationContext),
    currentTerminalRatings,
    qualifyTerminal,
    request,
    topology,
    installation,
    instances,
    components,
    domains,
    bindings,
    edges,
    conversionPoints,
    assumptions,
    projectDemands,
    decisions,
    calculations,
    facts,
    digests,
    warnings,
    decide,
    derive,
    consume,
    getPort,
    banksByInstance,
    validation,
    componentFor,
    endpointDomain,
  };
};

export type InstalledSystemContext = ReturnType<typeof createInstalledSystemContext>;
