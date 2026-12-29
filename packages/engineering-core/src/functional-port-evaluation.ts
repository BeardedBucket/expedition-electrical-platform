import { functionalUseSupportsPath, functionalUsesForPath } from './functional-path-use.js';
import { includesValue } from './installed-system-context.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { EngineeringEvaluationContext } from './evaluation-authority.js';
import {
  scopedFunctionalCheckStatus,
  evaluateFunctionalEngineering,
} from './functional-engineering-evaluation.js';
import { type FunctionalEngineeringContext } from './engineering-functions.js';
import { statusOf } from './nominal-domain-semantics.js';

/** Re-evaluate the existing authoritative function consumer at the exact required
 * port/design point. This is deliberately not a second scalar rating registry:
 * qualification, source holds, modes, derating and arithmetic stay in that
 * consumer. A published port scalar still takes precedence at its usual layer.
 * Instance identity prevents using another copy's conditions or summing devices. */
export function evaluateFunctionalPortRequirement(
  context: FunctionalEngineeringContext | undefined,
  instances: readonly { id: string; component_id: string }[],
  catalog: readonly ComponentLibraryRecord[],
  instanceId: string,
  portId: string,
  quantity: 'voltage' | 'power' | 'frequency' | 'input_current',
  actual: number,
  evaluationContext?: EngineeringEvaluationContext,
  powerPathId?: string,
) {
  if (!context || context.version !== 'functional-engineering.v2') return undefined;
  const record = catalog.find(
    (r) => r.id === instances.find((i) => i.id === instanceId)?.component_id,
  );
  const selected =
    powerPathId && record ? functionalUsesForPath(context.uses, record, powerPathId) : context.uses;
  const matches = selected.flatMap((use) => {
    if (use.instance_id !== instanceId) return [];
    const fn = record?.engineering_profile?.functional_model?.functions.find(
      (f) => f.id === use.function_id,
    );
    const port = fn?.interfaces.find((i) => i.port_id === portId);
    // A controller's battery regulation envelope never transfers to its
    // separately reviewed load terminals. A rated load current cannot supply
    // this consumer's voltage, power or input-current requirements.
    if (fn?.kind === 'charge_controller' && (port?.role === 'load' || use.mode === 'load_output'))
      return [];
    const path = record?.power_paths?.find((p) => p.id === use.power_path_id);
    // For a new reviewed record, a shared function does not give every port
    // access to the selected path's ratings. In particular, the bidirectional
    // battery port is the DC input during inversion and the output in charge.
    const pathScoped = Boolean(record?.engineering_profile?.source_specification?.assertion_basis);
    if (
      pathScoped &&
      use.power_path_id &&
      (!record ||
        !path ||
        !functionalUseSupportsPath(use, record, path.id) ||
        (path.from_port !== portId && path.to_port !== portId))
    )
      return [];
    const active =
      use.power_path_id === undefined ||
      quantity !== 'power' ||
      (port?.role === 'battery'
        ? fn?.kind === 'charge_controller' || use.mode === 'charging'
        : port?.role === 'ac_output'
          ? ['inversion', 'inverting', 'bypass'].includes(use.mode ?? '')
          : true);
    return fn && port && active ? [{ use, fn, port, path: pathScoped ? path : undefined }] : [];
  });
  if (matches.length !== 1) return undefined;
  const { use, fn, port, path } = matches[0]!;
  const input = path
    ? path.from_port === portId
    : ['input', 'ac_input', 'supply'].includes(port.role);
  if (
    quantity === 'power' &&
    !['output', 'ac_output'].includes(port.role) &&
    !(port.role === 'battery' && (fn.kind === 'charge_controller' || use.mode === 'charging'))
  )
    return undefined;
  if (
    quantity === 'input_current' &&
    !(
      (fn.kind === 'inverter_charger' &&
        port.role === 'ac_input' &&
        ['charging', 'bypass'].includes(use.mode ?? '')) ||
      (['dc_converter', 'charge_controller'].includes(fn.kind) && port.role === 'input')
    )
  )
    return undefined;
  const patch =
    quantity === 'power'
      ? {
          output_power_w: actual,
          ...(use.mode === 'bypass' && use.output_voltage_v && use.power_factor
            ? { bypass_load_a: actual / (use.output_voltage_v * use.power_factor) }
            : {}),
          ...(use.output_voltage_v && use.current_a !== undefined
            ? {
                current_a:
                  port.domain === 'ac' && use.power_factor === undefined
                    ? undefined
                    : actual /
                      (use.output_voltage_v * (port.domain === 'ac' ? use.power_factor! : 1)),
              }
            : {}),
        }
      : quantity === 'frequency'
        ? { frequency_hz: actual }
        : quantity === 'input_current' && use.mode === 'charging'
          ? { charger_input_a: actual, bypass_load_a: 0 }
          : {};
  const result = evaluateFunctionalEngineering(
    { ...context, uses: context.uses.map((u) => (u.id === use.id ? { ...u, ...patch } : u)) },
    instances,
    catalog,
    evaluationContext,
  );
  // A battery bus sees the permissible battery terminal range. It does
  // not ask whether the regulator can be programmed to the nominal bus
  // voltage. Never transfer the envelope to PV input or optional loads.
  const batteryInterface =
    quantity === 'voltage' &&
    context.battery_interface_basis === 'battery-interface-voltage.v1' &&
    fn.kind === 'charge_controller' &&
    port.role === 'battery' &&
    port.domain === 'dc' &&
    use.mode === 'charging' &&
    !input &&
    (path || fn.interfaces.filter((i) => i.role === 'battery').length === 1) &&
    record?.engineering_profile?.source_specification?.assertion_basis &&
    (use.required_rating_checks?.includes('battery_terminal_voltage') ||
      record.engineering_profile.source_specification.facts.some(
        (f) => f.quantity === 'battery_operating_voltage_range',
      ));
  const suffix = batteryInterface
    ? 'battery_terminal_voltage'
    : quantity === 'input_current'
      ? fn.kind === 'inverter_charger'
        ? 'input_current'
        : 'dc_input_current'
      : quantity === 'power'
        ? fn.kind === 'inverter_charger' && use.mode === 'bypass'
          ? 'transfer_power'
          : fn.kind === 'inverter_charger' && use.mode === 'charging'
            ? 'charge_power'
            : 'real_power'
        : quantity === 'frequency'
          ? 'frequency'
          : fn.kind === 'battery'
            ? 'voltage'
            : fn.kind === 'disconnect'
              ? 'contact_voltage'
              : input
                ? 'input_voltage'
                : 'output_voltage';
  let check = result.checks.find((c) => c.id === use.id + '.' + suffix);
  if (!check) return undefined;
  if (quantity === 'input_current' && fn.kind !== 'inverter_charger') {
    const computed = (check.inputs as { actual?: number } | undefined)?.actual;
    // A diagnostic for another output/efficiency point cannot qualify this
    // requested terminal current. Only binary64 encoding tolerance is allowed.
    if (
      computed === undefined ||
      Math.abs(computed - actual) > Number.EPSILON * Math.max(1, computed, actual)
    )
      return undefined;
  }
  if (quantity === 'voltage') {
    // Nominal class compatibility is not a request to change the installed
    // operating setpoint (especially a coupled PV array). Use only the range
    // already qualified at that exact operating context, retaining its authority.
    const checked = check.inputs as
      { actual?: unknown; source?: unknown; source_comparisons?: unknown[] } | undefined;
    const source = checked?.source;
    const competing = checked?.source_comparisons;
    // A dispute has no portable voltage range. Keep the actual-point verdict
    // only for the exact point already evaluated by the source consumer.
    const consensus =
      checked?.actual === actual && check.truth !== 'UNKNOWN' ? check.truth === 'YES' : undefined;
    const matches = competing
      ? consensus
      : fn.kind === 'disconnect' && typeof source === 'number'
        ? actual <= source
        : includesValue(source, actual);
    check = {
      ...check,
      ...(batteryInterface
        ? {
            reason:
              'Compare nominal DC bus voltage only with the qualified battery terminal envelope. Charge regulation and actual terminal operation require separate evidence.',
          }
        : {}),
      truth: matches === undefined ? 'UNKNOWN' : matches ? 'YES' : 'NO',
      inputs: {
        actual,
        source: source ?? null,
        operating_context_retained: true,
        ...(competing ? { source_comparisons: competing } : {}),
      },
    };
  }
  return {
    check,
    status: statusOf([
      scopedFunctionalCheckStatus(check, result.version, evaluationContext),
      ...(quantity === 'power' &&
      context.rating_applicability &&
      'operating_modes' in fn &&
      fn.operating_modes?.length
        ? result.checks
            .filter(
              (row) => row.subject === use.id && row.id.startsWith(use.id + '.conditional_mode.'),
            )
            .map((row) => scopedFunctionalCheckStatus(row, result.version, evaluationContext))
        : []),
    ]),
    use_id: use.id,
    source_fact_ids: check.fact_ids,
  };
}
