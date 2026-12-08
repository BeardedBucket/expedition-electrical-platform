import { addFaultBands, faultBand } from './dc-fault-network.js';
import type { AcFaultImpedance, AcFaultResponse } from './ac-fault-contracts.js';
import type { ComponentLibraryRange as Range } from './component-library.js';

export const zeroAcBand = { min: 0, max: 0 };

export function addAcFaultImpedance(parts: readonly AcFaultImpedance[]) {
  const resistance_ohm = parts.reduce(
    (sum, part) => addFaultBands(sum, part.resistance_ohm),
    zeroAcBand,
  );
  const reactance_ohm = parts.every((part) => faultBand(part.reactance_ohm, 0))
    ? parts.reduce((sum, part) => addFaultBands(sum, part.reactance_ohm!), zeroAcBand)
    : undefined;
  return { resistance_ohm, reactance_ohm };
}

/** The signed series impedance is bounded in the nonnegative R/X
 * quadrant. The voltage and impedance extrema enclose independent
 * conditions. The result is symmetrical prospective RMS current. */
export function solveAcSeriesFault(source: AcFaultResponse, external: AcFaultImpedance) {
  const response = source.response;
  const loop =
    response.kind === 'series_voltage_source'
      ? addAcFaultImpedance([response.internal, external])
      : external;
  if (response.kind === 'series_voltage_source' && !faultBand(response.internal.resistance_ohm, 0))
    return;
  const r = loop.resistance_ohm;
  const x = loop.reactance_ohm;
  if (!faultBand(r, 0) || !faultBand(x, 0)) return;
  const impedance_ohm = { min: Math.hypot(r.min, x.min), max: Math.hypot(r.max, x.max) };
  if (response.kind === 'current_limited_output') {
    const amps = response.prospective_a;
    if (!faultBand(amps, 0) || !faultBand(response.compliance_voltage_v, 0)) return;
    const terminal_voltage_v = {
      min: amps.min * impedance_ohm.min,
      max: amps.max * impedance_ohm.max,
    };
    const compliant =
      terminal_voltage_v.min >= response.compliance_voltage_v.min &&
      terminal_voltage_v.max <= response.compliance_voltage_v.max;
    return {
      ...loop,
      impedance_ohm,
      prospective_a: amps,
      terminal_voltage_v,
      power_factor:
        faultBand(response.power_factor, 0) && response.power_factor.max <= 1
          ? response.power_factor
          : undefined,
      applicable: compliant,
      x_over_r: undefined,
    };
  }
  if (!faultBand(source.voltage_v, 0) || source.voltage_v.min === 0 || impedance_ohm.min === 0)
    return;
  const pf = (r: number, x: number, zero: number) => (r || x ? r / Math.hypot(r, x) : zero);
  const power_factor = { min: pf(r.min, x.max, 0), max: pf(r.max, x.min, 1) };
  const prospective_a = {
    min: source.voltage_v.min / impedance_ohm.max,
    max: source.voltage_v.max / impedance_ohm.min,
  };
  if (!faultBand(prospective_a, 0)) return;
  return {
    ...loop,
    impedance_ohm,
    prospective_a,
    power_factor,
    applicable: true,
    x_over_r: r.min > 0 ? { min: x.min / r.max, max: x.max / r.min } : undefined,
    terminal_voltage_v: undefined,
  };
}

export const acFaultBandContains = (outer: Range, inner: Range) =>
  faultBand(outer, 0) && faultBand(inner, 0) && outer.min <= inner.min && outer.max >= inner.max;

export function acFaultBandUnion(a: Range, b: Range): Range {
  return { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
}
