import type {
  AcContinuousRating,
  AcOperatingState,
  InstalledAcSystem,
} from './ac-design-contracts.js';
import { acDemand, coversAcRange, type planAcPoint } from './ac-design-operating.js';
import { acTerminal, acTerminalRating, qualifiedAcProfile } from './ac-design-fitting.js';
import type { ComponentLibraryRecord } from './component-library.js';
import { type ServiceTransientLimit } from './circuit-sizing.js';
import { eventServiceInterval } from './scheduled-service-occurrence.js';
import type { DcFittedOperationBasis } from './dc-system-design-contracts.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import type { Termination } from './installed-circuit.js';
import { statusOf } from './nominal-domain-semantics.js';

type Conductor = 'ac_line' | 'ac_neutral';
type Installed = Pick<InstalledAcSystem, 'arrangement' | 'equipment' | 'leads' | 'requirements'>;
type Plan = NonNullable<ReturnType<typeof planAcPoint>>;
type Event = {
  readonly load_id: string;
  readonly start_h: number;
  readonly duration_s: number;
  readonly minimum_start_interval_s?: number;
  readonly profile_hours?: number;
  readonly repeat_profile?: boolean;
};

type Boundary = {
  readonly real_w: number;
  readonly apparent_va: number;
  readonly rms_a: number;
  readonly useful_w: number;
  readonly minimum_v: number;
  readonly maximum_v: number;
};

function boundStatus(
  duty: Boundary | undefined,
  rating: AcContinuousRating | undefined,
): PassportStatus {
  if (!duty || !rating) return 'unresolved';
  if (
    duty.useful_w > rating.real_w ||
    duty.useful_w > rating.apparent_va ||
    duty.useful_w / duty.maximum_v > rating.rms_a
  )
    return 'blocked';
  return duty.real_w <= rating.real_w &&
    duty.apparent_va <= rating.apparent_va &&
    duty.rms_a <= rating.rms_a
    ? 'satisfied'
    : 'unresolved';
}

const key = (end: Termination) => end.endpoint_id + '/' + end.point_id;

export function planWithFittedAcLoss(
  system: Installed,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
  measurements: DcFittedOperationBasis,
  plan: Plan,
  event?: Event,
  dispatchedChargerW?: number,
  complete = false,
  bankVoltage?: number,
) {
  const evaluate = (chargerW: number) =>
    fittedAcOperatingPoint(system, point, catalog, measurements, plan, event, chargerW, complete);
  const maximum = fittedAcOperatingPoint(
    system,
    point,
    catalog,
    measurements,
    plan,
    event,
    plan.available_charger_input_w,
    complete,
  );
  const maximumCharger = plan.available_charger_input_w;
  let capacity =
    !('loss_upper_w' in maximum) || maximum.apparent_loss_upper_va === undefined || !plan.charge
      ? maximumCharger
      : Math.max(
          0,
          maximumCharger - maximum.apparent_loss_upper_va * plan.charge.input_power_factor,
        );
  const selected = system.arrangement === 'combined' ? 'ac.combined' : 'ac.inverter';
  const record = system.equipment.find(({ instance_id }) => instance_id === selected);
  const profile = record && qualifiedAcProfile(catalog.get(record.component_id));
  const inversion = profile?.inversion;
  const source =
    point.source === 'shore' || point.source === 'generator'
      ? system.requirements.sources[point.source]
      : undefined;
  const limits = (
    proof: ReturnType<typeof evaluate>,
    chargerW: number,
  ): Record<string, PassportStatus> => {
    if (!complete || plan.standby || !('boundaries' in proof) || !proof.boundaries) return {};
    const bounds = proof.boundaries;
    const rating = plan.inversion
      ? event
        ? inversion?.timed
        : inversion
      : event
        ? source?.timed
        : source;
    const checks: Record<string, PassportStatus> = {
      fitted_ac_source_duty: boundStatus(bounds.source, rating),
    };
    if (event?.minimum_start_interval_s !== undefined) {
      const recovery = plan.inversion ? inversion?.timed : source?.timed;
      checks.fitted_ac_shared_recovery =
        recovery === undefined
          ? 'unresolved'
          : event.minimum_start_interval_s < recovery.minimum_repeat_interval_s
            ? 'blocked'
            : 'satisfied';
    }
    if (!source || plan.inversion) return checks;
    const inputLimit = system.requirements.maximum_input_a;
    checks.fitted_configured_input =
      bounds.source.useful_w / bounds.source.maximum_v > inputLimit
        ? 'blocked'
        : bounds.source.rms_a <= inputLimit
          ? 'satisfied'
          : 'unresolved';
    const range = (
      bound: Boundary | undefined,
      volts: { min: number; max: number } | undefined,
      frequency: { min: number; max: number } | undefined,
    ): PassportStatus => {
      if (!bound || !volts || !frequency) return 'unresolved';
      if (!coversAcRange(frequency, source.frequency_hz)) return 'blocked';
      return coversAcRange(volts, { min: bound.minimum_v, max: bound.maximum_v })
        ? 'satisfied'
        : 'unresolved';
    };
    if (system.arrangement === 'combined') {
      const pass = profile?.passthrough;
      if (proof.useful_w !== undefined && proof.useful_w > 0) {
        checks.fitted_passthrough_duty = boundStatus(
          bounds.passthrough,
          event ? pass?.timed : pass,
        );
        checks.fitted_passthrough_receiving = range(
          bounds.passthrough,
          pass?.input_voltage_v,
          pass?.input_frequency_hz,
        );
      }
      checks.fitted_combined_input = boundStatus(bounds.shared, profile?.shared_input);
      if (
        event?.minimum_start_interval_s !== undefined &&
        proof.useful_w !== undefined &&
        proof.useful_w > 0
      ) {
        checks.fitted_transfer_recovery = !pass?.timed
          ? 'unresolved'
          : event.minimum_start_interval_s < pass.timed.minimum_repeat_interval_s
            ? 'blocked'
            : 'satisfied';
      }
    }
    if (chargerW > 0) {
      const charger = plan.charge;
      checks.fitted_charger_input = boundStatus(bounds.charger, charger?.input);
      checks.fitted_charger_receiving = range(
        bounds.charger,
        charger?.input_voltage_v,
        charger?.input_frequency_hz,
      );
      const watts = charger && chargerW * charger.efficiency;
      checks.fitted_charger_output =
        watts === undefined || bankVoltage === undefined || !charger
          ? 'unresolved'
          : watts <= charger.maximum_output_w &&
              watts / bankVoltage <=
                Math.min(charger.maximum_output_a, system.requirements.maximum_charging_a)
            ? 'satisfied'
            : 'blocked';
    }
    return checks;
  };
  if (complete) {
    const qualified = (proof: ReturnType<typeof evaluate>, watts: number) =>
      proof.status === 'satisfied' && statusOf(Object.values(limits(proof, watts))) === 'satisfied';
    capacity = maximumCharger;
    if (capacity > 0 && !qualified(maximum, capacity)) {
      let low = 0;
      let high = capacity;
      // Retain the qualified side of the dispatch bracket. Twenty-four
      // divisions resolve below 1 mW at the supported single-phase ratings.
      // The resolution limits search work and grants no rating allowance.
      for (let sweep = 0; sweep < 24; sweep++) {
        const trial = (low + high) / 2;
        if (qualified(evaluate(trial), trial)) low = trial;
        else high = trial;
      }
      capacity = low;
    }
  }
  const actual = evaluate(dispatchedChargerW ?? capacity);
  const fittedChecks: Record<string, PassportStatus> = {
    ...plan.checks,
    // Only the dispatched point establishes operating duty. The full-budget
    // trial reserves loss headroom before charge allocation.
    fitted_ac_operation: actual.status,
    ...limits(actual, dispatchedChargerW ?? capacity),
  };
  if (!('loss_upper_w' in actual) || actual.loss_upper_w === undefined)
    return {
      ...plan,
      status: statusOf(Object.values(fittedChecks)),
      checks: fittedChecks,
      fitted_ac: actual,
    };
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
  if (!complete && rating && !plan.standby) {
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
  } else if (!complete && !plan.standby && terminalPower > 0) {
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
  complete = false,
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
  const external =
    point.source === 'shore' || point.source === 'generator'
      ? design.sources[point.source]
      : undefined;
  const maximumSourceV = complete ? (external?.voltage_v.max ?? referenceV) : referenceV;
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
  const serviceInterval = scheduled
    ? eventServiceInterval(startup?.minimum_repeat_interval_s, {
        ...scheduled,
        status: 'satisfied',
      })
    : undefined;
  const timely = (rating: ServiceTransientLimit | undefined) =>
    rating &&
    scheduled &&
    rating.maximum_s >= scheduled.duration_s &&
    (!complete ||
      (serviceInterval !== undefined &&
        rating.minimum_repeat_interval_s !== undefined &&
        serviceInterval >= rating.minimum_repeat_interval_s));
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
              timely(lead.leg.thermal!.service_transient)
                ? lead.leg.thermal!.service_transient!.maximum_a
                : 0,
            ),
            ...ratings.map((rating) =>
              Math.max(
                rating!.continuous_a!,
                timely(rating!.service_transient) ? rating!.service_transient!.maximum_a : 0,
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
      const contactRating = profile.contact_operating_ranges?.[contact.id];
      const limit = contactRating?.continuous_a ?? profile.continuous.rms_a;
      const transient =
        complete && timely(contactRating?.service_transient)
          ? Math.max(limit, contactRating!.service_transient!.maximum_a)
          : limit;
      sections.push({
        id: instance + '/' + contact.id,
        from,
        to,
        conductor,
        ...(measured === undefined ? {} : { passive_ohm: measured, impedance_ohm: measured }),
        continuous_a: limit,
        ...(complete ? { timed_a: transient } : {}),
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
  const duty = new Map<string, { section: Section; va: number; watts: number }>();
  for (const { load, paths } of routes) {
    for (const section of paths.flatMap((path) => path!)) {
      const before = duty.get(section.id);
      duty.set(section.id, {
        section,
        va: (before?.va ?? 0) + load.va,
        watts: (before?.watts ?? 0) + load.watts,
      });
    }
  }
  // Sum in-phase apparent demand for a conservative per-section current.
  // The declared drop allowance supplies a lower voltage only after the
  // complete fitted magnitude bound is independently shown within it.
  const solved = [...duty.values()].map(({ section, va, watts }) => {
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
          : complete && watts / (maximumSourceV + design.installation.maximum_drop_v) <= limit
            ? 'unresolved'
            : 'blocked') as PassportStatus,
    };
  });
  const drops = new Map(solved.map(({ id, drop_upper_v }) => [id, drop_upper_v]));
  const receiving = routes.map(({ load, paths }) => {
    const delta = paths.flatMap((path) => path!).reduce((sum, { id }) => sum + drops.get(id)!, 0);
    return {
      id: load.id,
      minimum_v: referenceV - delta,
      maximum_v: maximumSourceV + delta,
      status: (delta <= design.installation.maximum_drop_v &&
      load.voltage &&
      load.voltage.min <= referenceV - delta &&
      load.voltage.max >= maximumSourceV + delta
        ? 'satisfied'
        : 'unresolved') as PassportStatus,
    };
  });
  const conductor_loss_upper_w = solved.reduce((sum, s) => sum + s.conductor_loss_upper_w, 0);
  const contact_loss_upper_w = solved.reduce((sum, s) => sum + s.contact_loss_upper_w, 0);
  const passive_loss_upper_w = solved.reduce((sum, s) => sum + s.passive_loss_upper_w, 0);
  const collect = (
    ids: ReadonlySet<string>,
    w: number,
    va: number,
    minimum_v: number,
    maximum_v: number,
  ): Boundary => {
    const owned = solved.filter(({ id }) => ids.has(id));
    const real_w = owned.reduce(
      (sum, row) =>
        sum + row.conductor_loss_upper_w + row.contact_loss_upper_w + row.passive_loss_upper_w,
      w,
    );
    const apparent_va = owned.reduce((sum, row) => sum + row.apparent_loss_upper_va, va);
    return {
      real_w,
      apparent_va,
      rms_a: apparent_va / minimum_v,
      useful_w: w,
      minimum_v,
      maximum_v,
    };
  };
  const boundary = (
    instance: string,
    role: string,
    include: (load: (typeof loads)[number]) => boolean,
  ) => {
    const downstream = new Set<string>();
    let upstreamDrop = 0;
    const selected = routes.filter(({ load }) => include(load));
    if (!selected.length) return;
    for (const [index, conductor] of (['ac_line', 'ac_neutral'] as const).entries()) {
      const cut = endpoint(instance, role, conductor);
      const origin = endpoint(source, plan.inversion ? 'output' : 'source', conductor);
      const upstream = cut && origin ? pathFor(origin, cut, conductor) : undefined;
      if (!upstream || upstream.some(({ id }) => !drops.has(id))) return;
      upstreamDrop += upstream.reduce((sum, { id }) => sum + drops.get(id)!, 0);
      const upstreamIds = new Set(upstream.map(({ id }) => id));
      for (const { paths } of selected) {
        const path = paths[index]!;
        if (!upstream.every(({ id }) => path.some((row) => row.id === id))) return;
        for (const { id } of path) if (!upstreamIds.has(id)) downstream.add(id);
      }
    }
    if (referenceV - upstreamDrop <= 0) return;
    return collect(
      downstream,
      selected.reduce((sum, { load }) => sum + load.watts, 0),
      selected.reduce((sum, { load }) => sum + load.va, 0),
      referenceV - upstreamDrop,
      maximumSourceV + upstreamDrop,
    );
  };
  const chargerLoad = (load: (typeof loads)[number]) =>
    load.instance === chargerId && load.port === 'input';
  const boundaries = complete
    ? {
        source: collect(
          new Set(solved.map(({ id }) => id)),
          loads.reduce((sum, row) => sum + row.watts, 0),
          loads.reduce((sum, row) => sum + row.va, 0),
          referenceV,
          maximumSourceV,
        ),
        ...(external && system.arrangement === 'combined'
          ? {
              shared: boundary('ac.combined', 'input', () => true),
              passthrough: boundary('ac.combined', 'input', (load) => !chargerLoad(load)),
            }
          : {}),
        ...(external && chargerInputW > 0
          ? { charger: boundary(chargerId, 'input', chargerLoad) }
          : {}),
      }
    : undefined;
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
    ...(boundaries ? { boundaries } : {}),
    ...(efficiency === undefined ? {} : { inverter_efficiency: efficiency }),
  };
}
