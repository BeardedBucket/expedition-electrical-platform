import { acTerminalRating } from './ac-design-fitting.js';
import type { FittedAcConductor, FittedAcLead } from './ac-design-contracts.js';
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
}
export interface AcFaultFeed extends Port {
  mode: Mode;
  component_id: string;
  port_id?: string;
  state: 'available' | 'potential' | 'unavailable';
  frequency_hz?: Range;
  voltage_v?: Range;
  line_to_line_v?: Range;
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
  protective_contacts: ReadonlySet<string>;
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
  assist?: {
    input: Port;
    output: Port;
    bypass: readonly AcFaultEdge[];
    external_mode: Mode;
    supplemental: AcFaultFeed;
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
      const terminal = record && acTerminalRating(record, point);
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
) {
  const protective = (edges: readonly AcFaultEdge[]) =>
    edges.filter(({ id }) => input.protective_contacts.has(id)).reverse();
  const line = protective(outgoing);
  const second = faultClass === 'l1_l2' ? protective([...returning].reverse()) : [];
  const nearest = [line[0], second[0]].filter((row): row is AcFaultEdge => !!row);
  const required = faultClass === 'l1_l2' ? 2 : 1;
  const rows = nearest.map(({ id }) => input.protection(mode, id, !!joint));
  const common =
    required === 1 ||
    (rows.length === 2 &&
      rows.every((row) => row?.common_trip) &&
      rows[0]?.instance_id === rows[1]?.instance_id);
  const qualification = (edge: AcFaultEdge) => {
    const application = input.protection(mode, edge.id, !!joint)?.application;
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
  const [pole, neutral] = acFaultConductors[item.fault_class];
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
  const returning =
    returned && (tap && returnEdge ? [returnEdge, ...returned.route] : returned.route);
  const possibleOtherSources = input.feeds.filter(
    (other) =>
      other.instance_id !== feed.instance_id && input.route(other.points[pole], line, graph),
  );
  const contributorFeed = joint
    ? (input.feeds.find((row) => row.instance_id === feed.instance_id) ?? feed)
    : feed;
  const contributors = [
    contributorFeed,
    ...possibleOtherSources,
    ...(joint && input.assist ? [input.assist.supplemental] : []),
  ].map((row) => ({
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
  const physical =
    outgoing && returning && !outgoing.some((edge) => returning.some(({ id }) => id === edge.id));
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
  const jointReturnFrom = bondIndex < 0 ? feed.points.ac_neutral : returning?.[bondIndex]?.to;
  const externalReturn = joint
    ? uniqueRoute(input, jointReturnFrom, contributorFeed.points.ac_neutral, input.graph)
    : undefined;
  const owners = new Set([site.instance_id, ...contributors.map(({ instance_id }) => instance_id)]);
  for (const path of [outgoing, returning, externalSupply, externalReturn])
    for (const { from, to } of path ?? []) {
      owners.add(from.split('/')[0]!);
      owners.add(to.split('/')[0]!);
    }
  const scope = {
    case_id: item.id,
    fault_class: item.fault_class,
    fault: item.fault,
    interruption_state: joint ? 'joint_envelope_through_total_clearing' : 'independent_static_feed',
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
    tap: tap ?? null,
    fitted_conductors: [
      ...fittedWiring(outgoing),
      ...fittedWiring(returning),
      ...fittedWiring(externalSupply),
      ...fittedWiring(externalReturn),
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
  const response = unique(
    input.basis.sources.filter(
      (row) =>
        row.source_instance_id === feed.instance_id &&
        row.component_id === feed.component_id &&
        row.port_id === feed.port_id &&
        row.mode === feed.mode &&
        row.fault_class === item.fault_class,
    ),
  );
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
  const partial =
    !solved && resistanceFloor && resistanceFloor > 0 && response
      ? {
          prospective_a: { min: 0, max: response.voltage_v.max / resistanceFloor },
          working_voltage_v: response.voltage_v,
          maximum_clearing_s: Math.min(input.basis.maximum_clearing_s, response.available_s),
        }
      : undefined;
  const studies = input.basis.explicit_studies?.filter((row) => row.site_id === site_id) ?? [];
  const scoped = unique(studies.filter((row) => row.scope_digest === scope_digest));
  const jointStudy = input.basis.assist_output_study;
  const jointSelected =
    joint &&
    jointScopeVerified &&
    jointStudy &&
    jointStudy.interruption === 'joint_envelope_through_total_clearing'
      ? jointStudy.study
      : undefined;
  const explicit = joint ? jointSelected : scoped?.study;
  const jointConnectivity = !joint || (!!externalSupply && !!externalReturn);
  const applied =
    physical &&
    jointConnectivity &&
    pairStatus === 'satisfied' &&
    studyValid(input, explicit, requiredVoltage, frequency)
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
          maximum_clearing_s: Math.min(applied.maximum_clearing_s, input.basis.maximum_clearing_s),
        }));
  const partialConflict =
    partial && applied && applied.prospective_a.min > partial.prospective_a.max;
  const fault = !reconciled
    ? partial
    : partial
      ? {
          ...reconciled,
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
    response?.upstream_protection,
    sourceValid && solved?.applicable && response.response.kind === 'current_limited_output'
      ? response.response.upper_exposure
      : undefined,
    applied && joint ? applied : undefined,
  );
  const terminalPart = (point: string | undefined): Part[] => {
    if (!point) return [];
    const slash = point.indexOf('/');
    const record = input.records.get(point.slice(0, slash));
    const rating =
      record &&
      acTerminalRating(
        record,
        record.connection_points?.find(({ id }) => id === point.slice(slash + 1)),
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
  const allParts = new Map(
    [
      ...nonsharedEdges.flatMap((edge) => physicalParts(input, edge)),
      ...parts,
      ...terminalPart(line),
      ...(!tap ? terminalPart(counter) : []),
      ...terminalPart(source),
      ...terminalPart(sourceReturn),
    ].map((part) => [part.kind + '/' + part.id, part]),
  );
  const exposures = [...allParts.values()].map(({ id, kind, limit }) => {
    const zone =
      joint && nonshared.has(id) && !jointShared.has(id) && id !== line && id !== counter
        ? 'contributor'
        : joint
          ? 'shared'
          : 'independent';
    const published = input.basis.assist_output_study?.nonshared_let_through;
    const exposure =
      zone === 'contributor' &&
      applied &&
      fault &&
      validExposure(published) &&
      published!.maximum_clearing_s <= fault.maximum_clearing_s
        ? published
        : zone === 'contributor'
          ? undefined
          : evaluated.exposure;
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
    protections: evaluated.protections,
    exposures,
    status: statusOf([
      physical && jointConnectivity && !possibleOtherSources.length ? 'satisfied' : 'unresolved',
      pairStatus,
      compared(conflict || partialConflict ? false : fault ? true : undefined),
      compared(studies.length ? !!scoped && studies.length === 1 : true),
      !joint && item.qualification === 'automatic_required' && !derived
        ? 'unresolved'
        : 'satisfied',
      joint && !validExposure(jointStudy?.nonshared_let_through) ? 'unresolved' : 'satisfied',
      evaluated.status,
      ...exposures.map(({ status }) => status),
    ]),
  };
}

export function evaluateInstalledAcFaults(input: Installation) {
  const { basis, assist } = input;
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
  const single = input.feeds
    .filter(({ state }) => state !== 'unavailable')
    .flatMap((feed) => input.ports.flatMap((port) => use(graph, port, feed, false)));
  const external = assist && input.feeds.find(({ mode }) => mode === assist.external_mode);
  const combinedSites = (jointScopeVerified: boolean) =>
    assist && external
      ? input.ports.flatMap((port) =>
          use(graph, port, { ...external, points: assist.output.points }, true, jointScopeVerified),
        )
      : [];
  const joint = combinedSites(false);
  const joint_scope_digest = joint.length
    ? passportDigest({
        input: assist!.input,
        output: assist!.output,
        bypass: assist!.bypass,
        sites: joint.map(({ scope_digest }) => scope_digest),
        interruption: 'joint_envelope_through_total_clearing',
      })
    : undefined;
  const jointlyScoped = !!(
    joint_scope_digest && joint_scope_digest === basis.assist_output_study?.scope_digest
  );
  const uniqueIds = (ids: readonly string[]) => new Set(ids).size === ids.length;
  const sites = [...single, ...(jointlyScoped ? combinedSites(true) : joint)];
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
        .every(({ id }) => sites.some(({ tap }) => tap?.id === id)),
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
            sites.some((site) => site.site_id === site_id) ||
            !sites.some((site) => site.mode === site_id.split('/')[0]),
        ) || undefined,
    ),
    compared(
      [...requiredClasses].every((faultClass) =>
        basis.cases.some((item) => item.fault_class === faultClass),
      ) || undefined,
    ),
    compared(!assist || (assist.bypass.length === 2 && jointlyScoped) || undefined),
    ...input.feeds
      .filter(({ state }) => state !== 'unavailable')
      .map(({ mode }) => compared(single.some((site) => site.mode === mode) || undefined)),
  ]);
  const receipt = {
    version: 'automatic-ac-fault-receipt.v1',
    source_inventory: input.feeds,
    sites,
    joint_scope_digest: joint_scope_digest ?? null,
    inventory_status: inventory,
  };
  return {
    receipt,
    status: statusOf([inventory, ...sites.map(({ status }) => status)]),
    input_faults:
      assist && external
        ? single
            .filter((site) => site.mode === external.mode)
            .flatMap((site) => (site.automatic ? [site.automatic] : []))
        : [],
    combined_fault: jointlyScoped ? basis.assist_output_study?.study : undefined,
  };
}
