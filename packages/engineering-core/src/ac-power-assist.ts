import { assistRoundoff, solveAssistNetwork } from './ac-assist-network.js';
import { acTerminal, qualifiedAcProfile } from './ac-design-fitting.js';
import type {
  AcAssistFlow,
  AcContinuousRating,
  AcOperatingState,
  InstalledAcSystem,
} from './ac-design-contracts.js';
import { coversAcRange, type planAcPoint } from './ac-design-operating.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { DcFittedOperationBasis } from './dc-system-design-contracts.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { fittedSeriesPowerCurrent } from './fitted-operating-losses.js';
import { measuredAcNetwork } from './ac-measured-network.js';
import type { TerminalRatingResolver } from './terminal-rating-applicability.js';
import { statusOf } from './nominal-domain-semantics.js';

type Installation = Pick<
  InstalledAcSystem,
  'version' | 'arrangement' | 'equipment' | 'leads' | 'requirements'
>;
type Plan = NonNullable<ReturnType<typeof planAcPoint>>;
type Section = ReturnType<typeof measuredAcNetwork>['sections'][number];
const signals = ['ac_line', 'ac_neutral'] as const;
const wattsAt = (rating: AcContinuousRating, v: number) =>
  Math.min(rating.real_w, rating.apparent_va, rating.rms_a * v);
const limit = (a: number, units: number | undefined): PassportStatus =>
  units === undefined ? 'unresolved' : a <= units ? 'satisfied' : 'blocked';
const ohms = (part: Section) =>
  (part.conductor_ohm ?? 0) + (part.contact_ohm ?? 0) + (part.passive_ohm ?? 0);

/** Continuous unity-PF power assist on one exact combined inverter/charger.
 * The two AC boundaries and the fitted input/transfer paths are separate,
 * so the source includes its own wire loss and never funds charge and assist
 * using the same power. Existing DC dispatch owns delivered battery energy. */
export function fittedPowerAssistPoint(
  system: Installation,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
  measurements: DcFittedOperationBasis,
  plan: Plan,
  event?: { readonly load_id: string },
  dispatchedChargerW?: number,
  bankVoltage?: number,
  chargeDisabled = false,
  terminalRating?: TerminalRatingResolver,
) {
  const { requirements: design } = system;
  const unavailable = (reason: string, status: PassportStatus = 'unresolved') => {
    const checks = { ...plan.checks, power_assist: status };
    return {
      ...plan,
      checks,
      status: statusOf(Object.values(checks)),
      fitted_ac: { status, reason },
    };
  };
  const mode = design.power_assist!;
  const records = new Map(
    system.equipment.map((row) => [row.instance_id, catalog.get(row.component_id)]),
  );
  const composite = qualifiedAcProfile(records.get('ac.combined'));
  const profile = composite?.power_assist;
  const inverse = composite?.inversion,
    charge = composite?.charging;
  const sourceId = point.source;
  const external =
    sourceId === 'shore' || sourceId === 'generator' ? design.sources[sourceId] : undefined;
  const inlet = qualifiedAcProfile(records.get('ac.' + sourceId));
  if (
    !external ||
    !inlet ||
    !inverse ||
    !charge ||
    !composite?.passthrough ||
    !composite.shared_input ||
    !profile ||
    system.arrangement !== 'combined' ||
    profile.mode_id !== mode.mode_id ||
    (sourceId !== 'shore' && sourceId !== 'generator') ||
    !profile.external_sources.includes(sourceId) ||
    profile.synchronization !== 'tracks_selected_external_source' ||
    profile.export_control !== 'prevents_reverse_power' ||
    profile.charging_response !== 'reduce_then_restore' ||
    charge.shared_input_response !== 'reduce_charge' ||
    !bankVoltage
  )
    return unavailable('exact synchronous assist, export prevention and charging response');
  if (
    !coversAcRange(profile.input_frequency_hz, external.frequency_hz) ||
    !coversAcRange(profile.input_voltage_v, external.voltage_v)
  )
    return unavailable(
      'external assist voltage and frequency are outside the published operating mode',
      'blocked',
    );
  const loads = design.loads.filter((row) => point.active_load_ids.includes(row.id));
  if (
    (system.version === 'installed-ac-system.v5' ||
      system.version === 'installed-ac-system.v6' ||
      system.version === 'installed-ac-system.v7' ||
      system.version === 'installed-ac-system.v8' ||
      system.version === 'installed-ac-system.v9') &&
    loads.some((row) => row.steady_power_model !== 'constant_real_power')
  )
    return unavailable(
      'an independently established steady real-power load model across its receiving range',
    );
  if (event || point.startup_load_id)
    return unavailable(
      'assist mode requires an independently supported transient allocation and recovery',
    );
  if (
    external.voltage_v.min !== external.voltage_v.max ||
    charge.input_power_factor !== 1 ||
    loads.some(
      (row) => row.power_factor !== 1 || row.linear_current !== 'sinusoidal_in_phase_with_voltage',
    )
  )
    return unavailable('independently established sinusoidal unity-power-factor assist conditions');
  const network = measuredAcNetwork(
    system,
    point,
    catalog,
    measurements,
    false,
    () => false,
    true,
    terminalRating,
  );
  const endpoint = (id: string, role: string, signal: (typeof signals)[number]) => {
    const record = records.get(id);
    const port = qualifiedAcProfile(record)?.ports[role];
    const point = record && port && acTerminal(record, port, signal);
    return point ? id + '/' + point.id : undefined;
  };
  const path = (from: string, port: string, to: string, toPort: string) =>
    signals.map((signal) => {
      const entry = endpoint(from, port, signal),
        target = endpoint(to, toPort, signal);
      const found = entry && target ? network.pathFor(entry, target, signal) : undefined;
      return entry && target && found?.some(({ id }) => network.pathFor(entry, target, signal, id))
        ? undefined
        : found;
    });
  const upstream = path('ac.' + sourceId, 'source', 'ac.combined', 'input');
  const transfer = path('ac.combined', 'input', 'ac.combined', 'output');
  const service = loads.map((load) => ({
    load,
    route: path('ac.combined', 'output', 'ac.outlet.' + load.id, 'input'),
  }));
  const paths = [...upstream, ...transfer, ...service.flatMap((row) => row.route)];
  if (paths.flatMap((row) => row ?? []).some((section) => section.incompatible_resistance))
    return unavailable('fitted real resistance exceeds stated impedance', 'blocked');
  if (
    paths.some(
      (row) =>
        !row?.length ||
        row.some(
          (section) => section.impedance_ohm === undefined || section.continuous_a === undefined,
        ),
    )
  )
    return unavailable('exact measured external, bypass and output AC circuits');
  if (paths.flatMap((row) => row!).some((section) => ohms(section) !== section.impedance_ohm))
    return unavailable('assist mode requires a supported real-resistive route model');
  const sending = external.voltage_v.min;
  const floor = sending - design.installation.maximum_drop_v;
  if (!(floor > 0)) return unavailable('positive fitted receiving voltage', 'blocked');
  const incomingR = upstream.flatMap((row) => row!).reduce((sum, part) => sum + ohms(part), 0);
  const bypassR = transfer.flatMap((row) => row!).reduce((sum, part) => sum + ohms(part), 0);
  const currentCap = Math.min(
    design.maximum_input_a,
    wattsAt(external, sending) / sending,
    wattsAt(inlet.continuous, sending) / sending,
    wattsAt(profile.external_input, sending) / sending,
    wattsAt(composite.shared_input, sending) / sending,
  );
  if (
    system.version === 'installed-ac-system.v5' ||
    system.version === 'installed-ac-system.v6' ||
    system.version === 'installed-ac-system.v7' ||
    system.version === 'installed-ac-system.v8' ||
    system.version === 'installed-ac-system.v9'
  ) {
    const injection = profile.injection;
    if (!injection) return unavailable('independently established common-output current injection');
    if (
      injection.relationship !== 'in_phase_current_at_output_terminals' ||
      injection.inverter_path_id !== inverse.path_id ||
      injection.charger_path_id !== charge.path_id ||
      injection.bypass_path_id !== composite.passthrough.path_id
    )
      return unavailable(
        'the injection basis must bind the selected conversion and bypass paths',
        'blocked',
      );
    const incoming = upstream.flatMap((path) => path!);
    const bypass = transfer.flatMap((path) => path!);
    const servicePaths = service.map(({ load, route }) => ({
      load,
      sections: route.flatMap((path) => path!),
    }));
    const shared = new Set([...incoming, ...bypass].map(({ id }) => id));
    if (
      shared.size !== incoming.length + bypass.length ||
      servicePaths.some(({ sections }) => sections.some(({ id }) => shared.has(id))) ||
      transfer.some((path) => path!.length !== 1 || !path![0]!.id.startsWith('ac.combined/'))
    )
      return unavailable('distinct incoming, direct bypass and injection-side paths');
    const at = (v: number) => ({ min: v, max: v });
    const fits = (actual: number, maximum: number) =>
      limit(actual, maximum + assistRoundoff(maximum));
    const ratedAt = (w: number, a: number, rating: AcContinuousRating) =>
      statusOf([fits(w, rating.real_w), fits(w, rating.apparent_va), fits(a, rating.rms_a)]);
    const capV = sending - currentCap * incomingR;
    if (capV < floor)
      return unavailable('external input receiving-voltage floor at the declared limit');
    const chargeLimitW =
      point.charge_enabled && !chargeDisabled
        ? Math.min(
            wattsAt(charge.input, capV),
            charge.maximum_output_w / charge.efficiency,
            (Math.min(charge.maximum_output_a, design.maximum_charging_a) * bankVoltage) /
              charge.efficiency,
          )
        : 0;
    const operating = solveAssistNetwork(
      sending,
      floor,
      incomingR,
      bypassR,
      currentCap,
      servicePaths.map(({ load, sections }) => ({
        watts: load.running_w,
        sections: sections.map((part) => ({ id: part.id, resistance_ohm: ohms(part) })),
      })),
      chargeLimitW,
      dispatchedChargerW,
      measurements.operating_model,
    );
    if (!operating)
      return unavailable('a stable common AC operating point within the receiving-voltage floor');
    if (operating.failure !== undefined) return unavailable(operating.failure, 'blocked');
    const {
      inputV,
      outputV,
      inputA,
      bypassA,
      chargerA,
      supplementA,
      service: output,
      availableChargerW,
    } = operating;
    const branchCurrents = new Map<string, { part: Section; current: number }>();
    servicePaths.forEach(({ sections }, index) => {
      for (const part of sections)
        branchCurrents.set(part.id, {
          part,
          current: (branchCurrents.get(part.id)?.current ?? 0) + output.currents[index]!,
        });
    });
    const sections = [
      ...incoming.map((part) => ({ part, current: inputA })),
      ...bypass.map((part) => ({ part, current: bypassA })),
      ...branchCurrents.values(),
    ].map(({ part, current }) => ({
      id: part.id,
      conductor: part.conductor,
      rms_current_upper_a: current,
      drop_upper_v: current * ohms(part),
      apparent_loss_upper_va: current ** 2 * ohms(part),
      conductor_loss_upper_w: current ** 2 * (part.conductor_ohm ?? 0),
      contact_loss_upper_w: current ** 2 * (part.contact_ohm ?? 0),
      passive_loss_upper_w: current ** 2 * (part.passive_ohm ?? 0),
      status: fits(current, part.continuous_a!),
    }));
    const receiving = servicePaths.map(({ load }, index) => {
      const v = output.volts[index]!;
      const status: PassportStatus =
        !load.operating_voltage_v || !load.operating_frequency_hz
          ? 'unresolved'
          : coversAcRange(load.operating_voltage_v, at(v)) &&
              coversAcRange(load.operating_frequency_hz, external.frequency_hz)
            ? 'satisfied'
            : 'blocked';
      return { id: load.id, minimum_v: v, maximum_v: v, status };
    });
    const externalInputW = sending * inputA;
    const outputW = outputV * output.total;
    const supplementW = outputV * supplementA;
    const inverter_input_w = supplementW / inverse.efficiency;
    const inputLoss = inputA ** 2 * incomingR,
      bypassLoss = bypassA ** 2 * bypassR;
    const sum = (pick: (row: (typeof sections)[number]) => number) =>
      sections.reduce((s, row) => s + pick(row), 0);
    const conductor = sum((row) => row.conductor_loss_upper_w);
    const contact = sum((row) => row.contact_loss_upper_w);
    const passive = sum((row) => row.passive_loss_upper_w);
    const totalLoss = conductor + contact + passive;
    const checks = {
      ...plan.checks,
      assist_external_input: statusOf([
        fits(inputA, currentCap),
        ratedAt(externalInputW, inputA, external),
        ratedAt(externalInputW, inputA, inlet.continuous),
      ]),
      assist_equipment_input: ratedAt(inputV * inputA, inputA, profile.external_input),
      assist_shared_input: ratedAt(inputV * inputA, inputA, composite.shared_input),
      assist_pass_through: ratedAt(inputV * bypassA, bypassA, composite.passthrough),
      assist_combined_output: statusOf([
        ratedAt(outputW, output.total, profile.combined_output),
        ratedAt(outputW, output.total, composite.continuous),
      ]),
      assist_supplement: statusOf([
        ratedAt(supplementW, supplementA, profile.supplement),
        ratedAt(supplementW, supplementA, inverse),
      ]),
      assist_dc_input: contains(inverse.dc_voltage_v, bankVoltage)
        ? fits(inverter_input_w / bankVoltage, inverse.maximum_dc_a)
        : ('blocked' as const),
      assist_receiving_input: coversAcRange(profile.input_voltage_v, at(inputV))
        ? ('satisfied' as const)
        : ('blocked' as const),
      assist_common_output: coversAcRange(injection.output_voltage_v, at(outputV))
        ? ('satisfied' as const)
        : ('blocked' as const),
      assist_charging:
        chargerA > 0
          ? statusOf([
              ratedAt(inputV * chargerA, chargerA, charge.input),
              !charge.input_voltage_v || !charge.input_frequency_hz
                ? ('unresolved' as const)
                : coversAcRange(charge.input_voltage_v, at(inputV)) &&
                    coversAcRange(charge.input_frequency_hz, external.frequency_hz)
                  ? ('satisfied' as const)
                  : ('blocked' as const),
            ])
          : ('satisfied' as const),
    };
    const status = statusOf([
      ...Object.values(checks),
      ...sections.map((row) => row.status),
      ...receiving.map((row) => row.status),
    ]);
    const power_assist: AcAssistFlow = {
      available_external_service_w: capV * currentCap - currentCap ** 2 * bypassR,
      external_service_w: outputV * bypassA,
      external_route_loss_w: inputLoss + bypassLoss,
      service_route_loss_w: totalLoss - inputLoss - bypassLoss,
      inverter_output_w: supplementW,
      receiving_input_v: inputV,
      external_input_a: inputA,
      state: supplementA > 0 ? 'supplementing' : 'charging_or_passthrough',
      electrical_point: {
        output_v: outputV,
        bypass_a: bypassA,
        charger_a: chargerA,
        supplement_a: supplementA,
        output_a: output.total,
        output_w: outputW,
        input_loss_w: inputLoss,
        bypass_loss_w: bypassLoss,
      },
    };
    return {
      ...plan,
      checks,
      status,
      inverter_input_w,
      inverter_input_a: inverter_input_w / bankVoltage,
      available_charger_input_w: availableChargerW,
      available_charger_output_w: availableChargerW * charge.efficiency,
      power_assist,
      fitted_ac_loss_w: totalLoss,
      fitted_ac_apparent_va: totalLoss,
      fitted_ac_efficiency: inverse.efficiency,
      fitted_ac: {
        status,
        useful_w: plan.demand.real_w,
        useful_va: plan.demand.apparent_va,
        incremental_event_w: 0,
        incremental_event_va: 0,
        conductor_loss_upper_w: conductor,
        contact_loss_upper_w: contact,
        passive_loss_upper_w: passive,
        loss_upper_w: totalLoss,
        apparent_loss_upper_va: totalLoss,
        receiving,
        sections,
        power_assist,
      },
    };
  }
  const passCap = wattsAt(composite.passthrough, floor);
  // Current cap uses the source boundary. Receiving watts then deduct exact
  // input-path heat. Bypass duty owns its separate contact and wire loss.
  const equipmentCap = sending * currentCap - currentCap ** 2 * incomingR;
  const maximumBypassA = Math.min(currentCap, passCap / sending);
  if (!(equipmentCap >= 0) || (incomingR + bypassR) * currentCap >= floor)
    return unavailable('positive stable receiving-voltage branch within input limit', 'blocked');
  const availableExternal = Math.max(
    0,
    Math.min(equipmentCap, sending * maximumBypassA - maximumBypassA ** 2 * incomingR) -
      maximumBypassA ** 2 * bypassR,
  );
  const selected = new Map<string, { part: Section; current: number }>();
  for (const { load, route } of service) {
    const share = load.running_w / floor;
    for (const part of route.flatMap((row) => row!))
      selected.set(part.id, { part, current: (selected.get(part.id)?.current ?? 0) + share });
  }
  const outputLoss = [...selected.values()].reduce(
    (sum, { part, current }) => sum + current ** 2 * ohms(part),
    0,
  );
  const outputW = plan.demand.real_w + outputLoss;
  // When the source can meet service alone, its measured bypass path uses a
  // conservative service-current bound. At capacity the selected input
  // current is itself the bounded bypass current.
  const passW = Math.min(outputW, availableExternal);
  const supplement = outputW - passW;
  const passA = Math.min(maximumBypassA, passW / floor);
  const passLoss = passA ** 2 * bypassR;
  const availableCharge =
    point.charge_enabled && !chargeDisabled && supplement === 0
      ? Math.min(
          Math.max(0, equipmentCap - passW - passLoss),
          charge.input.real_w,
          charge.input.apparent_va,
          charge.input.rms_a * floor,
          charge.maximum_output_w / charge.efficiency,
          (Math.min(charge.maximum_output_a, design.maximum_charging_a) * bankVoltage) /
            charge.efficiency,
        )
      : 0;
  const chargeW = dispatchedChargerW ?? availableCharge;
  // These are successive measured sections carrying one current. Summing
  // their resistance preserves series topology across contacts and wires.
  const inputA = fittedSeriesPowerCurrent(sending, incomingR, passW + passLoss + chargeW);
  if (inputA === undefined) return unavailable('exact fitted external input solution', 'blocked');
  const inputDrop = inputA * incomingR;
  const inputV = sending - inputDrop;
  if (inputV < floor) return unavailable('external input receiving-voltage floor', 'blocked');
  const inputW = inputV * inputA;
  for (const part of upstream.flatMap((row) => row!))
    selected.set(part.id, { part, current: inputA });
  for (const part of transfer.flatMap((row) => row!))
    selected.set(part.id, { part, current: passA });
  const sections = [...selected.values()].map(({ part, current }) => ({
    id: part.id,
    conductor: part.conductor,
    rms_current_upper_a: current,
    drop_upper_v: current * part.impedance_ohm!,
    apparent_loss_upper_va: current ** 2 * part.impedance_ohm!,
    conductor_loss_upper_w: current ** 2 * (part.conductor_ohm ?? 0),
    contact_loss_upper_w: current ** 2 * (part.contact_ohm ?? 0),
    passive_loss_upper_w: current ** 2 * (part.passive_ohm ?? 0),
    status: limit(current, part.continuous_a),
  }));
  const drops = new Map(sections.map(({ id, drop_upper_v }) => [id, drop_upper_v]));
  const upstreamDrop = inputDrop + passA * bypassR;
  const receiving = service.map(({ load, route }) => {
    const traveled = route.flatMap((row) => row!).reduce((sum, { id }) => sum + drops.get(id)!, 0);
    const minimum_v = sending - upstreamDrop - traveled;
    const maximum_v = sending;
    const status: PassportStatus =
      load.operating_voltage_v &&
      load.operating_voltage_v.min <= minimum_v &&
      load.operating_voltage_v.max >= maximum_v &&
      upstreamDrop + traveled <= design.installation.maximum_drop_v
        ? 'satisfied'
        : 'unresolved';
    return { id: load.id, minimum_v, maximum_v, status };
  });
  const inverter_input_w = supplement / inverse.efficiency;
  const checks = {
    ...plan.checks,
    assist_combined_output: limit(
      outputW,
      Math.min(wattsAt(profile.combined_output, floor), wattsAt(composite.continuous, floor)),
    ),
    assist_supplement: limit(
      supplement,
      Math.min(wattsAt(profile.supplement, floor), wattsAt(inverse, floor)),
    ),
    assist_dc_input: contains(inverse.dc_voltage_v, bankVoltage)
      ? limit(inverter_input_w / bankVoltage, inverse.maximum_dc_a)
      : ('blocked' as const),
    // The series root may round one operation above the exact boundary.
    assist_external_input: limit(inputA, currentCap + Number.EPSILON * Math.max(1, currentCap) * 4),
    assist_equipment_input: limit(inputW, wattsAt(profile.external_input, inputV)),
    assist_shared_input: limit(passW + passLoss + chargeW, wattsAt(composite.shared_input, inputV)),
    assist_pass_through: limit(passW + passLoss, wattsAt(composite.passthrough, inputV)),
    assist_charging: limit(chargeW, availableCharge),
    assist_receiving_input: coversAcRange(profile.input_voltage_v, { min: inputV, max: sending })
      ? ('satisfied' as const)
      : ('unresolved' as const),
    assist_charge_envelope:
      chargeW <= 0
        ? ('satisfied' as const)
        : charge.input_voltage_v &&
            charge.input_frequency_hz &&
            coversAcRange(charge.input_voltage_v, { min: inputV, max: sending }) &&
            coversAcRange(charge.input_frequency_hz, external.frequency_hz)
          ? ('satisfied' as const)
          : ('unresolved' as const),
  };
  const status = statusOf([
    ...Object.values(checks),
    ...sections.map((s) => s.status),
    ...receiving.map((r) => r.status),
  ]);
  const power_assist: AcAssistFlow = {
    available_external_service_w: availableExternal,
    external_service_w: passW,
    external_route_loss_w: inputA ** 2 * incomingR + passLoss,
    service_route_loss_w: outputLoss,
    inverter_output_w: supplement,
    receiving_input_v: inputV,
    external_input_a: inputA,
    state: supplement > 0 ? 'supplementing' : 'charging_or_passthrough',
  };
  const sum = (take: (part: (typeof sections)[number]) => number) =>
    sections.reduce((s, part) => s + take(part), 0);
  const conductor = sum((row) => row.conductor_loss_upper_w),
    contact = sum((row) => row.contact_loss_upper_w),
    passive = sum((row) => row.passive_loss_upper_w);
  return {
    ...plan,
    checks,
    status,
    inverter_input_w,
    inverter_input_a: inverter_input_w / bankVoltage,
    available_charger_input_w: availableCharge,
    available_charger_output_w: availableCharge * charge.efficiency,
    power_assist,
    fitted_ac_loss_w: conductor + contact + passive,
    fitted_ac_apparent_va: sum((row) => row.apparent_loss_upper_va),
    fitted_ac_efficiency: inverse.efficiency,
    fitted_ac: {
      status,
      useful_w: plan.demand.real_w,
      useful_va: plan.demand.apparent_va,
      incremental_event_w: 0,
      incremental_event_va: 0,
      conductor_loss_upper_w: conductor,
      contact_loss_upper_w: contact,
      passive_loss_upper_w: passive,
      loss_upper_w: conductor + contact + passive,
      apparent_loss_upper_va: sum((row) => row.apparent_loss_upper_va),
      receiving,
      sections,
      power_assist,
    },
  };
}
const contains = (range: { min: number; max: number }, value: number) =>
  value >= range.min && value <= range.max;
