import type {
  AcContinuousRating,
  AcCoordinatedInverterFlow,
  AcDesignRequirements,
  AcEquipmentProfile,
  AcOperatingFlow,
  AcAssistFlow,
  AcSplitPhaseFlow,
  AcOperatingState,
  AcServiceRating,
  AcSupplyPremise,
} from './ac-design-contracts.js';
import {
  usesCurrentAc,
  usesAutomaticAcFaults,
  usesCompleteAcFaults,
  usesBroaderAc,
  usesExactBroaderAc,
  usesMissionDesign,
  usesPracticalAc,
  type DcDesignInput,
  type DcDesignOperatingCase,
  type DcDesignSourceDispatch,
} from './dc-system-design-contracts.js';
import { currentAtCircuitPort } from './circuit-sizing.js';
import { conversionPowerToCurrent } from './calculations.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { statusOf } from './nominal-domain-semantics.js';

export const acChargerSource = 'ac-charger';
const contains = (r: { min: number; max: number }, n: number) => n >= r.min && n <= r.max;
export const coversAcRange = (
  outer: { min: number; max: number },
  inner: { min: number; max: number },
) => inner.min <= inner.max && contains(outer, inner.min) && contains(outer, inner.max);
const compare = (value: boolean | undefined): PassportStatus =>
  value === undefined ? 'unresolved' : value ? 'satisfied' : 'blocked';
const limit = (r: AcContinuousRating, voltage: number) =>
  Math.min(r.apparent_va, voltage * r.rms_a);
const within = (demand: AcContinuousRating, rating: AcContinuousRating) =>
  demand.real_w <= rating.real_w &&
  demand.apparent_va <= rating.apparent_va &&
  demand.rms_a <= rating.rms_a;

export function acPointInventory(input: DcDesignInput): AcOperatingState[] {
  const points = new Map<string, AcOperatingState>();
  for (const point of input.operating_cases) {
    for (const state of [point.ac, ...(point.changes ?? []).map((change) => change.ac)]) {
      if (state) points.set(JSON.stringify(state), state);
    }
  }
  return [...points.values()];
}

export function acDemand(design: AcDesignRequirements, point: AcOperatingState) {
  const loads = point.active_load_ids.map((id) => design.loads.find((load) => load.id === id)!);
  if (loads.some((load) => load?.power_factor === undefined)) return;
  const real_w = loads.reduce((sum, load) => sum + load.running_w, 0);
  // Sum VA magnitudes as a conservative bound. Individual phase angles and
  // harmonics are outside this model, so no reactive cancellation is credited.
  const apparent_va = loads.reduce((sum, load) => sum + load.running_w / load.power_factor!, 0);
  const circuit = currentAtCircuitPort(
    undefined,
    real_w,
    design.voltage_v,
    apparent_va > 0 ? real_w / apparent_va : 1,
  );
  if (circuit === undefined) return;
  return { real_w, apparent_va, rms_a: circuit };
}

export function acEnvironmentalStatus(
  design: AcDesignRequirements,
  profile: AcEquipmentProfile | undefined,
  source?: AcSupplyPremise,
): PassportStatus {
  if (!profile) return 'unresolved';
  return compare(
    profile.phases === design.phases &&
      profile.waveform === design.waveform &&
      contains(profile.voltage_v, design.voltage_v) &&
      contains(profile.frequency_hz, design.frequency_hz) &&
      contains(profile.ambient_c, design.installation.ambient_c) &&
      (!source ||
        (source.waveform === design.waveform &&
          contains(source.voltage_v, design.voltage_v) &&
          contains(source.frequency_hz, design.frequency_hz) &&
          coversAcRange(profile.voltage_v, source.voltage_v) &&
          coversAcRange(profile.frequency_hz, source.frequency_hz))),
  );
}

function serviceStatus(
  demand: AcContinuousRating,
  voltage: number,
  load: AcDesignRequirements['loads'][number],
  timed: AcServiceRating | undefined,
): PassportStatus {
  const event = load.startup;
  if (!event) return 'unresolved';
  if (event.kind === 'steady_only') return 'satisfied';
  if (!timed || event.minimum_repeat_interval_s === undefined) return 'unresolved';
  const deltaVa = Math.max(0, event.apparent_va - load.running_w / load.power_factor!);
  return compare(
    within(
      {
        real_w: demand.real_w + Math.max(0, event.real_w - load.running_w),
        apparent_va: demand.apparent_va + deltaVa,
        rms_a: demand.rms_a + deltaVa / voltage,
      },
      timed,
    ) &&
      event.duration_s <= timed.duration_s &&
      event.minimum_repeat_interval_s >= timed.minimum_repeat_interval_s,
  );
}

export function planAcPoint(
  design: AcDesignRequirements,
  point: AcOperatingState,
  volts: number,
  inverter: AcEquipmentProfile | undefined,
  charger: AcEquipmentProfile | undefined,
  exact = false,
  normalDispatch?: 'charging_disabled' | 'selected_supply_disabled',
) {
  const demand = acDemand(design, point);
  const invert = inverter?.inversion;
  const charge = charger?.charging;
  const flexible = design.conversion !== undefined;
  const needs = design.conversion ?? { inverter: true, charger: true };
  if (!demand || (needs.inverter && !invert) || (needs.charger && !charge)) return;
  const checks: Record<string, PassportStatus> = {};
  const source =
    point.source === 'shore' || point.source === 'generator'
      ? design.sources[point.source]
      : undefined;
  if ((point.source === 'shore' || point.source === 'generator') && !source) return;
  const inversion = point.source === 'inverter';
  const availableVoltage = source?.voltage_v.min ?? design.voltage_v;
  const loadCurrent = demand.apparent_va / availableVoltage;
  const duty = { ...demand, rms_a: loadCurrent };
  const external = point.source === 'shore' || point.source === 'generator';
  const unknownSource = flexible && external && point.available_sources === undefined;
  const sourceLost =
    external &&
    point.available_sources !== undefined &&
    !point.available_sources.includes(point.source);
  const standby =
    point.source === 'off' ||
    sourceLost ||
    unknownSource ||
    (external && normalDispatch === 'selected_supply_disabled');
  const pass = inverter?.passthrough;
  const shared = charger?.shared_input;
  if (invert) checks.inverter_environment = acEnvironmentalStatus(design, inverter);
  if (charge) checks.charger_environment = acEnvironmentalStatus(design, charger, source);
  if (invert) checks.inverter_dc_voltage = compare(contains(invert.dc_voltage_v, volts));
  if (charge) checks.charger_dc_voltage = compare(contains(charge.dc_voltage_v, volts));
  checks.source_nominal = source
    ? compare(
        source.waveform === design.waveform &&
          contains(source.voltage_v, design.voltage_v) &&
          contains(source.frequency_hz, design.frequency_hz),
      )
    : 'satisfied';
  if (sourceLost || unknownSource)
    checks.source_availability = unknownSource ? 'unresolved' : 'blocked';
  checks.supply =
    design.split_phase || design.coordinated_inverters
      ? 'satisfied'
      : inversion
        ? compare(invert ? within(duty, invert) : false)
        : source
          ? design.power_assist
            ? 'satisfied'
            : compare(within(duty, source) && loadCurrent <= design.maximum_input_a)
          : compare(demand.real_w === 0);
  const splitCharging = Boolean(design.split_phase?.charger_connection);
  if (source && inverter?.role === 'combined' && !design.power_assist && !splitCharging) {
    checks.pass_through = compare(pass ? within(duty, pass) : undefined);
    checks.shared_input = compare(shared ? within(duty, shared) : undefined);
  }
  const power =
    invert &&
    conversionPowerToCurrent({
      powerW: inversion ? demand.real_w : 0,
      voltageV: volts,
      efficiency: invert.efficiency,
    });
  if (power && !power.ok) return;
  if (power && invert && !design.split_phase && !design.coordinated_inverters)
    checks.inverter_dc_duty = compare(power.value.currentA <= invert.maximum_dc_a);
  if (point.charge_enabled && (!source || !charge)) checks.charge_source = 'blocked';
  for (const load of design.loads.filter((load) => point.active_load_ids.includes(load.id)))
    checks['startup_basis.' + load.id] = load.startup ? 'satisfied' : 'unresolved';
  const startup = point.startup_load_id && design.loads.find((l) => l.id === point.startup_load_id);
  const broaderEvent = Boolean(design.split_phase || (design.power_assist && source));
  if (startup && !broaderEvent) {
    checks.startup = statusOf([
      serviceStatus(duty, availableVoltage, startup, inversion ? invert?.timed : source?.timed),
      ...(source && inverter?.role === 'combined'
        ? [serviceStatus(duty, availableVoltage, startup, pass?.timed)]
        : []),
    ]);
    if (inversion && invert && power && startup.startup?.kind === 'event') {
      const additionalDcW =
        Math.max(0, startup.startup.real_w - startup.running_w) / invert.efficiency;
      if (!exact)
        checks.startup_dc = compare(
          power.value.currentA + additionalDcW / volts <= invert.maximum_dc_a,
        );
      // The installed DC proof witnesses the steady bus point. An elevated
      // real input needs a separately established battery and feeder event.
      if (!exact && additionalDcW > 0) checks.startup_dc_supply = 'unresolved';
    }
  }
  const baseInput = charge
    ? Math.min(
        charge.input.real_w,
        (splitCharging ? charge.input.apparent_va : limit(charge.input, availableVoltage)) *
          charge.input_power_factor,
        charge.maximum_output_w / charge.efficiency,
        (Math.min(charge.maximum_output_a, design.maximum_charging_a) * volts) / charge.efficiency,
      )
    : 0;
  const inputBounds = source ? [source, ...(shared ? [shared] : [])] : [];
  const budget =
    source && charge
      ? Math.max(
          0,
          Math.min(
            (availableVoltage * design.maximum_input_a - duty.apparent_va) *
              charge.input_power_factor,
            ...inputBounds.flatMap((bound) => [
              bound.real_w - duty.real_w,
              (limit(bound, availableVoltage) - duty.apparent_va) * charge.input_power_factor,
            ]),
          ),
        )
      : 0;
  const charging =
    !!source && !standby && point.charge_enabled && normalDispatch !== 'charging_disabled';
  const limited = charging && !splitCharging && budget < baseInput;
  if (limited && !design.power_assist)
    checks.charge_reduction = compare(
      charge?.shared_input_response === 'reduce_charge' ? true : undefined,
    );
  // The fitted split-phase routes know the charger's actual supply pair.
  // A sum of system load VA divided by one line's voltage loses that duty.
  const availableChargerW = charging
    ? splitCharging
      ? baseInput
      : Math.min(baseInput, budget)
    : 0;
  if (
    !broaderEvent &&
    source &&
    charge &&
    startup &&
    startup.startup?.kind === 'event' &&
    availableChargerW > 0
  ) {
    const event = startup.startup;
    const real_w = duty.real_w + Math.max(0, event.real_w - startup.running_w) + availableChargerW;
    const apparent_va =
      duty.apparent_va +
      Math.max(0, event.apparent_va - startup.running_w / startup.power_factor!) +
      availableChargerW / charge.input_power_factor;
    const simultaneous = { real_w, apparent_va, rms_a: apparent_va / availableVoltage };
    // A steady charge-reduction publication provides no timing authority.
    // This bounded check holds charging constant through the service event.
    checks.startup_shared_input = compare(
      (simultaneous.rms_a <= design.maximum_input_a &&
        inputBounds.every((rating) => within(simultaneous, rating))) ||
        undefined,
    );
  }
  return {
    checks,
    status: statusOf(Object.values(checks)),
    demand: duty,
    rms_voltage_v: availableVoltage,
    charge,
    inversion,
    standby,
    inverter_input_w: power?.value.inputPowerW ?? 0,
    inverter_input_a: power?.value.currentA ?? 0,
    available_charger_input_w: availableChargerW,
    available_charger_output_w: charge ? availableChargerW * charge.efficiency : 0,
  };
}

export function acOperatingFlow(
  point: NonNullable<ReturnType<typeof planAcPoint>> & {
    readonly fitted_ac_loss_w?: number;
    readonly fitted_ac_apparent_va?: number;
    readonly split_phase?: AcSplitPhaseFlow;
    readonly power_assist?: AcAssistFlow;
    readonly coordinated_inverters?: readonly AcCoordinatedInverterFlow[];
  },
  dispatch:
    | Pick<DcDesignSourceDispatch, 'delivered_input_w' | 'delivered_output_w' | 'conversion_loss_w'>
    | undefined,
  deficitW: number,
  hours: number,
): AcOperatingFlow {
  // An unresolved shortage remains explicit. Allocate ordinary DC loads first
  // for this diagnostic projection. The common trajectory still owns aggregate
  // delivery; a curtailed model never qualifies a physical priority control.
  const inverterInput = Math.max(0, point.inverter_input_w - Math.max(0, deficitW));
  const assist = point.power_assist;
  const split = point.split_phase;
  const assisted =
    assist && point.inverter_input_w > 0
      ? (assist.inverter_output_w * inverterInput) / point.inverter_input_w
      : 0;
  const delivered = point.standby
    ? 0
    : assist
      ? Math.max(0, point.demand.real_w - (assist.inverter_output_w - assisted))
      : point.inversion && point.inverter_input_w > 0 && inverterInput < point.inverter_input_w
        ? (point.demand.real_w * inverterInput) / point.inverter_input_w
        : point.demand.real_w;
  const chargerW = dispatch?.delivered_input_w ?? 0;
  const chargerVa = point.charge ? chargerW / point.charge.input_power_factor : 0;
  const deliveredInversionLoss =
    (point.fitted_ac_loss_w ?? 0) *
    (point.inverter_input_w > 0 ? inverterInput / point.inverter_input_w : 0);
  const externalW =
    point.inversion || point.standby
      ? 0
      : assist
        ? assist.electrical_point
          ? assist.external_input_a * point.rms_voltage_v
          : assist.external_service_w + chargerW + assist.external_route_loss_w
        : delivered + chargerW + (point.fitted_ac_loss_w ?? 0);
  const externalVa =
    point.inversion || point.standby
      ? 0
      : assist
        ? externalW
        : point.demand.apparent_va + chargerVa + (point.fitted_ac_apparent_va ?? 0);
  return {
    ...(split ? { split_phase: split } : {}),
    ...(point.coordinated_inverters ? { coordinated_inverters: point.coordinated_inverters } : {}),
    ...(assist ? { power_assist: assist } : {}),
    requested_w: point.demand.real_w,
    requested_va: point.demand.apparent_va,
    rms_voltage_v: point.rms_voltage_v,
    load_a: point.demand.rms_a,
    delivered_w: delivered,
    unserved_wh: (point.demand.real_w - delivered) * hours,
    inverter_input_w: point.inverter_input_w,
    inverter_input_a: point.inverter_input_a,
    delivered_inverter_input_w: inverterInput,
    inverter_loss_w:
      inverterInput -
      (assist ? assisted : point.inversion ? delivered + deliveredInversionLoss : 0),
    available_charger_input_w: point.available_charger_input_w,
    available_charger_output_w: point.available_charger_output_w,
    charger_input_w: chargerW,
    charger_input_va: chargerVa,
    charger_output_w: dispatch?.delivered_output_w ?? 0,
    charger_loss_w: dispatch?.conversion_loss_w ?? 0,
    external_input_w: externalW,
    external_input_va: externalVa,
    external_input_a:
      point.standby || point.inversion
        ? 0
        : assist
          ? assist.external_input_a
          : split
            ? Math.max(split.l1_a.max, split.l2_a.max)
            : externalVa / point.rms_voltage_v,
  };
}

export function validateAcRequirements(input: DcDesignInput) {
  const design = input.ac;
  if (
    !usesMissionDesign(input) &&
    (usesCurrentAc(input) || input.schema_version === 'dc-system-design.v6') !== Boolean(design)
  )
    throw new TypeError('The integrated AC requirements require a versioned AC design input.');
  if (usesAutomaticAcFaults(input)) {
    if (
      !design ||
      !input.mission ||
      !input.fitted_operation ||
      input.automatic_ac_fault_basis?.version !==
        (usesCompleteAcFaults(input)
          ? 'automatic-ac-fault-basis.v2'
          : 'automatic-ac-fault-basis.v1') ||
      (!usesPracticalAc(input) && design.split_phase && design.power_assist)
    )
      throw new TypeError(
        'Automatic AC fault analysis requires fitted chronological AC evidence and its exact fault basis.',
      );
  } else if (
    input.automatic_ac_fault_basis ||
    usesBroaderAc(input) !== Boolean(design?.split_phase || design?.power_assist) ||
    (usesBroaderAc(input) &&
      (!input.mission ||
        !input.fitted_operation ||
        Boolean(design?.split_phase) === Boolean(design?.power_assist)))
  )
    throw new TypeError(
      'Broader AC requires one exact AC architecture and fitted chronological evidence.',
    );
  if (!design) return;
  if (
    design.power_assist?.operating_model !== undefined &&
    (!usesExactBroaderAc(input) || design.split_phase)
  )
    throw new TypeError('The capped-bypass operating model requires fitted single-phase assist.');
  const coordination = design.coordinated_inverters;
  if (!coordination && acPointInventory(input).some((point) => point.coordination))
    throw new TypeError(
      'Coordinated unit availability belongs to an exact coordinated installation.',
    );
  if (
    coordination &&
    (!usesPracticalAc(input) ||
      !design.conversion?.inverter ||
      design.conversion.charger ||
      Object.keys(design.sources).length > 0 ||
      design.power_assist ||
      (coordination.arrangement === 'opposed_split_phase') !== Boolean(design.split_phase) ||
      design.arrangements?.some((arrangement) => arrangement !== 'separate'))
  )
    throw new TypeError(
      'The bounded two-unit inverter configuration requires exact autonomous service and its published phase arrangement.',
    );
  const chargerConnection = design.split_phase?.charger_connection;
  if (
    (chargerConnection !== undefined &&
      (!usesPracticalAc(input) ||
        !design.conversion?.charger ||
        !chargerConnection.allowed.length ||
        new Set(chargerConnection.allowed).size !== chargerConnection.allowed.length ||
        chargerConnection.allowed.some(
          (relation) => !['l1_neutral', 'l2_neutral', 'l1_l2'].includes(relation),
        ) ||
        (chargerConnection.fixed &&
          !chargerConnection.allowed.includes(chargerConnection.fixed)))) ||
    (usesPracticalAc(input) &&
      design.split_phase &&
      design.conversion?.charger &&
      !chargerConnection)
  )
    throw new TypeError('Split-phase charging requires an explicit permitted input pair.');

  if (
    design.split_phase &&
    (design.voltage_v !== 120 ||
      design.split_phase.line_to_line_v !== 240 ||
      (!usesPracticalAc(input) && design.conversion?.charger) ||
      design.loads.some(
        ({ connection }) =>
          !connection?.allowed.length ||
          new Set(connection.allowed).size !== connection.allowed.length ||
          connection.allowed.some(
            (relation) => !['l1_neutral', 'l2_neutral', 'l1_l2'].includes(relation),
          ) ||
          (connection.fixed && !connection.allowed.includes(connection.fixed)),
      ))
  )
    throw new TypeError(
      'The bounded split-phase architecture requires exact 120/240 V branch assignments.',
    );
  if (
    design.power_assist &&
    (!design.conversion?.inverter ||
      !design.conversion.charger ||
      !design.arrangements?.length ||
      design.arrangements.some((mode) => mode !== 'combined'))
  )
    throw new TypeError(
      'Power assist requires one published combined inverter, charger and bypass arrangement.',
    );
  const points = acPointInventory(input);
  const ids = new Set(design.loads.map((load) => load.id));
  const transitions = design.transitions;
  if (
    transitions &&
    (!usesPracticalAc(input) ||
      new Set(transitions.map(({ id }) => id)).size !== transitions.length ||
      transitions.some(
        ({ from, to, load_ids }) => from === to || load_ids.some((id) => !ids.has(id)),
      ))
  )
    throw new TypeError('An AC transition must identify distinct modes and existing loads.');
  if (
    design.phases !== 1 ||
    usesMissionDesign(input) !== (design.conversion !== undefined) ||
    (design.conversion !== undefined &&
      ((design.autonomous_required && !design.conversion.inverter) ||
        (!design.loads.length && !design.conversion.charger) ||
        (design.conversion.charger && !Object.keys(design.sources).length) ||
        points.some(
          (p) =>
            (p.source === 'inverter' && !design.conversion!.inverter) ||
            (p.charge_enabled && !design.conversion!.charger) ||
            ((p.source === 'shore' || p.source === 'generator') && !design.sources[p.source]) ||
            p.available_sources?.some((kind) => !design.sources[kind]),
        ))) ||
    ids.size !== design.loads.length ||
    !input.operating_cases.every((point: DcDesignOperatingCase) => point.ac) ||
    [
      ...(input.additional_sources ?? []),
      ...(input.source ? [input.source] : []),
      ...(input.solar ? [input.solar] : []),
    ].some((source) => source.id === acChargerSource) ||
    points.some(
      (point) =>
        point.automatic_fallback !== undefined ||
        new Set(point.active_load_ids).size !== point.active_load_ids.length ||
        point.active_load_ids.some((id) => !ids.has(id)) ||
        (point.startup_load_id !== undefined &&
          !point.active_load_ids.includes(point.startup_load_id)),
    ) ||
    design.loads.some(
      (load) => load.startup?.kind === 'event' && load.startup.apparent_va < load.startup.real_w,
    )
  )
    throw new TypeError('Invalid single-phase AC design requirements.');
}
