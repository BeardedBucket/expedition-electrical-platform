import { circuitLegResistance, circuitTerminationChecks } from './installed-circuit.js';
import type { DcDesignInput } from './dc-system-design-contracts.js';
import type { EngineeringPassport } from './engineering-passport-contracts.js';

interface DesignWireDuty {
  readonly wire: { readonly id: string };
  readonly physical_id: string;
  readonly design_current_a: number;
  readonly voltage_v: number;
}

/** Only an advisory curve. A slope is for the named conductor's one-way path.
 * No return length, fault capacity or sharing credit is inferred. */
export function conductorSizingAdvisories(
  input: DcDesignInput,
  passport: EngineeringPassport,
  duties: readonly DesignWireDuty[],
) {
  const receipt = passport.practical_installation;
  if (!receipt) return [];
  const { topology, assumptions } = {
    topology: passport.input.architecture.power_topology,
    assumptions: passport.input.assumptions,
  };
  const project = (id: string) =>
    assumptions.some((row) => row.id === id && row.origin === 'project' && !!row.statement.trim());
  return receipt.conductors.flatMap((conductor) => {
    if (
      conductor.route &&
      conductor.route.length.kind !== 'unestablished' &&
      project(conductor.route.assumption_id)
    )
      return [];
    if (conductor.factory_assembly_id) return [];
    const matches = duties.filter(({ physical_id }) => physical_id === conductor.owner_id);
    const dc = matches.length > 0;
    const ac = topology.ac_system?.leads.find(({ id }) => id === conductor.id);
    const acDecision = ac && passport.decisions.find(({ id }) => id.endsWith(':wire.' + ac.id));
    const acCurrent = (acDecision?.inputs as { continuous_a?: number } | undefined)?.continuous_a;
    const current_a = dc
      ? Math.max(...matches.map(({ design_current_a }) => design_current_a))
      : (acCurrent ?? null);
    const voltage_v = dc
      ? matches[0]!.voltage_v
      : ac
        ? (topology.ac_system?.requirements.split_phase?.line_to_line_v ??
          topology.ac_system?.requirements.voltage_v ??
          null)
        : null;
    const circuit = topology.installed_circuits?.find(({ runs }) =>
      runs.some(({ wire_edge_id }) => conductor.edge_ids.includes(wire_edge_id)),
    );
    const budget_v = dc
      ? (circuit?.maximum_drop_v ?? input.installation.maximum_drop_v)
      : ac
        ? (topology.ac_system?.requirements.installation.maximum_drop_v ?? null)
        : null;
    const ambient = dc
      ? input.installation.ambient_c
      : topology.ac_system?.requirements.installation.ambient_c;
    const scope = voltage_v && current_a !== null && current_a > 0;
    const stock = input.cables.filter(
      ({ assembly_component_id }) => assembly_component_id === undefined,
    );
    const candidates = scope
      ? stock.flatMap(({ id, cable }) => {
          const impedance = dc
            ? circuitLegResistance({ ...cable, length_m: 1 }, project)
            : cable.ac_impedance_ohm_per_m;
          const temperature = cable.conductor_temperature_c;
          if (!impedance || temperature === undefined) return [];
          const statuses = conductor.endpoints.flatMap((end) => {
            const {
              conductor_function: _physicalFunction,
              fault_withstand: _fault,
              ...checks
            } = circuitTerminationChecks(
              { ...cable, length_m: 1 },
              end,
              end.published_terminal_rating ?? undefined,
              voltage_v,
              dc ? 'dc' : 'ac',
              ambient,
              undefined,
              current_a,
            );
            return Object.values(checks);
          });
          if (statuses.includes('blocked')) return [];
          const drop_v_per_m = current_a * impedance;
          return [
            {
              cable_id: id,
              area_mm2: cable.area_mm2,
              material: cable.material,
              conductor_temperature_c: temperature,
              relationship: dc ? ('dc_resistance' as const) : ('ac_impedance' as const),
              ohm_per_m: impedance,
              drop_v_per_m,
              // The whole-circuit budget is an upper bound for this one conductor.
              // Other conductors and connection losses consume the same budget.
              upper_one_way_distance_m_before_other_drop:
                budget_v === null ? null : budget_v / drop_v_per_m,
              terminal_constraints:
                conductor.endpoints.length === 2 &&
                statuses.every((status) => status === 'satisfied')
                  ? ('supported' as const)
                  : ('unresolved' as const),
            },
          ];
        })
      : [];
    return [
      {
        conductor_id: conductor.id,
        owner_id: conductor.owner_id,
        status: 'advisory_only' as const,
        scope: 'one_way_single_physical_conductor' as const,
        current_a,
        voltage_v,
        circuit_drop_budget_v: budget_v,
        candidates,
        related_fitted_conductor_ids: receipt.conductors
          .filter((peer) => peer.owner_id === conductor.owner_id && peer.id !== conductor.id)
          .map(({ id }) => id),
        assumption:
          'Voltage drop for this conductor is the stated current times resistance or impedance per metre times its one-way distance. Other conductors and contacts have independent voltage-drop obligations.',
      },
    ];
  });
}
