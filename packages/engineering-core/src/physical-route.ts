import type { ConductorLeg } from './installed-circuit.js';
import type { DcDesignInput } from './dc-system-design-contracts.js';
import type { ProposedConductorRoute } from './practical-installation-contracts.js';

export function applyPhysicalRoute(
  leg: ConductorLeg,
  route: ProposedConductorRoute | undefined,
): ConductorLeg {
  if (!route || route.length.kind === 'unestablished') return leg;
  const thermal = leg.thermal;
  const correction = thermal?.ampacity_correction;
  const changed =
    thermal &&
    ((route.routing !== undefined && route.routing !== thermal.routing) ||
      (route.bundle_size !== undefined && route.bundle_size !== thermal.bundle_size) ||
      (route.ambient_c !== undefined && route.ambient_c !== thermal.ambient_c) ||
      route.environment !== undefined ||
      route.current_carrying_count !== undefined);
  // A legacy base rating cannot transfer to newly described conditions.
  // E8's publication match remains the only source of correction credit.
  const { thermal: _previous, ...stock } = leg;
  return {
    ...stock,
    length_m: route.length.one_way_m,
    ...(route.conductor_temperature_c === undefined
      ? {}
      : { conductor_temperature_c: route.conductor_temperature_c }),
    ...(!thermal || (changed && !correction)
      ? {}
      : {
          thermal: {
            ...thermal,
            ambient_c: route.ambient_c ?? thermal.ambient_c,
            routing: route.routing ?? thermal.routing,
            bundle_size: route.bundle_size ?? thermal.bundle_size,
            ...(correction
              ? {
                  ampacity_correction: {
                    ...correction,
                    installed: {
                      ...correction.installed,
                      environment: route.environment ?? correction.installed.environment,
                      current_carrying_conductors:
                        route.current_carrying_count ??
                        correction.installed.current_carrying_conductors,
                    },
                  },
                }
              : {}),
          },
        }),
  };
}

export function declaredPhysicalRoute(
  input: DcDesignInput,
  id: string,
): ProposedConductorRoute | undefined {
  const row = input.active_installation?.routes.find(({ conductor_id }) => conductor_id === id);
  return row &&
    input.assumptions.some(
      (a) => a.id === row.assumption_id && a.origin === 'project' && !!a.statement.trim(),
    )
    ? row
    : undefined;
}
