import {
  parseEngineeringProfile,
  type EngineeringProfile,
  type PvReference,
  type PvTracker,
  type PvControllerLimits,
} from '@expedition/engineering-core/engineering-profile';
import {
  PV_OPERATING_BASIS_EVIDENCE,
  readPublishedPvOperatingBasis,
  readPublishedPvOperatingVoltage,
} from '@expedition/engineering-core';
import type { JsonValue, ProductFact, ProductIdentity, ProductSource } from './contracts.js';
import {
  artifactDigest,
  artifactReference,
  deterministicSerialize,
  PRODUCTION_SCHEMA_VERSION,
  validateQualifiedFact,
  type QualifiedFactArtifact,
  type SemanticProposal,
} from './production-contracts.js';
import { isQualificationProvenance } from './qualified-context.js';
import { reviewedStructureView } from './reviewed-structure-source.js';
import type { ProductionSemanticBridgeInput } from './production-semantic-bridge.js';
import {
  PV_COEFFICIENT_OBSERVATION_REVISION,
  PV_POWER_COEFFICIENT_OBSERVATION_REVISION,
  PV_LIMITS_COMPOSITION_REVISION,
  PV_MEASUREMENT_CONTEXT_REVISION,
  PV_PHYSICAL_COMPOSITION_REVISION,
  isPvPhysicalMember,
  pvReferenceMembers,
  readPvPhysicalLimit,
  readPvCoefficientDomain,
  readPvSupplement,
  type PvSupplement,
  type PvPhysicalLimit,
} from './production-pv-member-meaning.js';

export const PV_COMPOSITION_REVISION = 'production-pv-profile.v1';
export const PV_BASIS_COMPOSITION_REVISION = 'production-pv-operating-basis.v1';
export const PV_CONTROLLER_COMPOSITION_REVISION = 'production-pv-controller-limits.v1';
export const isProductionPvComposition = (revision: string | undefined) =>
  revision === PV_COMPOSITION_REVISION ||
  revision === PV_LIMITS_COMPOSITION_REVISION ||
  revision === PV_BASIS_COMPOSITION_REVISION ||
  revision === PV_CONTROLLER_COMPOSITION_REVISION ||
  revision === PV_PHYSICAL_COMPOSITION_REVISION ||
  revision === PV_MEASUREMENT_CONTEXT_REVISION ||
  revision === PV_COEFFICIENT_OBSERVATION_REVISION ||
  revision === PV_POWER_COEFFICIENT_OBSERVATION_REVISION;

const quantities = [
  ['voc_v', 'V', /^(?:voc|(?:voltage )?open[- ]circuit(?: voltage)?(?: voc)?)(?:\s*\(v\))?$/i],
  ['vmp_v', 'V', /^(?:vmp|voltage (?:mpp|at (?:maximum power|pmax))(?: vmp)?)(?:\s*\(v\))?$/i],
  ['isc_a', 'A', /^(?:isc|(?:current )?short[- ]circuit(?: current)?(?: isc)?)(?:\s*\(a\))?$/i],
  ['imp_a', 'A', /^(?:imp|current (?:mpp|at (?:maximum power|pmax))(?: imp)?)(?:\s*\(a\))?$/i],
  ['pmax_w', 'W', /^(?:pmax|power output|(?:maximum|rated) power)(?:\s*\((?:w|pmax)\))?$/i],
] as const;

type PvQuantityKey = (typeof quantities)[number][0];
type Reference = { cell_c: number; irradiance_w_m2: number; spectrum: 'AM1.5G' };
type ModuleObservation = {
  key: PvQuantityKey;
  value: number;
  unit: 'V' | 'A' | 'W';
  reference: Reference;
};
type TrackerObservation = { key: string; tracker: string } & (
  | { member: 'terminal_ids'; terminals: string[] }
  | { member: 'input_sharing'; permission: 'permitted' | 'prohibited' }
  | { member: 'absolute_voc_v' | 'max_isc_a'; value: number }
  | {
      member: 'terminal_limit';
      terminal: string;
      quantity: 'max_isc_a' | 'max_imp_a';
      value: number;
    }
  | {
      member: 'conditional_power';
      battery_v: number;
      value: number;
      clipping: 'permitted' | 'prohibited';
    }
  | {
      member: 'operating_range';
      min: number;
      max: number;
      basis: 'voc_envelope' | 'vmp_envelope';
    }
  | {
      member: 'start_headroom_v' | 'run_headroom_v' | 'restart_headroom_v' | 'max_imp_a';
      value: number;
    }
);
type ControllerObservation = { key: string; controller_limit: keyof PvControllerLimits } & (
  { unit: 'A' | 'W'; value: number } | { value: boolean }
);
type Observation =
  ModuleObservation | TrackerObservation | PvSupplement | PvPhysicalLimit | ControllerObservation;
type ObservationResult = { key: string; observation?: Observation; reason?: string };

export function referenceCondition(text: string): Reference | undefined {
  // Engineering values come from the three explicitly declared premises. The
  // STC abbreviation alone establishes neither their values nor their scope.
  const basis = /^(?:stc|standard test conditions)\s*:\s*(.+)$/i.exec(text);
  if (!basis) return undefined;
  const parts = basis[1].split(/[,;]/).map((part) => part.trim());
  if (parts.length !== 3) return undefined;
  const cell = parts
    .map((part) => /^(-?\d+(?:\.\d+)?)\s*(?:°\s*c|degc)\s+(?:module|cell) temperature$/i.exec(part))
    .filter(Boolean);
  const light = parts
    .map((part) => /^(\d+(?:\.\d+)?)\s*w\s*\/\s*m(?:²|2)\s+irradiance$/i.exec(part))
    .filter(Boolean);
  const spectrum = parts.filter((part) =>
    /^am\s*1\.5\s*g\s+spectrum(?: according to (?:en|iec)\s+60904-3)?$/i.test(part),
  );
  if (cell.length !== 1 || light.length !== 1 || spectrum.length !== 1) return undefined;
  const cellC = Number(cell[0]![1]);
  const irradiance = Number(light[0]![1]);
  if (!Number.isFinite(cellC) || !Number.isFinite(irradiance) || irradiance <= 0) return undefined;
  return { cell_c: cellC, irradiance_w_m2: irradiance, spectrum: 'AM1.5G' };
}

function exactSourceFact(fact: QualifiedFactArtifact) {
  const m = fact.metadata;
  return (
    ['exact', 'structurally_supported'].includes(fact.qualification_state ?? '') &&
    ['exact_product', 'exact_mpn_or_sku', 'exact_sku'].includes(m.applicability.kind) &&
    !!m.applicability.value &&
    !!fact.evidence?.some((item) => item.role === 'value' && item.locator) &&
    !m.revision_context &&
    !m.duration &&
    !m.temperature_context &&
    !m.derivation &&
    m.derived_value === undefined &&
    !fact.human_source
  );
}

function sourceConditions(fact: QualifiedFactArtifact) {
  return [
    ...(fact.metadata.conditions ?? []),
    ...(fact.evidence
      ?.filter(
        (item) =>
          (item.role === 'context' || item.role === 'qualifier') &&
          !isQualificationProvenance(item, fact),
      )
      .map((item) => item.text ?? '') ?? []),
  ];
}

/** Retain the measured slope when the source gives no validity domain. A
 * generic PDF review marker or editorial revision notice supplies no electrical
 * condition. Any actual material context keeps the normal scoped interpretation. */
function publishedCoefficientObservation(
  fact: QualifiedFactArtifact,
  exactPowerOwner = false,
): ObservationResult | undefined {
  const label = fact.metadata.source_label?.trim();
  if (!label || !exactSourceFact(fact)) return;
  const conditions = sourceConditions(fact).filter(
    (text) => !/^\*?specifications subject to technical changes and tests\.?$/i.test(text.trim()),
  );
  const alternatives = fact.metadata.alternative_interpretations;
  if (
    alternatives?.length &&
    (!fact.evidence?.some(({ role, locator }) => role === 'value' && locator?.kind === 'pdf') ||
      alternatives.some(
        (reason) =>
          reason !== 'Source note scope is unresolved.' &&
          reason !==
            'Model-owned specification row; measurement conditions and document-level applicability require review.',
      ))
  )
    return;
  const cleanFact = {
    ...fact,
    metadata: { ...fact.metadata, alternative_interpretations: undefined },
  };
  const read = readPvSupplement(
    cleanFact,
    exactPowerOwner ? 'Temperature coefficient of maximum power' : label,
    conditions,
    true,
    false,
    true,
  );
  return read?.observation?.supplement === 'coefficient' && !read.observation.cell_domain_c
    ? read
    : undefined;
}

/** An unqualified “power” label is ambiguous outside an exact PV nameplate.
 * The independent Pmax row supplies quantity identity within that publication.
 * It supplies neither a cell-temperature domain nor extrapolation permission. */
function sharesPvPowerReference(
  fact: QualifiedFactArtifact,
  candidates: readonly QualifiedFactArtifact[],
) {
  return (
    /^temperature coefficient (?:of|for) power$/i.test(fact.metadata.source_label?.trim() ?? '') &&
    !!fact.document_extraction &&
    candidates.some(
      (base) =>
        base.document_extraction?.digest === fact.document_extraction?.digest &&
        base.source_capture.digest === fact.source_capture.digest &&
        base.metadata.applicability.kind === fact.metadata.applicability.kind &&
        base.metadata.applicability.value === fact.metadata.applicability.value &&
        readPvObservation(base)?.observation?.key === 'pmax_w',
    )
  );
}

const controllerQuantities = {
  'maximum aggregate input power': ['maximum_total_input_w', 'W'],
  'maximum aggregate operating current': ['maximum_total_operating_a', 'A'],
  'maximum aggregate short-circuit current': ['maximum_total_isc_a', 'A'],
  'maximum battery backfeed current': ['maximum_battery_backfeed_a', 'A'],
} as const;

function controllerObservation(fact: QualifiedFactArtifact): ObservationResult | undefined {
  const view = reviewedStructureView(fact);
  const heading = /^pv controller: (.+)$/i
    .exec(view.metadata.source_label?.trim() ?? '')?.[1]
    .toLowerCase();
  if (!heading) return undefined;
  const quantity = Object.hasOwn(controllerQuantities, heading)
    ? controllerQuantities[heading as keyof typeof controllerQuantities]
    : undefined;
  const member =
    quantity?.[0] ??
    (heading === 'tracker electrical isolation'
      ? 'tracker_inputs_isolated'
      : heading === 'output power clipping'
        ? 'output_clipping'
        : undefined);
  if (!member) return undefined;
  const key = 'controller.' + member;
  if (
    !exactSourceFact(view) ||
    view.metadata.alternative_interpretations?.length ||
    sourceConditions(view).some(
      (entry) => !/^pv controller (?:ratings|specifications)$/i.test(entry),
    )
  )
    return {
      key,
      reason: 'Controller-wide duties need an exact, independently applicable source assertion.',
    };
  const text = String(view.metadata.raw_value).trim();
  const unit = view.metadata.source_unit?.toUpperCase();
  if (quantity) {
    const measured = /^(\d+(?:\.\d+)?)\s*([AW])$/i.exec(text);
    const value = Number(measured?.[1]);
    if (
      !measured ||
      !Number.isFinite(value) ||
      measured[2].toUpperCase() !== quantity[1] ||
      (unit && unit !== quantity[1]) ||
      (member === 'maximum_total_input_w' && value <= 0)
    )
      return { key, reason: 'An exact controller-wide value needs its published units and scope.' };
    return { key, observation: { key, controller_limit: member, value, unit: quantity[1] } };
  }
  const declarations =
    member === 'tracker_inputs_isolated'
      ? ['Tracker inputs electrically isolated', 'Tracker inputs electrically common']
      : ['Power clipping permitted', 'Power clipping prohibited'];
  const position = declarations.findIndex(
    (assertion) => assertion.toLowerCase() === text.toLowerCase(),
  );
  return !unit && position >= 0
    ? { key, observation: { key, controller_limit: member, value: position === 0 } }
    : { key, reason: 'Positive and negative controller claims need an explicit source statement.' };
}

function trackerDutyObservation(source: QualifiedFactArtifact): ObservationResult | undefined {
  const fact = reviewedStructureView(source);
  const header = /^(?:pv tracker|tracker|mppt) ([a-z0-9][a-z0-9._-]*): (.+)$/i.exec(
    fact.metadata.source_label?.trim() ?? '',
  );
  if (!header) return undefined;
  const tracker = header[1].toLowerCase();
  const terminal =
    /^terminal ([a-z0-9][a-z0-9._-]*) maximum (operating|short-circuit) current$/i.exec(header[2]);
  const load = /^maximum array reference power$/i.test(header[2]);
  if (!terminal && !load) return undefined;
  const terminalId = terminal?.[1].toLowerCase();
  const quantity = terminal?.[2].toLowerCase() === 'operating' ? 'max_imp_a' : 'max_isc_a';
  const value = String(fact.metadata.raw_value).trim();
  const powerRow = load
    ? /^(\d+(?:\.\d+)?)\s*W for (\d+(?:\.\d+)?)\s*V battery class;\s*clipping (permitted|prohibited)$/i.exec(
        value,
      )
    : null;
  const battery = Number(powerRow?.[2]);
  const key = `trackers.${tracker}.${terminal ? `terminal.${terminalId}.${quantity}` : `conditional_power.${battery}`}`;
  if (
    !exactSourceFact(fact) ||
    fact.metadata.alternative_interpretations?.length ||
    sourceConditions(fact).some(
      (context) => !/^pv (?:input|tracker) specifications$/i.test(context),
    )
  )
    return { key, reason: 'Exact tracker and condition scope are required.' };
  const unit = fact.metadata.source_unit?.toUpperCase();
  if (terminalId) {
    const matched = /^(\d+(?:\.\d+)?)\s*A$/i.exec(value);
    const current = Number(matched?.[1]);
    return current > 0 && Number.isFinite(current) && (!unit || unit === 'A')
      ? {
          key,
          observation: {
            key,
            tracker,
            member: 'terminal_limit',
            terminal: terminalId,
            quantity,
            value: current,
          },
        }
      : {
          key,
          reason: 'A physical input current must carry its exact terminal, quantity and units.',
        };
  }
  const power = Number(powerRow?.[1]);
  if (
    !powerRow ||
    battery <= 0 ||
    !Number.isFinite(battery) ||
    power <= 0 ||
    !Number.isFinite(power) ||
    (unit && unit !== 'W')
  )
    return {
      key,
      reason:
        'The source must establish battery class, reference power, and explicit clipping permission.',
    };
  return {
    key,
    observation: {
      key,
      tracker,
      member: 'conditional_power',
      battery_v: battery,
      value: power,
      clipping: powerRow[3].toLowerCase() === 'permitted' ? 'permitted' : 'prohibited',
    },
  };
}

function trackerObservation(
  fact: QualifiedFactArtifact,
  label: string,
): ObservationResult | undefined {
  const match =
    /^(?:pv )?tracker ([a-z0-9][a-z0-9._-]*)\s*[:–-]\s*(terminals|input terminals|(?:absolute|maximum) open[- ]circuit voltage|max(?:imum)? short[- ]circuit current)$/i.exec(
      label,
    );
  if (!match) return undefined;
  const tracker = match[1].toLowerCase();
  const name = match[2].toLowerCase();
  const member = name.endsWith('terminals')
    ? 'terminal_ids'
    : name.endsWith('voltage')
      ? 'absolute_voc_v'
      : 'max_isc_a';
  const key = `trackers.${tracker}.${member}`;
  if (
    !exactSourceFact(fact) ||
    fact.metadata.alternative_interpretations?.length ||
    sourceConditions(fact).some(
      (text) => !/^(?:pv (?:input|tracker) specifications|electrical specifications)$/i.test(text),
    )
  )
    return {
      key,
      reason: 'An exact, independently qualified and applicable tracker row is required.',
    };
  const raw = String(fact.metadata.raw_value).trim();
  if (member === 'terminal_ids') {
    const terminals = raw.split(',').map((terminal) => terminal.trim().toLowerCase());
    if (
      !terminals.every((terminal) => /^[a-z0-9][a-z0-9._-]*$/.test(terminal)) ||
      new Set(terminals).size !== terminals.length
    )
      return {
        key,
        reason: 'Exact terminal identifiers and their tracker relationship are incomplete.',
      };
    return { key, observation: { key, tracker, member, terminals: terminals.sort() } };
  }
  const number = /^(\d+(?:\.\d+)?)\s*([VA])?$/i.exec(raw);
  const unit = member === 'absolute_voc_v' ? 'V' : 'A';
  const value = Number(number?.[1]);
  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    (number?.[2] ?? fact.metadata.source_unit)?.toUpperCase() !== unit ||
    (fact.metadata.source_unit && fact.metadata.source_unit.toUpperCase() !== unit)
  )
    return { key, reason: 'A positive and explicitly unit-bearing tracker limit is required.' };
  return { key, observation: { key, tracker, member, value } };
}

function trackerOperatingObservation(
  fact: QualifiedFactArtifact,
  label: string,
  sourceBasis: boolean,
): ObservationResult | undefined {
  const scope = /^(?:(?:pv )?tracker|mppt)\s+#?([a-z0-9][a-z0-9._-]*)\s*[:–-]\s*(.+)$/i.exec(label);
  if (!scope) return undefined;
  const tracker = scope[1].toLowerCase();
  const description = scope[2].toLowerCase();
  const range = /^(voc|vmp) (?:operating voltage range|operating range)$/i.exec(description);
  const publishedBasis = sourceBasis ? readPublishedPvOperatingBasis(label) : undefined;
  const headroom =
    /^(?:pv )?(startup|start|running|run|restart) voltage above (?:the )?battery(?: voltage)?$/i.exec(
      description,
    );
  const current = /^(?:maximum|max) (?:operating input current|mpp current)$/i.test(description);
  const sharing =
    sourceBasis &&
    /^(?:parallel strings|parallel input operation|simultaneous input use)$/i.test(description);
  const mode = headroom?.[1].replace('startup', 'start').replace('running', 'run');
  const modeMembers = {
    start: 'start_headroom_v',
    run: 'run_headroom_v',
    restart: 'restart_headroom_v',
  } as const;
  const member = (sourceBasis ? publishedBasis : range)
    ? 'operating_range'
    : mode
      ? modeMembers[mode as keyof typeof modeMembers]
      : current
        ? 'max_imp_a'
        : sharing
          ? 'input_sharing'
          : undefined;
  if (!member) return undefined;
  const key = `trackers.${tracker}.${member}`;
  if (
    !exactSourceFact(fact) ||
    fact.metadata.alternative_interpretations?.length ||
    sourceConditions(fact).some(
      (text) => !/^(?:pv (?:input|tracker) specifications|electrical specifications)$/i.test(text),
    )
  )
    return { key, reason: 'The named tracker and condition scope need exact source evidence.' };
  const raw = String(fact.metadata.raw_value).trim();
  const unit = fact.metadata.source_unit?.toUpperCase();
  if (sharing) {
    if (unit || !/^(?:permitted|allowed|prohibited|not allowed|not permitted)$/i.test(raw))
      return {
        key,
        reason: 'The source must explicitly permit or prohibit parallel use on this named tracker.',
      };
    return {
      key,
      observation: {
        key,
        tracker,
        member: 'input_sharing',
        permission: /^(?:allowed|permitted)$/i.test(raw) ? 'permitted' : 'prohibited',
      },
    };
  }
  if (publishedBasis) {
    const published = readPublishedPvOperatingVoltage(
      label,
      fact.metadata.raw_value,
      fact.metadata.source_unit,
    );
    return published
      ? { key, observation: { key, member: 'operating_range', ...published } }
      : { key, reason: 'An ordered DC voltage interval with its published basis is required.' };
  }
  if (range) {
    const measured =
      /^(\d+(?:\.\d+)?)\s*(V(?:DC)?)?\s*(?:to|[–-])\s*(\d+(?:\.\d+)?)\s*(V(?:DC)?)?$/i.exec(raw);
    const min = Number(measured?.[1]);
    const max = Number(measured?.[3]);
    if (
      !measured ||
      ![min, max].every((value) => Number.isFinite(value) && value > 0) ||
      min >= max ||
      !(measured[2] || measured[4] || unit) ||
      (unit && !/^V(?:DC)?$/.test(unit))
    )
      return {
        key,
        reason: 'An ordered DC voltage interval with its published basis is required.',
      };
    return {
      key,
      observation: {
        key,
        tracker,
        member: 'operating_range',
        min,
        max,
        basis: range[1] === 'voc' ? 'voc_envelope' : 'vmp_envelope',
      },
    };
  }
  const measured = /^(\d+(?:\.\d+)?)\s*(V(?:DC)?|A(?:DC)?)?$/i.exec(raw);
  const value = Number(measured?.[1]);
  const unitPattern = current ? /^A(?:DC)?$/i : /^V(?:DC)?$/i;
  if (
    !measured ||
    !Number.isFinite(value) ||
    value <= 0 ||
    !unitPattern.test(measured[2] ?? unit ?? '') ||
    (unit && !unitPattern.test(unit))
  )
    return { key, reason: 'A valid tracker limit with explicitly applicable units is required.' };
  return {
    key,
    observation: {
      key,
      tracker,
      member: member as Exclude<typeof member, 'operating_range' | 'input_sharing'>,
      value,
    },
  };
}

const isExtendedMember = (member: string) =>
  isPvPhysicalMember(member) ||
  /^(?:coefficients\.|uncertainty_fraction\.)|\.(?:operating_range|start_headroom_v|run_headroom_v|restart_headroom_v|max_imp_a|input_sharing)$/.test(
    member,
  );

function readPvObservation(
  fact: QualifiedFactArtifact,
  extended = false,
  sourceBasis = false,
  coefficientDomain?: string,
): ObservationResult | undefined {
  const metadata = fact.metadata;
  const label = metadata.source_label?.trim().replace(/\s+/g, ' ');
  if (!label) return undefined;
  const inline = /^(.*?)\s+\(((?:stc|standard test conditions)\s*:.+)\)$/i.exec(label);
  const quantity = quantities.find(([, , pattern]) => pattern.test(inline?.[1] ?? label));
  if (!quantity)
    return (
      trackerObservation(fact, label) ??
      (sourceBasis
        ? readPvPhysicalLimit(fact, label, sourceConditions(fact), exactSourceFact(fact))
        : undefined) ??
      (extended
        ? (readPvSupplement(
            fact,
            label,
            [...sourceConditions(fact), ...(coefficientDomain ? [coefficientDomain] : [])],
            exactSourceFact(fact),
            sourceBasis,
          ) ?? trackerOperatingObservation(fact, label, sourceBasis))
        : undefined)
    );
  const [key, unit] = quantity;
  const scope = new Set([...sourceConditions(fact), ...(inline ? [inline[2]] : [])]);
  const references = [...scope].map(referenceCondition).filter((item): item is Reference => !!item);
  // Generic labels such as Maximum Power also occur on other equipment.
  // Only an explicit reference statement or a PV-specific quantity enters this path.
  if (key === 'pmax_w' && !references.length && !/^pmax$/i.test(label)) return undefined;
  // The PDF row qualifier flags generic publication review even when its PV
  // scope pass attaches an exact reference block. Admit only those two known
  // holds for proposal composition. The subsequent condition check still
  // withholds any actual note whose electrical meaning is unmodeled.
  const openInterpretation = metadata.alternative_interpretations?.some(
    (reason) =>
      !(
        fact.qualifier_version?.includes('pdf-pv-reference-context.v1') &&
        fact.evidence?.some(
          (item) =>
            item.context?.kind === 'source_semantic' && item.text && referenceCondition(item.text),
        ) &&
        [
          'Source note scope is unresolved.',
          'Model-owned specification row; measurement conditions and document-level applicability require review.',
        ].includes(reason)
      ),
  );
  if (!exactSourceFact(fact) || openInterpretation)
    return {
      key,
      reason:
        'Exact product scope and an independently located reference observation are required.',
    };

  if (
    !references.length ||
    references.some((ref) => deterministicSerialize(ref) !== deterministicSerialize(references[0]))
  )
    return {
      key,
      reason:
        'The published reference temperature, irradiance and spectrum are incomplete or conflicting.',
    };
  // A published revision notice remains in evidence. An unrecognized operating
  // restriction withholds the member because this reference schema cannot express it.
  if (
    [...scope].some(
      (text) =>
        !referenceCondition(text) &&
        !/^(?:(?:pv )?electrical (?:characteristics|specifications)|\*?specifications subject to technical changes and tests\.?)$/i.test(
          text,
        ),
    )
  )
    return { key, reason: 'A source condition falls outside the modeled PV reference conditions.' };

  const raw = String(metadata.raw_value).trim();
  const match = /^(\d+(?:\.\d+)?)\s*([VAW])?$/i.exec(raw);
  const nativeUnit = match?.[2] ?? metadata.source_unit;
  const value = Number(match?.[1]);
  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    nativeUnit?.toUpperCase() !== unit ||
    (metadata.source_unit && metadata.source_unit.toUpperCase() !== unit)
  )
    return {
      key,
      reason: 'A positive reference quantity and an unambiguous published unit are required.',
    };
  return { key, observation: { key, unit, value, reference: references[0] } };
}

/** Validity in a separate row applies only to its explicitly named
 * coefficient in the identical publication and applicability scope. Keep
 * both atomic rows as supporting evidence for the resulting coefficient. */
function publishedMeasurementContexts(facts: readonly QualifiedFactArtifact[]) {
  const observations = new Map<string, ObservationResult>();
  const groups = new Map<
    string,
    {
      coefficients: QualifiedFactArtifact[];
      domains: {
        fact: QualifiedFactArtifact;
        key: string;
        context?: string;
      }[];
    }
  >();
  for (const fact of facts) {
    const label = fact.metadata.source_label?.trim().replace(/\s+/g, ' ') ?? '';
    const domain = readPvCoefficientDomain(
      fact,
      label,
      sourceConditions(fact),
      exactSourceFact(fact),
    );
    const direct = domain ? undefined : readPvObservation(fact, true, true);
    if (direct?.key.startsWith('uncertainty_fraction.') && !readPvObservation(fact, true))
      observations.set(fact.id, direct);
    const key =
      domain?.key ?? (direct && direct.key.startsWith('coefficients.') ? direct.key : undefined);
    if (!key) continue;
    const owner = fact.metadata.applicability;
    const groupId = deterministicSerialize([
      fact.source_capture.digest,
      owner.kind,
      owner.value,
      key,
    ]);
    const group = groups.get(groupId) ?? { coefficients: [], domains: [] };
    if (domain) group.domains.push({ fact, ...domain });
    else group.coefficients.push(fact);
    groups.set(groupId, group);
  }
  for (const { coefficients, domains } of groups.values()) {
    if (!domains.length) continue;
    const contexts = new Set(domains.map((row) => row.context));
    const context = contexts.size === 1 ? domains[0].context : undefined;
    const reads = context
      ? coefficients.map((fact) => readPvObservation(fact, true, true, context))
      : [];
    const sameQuantity =
      reads.length &&
      reads.every((read) => read?.observation) &&
      new Set(reads.map((read) => deterministicSerialize(read?.observation))).size === 1;
    const result = sameQuantity
      ? reads[0]!
      : {
          key: domains[0].key,
          reason:
            'The published coefficient and its separate cell-temperature domain must agree within the same product and edition.',
        };
    for (const fact of [...coefficients, ...domains.map((row) => row.fact)])
      observations.set(fact.id, result);
  }
  return observations;
}

export function productionPvProposals(
  input: ProductionSemanticBridgeInput,
  extended = false,
  sourceBasis = false,
  controllerLimits = false,
  retainCoefficientObservations = false,
  retainPowerCoefficient = false,
): SemanticProposal[] {
  const groups = new Map<
    string,
    { fact: QualifiedFactArtifact; read: NonNullable<ReturnType<typeof readPvObservation>> }[]
  >();
  const measured = sourceBasis
    ? publishedMeasurementContexts(input.facts)
    : new Map<string, ObservationResult>();
  const observed = new Set<string>();
  const observedPower = new Set<string>();
  for (const fact of input.facts) {
    const ownedPower = retainPowerCoefficient && sharesPvPowerReference(fact, input.facts);
    const coefficient =
      retainCoefficientObservations && !measured.has(fact.id)
        ? publishedCoefficientObservation(fact, ownedPower)
        : undefined;
    if (coefficient) {
      observed.add(fact.id);
      if (ownedPower) observedPower.add(fact.id);
    }
    const read =
      measured.get(fact.id) ??
      coefficient ??
      readPvObservation(fact, extended, sourceBasis) ??
      (controllerLimits
        ? (controllerObservation(fact) ?? trackerDutyObservation(fact))
        : undefined);
    if (read) groups.set(read.key, [...(groups.get(read.key) ?? []), { fact, read }]);
  }
  const scoped = [...groups.values()].flat().filter(({ read }) => read.observation);
  const referenceGroups = new Set(
    scoped.flatMap(({ read }) =>
      read.observation && 'reference' in read.observation
        ? [deterministicSerialize(read.observation.reference)]
        : [],
    ),
  );
  const baseRows = scoped.filter(({ read }) => !isExtendedMember(read.key));
  const editions = new Set(
    (baseRows.length ? baseRows : scoped).map(({ fact }) => fact.source_capture.digest),
  );
  const hasReference = (fact: QualifiedFactArtifact, quantity: keyof typeof pvReferenceMembers) =>
    baseRows.some(
      ({ fact: referenceFact, read }) =>
        read.key === pvReferenceMembers[quantity] &&
        fact.source_capture.digest === referenceFact.source_capture.digest,
    );
  const hasModuleReference = (fact: QualifiedFactArtifact) =>
    baseRows.some(
      ({ fact: referenceFact, read }) =>
        read.observation &&
        'reference' in read.observation &&
        fact.source_capture.digest === referenceFact.source_capture.digest,
    );
  const terminalOwners = new Map<string, Set<string>>();
  for (const { read } of scoped) {
    const item = read.observation;
    if (!item || !('member' in item) || item.member !== 'terminal_ids') continue;
    for (const terminal of item.terminals) {
      const owners = terminalOwners.get(terminal) ?? new Set<string>();
      owners.add(item.tracker);
      terminalOwners.set(terminal, owners);
    }
  }
  const competingTrackers = new Set(
    [...terminalOwners.values()]
      .filter((owners) => owners.size > 1)
      .flatMap((owners) => [...owners]),
  );
  return [...groups].map(([member, entries]) => {
    const ordered = [...entries].sort((a, b) => a.fact.id.localeCompare(b.fact.id));
    const usable = ordered.filter(({ read, fact }) => {
      const item = read.observation;
      return (
        item &&
        editions.has(fact.source_capture.digest) &&
        (!('supplement' in item) || hasReference(fact, item.quantity)) &&
        (!('physical_limit' in item) || hasModuleReference(fact)) &&
        (!('member' in item) ||
          !['input_sharing', 'terminal_limit', 'conditional_power'].includes(item.member) ||
          baseRows.some(
            ({ fact: baseFact, read: base }) =>
              base.key === `trackers.${item.tracker}.terminal_ids` &&
              baseFact.source_capture.digest === fact.source_capture.digest &&
              (item.member !== 'terminal_limit' ||
                (base.observation &&
                  'terminals' in base.observation &&
                  base.observation.terminals.includes(item.terminal))),
          ))
      );
    });
    const meanings = new Set(usable.map(({ read }) => deterministicSerialize(read.observation)));
    const trackerMember = member.startsWith('trackers.');
    const controllerMember = member.startsWith('controller.');
    const trackerDuty = trackerMember && /\.(?:terminal|conditional_power)\./.test(member);
    const retainsCoefficient = ordered.some(({ fact }) => observed.has(fact.id));
    const terminalConflict = usable.some(({ read }) => {
      const item = read.observation;
      return (
        item &&
        'member' in item &&
        item.member === 'terminal_ids' &&
        competingTrackers.has(item.tracker)
      );
    });
    const conflicting =
      meanings.size > 1 || terminalConflict || (!trackerMember && referenceGroups.size > 1);
    const needsCompleteScope =
      sourceBasis &&
      (retainsCoefficient ||
        isPvPhysicalMember(member) ||
        trackerDuty ||
        /\.(?:operating_range|input_sharing)$/.test(member));
    const canCompose =
      !!usable.length &&
      !conflicting &&
      editions.size === 1 &&
      (!needsCompleteScope || usable.length === ordered.length);
    const support = canCompose ? usable : ordered;
    const refs = support.map(({ fact }) =>
      artifactReference('qualified_fact', fact, fact.id, fact.schema_version),
    );
    const evidence = support.flatMap(({ fact }) =>
      [
        fact.source_capture,
        fact.document_extraction,
        fact.source_acquisition,
        ...(fact.evidence?.flatMap((item) =>
          item.source_reference ? [item.source_reference] : [],
        ) ?? []),
      ].filter((item) => item !== undefined),
    );
    const reason = conflicting
      ? 'Competing published quantities, terminal owners or reference conditions require review.'
      : editions.size > 1
        ? 'Independent publications need edition reconciliation before composition.'
        : canCompose
          ? retainsCoefficient
            ? 'The publication identifies the coefficient and its unit. Its cell-temperature validity domain is unasserted and operating use remains unresolved.'
            : `PV member ${member} has an exact publication owner and modeled source scope.`
          : [
              ...new Set(
                support.map(
                  ({ read }) =>
                    read.reason ??
                    'The member needs its applicable quantity and basis from the same publication.',
                ),
              ),
            ].join(' ');
    const body: Omit<SemanticProposal, 'id'> = {
      schema_version: PRODUCTION_SCHEMA_VERSION,
      artifact_kind: 'semantic_proposal' as const,
      target: canCompose
        ? 'engineering_profile'
        : controllerMember
          ? `engineering_profile.pv_controller_limits.${member.slice('controller.'.length)}`
          : `engineering_profile.${trackerMember ? '' : 'pv.'}${member}`,
      disposition: canCompose
        ? ('mapped' as const)
        : conflicting
          ? ('conflicting' as const)
          : ('unresolved' as const),
      ...(canCompose ? { proposed_value: usable[0].read.observation as unknown as JsonValue } : {}),
      fact_refs: refs,
      evidence_refs: [
        ...new Map(evidence.map((ref) => [`${ref.kind}:${ref.digest}`, ref])).values(),
      ].sort((a, b) => a.digest.localeCompare(b.digest)),
      input_artifact_digests: [
        artifactDigest(input.reconciliation),
        ...refs.map((ref) => ref.digest),
      ].sort(),
      provenance: {
        method: 'rule' as const,
        rule_version:
          controllerMember || trackerDuty
            ? PV_CONTROLLER_COMPOSITION_REVISION
            : ordered.some(({ fact }) => measured.has(fact.id))
              ? PV_MEASUREMENT_CONTEXT_REVISION
              : ordered.some(({ fact }) => observedPower.has(fact.id))
                ? PV_POWER_COEFFICIENT_OBSERVATION_REVISION
                : retainsCoefficient
                  ? PV_COEFFICIENT_OBSERVATION_REVISION
                  : sourceBasis && (isPvPhysicalMember(member) || member.endsWith('.input_sharing'))
                    ? PV_PHYSICAL_COMPOSITION_REVISION
                    : sourceBasis && trackerMember && member.endsWith('.operating_range')
                      ? PV_BASIS_COMPOSITION_REVISION
                      : isExtendedMember(member)
                        ? PV_LIMITS_COMPOSITION_REVISION
                        : PV_COMPOSITION_REVISION,
        rationale: reason,
      },
    };
    return { ...body, id: `semantic-proposal.${artifactDigest(body).slice(7, 31)}` };
  });
}

/** Replayed from atomic product facts for both candidate assembly and promotion
 * validation. Each reference value retains its own source locator and evidence ID. */
export function composeProductionPvProfile(
  identity: ProductIdentity,
  componentId: string,
  facts: readonly ProductFact[],
  sources: readonly ProductSource[],
): EngineeringProfile {
  if (!identity.model || !facts.length)
    throw Error('PV reference requires an exact product and source facts.');
  const model = identity.model;
  const pv: PvReference = {};
  const profile: EngineeringProfile = {
    schema_version: 'engineering-profile.v1',
    component_id: componentId,
    model,
    manufacturer_revision: null,
    evidence: [],
  };
  const members = new Map<string, Observation>();
  const trackers = new Map<string, PvTracker>();
  const referenceEvidence: string[] = [];
  const sourceEditions = new Set<string>();
  const measured = publishedMeasurementContexts(
    facts
      .filter((fact) => fact.normalization?.method_version === PV_MEASUREMENT_CONTEXT_REVISION)
      .flatMap((fact) => (fact.pv_reference_source ? [fact.pv_reference_source] : [])),
  );
  const retainedFacts = facts.flatMap((fact) =>
    fact.pv_reference_source ? [fact.pv_reference_source] : [],
  );
  let reference: Reference | undefined;
  for (const fact of facts) {
    const qualified = fact.pv_reference_source;
    const source = sources.find((item) => item.id === fact.source_id);
    const sourceBasis = [PV_BASIS_COMPOSITION_REVISION, PV_PHYSICAL_COMPOSITION_REVISION].includes(
      fact.normalization?.method_version ?? '',
    );
    const controllerRevision =
      fact.normalization?.method_version === PV_CONTROLLER_COMPOSITION_REVISION;
    const observation =
      qualified &&
      (controllerRevision
        ? (controllerObservation(qualified) ?? trackerDutyObservation(qualified))
        : fact.normalization?.method_version === PV_COEFFICIENT_OBSERVATION_REVISION
          ? publishedCoefficientObservation(qualified)
          : fact.normalization?.method_version === PV_POWER_COEFFICIENT_OBSERVATION_REVISION
            ? publishedCoefficientObservation(
                qualified,
                sharesPvPowerReference(qualified, retainedFacts),
              )
            : (measured.get(qualified.id) ?? readPvObservation(qualified, true, sourceBasis))
      )?.observation;
    const owner = qualified?.metadata.applicability;
    const expected = owner?.kind === 'exact_product' ? model : identity.manufacturer_part_number;
    const cited = qualified?.evidence?.find((item) => item.role === 'value' && item.locator);
    if (
      !qualified ||
      (controllerRevision &&
      qualified.human_source?.statement.mapping?.kind === 'component_structure'
        ? reviewedStructureView(qualified) === qualified
        : validateQualifiedFact(qualified).length) ||
      !observation ||
      !source ||
      source.applicability !== 'direct_identity' ||
      typeof source.content_hash !== 'string' ||
      owner?.value !== expected ||
      !cited ||
      source.id !== `production-source.${qualified.source_capture.digest.slice(7, 31)}`
    )
      throw Error('PV member could not replay its exact publication and product scope.');
    const earlier = members.get(observation.key);
    sourceEditions.add(qualified.source_capture.digest);
    if (sourceEditions.size !== 1)
      throw Error('PV reference cannot combine independently scoped publications.');
    if (
      (earlier && deterministicSerialize(earlier) !== deterministicSerialize(observation)) ||
      ('reference' in observation &&
        reference &&
        deterministicSerialize(reference) !== deterministicSerialize(observation.reference))
    )
      throw Error('Competing reference observations require source review.');
    members.set(observation.key, observation);
    const id = qualified.id;
    if (profile.evidence.some((entry) => entry.id === id))
      throw Error('Duplicate PV reference evidence.');
    profile.evidence.push({
      id,
      source_url: source.uri,
      publisher: source.publisher,
      model,
      manufacturer_revision: null,
      retrieved_at: source.retrieved_at,
      locator: deterministicSerialize(cited.locator),
      source_digest: source.content_hash.replace(/^sha256:/, ''),
      statement: qualified.metadata.source_wording,
      conditions: [
        ...new Set([
          ...(qualified.metadata.conditions ?? []),
          ...(qualified.evidence
            ?.filter((e) => e.role === 'qualifier' && e.text)
            .map((e) => e.text!) ?? []),
        ]),
      ],
      origin: 'source_stated',
      rights: 'metadata_and_limited_facts_only',
    });
    if ('reference' in observation) {
      reference = observation.reference;
      referenceEvidence.push(id);
      // The closed quantity table couples each canonical member with its unit.
      Object.assign(pv, {
        [observation.key]: {
          value: observation.value,
          unit: observation.unit,
          evidence_ids: [...(pv[observation.key]?.evidence_ids ?? []), id].sort(),
        },
      });
    } else if ('supplement' in observation) {
      const quantity = observation.quantity;
      if (observation.supplement === 'coefficient') {
        pv.coefficients ??= {};
        pv.coefficients[quantity] = {
          value: observation.value,
          unit: observation.unit,
          ...(observation.cell_domain_c ? { cell_domain_c: observation.cell_domain_c } : {}),
          evidence_ids: [...(pv.coefficients[quantity]?.evidence_ids ?? []), id].sort(),
        };
      } else {
        pv.uncertainty_fraction ??= {};
        pv.uncertainty_fraction[quantity] = {
          value: observation.value,
          unit: 'fraction',
          evidence_ids: [...(pv.uncertainty_fraction[quantity]?.evidence_ids ?? []), id].sort(),
        };
      }
    } else if ('physical_limit' in observation) {
      Object.assign(pv, {
        [observation.key]: {
          value: observation.physical_limit,
          unit: observation.unit,
          evidence_ids: [...(pv[observation.key]?.evidence_ids ?? []), id].sort(),
        },
      });
    } else if ('controller_limit' in observation) {
      profile.pv_controller_limits ??= {};
      const member = observation.controller_limit;
      Object.assign(profile.pv_controller_limits, {
        [member]: {
          value: observation.value,
          ...('unit' in observation ? { unit: observation.unit } : {}),
          evidence_ids: [...(profile.pv_controller_limits[member]?.evidence_ids ?? []), id].sort(),
        },
      });
    } else {
      const entry: PvTracker = trackers.get(observation.tracker) ?? {
        id: observation.tracker,
        grouping_status: 'unresolved',
        evidence_ids: [],
      };
      if (observation.member === 'terminal_ids') {
        entry.terminal_ids = [...observation.terminals];
        entry.grouping_status = 'source_supported';
      } else if (observation.member === 'absolute_voc_v') {
        entry.absolute_voc_v = {
          value: observation.value,
          unit: 'V',
          evidence_ids: [...(entry.absolute_voc_v?.evidence_ids ?? []), id].sort(),
        };
      } else if (observation.member === 'input_sharing') {
        entry.input_sharing = observation.permission;
      } else if (observation.member === 'terminal_limit') {
        entry.terminal_limits ??= [];
        const terminal = entry.terminal_limits.find(({ id }) => id === observation.terminal) ?? {
          id: observation.terminal,
        };
        if (!entry.terminal_limits.includes(terminal)) entry.terminal_limits.push(terminal);
        const key = observation.quantity;
        terminal[key] = {
          value: observation.value,
          unit: 'A',
          evidence_ids: [...(terminal[key]?.evidence_ids ?? []), id].sort(),
        };
      } else if (observation.member === 'conditional_power') {
        entry.power_limits ??= [];
        const previous = entry.power_limits.find(
          ({ battery_nominal_v }) => battery_nominal_v.value === observation.battery_v,
        );
        const ids = [...(previous?.evidence_ids ?? []), id].sort();
        if (previous) {
          previous.evidence_ids = ids;
          previous.battery_nominal_v.evidence_ids = [...ids];
          previous.max_pmax_w.evidence_ids = [...ids];
        } else
          entry.power_limits.push({
            battery_nominal_v: { value: observation.battery_v, unit: 'V', evidence_ids: [...ids] },
            max_pmax_w: { value: observation.value, unit: 'W', evidence_ids: [...ids] },
            clipping: observation.clipping,
            evidence_ids: ids,
          });
      } else if (observation.member === 'operating_range') {
        entry.operating_min_v = {
          value: observation.min,
          unit: 'V',
          evidence_ids: [...(entry.operating_min_v?.evidence_ids ?? []), id].sort(),
        };
        entry.operating_max_v = {
          value: observation.max,
          unit: 'V',
          evidence_ids: [...(entry.operating_max_v?.evidence_ids ?? []), id].sort(),
        };
        entry.operating_max_basis = observation.basis;
        if (sourceBasis) entry.operating_max_basis_evidence = PV_OPERATING_BASIS_EVIDENCE;
      } else if (observation.member === 'max_isc_a' || observation.member === 'max_imp_a') {
        const member = observation.member;
        entry[member] = {
          value: observation.value,
          unit: 'A',
          evidence_ids: [...(entry[member]?.evidence_ids ?? []), id].sort(),
        };
      } else {
        const member = observation.member;
        entry[member] = {
          value: observation.value,
          unit: 'V',
          evidence_ids: [...(entry[member]?.evidence_ids ?? []), id].sort(),
        };
      }
      entry.evidence_ids.push(id);
      trackers.set(entry.id, entry);
    }
  }
  profile.evidence.sort((a, b) => a.id.localeCompare(b.id));
  if ([...members.values()].some((member) => 'physical_limit' in member) && !reference)
    throw Error('A PV physical limit requires identification with the same publication module.');
  for (const key of Object.keys({ ...pv.coefficients, ...pv.uncertainty_fraction })) {
    const quantity = key as keyof typeof pvReferenceMembers;
    // A coefficient or uncertainty has no meaning for a different reference
    // quantity. Validate this again when the composed field is replayed for write.
    if (!pv[pvReferenceMembers[quantity]])
      throw Error(`PV measurement supplement needs the matching ${quantity} source reference.`);
  }
  if (reference) {
    const evidenceIds = referenceEvidence.sort();
    // The canonical writer sorts mapping keys. Independent arrays keep YAML
    // serialization from ordering aliases before their anchors.
    pv.reference_cell_c = { value: reference.cell_c, unit: 'degC', evidence_ids: [...evidenceIds] };
    pv.irradiance_w_m2 = {
      value: reference.irradiance_w_m2,
      unit: 'W/m2',
      evidence_ids: [...evidenceIds],
    };
    pv.spectrum = { value: reference.spectrum, evidence_ids: [...evidenceIds] };
    profile.pv = pv;
  }
  if (trackers.size) {
    if (
      [...trackers.values()].some(
        (tracker) => tracker.input_sharing && !tracker.terminal_ids?.length,
      )
    )
      throw Error('Tracker input sharing requires exact terminal ownership.');
    profile.trackers = [...trackers.values()].sort((a, b) => a.id.localeCompare(b.id));
    for (const tracker of profile.trackers) {
      tracker.evidence_ids.sort();
      if (
        tracker.terminal_limits?.some(({ id }) => !tracker.terminal_ids?.includes(id)) ||
        (tracker.power_limits?.length && !tracker.terminal_ids?.length)
      )
        throw Error('Tracker duties require their exact named terminal inventory.');
      tracker.terminal_limits?.sort((a, b) => a.id.localeCompare(b.id));
      tracker.power_limits?.sort((a, b) => a.battery_nominal_v.value - b.battery_nominal_v.value);
    }
  }
  return parseEngineeringProfile(profile);
}
