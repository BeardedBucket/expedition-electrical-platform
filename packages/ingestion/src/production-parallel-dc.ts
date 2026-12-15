import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { protectiveQuantity } from './production-fuse-application.js';
import type { QualifiedFactArtifact } from './production-contracts.js';

type Model = NonNullable<ComponentLibraryRecord['physical_connection_model']>;
type Pair = NonNullable<Model['parallel_dc_connections']>[number];
type Shutdown = NonNullable<Model['parallel_dc_shutdown']>[number];
type Contact = NonNullable<ComponentLibraryRecord['conductive_relationships']>[number];
const identifier = '[a-z0-9][a-z0-9._-]*';
const conductors = new RegExp(
  `^parallel dc terminals at port (${identifier}) (positive|negative): (.+)$`,
  'i',
);
const shutdown = new RegExp(`^open leg response at dc port (${identifier}): (.+)$`, 'i');
const id = new RegExp(`^${identifier}$`, 'i');

export function parallelDcAtom(fact: QualifiedFactArtifact) {
  const label = fact.metadata.source_label?.trim().toLowerCase() ?? '';
  const pair = conductors.exec(label);
  if (pair)
    return {
      port: pair[1],
      pole: pair[2] as 'positive' | 'negative',
      group: pair[1] + '/' + pair[2],
      member: pair[3],
    };
  const response = shutdown.exec(label);
  if (response)
    return {
      port: response[1],
      pole: undefined,
      group: response[1] + '/shutdown',
      member: response[2],
    };
}

/** Publication authority only supplies permitted terminals, tested limits and
 * equipment shutdown. Project resistance, sharing and fault studies remain
 * independent, including the evidence for operation after opening a leg. */
export function composeParallelDc(
  facts: readonly QualifiedFactArtifact[],
  source: string,
  groups: Model['groups'],
  terminals: Model['terminals'],
  contacts: readonly Contact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
): Pick<Model, 'parallel_dc_connections' | 'parallel_dc_shutdown'> | undefined {
  const entries = new Map<
    string,
    {
      identity: NonNullable<ReturnType<typeof parallelDcAtom>>;
      rows: Map<string, QualifiedFactArtifact>;
    }
  >();
  for (const fact of facts) {
    const identity = parallelDcAtom(fact);
    if (!identity || !owned(fact)) return undefined;
    const entry = entries.get(identity.group) ?? { identity, rows: new Map() };
    if (entry.rows.has(identity.member)) return undefined;
    entry.rows.set(identity.member, fact);
    entries.set(identity.group, entry);
  }
  const pairs: Pair[] = [];
  const protections: Shutdown[] = [];
  for (const [, { identity, rows }] of [...entries].sort(([a], [b]) => a.localeCompare(b))) {
    const { port, pole } = identity;
    const group = groups.find((item) => item.port_id === port && item.domain === 'dc');
    if (!group) return undefined;
    const text = (member: string) => {
      const fact = rows.get(member);
      return fact && !fact.metadata.source_unit
        ? String(fact.metadata.raw_value).trim().toLowerCase()
        : undefined;
    };
    const quantity = (member: string, unit: string) => {
      const fact = rows.get(member);
      return fact && protectiveQuantity(fact, unit);
    };
    if (!pole) {
      const maximum_current_a = quantity('maximum current', 'a');
      const maximum_response_s = quantity('maximum shutdown time', 's');
      if (
        rows.size !== 3 ||
        text('operation') !== 'detects an open leg and latches off until reset' ||
        !maximum_current_a ||
        !maximum_response_s
      )
        return undefined;
      protections.push({
        port_id: port,
        source_ref_id: source,
        mode: 'detect_open_leg_and_latch_off',
        maximum_current_a,
        maximum_response_s,
      });
      continue;
    }
    const points = text('terminal pair')?.split(/\s*,\s*/);
    const relationship_id = text('common conductive contact');
    const disposition = text('connection authorization');
    const relationship = contacts.find((item) => item.id === relationship_id);
    const hasFault = [...rows.keys()].some((key) => key.startsWith('fault '));
    const working_voltage_v = quantity('fault working voltage', 'vdc');
    const maximum_a2s = quantity('fault energy withstand', 'a²s');
    const maximum_s = quantity('fault duration', 's');
    const maximum_dc_time_constant_ms = quantity('fault maximum dc time constant', 'ms');
    const fault =
      working_voltage_v && maximum_a2s && maximum_s && maximum_dc_time_constant_ms
        ? { working_voltage_v, maximum_a2s, maximum_s, maximum_dc_time_constant_ms }
        : undefined;
    if (
      rows.size !== (hasFault ? 7 : 3) ||
      (hasFault && !fault) ||
      !points ||
      points.length !== 2 ||
      points[0] === points[1] ||
      !relationship_id ||
      !relationship ||
      (disposition !== 'permitted' && disposition !== 'prohibited') ||
      !points.every(
        (point) =>
          id.test(point) &&
          group.terminal_ids.includes(point) &&
          terminals.some((row) => row.point_id === point && row.conductor === pole) &&
          relationship.participants.some(
            (part) => part.kind === 'connection_point' && part.id === point,
          ),
      )
    )
      return undefined;
    pairs.push({
      port_id: port,
      conductor: pole,
      point_ids: [points[0], points[1]],
      relationship_id,
      disposition,
      source_ref_id: source,
      ...(fault ? { fault } : {}),
    });
  }
  if (
    protections.some(
      ({ port_id }) =>
        !pairs.some((pair) => pair.port_id === port_id && pair.disposition === 'permitted'),
    )
  )
    return undefined;
  return {
    ...(pairs.length ? { parallel_dc_connections: pairs } : {}),
    ...(protections.length ? { parallel_dc_shutdown: protections } : {}),
  };
}
