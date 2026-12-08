import type { AcOperatingState, InstalledAcSystem } from './ac-design-contracts.js';
import { acDemand, type planAcPoint } from './ac-design-operating.js';
import { acTerminal, acTerminalRating, qualifiedAcProfile } from './ac-design-fitting.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { DcFittedOperationBasis } from './dc-system-design-contracts.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import type { Termination } from './installed-circuit.js';
import { statusOf } from './nominal-domain-semantics.js';

type Conductor = 'ac_line' | 'ac_neutral';
type Installed = Pick<InstalledAcSystem, 'arrangement' | 'equipment' | 'leads' | 'requirements'>;
type Plan = NonNullable<ReturnType<typeof planAcPoint>>;
type Event = { readonly load_id: string; readonly start_h: number; readonly duration_s: number };

const key = (end: Termination) => end.endpoint_id + '/' + end.point_id;

export function planWithFittedAcLoss(
  system: Installed,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
  measurements: DcFittedOperationBasis,
  plan: Plan,
  event?: Event,
  dispatchedChargerW?: number,
) {
  const maximum = fittedAcOperatingPoint(
    system,
    point,
    catalog,
    measurements,
    plan,
    event,
    plan.available_charger_input_w,
  );
  const maximumCharger = plan.available_charger_input_w;
  const capacity =
    !('loss_upper_w' in maximum) || maximum.apparent_loss_upper_va === undefined || !plan.charge
      ? maximumCharger
      : Math.max(
          0,
          maximumCharger - maximum.apparent_loss_upper_va * plan.charge.input_power_factor,
        );
  const actual = fittedAcOperatingPoint(
    system,
    point,
    catalog,
    measurements,
    plan,
    event,
    dispatchedChargerW ?? capacity,
  );
  const fittedChecks: Record<string, PassportStatus> = {
    ...plan.checks,
    // Only the dispatched point establishes operating duty. The full-budget
    // trial reserves loss headroom before charge allocation.
    fitted_ac_operation: actual.status,
  };
  if (!('loss_upper_w' in actual) || actual.loss_upper_w === undefined)
    return {
      ...plan,
      status: statusOf(Object.values(fittedChecks)),
      checks: fittedChecks,
      fitted_ac: actual,
    };
  const selected = system.arrangement === 'combined' ? 'ac.combined' : 'ac.inverter';
  const record = system.equipment.find(({ instance_id }) => instance_id === selected);
  const inversion = record && qualifiedAcProfile(catalog.get(record.component_id))?.inversion;
  const terminalPower = actual.useful_w + actual.loss_upper_w;
  const terminalVa = actual.useful_va + actual.apparent_loss_upper_va;
  const rating = plan.inversion
    ? event
      ? inversion?.timed
      : inversion
    : point.source === 'shore' || point.source === 'generator'
      ? event
        ? system.requirements.sources[point.source]?.timed
        : system.requirements.sources[point.source]
      : undefined;
  if (rating && !plan.standby) {
    const chargerW = dispatchedChargerW ?? capacity;
    const chargerVa = plan.charge ? chargerW / plan.charge.input_power_factor : 0;
    const amps = (terminalVa + chargerVa) / plan.rms_voltage_v;
    fittedChecks.fitted_ac_source_duty =
      terminalPower + chargerW <= rating.real_w &&
      terminalVa + chargerVa <= rating.apparent_va &&
      amps <= rating.rms_a &&
      (plan.inversion || amps <= system.requirements.maximum_input_a)
        ? 'satisfied'
        : 'blocked';
  } else if (!plan.standby && terminalPower > 0) {
    fittedChecks.fitted_ac_source_duty = 'unresolved';
  }
  if (capacity < maximumCharger && plan.charge?.shared_input_response !== 'reduce_charge')
    fittedChecks.fitted_charge_reduction = 'unresolved';
  const input =
    plan.inversion && actual.inverter_efficiency
      ? terminalPower / actual.inverter_efficiency
      : plan.inverter_input_w;
  return {
    ...plan,
    status: statusOf(Object.values(fittedChecks)),
    checks: fittedChecks,
    demand: {
      ...plan.demand,
      real_w: actual.useful_w,
      apparent_va: actual.useful_va,
      rms_a: actual.useful_va / plan.rms_voltage_v,
    },
    inverter_input_w: input,
    inverter_input_a:
      plan.inverter_input_w > 0
        ? (plan.inverter_input_a * input) / plan.inverter_input_w
        : plan.inverter_input_a,
    available_charger_input_w: capacity,
    available_charger_output_w: capacity * (plan.charge?.efficiency ?? 0),
    fitted_ac_loss_w: actual.loss_upper_w,
    fitted_ac_apparent_va: actual.apparent_loss_upper_va,
    fitted_ac_efficiency: actual.inverter_efficiency,
    fitted_ac: actual,
  };
}

export function fittedAcOperatingPoint(
  system: Installed,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
  measurements: DcFittedOperationBasis,
  plan: Plan,
  scheduled?: Event,
  chargerInputW = 0,
) {
  const { requirements: design } = system;
  const inverterId = system.arrangement === 'combined' ? 'ac.combined' : 'ac.inverter';
  const chargerId = system.arrangement === 'combined' ? 'ac.combined' : 'ac.charger';
  const equipment = new Map(
    system.equipment.map(({ instance_id, component_id }) => [
      instance_id,
      catalog.get(component_id),
    ]),
  );
  const inverter = qualifiedAcProfile(equipment.get(inverterId))?.inversion;
  const event = scheduled && design.loads.find(({ id }) => id === scheduled.load_id);
  const startup = event?.startup?.kind === 'event' ? event.startup : undefined;
  const deltaW = event && startup ? startup.real_w - event.running_w : 0;
  const deltaVa =
    event && startup && event.power_factor !== undefined
      ? startup.apparent_va - event.running_w / event.power_factor
      : 0;
  const steady = acDemand(design, point);
  const efficiency = plan.inversion
    ? startup
      ? inverter?.timed_dc?.minimum_efficiency
      : inverter?.efficiency
    : undefined;
  const unavailable = (reason: string) => ({ status: 'unresolved' as const, reason });
  if (
    !steady ||
    (scheduled &&
      (!startup || scheduled.load_id !== point.startup_load_id || !Number.isFinite(deltaVa)))
  )
    return unavailable('applicable_ac_demand_and_occurrence');
  if (plan.standby)
    return {
      status: 'satisfied' as const,
      useful_w: steady.real_w + deltaW,
      useful_va: steady.apparent_va + deltaVa,
      incremental_event_w: deltaW,
      incremental_event_va: deltaVa,
      conductor_loss_upper_w: 0,
      contact_loss_upper_w: 0,
      passive_loss_upper_w: 0,
      loss_upper_w: 0,
      apparent_loss_upper_va: 0,
      receiving: [],
      sections: [],
      ...(efficiency === undefined ? {} : { inverter_efficiency: efficiency }),
    };
  if (plan.inversion && !efficiency) return unavailable('scheduled_conversion_efficiency');
  const source = plan.inversion ? inverterId : 'ac.' + point.source;
  const referenceV = plan.rms_voltage_v;
  const floor = referenceV - design.installation.maximum_drop_v;
  if (!(floor > 0)) return { status: 'blocked' as const, reason: 'positive_ac_receiving_voltage' };
  const endpoint = (instance: string, role: string, conductor: Conductor) => {
    const record = equipment.get(instance);
    const port = qualifiedAcProfile(record)?.ports[role];
    const terminal = record && port && acTerminal(record, port, conductor);
    return terminal ? instance + '/' + terminal.id : undefined;
  };
  const loads = design.loads
    .filter(({ id }) => point.active_load_ids.includes(id))
    .map((load) => ({
      id: load.id,
      instance: 'ac.outlet.' + load.id,
      port: 'input',
      watts: load.running_w + (load.id === scheduled?.load_id ? deltaW : 0),
      va: load.running_w / load.power_factor! + (load.id === scheduled?.load_id ? deltaVa : 0),
      voltage: load.operating_voltage_v,
    }));
  if (chargerInputW > 0)
    loads.push({
      id: 'charger',
      instance: chargerId,
      port: 'input',
      watts: chargerInputW,
      va: chargerInputW / plan.charge!.input_power_factor,
      voltage: plan.charge?.input_voltage_v,
    });
  type Section = {
    id: string;
    from: string;
    to: string;
    conductor: Conductor;
    conductor_ohm?: number;
    contact_ohm?: number;
    passive_ohm?: number;
    impedance_ohm?: number;
    incompatible_resistance?: true;
    continuous_a?: number;
    timed_a?: number;
  };
  const sections: Section[] = [];
  const terminals = new Map<string, Conductor>();
  for (const lead of system.leads) {
    if (lead.conductor === 'protective_earth' || !lead.from.point_id || !lead.to.point_id) continue;
    terminals.set(key(lead.from), lead.conductor);
    terminals.set(key(lead.to), lead.conductor);
    const contacts = [lead.from, lead.to].map((term) =>
      measurements.field_contacts.filter(
        (c) =>
          term.mating_verified &&
          c.mating_family === term.mating_family &&
          c.material === lead.leg.material,
      ),
    );
    const cable = measurements.ac_cables?.filter((row) => row.cable_id === lead.cable_id);
    const cableR =
      cable?.length === 1 ? cable[0]!.real_resistance_ohm_per_m * lead.leg.length_m : undefined;
    const cableZ =
      lead.leg.ac_impedance_ohm_per_m === undefined
        ? undefined
        : lead.leg.ac_impedance_ohm_per_m * lead.leg.length_m;
    const contactR = contacts.every((rows) => rows.length === 1)
      ? contacts.reduce((sum, rows) => sum + rows[0]!.resistance_ohm, 0)
      : undefined;
    const ratings = [lead.from, lead.to].map((term) => {
      const record = equipment.get(term.endpoint_id);
      return (
        record &&
        acTerminalRating(
          record,
          record.connection_points?.find(({ id }) => id === term.point_id),
        )
      );
    });
    const continuous =
      ratings.every((rating) => rating && rating.continuous_a !== undefined) &&
      lead.leg.thermal?.ambient_c === design.installation.ambient_c
        ? Math.min(lead.leg.thermal.ampacity_a, ...ratings.map((rating) => rating!.continuous_a!))
        : undefined;
    const timed =
      scheduled && continuous !== undefined
        ? Math.min(
            Math.max(
              lead.leg.thermal!.ampacity_a,
              (lead.leg.thermal!.service_transient?.maximum_s ?? 0) >= scheduled.duration_s
                ? lead.leg.thermal!.service_transient!.maximum_a
                : 0,
            ),
            ...ratings.map((rating) =>
              Math.max(
                rating!.continuous_a!,
                (rating!.service_transient?.maximum_s ?? 0) >= scheduled.duration_s
                  ? rating!.service_transient!.maximum_a
                  : 0,
              ),
            ),
          )
        : continuous;
    sections.push({
      id: lead.id,
      from: key(lead.from),
      to: key(lead.to),
      conductor: lead.conductor,
      ...(cableZ === undefined || cableR === undefined || contactR === undefined || cableR > cableZ
        ? {}
        : {
            conductor_ohm: cableR,
            contact_ohm: contactR,
            impedance_ohm: cableZ + contactR,
          }),
      ...(cableR !== undefined && cableZ !== undefined && cableR > cableZ
        ? { incompatible_resistance: true as const }
        : {}),
      ...(continuous === undefined ? {} : { continuous_a: continuous }),
      ...(timed === undefined ? {} : { timed_a: timed }),
    });
  }
  for (const [instance, record] of equipment) {
    const profile = qualifiedAcProfile(record);
    if (!record || !profile) continue;
    const controls = record.switching?.controlled_relationship_ids ?? [];
    const configuration = record.switching?.configurations.find(
      ({ id }) => id === profile.mode_configurations?.[point.source],
    );
    for (const contact of record.conductive_relationships ?? []) {
      if (
        controls.includes(contact.id) &&
        !configuration?.active_relationship_ids.includes(contact.id)
      )
        continue;
      const [a, b] = contact.participants;
      if (
        contact.participants.length !== 2 ||
        a?.kind !== 'connection_point' ||
        b?.kind !== 'connection_point'
      )
        continue;
      const from = instance + '/' + a.id;
      const to = instance + '/' + b.id;
      const conductor = terminals.get(from);
      if (!conductor || conductor !== terminals.get(to)) continue;
      const resistance = measurements.passive_contacts?.filter(
        (row) => row.component_id === record.id && row.relationship_id === contact.id,
      );
      const measured = resistance?.length === 1 ? resistance[0]!.resistance_ohm : undefined;
      const limit =
        profile.contact_operating_ranges?.[contact.id]?.continuous_a ?? profile.continuous.rms_a;
      sections.push({
        id: instance + '/' + contact.id,
        from,
        to,
        conductor,
        ...(measured === undefined ? {} : { passive_ohm: measured, impedance_ohm: measured }),
        continuous_a: limit,
      });
    }
  }
  const pathFor = (from: string, to: string, polarity: Conductor) => {
    const previous = new Map<string, { source: string; section: Section }>();
    const queue = [from];
    const seen = new Set(queue);
    for (const current of queue) {
      if (current === to) {
        const path: Section[] = [];
        let next = to;
        while (next !== from) {
          const via = previous.get(next)!;
          path.push(via.section);
          next = via.source;
        }
        return path;
      }
      for (const section of sections) {
        if (section.conductor !== polarity) continue;
        const next =
          section.from === current ? section.to : section.to === current ? section.from : undefined;
        if (!next || seen.has(next)) continue;
        seen.add(next);
        previous.set(next, { source: current, section });
        queue.push(next);
      }
    }
  };
  const routes = loads.map((load) => ({
    load,
    paths: (['ac_line', 'ac_neutral'] as const).map((conductor) => {
      const from = endpoint(source, plan.inversion ? 'output' : 'source', conductor);
      const to = endpoint(load.instance, load.port, conductor);
      return from && to ? pathFor(from, to, conductor) : undefined;
    }),
  }));
  if (
    routes.some(({ paths }) =>
      paths.some((path) => path?.some((row) => row.incompatible_resistance)),
    )
  )
    return { status: 'blocked' as const, reason: 'real_resistance_exceeds_impedance_magnitude' };
  if (
    routes.some(({ paths }) =>
      paths.some((path) => !path?.length || path.some((row) => row.impedance_ohm === undefined)),
    )
  )
    return unavailable('exact_ac_line_neutral_real_resistance_and_active_path');
  const duty = new Map<string, { section: Section; va: number }>();
  for (const { load, paths } of routes) {
    for (const section of paths.flatMap((path) => path!)) {
      duty.set(section.id, { section, va: (duty.get(section.id)?.va ?? 0) + load.va });
    }
  }
  // Sum in-phase apparent demand for a conservative per-section current.
  // The declared drop allowance supplies a lower voltage only after the
  // complete fitted magnitude bound is independently shown within it.
  const solved = [...duty.values()].map(({ section, va }) => {
    const amps = va / floor;
    const limit = scheduled ? (section.timed_a ?? section.continuous_a) : section.continuous_a;
    return {
      id: section.id,
      conductor: section.conductor,
      apparent_va: va,
      rms_current_upper_a: amps,
      drop_upper_v: amps * section.impedance_ohm!,
      apparent_loss_upper_va: amps ** 2 * section.impedance_ohm!,
      conductor_loss_upper_w: amps ** 2 * (section.conductor_ohm ?? 0),
      contact_loss_upper_w: amps ** 2 * (section.contact_ohm ?? 0),
      passive_loss_upper_w: amps ** 2 * (section.passive_ohm ?? 0),
      status: (limit === undefined
        ? 'unresolved'
        : amps <= limit
          ? 'satisfied'
          : 'blocked') as PassportStatus,
    };
  });
  const drops = new Map(solved.map(({ id, drop_upper_v }) => [id, drop_upper_v]));
  const receiving = routes.map(({ load, paths }) => {
    const delta = paths.flatMap((path) => path!).reduce((sum, { id }) => sum + drops.get(id)!, 0);
    return {
      id: load.id,
      minimum_v: referenceV - delta,
      maximum_v: referenceV + delta,
      status: (delta <= design.installation.maximum_drop_v &&
      load.voltage &&
      load.voltage.min <= referenceV - delta &&
      load.voltage.max >= referenceV + delta
        ? 'satisfied'
        : 'unresolved') as PassportStatus,
    };
  });
  const conductor_loss_upper_w = solved.reduce((sum, s) => sum + s.conductor_loss_upper_w, 0);
  const contact_loss_upper_w = solved.reduce((sum, s) => sum + s.contact_loss_upper_w, 0);
  const passive_loss_upper_w = solved.reduce((sum, s) => sum + s.passive_loss_upper_w, 0);
  return {
    status: statusOf([
      ...solved.map(({ status }) => status),
      ...receiving.map(({ status }) => status),
    ]),
    useful_w: steady.real_w + deltaW,
    useful_va: steady.apparent_va + deltaVa,
    incremental_event_w: deltaW,
    incremental_event_va: deltaVa,
    conductor_loss_upper_w,
    contact_loss_upper_w,
    passive_loss_upper_w,
    loss_upper_w: conductor_loss_upper_w + contact_loss_upper_w + passive_loss_upper_w,
    apparent_loss_upper_va: solved.reduce((sum, row) => sum + row.apparent_loss_upper_va, 0),
    receiving,
    sections: solved,
    ...(efficiency === undefined ? {} : { inverter_efficiency: efficiency }),
  };
}
