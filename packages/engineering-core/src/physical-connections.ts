import type { ComponentLibraryRecord } from './component-library.js';

export type PhysicalConductor =
  | 'positive'
  | 'negative'
  | 'dc_common_return'
  | 'functional_ground'
  | 'ac_line'
  | 'ac_neutral'
  | 'equipment_ground'
  | 'protective_earth'
  | 'switch_contact'
  | 'unknown';

/** Source-owned permission for a specific two-position DC pole. The
 * conductive relationship has its own aggregate continuous limits. */
export interface ParallelDcConnection {
  readonly port_id: string;
  readonly conductor: 'positive' | 'negative';
  readonly point_ids: readonly [string, string];
  readonly relationship_id: string;
  readonly disposition: 'permitted' | 'prohibited';
  readonly source_ref_id: string;
  readonly fault?: {
    readonly working_voltage_v: number;
    readonly maximum_a2s: number;
    readonly maximum_s: number;
    readonly maximum_dc_time_constant_ms: number;
  };
}

/** Integrated equipment detects an open leg and latches current off. Its
 * published applicability is evaluated independently of normal protection. */
export interface ParallelDcShutdown {
  readonly port_id: string;
  readonly source_ref_id: string;
  readonly mode: 'detect_open_leg_and_latch_off';
  readonly maximum_current_a: number;
  readonly maximum_response_s: number;
}

export interface PhysicalConnectionModel {
  readonly parallel_dc_connections?: readonly ParallelDcConnection[];
  readonly parallel_dc_shutdown?: readonly ParallelDcShutdown[];
  readonly version: 'physical-connection-model.v1';
  readonly terminals: readonly {
    readonly point_id: string;
    readonly label: string | null;
    readonly conductor: PhysicalConductor;
    readonly source_fact_ids: readonly string[];
  }[];
  readonly groups: readonly {
    readonly id: string;
    readonly domain: 'dc' | 'ac' | 'unknown';
    readonly port_id?: string;
    readonly terminal_ids: readonly string[];
    readonly source_fact_ids: readonly string[];
  }[];
}

/** Logical conductor functions are interpretations of a source-owned electrical
 * function, not manufacturer pin labels. Returning this view does not mutate the
 * canonical record or assign polarity to an unidentified physical lead. */
export function logicalElectricalConnections(record: ComponentLibraryRecord) {
  return (record.ports ?? []).map((port) => {
    const functions =
      record.engineering_profile?.functional_model?.functions.filter((f) =>
        f.interfaces.some((i) => i.port_id === port.id),
      ) ?? [];
    const groups =
      record.physical_connection_model?.groups.filter((g) => g.port_id === port.id) ?? [];
    const groupedTerminals =
      record.physical_connection_model?.terminals.filter((t) =>
        groups.some((g) => g.terminal_ids.includes(t.point_id)),
      ) ?? [];
    const assigned = (record.connection_points ?? []).filter(
      (p) => p.port_id === port.id && p.terminal_assignment,
    );
    const terminals = [
      ...groupedTerminals,
      ...assigned
        .filter((p) => !groupedTerminals.some((t) => t.point_id === p.id))
        .map((p) => ({
          point_id: p.id,
          conductor: p.terminal_assignment!.potential,
          source_fact_ids: [p.terminal_assignment!.source_fact_id],
        })),
    ];
    const connectors = (record.physical_connectors ?? []).filter((c) =>
      record.physical_connector_associations?.some(
        (a) =>
          a.connector_id === c.id &&
          ((a.target.kind === 'port' && a.target.id === port.id) ||
            (['terminal', 'connection_point'].includes(a.target.kind) &&
              terminals.some((t) => t.point_id === a.target.id))),
      ),
    );
    // These functions describe two-potential DC energy interfaces. A switch,
    // busbar, monitor or arbitrary DC-labelled port is not evidence of a pair.
    const pair =
      port.domain === 'dc' &&
      functions.some((f) =>
        [
          'pv_source',
          'battery',
          'dc_converter',
          'charge_controller',
          'inverter',
          'inverter_charger',
          'load',
        ].includes(f.kind),
      );
    const conductors: PhysicalConductor[] = pair
      ? ['positive', 'negative']
      : [...new Set(terminals.map((t) => t.conductor).filter((c) => c !== 'unknown'))];
    return {
      port_id: port.id,
      domain: port.domain,
      direction: port.direction,
      origin: 'engineering_interpretation' as const,
      source_fact_ids: [
        ...new Set(
          functions
            .flatMap((f) => f.source_fact_ids)
            .concat(groups.flatMap((g) => g.source_fact_ids)),
        ),
      ],
      conductors: conductors.map((conductor) => {
        const matches = terminals.filter(
          (t) =>
            t.conductor === conductor ||
            (conductor === 'negative' && t.conductor === 'dc_common_return'),
        );
        return {
          conductor,
          physical_point_id: matches.length === 1 ? matches[0]!.point_id : null,
          physical_point_ids: matches.map((t) => t.point_id),
        };
      }),
      observed_point_ids: terminals.map((t) => t.point_id),
      terminations: connectors,
      termination_family: connectors.length === 1 ? (connectors[0]!.type ?? null) : null,
      // Missing connector identification never removes the logical port. Actual
      // mating/termination proof belongs to the installed binding below.
      installation_required: [
        'polarity_mapping',
        'mating_compatibility',
        'conductor_termination',
      ] as const,
    };
  });
}

export interface InstalledConnectionVerification {
  readonly assumption_id: string;
  readonly mapping_status: 'confirmed' | 'unresolved';
  readonly assignments: readonly {
    readonly conductor: PhysicalConductor;
    readonly point_id: string;
  }[];
  readonly mating_compatibility: 'confirmed' | 'unresolved';
  readonly conductor_termination: 'confirmed' | 'unresolved';
}

/** An explicit hypothetical installation may resolve an unidentified lead. It
 * never rewrites a manufacturer's pinout. A contrary known pinout blocks, and
 * omitted/unconfirmed mapping or mating evidence remains unknown. */
export function evaluateInstalledConnection(
  record: ComponentLibraryRecord,
  portId: string,
  verification?: InstalledConnectionVerification,
) {
  const view = logicalElectricalConnections(record).find((v) => v.port_id === portId);
  if (!view) return { status: 'unresolved' as const, reason: 'Logical interface is absent' };
  if (!verification)
    return {
      status: 'unresolved' as const,
      reason: 'Installed polarity, mating and conductor termination are not established',
    };
  const assignments = verification.assignments;
  const invalid =
    new Set(assignments.map((a) => a.conductor)).size !== assignments.length ||
    new Set(assignments.map((a) => a.point_id)).size !== assignments.length ||
    assignments.some(
      (a) =>
        !view.observed_point_ids.includes(a.point_id) ||
        !view.conductors.some((c) => c.conductor === a.conductor) ||
        (() => {
          const declared =
            record.physical_connection_model?.terminals.find((t) => t.point_id === a.point_id)
              ?.conductor ??
            record.connection_points?.find((p) => p.id === a.point_id)?.terminal_assignment
              ?.potential;
          return (
            declared !== undefined &&
            declared !== 'unknown' &&
            declared !== a.conductor &&
            !(a.conductor === 'negative' && declared === 'dc_common_return')
          );
        })() ||
        view.conductors.some(
          (c) =>
            c.conductor === a.conductor &&
            c.physical_point_ids.length > 0 &&
            !c.physical_point_ids.includes(a.point_id),
        ),
    );
  if (invalid)
    return {
      status: 'blocked' as const,
      reason:
        'Installed mapping contradicts the interface or source-established terminal assignment',
    };
  const complete =
    view.conductors.length > 0 &&
    view.conductors.every((c) => assignments.some((a) => a.conductor === c.conductor));
  return complete &&
    verification.mapping_status === 'confirmed' &&
    verification.mating_compatibility === 'confirmed' &&
    verification.conductor_termination === 'confirmed'
    ? {
        status: 'satisfied' as const,
        reason:
          'Explicit installed mapping, mating and termination premise; no source pinout change',
      }
    : {
        status: 'unresolved' as const,
        reason: 'Installed connection evidence is incomplete or unconfirmed',
      };
}

const dcOnly = ['positive', 'negative', 'dc_common_return'];
const acOnly = ['ac_line', 'ac_neutral'];
const independentGround = ['functional_ground', 'equipment_ground', 'protective_earth'];

/** Physical identity and group membership are evidence, never a conductive tie,
 * power path, neutral bond, wire recommendation or installed proof. */
export function physicalConnectionErrors(record: ComponentLibraryRecord): string[] {
  const model = record.physical_connection_model;
  if (!model) return [];
  const sourceIds = new Set([
    ...(record.engineering_profile?.source_specification?.facts.map((f) => f.id) ?? []),
    ...(record.source_refs ?? []).flatMap((s) => (Array.isArray(s.fact_ids) ? s.fact_ids : [])),
  ]);
  const points = new Map(record.connection_points?.map((p) => [p.id, p]));
  const terminals = new Map(model.terminals.map((t) => [t.point_id, t]));
  const groups = new Set(model.groups.map((g) => g.id));
  const ports = new Map(record.ports?.map((p) => [p.id, p]));
  const usedBy = new Map<string, string[]>();
  const errs: string[] = [];
  if (terminals.size !== model.terminals.length || groups.size !== model.groups.length)
    errs.push('Duplicate physical terminal or group identity');
  for (const t of model.terminals) {
    const point = points.get(t.point_id);
    if (!point) errs.push(`Terminal ${t.point_id} has no canonical connection point`);
    if (t.source_fact_ids.some((id) => !sourceIds.has(id)))
      errs.push(`Terminal ${t.point_id} names unowned source evidence`);
    if (
      point?.port_id &&
      (independentGround.includes(t.conductor) || t.conductor === 'dc_common_return')
    )
      errs.push(`Terminal ${t.point_id} cannot assert individual logical power-port ownership`);
    if (
      point?.terminal_assignment &&
      ![t.conductor, 'unknown'].includes(point.terminal_assignment.potential)
    )
      errs.push(`Terminal ${t.point_id} contradicts its published pin assignment`);
  }
  for (const g of model.groups) {
    if (g.port_id && ports.get(g.port_id)?.domain !== g.domain)
      errs.push(`Group ${g.id} logical port is absent or has a different domain`);
    if (g.source_fact_ids.some((id) => !sourceIds.has(id)))
      errs.push(`Group ${g.id} names unowned source evidence`);
    for (const id of g.terminal_ids) {
      const t = terminals.get(id);
      const list = usedBy.get(id) ?? [];
      list.push(g.id);
      usedBy.set(id, list);
      if (!t) {
        errs.push(`Group ${g.id} names an undefined terminal`);
        continue;
      }
      if (
        (g.domain !== 'dc' && t.conductor === 'dc_common_return') ||
        (g.domain === 'ac' && dcOnly.includes(t.conductor)) ||
        (g.domain === 'dc' && acOnly.includes(t.conductor))
      )
        errs.push(`Group ${g.id} contradicts the domain of terminal ${id}`);
      const port = points.get(id)?.port_id;
      if (g.port_id && port && g.port_id !== port)
        errs.push(`Group ${g.id} contradicts the exact port assigned to terminal ${id}`);
    }
  }
  for (const t of model.terminals) {
    const memberships = usedBy.get(t.point_id) ?? [];
    if (memberships.length === 0 && !independentGround.includes(t.conductor))
      errs.push(`Terminal ${t.point_id} has no physical group`);
    if (memberships.length > 1 && t.conductor !== 'dc_common_return')
      errs.push(
        `Terminal ${t.point_id} belongs to multiple groups without an explicit common return`,
      );
  }
  const ownsPublication = (id: string) =>
    record.source_refs?.some(
      (ref) =>
        ref.id === id &&
        typeof ref.content_hash === 'string' &&
        /^sha256:[a-f0-9]{64}$/.test(ref.content_hash),
    );
  const exactPairs = new Set<string>();
  for (const row of model.parallel_dc_connections ?? []) {
    const key = JSON.stringify([row.port_id, row.conductor, [...row.point_ids].sort()]);
    const group = model.groups.find(({ port_id }) => port_id === row.port_id);
    const relationship = record.conductive_relationships?.find(
      ({ id }) => id === row.relationship_id,
    );
    if (
      exactPairs.has(key) ||
      ports.get(row.port_id)?.domain !== 'dc' ||
      new Set(row.point_ids).size !== 2 ||
      !ownsPublication(row.source_ref_id) ||
      !row.point_ids.every(
        (id) =>
          group?.terminal_ids.includes(id) &&
          terminals.get(id)?.conductor === row.conductor &&
          relationship?.participants.some(
            (part) => part.kind === 'connection_point' && part.id === id,
          ),
      )
    )
      errs.push(
        `Parallel DC connection at ${row.port_id} requires distinct, source-owned positions on its own conductive relationship`,
      );
    exactPairs.add(key);
  }
  const controls = new Set<string>();
  for (const row of model.parallel_dc_shutdown ?? []) {
    const port = ports.get(row.port_id);
    if (
      controls.has(row.port_id) ||
      port?.domain !== 'dc' ||
      !ownsPublication(row.source_ref_id) ||
      !model.parallel_dc_connections?.some(
        (connection) =>
          connection.port_id === row.port_id && connection.disposition === 'permitted',
      )
    )
      errs.push(
        `Parallel DC shutdown at ${row.port_id} requires an exact source-owned equipped port`,
      );
    controls.add(row.port_id);
  }
  return errs;
}

/** A passive disconnect witness needs the exact two channel terminals and
 * published selectable open/closed states. Shared polarity and category
 * membership supply neither one, and nothing here asserts fault interruption. */
export function passiveDisconnectWitness(
  record: ComponentLibraryRecord,
  first: string | null | undefined,
  second: string | null | undefined,
) {
  if (
    record.product_role !== 'disconnect' ||
    !first ||
    !second ||
    first === second ||
    !record.switching
  )
    return undefined;
  // A passive contact has no declared power direction. Do not substitute
  // directional ports or an invalid terminal layout for an exact contact.
  const ports = record.ports ?? [];
  if (
    physicalConnectionErrors(record).length ||
    ![first, second].every((id) =>
      ports.some(
        (port) => port.id === id && port.domain === 'dc' && port.direction === 'bidirectional',
      ),
    )
  )
    return undefined;
  const group = (port: string) =>
    record.physical_connection_model?.groups.filter(
      (g) => g.port_id === port && g.domain === 'dc' && g.terminal_ids.length === 1,
    );
  const a = group(first),
    b = group(second);
  if (a?.length !== 1 || b?.length !== 1) return undefined;
  const left = a[0]!.terminal_ids[0]!,
    right = b[0]!.terminal_ids[0]!;
  if (left === right) return undefined;
  const model = record.physical_connection_model!;
  if (
    ![left, right].every((id) =>
      model.terminals.some((t) => t.point_id === id && t.conductor === 'switch_contact'),
    )
  )
    return undefined;
  const relationship = record.conductive_relationships?.find(
    (r) =>
      r.participants.length === 2 &&
      r.participants.every((p) => p.kind === 'connection_point' && [left, right].includes(p.id)) &&
      new Set(r.participants.map((p) => p.id)).size === 2,
  );
  if (!relationship || !record.switching.controlled_relationship_ids.includes(relationship.id))
    return undefined;
  const closed = record.switching.configurations.find((c) =>
    c.active_relationship_ids.includes(relationship.id),
  );
  const open = record.switching.configurations.find(
    (c) => !c.active_relationship_ids.includes(relationship.id),
  );
  return closed && open ? { relationship, open, closed, physical_groups: [a[0], b[0]] } : undefined;
}
