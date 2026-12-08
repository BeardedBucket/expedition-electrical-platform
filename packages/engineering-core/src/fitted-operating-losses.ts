import type { PassportStatus } from './engineering-passport-contracts.js';
import type { ConductorLeg } from './installed-circuit.js';
import { circuitLegResistance } from './installed-circuit.js';
import { statusOf } from './nominal-domain-semantics.js';

export interface FittedResistanceLeg {
  readonly id: string;
  readonly conductor_ohm: number;
  readonly contact_ohm: number;
  readonly maximum_current_a: number;
}

export interface FittedResistancePath {
  readonly positive: readonly FittedResistanceLeg[];
  readonly return: readonly FittedResistanceLeg[];
  readonly passive_ohm: number;
  /** A single-pole pre-device section uses the return on its named following section. */
  readonly single_pole?: true;
}

export interface FittedOperatingDuty {
  readonly behaviour: 'constant_power' | 'constant_current';
  readonly value: number;
  readonly voltage_v: { readonly min: number; readonly max: number };
}

export function fixedConductorResistance(leg: ConductorLeg, hasBasis: (id: string) => boolean) {
  const value = circuitLegResistance(leg, hasBasis);
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

function conductorGroup(legs: readonly FittedResistanceLeg[]) {
  if (
    legs.length < 1 ||
    legs.length > 2 ||
    new Set(legs.map(({ id }) => id)).size !== legs.length ||
    legs.some(
      ({ conductor_ohm, contact_ohm, maximum_current_a }) =>
        !Number.isFinite(conductor_ohm) ||
        conductor_ohm <= 0 ||
        !Number.isFinite(contact_ohm) ||
        contact_ohm < 0 ||
        !Number.isFinite(maximum_current_a) ||
        maximum_current_a <= 0,
    )
  )
    return;
  const conductance = legs.reduce((sum, leg) => sum + 1 / (leg.conductor_ohm + leg.contact_ohm), 0);
  return { legs, equivalent_ohm: 1 / conductance };
}

export function fittedLoopResistance(path: FittedResistancePath) {
  const positive = conductorGroup(path.positive);
  const returning =
    path.single_pole && !path.return.length
      ? { legs: [], equivalent_ohm: 0 }
      : conductorGroup(path.return);
  if (!positive || !returning || !Number.isFinite(path.passive_ohm) || path.passive_ohm < 0) return;
  return {
    positive,
    returning,
    loop_ohm: positive.equivalent_ohm + returning.equivalent_ohm + path.passive_ohm,
  };
}

export function fittedLoopAtCurrent(path: FittedResistancePath, current_a: number) {
  const loop = fittedLoopResistance(path);
  if (!loop || !Number.isFinite(current_a)) return;
  const poles = [loop.positive, loop.returning].map((pole) =>
    pole.legs.map((leg) => {
      const amps = (current_a * pole.equivalent_ohm) / (leg.conductor_ohm + leg.contact_ohm);
      return {
        ...leg,
        current_a: amps,
        conductor_loss_w: amps ** 2 * leg.conductor_ohm,
        contact_loss_w: amps ** 2 * leg.contact_ohm,
        status: (Math.abs(amps) <= leg.maximum_current_a
          ? 'satisfied'
          : 'blocked') as PassportStatus,
      };
    }),
  );
  return {
    current_a,
    loop_ohm: loop.loop_ohm,
    drop_v: current_a * loop.loop_ohm,
    conductor_loss_w: poles.flat().reduce((sum, row) => sum + row.conductor_loss_w, 0),
    contact_loss_w: poles.flat().reduce((sum, row) => sum + row.contact_loss_w, 0),
    passive_loss_w: current_a ** 2 * path.passive_ohm,
    positive: poles[0]!,
    returning: poles[1]!,
    status: statusOf(poles.flat().map(({ status }) => status)),
  };
}

/** The high-voltage constant-power series root is continuous with zero
 * load. Its voltage divisor avoids cancellation near zero power. */
export function fittedSeriesPowerCurrent(sending_v: number, resistance: number, watts: number) {
  const discriminant = sending_v ** 2 - 4 * resistance * watts;
  return discriminant < 0 ? undefined : (2 * watts) / (sending_v + Math.sqrt(discriminant));
}

export function solveFittedDcSeries(
  sending_v: number,
  duty: FittedOperatingDuty,
  path: FittedResistancePath,
) {
  const loop = fittedLoopResistance(path);
  if (
    !loop ||
    !Number.isFinite(sending_v) ||
    sending_v <= 0 ||
    !Number.isFinite(duty.value) ||
    duty.value < 0
  )
    return { status: 'unresolved' as const, reason: 'applicable_sending_voltage_and_resistance' };
  const { loop_ohm: resistance } = loop;
  const current =
    duty.behaviour === 'constant_current'
      ? duty.value
      : fittedSeriesPowerCurrent(sending_v, resistance, duty.value);
  if (current === undefined)
    return { status: 'blocked' as const, reason: 'no_positive_voltage_operating_solution' };
  const wire = fittedLoopAtCurrent(path, current)!;
  const receiving_v = sending_v - wire.drop_v;
  return {
    ...wire,
    status:
      receiving_v <= 0 || receiving_v < duty.voltage_v.min || receiving_v > duty.voltage_v.max
        ? ('blocked' as const)
        : wire.status,
    sending_v,
    receiving_v,
    sending_w: sending_v * current,
    receiving_w: receiving_v * current,
  };
}

export interface FittedRadialEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly sections: readonly {
    readonly id: string;
    readonly run_id?: string;
    readonly passive_device?: { readonly instance_id: string; readonly relationship_id: string };
    readonly path: FittedResistancePath;
  }[];
}

export interface FittedVoltageNode {
  readonly id: string;
  readonly demand: FittedOperatingDuty;
  /** A negative duty is regulated device-terminal output into this domain. */
  readonly current_max_a?: number;
  readonly power_max_w?: number;
}

export type FittedDcRadialInput = {
  readonly root: { readonly id: string; readonly voltage_v: number };
  readonly edges: readonly FittedRadialEdge[];
  readonly nodes: readonly FittedVoltageNode[];
};
export function solveFittedDcRadial(
  root: { readonly id: string; readonly voltage_v: number },
  edges: readonly FittedRadialEdge[],
  nodes: readonly FittedVoltageNode[],
) {
  const incident = new Map<string, FittedRadialEdge[]>();
  const voltage = new Map<string, number>([[root.id, root.voltage_v]]);
  for (const edge of edges) {
    for (const end of [edge.from, edge.to]) {
      incident.set(end, [...(incident.get(end) ?? []), edge]);
    }
  }
  const visits: { node: string; parent: string; edge: FittedRadialEdge; ohms: number }[] = [];
  const seen = new Set([root.id]);
  const queue = [root.id];
  for (const parent of queue) {
    for (const edge of incident.get(parent) ?? []) {
      const node = edge.from === parent ? edge.to : edge.from;
      if (seen.has(node)) continue;
      const sections = edge.sections.map(({ path }) => fittedLoopResistance(path));
      if (!sections.length || sections.some((section) => !section))
        return {
          status: 'unresolved' as const,
          reason: 'missing_fitted_series_section',
          edge: edge.id,
        };
      visits.push({
        node,
        parent,
        edge,
        ohms: sections.reduce((sum, row) => sum + row!.loop_ohm, 0),
      });
      seen.add(node);
      queue.push(node);
      voltage.set(node, root.voltage_v);
    }
  }
  const demand = new Map(nodes.map(({ id, demand }) => [id, demand]));
  if (
    visits.length !== edges.length ||
    nodes.some(({ id }) => !seen.has(id)) ||
    demand.has(root.id)
  )
    return { status: 'unresolved' as const, reason: 'unique_radial_supply_and_connected_duties' };
  if (
    visits.length === 1 &&
    nodes.length === 1 &&
    nodes[0]!.demand.value > 0 &&
    nodes[0]!.demand.behaviour === 'constant_power' &&
    root.voltage_v ** 2 < 4 * visits[0]!.ohms * nodes[0]!.demand.value
  )
    return { status: 'blocked' as const, reason: 'no_positive_voltage_operating_solution' };

  // Backward current aggregation and forward voltage propagation start at
  // open-circuit voltage. The bounded design contract covers only the solution
  // continuous with that state. This computational budget limits replay work
  // near collapse. The relative residual is a solver tolerance, not a rating.
  const maximumSweeps = 96;
  const tolerance = 1e-10 * root.voltage_v;
  for (let sweep = 0; sweep < maximumSweeps; sweep++) {
    const current = new Map(
      nodes.map(({ id, demand }) => [
        id,
        demand.behaviour === 'constant_power' ? demand.value / voltage.get(id)! : demand.value,
      ]),
    );
    for (let i = visits.length - 1; i >= 0; i--) {
      const { node, parent } = visits[i]!;
      const next = current.get(node) ?? 0;
      current.set(parent, (current.get(parent) ?? 0) + next);
    }
    let residual = 0;
    for (const { node, parent, ohms } of visits) {
      const next = voltage.get(parent)! - (current.get(node) ?? 0) * ohms;
      if (!(next > 0) || !Number.isFinite(next))
        return {
          status: 'unresolved' as const,
          reason: 'radial_voltage_iteration_outside_supported_domain',
        };
      residual = Math.max(residual, Math.abs(next - voltage.get(node)!));
      voltage.set(node, next);
    }
    if (residual > tolerance) continue;
    const circuits = visits.flatMap(({ edge, node, parent }) => {
      const amps = current.get(node) ?? 0;
      const forward = edge.from === parent;
      let from = voltage.get(parent)!;
      return [...(forward ? edge.sections : [...edge.sections].reverse())].map(({ id, path }) => {
        const wire = fittedLoopAtCurrent(path, forward ? amps : -amps)!;
        const to = from - amps * wire.loop_ohm;
        const result = {
          id,
          ...wire,
          from_v: forward ? from : to,
          to_v: forward ? to : from,
          sending_w: Math.abs(amps) * (amps >= 0 ? from : to),
          receiving_w: Math.abs(amps) * (amps >= 0 ? to : from),
        };
        from = to;
        return result;
      });
    });
    const terminals = nodes.map(({ id, demand, current_max_a, power_max_w }) => {
      const volts = voltage.get(id)!;
      const power = demand.behaviour === 'constant_power' ? demand.value : demand.value * volts;
      const amps = power / volts;
      return {
        id,
        voltage_v: volts,
        current_a: amps,
        power_w: power,
        status: (volts < demand.voltage_v.min ||
        volts > demand.voltage_v.max ||
        (current_max_a !== undefined && Math.abs(amps) > current_max_a) ||
        (power_max_w !== undefined && Math.abs(power) > power_max_w)
          ? 'blocked'
          : 'satisfied') as PassportStatus,
      };
    });
    const loss = {
      conductor_w: circuits.reduce((sum, row) => sum + row.conductor_loss_w, 0),
      contact_w: circuits.reduce((sum, row) => sum + row.contact_loss_w, 0),
      passive_w: circuits.reduce((sum, row) => sum + row.passive_loss_w, 0),
    };
    const root_w = (current.get(root.id) ?? 0) * root.voltage_v;
    const balance_error_w =
      root_w -
      terminals.reduce((sum, row) => sum + row.power_w, 0) -
      loss.conductor_w -
      loss.contact_w -
      loss.passive_w;
    return {
      status: statusOf([
        ...circuits.map(({ status }) => status),
        ...terminals.map(({ status }) => status),
      ]),
      root_id: root.id,
      root_w,
      circuits,
      terminals,
      loss,
      balance_error_w,
      sweeps: sweep + 1,
      replay_input: { root, edges, nodes },
    };
  }
  return { status: 'unresolved' as const, reason: 'radial_voltage_iteration_did_not_converge' };
}

export function solveFittedAcSeries(input: {
  readonly sending_v: number;
  readonly real_w: number;
  readonly apparent_va: number;
  readonly impedance_magnitude_ohm?: number;
  readonly real_resistance_ohm?: number;
  readonly voltage_v: FittedOperatingDuty['voltage_v'];
}) {
  const {
    sending_v,
    real_w,
    apparent_va,
    impedance_magnitude_ohm: impedance,
    real_resistance_ohm: resistance,
  } = input;
  if (
    resistance === undefined ||
    impedance === undefined ||
    ![sending_v, real_w, apparent_va, impedance, resistance].every(Number.isFinite) ||
    sending_v <= 0 ||
    real_w < 0 ||
    apparent_va < real_w ||
    resistance < 0 ||
    impedance < 0
  )
    return {
      status: 'unresolved' as const,
      reason: 'applicable_real_resistance_impedance_and_apparent_power',
    };
  if (impedance < resistance)
    return { status: 'blocked' as const, reason: 'real_resistance_exceeds_impedance_magnitude' };
  // An unknown reactance sign permits a magnitude bound only. The upper
  // current uses the minimum supported voltage from V >= V_send - |Z| S/V.
  const discriminant = sending_v ** 2 - 4 * impedance * apparent_va;
  if (discriminant < 0)
    return { status: 'unresolved' as const, reason: 'voltage_bound_unestablished' };
  const receiving_min_v = (sending_v + Math.sqrt(discriminant)) / 2;
  const rms_current_max_a = apparent_va / receiving_min_v;
  const receiving_max_v = sending_v + impedance * rms_current_max_a;
  return {
    status:
      receiving_min_v >= input.voltage_v.min && receiving_max_v <= input.voltage_v.max
        ? ('satisfied' as const)
        : ('unresolved' as const),
    receiving_min_v,
    receiving_max_v,
    rms_current_max_a,
    power_factor: apparent_va === 0 ? null : real_w / apparent_va,
    real_loss_upper_w: rms_current_max_a ** 2 * resistance,
  };
}
