import type {
  AcLoadConnection,
  AcOperatingState,
  AcSplitPhaseFlow,
  AcSplitPhaseSupply,
  InstalledAcSystem,
} from './ac-design-contracts.js';
import { acTerminal, qualifiedAcProfile } from './ac-design-fitting.js';
import type {
  ComponentLibraryRange as Range,
  ComponentLibraryRecord,
} from './component-library.js';
import { acDemand, coversAcRange, type planAcPoint } from './ac-design-operating.js';
import type { DcFittedOperationBasis } from './dc-system-design-contracts.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { measuredAcNetwork } from './ac-measured-network.js';
import { statusOf } from './nominal-domain-semantics.js';

type Installed = Pick<
  InstalledAcSystem,
  'arrangement' | 'equipment' | 'leads' | 'requirements' | 'phase_assignments'
>;
type Plan = NonNullable<ReturnType<typeof planAcPoint>>;
type Signal = 'ac_line' | 'ac_line_2' | 'ac_neutral';
type Section = ReturnType<typeof measuredAcNetwork>['sections'][number];
const zero = { min: 0, max: 0 };
const add = (a: Range, b: Range) => ({ min: a.min + b.min, max: a.max + b.max });
const magnitude = (r: Range) => Math.max(Math.abs(r.min), Math.abs(r.max));
const minAbs = (r: Range) => (r.min > 0 ? r.min : r.max < 0 ? -r.max : 0);
const compare = (fit: boolean | undefined): PassportStatus =>
  fit === undefined ? 'unresolved' : fit ? 'satisfied' : 'blocked';
const dutyStatus = (range: Range, limit: number | undefined): PassportStatus =>
  limit === undefined
    ? 'unresolved'
    : range.min > limit
      ? 'blocked'
      : range.max <= limit
        ? 'satisfied'
        : 'unresolved';
const contains = (range: Range | undefined, v: number) => range && range.min <= v && v <= range.max;

export const splitSignals: Readonly<Record<AcLoadConnection, readonly [Signal, Signal]>> = {
  l1_neutral: ['ac_line', 'ac_neutral'],
  l2_neutral: ['ac_line_2', 'ac_neutral'],
  l1_l2: ['ac_line', 'ac_line_2'],
};

function phaseStatus(supply: AcSplitPhaseSupply | undefined, phaseV: number, requiresL2: boolean) {
  if (!supply) return 'unresolved';
  if (supply.connection === 'l1_only') return requiresL2 ? 'blocked' : 'satisfied';
  return statusOf([
    compare(
      supply.phase_angle_degrees === undefined ? undefined : supply.phase_angle_degrees === 180,
    ),
    compare(contains(supply.line_to_line_v, phaseV)),
  ]);
}

/** Nominal arithmetic is published separately from fitted RMS bounds. A
 * known linear, opposed, resistive regime allows cancellation; independent
 * current intervals enclose the residual displacement on each shared neutral. */
export function fittedSplitPhasePoint(
  system: Installed,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
  measurements: DcFittedOperationBasis,
  plan: Plan,
  event?: { readonly load_id: string },
  bankVoltage?: number,
) {
  const { requirements: design, phase_assignments: assignments } = system;
  const split = design.split_phase!;
  const cannot = (reason: string, status: PassportStatus = 'unresolved') => ({
    ...plan,
    checks: { ...plan.checks, split_phase: status },
    status: statusOf([plan.status, status]),
    fitted_ac: { status, reason },
  });
  const equipment = new Map(
    system.equipment.map(({ instance_id, component_id }) => [
      instance_id,
      catalog.get(component_id),
    ]),
  );
  const source =
    point.source === 'inverter'
      ? system.arrangement === 'combined'
        ? 'ac.combined'
        : 'ac.inverter'
      : 'ac.' + point.source;
  const role = point.source === 'inverter' ? 'output' : 'source';
  const record = equipment.get(source);
  const published = qualifiedAcProfile(record);
  const grid =
    point.source === 'shore' || point.source === 'generator'
      ? design.sources[point.source]
      : undefined;
  const loaders = design.loads.filter(({ id }) => point.active_load_ids.includes(id));
  if (!assignments || loaders.some(({ id }) => !assignments[id]))
    return cannot('exact load line assignments');
  const loads = loaders.map((load) => {
    const relation = assignments[load.id]!;
    const startup =
      event?.load_id === load.id && load.startup?.kind === 'event' ? load.startup : undefined;
    return {
      load,
      relation,
      watts: startup ? startup.real_w : load.running_w,
      va: startup ? startup.apparent_va : load.running_w / (load.power_factor ?? 1),
    };
  });
  const neutralSupported = loads.every(
    ({ load, watts, va }) =>
      load.linear_current === 'sinusoidal_in_phase_with_voltage' &&
      load.power_factor === 1 &&
      watts === va,
  );
  const requiresL2 = loads.some(({ relation }) => relation !== 'l1_neutral');
  const supply = published?.split_phase?.supply;
  const gridPhase = grid?.split_phase;
  const checks = {
    ...plan.checks,
    split_phase_phase_relationship: plan.standby
      ? ('satisfied' as const)
      : statusOf([
          phaseStatus(published?.split_phase?.supply, split.line_to_line_v, requiresL2),
          grid
            ? phaseStatus(grid.split_phase, split.line_to_line_v, requiresL2)
            : ('satisfied' as const),
        ]),
    split_phase_source_configuration: compare(
      grid && supply && gridPhase
        ? gridPhase.connection === supply.connection &&
            (gridPhase.connection === 'l1_only' ||
              (supply.line_to_line_v &&
                gridPhase.line_to_line_v &&
                coversAcRange(supply.line_to_line_v, gridPhase.line_to_line_v)))
        : !grid
          ? true
          : undefined,
    ),
    split_phase_transient:
      point.startup_load_id || event ? ('unresolved' as const) : ('satisfied' as const),
  };
  const useful = loads.reduce((s, { watts }) => s + watts, 0);
  const usefulVa = loads.reduce((s, { va }) => s + va, 0);
  const running = acDemand(design, point);
  if (plan.standby)
    return {
      ...plan,
      checks,
      status: statusOf(Object.values(checks)),
      fitted_ac: {
        status: 'satisfied' as const,
        useful_w: useful,
        useful_va: usefulVa,
        incremental_event_w: 0,
        incremental_event_va: 0,
        conductor_loss_upper_w: 0,
        contact_loss_upper_w: 0,
        passive_loss_upper_w: 0,
        loss_upper_w: 0,
        apparent_loss_upper_va: 0,
        receiving: [],
        sections: [],
      },
    };
  if (point.charge_enabled) return cannot('independently supported split-phase charging topology');
  if (system.arrangement === 'combined')
    return cannot('an independently established split-phase transfer or native source arrangement');
  if (!bankVoltage) return cannot('applicable system voltage');
  const supplyV = grid?.voltage_v ?? published?.inversion?.output_voltage_v;
  const lineV = grid?.split_phase?.line_to_line_v ?? published?.split_phase?.supply?.line_to_line_v;
  if (!supplyV || (requiresL2 && !lineV))
    return cannot('exact source voltage envelope', checks.split_phase_phase_relationship);
  const endpoint = (instance: string, portRole: string, conductor: Signal) => {
    const product = equipment.get(instance);
    const port = qualifiedAcProfile(product)?.ports[portRole];
    const terminal = product && port && acTerminal(product, port, conductor);
    return terminal ? instance + '/' + terminal.id : undefined;
  };
  const network = measuredAcNetwork(system, point, catalog, measurements, false, () => false, true);
  const routes = loads.map(({ load, relation, watts, va }) => {
    const ll = relation === 'l1_l2';
    const nominal = ll ? split.line_to_line_v : design.voltage_v;
    const voltage = ll ? lineV! : supplyV;
    const floor = voltage.min - design.installation.maximum_drop_v;
    const ceiling = voltage.max + design.installation.maximum_drop_v;
    const paths = splitSignals[relation].map((signal) => {
      const from = endpoint(source, role, signal);
      const to = endpoint('ac.outlet.' + load.id, 'input', signal);
      const route = from && to ? network.pathFor(from, to, signal) : undefined;
      if (from && to && route?.some(({ id }) => network.pathFor(from, to, signal, id)))
        return undefined;
      return route;
    });
    return {
      load,
      relation,
      watts,
      va,
      nominal,
      voltage,
      paths,
      amps: floor > 0 ? { min: watts / ceiling, max: va / floor } : null,
    };
  });
  if (checks.split_phase_phase_relationship !== 'satisfied') {
    const issue = cannot(
      'opposed source lines or an established limited-service feed',
      checks.split_phase_phase_relationship,
    );
    return { ...issue, checks: { ...issue.checks, ...checks } };
  }
  if (
    routes.some(({ paths }) =>
      paths.flatMap((path) => path ?? []).some((part) => part.incompatible_resistance),
    )
  )
    return cannot('fitted real resistance exceeds impedance magnitude', 'blocked');
  if (
    routes.some(
      ({ paths, amps }) =>
        !amps ||
        paths.some(
          (path) => !path?.length || path.some(({ impedance_ohm }) => impedance_ohm === undefined),
        ),
    )
  )
    return cannot('unique exact physical line and return routes with measured resistance');
  const resistive = routes.every(({ paths }) =>
    paths
      .flatMap((path) => path!)
      .every(
        (part) =>
          part.impedance_ohm ===
          (part.conductor_ohm ?? 0) + (part.contact_ohm ?? 0) + (part.passive_ohm ?? 0),
      ),
  );
  const cancellation = neutralSupported && resistive;
  const sectionDuty = new Map<string, { section: Section; current: Range }>();
  let l1 = zero,
    l2 = zero,
    neutral = zero;
  let nominalL1 = 0,
    nominalL2 = 0,
    nominalN = 0;
  const signedNeutral = (a: Range, relation: AcLoadConnection) =>
    cancellation && relation === 'l2_neutral' ? { min: -a.max, max: -a.min } : a;
  for (const row of routes) {
    const a = row.amps!;
    const nominal = row.va / row.nominal;
    const signals = splitSignals[row.relation];
    if (signals.includes('ac_line')) {
      l1 = add(l1, a);
      nominalL1 += nominal;
    }
    if (signals.includes('ac_line_2')) {
      l2 = add(l2, a);
      nominalL2 += nominal;
    }
    if (signals.includes('ac_neutral')) {
      neutral = add(neutral, signedNeutral(a, row.relation));
      nominalN += row.relation === 'l2_neutral' ? -nominal : nominal;
    }
    for (const section of row.paths.flatMap((path) => path!)) {
      const current = section.conductor === 'ac_neutral' ? signedNeutral(a, row.relation) : a;
      sectionDuty.set(section.id, {
        section,
        current: add(sectionDuty.get(section.id)?.current ?? zero, current),
      });
    }
  }
  const sections = [...sectionDuty.values()].map(({ section, current }) => {
    const a = magnitude(current);
    return {
      id: section.id,
      conductor: section.conductor,
      rms_current_upper_a: a,
      drop_upper_v: a * section.impedance_ohm!,
      apparent_loss_upper_va: a ** 2 * section.impedance_ohm!,
      conductor_loss_upper_w: a ** 2 * (section.conductor_ohm ?? 0),
      contact_loss_upper_w: a ** 2 * (section.contact_ohm ?? 0),
      passive_loss_upper_w: a ** 2 * (section.passive_ohm ?? 0),
      status: dutyStatus({ min: cancellation ? minAbs(current) : 0, max: a }, section.continuous_a),
    };
  });
  const drop = new Map(sections.map(({ id, drop_upper_v }) => [id, drop_upper_v]));
  const minimumDrop = (section: Section) =>
    minAbs(sectionDuty.get(section.id)!.current) * section.impedance_ohm!;
  const receiving = routes.map(({ load, voltage, paths, relation }) => {
    const delta = paths.flatMap((path) => path!).reduce((sum, { id }) => sum + drop.get(id)!, 0);
    const minimum_v = voltage.min - delta;
    // The two line drops oppose line-to-line voltage in the supported
    // resistive regime. A neutral route can displace either way.
    const guaranteed =
      cancellation && relation === 'l1_l2'
        ? paths.flatMap((path) => path!).reduce((sum, section) => sum + minimumDrop(section), 0)
        : undefined;
    const maximum_v = guaranteed === undefined ? voltage.max + delta : voltage.max - guaranteed;
    const allowed = load.operating_voltage_v;
    const allowedHz = load.operating_frequency_hz;
    const frequency = grid?.frequency_hz ?? published?.inversion?.output_frequency_hz;
    const status: PassportStatus =
      !allowed || !allowedHz || !frequency
        ? 'unresolved'
        : frequency.min < allowedHz.min || frequency.max > allowedHz.max
          ? 'blocked'
          : maximum_v < allowed.min || minimum_v > allowed.max
            ? 'blocked'
            : delta <= design.installation.maximum_drop_v &&
                allowed.min <= minimum_v &&
                allowed.max >= maximum_v
              ? 'satisfied'
              : 'unresolved';
    return { id: load.id, minimum_v, maximum_v, status };
  });
  const sum = (pick: (s: (typeof sections)[number]) => number) =>
    sections.reduce((s, row) => s + pick(row), 0);
  const conductor = sum((s) => s.conductor_loss_upper_w),
    contact = sum((s) => s.contact_loss_upper_w),
    passive = sum((s) => s.passive_loss_upper_w);
  const losses = conductor + contact + passive,
    apparent = sum((s) => s.apparent_loss_upper_va);
  const split_phase: AcSplitPhaseFlow = {
    nominal_l1_a: nominalL1,
    nominal_l2_a: nominalL2,
    nominal_neutral_a: cancellation ? Math.abs(nominalN) : null,
    l1_a: cancellation ? l1 : { min: 0, max: l1.max },
    l2_a: cancellation ? l2 : { min: 0, max: l2.max },
    neutral_upper_a: magnitude(neutral),
  };
  const ratings = [published?.split_phase?.supply, ...(grid ? [grid.split_phase] : [])];
  const phaseLimits = ratings.flatMap((rating) => [
    dutyStatus(split_phase.l1_a, rating?.l1_a),
    dutyStatus(split_phase.l2_a, rating?.connection === 'l1_only' ? 0 : rating?.l2_a),
    dutyStatus(
      { min: cancellation ? minAbs(neutral) : 0, max: magnitude(neutral) },
      rating?.neutral_a,
    ),
  ]);
  const aggregate = [published?.continuous, ...(grid ? [grid] : [])].flatMap((rating) => [
    dutyStatus({ min: useful, max: useful + losses }, rating?.real_w),
    dutyStatus(
      { min: cancellation ? usefulVa : useful, max: usefulVa + apparent },
      rating?.apparent_va,
    ),
  ]);
  const inversionLimits = plan.inversion
    ? [
        dutyStatus({ min: useful, max: useful + losses }, published?.inversion?.real_w),
        dutyStatus(
          { min: cancellation ? usefulVa : useful, max: usefulVa + apparent },
          published?.inversion?.apparent_va,
        ),
        dutyStatus(split_phase.l1_a, published?.inversion?.rms_a),
        dutyStatus(split_phase.l2_a, published?.inversion?.rms_a),
        compare(
          published?.inversion
            ? (useful + losses) / published.inversion.efficiency / bankVoltage <=
                published.inversion.maximum_dc_a
            : undefined,
        ),
      ]
    : [];
  const status = statusOf([
    ...Object.values(checks),
    ...phaseLimits,
    ...aggregate,
    ...inversionLimits,
    ...(grid
      ? [
          dutyStatus(split_phase.l1_a, design.maximum_input_a),
          dutyStatus(split_phase.l2_a, design.maximum_input_a),
        ]
      : []),
    ...sections.map((row) => row.status),
    ...receiving.map((row) => row.status),
    cancellation || !loads.some(({ relation }) => relation !== 'l1_l2')
      ? 'satisfied'
      : 'unresolved',
  ]);
  const inverter_input_w =
    plan.inversion && published?.inversion ? (useful + losses) / published.inversion.efficiency : 0;
  return {
    ...plan,
    checks: { ...checks, split_phase_duty: status },
    status,
    demand: { real_w: useful, apparent_va: usefulVa, rms_a: Math.max(l1.max, l2.max) },
    inverter_input_w,
    inverter_input_a: inverter_input_w / bankVoltage,
    split_phase,
    fitted_ac_loss_w: losses,
    fitted_ac_apparent_va: apparent,
    ...(published?.inversion ? { fitted_ac_efficiency: published.inversion.efficiency } : {}),
    fitted_ac: {
      status,
      useful_w: useful,
      useful_va: usefulVa,
      incremental_event_w: event && running ? Math.max(0, useful - running.real_w) : 0,
      incremental_event_va: event && running ? Math.max(0, usefulVa - running.apparent_va) : 0,
      conductor_loss_upper_w: conductor,
      contact_loss_upper_w: contact,
      passive_loss_upper_w: passive,
      loss_upper_w: losses,
      apparent_loss_upper_va: apparent,
      receiving,
      sections,
      split_phase,
      cancellation,
    },
  };
}
