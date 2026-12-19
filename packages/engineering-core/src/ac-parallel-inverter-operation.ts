import type { AcOperatingState, InstalledAcSystem } from './ac-design-contracts.js';
import type { planAcPoint } from './ac-design-operating.js';
import { acTerminal, qualifiedAcProfile } from './ac-design-fitting.js';
import { solveSplitAssistNetwork, type SignedResistiveSection } from './ac-assist-network.js';
import { coordinatedInverterIds, qualifyAcCoordination } from './ac-inverter-coordination.js';
import { measuredAcNetwork } from './ac-measured-network.js';
import type { TerminalRatingResolver } from './terminal-rating-applicability.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { DcFittedOperationBasis } from './dc-system-design-contracts.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { statusOf } from './nominal-domain-semantics.js';

type Installation = Pick<
  InstalledAcSystem,
  'requirements' | 'equipment' | 'leads' | 'coordination_link'
>;
type Plan = NonNullable<ReturnType<typeof planAcPoint>>;
const poles = ['ac_line', 'ac_neutral'] as const;

export function fittedParallelInverterPoint(
  system: Installation,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
  basis: DcFittedOperationBasis,
  plan: Plan,
  dcVoltage: number | undefined,
  event: boolean,
  terminalRating?: TerminalRatingResolver,
) {
  if (plan.standby) return { ...plan, fitted_ac: { status: 'satisfied' as const } };
  const { requirements } = system;
  const group = qualifyAcCoordination(system, point, catalog);
  const hold = (reason: string, status: PassportStatus = 'unresolved') => ({
    ...plan,
    inverter_input_w: 0,
    inverter_input_a: 0,
    standby: true,
    status: statusOf([plan.status, status]),
    checks: { ...plan.checks, parallel_inverter_operation: status },
    fitted_ac: { status, reason },
  });
  if (!group || group.status !== 'satisfied')
    return hold('exact simultaneous group and communication applicability', group?.status);
  const { primary, secondary, fractions } = group;
  const voltage = primary.authority?.common_output_voltage_v;
  if (
    !voltage ||
    voltage !== requirements.voltage_v ||
    secondary.authority?.common_output_voltage_v !== voltage ||
    fractions[0] === undefined ||
    fractions[1] === undefined ||
    fractions[0] + fractions[1] !== 1 ||
    !dcVoltage ||
    event ||
    point.startup_load_id ||
    point.source !== 'inverter'
  )
    return hold('exact independently regulated common output and simultaneous sharing');
  const network = measuredAcNetwork(
    system,
    point,
    catalog,
    basis,
    false,
    () => false,
    true,
    terminalRating,
  );
  const endpoint = (instance: string, portRole: string, conductor: (typeof poles)[number]) => {
    const record = catalog.get(
      system.equipment.find((row) => row.instance_id === instance)?.component_id ?? '',
    );
    const profile = qualifiedAcProfile(record);
    const port = profile?.ports[portRole];
    const terminal = record && port && acTerminal(record, port, conductor);
    return terminal ? instance + '/' + terminal.id : undefined;
  };
  const route = (
    from: (pole: (typeof poles)[number]) => string | undefined,
    to: (pole: (typeof poles)[number]) => string | undefined,
  ) => {
    const parts = [];
    for (const [index, pole] of poles.entries()) {
      const start = from(pole);
      const end = to(pole);
      const edges = start && end ? network.pathFor(start, end, pole) : undefined;
      if (
        !start ||
        !end ||
        !edges?.length ||
        edges.some(({ id }) => network.pathFor(start, end, pole, id))
      )
        return;
      let at: string = start;
      // The measured path API returns the path from its receiving end.
      for (const edge of [...edges].reverse()) {
        const r = (edge.conductor_ohm ?? 0) + (edge.contact_ohm ?? 0) + (edge.passive_ohm ?? 0);
        if (edge.impedance_ohm !== r) return;
        const forward = edge.from === at;
        const direction = (index === 0) === forward ? 1 : -1;
        parts.push({
          edge,
          signed: { id: edge.id, direction, resistance_ohm: r } as SignedResistiveSection,
        });
        at = forward ? edge.to : edge.from;
      }
    }
    return parts;
  };
  const bus = (pole: (typeof poles)[number]) => endpoint('ac.coordination-panel', 'input', pole);
  const active = requirements.loads.filter(({ id }) => point.active_load_ids.includes(id));
  if (
    active.some(
      (load) =>
        load.power_factor !== 1 ||
        load.steady_power_model !== 'constant_real_power' ||
        load.linear_current !== 'sinusoidal_in_phase_with_voltage',
    )
  )
    return hold('independently established linear constant-power load conditions');
  const loads = active.map((load) =>
    route(bus, (pole) => endpoint('ac.outlet.' + load.id, 'input', pole)),
  );
  const sources = coordinatedInverterIds.map((id) =>
    route((pole) => endpoint(id, 'output', pole), bus),
  );
  if (loads.some((row) => !row) || sources.some((row) => !row))
    return hold('unique measured source, return and useful-load routes');
  const minimum_v = voltage - requirements.installation.maximum_drop_v;
  const maximum_v = voltage + requirements.installation.maximum_drop_v;
  const solved = solveSplitAssistNetwork(
    active.map((load, i) => ({
      pair: 'l1_neutral',
      watts: load.running_w,
      sending_v: voltage,
      minimum_v,
      maximum_v,
      sections: loads[i]!.map(({ signed }) => signed),
      charger: false,
    })),
    [[], []],
    [Number.MAX_VALUE, 0],
    voltage,
  );
  if (!solved) return hold('convergent shared voltage and individual normal-current contribution');
  const receiving = active.map((load, i) => {
    const v = solved.receiving[i]!;
    const range = load.operating_voltage_v;
    const frequency = load.operating_frequency_hz;
    const status: PassportStatus =
      !range || !frequency
        ? 'unresolved'
        : range.min <= v &&
            range.max >= v &&
            frequency.min <= requirements.frequency_hz &&
            frequency.max >= requirements.frequency_hz
          ? 'satisfied'
          : 'blocked';
    return { id: load.id, minimum_v: v, maximum_v: v, status };
  });
  const branches = [primary, secondary].map(({ profile }, index) => {
    const inverter = profile?.inversion;
    const ac_output_a = solved.loadA[0]! * fractions[index]!;
    const resistance = sources[index]!.reduce((sum, part) => sum + part.signed.resistance_ohm, 0);
    const terminal = voltage + resistance * ac_output_a;
    const ac_output_w = terminal * ac_output_a;
    const dc_input_w = inverter ? ac_output_w / inverter.efficiency : 0;
    const qualified: PassportStatus =
      !inverter?.output_voltage_v || !inverter.output_frequency_hz
        ? 'unresolved'
        : terminal >= inverter.output_voltage_v.min &&
            terminal <= inverter.output_voltage_v.max &&
            requirements.frequency_hz >= inverter.output_frequency_hz.min &&
            requirements.frequency_hz <= inverter.output_frequency_hz.max &&
            ac_output_w <= Math.min(inverter.real_w, inverter.apparent_va) &&
            ac_output_a <= inverter.rms_a &&
            dc_input_w / dcVoltage <= inverter.maximum_dc_a
          ? 'satisfied'
          : 'blocked';
    return {
      work: {
        equipment_id: coordinatedInverterIds[index]!,
        ac_output_a,
        ac_output_w,
        ac_output_va: ac_output_w,
        dc_input_w,
        conversion_loss_w: dc_input_w - ac_output_w,
      },
      qualified,
    };
  });
  const ownership = new Map(network.sections.map((section) => [section.id, section]));
  const currents = new Map([...solved.current].map(([id, current]) => [id, Math.abs(current)]));
  for (const [index, path] of sources.entries())
    for (const part of path!) {
      if (currents.has(part.edge.id))
        return hold('separate unit paths which meet only at the exact common point');
      currents.set(part.edge.id, branches[index]!.work.ac_output_a);
    }
  const sections = [...currents].map(([id, a]) => {
    const part = ownership.get(id)!;
    const rating = part.continuous_a;
    const status: PassportStatus =
      rating === undefined ? 'unresolved' : a <= rating ? 'satisfied' : 'blocked';
    return {
      id,
      conductor: part.conductor,
      rms_current_upper_a: a,
      drop_upper_v: a * part.impedance_ohm!,
      conductor_loss_upper_w: a ** 2 * (part.conductor_ohm ?? 0),
      contact_loss_upper_w: a ** 2 * (part.contact_ohm ?? 0),
      passive_loss_upper_w: a ** 2 * (part.passive_ohm ?? 0),
      status,
    };
  });
  const sum = (select: (section: (typeof sections)[number]) => number) =>
    sections.reduce((total, section) => total + select(section), 0);
  const conductor = sum((row) => row.conductor_loss_upper_w);
  const contacts = sum((row) => row.contact_loss_upper_w);
  const passive = sum((row) => row.passive_loss_upper_w);
  const losses = conductor + contacts + passive;
  const useful = active.reduce((total, load) => total + load.running_w, 0);
  const total = branches.reduce((watts, row) => watts + row.work.ac_output_w, 0);
  const input = branches.reduce((watts, row) => watts + row.work.dc_input_w, 0);
  const status = statusOf([
    plan.status,
    ...branches.map((row) => row.qualified),
    ...sections.map((row) => row.status),
    ...receiving.map((row) => row.status),
    total <= Math.min(group.maximum_group_w ?? 0, group.maximum_group_va ?? 0)
      ? 'satisfied'
      : 'blocked',
  ]);
  return {
    ...plan,
    checks: { ...plan.checks, parallel_inverter_operation: status },
    status,
    demand: { real_w: useful, apparent_va: useful, rms_a: solved.loadA[0]! },
    coordinated_inverters: branches.map(({ work }) => work),
    inverter_input_w: input,
    inverter_input_a: input / dcVoltage,
    fitted_ac_loss_w: losses,
    fitted_ac_apparent_va: losses,
    fitted_ac: {
      status,
      useful_w: useful,
      useful_va: useful,
      loss_upper_w: losses,
      apparent_loss_upper_va: losses,
      conductor_loss_upper_w: conductor,
      contact_loss_upper_w: contacts,
      passive_loss_upper_w: passive,
      incremental_event_w: 0,
      incremental_event_va: 0,
      sections,
      receiving,
    },
  };
}
