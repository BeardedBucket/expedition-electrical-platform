import { projectWitness } from './circuit-demand-evidence.js';
import type { TerminalRating } from './installed-circuit.js';
import type { ComponentLibraryRange as Range } from './component-library.js';
import type { InstalledAutomaticDcFaults } from './dc-fault-contracts.js';
import type { FittedRunEvidence } from './fitted-route-evidence.js';
import type { fittedFaultGeometry, QualifiedFaultSection } from './fitted-fault-geometry.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { parallelPoles } from './installed-parallel-conductors.js';

type Geometry = ReturnType<typeof fittedFaultGeometry>;
type Pole = 'positive' | 'negative';
type PhysicalPole = {
  readonly instance_id: string;
  readonly binding_id: string;
  readonly conductor: Pole;
  readonly point_id?: string;
  readonly relationship_id?: string;
};
type Part = {
  readonly id: string;
  readonly kind:
    | 'conductor'
    | 'field_contact'
    | 'rail_spoke'
    | 'passive_series'
    | 'fault_terminal'
    | 'parallel_terminal_group';
  readonly conductor?: Pole;
  readonly instance_id?: string;
  readonly point_id?: string;
  readonly relationship_id?: string;
  readonly resistance_ohm?: Range;
  readonly withstand_a2s?: number;
  readonly maximum_clearing_s?: number;
  readonly working_voltage_v?: number;
  readonly full_current_only?: boolean;
  readonly geometry_status?: PassportStatus;
  readonly maximum_dc_time_constant_ms?: number;
  readonly point_ids?: readonly (string | null)[];
};

const zero = { min: 0, max: 0 };
const identity = (...parts: string[]) => JSON.stringify(parts);
const pointKey = (instance: string, point: string, pole: string) =>
  identity('field-terminal', instance, point, pole);
const spokeKey = (instance: string, relation: string, point: string, pole: string) =>
  identity('rail-spoke', instance, relation, point, pole);

export function physicalFaultSites(
  context: InstalledSystemContext,
  study: InstalledAutomaticDcFaults,
  geometry: Geometry,
  runs: ReadonlyMap<string, FittedRunEvidence>,
) {
  const { edges, componentFor, canUse } = context;
  const isRail = (binding: NonNullable<ReturnType<Geometry['bindingFor']>>) => {
    const { product_role } = componentFor(binding.instance_id);
    return product_role === 'distribution_panel' || product_role === 'busbar';
  };
  const terminal = (
    binding: NonNullable<ReturnType<Geometry['bindingFor']>>,
    pole: Pole,
    point: string,
  ) => {
    const record = componentFor(binding.instance_id);
    const model = record.physical_connection_model;
    const documented = record.connection_points?.find(({ id }) => id === point);
    if (
      !documented ||
      !canUse(record, 'connection_points.' + point) ||
      !canUse(record, 'physical_connection_model') ||
      !model?.groups.some(
        ({ port_id, terminal_ids }) => port_id === binding.port_id && terminal_ids.includes(point),
      ) ||
      !model.terminals.some(({ point_id, conductor }) => point_id === point && conductor === pole)
    )
      return;
    return { point: documented, record };
  };
  const rail = (
    binding: NonNullable<ReturnType<Geometry['bindingFor']>>,
    pole: Pole,
    point?: string,
  ) => {
    const record = componentFor(binding.instance_id);
    const group = record.physical_connection_model?.groups.find(
      ({ port_id }) => port_id === binding.port_id,
    );
    const points =
      record.physical_connection_model?.terminals.filter(
        (row) => row.conductor === pole && group?.terminal_ids.includes(row.point_id),
      ) ?? [];
    const matches = record.conductive_relationships?.filter(
      ({ id, participants }) =>
        canUse(record, 'conductive_relationships.' + id) &&
        (!point || points.some(({ point_id }) => point_id === point)) &&
        points.length > 0 &&
        points.some(({ point_id }) =>
          participants.some((p) => p.kind === 'connection_point' && p.id === point_id),
        ) &&
        participants.every(
          (p) => p.kind === 'connection_point' && points.some(({ point_id }) => point_id === p.id),
        ) &&
        (!point || participants.some((p) => p.id === point)),
    );
    const relation = matches?.length === 1 ? matches[0] : undefined;
    const evidence = relation && geometry.passive(record.id, relation.id);
    if (
      !relation ||
      evidence?.rail_layout !== 'terminal_spokes_to_common_node' ||
      !canUse(record, 'physical_connection_model')
    )
      return;
    return { relation, evidence };
  };
  // Normal source/site locations are physical common rails or exact port
  // terminals. A port with several distinct conducting points needs fitted
  // usage to select one point or a separately modeled physical common rail.
  const poleAt = (location: string, pole: Pole): PhysicalPole | undefined => {
    const binding = geometry.bindingFor(location);
    if (!binding) return;
    const record = componentFor(binding.instance_id);
    const model = record.physical_connection_model;
    const group = model?.groups.find(({ port_id }) => port_id === binding.port_id);
    const all =
      model?.terminals.filter(
        ({ point_id, conductor }) => conductor === pole && group?.terminal_ids.includes(point_id),
      ) ?? [];
    const connected = new Set(
      [...runs.values()].flatMap(({ run, conflict }) =>
        conflict
          ? []
          : ((pole === 'positive' ? run.terminations : run.return_terminations)?.flatMap(
              ({ endpoint_id, point_id }) =>
                point_id && geometry.bindingFor(endpoint_id)?.id === binding.id ? [point_id] : [],
            ) ?? []),
      ),
    );
    if (isRail(binding) && all.length > 1) {
      const common = rail(binding, pole);
      if (
        !common ||
        [...connected].some((id) => !common.relation.participants.some((row) => row.id === id))
      )
        return;
      return {
        binding_id: binding.id,
        instance_id: binding.instance_id,
        conductor: pole,
        relationship_id: common.relation.id,
      };
    }
    const selected = all.filter(({ point_id }) => !connected.size || connected.has(point_id));
    const point = selected.length === 1 && selected[0]!.point_id;
    return point && terminal(binding, pole, point)
      ? {
          binding_id: binding.id,
          instance_id: binding.instance_id,
          conductor: pole,
          point_id: point,
        }
      : undefined;
  };
  const singlePoleTaps = new Map<
    string,
    NonNullable<InstalledAutomaticDcFaults['branch_return_taps']>[number][]
  >();
  for (const tap of study.branch_return_taps ?? []) {
    for (const end of (() => {
      const edge = edges.get(tap.protective_edge_id);
      return edge?.kind === 'conductive' ? [edge.from, edge.to] : [];
    })())
      singlePoleTaps.set(end, [...(singlePoleTaps.get(end) ?? []), tap]);
  }
  const faultTerminal = (pole: PhysicalPole): Part[] => {
    if (!pole.point_id) return [];
    const record = componentFor(pole.instance_id);
    const point = record.connection_points?.find(({ id }) => id === pole.point_id);
    const rating =
      context.currentTerminalRatings && point
        ? context.qualifyTerminal(
            record,
            `connection_points.${point.id}.termination_rating`,
            point.termination_rating,
            undefined,
          )?.rating
        : point?.termination_rating;
    return [
      {
        kind: 'fault_terminal',
        id: identity('accessible-metal', pole.instance_id, pole.point_id),
        instance_id: pole.instance_id,
        conductor: pole.conductor,
        point_id: pole.point_id,
        ...terminalLimits(rating),
      },
    ];
  };
  const at = (location: string) => {
    const positive = poleAt(location, 'positive');
    const directNegative = poleAt(location, 'negative');
    const taps = singlePoleTaps.get(location) ?? [];
    const isolated = {
      positive: positive ?? null,
      negative: null,
      return_ohm: null,
      parts: [] as Part[],
    };
    if (positive && directNegative && taps.length === 0) {
      // At a direct terminal fault the accessible metal can carry all feeds,
      // including the local source. Its field attachment only sees current
      // delivered along the attached cable and is traced separately.
      const parts = [positive, directNegative].flatMap(faultTerminal);
      return { ...isolated, positive, negative: directNegative, return_ohm: zero, parts };
    }
    if (!positive || directNegative || taps.length !== 1) return isolated;
    const tap = taps[0]!;
    const cut = edges.get(tap.protective_edge_id);
    const after = edges.get(tap.negative_wire_edge_id);
    const pre = after?.kind === 'wire' && geometry.branchUpstream(after);
    const fitted = runs.get(tap.negative_wire_edge_id);
    const binding = geometry.bindingFor(tap.negative_binding_id);
    const declaration =
      study.basis.branch_return_taps?.filter(
        ({ load_id }) => tap.protective_edge_id === 'branch-protector.' + load_id + '.device',
      ) ?? [];
    const feeder = context.topology.installed_circuits?.find(
      ({ protective_edge_id }) => protective_edge_id === tap.protective_edge_id,
    )?.sizing?.feeder;
    const matchingStudy = feeder
      ? feeder.return_tap_assumption_id === tap.assumption_id
      : declaration.length === 1 && declaration[0]!.assumption_id === tap.assumption_id;
    if (
      cut?.kind !== 'conductive' ||
      after?.kind !== 'wire' ||
      !pre ||
      cut.from !== pre.to ||
      cut.to !== after.from ||
      !fitted ||
      fitted.conflict ||
      !binding ||
      !isRail(binding) ||
      binding.id !== geometry.bindingFor(pre.from)?.id ||
      matchingStudy === false ||
      !projectWitness(context, tap.assumption_id) ||
      !fitted.run.return_terminations?.some(
        ({ endpoint_id, point_id, conductor }) =>
          endpoint_id === tap.negative_binding_id &&
          point_id === tap.negative_point_id &&
          conductor === 'negative',
      ) ||
      !('resistance_ohm' in geometry.resolve(after))
    )
      return isolated;
    const fieldPoint = terminal(binding, 'negative', tap.negative_point_id);
    const common = rail(binding, 'negative', tap.negative_point_id);
    if (!fieldPoint || !common) return isolated;
    const negative: PhysicalPole = {
      instance_id: binding.instance_id,
      binding_id: binding.id,
      conductor: 'negative',
      point_id: tap.negative_point_id,
      relationship_id: common.relation.id,
    };
    return {
      positive,
      negative,
      return_ohm: common.evidence.resistance_ohm,
      tap: { ...tap, return_link_ids: fitted.run.return_link_ids ?? [] },
      parts: [
        {
          kind: 'rail_spoke' as const,
          id: spokeKey(binding.instance_id, common.relation.id, tap.negative_point_id, 'negative'),
          conductor: 'negative' as const,
          instance_id: binding.instance_id,
          point_id: tap.negative_point_id,
          relationship_id: common.relation.id,
          ...passiveLimits(common.evidence),
          resistance_ohm: common.evidence.resistance_ohm,
        },
        ...faultTerminal(positive),
        ...faultTerminal(negative),
      ] satisfies Part[],
    };
  };
  return { at };
}

const passiveLimits = ({
  withstand_a2s,
  maximum_clearing_s,
  working_voltage_v,
}: NonNullable<InstalledAutomaticDcFaults['basis']['passive_paths']>[number]) => ({
  ...(withstand_a2s === undefined ? {} : { withstand_a2s }),
  ...(maximum_clearing_s === undefined ? {} : { maximum_clearing_s }),
  ...(working_voltage_v === undefined ? {} : { working_voltage_v }),
});
const terminalLimits = (rating: TerminalRating | undefined) =>
  rating?.additional_conditions?.length
    ? {}
    : {
        ...(rating?.withstand_a2s === undefined ? {} : { withstand_a2s: rating.withstand_a2s }),
        ...(rating?.working_voltage_v === undefined
          ? {}
          : { working_voltage_v: rating.working_voltage_v }),
      };

/** Each element has one owner in the paired reduction. A common rail has
 * separate physical spokes. A section used by both sources receives the
 * simultaneous solved current; reciprocal views never add another element. */
export function physicalSectionParts(
  context: InstalledSystemContext,
  section: QualifiedFaultSection,
  run: FittedRunEvidence['run'] | undefined,
  aliases: ReadonlyMap<string, string>,
  evidence: string[],
): Part[] {
  const poles = (['positive', 'negative'] as const).flatMap((pole) => {
    const primary = pole === 'positive' ? run?.outgoing : run?.return_leg;
    const additional =
      run?.parallel_feeder?.additional_legs.filter(({ conductor }) => conductor === pole) ?? [];
    const cable = primary ? [primary, ...additional.map(({ leg }) => leg)] : [];
    return section[pole].flatMap((leg, index) => {
      const stock = cable[index];
      const thermal = stock?.thermal;
      const applicable =
        thermal && projectWitness(context, thermal.assumption_id) ? thermal : undefined;
      return [
        {
          kind: 'conductor' as const,
          id: identity('conductor', leg.id),
          conductor: pole,
          resistance_ohm: leg.conductor_ohm,
          full_current_only: cable.length > 1,
          ...(stock?.insulation_voltage_v === undefined
            ? {}
            : { working_voltage_v: stock.insulation_voltage_v }),
          ...(applicable
            ? {
                withstand_a2s: applicable.withstand_a2s,
                maximum_clearing_s: applicable.maximum_clearing_s,
              }
            : {}),
        },
        ...leg.contacts.map((row) => {
          const record = context.componentFor(row.instance_id);
          const point = record.connection_points?.find(({ id }) => id === row.point_id);
          const rating =
            context.currentTerminalRatings && point
              ? context.qualifyTerminal(
                  record,
                  `connection_points.${point.id}.termination_rating`,
                  point.termination_rating,
                  applicable?.ambient_c,
                  evidence,
                )?.rating
              : point?.termination_rating;
          return {
            kind: 'field_contact' as const,
            id: pointKey(row.instance_id, row.point_id, pole),
            conductor: pole,
            instance_id: row.instance_id,
            point_id: row.point_id,
            resistance_ohm: row.resistance_ohm,
            full_current_only: cable.length > 1,
            ...terminalLimits(rating),
          };
        }),
        ...leg.ties.flatMap(({ instance_id, relationship_id, point_id, evidence }) =>
          point_id
            ? [
                {
                  kind: 'rail_spoke' as const,
                  id: spokeKey(instance_id, relationship_id, point_id, pole),
                  conductor: pole,
                  instance_id,
                  relationship_id,
                  point_id,
                  resistance_ohm: evidence.resistance_ohm,
                  full_current_only: cable.length > 1,
                  ...passiveLimits(evidence),
                },
              ]
            : [],
        ),
      ];
    });
  });
  const groups: Part[] = run?.parallel_feeder
    ? parallelPoles(context, run, aliases, evidence).flatMap(({ conductor, legs, points }) =>
        legs.length < 2
          ? []
          : points.map(({ binding, relationship, permission, selected, status }, index) => {
              const limits = permission?.fault;
              const point_ids = selected.map((term) => term?.point_id ?? null);
              return {
                id: identity(
                  'parallel-terminal-group',
                  binding?.instance_id ?? run.wire_edge_id,
                  conductor,
                  relationship?.id ?? String(index),
                  JSON.stringify([...point_ids].sort()),
                ),
                kind: 'parallel_terminal_group',
                conductor,
                point_ids,
                geometry_status: status,
                ...(binding ? { instance_id: binding.instance_id } : {}),
                ...(relationship ? { relationship_id: relationship.id } : {}),
                ...(limits
                  ? {
                      working_voltage_v: limits.working_voltage_v,
                      withstand_a2s: limits.maximum_a2s,
                      maximum_clearing_s: limits.maximum_s,
                      maximum_dc_time_constant_ms: limits.maximum_dc_time_constant_ms,
                    }
                  : {}),
              };
            }),
      )
    : [];
  return run
    ? [...poles, ...groups]
    : section.passive_paths.map(({ instance_id, relationship_id, evidence }) => ({
        kind: 'passive_series',
        id: identity('series', instance_id, relationship_id),
        instance_id,
        relationship_id,
        resistance_ohm: evidence.resistance_ohm,
        ...passiveLimits(evidence),
      }));
}
