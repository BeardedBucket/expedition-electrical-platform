import {
  ENGINEERING_ENVELOPE_RULE,
  parseEngineeringProfile,
  type EngineeringProfile,
  type EngineeringStatus,
  type EngineeringValue,
  type PvControllerLimits,
  type PvQuantity,
  type PvTracker,
} from './engineering-profile.js';
import type { ComponentLibraryRecord } from './component-library.js';
import { hasPublishedPvOperatingBasis } from './pv-operating-voltage-publication.js';
import { heldSourceConflicts } from './source-grounded-draft.js';
import { authoredPvPoint } from './authored-pv-point.js';

export interface EngineeringCheck {
  code: string;
  subject: string;
  status: EngineeringStatus;
  explanation: string;
  evidence_ids: string[];
  assumptions: string[];
  actual?: number;
  limit?: number;
  unit?: string;
}
export interface EngineeringCalculation {
  id: string;
  formula: string;
  inputs: Record<string, number>;
  value: number;
  unit: string;
  evidence_ids: string[];
  assumptions: string[];
}
export interface PvInstallation {
  strings: {
    id: string;
    module_id: string;
    series_count: number;
    tracker_id: string;
    terminal_id: string;
  }[];
  controller_id: string;
  cell_min_c?: number;
  cell_max_c?: number;
  start_cell_c?: number;
  restart_cell_c?: number;
  irradiance_w_m2?: number;
  spectrum?: string;
  battery_max_v?: number;
  battery_nominal_v?: number;
  /** Upper bounds justified by the installation author, independently of battery
   * current. They include irradiance/temperature/tolerance effects on PV current;
   * omission is unresolved, never a multiplier of one. */
  current_upper_factors?: { isc: number; imp: number; rationale: string };
  cell_temperature_rationale?: string;
  protection_and_connector_evidence_ids?: string[];
}
export interface OperatingScenario {
  component_id: string;
  mode?: string;
  battery_count?: number;
  temperature_c?: number;
  demands: { path_id: string; value: number; unit: 'W' | 'VA' | 'A' }[];
  /** Every simultaneous path must be inventoried. Missing inventory abstains. */
  required_capacity_group_ids?: string[];
  ac_loads?: {
    connection: 'line_neutral' | 'line_line';
    voltage_v: number;
    relationship: 'single_phase' | 'split_phase' | 'same_phase_legs';
    leg?: 'L1' | 'L2';
    current_a: number;
  }[];
  source_present?: boolean;
  source_relationship?: 'single_phase' | 'split_phase' | 'same_phase_legs';
  source_line_neutral_v?: number;
  source_line_line_v?: number;
  neutral_current_a?: number;
  installed_modules?: {
    component_id: string;
    model: string;
    revision: string | null;
    count: number;
    protocol?: string;
  }[];
}
interface EngineeringEnvelopePremises {
  profiles: EngineeringProfile[];
  pv?: PvInstallation;
  operating?: OperatingScenario;
}
export type EngineeringEnvelopeInput = EngineeringEnvelopePremises &
  (
    | { schema_version: 'engineering-envelope-input.v1' }
    | {
        schema_version: 'engineering-envelope-input.v2';
        pv_controller_record: ComponentLibraryRecord;
      }
  );

/** Previously issued proofs cannot contain the source-basis member. Retain
 * their exact input shape when assembling a new proof from historical records. */
export function pvEnvelopeInputVersion(
  controller: ComponentLibraryRecord | undefined,
):
  | Pick<
      Extract<EngineeringEnvelopeInput, { schema_version: 'engineering-envelope-input.v2' }>,
      'schema_version' | 'pv_controller_record'
    >
  | { schema_version: 'engineering-envelope-input.v1' } {
  return controller && hasPublishedPvOperatingBasis(controller)
    ? { schema_version: 'engineering-envelope-input.v2', pv_controller_record: controller }
    : { schema_version: 'engineering-envelope-input.v1' };
}
export interface EngineeringEnvelopeResult {
  schema_version: 'engineering-envelope-result.v2' | 'engineering-envelope-result.v3';
  rule_version: typeof ENGINEERING_ENVELOPE_RULE | 'engineering-envelope.v3';
  status: EngineeringStatus;
  envelope_status: EngineeringStatus;
  authority: 'controlled_synthetic' | 'provisional';
  assertion_scope: 'pv-and-selected-operating-envelope';
  installation_safety: 'not_evaluated';
  unmodeled_constraints: string[];
  checks: EngineeringCheck[];
  calculations: EngineeringCalculation[];
}

/** Tracker permissions cannot rate a shared controller. Add the independent
 * device-wide envelope to any complete tracker evaluation. Input clipping
 * does not relax either absolute current limit. */
export function evaluatePvControllerCapacity(
  controllerId: string,
  limits: PvControllerLimits | undefined,
  values: { referenceW?: number; imp?: number; isc?: number },
): EngineeringCheck[] {
  const check = (
    code: string,
    explanation: string,
    actual: number | undefined,
    rating: EngineeringValue | undefined,
    allowClipping = false,
  ): EngineeringCheck => ({
    code,
    subject: controllerId,
    status:
      actual === undefined || !rating
        ? 'UNRESOLVED'
        : actual <= rating.value || allowClipping
          ? 'ELIGIBLE'
          : 'BLOCKED',
    explanation,
    evidence_ids: [
      ...(rating?.evidence_ids ?? []),
      ...(allowClipping ? (limits?.output_clipping?.evidence_ids ?? []) : []),
    ],
    assumptions: [],
    ...(actual === undefined ? {} : { actual }),
    ...(rating ? { limit: rating.value, unit: rating.unit } : {}),
  });
  return [
    check(
      'aggregate_tracker_operating_current',
      'Combined operating current across assigned inputs.',
      values.imp,
      limits?.maximum_total_operating_a,
    ),
    check(
      'aggregate_tracker_short_circuit_current',
      'Combined short-circuit current across assigned inputs.',
      values.isc,
      limits?.maximum_total_isc_a,
    ),
    check(
      'aggregate_controller_input_power',
      'Combined reference power requires shared capacity or explicit clipping authority.',
      values.referenceW,
      limits?.maximum_total_input_w,
      limits?.output_clipping?.value,
    ),
  ];
}

const aggregate = (checks: EngineeringCheck[]): EngineeringStatus =>
  checks.some((c) => c.status === 'BLOCKED')
    ? 'BLOCKED'
    : checks.some((c) => c.status === 'UNRESOLVED') || !checks.length
      ? 'UNRESOLVED'
      : 'ELIGIBLE';
const defined = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Model policy v2 supports homogeneous equal-length strings per independently
 * evidenced tracker. IEEE-754 comparisons are exact/inclusive; there is no
 * rounding epsilon or invented safety margin. Published uncertainty and explicit
 * cell/current bounds are applied before comparison. See ENGINEERING_CORPUS_WAVE1. */
export function evaluateEngineeringEnvelope(
  raw: EngineeringEnvelopeInput,
  exactPvInputs = false,
): EngineeringEnvelopeResult {
  return evaluateEngineeringEnvelopeWithPublishedBasis(raw, exactPvInputs);
}

/** The installed and portable proof entry points supply canonical authority.
 * The same dependency-free kernel serves provisional browser diagnostics. */
export function evaluateEngineeringEnvelopeWithPublishedBasis(
  raw: EngineeringEnvelopeInput,
  exactPvInputs: boolean,
  verifyBasis?: (
    record: ComponentLibraryRecord,
    profile: EngineeringProfile | undefined,
    tracker: PvTracker,
  ) => 'voc_envelope' | 'vmp_envelope' | undefined,
): EngineeringEnvelopeResult {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.profiles))
    throw new Error('Invalid envelope input');
  const sourceBasis = raw.schema_version === 'engineering-envelope-input.v2';
  if (!sourceBasis && raw.schema_version !== 'engineering-envelope-input.v1')
    throw new Error('Unsupported input version');
  const properties = ['schema_version', 'profiles', 'pv', 'operating'];
  if (sourceBasis) {
    properties.push('pv_controller_record');
    if (!raw.pv_controller_record || typeof raw.pv_controller_record !== 'object')
      throw new Error('Missing PV controller record');
  }
  if (Object.keys(raw).some((k) => !properties.includes(k)))
    throw new Error('Unmodeled input property');
  const profiles = raw.profiles.map(parseEngineeringProfile);
  if (new Set(profiles.map((p) => p.component_id)).size !== profiles.length)
    throw new Error('Duplicate profile owner');
  // Result traces use evidence IDs directly. Envelope-wide uniqueness prevents
  // two product-local observations from becoming indistinguishable in a trace.
  const evidenceIds = profiles.flatMap((p) => p.evidence.map((e) => e.id));
  if (new Set(evidenceIds).size !== evidenceIds.length)
    throw new Error('Ambiguous envelope evidence IDs');
  // Reject nonfinite numeric input before JSON serialization can silently turn it
  // into null. Counts are represented, not expanded into unbounded module loops.
  const validateNumbers = (v: unknown) => {
    if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('Nonfinite scenario value');
    if (v && typeof v === 'object') Object.values(v).forEach(validateNumbers);
  };
  validateNumbers(raw);
  const checks: EngineeringCheck[] = [];
  const calculations: EngineeringCalculation[] = [];
  const conflicts = new Map(
    profiles.flatMap((p) => [...heldSourceConflicts(p.source_specification?.facts ?? [])]),
  );
  const check = (
    code: string,
    subject: string,
    status: EngineeringStatus,
    explanation: string,
    evidence_ids: string[] = [],
    actual?: number,
    limit?: number,
    unit?: string,
  ) => {
    const contested = evidence_ids.flatMap((id) => conflicts.get(id) ?? []);
    if (status === 'ELIGIBLE' && contested.length) {
      status = 'UNRESOLVED';
      explanation =
        'Resolve the conflicting source assertions before relying on this comparison. ' +
        explanation;
      evidence_ids = [...evidence_ids, ...contested];
    }
    checks.push({
      code,
      subject,
      status,
      explanation,
      evidence_ids: [...new Set(evidence_ids)].sort(),
      assumptions: [],
      ...(actual === undefined ? {} : { actual }),
      ...(limit === undefined ? {} : { limit }),
      ...(unit ? { unit } : {}),
    });
    const c = checks[checks.length - 1]!;
    if (raw.pv && /voc|voltage|headroom/.test(code) && !/basis_unknown|prerequisites/.test(code))
      c.assumptions = [
        'Explicit installed series/parallel counts',
        ...(raw.pv.cell_temperature_rationale ? [raw.pv.cell_temperature_rationale] : []),
        ...(/headroom/.test(code)
          ? [`Installed battery maximum ${raw.pv.battery_max_v ?? 'unknown'} V`]
          : []),
      ];
    if (raw.pv && /current$/.test(code))
      c.assumptions = raw.pv.current_upper_factors ? [raw.pv.current_upper_factors.rationale] : [];
  };
  const unknown = (code: string, subject: string, detail: string, ids: string[] = []) =>
    check(code, subject, 'UNRESOLVED', detail, ids);
  const bound = (
    code: string,
    subject: string,
    actual: number | undefined,
    value: EngineeringValue | undefined,
    direction: 'max' | 'min',
    ids: string[] = [],
  ) => {
    if (!defined(actual) || !value)
      return unknown(code, subject, 'Missing modeled quantity or independently evidenced limit', [
        ...ids,
        ...(value?.evidence_ids ?? []),
      ]);
    const pass = direction === 'max' ? actual <= value.value : actual >= value.value;
    check(
      code,
      subject,
      pass ? 'ELIGIBLE' : 'BLOCKED',
      `${actual} ${direction === 'max' ? '<=' : '>='} ${value.value} ${value.unit}`,
      [...ids, ...value.evidence_ids],
      actual,
      value.value,
      value.unit,
    );
  };
  const calc = (
    id: string,
    formula: string,
    inputs: Record<string, number>,
    value: number,
    unit: string,
    evidence_ids: string[],
    assumptions: string[],
  ) => {
    if (!Number.isFinite(value)) throw new Error('Calculation overflow');
    calculations.push({
      id,
      formula,
      inputs,
      value,
      unit,
      evidence_ids: [...new Set(evidence_ids)].sort(),
      assumptions,
    });
    return value;
  };
  const byId = new Map(profiles.map((p) => [p.component_id, p]));
  const pv = raw.pv;
  const keys = (v: object, allowed: string[]) => {
    if (Object.keys(v).some((k) => !allowed.includes(k)))
      throw new Error('Unmodeled scenario property');
  };
  if (pv) {
    keys(pv, [
      'strings',
      'controller_id',
      'cell_min_c',
      'cell_max_c',
      'start_cell_c',
      'restart_cell_c',
      'irradiance_w_m2',
      'spectrum',
      'battery_max_v',
      'battery_nominal_v',
      'current_upper_factors',
      'cell_temperature_rationale',
      'protection_and_connector_evidence_ids',
    ]);
    if (pv.current_upper_factors) keys(pv.current_upper_factors, ['isc', 'imp', 'rationale']);
    if (defined(pv.cell_min_c) && defined(pv.cell_max_c) && pv.cell_min_c > pv.cell_max_c)
      throw new Error('Reversed cell-temperature range');
    if (
      [pv.battery_max_v, pv.battery_nominal_v, pv.irradiance_w_m2].some((v) => defined(v) && v <= 0)
    )
      throw new Error('Battery voltage and irradiance must be positive');
    const controller = byId.get(pv.controller_id);
    if (!pv.strings.length) unknown('array_missing', pv.controller_id, 'No installed strings');
    if (new Set(pv.strings.map((s) => s.id)).size !== pv.strings.length)
      throw new Error('Duplicate string ID');
    for (const s of pv.strings) {
      keys(s, ['id', 'module_id', 'series_count', 'tracker_id', 'terminal_id']);
      if (!Number.isSafeInteger(s.series_count) || s.series_count <= 0)
        throw new Error('Series count must be a positive safe integer');
      const terminalOwner = controller?.trackers?.find(
        (t) => t.grouping_status === 'source_supported' && t.terminal_ids?.includes(s.terminal_id),
      );
      if (terminalOwner && terminalOwner.id !== s.tracker_id)
        check(
          'tracker_terminal_contradiction',
          s.id,
          'BLOCKED',
          'Known terminal belongs to a different source-backed tracker',
          terminalOwner.evidence_ids,
        );
      if (
        !controller?.trackers?.some(
          (t) =>
            t.grouping_status === 'source_supported' &&
            t.id === s.tracker_id &&
            t.terminal_ids?.includes(s.terminal_id),
        )
      )
        unknown(
          'tracker_membership',
          s.id,
          'Exact source-backed tracker/terminal membership missing',
        );
    }
    if (!controller?.trackers?.length)
      unknown(
        'trackers_unknown',
        pv.controller_id,
        'Connectors do not establish independent trackers',
      );
    if (!pv.cell_temperature_rationale?.trim())
      unknown(
        'cell_temperature_basis',
        pv.controller_id,
        'Explicit cell-temperature justification required',
      );
    const installedEvidence = new Set(profiles.flatMap((p) => p.evidence.map((e) => e.id)));
    if (
      !pv.protection_and_connector_evidence_ids?.length ||
      pv.protection_and_connector_evidence_ids.some((id) => !installedEvidence.has(id))
    )
      unknown(
        'installation_constraints',
        pv.controller_id,
        'Connector, cable/protection and input-sharing review remains required',
      );
    for (const tracker of controller?.trackers ?? []) {
      const strings = pv.strings.filter((s) => s.tracker_id === tracker.id);
      if (!strings.length) continue;
      if (tracker.grouping_status !== 'source_supported') {
        unknown(
          'tracker_grouping_unknown',
          tracker.id,
          'Source-owned electrical tracker grouping not established',
        );
        continue;
      }
      const owner = byId.get(strings[0]!.module_id);
      const ref = owner?.pv;
      if (!owner || !ref) {
        unknown('module_reference_missing', tracker.id, 'Missing exact module PV reference');
        continue;
      }
      // Authored profiles retain each standalone source value for review.
      // Only its own condition-bound measurement can enter calculations.
      // Independent synthetic profile fixtures have no source draft.
      const point = owner.source_specification ? authoredPvPoint(owner) : undefined;
      if (
        strings.some(
          (s) => s.module_id !== owner.component_id || s.series_count !== strings[0]!.series_count,
        )
      ) {
        unknown(
          'heterogeneous_tracker_unmodeled',
          tracker.id,
          'Mixed modules or unequal string lengths require an unsupported I-V model',
        );
        continue;
      }
      if (strings.length > 1 && tracker.input_sharing !== 'permitted') {
        check(
          'input_sharing',
          tracker.id,
          tracker.input_sharing === 'prohibited' ? 'BLOCKED' : 'UNRESOLVED',
          'Parallel input-sharing permission must be independently evidenced',
          tracker.evidence_ids,
        );
      }
      const ns = strings[0]!.series_count,
        np = strings.length;
      const idsFor = (...names: string[]) =>
        [
          ...new Set(
            calculations.filter((c) => names.includes(c.id)).flatMap((c) => c.evidence_ids),
          ),
        ].sort();
      const temperature = (
        q: 'voc' | 'vmp',
        cell: number | undefined,
        upper: boolean,
        tag: string,
      ): number | undefined => {
        const key = q === 'voc' ? 'voc_v' : 'vmp_v';
        const v = point && !point.bound.has(key) ? undefined : ref[key];
        const beta = ref.coefficients?.[q],
          u = ref.uncertainty_fraction?.[q];
        const t = ref.reference_cell_c;
        if (
          !v ||
          !beta ||
          !t ||
          !u ||
          !defined(cell) ||
          !pv.cell_temperature_rationale?.trim() ||
          !ref.irradiance_w_m2 ||
          ref.irradiance_w_m2.value !== pv.irradiance_w_m2 ||
          !ref.spectrum ||
          ref.spectrum.value !== pv.spectrum
        ) {
          unknown(
            `${tag}_prerequisites`,
            tracker.id,
            'Need quantity-specific coefficient, reference, uncertainty, cell temperature, irradiance and spectrum',
          );
          return;
        }
        if (!beta.cell_domain_c) {
          unknown(
            `${tag}_coefficient_domain`,
            tracker.id,
            'Coefficient application domain unknown',
          );
          return;
        }
        if (
          cell < beta.cell_domain_c.min ||
          cell > beta.cell_domain_c.max ||
          t.value < beta.cell_domain_c.min ||
          t.value > beta.cell_domain_c.max
        ) {
          unknown(
            `${tag}_coefficient_domain`,
            tracker.id,
            'Extrapolation outside evidenced coefficient cell-temperature domain',
          );
          return;
        }
        const fraction =
          beta.unit === 'percent/K'
            ? beta.value / 100
            : beta.unit === 'fraction/K'
              ? beta.value
              : beta.value / v.value;
        const result =
          ns * v.value * (1 + fraction * (cell - t.value)) * (1 + (upper ? u.value : -u.value));
        if (result <= 0) {
          unknown(
            `${tag}_physical_domain`,
            tracker.id,
            'Linear approximation produces nonpositive voltage',
          );
          return;
        }
        return calc(
          `${tracker.id}.${tag}`,
          'Ns * Vref * (1 + beta_fraction_per_K * (Tcell - Tref)) * (1 +/- uncertainty)',
          {
            Ns: ns,
            Vref: v.value,
            beta_fraction_per_K: fraction,
            Tcell: cell,
            Tref: t.value,
            uncertainty: u.value,
          },
          result,
          'V',
          [
            ...v.evidence_ids,
            ...beta.evidence_ids,
            ...t.evidence_ids,
            ...u.evidence_ids,
            ...ref.irradiance_w_m2.evidence_ids,
            ...ref.spectrum.evidence_ids,
          ],
          [pv.cell_temperature_rationale],
        );
      };
      const coldVocEndpoint = temperature('voc', pv.cell_min_c, true, 'cold_voc');
      const hotVocEndpoint = temperature('voc', pv.cell_max_c, true, 'hot_voc');
      const coldVmpEndpoint = temperature('vmp', pv.cell_min_c, false, 'cold_vmp');
      const hotVmpEndpoint = temperature('vmp', pv.cell_max_c, false, 'hot_vmp');
      // Signed coefficients need both endpoints: positive beta changes which
      // endpoint is the worst case. Names alone cannot establish monotonicity.
      const coldVoc =
        coldVocEndpoint === undefined || hotVocEndpoint === undefined
          ? undefined
          : Math.max(coldVocEndpoint, hotVocEndpoint);
      const hotVmp =
        coldVmpEndpoint === undefined || hotVmpEndpoint === undefined
          ? undefined
          : Math.min(coldVmpEndpoint, hotVmpEndpoint);
      const startVmp = temperature('vmp', pv.start_cell_c, false, 'start_vmp');
      const restartVmp = temperature('vmp', pv.restart_cell_c, false, 'restart_vmp');
      // Absolute prohibition is independent of permitted reference-power clipping.
      const vocIds = idsFor(`${tracker.id}.cold_voc`, `${tracker.id}.hot_voc`);
      const vmpIds = idsFor(`${tracker.id}.cold_vmp`, `${tracker.id}.hot_vmp`);
      bound('absolute_cold_voc', tracker.id, coldVoc, tracker.absolute_voc_v, 'max', vocIds);
      bound('module_system_voltage', tracker.id, coldVoc, ref.max_system_v, 'max', vocIds);
      // V2 retains the original synthetic witness grammar for exact replay.
      // V3 separately binds the quantity and limit to the reviewed publication
      // row and current verification of the controller named in this scenario.
      const basisQuantity =
        tracker.operating_max_basis === 'voc_envelope'
          ? 'Voc'
          : tracker.operating_max_basis === 'vmp_envelope'
            ? 'Vmp'
            : undefined;
      const basisSupported = sourceBasis
        ? verifyBasis?.(raw.pv_controller_record, controller, tracker) !== undefined
        : basisQuantity !== undefined &&
          tracker.operating_max_v?.evidence_ids.some((id) => {
            const evidence = controller?.evidence.find((e) => e.id === id);
            return (
              evidence?.origin === 'synthetic' &&
              new RegExp(
                `operating maximum voltage applies to ${basisQuantity} envelope`,
                'i',
              ).test(evidence.statement)
            );
          });
      if (basisSupported && tracker.operating_max_basis === 'voc_envelope')
        bound(
          'operating_upper_voltage',
          tracker.id,
          coldVoc,
          tracker.operating_max_v,
          'max',
          vocIds,
        );
      else if (basisSupported && tracker.operating_max_basis === 'vmp_envelope') {
        const cold = temperature('vmp', pv.cell_min_c, true, 'cold_vmp_upper');
        const hot = temperature('vmp', pv.cell_max_c, true, 'hot_vmp_upper');
        bound(
          'operating_upper_voltage',
          tracker.id,
          cold === undefined || hot === undefined ? undefined : Math.max(cold, hot),
          tracker.operating_max_v,
          'max',
          idsFor(`${tracker.id}.cold_vmp_upper`, `${tracker.id}.hot_vmp_upper`),
        );
      } else
        unknown(
          'operating_max_basis_unknown',
          tracker.id,
          'Operating maximum quantity is not source-qualified',
          tracker.operating_max_v?.evidence_ids,
        );
      if (exactPvInputs) {
        if (!basisSupported || tracker.operating_max_basis !== 'vmp_envelope') {
          temperature('vmp', pv.cell_min_c, true, 'cold_vmp_upper');
          temperature('vmp', pv.cell_max_c, true, 'hot_vmp_upper');
        }
        temperature('vmp', pv.start_cell_c, true, 'start_vmp_upper');
        temperature('vmp', pv.restart_cell_c, true, 'restart_vmp_upper');
      }
      bound('operating_lower_voltage', tracker.id, hotVmp, tracker.operating_min_v, 'min', vmpIds);
      for (const [tag, actual, headroom] of [
        ['run_headroom', hotVmp, tracker.run_headroom_v],
        ['start_headroom', startVmp, tracker.start_headroom_v],
        ['restart_headroom', restartVmp, tracker.restart_headroom_v],
      ] as const) {
        bound(
          tag,
          tracker.id,
          actual,
          defined(pv.battery_max_v) && headroom
            ? { ...headroom, value: pv.battery_max_v + headroom.value }
            : undefined,
          'min',
          tag === 'run_headroom'
            ? vmpIds
            : idsFor(`${tracker.id}.${tag === 'start_headroom' ? 'start_vmp' : 'restart_vmp'}`),
        );
      }
      const current = (q: 'isc' | 'imp', parallel: number, subject: string) => {
        const key = q === 'isc' ? 'isc_a' : 'imp_a';
        const v = point && !point.bound.has(key) ? undefined : ref[key];
        const factor = pv.current_upper_factors?.[q];
        if (!v || !defined(factor) || factor < 1 || !pv.current_upper_factors?.rationale.trim()) {
          unknown(
            `${q}_conditions_unknown`,
            subject,
            'PV current requires explicit upper factor >=1 and rationale',
          );
          return;
        }
        return calc(
          `${subject}.${q}`,
          'Np * Iref * justified_upper_factor',
          { Np: parallel, Iref: v.value, upper_factor: factor },
          parallel * v.value * factor,
          'A',
          [...v.evidence_ids, ...(point?.referenceIds ?? [])],
          [pv.current_upper_factors.rationale],
        );
      };
      bound(
        'pv_short_circuit_current',
        tracker.id,
        current('isc', np, tracker.id),
        tracker.max_isc_a,
        'max',
        idsFor(`${tracker.id}.isc`),
      );
      bound(
        'pv_operating_current',
        tracker.id,
        current('imp', np, tracker.id),
        tracker.max_imp_a,
        'max',
        idsFor(`${tracker.id}.imp`),
      );
      for (const terminal of new Set(strings.map((s) => s.terminal_id))) {
        const limits = tracker.terminal_limits?.find((t) => t.id === terminal);
        const count = strings.filter((s) => s.terminal_id === terminal).length;
        bound(
          'terminal_short_circuit_current',
          terminal,
          current('isc', count, terminal),
          limits?.max_isc_a,
          'max',
          idsFor(`${terminal}.isc`),
        );
        bound(
          'terminal_operating_current',
          terminal,
          current('imp', count, terminal),
          limits?.max_imp_a,
          'max',
          idsFor(`${terminal}.imp`),
        );
      }
      const p = point && !point.bound.has('pmax_w') ? undefined : ref.pmax_w,
        u = ref.uncertainty_fraction?.pmax;
      const power =
        p && u
          ? calc(
              `${tracker.id}.reference_power`,
              'Ns * Np * Pmax_ref * (1 + uncertainty)',
              { Ns: ns, Np: np, Pmax_ref: p.value, uncertainty: u.value },
              ns * np * p.value * (1 + u.value),
              'W',
              [...p.evidence_ids, ...u.evidence_ids, ...(point?.referenceIds ?? [])],
              ['Reference-condition power only; no yield or irradiance model'],
            )
          : undefined;
      const powerLimits =
        tracker.power_limits?.filter((l) => l.battery_nominal_v.value === pv.battery_nominal_v) ??
        [];
      if (powerLimits.length !== 1 || power === undefined)
        unknown(
          'conditional_pv_power',
          tracker.id,
          'Missing or competing battery-specific power envelope',
        );
      else {
        const l = powerLimits[0]!;
        const clipped = power > l.max_pmax_w.value;
        check(
          'conditional_pv_power',
          tracker.id,
          clipped && l.clipping === 'prohibited' ? 'BLOCKED' : 'ELIGIBLE',
          clipped
            ? `Reference power exceeds envelope; clipping ${l.clipping}`
            : 'Reference power within selected battery envelope',
          [
            ...idsFor(`${tracker.id}.reference_power`),
            ...l.evidence_ids,
            ...l.max_pmax_w.evidence_ids,
            ...l.battery_nominal_v.evidence_ids,
          ],
          power,
          l.max_pmax_w.value,
          'W',
        );
      }
    }
  }
  const op = raw.operating;
  if (op) {
    keys(op, [
      'component_id',
      'mode',
      'battery_count',
      'temperature_c',
      'demands',
      'required_capacity_group_ids',
      'ac_loads',
      'source_present',
      'source_relationship',
      'source_line_neutral_v',
      'source_line_line_v',
      'neutral_current_a',
      'installed_modules',
    ]);
    op.demands.forEach((d) => keys(d, ['path_id', 'value', 'unit']));
    const profile = byId.get(op.component_id);
    if (!profile) unknown('operating_profile_missing', op.component_id, 'Exact profile missing');
    if (!op.mode) unknown('mode_missing', op.component_id, 'No explicitly selected operating mode');
    if (new Set(op.demands.map((d) => d.path_id)).size !== op.demands.length)
      throw new Error('Duplicate demand path');
    if (
      op.battery_count !== undefined &&
      (!Number.isSafeInteger(op.battery_count) || op.battery_count < 1)
    )
      throw new Error('Invalid battery count');
    if (defined(op.neutral_current_a) && op.neutral_current_a < 0)
      throw new Error('Neutral current must be nonnegative');
    if (op.demands.some((d) => d.value < 0 || !['W', 'VA', 'A'].includes(d.unit)))
      throw new Error('Invalid boundary demand');
    if (!op.required_capacity_group_ids?.length)
      unknown(
        'shared_inventory_unknown',
        op.component_id,
        'Required shared-capacity inventory missing',
      );
    const inventories = profile?.shared_capacity_inventory?.filter((i) => i.mode === op.mode) ?? [];
    if (
      inventories.length !== 1 ||
      !op.required_capacity_group_ids ||
      JSON.stringify([...inventories[0]!.group_ids].sort()) !==
        JSON.stringify([...op.required_capacity_group_ids].sort())
    )
      unknown(
        'shared_inventory_completeness_unknown',
        op.component_id,
        'Caller subset is not a source-qualified complete mode inventory',
      );
    // The caller inventory cannot hide a known manufacturer constraint. Check
    // every declared group in this mode even when completeness is unresolved.
    for (const id of [
      ...new Set([
        ...(op.required_capacity_group_ids ?? []),
        ...(profile?.shared_capacity ?? []).filter((g) => g.mode === op.mode).map((g) => g.id),
      ]),
    ].sort()) {
      const groups =
        profile?.shared_capacity?.filter(
          (g) =>
            g.id === id &&
            g.mode === op.mode &&
            (g.battery_count === undefined || g.battery_count === op.battery_count) &&
            (g.temperature_c === undefined ||
              (defined(op.temperature_c) &&
                op.temperature_c >= g.temperature_c.min &&
                op.temperature_c <= g.temperature_c.max)),
        ) ?? [];
      if (groups.length !== 1) {
        unknown(
          'capacity_condition_unknown',
          id,
          'No unique group for mode/battery count/temperature',
        );
        continue;
      }
      const g = groups[0]!;
      if (g.unresolved_conditions?.length) {
        unknown('capacity_condition_unknown', id, g.unresolved_conditions.join('; '));
        continue;
      }
      const demands = op.demands.filter((d) => g.path_ids.includes(d.path_id));
      if (demands.some((d) => d.unit !== g.unit)) {
        unknown(
          'capacity_unit_mismatch',
          id,
          'W, VA and A are distinct; PF or voltage conversions require explicit upstream evidence',
        );
        continue;
      }
      for (const pair of g.excluded_path_pairs ?? []) {
        const both = pair.every((p) => demands.some((d) => d.path_id === p && d.value > 0));
        check(
          'simultaneous_exclusion',
          id,
          both ? 'BLOCKED' : 'ELIGIBLE',
          'Explicit source exclusion pair',
          g.evidence_ids,
        );
      }
      const sum = calc(
        `${id}.shared_demand`,
        'sum(boundary demands including losses exactly once)',
        Object.fromEntries(demands.map((d) => [d.path_id, d.value])),
        demands.reduce((n, d) => n + d.value, 0),
        g.unit,
        g.evidence_ids,
        ['Demands are already referred to this capacity boundary; consumer adds no losses'],
      );
      bound(
        'combined_capacity',
        id,
        sum,
        { value: g.limit, unit: g.unit, evidence_ids: g.evidence_ids },
        'max',
      );
    }
    for (const d of op.demands)
      if (
        !profile?.shared_capacity?.some(
          (g) =>
            op.required_capacity_group_ids?.includes(g.id) &&
            g.mode === op.mode &&
            g.path_ids.includes(d.path_id),
        )
      )
        unknown(
          'demand_capacity_coverage',
          d.path_id,
          'Individual-path acceptance cannot establish aggregate coverage',
        );
    if (op.ac_loads) {
      const mode = profile?.ac_modes?.find((m) => m.id === op.mode);
      if (!mode) unknown('ac_mode_unknown', op.component_id, 'Mode-specific AC topology missing');
      else {
        if (mode.source_required === undefined)
          unknown('ac_source_dependency', mode.id, 'Source dependency not asserted');
        else if (mode.source_required && op.source_present !== true)
          check(
            'ac_source_dependency',
            mode.id,
            op.source_present === false ? 'BLOCKED' : 'UNRESOLVED',
            'Selected mode requires a source',
            mode.evidence_ids,
          );
        if (mode.kind === 'bypass') {
          if (
            !op.source_relationship ||
            !defined(op.source_line_neutral_v) ||
            !mode.relationship ||
            !mode.line_neutral_v
          )
            unknown(
              'bypass_source_context',
              mode.id,
              'Source phase/conductor voltage context missing',
            );
          else
            check(
              'bypass_source_context',
              mode.id,
              op.source_relationship === mode.relationship &&
                op.source_line_neutral_v === mode.line_neutral_v.value &&
                (mode.line_line_v === undefined || op.source_line_line_v === mode.line_line_v.value)
                ? 'ELIGIBLE'
                : 'BLOCKED',
              'Bypass source must match selected phase and conductor voltages',
              mode.evidence_ids,
            );
        }
        for (const [i, load] of op.ac_loads.entries()) {
          keys(load, ['connection', 'voltage_v', 'relationship', 'leg', 'current_a']);
          if (
            load.current_a < 0 ||
            load.voltage_v <= 0 ||
            !['line_line', 'line_neutral'].includes(load.connection) ||
            !['single_phase', 'split_phase', 'same_phase_legs'].includes(load.relationship) ||
            (load.leg !== undefined && !['L1', 'L2'].includes(load.leg))
          )
            throw new Error('Invalid AC load');
          const v = load.connection === 'line_line' ? mode.line_line_v : mode.line_neutral_v;
          if (!mode.relationship || !v)
            unknown(
              'ac_voltage_relationship',
              String(i),
              'Selected mode conductor/phase relationship unknown',
            );
          else
            check(
              'ac_voltage_relationship',
              String(i),
              load.voltage_v === v.value && load.relationship === mode.relationship
                ? 'ELIGIBLE'
                : 'BLOCKED',
              'Load conductor voltage and phase must match this mode',
              [...mode.evidence_ids, ...v.evidence_ids],
            );
          if (load.connection === 'line_neutral' && !load.leg)
            unknown('ac_leg_missing', String(i), 'Explicit line-to-neutral leg required');
        }
        for (const leg of ['L1', 'L2'] as const) {
          const loads = op.ac_loads.filter((l) => l.leg === leg || l.connection === 'line_line');
          if (loads.length)
            bound(
              'ac_leg_capacity',
              leg,
              loads.reduce((n, l) => n + l.current_a, 0),
              mode.leg_limits_a?.[leg],
              'max',
            );
        }
        bound('neutral_capacity', mode.id, op.neutral_current_a, mode.neutral_limit_a, 'max');
        if (!mode.neutral_evidence_ids?.length)
          unknown(
            'neutral_topology_unknown',
            mode.id,
            'Neutral transfer/topology evidence missing',
          );
        if (!mode.grounding_evidence_ids?.length)
          unknown(
            'grounding_context_unknown',
            mode.id,
            'Mode-specific grounding/bonding evidence missing',
          );
      }
    }
    if (op.installed_modules) {
      if (!profile?.assembly)
        unknown(
          'assembly_unknown',
          op.component_id,
          'No independently evidenced assembly manifest',
        );
      const modules = op.installed_modules;
      modules.forEach((m) => keys(m, ['component_id', 'model', 'revision', 'count', 'protocol']));
      if (new Set(modules.map((m) => m.component_id)).size !== modules.length)
        throw new Error('Duplicate assembly member');
      for (const m of modules)
        if (!Number.isSafeInteger(m.count) || m.count <= 0)
          throw new Error('Invalid installed module count');
      for (const req of profile?.assembly ?? []) {
        if (req.modes && (!op.mode || !req.modes.includes(op.mode))) continue;
        const installed = modules.find((m) => m.component_id === req.component_id);
        // Included describes packaging, never proof of installation. Optional
        // absent modules impose no requirement; present modules still need proof.
        if (!installed && req.relationship === 'optional') continue;
        if (!installed) {
          unknown(
            'assembly_member_missing',
            req.component_id,
            'Required/included module installation unresolved',
          );
          continue;
        }
        check(
          'assembly_identity_count',
          req.component_id,
          installed.model !== req.model ||
            installed.count < req.min_count ||
            installed.count > req.max_count
            ? 'BLOCKED'
            : 'ELIGIBLE',
          'Model and count contradictions are independent of revision knowledge',
          req.evidence_ids,
        );
        if (req.compatible_revision === null || installed.revision === null)
          unknown(
            'assembly_revision_unknown',
            req.component_id,
            'Compatible kit/module revision unestablished',
          );
        else
          check(
            'assembly_revision',
            req.component_id,
            installed.revision === req.compatible_revision ? 'ELIGIBLE' : 'BLOCKED',
            'Independent module identity/revision/count; parent ratings are not copied',
            req.evidence_ids,
          );
        if (!req.protocol || !installed.protocol)
          unknown(
            'assembly_protocol_unknown',
            req.component_id,
            'Endpoint existence does not establish communication interoperability',
          );
        else
          check(
            'assembly_protocol',
            req.component_id,
            req.protocol === installed.protocol ? 'ELIGIBLE' : 'BLOCKED',
            'Exact protocol required',
            req.evidence_ids,
          );
      }
      for (const m of modules)
        if (!profile?.assembly?.some((r) => r.component_id === m.component_id))
          unknown(
            'assembly_member_unmodeled',
            m.component_id,
            'Member not in source-backed manifest',
          );
    } else if (profile?.assembly?.length)
      unknown('installed_assembly_unknown', op.component_id, 'Assembly installation not supplied');
  }
  const authority =
    profiles.length &&
    profiles.every((p) => p.evidence.length && p.evidence.every((e) => e.origin === 'synthetic'))
      ? 'controlled_synthetic'
      : 'provisional';
  const envelope_status = aggregate(checks);
  return {
    schema_version: sourceBasis
      ? 'engineering-envelope-result.v3'
      : 'engineering-envelope-result.v2',
    rule_version: sourceBasis ? 'engineering-envelope.v3' : ENGINEERING_ENVELOPE_RULE,
    status:
      envelope_status === 'BLOCKED'
        ? 'BLOCKED'
        : authority === 'provisional'
          ? 'UNRESOLVED'
          : envelope_status,
    envelope_status,
    authority,
    assertion_scope: 'pv-and-selected-operating-envelope',
    installation_safety: 'not_evaluated',
    unmodeled_constraints: [
      'installation_compliance',
      'wiring_and_protection_design',
      'service_thermal_grounding_bonding_fit',
      'mixed_iv_and_irradiance_yield',
      'mode_transitions_and_source_dispatch',
    ],
    checks,
    calculations,
  };
}

export type { PvQuantity };
