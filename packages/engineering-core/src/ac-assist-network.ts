import type { DcFittedOperationBasis } from './dc-system-design-contracts.js';
import { usesCorrectedFittedOperatingModel } from './fitted-operating-model.js';

export interface AssistResistiveSection {
  readonly id: string;
  readonly resistance_ohm: number;
}

export interface AssistResistiveLoad {
  readonly watts: number;
  readonly sections: readonly AssistResistiveSection[];
}

/** The finite loop limits exceed the useful binary64 resolution of a
 * bisection and a half-contractive solve. All constraints use the declared
 * voltage floor, which defines the high-voltage solution branch. */
const iterations = 64;
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
// Allow a small number of binary64 rounding units when reconciling the
// independently summed input, bypass and radial load currents.
export const assistRoundoff = (limit: number) => 32 * Number.EPSILON * Math.max(1, limit);

/** Steady sinusoidal in-phase operation across a closed measured line/return
 * bypass. The supplementary source injects at the same output node used by
 * the radial load circuits. Each physical section is shared by all loads
 * traversing it, including each independently fitted neutral section. */
export function solveAssistNetwork(
  sending: number,
  floor: number,
  incomingR: number,
  bypassR: number,
  currentLimit: number,
  loads: readonly AssistResistiveLoad[],
  chargerLimitW: number,
  dispatchedChargerW?: number,
  operatingModel?: DcFittedOperationBasis['operating_model'],
) {
  const loadWatts = sum(loads.map((load) => load.watts));
  const resistances = loads.map((load) =>
    loads.map((shared) => {
      const ids = new Set(shared.sections.map((section) => section.id));
      return sum(
        load.sections
          .filter((section) => ids.has(section.id))
          .map((section) => section.resistance_ohm),
      );
    }),
  );
  // Exclude voltage collapse and low-voltage roots. The maximum row gain of
  // the constant-power voltage update must be below 1/2 on the whole modeled
  // voltage band. Here d(P/V)/dV is bounded by P / floor². Using the upstream
  // and bypass resistances in every load row also bounds the passive charge
  // solve and guarantees a unique input-current intersection in the bracket.
  const commonGain = ((incomingR + bypassR) * loadWatts + incomingR * chargerLimitW) / floor ** 2;
  const serviceGain = Math.max(
    0,
    ...resistances.map((row) => sum(row.map((r, i) => r * loads[i]!.watts)) / floor ** 2),
  );
  if (!Number.isFinite(commonGain + serviceGain) || commonGain + serviceGain >= 0.5) return;
  const serviceAt = (root: number, sourceResistance: number) => {
    if (root < floor) return;
    let volts = loads.map(() => root);
    for (let round = 0; round < iterations; round++) {
      const currents = loads.map(({ watts }, index) => watts / volts[index]!);
      const total = sum(currents);
      const next = resistances.map(
        (row) => root - sourceResistance * total - sum(row.map((r, index) => r * currents[index]!)),
      );
      if (next.some((value) => value < floor)) return;
      if (next.every((value, index) => Math.abs(value - volts[index]!) <= assistRoundoff(root)))
        return { volts: next, currents, total };
      volts = next;
    }
  };
  const atCapV = sending - currentLimit * incomingR;
  const atCap = serviceAt(atCapV, bypassR);
  const cappedOutputV = atCapV - currentLimit * bypassR;
  // A hypothetical unassisted solution sends all load current through the
  // bypass, which can violate the floor precisely because the source is
  // insufficient. In assist, only the capped external current traverses
  // that contact and the inverter injects the balance at the output node.
  // Keep the historical interpretation unless the design selects v2.
  const cappedService =
    !atCap && usesCorrectedFittedOperatingModel(operatingModel)
      ? serviceAt(cappedOutputV, 0)
      : undefined;
  const serviceAtLimit = atCap ?? cappedService;
  if (!serviceAtLimit) return;
  const supplement = serviceAtLimit.total > currentLimit + assistRoundoff(currentLimit);
  // Only the passive solve can establish shared input headroom for charging.
  if (!atCap && !supplement) return;
  const availableChargerW =
    atCap && !supplement
      ? Math.min(chargerLimitW, Math.max(0, (currentLimit - atCap.total) * atCapV))
      : 0;
  const chargeW = dispatchedChargerW ?? availableChargerW;
  if (
    !Number.isFinite(chargeW) ||
    chargeW < 0 ||
    chargeW > availableChargerW + assistRoundoff(availableChargerW)
  )
    return {
      failure: 'charger dispatch exceeds the physically shared input',
      availableChargerW,
    } as const;
  if (supplement) {
    const service = cappedService ?? serviceAt(cappedOutputV, 0);
    if (!service || service.total < currentLimit) return;
    return {
      inputV: atCapV,
      outputV: cappedOutputV,
      inputA: currentLimit,
      bypassA: currentLimit,
      chargerA: 0,
      supplementA: service.total - currentLimit,
      service,
      availableChargerW,
    };
  }

  const atInputCurrent = (inputA: number) => {
    const inputV = sending - inputA * incomingR;
    const service = serviceAt(inputV, bypassR);
    if (!service) return;
    const chargerA = chargeW / inputV;
    return { inputV, service, chargerA, required: service.total + chargerA };
  };
  let low = 0,
    high = currentLimit;
  for (let round = 0; round < iterations; round++) {
    const inputA = (low + high) / 2;
    const point = atInputCurrent(inputA);
    if (!point) return;
    if (Math.abs(point.required - inputA) <= assistRoundoff(currentLimit)) {
      return {
        inputV: point.inputV,
        outputV: point.inputV - point.service.total * bypassR,
        inputA,
        bypassA: point.service.total,
        chargerA: point.chargerA,
        supplementA: 0,
        service: point.service,
        availableChargerW,
      };
    }
    if (point.required > inputA) low = inputA;
    else high = inputA;
  }
}

export interface SignedResistiveSection extends AssistResistiveSection {
  readonly direction: -1 | 1;
}

export interface SplitAssistDemand {
  readonly pair: 'l1_neutral' | 'l2_neutral' | 'l1_l2';
  readonly watts: number;
  readonly sending_v: number;
  readonly minimum_v: number;
  readonly maximum_v: number;
  readonly sections: readonly SignedResistiveSection[];
  readonly charger: boolean;
}

/** Two injectors share one physically coupled output. Every signed route
 * uses one common duty per conductor. Load current on L2 is 180 degrees
 * from L1 and the shared neutral can displace in either direction.
 * This steady model requires explicit real-resistive paths and linear,
 * in-phase demand. It grants no ordinary or fault-current sharing authority. */
export function solveSplitAssistNetwork(
  loads: readonly SplitAssistDemand[],
  injection: readonly [readonly SignedResistiveSection[], readonly SignedResistiveSection[]],
  lineLimits: readonly [number, number],
  phaseV: number,
) {
  const sumR = (sections: readonly SignedResistiveSection[]) =>
    sum(sections.map(({ resistance_ohm }) => resistance_ohm));
  const longest = Math.max(
    0,
    ...loads.map(({ sections }) => sumR(sections)),
    ...injection.map(sumR),
  );
  const derivatives = sum(loads.map(({ watts, minimum_v }) => watts / minimum_v ** 2));
  // Each section sees the unassisted load-current variation plus at most
  // one correction per line. Limiting an individual line is nonexpansive.
  // A half-contractive upper bound excludes the low-voltage branch and fits
  // the existing binary64 iteration budget. It gives no rating allowance.
  const gain = 3 * longest * derivatives;
  if (
    !Number.isFinite(gain) ||
    gain >= 0.5 ||
    loads.some(({ minimum_v, maximum_v }) => minimum_v <= 0 || minimum_v > maximum_v)
  )
    return;
  const affectedLines = (pair: SplitAssistDemand['pair']) =>
    pair === 'l1_l2' ? ([0, 1] as const) : pair === 'l1_neutral' ? ([0] as const) : ([1] as const);
  let receiving = loads.map(({ sending_v }) => sending_v);
  for (let iteration = 0; iteration < iterations; iteration++) {
    const loadA = [0, 0];
    const chargerA = [0, 0];
    const current = new Map<string, number>();
    const add = (section: SignedResistiveSection, amps: number) =>
      current.set(section.id, (current.get(section.id) ?? 0) + section.direction * amps);
    const at = (start: number, sections: readonly SignedResistiveSection[]) =>
      start -
      sum(
        sections.map((part) => part.direction * (current.get(part.id) ?? 0) * part.resistance_ohm),
      );
    const demandA = loads.map(({ watts }, index) => watts / receiving[index]!);
    for (const [index, load] of loads.entries()) {
      const amps = demandA[index]!;
      const bucket = load.charger ? chargerA : loadA;
      for (const line of affectedLines(load.pair)) bucket[line] = bucket[line]! + amps;
      for (const part of load.sections) add(part, amps);
    }
    const bypass = lineLimits.map((limit, i) =>
      Math.min(loadA[i]!, Math.max(0, limit - chargerA[i]!)),
    );
    const supplement = bypass.map((amps, i) => loadA[i]! - amps);
    for (const [index, path] of injection.entries())
      for (const section of path) add(section, -supplement[index]!);
    const next = loads.map(({ sending_v, sections }) => at(sending_v, sections));
    if (next.some((value, i) => value < loads[i]!.minimum_v || value > loads[i]!.maximum_v)) return;
    if (next.every((v, i) => Math.abs(v - receiving[i]!) <= assistRoundoff(v))) {
      const output = injection.map((path) => at(phaseV, path));
      const external = bypass.map((amps, i) => amps + chargerA[i]!);
      const externalW = phaseV * sum(external);
      const inverterW = sum(supplement.map((amps, i) => amps * output[i]!));
      const bypassW = sum(bypass.map((amps, i) => amps * output[i]!));
      return {
        current,
        receiving: next,
        demandA,
        external,
        bypass,
        supplement,
        chargerA,
        loadA,
        output,
        externalW,
        bypassW,
        inverterW,
      };
    }
    receiving = next;
  }
}
