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
  if (!atCap) return;
  const supplement = atCap.total > currentLimit + assistRoundoff(currentLimit);
  const availableChargerW = supplement
    ? 0
    : Math.min(chargerLimitW, Math.max(0, (currentLimit - atCap.total) * atCapV));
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
    const outputV = atCapV - currentLimit * bypassR;
    const service = serviceAt(outputV, 0);
    if (!service || service.total < currentLimit) return;
    return {
      inputV: atCapV,
      outputV,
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
