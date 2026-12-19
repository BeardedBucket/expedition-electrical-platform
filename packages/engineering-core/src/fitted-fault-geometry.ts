import type { ComponentLibraryRange as Range } from './component-library.js';
import { addFaultBands, faultBand } from './dc-fault-network.js';
import { usesPhysicalDcFaultGeometry, type AutomaticDcFaultBasis } from './dc-fault-contracts.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import type { FittedRunEvidence } from './fitted-route-evidence.js';
import type { InstalledPowerEdge } from './installed-power-topology.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { circuitLegResistance, type ConductorLeg, type Termination } from './installed-circuit.js';
import { validateInstalledReturn } from './installed-return-path.js';
import { projectWitness } from './circuit-demand-evidence.js';

const zero = { min: 0, max: 0 };
const unfitted = (reason: string, status: PassportStatus = 'unresolved') =>
  ({ status, reason }) as const;
const sum = (values: readonly Range[]) => values.reduce(addFaultBands, zero);
type PassiveRow = NonNullable<AutomaticDcFaultBasis['passive_paths']>[number];

export function fittedFaultGeometry(
  context: InstalledSystemContext,
  basis: AutomaticDcFaultBasis,
  runs: ReadonlyMap<string, FittedRunEvidence>,
) {
  const { topology, bindings, edges } = context;
  const alias = new Map<string, string>([
    ...(topology.source_protection?.physical_endpoints ?? []).map(
      ({ endpoint_id, binding_id }) => [endpoint_id, binding_id] as const,
    ),
    ...(topology.source_protection?.external_source_bindings ?? []).map(
      ({ domain_id, binding_id }) => [domain_id, binding_id] as const,
    ),
    ...(topology.storage_assembly
      ? [
          [
            topology.storage_assembly.bank_binding_id,
            topology.storage_assembly.rail_binding_id,
          ] as const,
        ]
      : []),
  ]);
  const bindingFor = (id: string) => bindings.get(alias.get(id) ?? id);
  const passive = (component: string, relation: string) => {
    const rows = basis.passive_paths?.filter(
      ({ component_id, relationship_id }) =>
        component_id === component && relationship_id === relation,
    );
    return rows?.length === 1 && faultBand(rows[0]!.resistance_ohm, 0) ? rows[0] : undefined;
  };
  const leg = (
    id: string,
    conductor: ConductorLeg,
    terminations: readonly Termination[] | undefined,
  ) => {
    const temperature = basis.conductor_temperature_c;
    const values = [temperature.min, temperature.max].map((conductor_temperature_c) =>
      circuitLegResistance({ ...conductor, conductor_temperature_c }, (witness) =>
        projectWitness(context, witness),
      ),
    );
    if (
      values.some((value) => value === undefined || !Number.isFinite(value)) ||
      terminations?.length !== 2
    )
      return;
    const wire = { min: Math.min(values[0]!, values[1]!), max: Math.max(values[0]!, values[1]!) };
    const contacts = [];
    const ties: {
      instance_id: string;
      relationship_id: string;
      evidence: PassiveRow;
      point_id?: string;
      conductor?: Termination['conductor'];
    }[] = [];
    for (const term of terminations) {
      const binding = bindingFor(term.endpoint_id);
      const instance = binding?.instance_id ?? term.endpoint_id;
      const record = context.instances.has(instance) ? context.componentFor(instance) : undefined;
      const point = record?.connection_points?.find(({ id }) => id === term.point_id);
      const thermal = conductor.thermal;
      const ambient =
        thermal && projectWitness(context, thermal.assumption_id) ? thermal.ambient_c : undefined;
      const rating =
        context.currentTerminalRatings && record && point
          ? context.qualifyTerminal(
              record,
              `connection_points.${point.id}.termination_rating`,
              point.termination_rating,
              ambient,
            )?.rating
          : point?.termination_rating;
      const rows = basis.contacts.filter(
        ({ mating_family, material }) =>
          mating_family === term.mating_family && material === conductor.material,
      );
      if (
        !record ||
        !point ||
        !term.mating_verified ||
        !context.canUse(record, 'connection_points.' + point.id) ||
        rating?.mating_family !== term.mating_family ||
        (binding &&
          ((point.port_id !== undefined && point.port_id !== binding.port_id) ||
            !record.physical_connection_model?.groups.some(
              (group) => group.port_id === binding.port_id && group.terminal_ids.includes(point.id),
            ))) ||
        !record.physical_connection_model?.terminals.some(
          ({ point_id, conductor }) => point_id === point.id && conductor === term.conductor,
        ) ||
        rows.length !== 1 ||
        !faultBand(rows[0]!.resistance_ohm, 0)
      )
        return;
      contacts.push({
        instance_id: instance,
        point_id: point.id,
        conductor: term.conductor,
        resistance_ohm: rows[0]!.resistance_ohm,
      });
      // The measured terminal-to-common-rail contribution is separate from
      // the field termination. It is charged once at this physical leg end.
      if (record.product_role === 'distribution_panel' || record.product_role === 'busbar') {
        const relation = record.conductive_relationships?.filter(
          ({ participants, id }) =>
            context.canUse(record, 'conductive_relationships.' + id) &&
            participants.some(
              (participant) =>
                participant.kind === 'connection_point' && participant.id === point.id,
            ),
        );
        const tie = relation?.length === 1 && passive(record.id, relation[0]!.id);
        if (
          !tie ||
          !relation?.[0] ||
          (usesPhysicalDcFaultGeometry(basis) &&
            tie.rail_layout !== 'terminal_spokes_to_common_node')
        )
          return;
        ties.push({
          instance_id: instance,
          relationship_id: relation[0].id,
          evidence: tie,
          ...(usesPhysicalDcFaultGeometry(basis)
            ? { point_id: point.id, conductor: term.conductor }
            : {}),
        });
      }
    }
    return {
      id,
      conductor_ohm: wire,
      contacts,
      ties,
      resistance_ohm: sum([
        wire,
        ...contacts.map(({ resistance_ohm }) => resistance_ohm),
        ...ties.map(({ evidence }) => evidence.resistance_ohm),
      ]),
    };
  };
  type Leg = NonNullable<ReturnType<typeof leg>>;
  // Full-duty protection accounts for unequal and redistributed fault
  // current. All intact legs lower Rmin. Any physically surviving leg can
  // determine Rmax. The separate E6B per-leg proof still owns its ratings.
  const equivalent = (legs: readonly Leg[]): Range =>
    legs.length
      ? {
          min: 1 / legs.reduce((total, row) => total + 1 / row.resistance_ohm.min, 0),
          max: Math.max(...legs.map(({ resistance_ohm }) => resistance_ohm.max)),
        }
      : zero;
  const returnPath = (run: FittedRunEvidence['run']) => {
    if (!run.return_leg) return unfitted('separate negative conductor missing');
    const result = validateInstalledReturn(
      context,
      run.return_endpoints,
      run.return_link_ids,
      run.wire_edge_id,
      'dc_negative',
      0,
      undefined,
      undefined,
      new Set(),
    );
    const links = result.links.map((id) => topology.return_links?.find((link) => link.id === id));
    if (links.some((link) => link && link.kind !== 'conductor'))
      return unfitted('chassis or bond return outside bounded paired-wire proof');
    return result.status === 'satisfied'
      ? { status: 'satisfied' as const, link_ids: result.links }
      : unfitted(result.reason, result.status);
  };
  const branchUpstream = (post: Extract<InstalledPowerEdge, { kind: 'wire' }>) => {
    const candidates = [...runs.values()].flatMap(({ run, conflict }) => {
      if (conflict || run.fault_return_wire_edge_id !== post.id) return [];
      const pre = edges.get(run.wire_edge_id);
      if (pre?.kind !== 'wire') return [];
      const circuit = topology.installed_circuits?.find(({ runs: members }) =>
        members.some(({ wire_edge_id }) => wire_edge_id === post.id),
      );
      const cut = circuit && edges.get(circuit.protective_edge_id);
      return cut?.kind === 'conductive' && cut.from === pre.to && cut.to === post.from ? [pre] : [];
    });
    return candidates.length === 1 ? candidates[0] : undefined;
  };

  const resolve = (edge: InstalledPowerEdge) => {
    if (edge.kind === 'power_path')
      return unfitted('conversion boundary is not a conductive fault loop');
    if (edge.kind === 'conductive') {
      const record = context.componentFor(edge.instance_id);
      if (
        !context.canUse(record, 'conductive_relationships.' + edge.relationship_id) ||
        !record.conductive_relationships?.some(({ id }) => id === edge.relationship_id)
      )
        return unfitted('unestablished conductive relationship');
      const series = passive(record.id, edge.relationship_id);
      const holder = topology.installed_circuits?.find(
        ({ protective_edge_id }) => protective_edge_id === edge.id,
      )?.holder;
      const holderRecord = holder && context.componentFor(holder.instance_id);
      const holderEvidence = holderRecord && passive(holderRecord.id, 'installed.fuse-holder');
      if (!series || (holder && !holderEvidence))
        return unfitted('missing passive device or holder resistance');
      const passive_paths = [
        { instance_id: edge.instance_id, relationship_id: edge.relationship_id, evidence: series },
        ...(holder && holderEvidence
          ? [
              {
                instance_id: holder.instance_id,
                relationship_id: 'installed.fuse-holder',
                evidence: holderEvidence,
              },
            ]
          : []),
      ];
      return {
        status: 'satisfied' as const,
        resistance_ohm: sum(passive_paths.map(({ evidence }) => evidence.resistance_ohm)),
        positive: [] as Leg[],
        negative: [] as Leg[],
        passive_paths,
        return_link_ids: [] as string[],
      };
    }
    const fitted = runs.get(edge.id);
    if (!fitted || fitted.conflict)
      return unfitted(
        'missing or conflicting fitted run',
        fitted?.conflict ? 'blocked' : 'unresolved',
      );
    const run = fitted.run;
    if (
      !run.terminations?.every((term) => term.conductor === 'positive') ||
      ![edge.from, edge.to].every((end) =>
        run.terminations?.some(({ endpoint_id }) => end === endpoint_id),
      )
    )
      return unfitted('positive terminations do not own both exact graph endpoints');
    const others = run.parallel_feeder?.additional_legs ?? [];
    if (
      run.parallel_feeder &&
      (!basis.parallel_fault || !projectWitness(context, basis.parallel_fault.assumption_id))
    )
      return unfitted('parallel fault redistribution evidence required');
    if (
      others.some(({ conductor, terminations }) => {
        const primary = conductor === 'positive' ? run.terminations : run.return_terminations;
        return !primary?.every(({ endpoint_id }) =>
          terminations.some(
            (term) =>
              term.conductor === conductor &&
              bindingFor(term.endpoint_id)?.id === bindingFor(endpoint_id)?.id,
          ),
        );
      })
    )
      return unfitted('parallel legs must own the exact physical endpoints', 'blocked');
    const plus = [
      leg(edge.id + '.positive', run.outgoing, run.terminations),
      ...others
        .filter(({ conductor }) => conductor === 'positive')
        .map((row) => leg(row.id, row.leg, row.terminations)),
    ];
    const minus = [
      ...(run.return_leg
        ? [leg(edge.id + '.negative', run.return_leg, run.return_terminations)]
        : []),
      ...others
        .filter(({ conductor }) => conductor === 'negative')
        .map((row) => leg(row.id, row.leg, row.terminations)),
    ];
    if ([...plus, ...minus].some((entry) => !entry))
      return unfitted('missing fitted conductor, field contact or rail resistance premise');
    const sharedReturn = run.fault_return_wire_edge_id;
    let route: ReturnType<typeof returnPath>;
    if (!run.return_leg && sharedReturn) {
      const peer = runs.get(sharedReturn);
      const peerEdge = edges.get(sharedReturn);
      const exact = peerEdge?.kind === 'wire' && branchUpstream(peerEdge)?.id === edge.id;
      const upstreamTerminal = bindingFor(edge.from)?.id;
      if (
        !peer ||
        !exact ||
        !upstreamTerminal ||
        !peer.run.return_endpoints?.some((id) => bindingFor(id)?.id === upstreamTerminal)
      )
        return unfitted('unestablished shared single-pole negative return');
      route = returnPath(peer.run);
    } else {
      if (!run.return_terminations?.every(({ conductor }) => conductor === 'negative'))
        return unfitted('return termination is not an established DC negative', 'blocked');
      const negativeEnds = run.return_terminations?.map(
        ({ endpoint_id }) => bindingFor(endpoint_id)?.id,
      );
      const fittedEnds = run.return_endpoints;
      const upstream = branchUpstream(edge);
      // A paired cable returns to its own equipment. A breaker with one
      // positive pole returns from the load to the verified upstream tap.
      const expected = [upstream?.from ?? edge.from, edge.to].map((id) => bindingFor(id)?.id);
      if (!fittedEnds?.length || !negativeEnds?.length)
        return unfitted('missing exact negative route termination');
      if (
        expected.some((id) => !id || !negativeEnds.includes(id)) ||
        !fittedEnds.every((id) => {
          const installed = bindingFor(id)?.id;
          return installed !== undefined && negativeEnds.includes(installed);
        })
      )
        return unfitted('negative route does not match fitted return terminations', 'blocked');
      route = returnPath(run);
    }
    if (route.status !== 'satisfied' || !('link_ids' in route)) return route;
    const positive = plus as Leg[],
      negative = minus as Leg[];
    return {
      status: 'satisfied' as const,
      resistance_ohm: addFaultBands(equivalent(positive), equivalent(negative)),
      positive,
      negative,
      passive_paths: [...positive, ...negative].flatMap(({ ties }) => ties),
      return_link_ids: sharedReturn ? [] : route.link_ids,
    };
  };
  return { resolve, leg, passive, bindingFor, branchUpstream, aliases: alias };
}

export type QualifiedFaultSection = Extract<
  ReturnType<ReturnType<typeof fittedFaultGeometry>['resolve']>,
  { resistance_ohm: Range }
>;
