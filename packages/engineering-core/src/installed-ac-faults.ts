import { acTerminalRating } from './ac-design-fitting.js';
import type { TerminalRatingResolver } from './terminal-rating-applicability.js';
import type {
  AcCoordinationRequirement,
  AcDesignRequirements,
  InstalledAcSystem,
  AcPowerAssistPublication,
  AcSourceMode,
  FittedAcConductor,
  FittedAcLead,
} from './ac-design-contracts.js';
import {
  acFaultBandContains,
  acFaultBandUnion,
  addAcFaultImpedance,
  solveAcSeriesFault,
  zeroAcBand,
} from './ac-fault-arithmetic.js';
import {
  acFaultConductors,
  type AcAutomaticFaultBasis,
  type AcFaultClass,
  type AcFaultExposureLimit,
  type AcFaultImpedance,
  type AcFaultResponse,
  type AcFaultStudy,
  type AcFaultStudyConditions,
  type AcProspectiveFault,
} from './ac-fault-contracts.js';
import type {
  ComponentLibraryRange as Range,
  ComponentLibraryRecord,
} from './component-library.js';
import { faultBand } from './dc-fault-network.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { acFaultQualification, type InterruptingApplication } from './installed-circuit.js';
import { statusOf } from './nominal-domain-semantics.js';
import { passportDigest } from './portable-json.js';
import {
  checkTimeCurrentConsistency,
  compareTimeCurrentSelectivity,
  timeCurrentLowerBoundAt,
  timeCurrentExtrema,
} from './protective-device-time-current.js';

export interface AcFaultEdge {
  id: string;
  from: string;
  to: string;
}
type Mode = AcFaultResponse['mode'];
type Bases = AcAutomaticFaultBasis;
type Case = Bases['cases'][number];
type Tap = NonNullable<Bases['return_taps']>[number];
type Points = Partial<Record<FittedAcConductor, string>>;
interface Port {
  instance_id: string;
  port_role: string;
  points: Points;
  expected_conductors?: readonly FittedAcConductor[];
}
export interface AcFaultFeed extends Port {
  mode: Mode;
  component_id: string;
  port_id?: string;
  state: 'available' | 'potential' | 'unavailable';
  frequency_hz?: Range;
  voltage_v?: Range;
  line_to_line_v?: Range;
  supports_second_line?: boolean;
  coordinated_peer?: {
    readonly feed: AcFaultFeed;
    readonly configuration_id: string;
    readonly primary_firmware_id: string;
    readonly secondary_firmware_id: string;
    readonly communication_component_id: string;
  };
}
export interface AcFaultProtection {
  instance_id: string;
  contact_id: string;
  application: InterruptingApplication;
  common_trip?: boolean;
}
interface Installation {
  basis: Bases;
  graph: readonly AcFaultEdge[];
  bonds: readonly AcFaultEdge[];
  ports: readonly Port[];
  feeds: readonly AcFaultFeed[];
  leads: ReadonlyMap<string, FittedAcLead>;
  records: ReadonlyMap<string, ComponentLibraryRecord>;
  terminal_rating?: TerminalRatingResolver;
  protective_contacts: ReadonlySet<string>;
  selectivity?: AcDesignRequirements['protection_selectivity'];
  protection: (mode: Mode, contact: string, joint: boolean) => AcFaultProtection | undefined;
  line_pair: (mode: Mode) => PassportStatus;
  project: (id: string) => boolean;
  route: (
    from: string | undefined,
    to: string | undefined,
    graph: readonly AcFaultEdge[],
  ) => AcFaultEdge[] | undefined;
  frequency_hz: number;
  ambient_c: number;
  active_mode?: AcSourceMode;
  open_contacts?: readonly AcFaultEdge[];
  parallel?: {
    configuration: AcCoordinationRequirement;
    link: NonNullable<InstalledAcSystem['coordination_link']>;
    primary_id: string;
    peer: AcFaultFeed;
  };
  assist?: {
    input: Port;
    output: Port;
    bypass: readonly AcFaultEdge[];
    bypass_poles?: 3;
    external_mode: Mode;
    supplemental: AcFaultFeed;
    blocking_publication?: AcPowerAssistPublication['input_fault_isolation'];
  };
}
interface Limit {
  withstand_a2s?: number;
  working_voltage_v?: number;
  maximum_clearing_s?: number;
}
interface Part {
  id: string;
  kind: 'conductor' | 'field_contact' | 'terminal' | 'relationship' | 'short_return' | 'fault';
  impedance?: AcFaultImpedance;
  limit?: Limit;
}
const unique = <T>(rows: readonly T[]) => (rows.length === 1 ? rows[0] : undefined);
const bound = (value: Range | undefined, number: number) =>
  !!value && value.min <= number && number <= value.max;
const compared = (ok: boolean | undefined): PassportStatus =>
  ok === undefined ? 'unresolved' : ok ? 'satisfied' : 'blocked';
const validExposure = (value: AcFaultExposureLimit | undefined) =>
  !!(
    value &&
    Number.isFinite(value.maximum_clearing_s) &&
    value.maximum_clearing_s > 0 &&
    Number.isFinite(value.maximum_a2s) &&
    value.maximum_a2s >= 0
  );
const validImpedance = (value: AcFaultImpedance | undefined) =>
  value && faultBand(value.resistance_ohm, 0) ? value : undefined;
const plus = (a: Range, length: number): Range => ({ min: a.min * length, max: a.max * length });
const intersects = (a: Range, b: Range) => a.max >= b.min && b.max >= a.min;

/** Optional diagnostic fields are absent from the receipt until established.
 * Finite-number and structural validation remain owned by the passport encoder. */
export function portableAcFaultReceipt(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(portableAcFaultReceipt);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) =>
      entry === undefined ? [] : [[key, portableAcFaultReceipt(entry)]],
    ),
  );
}

function physicalParts(input: Installation, edge: AcFaultEdge, tap?: Tap): Part[] {
  const { leads, records, basis } = input;
  const lead = leads.get(edge.id);
  if (!lead) {
    const slash = edge.id.indexOf('/');
    const instance = edge.id.slice(0, slash);
    const relationship = edge.id.slice(slash + 1);
    const row = unique(
      basis.passive_paths.filter(
        (p) => p.component_id === records.get(instance)?.id && p.relationship_id === relationship,
      ),
    );
    return [
      { id: edge.id, kind: 'relationship', impedance: validImpedance(row?.impedance), limit: row },
    ];
  }
  const cable = unique(
    basis.cables.filter(
      (p) =>
        p.cable_id === lead.cable_id &&
        p.area_mm2 === lead.leg.area_mm2 &&
        p.material === lead.leg.material,
    ),
  );
  const length = tap?.length_m ?? lead.leg.length_m;
  const r = cable?.resistance_ohm_per_m;
  const x = cable?.reactance_ohm_per_m;
  const impedance =
    Number.isFinite(length) &&
    length > 0 &&
    faultBand(r, 0) &&
    lead.leg.conductor_temperature_c !== undefined &&
    bound(basis.conductor_temperature_c, lead.leg.conductor_temperature_c)
      ? {
          resistance_ohm: plus(r, length),
          ...(faultBand(x, 0) ? { reactance_ohm: plus(x, length) } : {}),
        }
      : undefined;
  const ends = tap ? [lead[tap.lead_end]] : [lead.from, lead.to];
  return [
    {
      id: tap ? edge.id + '/' + tap.id : edge.id,
      kind: 'conductor',
      impedance,
      limit:
        lead.leg.thermal && input.project(lead.leg.thermal.assumption_id)
          ? { ...lead.leg.thermal, working_voltage_v: lead.leg.insulation_voltage_v }
          : undefined,
    },
    ...ends.flatMap((end): Part[] => {
      const record = records.get(end.endpoint_id);
      const point = record?.connection_points?.find((row) => row.id === end.point_id);
      const terminal =
        record && (input.terminal_rating ?? acTerminalRating)(record, point, input.ambient_c);
      const contacts = basis.field_contacts.filter(
        (row) =>
          row.mating_family === terminal?.mating_family && row.material === lead.leg.material,
      );
      const contact =
        end.mating_verified && end.mating_family === terminal?.mating_family
          ? unique(contacts)
          : undefined;
      return [
        {
          id: edge.id + '/' + end.endpoint_id + '/' + end.point_id,
          kind: 'field_contact',
          impedance: validImpedance(contact?.impedance),
          limit: contact,
        },
        { id: end.endpoint_id + '/' + end.point_id, kind: 'terminal', limit: terminal },
      ];
    }),
    ...(tap
      ? [
          {
            id: tap.id,
            kind: 'short_return' as const,
            impedance: validImpedance(tap.tap_impedance),
            limit: {
              withstand_a2s: tap.tap_withstand_a2s,
              maximum_clearing_s: tap.maximum_clearing_s,
              working_voltage_v: tap.working_voltage_v,
            },
          },
        ]
      : []),
  ];
}

/** The installed evaluator supplies the graph of validated leads and active
 * contacts. A bypass, alternate path or shared edge is not a series loop. */
function uniqueRoute(
  input: Installation,
  from: string | undefined,
  to: string | undefined,
  graph: readonly AcFaultEdge[],
) {
  const path = input.route(from, to, graph);
  if (
    path &&
    path.every(
      ({ id }) =>
        !input.route(
          from,
          to,
          graph.filter((edge) => edge.id !== id),
        ),
    )
  )
    return path;
}

function returnRoute(
  input: Installation,
  neutral: string | undefined,
  at: string,
  earth: boolean,
  graph: readonly AcFaultEdge[],
): { route: AcFaultEdge[]; bond_id?: string } | undefined {
  if (!earth) {
    const route = uniqueRoute(input, at, neutral, graph);
    if (route) return { route };
    return;
  }
  const options = input.bonds.flatMap((bond) =>
    [bond, { ...bond, from: bond.to, to: bond.from }].flatMap((edge) => {
      const pe = uniqueRoute(input, at, edge.from, graph);
      const n = uniqueRoute(input, edge.to, neutral, graph);
      return pe && n ? [{ route: [...pe, edge, ...n], bond_id: edge.id }] : [];
    }),
  );
  return unique(options);
}

function studyValid(
  input: Installation,
  study: AcFaultStudy | undefined,
  voltage: Range | undefined,
  frequency: Range | undefined,
) {
  return !!(
    study &&
    voltage &&
    frequency &&
    input.project(study.assumption_id) &&
    nonnegativeStudy(study) &&
    acFaultBandContains(study.working_voltage_v, voltage) &&
    acFaultBandContains(study.frequency_hz, frequency)
  );
}

function nonnegativeStudy(study: AcFaultStudy) {
  return (
    faultBand(study.prospective_a, 0) &&
    study.prospective_a.max > 0 &&
    faultBand(study.working_voltage_v, Number.MIN_VALUE) &&
    Number.isFinite(study.maximum_clearing_s) &&
    study.maximum_clearing_s > 0 &&
    (!study.let_through ||
      (validExposure(study.let_through) &&
        study.let_through.maximum_clearing_s <= study.maximum_clearing_s)) &&
    (!study.power_factor || (faultBand(study.power_factor, 0) && study.power_factor.max <= 1))
  );
}

function evaluateProtection(
  input: Installation,
  mode: Mode,
  faultClass: AcFaultClass,
  fault: AcProspectiveFault | undefined,
  frequency: Range | undefined,
  outgoing: readonly AcFaultEdge[],
  returning: readonly AcFaultEdge[],
  upstream: AcFaultStudy | undefined,
  electronic?: AcFaultExposureLimit,
  joint?: AcFaultStudy,
  useAssistContactApplications = !!joint,
) {
  const protective = (edges: readonly AcFaultEdge[]) =>
    edges.filter(({ id }) => input.protective_contacts.has(id)).reverse();
  const line = protective(outgoing);
  const second = faultClass === 'l1_l2' ? protective([...returning].reverse()) : [];
  const nearest = [line[0], second[0]].filter((row): row is AcFaultEdge => !!row);
  const required = faultClass === 'l1_l2' ? 2 : 1;
  const rows = nearest.map(({ id }) => input.protection(mode, id, useAssistContactApplications));
  const common =
    required === 1 ||
    (rows.length === 2 &&
      rows.every((row) => row?.common_trip) &&
      rows[0]?.instance_id === rows[1]?.instance_id);
  const qualification = (edge: AcFaultEdge) => {
    const application = input.protection(mode, edge.id, useAssistContactApplications)?.application;
    const clearing = application?.total_clearing;
    const isNearest = nearest.some(({ id }) => id === edge.id);
    const status = statusOf([
      acFaultQualification(application?.interruption, fault, 'interruption'),
      compared(
        application?.frequency_hz && frequency
          ? acFaultBandContains(application.frequency_hz, frequency)
          : undefined,
      ),
      compared(
        application && fault
          ? application.working_voltage_v >= fault.working_voltage_v.max
          : undefined,
      ),
      acFaultQualification(clearing, fault, 'clearing'),
      compared(clearing && fault ? clearing.maximum_s <= fault.maximum_clearing_s : undefined),
    ]);
    return { contact_id: edge.id, status, clearing: isNearest ? clearing : undefined };
  };
  const protections = [...line, ...second].map(qualification);
  // A known low clearing band must remain adverse even when another proof is missing.
  // Independent energy evidence may remain relevant even if no interruption is proven.
  const candidate = protections.filter(
    (row) =>
      row.clearing &&
      fault &&
      acFaultQualification(row.clearing, fault, 'clearing') === 'satisfied',
  );
  const qualifiedContact =
    nearest.length === required &&
    common &&
    nearest.every(({ id }) =>
      protections.some((row) => row.contact_id === id && row.status === 'satisfied'),
    );
  const clearing =
    candidate.length === required && common
      ? {
          maximum_a2s: Math.max(...candidate.map((row) => row.clearing!.maximum_a2s)),
          maximum_clearing_s: Math.max(...candidate.map((row) => row.clearing!.maximum_s)),
        }
      : undefined;
  const external = !nearest.length ? upstream : undefined;
  const independent = joint ?? external;
  const independentScope =
    independent &&
    fault &&
    studyValid(input, independent, fault.working_voltage_v, frequency) &&
    acFaultBandContains(independent.prospective_a, fault.prospective_a) &&
    !!fault.power_factor &&
    !!independent.power_factor &&
    acFaultBandContains(independent.power_factor, fault.power_factor) &&
    independent.dynamics === fault.dynamics &&
    fault.dynamics !== undefined;
  const published = independentScope ? independent.let_through : undefined;
  const exposure =
    published ??
    (joint ? undefined : (clearing ?? (validExposure(electronic) ? electronic : undefined)));
  const interruption = nearest.length
    ? compared(common && qualifiedContact ? true : common ? undefined : false)
    : compared(
        independent && fault && independentScope && published && fault.prospective_a.min > 0
          ? published.maximum_clearing_s <= fault.maximum_clearing_s &&
              independent.maximum_clearing_s <= fault.maximum_clearing_s
          : undefined,
      );
  return {
    protections,
    exposure,
    status: statusOf([
      ...protections.map(({ status }) => status),
      interruption,
      compared(joint ? (published ? true : undefined) : true),
    ]),
  };
}

interface ScopedParallelContactDuty {
  readonly fault: AcProspectiveFault;
  readonly frequency: Range;
  readonly checks: ReturnType<typeof evaluateProtection>['protections'];
}

/** The exact parallel study separately bounds each output and the shared
 * path through total clearing, including the allowed redistribution states.
 * Worst-case release and operation bounds use different current intervals. */
function parallelProtectionCoordination(
  input: Installation,
  mode: Mode,
  paths: readonly (readonly AcFaultEdge[])[],
  duties: ReadonlyMap<string, ScopedParallelContactDuty>,
  contextEstablished: boolean,
) {
  const pairs = paths.flatMap((path) => {
    const [downstream, ...upstream] = path
      .filter(({ id }) => input.protective_contacts.has(id))
      .reverse();
    return downstream ? upstream.map((contact) => [downstream.id, contact.id] as const) : [];
  });
  const bounds = (id: string, kind: 'latest_total_clearing' | 'earliest_operation') => {
    const duty = contextEstablished ? duties.get(id) : undefined;
    const contact = input.protection(mode, id, false);
    const publication = contact?.application.time_current;
    if (
      !duty ||
      !contact ||
      !publication ||
      publication.thermal_state !== 'throughout_application' ||
      !duty.checks.some((row) => row.contact_id === id && row.status === 'satisfied') ||
      !contact.application.frequency_hz ||
      !acFaultBandContains(contact.application.frequency_hz, duty.frequency) ||
      acFaultQualification(publication.conditions, duty.fault, 'clearing') !== 'satisfied' ||
      duty.fault.prospective_a.min <= 0
    )
      return null;
    const current = duty.fault.prospective_a;
    const conflict = checkTimeCurrentConsistency(current, publication);
    const times = timeCurrentExtrema(current, publication[kind]);
    const independentClearing = contact.application.total_clearing;
    const contradictory =
      conflict ||
      (kind === 'earliest_operation' &&
        times &&
        independentClearing &&
        times.max > independentClearing.maximum_s);
    return {
      contact_id: id,
      instance_id: contact.instance_id,
      component_id: input.records.get(contact.instance_id)?.id ?? null,
      prospective_a: current,
      prospective_fault: duty.fault,
      source_ref_ids: publication.source_ref_ids,
      locator: publication.locator,
      consistency_conflict: contradictory || null,
      time_s: contradictory ? null : (times ?? null),
    };
  };
  const seen = new Set<string>();
  const comparisons = pairs.flatMap(([downstream, upstream]) => {
    const key = JSON.stringify([downstream, upstream]);
    if (seen.has(key)) return [];
    seen.add(key);
    const release = bounds(downstream, 'latest_total_clearing');
    const operation = bounds(upstream, 'earliest_operation');
    const releaseTime = release?.time_s;
    const operationTime = operation?.time_s;
    const status: PassportStatus =
      !releaseTime || !operationTime
        ? 'unresolved'
        : releaseTime.max <= release!.prospective_fault.maximum_clearing_s &&
            releaseTime.max < operationTime.min
          ? 'satisfied'
          : releaseTime.min >= operationTime.max ||
              releaseTime.min > release!.prospective_fault.maximum_clearing_s
            ? 'blocked'
            : 'unresolved';
    return [
      {
        downstream_contact_id: downstream,
        upstream_contact_id: upstream,
        downstream_duty: release,
        upstream_duty: operation,
        status,
      },
    ];
  });
  if (!comparisons.length) return;
  return {
    version: 'installed-ac-time-current-coordination.v3' as const,
    authority: input.selectivity!.kind,
    scope: 'exact_parallel_output_studies',
    status: statusOf(comparisons.map(({ status }) => status)),
    comparisons,
  };
}

/** Each contact on the verified single-feed series line carries the same
 * prospective current. A verified common-trip line-to-line loop has two
 * matched poles per device. Joint contributions still require contact duties. */
function seriesProtectionCoordination(
  input: Installation,
  mode: Mode,
  faultClass: AcFaultClass,
  fault: AcProspectiveFault | undefined,
  frequency: Range | undefined,
  outgoing: readonly AcFaultEdge[],
  returning: readonly AcFaultEdge[],
  contextEstablished: boolean,
  joint: boolean,
) {
  const contacts = outgoing.filter(({ id }) => input.protective_contacts.has(id)).reverse();
  const returnContacts =
    faultClass === 'l1_l2' ? returning.filter(({ id }) => input.protective_contacts.has(id)) : [];
  const revised =
    !!input.selectivity && input.selectivity.version !== 'ac-protection-selectivity.v1';
  const fitted = ({ id }: AcFaultEdge) => input.protection(mode, id, joint);
  const application = (edge: AcFaultEdge) => fitted(edge)?.application;
  const commonTrip = (a: AcFaultEdge | undefined, b: AcFaultEdge | undefined) => {
    const first = a && fitted(a);
    const second = b && fitted(b);
    return !!(
      first?.common_trip &&
      second?.common_trip &&
      first.instance_id === second.instance_id
    );
  };
  // Each complete single-feed line-to-line loop carries the same series
  // current on both live poles. Coupled operation needs two matched devices,
  // each with actual contacts in the same downstream/upstream position.
  const coupled =
    faultClass === 'l1_l2' &&
    contacts.length >= 2 &&
    contacts.length === returnContacts.length &&
    contacts.every((edge, index) => commonTrip(edge, returnContacts[index]));
  const series =
    revised && coupled
      ? [contacts, returnContacts].flatMap(([downstream]) =>
          [contacts, returnContacts].map((line) => [downstream!, ...line.slice(1)]),
        )
      : [contacts, returnContacts].filter((line) => line.length >= 2);
  if (!series.length) return;
  if (
    !input.selectivity &&
    !series.some((line) => line.some((edge) => application(edge)?.time_current))
  )
    return;
  const revisedTiming =
    revised ||
    series.some((line) =>
      line.some(
        (edge) => application(edge)?.time_current?.version === 'protective-device-time-current.v2',
      ),
    );
  const scope =
    !contextEstablished || !fault || !frequency
      ? 'effective_fault_scope_unresolved'
      : joint || (faultClass === 'l1_l2' && !(revised && coupled))
        ? 'joint_or_coupled_contact_duty_unresolved'
        : faultClass === 'l1_l2'
          ? 'single_feed_common_trip_series_loop'
          : 'single_feed_series_line';
  const curve = (application: InterruptingApplication | undefined) => {
    const claim = application?.time_current;
    const applicable =
      claim &&
      fault &&
      frequency &&
      (scope === 'single_feed_series_line' || scope === 'single_feed_common_trip_series_loop') &&
      claim.thermal_state === 'throughout_application' &&
      application?.frequency_hz &&
      acFaultBandContains(application.frequency_hz, frequency) &&
      acFaultQualification(claim.conditions, fault, 'clearing') === 'satisfied'
        ? claim
        : undefined;
    if (
      applicable &&
      fault &&
      (revised || applicable.version === 'protective-device-time-current.v2')
    ) {
      const disagreement = checkTimeCurrentConsistency(fault.prospective_a, applicable);
      if (disagreement)
        return {
          conflict: {
            ...disagreement,
            curve_source_ref_ids: applicable.source_ref_ids,
            curve_locator: applicable.locator,
          },
        };
    }
    const clearing = application?.total_clearing;
    if (
      !applicable ||
      !fault ||
      !clearing ||
      !applicable.earliest_operation ||
      acFaultQualification(clearing, fault, 'clearing') !== 'satisfied'
    )
      return { claim: applicable };
    const current = fault.prospective_a;
    // Every supported interpolation segment is monotone. Its greatest earliest
    // response within this interval occurs at a clipped endpoint or a knot.
    const candidates = [
      current.min,
      current.max,
      ...applicable.earliest_operation.flatMap(({ points }) =>
        points.map(({ current_a }) => current_a).filter((a) => current.min < a && a < current.max),
      ),
    ];
    const conflict = candidates
      .map((current_a) => ({
        current_a,
        earliest_operation_lower_s: timeCurrentLowerBoundAt(
          applicable.earliest_operation!,
          current_a,
        ),
      }))
      .find(
        ({ earliest_operation_lower_s }) =>
          earliest_operation_lower_s !== undefined &&
          earliest_operation_lower_s > clearing.maximum_s,
      );
    return conflict
      ? {
          conflict: {
            ...conflict,
            latest_total_clearing_s: clearing.maximum_s,
            curve_source_ref_ids: applicable.source_ref_ids,
            curve_locator: applicable.locator,
            clearing_source_ref_ids: application?.source_ref_ids ?? [],
          },
        }
      : { claim: applicable };
  };
  const comparisons = series.flatMap(([closest, ...upstream]) => {
    const { claim: downstreamClaim, conflict: downstreamConflict } = curve(application(closest!));
    return upstream.map((edge) => {
      const { claim: upstreamClaim, conflict: upstreamConflict } = curve(application(edge));
      const relationship =
        fault &&
        compareTimeCurrentSelectivity(
          fault.prospective_a,
          downstreamClaim?.latest_total_clearing,
          upstreamClaim?.earliest_operation,
        );
      return {
        downstream_contact_id: closest!.id,
        upstream_contact_id: edge.id,
        downstream_evidence: downstreamClaim
          ? { source_ref_ids: downstreamClaim.source_ref_ids, locator: downstreamClaim.locator }
          : null,
        upstream_evidence: upstreamClaim
          ? { source_ref_ids: upstreamClaim.source_ref_ids, locator: upstreamClaim.locator }
          : null,
        ...(upstreamConflict || downstreamConflict
          ? {
              timing_evidence_conflicts: {
                upstream: upstreamConflict ?? null,
                downstream: downstreamConflict ?? null,
              },
            }
          : {}),
        result: relationship ?? null,
      };
    });
  });
  const status: PassportStatus = statusOf(
    comparisons.map(({ result }) =>
      result?.status === 'full'
        ? 'satisfied'
        : result?.intervals.some(({ relation }) => relation === 'overlap_witness')
          ? 'blocked'
          : 'unresolved',
    ),
  );
  return {
    version: revisedTiming
      ? 'installed-ac-time-current-coordination.v2'
      : 'installed-ac-time-current-coordination.v1',
    authority: input.selectivity?.kind ?? 'advisory',
    scope,
    status,
    comparisons,
  };
}

function sourceResponse(input: Installation, feed: AcFaultFeed, faultClass: AcFaultClass) {
  return unique(
    input.basis.sources.filter(
      (row) =>
        row.source_instance_id === feed.instance_id &&
        row.component_id === feed.component_id &&
        row.port_id === feed.port_id &&
        row.mode === feed.mode &&
        row.fault_class === faultClass &&
        (faultClass === 'l1_l2' && feed.coordinated_peer
          ? row.coordinated_peer?.instance_id === feed.coordinated_peer.feed.instance_id &&
            row.coordinated_peer.component_id === feed.coordinated_peer.feed.component_id &&
            row.coordinated_peer.configuration_id === feed.coordinated_peer.configuration_id &&
            row.coordinated_peer.primary_firmware_id ===
              feed.coordinated_peer.primary_firmware_id &&
            row.coordinated_peer.secondary_firmware_id ===
              feed.coordinated_peer.secondary_firmware_id &&
            row.coordinated_peer.communication_component_id ===
              feed.coordinated_peer.communication_component_id
          : row.coordinated_peer === undefined),
    ),
  );
}

function committedPremises(
  input: Installation,
  contributors: readonly AcFaultFeed[],
  faultClass: AcFaultClass,
  routes: readonly AcFaultEdge[],
  parts: readonly Part[],
  joint: boolean,
) {
  const sources = contributors.map((feed) => {
    const claim = sourceResponse(input, feed, faultClass);
    if (!claim) return { instance_id: feed.instance_id, mode: feed.mode, premise: null };
    const { assumption_id, voltage_v, frequency_hz, available_s, dynamics, response } = claim;
    let premise;
    if (response.kind === 'current_limited_output') {
      const { upper_exposure: _separateWithstandEvidence, ...electrical } = response;
      premise = electrical;
    } else premise = response;
    return {
      instance_id: feed.instance_id,
      mode: feed.mode,
      assumption_id,
      voltage_v,
      frequency_hz,
      available_s,
      dynamics,
      premise,
      established: input.project(assumption_id),
    };
  });
  // Only electrical inputs participate. Protective and withstand ratings are
  // evaluated on the live Passport record and can change independently.
  return {
    source_response_digest: passportDigest(portableAcFaultReceipt(sources)),
    path_impedance_digest: passportDigest({
      parts: parts
        .filter(({ kind }) => kind !== 'terminal')
        .map(({ id, kind, impedance }) => ({ id, kind, impedance: impedance ?? null })),
      temperatures: routes.flatMap(({ id }) => {
        const lead = input.leads.get(id);
        return lead ? [{ id, temperature_c: lead.leg.conductor_temperature_c ?? null }] : [];
      }),
    }),
    interruption_assumptions_digest: passportDigest({
      source_mode: input.active_mode ?? null,
      protection_contacts: routes
        .filter(({ id }) => input.protective_contacts.has(id))
        .map(({ id }) => id),
      joint_blocking: joint ? (input.assist?.blocking_publication ?? null) : null,
    }),
  };
}

function studyConditions(
  basis: Bases,
  commitments: Pick<
    AcFaultStudyConditions,
    'source_response_digest' | 'path_impedance_digest' | 'interruption_assumptions_digest'
  >,
): AcFaultStudyConditions {
  return {
    frequency_hz: basis.frequency_hz,
    ambient_c: basis.ambient_c,
    conductor_temperature_c: basis.conductor_temperature_c,
    maximum_clearing_s: basis.maximum_clearing_s,
    ...commitments,
  };
}

function studyConditionsMatch(
  expected: AcFaultStudyConditions | undefined,
  actual: AcFaultStudyConditions | undefined,
) {
  const covers = (outer: Range, inner: Range) =>
    faultBand(outer, -Infinity) &&
    faultBand(inner, -Infinity) &&
    outer.min <= inner.min &&
    outer.max >= inner.max;
  return !!(
    expected &&
    actual &&
    covers(expected.frequency_hz, actual.frequency_hz) &&
    covers(expected.ambient_c, actual.ambient_c) &&
    covers(expected.conductor_temperature_c, actual.conductor_temperature_c) &&
    expected.maximum_clearing_s === actual.maximum_clearing_s &&
    expected.source_response_digest === actual.source_response_digest &&
    expected.path_impedance_digest === actual.path_impedance_digest &&
    expected.interruption_assumptions_digest === actual.interruption_assumptions_digest
  );
}

function evaluateSite(
  input: Installation,
  site: Port,
  feed: AcFaultFeed,
  item: Case,
  graph: readonly AcFaultEdge[],
  joint: boolean,
  tap?: Tap,
  jointScopeVerified = false,
) {
  const current = input.basis.version === 'automatic-ac-fault-basis.v2';
  const [pole, neutral] = acFaultConductors[item.fault_class];
  const groupFeed = feed;
  const parallel = feed.instance_id === input.parallel?.primary_id ? input.parallel : undefined;
  const parallelPeer = parallel?.peer;
  const partner = feed.coordinated_peer?.feed;
  if (pole === 'ac_line_2' && partner) feed = partner;
  const line = site.points[pole];
  const counter = tap ? tap.id : site.points[neutral];
  const source = feed.points[pole];
  const sourceReturn = feed.points[neutral === 'protective_earth' ? 'ac_neutral' : neutral];
  if (!line || !counter || !input.route(source, line, graph)) return;
  const outgoing = uniqueRoute(input, source, line, graph);
  const returnLead = tap && input.leads.get(tap.return_lead_id);
  const returnEdge = tap && graph.find(({ id }) => id === tap.return_lead_id);
  const returnGraph = joint && neutral === 'protective_earth' ? input.graph : graph;
  const returned = tap
    ? returnLead &&
      returnEdge &&
      returnLead.conductor === neutral &&
      input.project(tap.assumption_id) &&
      tap.length_m > 0 &&
      tap.length_m < returnLead.leg.length_m
      ? returnRoute(
          input,
          sourceReturn,
          returnEdge[tap.lead_end],
          neutral === 'protective_earth',
          returnGraph.filter(({ id }) => id !== returnEdge.id),
        )
      : undefined
    : returnRoute(input, sourceReturn, counter, neutral === 'protective_earth', returnGraph);
  const windingReturn =
    item.fault_class === 'l1_l2' && partner
      ? uniqueRoute(input, groupFeed.points.ac_neutral, partner.points.ac_neutral, graph)
      : undefined;
  const returning =
    returned &&
    (tap && returnEdge
      ? [returnEdge, ...returned.route, ...(windingReturn ?? [])]
      : [...returned.route, ...(windingReturn ?? [])]);
  const possibleOtherSources = input.feeds.filter(
    (other) =>
      other.instance_id !== feed.instance_id &&
      other.instance_id !== groupFeed.instance_id &&
      input.route(other.points[pole], line, graph),
  );
  const contributorFeed = joint
    ? (input.feeds.find((row) => row.instance_id === feed.instance_id) ?? feed)
    : feed;
  const supplyingFeeds = [
    contributorFeed,
    ...possibleOtherSources,
    ...(parallelPeer ? [parallelPeer] : []),
    ...(partner && item.fault_class === 'l1_l2' ? [partner] : []),
    ...(joint && input.assist ? [input.assist.supplemental] : []),
  ];
  const contributors = supplyingFeeds.map((row) => ({
    instance_id: row.instance_id,
    component_id: row.component_id,
    port_id: row.port_id ?? null,
    mode: row.mode,
    state: row.state,
    terminals: row.points,
    frequency_hz: row.frequency_hz ?? null,
    voltage_v: row.voltage_v ?? null,
    line_to_line_v: row.line_to_line_v ?? null,
  }));
  const faultResistance = item.fault.kind === 'bolted' ? zeroAcBand : item.fault.resistance_ohm;
  // A connected peer can backfeed even the source side of the other unit.
  // Reconstruct both loops at every fitted port. Unsupported tap geometry
  // remains open instead of borrowing the ordinary port study.
  const peerLine = parallelPeer?.points[pole];
  const peerNeutral = parallelPeer?.points.ac_neutral;
  const peerSupply = parallelPeer && uniqueRoute(input, peerLine, line, graph);
  const peerReturn =
    parallelPeer && !tap
      ? returnRoute(input, peerNeutral, counter, neutral === 'protective_earth', graph)
      : undefined;
  const peerEdges = [...(peerSupply ?? []), ...(peerReturn?.route ?? [])];
  const parallelPhysical = !!(
    peerSupply &&
    peerReturn &&
    peerReturn.bond_id === returned?.bond_id &&
    !peerSupply.some((edge) => peerReturn.route.some(({ id }) => edge.id === id))
  );
  const physical =
    outgoing &&
    returning &&
    (!(partner && item.fault_class === 'l1_l2') || Boolean(windingReturn?.length)) &&
    !outgoing.some((edge) => returning.some(({ id }) => id === edge.id));
  const fittedWiring = (path: readonly AcFaultEdge[] | undefined) =>
    path?.flatMap(({ id }) => {
      const lead = input.leads.get(id);
      return lead
        ? [
            {
              id,
              cable_id: lead.cable_id,
              length_m: lead.leg.length_m,
              area_mm2: lead.leg.area_mm2,
              material: lead.leg.material,
              conductor: lead.conductor,
              ...(tap && id === tap.return_lead_id ? { exact_tap_length_m: tap.length_m } : {}),
            },
          ]
        : [];
    }) ?? [];
  const externalSupply = joint
    ? uniqueRoute(input, contributorFeed.points[pole], feed.points[pole], input.graph)
    : undefined;
  const bondIndex = returned?.bond_id
    ? (returning?.findIndex(({ id }) => id === returned.bond_id) ?? -1)
    : -1;
  const externalReturnPole = item.fault_class === 'l1_l2' ? 'ac_line_2' : 'ac_neutral';
  const jointReturnFrom =
    bondIndex < 0 ? feed.points[externalReturnPole] : returning?.[bondIndex]?.to;
  const externalReturn = joint
    ? uniqueRoute(input, jointReturnFrom, contributorFeed.points[externalReturnPole], input.graph)
    : undefined;
  const owners = new Set([site.instance_id, ...contributors.map(({ instance_id }) => instance_id)]);
  for (const path of [
    outgoing,
    returning,
    externalSupply,
    externalReturn,
    ...(parallel ? [peerEdges] : []),
  ])
    for (const { from, to } of path ?? []) {
      owners.add(from.split('/')[0]!);
      owners.add(to.split('/')[0]!);
    }
  const scope = {
    case_id: item.id,
    fault_class: item.fault_class,
    fault: item.fault,
    interruption_state: joint
      ? 'joint_envelope_through_total_clearing'
      : parallel
        ? 'parallel_envelope_through_total_clearing'
        : partner && item.fault_class === 'l1_l2'
          ? 'coordinated_series_windings'
          : 'independent_static_feed',
    mode: feed.mode,
    instance_id: site.instance_id,
    port_role: site.port_role,
    line,
    return: counter,
    contributors,
    equipment: [...owners]
      .sort()
      .map((id) => ({ instance_id: id, component_id: input.records.get(id)?.id ?? null })),
    outgoing: outgoing ?? null,
    returning: returning ?? null,
    bond_id: returned?.bond_id ?? null,
    ...(windingReturn
      ? {
          coordinated_configuration: groupFeed.coordinated_peer?.configuration_id,
          winding_return: windingReturn,
        }
      : {}),
    ...(parallel
      ? {
          parallel_configuration: parallel.configuration,
          parallel_communication: parallel.link,
          parallel_supply: peerSupply ?? null,
          parallel_return: peerReturn?.route ?? null,
        }
      : {}),
    tap:
      current && tap
        ? {
            id: tap.id,
            assumption_id: tap.assumption_id,
            return_lead_id: tap.return_lead_id,
            lead_end: tap.lead_end,
            length_m: tap.length_m,
          }
        : (tap ?? null),
    fitted_conductors: [
      ...fittedWiring(outgoing),
      ...fittedWiring(returning),
      ...fittedWiring(externalSupply),
      ...fittedWiring(externalReturn),
      ...(parallel ? fittedWiring(peerEdges) : []),
    ],
    ...(joint
      ? { external_supply: externalSupply ?? null, external_return: externalReturn ?? null }
      : {}),
  };
  const scope_digest = passportDigest(scope);
  const site_id = [
    feed.mode,
    item.id,
    site.instance_id,
    site.port_role,
    joint ? 'joint' : undefined,
    tap?.id,
  ]
    .filter(Boolean)
    .join('/');
  const response = sourceResponse(input, feed, item.fault_class);
  const requiredVoltage = item.fault_class === 'l1_l2' ? feed.line_to_line_v : feed.voltage_v;
  const frequency = feed.frequency_hz;
  const pairStatus = item.fault_class === 'l1_l2' ? input.line_pair(feed.mode) : 'satisfied';
  const sourceValid =
    pairStatus === 'satisfied' &&
    response &&
    requiredVoltage &&
    frequency &&
    input.project(response.assumption_id) &&
    acFaultBandContains(response.frequency_hz, frequency) &&
    acFaultBandContains(input.basis.frequency_hz, response.frequency_hz) &&
    faultBand(response.voltage_v, Number.MIN_VALUE) &&
    acFaultBandContains(response.voltage_v, requiredVoltage) &&
    Number.isFinite(response.available_s) &&
    response.available_s > 0 &&
    (response.response.kind !== 'series_voltage_source' ||
      validImpedance(response.response.internal));
  const parts: Part[] = physical
    ? [
        ...outgoing.flatMap((edge) => physicalParts(input, edge)),
        ...returning.flatMap((edge, index) =>
          physicalParts(input, edge, index === 0 ? tap : undefined),
        ),
      ]
    : [];
  const impedance = parts.filter(({ kind }) => kind !== 'terminal').map((row) => row.impedance);
  const series =
    !joint &&
    !parallel &&
    !possibleOtherSources.length &&
    physical &&
    sourceValid &&
    faultBand(faultResistance, 0) &&
    impedance.every((part): part is AcFaultImpedance => !!part)
      ? addAcFaultImpedance([
          ...impedance,
          { resistance_ohm: faultResistance, reactance_ohm: zeroAcBand },
        ])
      : undefined;
  const solved = series && response ? solveAcSeriesFault(response, series) : undefined;
  // Inductive reactance is nonnegative within this model. Incomplete X still
  // permits an interruption upper bound from a known positive resistance floor.
  const resistanceFloor =
    series && response?.response.kind === 'series_voltage_source'
      ? response.response.internal.resistance_ohm.min + series.resistance_ohm.min
      : undefined;
  const partial: AcProspectiveFault | undefined =
    !solved && resistanceFloor && resistanceFloor > 0 && response
      ? {
          prospective_a: { min: 0, max: response.voltage_v.max / resistanceFloor },
          working_voltage_v: response.voltage_v,
          maximum_clearing_s: Math.min(input.basis.maximum_clearing_s, response.available_s),
        }
      : undefined;
  const additionalRoutes = [...(externalSupply ?? []), ...(externalReturn ?? []), ...peerEdges];
  const applicableConditions = current
    ? studyConditions(
        input.basis,
        committedPremises(
          input,
          supplyingFeeds,
          item.fault_class,
          [...(outgoing ?? []), ...(returning ?? []), ...additionalRoutes],
          [...parts, ...additionalRoutes.flatMap((edge) => physicalParts(input, edge))],
          joint,
        ),
      )
    : undefined;
  const studies = input.basis.explicit_studies?.filter((row) => row.site_id === site_id) ?? [];
  const scoped = unique(studies.filter((row) => row.scope_digest === scope_digest));
  const applicableStudy =
    scoped &&
    (!current || studyConditionsMatch(scoped.electrical_conditions, applicableConditions));
  const jointStudy = input.basis.assist_output_study;
  const jointSelected =
    joint &&
    jointScopeVerified &&
    jointStudy &&
    jointStudy.interruption === 'joint_envelope_through_total_clearing'
      ? jointStudy.study
      : undefined;
  const parallelEntry = parallel
    ? unique(
        input.basis.parallel_output_studies?.filter(
          (row) =>
            row.site_id === site_id &&
            row.scope_digest === scope_digest &&
            row.interruption === 'joint_envelope_through_total_clearing' &&
            studyConditionsMatch(row.electrical_conditions, applicableConditions),
        ) ?? [],
      )
    : undefined;
  const explicit = parallel
    ? item.qualification === 'automatic_or_scoped_study'
      ? parallelEntry?.study
      : undefined
    : joint
      ? jointSelected
      : applicableStudy
        ? scoped?.study
        : undefined;
  const jointConnectivity = parallel
    ? parallelPhysical
    : !joint || (!!externalSupply && !!externalReturn);
  const applied =
    physical &&
    jointConnectivity &&
    pairStatus === 'satisfied' &&
    studyValid(
      input,
      explicit,
      current && sourceValid && !joint ? response.voltage_v : requiredVoltage,
      frequency,
    )
      ? explicit
      : undefined;
  const derived: AcProspectiveFault | undefined =
    solved?.applicable && response
      ? {
          prospective_a: solved.prospective_a,
          working_voltage_v: response.voltage_v,
          power_factor: solved.power_factor,
          dynamics: response.dynamics,
          maximum_clearing_s: Math.min(input.basis.maximum_clearing_s, response.available_s),
        }
      : undefined;
  const conflict =
    derived && applied
      ? !intersects(derived.prospective_a, applied.prospective_a) ||
        !intersects(derived.working_voltage_v, applied.working_voltage_v) ||
        (derived.power_factor &&
          applied.power_factor &&
          !intersects(derived.power_factor, applied.power_factor)) ||
        (derived.dynamics && applied.dynamics && derived.dynamics !== applied.dynamics)
      : false;
  const reconciled =
    derived && applied
      ? {
          prospective_a: acFaultBandUnion(derived.prospective_a, applied.prospective_a),
          working_voltage_v: acFaultBandUnion(derived.working_voltage_v, applied.working_voltage_v),
          power_factor:
            derived.power_factor && applied.power_factor
              ? acFaultBandUnion(derived.power_factor, applied.power_factor)
              : (derived.power_factor ?? applied.power_factor),
          dynamics: derived.dynamics ?? applied.dynamics,
          maximum_clearing_s: Math.min(derived.maximum_clearing_s, applied.maximum_clearing_s),
        }
      : (derived ??
        (applied && {
          ...applied,
          maximum_clearing_s: Math.min(
            applied.maximum_clearing_s,
            input.basis.maximum_clearing_s,
            current && sourceValid ? response.available_s : Infinity,
          ),
        }));
  const partialConflict =
    partial && applied && applied.prospective_a.min > partial.prospective_a.max;
  const fault = !reconciled
    ? partial
    : partial
      ? {
          ...reconciled,
          ...(current
            ? {
                working_voltage_v: acFaultBandUnion(
                  reconciled.working_voltage_v,
                  partial.working_voltage_v,
                ),
              }
            : {}),
          prospective_a: {
            min: partialConflict ? 0 : reconciled.prospective_a.min,
            max: Math.max(reconciled.prospective_a.max, partial.prospective_a.max),
          },
        }
      : reconciled;
  const evaluated = evaluateProtection(
    input,
    feed.mode,
    item.fault_class,
    fault,
    frequency,
    outgoing ?? [],
    returning ?? [],
    response?.upstream_protection ?? (current && !joint ? applied : undefined),
    sourceValid && solved?.applicable && response.response.kind === 'current_limited_output'
      ? response.response.upper_exposure
      : undefined,
    applied && joint ? applied : undefined,
  );
  // The group envelope is applied only to shared components. Each exclusive
  // loop has its own current/clearing authority, independently of normal sharing.
  const primaryEdges = parallel ? [...(outgoing ?? []), ...(returning ?? [])] : [];
  const primaryIds = new Set(parallel ? primaryEdges.map(({ id }) => id) : []);
  const peerIds = new Set(peerEdges.map(({ id }) => id));
  const commonLine = parallel ? (outgoing ?? []).filter(({ id }) => peerIds.has(id)) : [];
  const commonReturn = parallel ? (returning ?? []).filter(({ id }) => peerIds.has(id)) : [];
  const exclusive = (edges: readonly AcFaultEdge[], other: ReadonlySet<string>) =>
    edges.filter(({ id }) => !other.has(id));
  const parallelRows =
    parallelPeer && applied && parallelEntry?.contributors.length === 2
      ? [
          {
            feed,
            out: exclusive(outgoing ?? [], peerIds),
            ret: exclusive(returning ?? [], peerIds),
          },
          {
            feed: parallelPeer,
            out: exclusive(peerSupply ?? [], primaryIds),
            ret: exclusive(peerReturn?.route ?? [], primaryIds),
          },
        ].map((row) => {
          const sourceClaim = sourceResponse(input, row.feed, item.fault_class);
          const contributor = unique(
            parallelEntry.contributors.filter(
              ({ instance_id }) => instance_id === row.feed.instance_id,
            ),
          );
          const study = contributor?.study;
          const valid =
            study &&
            sourceClaim &&
            input.project(sourceClaim.assumption_id) &&
            studyValid(input, study, row.feed.voltage_v, row.feed.frequency_hz) &&
            row.feed.voltage_v &&
            row.feed.frequency_hz &&
            acFaultBandContains(sourceClaim.voltage_v, row.feed.voltage_v) &&
            acFaultBandContains(sourceClaim.frequency_hz, row.feed.frequency_hz) &&
            study.maximum_clearing_s <= sourceClaim.available_s &&
            study.maximum_clearing_s <= applied.maximum_clearing_s &&
            study.maximum_clearing_s <= input.basis.maximum_clearing_s
              ? study
              : undefined;
          const protection = evaluateProtection(
            input,
            row.feed.mode,
            item.fault_class,
            valid,
            row.feed.frequency_hz,
            row.out,
            row.ret,
            undefined,
            undefined,
            valid,
            false,
          );
          // An independent source-side proof owns faults upstream of its first
          // series protector. Joint contribution evidence cannot supply it.
          const sourceSide =
            site.instance_id === row.feed.instance_id
              ? evaluateProtection(
                  input,
                  row.feed.mode,
                  item.fault_class,
                  sourceClaim?.upstream_protection,
                  row.feed.frequency_hz,
                  [],
                  [],
                  sourceClaim?.upstream_protection,
                ).status
              : 'satisfied';
          const reversible = row.out
            .filter(({ id }) => input.protective_contacts.has(id))
            .every(
              ({ id }) =>
                input.protection(row.feed.mode, id, false)?.application.breaker?.direction ===
                'bidirectional',
            );
          return {
            instance_id: row.feed.instance_id,
            study: valid ?? null,
            protection: {
              ...protection,
              status: statusOf([protection.status, compared(reversible)]),
            },
            source_side_status: sourceSide,
          };
        })
      : [];
  const parallelShared = parallel
    ? evaluateProtection(
        input,
        feed.mode,
        item.fault_class,
        applied,
        frequency,
        commonLine,
        commonReturn,
        undefined,
        undefined,
        applied,
        false,
      )
    : undefined;
  const terminalPart = (point: string | undefined): Part[] => {
    if (!point) return [];
    const slash = point.indexOf('/');
    const record = input.records.get(point.slice(0, slash));
    const rating =
      record &&
      (input.terminal_rating ?? acTerminalRating)(
        record,
        record.connection_points?.find(({ id }) => id === point.slice(slash + 1)),
        input.ambient_c,
      );
    return [{ id: point, kind: 'terminal', limit: rating }];
  };
  const nonsharedEdges = joint
    ? [
        ...(externalSupply ?? []),
        ...(externalReturn ?? []),
        ...(bondIndex >= 0 ? returning!.slice(bondIndex + 1) : []),
      ]
    : [];
  const nonshared = new Set(
    nonsharedEdges.flatMap((edge) => physicalParts(input, edge).map(({ id }) => id)),
  );
  const sharedPieces = (
    joint && physical
      ? [
          ...(outgoing ?? []),
          ...(bondIndex >= 0 && joint ? returning!.slice(0, bondIndex + 1) : (returning ?? [])),
        ]
      : []
  ).flatMap((edge, index) =>
    physicalParts(
      input,
      edge,
      tap && edge.id === tap.return_lead_id && index >= (outgoing?.length ?? 0) ? tap : undefined,
    ),
  );
  const jointShared = new Set(sharedPieces.map(({ id }) => id));
  const partKeys = (edges: readonly AcFaultEdge[]) =>
    new Set(edges.flatMap((edge) => physicalParts(input, edge).map(({ id }) => id)));
  const primaryParts = parallel && partKeys(primaryEdges);
  const peerParts = parallel && partKeys(peerEdges);
  const allParts = new Map(
    [
      ...nonsharedEdges.flatMap((edge) => physicalParts(input, edge)),
      ...parts,
      ...terminalPart(line),
      ...(!tap ? terminalPart(counter) : []),
      ...terminalPart(source),
      ...terminalPart(sourceReturn),
      ...(parallel
        ? [
            ...peerEdges.flatMap((edge) => physicalParts(input, edge)),
            ...terminalPart(peerLine),
            ...terminalPart(peerNeutral),
          ]
        : []),
    ].map((part) => [part.kind + '/' + part.id, part]),
  );
  const exposures = [...allParts.values()].map(({ id, kind, limit }) => {
    const isTarget = id === line || id === counter;
    const onPrimary = primaryParts?.has(id) || id === source || id === sourceReturn;
    const onPeer = peerParts?.has(id) || id === peerLine || id === peerNeutral;
    const exclusiveIndex = !isTarget && onPrimary !== onPeer ? (onPrimary ? 0 : 1) : undefined;
    const zone = parallel
      ? exclusiveIndex === undefined
        ? 'shared'
        : 'contributor'
      : joint && nonshared.has(id) && !jointShared.has(id) && id !== line && id !== counter
        ? 'contributor'
        : joint
          ? 'shared'
          : 'independent';
    const published = input.basis.assist_output_study?.nonshared_let_through;
    const independentExposure =
      current &&
      !joint &&
      applied?.let_through &&
      validExposure(applied.let_through) &&
      applied.let_through;
    const exposure = parallel
      ? exclusiveIndex === undefined
        ? parallelShared?.exposure
        : parallelRows[exclusiveIndex]?.protection.exposure
      : zone === 'contributor' &&
          applied &&
          fault &&
          validExposure(published) &&
          published!.maximum_clearing_s <= fault.maximum_clearing_s
        ? published
        : zone === 'contributor'
          ? undefined
          : independentExposure && evaluated.exposure
            ? {
                maximum_a2s: Math.max(
                  independentExposure.maximum_a2s,
                  evaluated.exposure.maximum_a2s,
                ),
                maximum_clearing_s: Math.max(
                  independentExposure.maximum_clearing_s,
                  evaluated.exposure.maximum_clearing_s,
                ),
              }
            : independentExposure || evaluated.exposure;
    const within =
      exposure && limit?.withstand_a2s !== undefined
        ? exposure.maximum_a2s <= limit.withstand_a2s
        : undefined;
    const exposureTime =
      exposure && limit?.maximum_clearing_s !== undefined
        ? exposure.maximum_clearing_s <= limit.maximum_clearing_s
        : undefined;
    const voltage =
      fault && limit?.working_voltage_v !== undefined
        ? limit.working_voltage_v >= fault.working_voltage_v.max
        : undefined;
    // Published upper let-through is a conservative exposure, so an exceeded
    // withstand holds qualification without asserting certain physical damage.
    const needsVoltage =
      kind === 'relationship' || kind === 'field_contact' || kind === 'short_return';
    return {
      id,
      kind,
      zone,
      withstand: limit ?? null,
      exposure: exposure ?? null,
      status: statusOf([
        within === true ? 'satisfied' : 'unresolved',
        exposureTime === true || (exposureTime === undefined && kind === 'terminal')
          ? 'satisfied'
          : 'unresolved',
        voltage === undefined && !needsVoltage ? 'satisfied' : compared(voltage),
      ]),
    };
  });
  const envelopeStatus = statusOf([
    physical && jointConnectivity && !possibleOtherSources.length ? 'satisfied' : 'unresolved',
    pairStatus,
    compared(conflict || partialConflict ? false : fault ? true : undefined),
    compared(studies.length ? !!scoped && studies.length === 1 : true),
    !joint && item.qualification === 'automatic_required' && !derived ? 'unresolved' : 'satisfied',
    ...(current
      ? [
          compared(studies.length && !joint ? !!applied || undefined : true),
          compared(
            fault?.prospective_a.min && fault.dynamics && fault.power_factor ? true : undefined,
          ),
        ]
      : []),
  ]);
  const scopedParallel =
    input.selectivity?.version === 'ac-protection-selectivity.v3' &&
    !!parallel &&
    item.fault_class !== 'l1_l2';
  const parallelDuties = new Map<string, ScopedParallelContactDuty>();
  if (scopedParallel && applied && frequency && parallelShared) {
    for (const { contact_id } of parallelShared.protections)
      parallelDuties.set(contact_id, {
        fault: applied,
        frequency,
        checks: parallelShared.protections,
      });
    for (const row of parallelRows) {
      const contributor = contributors.find(({ instance_id }) => instance_id === row.instance_id);
      const contributorFrequency = contributor?.frequency_hz;
      const study = row.study;
      if (!study || !contributorFrequency || row.protection.status !== 'satisfied') continue;
      for (const { contact_id } of row.protection.protections)
        if (!parallelDuties.has(contact_id))
          parallelDuties.set(contact_id, {
            fault: study,
            frequency: contributorFrequency,
            checks: row.protection.protections,
          });
    }
  }
  const coordination = scopedParallel
    ? parallelProtectionCoordination(
        input,
        feed.mode,
        [outgoing ?? [], peerSupply ?? []],
        parallelDuties,
        envelopeStatus === 'satisfied' &&
          parallelShared?.status === 'satisfied' &&
          parallelRows.length === 2,
      )
    : seriesProtectionCoordination(
        input,
        feed.mode,
        item.fault_class,
        fault,
        frequency,
        outgoing ?? [],
        returning ?? [],
        envelopeStatus === 'satisfied',
        joint || !!parallel,
      );
  const applicableContacts = [
    (outgoing ?? []).filter(({ id }) => input.protective_contacts.has(id)),
    item.fault_class === 'l1_l2'
      ? (returning ?? []).filter(({ id }) => input.protective_contacts.has(id))
      : [],
  ];
  const coordinationPath =
    !physical ||
    (item.fault_class === 'l1_l2' &&
      applicableContacts[1]!.length === 0 &&
      applicableContacts[0]!.length > 1)
      ? 'unestablished'
      : applicableContacts.some((line) => line.length > 1) ||
          (scopedParallel &&
            (peerSupply ?? []).filter(({ id }) => input.protective_contacts.has(id)).length > 1)
        ? 'series'
        : 'no_series_relationship';
  return {
    ...scope,
    site_id,
    scope_digest,
    response: response ?? null,
    route_status: physical ? ('satisfied' as const) : ('unresolved' as const),
    impedance_parts: parts,
    calculated: solved ?? null,
    automatic: derived ?? null,
    partial_upper: partial ?? null,
    study: applied ?? null,
    study_scope_matches: joint
      ? undefined
      : studies.length
        ? !!scoped && studies.length === 1
        : undefined,
    effective: fault ?? null,
    ...(current
      ? {
          study_conditions: applicableConditions,
          effective_envelope_status: envelopeStatus,
          study_electrical_match: joint || !studies.length ? undefined : !!applicableStudy,
        }
      : {}),
    protections: parallel ? (parallelShared?.protections ?? []) : evaluated.protections,
    ...(coordination ? { time_current_coordination: coordination } : {}),
    ...(input.selectivity && input.selectivity.version !== 'ac-protection-selectivity.v1'
      ? { coordination_path: coordinationPath }
      : {}),
    ...(parallel ? { parallel_contributions: parallelRows } : {}),
    exposures,
    status: statusOf([
      envelopeStatus,
      joint && !validExposure(jointStudy?.nonshared_let_through) ? 'unresolved' : 'satisfied',
      ...(parallel
        ? [
            parallelShared?.status ?? 'unresolved',
            parallelRows.length === 2 ? ('satisfied' as const) : ('unresolved' as const),
            ...parallelRows.flatMap((row) => [row.protection.status, row.source_side_status]),
          ]
        : [evaluated.status]),
      ...exposures.map(({ status }) => status),
    ]),
  };
}

type FaultSite = NonNullable<ReturnType<typeof evaluateSite>>;
type FaultDisposition = {
  site_id: string;
  mode: Mode;
  instance_id: string;
  port_role: string;
  fault_class: AcFaultClass;
  case_id: string | null;
  fault_kind: Case['fault']['kind'];
  return_tap: string | null;
  zone: 'independent' | 'assist_input' | 'assist_output';
  connection: 'connected' | 'isolated' | 'unestablished';
  disposition: 'qualified' | 'adverse' | 'unresolved' | 'isolated' | 'inapplicable';
  reason: string;
  status: PassportStatus;
  open_contacts?: readonly string[];
};

function accountFaultSites(
  input: Installation,
  graph: readonly AcFaultEdge[],
  feeds: readonly AcFaultFeed[],
  joint: boolean,
  jointScopeVerified = false,
) {
  const sites: FaultSite[] = [];
  const dispositions: FaultDisposition[] = [];
  const zone = joint ? 'assist_output' : input.assist ? 'assist_input' : 'independent';
  const actualGraphs = input.open_contacts?.length ? [...graph, ...input.open_contacts] : graph;
  const opened = new Set(input.open_contacts?.map(({ id }) => id));
  const add = (
    feed: AcFaultFeed,
    site: Port,
    faultClass: AcFaultClass,
    item: Case | undefined,
    tap: Tap | undefined,
  ) => {
    const [pole, second] = acFaultConductors[faultClass];
    const expected = site.expected_conductors;
    const target = site.points[pole];
    const source = feed.points[pole];
    const path = input.route(source, target, graph);
    const disconnected =
      !path && source && target ? input.route(source, target, actualGraphs) : undefined;
    const openContacts = disconnected?.filter(({ id }) => opened.has(id)).map(({ id }) => id) ?? [];
    const connection = path ? 'connected' : openContacts.length ? 'isolated' : 'unestablished';
    const row = {
      site_id: [
        feed.mode,
        item?.id ?? '@required-bolted:' + faultClass,
        site.instance_id,
        site.port_role,
        joint ? 'joint' : undefined,
        tap?.id,
      ]
        .filter(Boolean)
        .join('/'),
      mode: feed.mode,
      instance_id: site.instance_id,
      port_role: site.port_role,
      fault_class: faultClass,
      case_id: item?.id ?? null,
      fault_kind: item?.fault.kind ?? ('bolted' as const),
      return_tap: tap?.id ?? null,
      zone,
      connection,
    } as const;
    const record = (
      disposition: FaultDisposition['disposition'],
      reason: string,
      status: PassportStatus,
      opens?: readonly string[],
    ) =>
      dispositions.push({
        ...row,
        disposition,
        reason,
        status,
        ...(opens ? { open_contacts: opens } : {}),
      });
    if (
      (!tap && expected && (!expected.includes(pole) || !expected.includes(second))) ||
      (feed.supports_second_line === false && (pole === 'ac_line_2' || second === 'ac_line_2'))
    ) {
      record(
        tap ? 'unresolved' : 'inapplicable',
        'conductor_pair_outside_fitted_service',
        tap ? 'unresolved' : 'satisfied',
      );
      return;
    }
    if (feed.state === 'unavailable' && feed.mode === input.active_mode) {
      record('adverse', 'selected_source_unavailable', 'blocked');
      return;
    }
    if (feed.state === 'unavailable') {
      // Supply availability excludes injection, but does not certify an open
      // circuit. Other feeds still test their actual paths to these terminals.
      record('inapplicable', 'source_unavailable', 'satisfied');
      return;
    }
    if (openContacts.length) {
      record('isolated', 'confirmed_open_contacts', 'satisfied', openContacts);
      return;
    }
    if (
      !path &&
      input.assist?.bypass.length === (input.assist?.bypass_poles ?? 2) &&
      input
        .route(source, target, input.graph)
        ?.some(({ id }) => input.assist!.bypass.some((edge) => edge.id === id))
    ) {
      // This is ownership of an assist study zone. The physically active
      // bypass has a separate publication and complete input-blocking proof.
      record('inapplicable', 'assigned_to_opposite_assist_zone', 'satisfied');
      return;
    }
    if (!item) {
      record('unresolved', 'required_bolted_case_missing', 'unresolved');
      return;
    }
    if (!source || !target || (!tap && !site.points[second])) {
      record('unresolved', 'required_physical_terminal_unestablished', 'unresolved');
      return;
    }
    if (!path) {
      record('unresolved', 'supply_path_unestablished', 'unresolved');
      return;
    }
    const evaluated = evaluateSite(input, site, feed, item, graph, joint, tap, jointScopeVerified);
    if (!evaluated) {
      record('unresolved', 'fault_site_unestablished', 'unresolved');
      return;
    }
    sites.push(evaluated);
    record(
      evaluated.status === 'satisfied'
        ? 'qualified'
        : evaluated.status === 'blocked'
          ? 'adverse'
          : 'unresolved',
      evaluated.route_status !== 'satisfied'
        ? 'return_or_unique_loop_unestablished'
        : 'fault_application',
      evaluated.status,
    );
  };
  // The obligations come from the fitted port and source inventory. In
  // particular, deleting a bolted declaration cannot shrink that inventory.
  for (const feed of feeds)
    for (const port of input.ports)
      for (const faultClass of Object.keys(acFaultConductors) as AcFaultClass[]) {
        const declared = input.basis.cases.filter((item) => item.fault_class === faultClass);
        if (!declared.some((item) => item.fault.kind === 'bolted'))
          add(feed, port, faultClass, undefined, undefined);
        for (const item of declared) {
          add(feed, port, faultClass, item, undefined);
          for (const tap of input.basis.return_taps ?? [])
            if (
              tap.mode === feed.mode &&
              tap.case_id === item.id &&
              tap.instance_id === port.instance_id &&
              tap.port_role === port.port_role
            )
              add(feed, port, faultClass, item, tap);
        }
      }
  return { sites, dispositions };
}

/** Check blocking on every applicable envelope, even when its lower bound
 * or a different required condition is unresolved. Missing duties stay in
 * the inventory independently of the external interruption applications. */
export function qualifyAcAssistBlocking(
  publication: NonNullable<AcPowerAssistPublication['input_fault_isolation']>,
  evidence: ReturnType<typeof evaluateInstalledAcFaults> | undefined,
) {
  const qualify = (
    fault: AcProspectiveFault | null,
    frequency: Range | null,
    side: 'input' | 'output',
  ) => {
    if (!fault) return 'unresolved';
    const allowed =
      side === 'input' ? publication.input_prospective_a : publication.output_prospective_a;
    const conditions =
      side === 'input' ? publication.input_fault_conditions : publication.output_fault_conditions;
    return statusOf([
      compared(acFaultBandContains(publication.voltage_v, fault.working_voltage_v)),
      compared(frequency ? acFaultBandContains(publication.frequency_hz, frequency) : undefined),
      compared(
        faultBand(fault.prospective_a, 0)
          ? fault.prospective_a.max <= allowed.max &&
              (fault.prospective_a.min > 0 ? fault.prospective_a.min >= allowed.min : true)
          : undefined,
      ),
      compared(fault.prospective_a.min > 0 || undefined),
      compared(fault.maximum_clearing_s <= publication.maximum_clearing_s),
      compared(conditions && fault.dynamics ? conditions.dynamics === fault.dynamics : undefined),
      compared(
        conditions && fault.power_factor
          ? acFaultBandContains(conditions.power_factor, fault.power_factor)
          : undefined,
      ),
    ]);
  };
  const requirements = (evidence?.input_requirements ?? []).map((entry) => ({
    ...entry,
    blocking_status: statusOf([
      entry.status,
      qualify(entry.effective, entry.frequency_hz, 'input'),
    ]),
  }));
  const joint = evidence?.combined_fault;
  const output_status = qualify(joint ?? null, joint?.frequency_hz ?? null, 'output');
  return {
    requirements,
    output_status,
    status: statusOf([
      requirements.length ? 'satisfied' : 'unresolved',
      output_status,
      ...requirements.map((row) => row.blocking_status),
    ]),
  };
}

export function evaluateInstalledAcFaults(input: Installation) {
  const { basis, assist } = input;
  const current = basis.version === 'automatic-ac-fault-basis.v2';
  const requiredClasses = new Set<AcFaultClass>();
  // Applicable pairs follow physically fitted port ownership. A retained
  // spare terminal is not enough to create a fitted fault connection.
  for (const site of input.ports)
    for (const [faultClass, pair] of Object.entries(acFaultConductors))
      if (pair.every((pole) => site.points[pole])) requiredClasses.add(faultClass as AcFaultClass);
  const use = (
    graph: readonly AcFaultEdge[],
    port: Port,
    feed: AcFaultFeed,
    joint: boolean,
    jointScopeVerified = false,
  ) =>
    basis.cases.flatMap((item) => {
      const [pole, neutral] = acFaultConductors[item.fault_class];
      if (!port.points[pole] || (item.fault_class === 'l1_l2' && !feed.line_to_line_v)) return [];
      // A missing fitted connection is held by the installed lead witness.
      // Named return taps have a separate physical identity and path scope.
      const ordinary = port.points[neutral]
        ? evaluateSite(input, port, feed, item, graph, joint, undefined, jointScopeVerified)
        : undefined;
      const taps =
        basis.return_taps?.filter(
          (row) =>
            row.mode === feed.mode &&
            row.case_id === item.id &&
            row.instance_id === port.instance_id &&
            row.port_role === port.port_role,
        ) ?? [];
      return [
        ordinary,
        ...taps.map((tap) =>
          evaluateSite(input, port, feed, item, graph, joint, tap, jointScopeVerified),
        ),
      ].filter((row): row is NonNullable<typeof row> => !!row);
    });
  const cut = new Set(assist?.bypass.map(({ id }) => id));
  const graph = assist ? input.graph.filter(({ id }) => !cut.has(id)) : input.graph;
  const singleInventory = current ? accountFaultSites(input, graph, input.feeds, false) : undefined;
  const single =
    singleInventory?.sites ??
    input.feeds
      .filter(({ state }) => state !== 'unavailable')
      .flatMap((feed) => input.ports.flatMap((port) => use(graph, port, feed, false)));
  const external = assist && input.feeds.find(({ mode }) => mode === assist.external_mode);
  const combinedSites = (jointScopeVerified: boolean) =>
    assist && external
      ? input.ports.flatMap((port) =>
          use(graph, port, { ...external, points: assist.output.points }, true, jointScopeVerified),
        )
      : [];
  const jointInventory = (verified: boolean) =>
    current && assist && external
      ? accountFaultSites(
          input,
          graph,
          [{ ...external, points: assist.output.points }],
          true,
          verified,
        )
      : undefined;
  const initialJoint = jointInventory(false);
  const joint = initialJoint?.sites ?? combinedSites(false);
  const joint_scope_digest = joint.length
    ? passportDigest({
        input: assist!.input,
        output: assist!.output,
        bypass: assist!.bypass,
        sites: joint.map(({ scope_digest }) => scope_digest),
        interruption: 'joint_envelope_through_total_clearing',
        ...(initialJoint
          ? {
              required_sites: initialJoint.dispositions
                .filter(
                  ({ disposition }) => disposition !== 'inapplicable' && disposition !== 'isolated',
                )
                .map(({ site_id }) => site_id),
            }
          : {}),
      })
    : undefined;
  const jointConditions =
    initialJoint && joint.length
      ? studyConditions(basis, {
          source_response_digest: passportDigest(
            joint.map((site) => site.study_conditions!.source_response_digest),
          ),
          path_impedance_digest: passportDigest(
            joint.map((site) => site.study_conditions!.path_impedance_digest),
          ),
          interruption_assumptions_digest: passportDigest(
            joint.map((site) => site.study_conditions!.interruption_assumptions_digest),
          ),
        })
      : undefined;
  const jointlyScoped = !!(
    joint_scope_digest &&
    joint_scope_digest === basis.assist_output_study?.scope_digest &&
    (!current ||
      (studyConditionsMatch(basis.assist_output_study?.electrical_conditions, jointConditions) &&
        initialJoint?.dispositions.every(
          (row) => row.status === 'satisfied' || row.reason === 'fault_application',
        )))
  );
  const uniqueIds = (ids: readonly string[]) => new Set(ids).size === ids.length;
  const finalJoint = jointlyScoped ? jointInventory(true) : initialJoint;
  const sites = [
    ...single,
    ...(finalJoint?.sites ?? (jointlyScoped ? combinedSites(true) : joint)),
  ];
  const dispositions = [
    ...(singleInventory?.dispositions ?? []),
    ...(finalJoint?.dispositions ?? []),
  ];
  const inventory = statusOf([
    compared(input.project(basis.assumption_id)),
    compared(
      faultBand(basis.frequency_hz, Number.MIN_VALUE) &&
        bound(basis.frequency_hz, input.frequency_hz),
    ),
    compared(faultBand(basis.ambient_c, -Infinity) && bound(basis.ambient_c, input.ambient_c)),
    compared(faultBand(basis.conductor_temperature_c, -Infinity)),
    compared(Number.isFinite(basis.maximum_clearing_s) && basis.maximum_clearing_s > 0),
    compared(
      uniqueIds(basis.cases.map(({ id }) => id)) && uniqueIds(sites.map(({ site_id }) => site_id)),
    ),
    compared(uniqueIds((basis.return_taps ?? []).map(({ id }) => id))),
    compared(
      (basis.return_taps ?? [])
        .filter(({ mode }) =>
          input.feeds.some((feed) => feed.mode === mode && feed.state !== 'unavailable'),
        )
        .every(({ id }) =>
          current
            ? dispositions.some(({ return_tap }) => return_tap === id)
            : sites.some(({ tap }) => tap?.id === id),
        ),
    ),
    compared(
      (basis.explicit_studies ?? [])
        .filter(({ site_id }) =>
          input.feeds.some(
            (feed) => site_id.startsWith(feed.mode + '/') && feed.state !== 'unavailable',
          ),
        )
        .every(
          ({ site_id }) =>
            (current ? dispositions : sites).some((site) => site.site_id === site_id) ||
            !sites.some((site) => site.mode === site_id.split('/')[0]),
        ) || undefined,
    ),
    compared(
      current ||
        [...requiredClasses].every((faultClass) =>
          basis.cases.some((item) => item.fault_class === faultClass),
        ) ||
        undefined,
    ),
    compared(
      !assist ||
        (assist.bypass.length === (assist.bypass_poles ?? 2) && jointlyScoped) ||
        undefined,
    ),
    ...input.feeds
      .filter(({ state }) => state !== 'unavailable')
      .map(({ mode }) => compared(single.some((site) => site.mode === mode) || undefined)),
  ]);
  const selectivityInventory =
    !!input.selectivity && input.selectivity.version !== 'ac-protection-selectivity.v1';
  const coordinationSites = selectivityInventory
    ? new Map(sites.map((site) => [site.site_id, site]))
    : undefined;
  const coordinationObligations = coordinationSites
    ? dispositions.map((row) => {
        const site = coordinationSites.get(row.site_id);
        const comparison = site?.time_current_coordination;
        const disposition =
          row.disposition === 'isolated' || row.disposition === 'inapplicable'
            ? row.disposition
            : site?.coordination_path === 'no_series_relationship'
              ? 'no_series_relationship'
              : site?.coordination_path === 'series' && comparison
                ? 'series_comparison'
                : 'unresolved';
        const status: PassportStatus =
          disposition === 'series_comparison'
            ? comparison!.status
            : disposition === 'unresolved'
              ? 'unresolved'
              : 'satisfied';
        return { site_id: row.site_id, mode: row.mode, disposition, status, reason: row.reason };
      })
    : undefined;
  const receipt = {
    version:
      input.selectivity?.version === 'ac-protection-selectivity.v3' && current
        ? 'automatic-ac-fault-receipt.v4'
        : selectivityInventory && current
          ? 'automatic-ac-fault-receipt.v3'
          : current
            ? 'automatic-ac-fault-receipt.v2'
            : 'automatic-ac-fault-receipt.v1',
    source_inventory: input.feeds,
    sites,
    joint_scope_digest: joint_scope_digest ?? null,
    inventory_status: current
      ? statusOf([inventory, ...dispositions.map(({ status }) => status)])
      : inventory,
    ...(current ? { dispositions, joint_study_conditions: jointConditions ?? null } : {}),
    ...(coordinationObligations ? { coordination_obligations: coordinationObligations } : {}),
  };
  return {
    receipt,
    status: statusOf([receipt.inventory_status, ...sites.map(({ status }) => status)]),
    input_requirements:
      current && external
        ? (singleInventory?.dispositions ?? [])
            .filter(
              (row) =>
                row.mode === external.mode &&
                row.disposition !== 'inapplicable' &&
                row.disposition !== 'isolated',
            )
            .map((row) => {
              const site = single.find(({ site_id }) => site_id === row.site_id);
              return {
                site_id: row.site_id,
                status: site?.effective_envelope_status ?? row.status,
                frequency_hz: external.frequency_hz ?? null,
                effective: site?.effective ?? null,
              };
            })
        : [],
    input_faults:
      assist && external
        ? single
            .filter((site) => site.mode === external.mode)
            .flatMap((site) => (site.automatic ? [site.automatic] : []))
        : [],
    combined_fault: jointlyScoped ? basis.assist_output_study?.study : undefined,
  };
}
