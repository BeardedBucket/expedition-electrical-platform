import type { ComponentLibraryRecord } from './component-library.js';
import type { InstalledBatteryBasis, InstalledPvVoltage } from './conditional-engineering.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';
import { functionalUseSupportsPath } from './functional-path-use.js';
import type { InstalledConnectionVerification } from './physical-connections.js';

export interface FittedSelectionEvidence {
  /** Require fitted checks on the exact product ports in this constructed graph. */
  readonly connection_requirement_basis?: 'bound-component-ports.v1';
  /** Exact installed binding IDs requiring a check even without a transferable witness. */
  readonly connection_requirements?: readonly string[];
  readonly connection_verifications?: readonly {
    readonly binding_id: string;
    readonly verification: InstalledConnectionVerification;
  }[];
  readonly pv_voltage_bases?: readonly {
    readonly edge_id: string;
    readonly basis: InstalledPvVoltage;
  }[];
  readonly battery_bases?: readonly {
    readonly bank_id: string;
    readonly basis: InstalledBatteryBasis;
  }[];
}

/** Preserve the exact selected owners, routes and catalog records. The adapter
 * attaches declared installation premises. Phase 3 owns their applicability
 * and authority, including conflicts with published terminal assignments. */
export function attachFittedSelectionEvidence(
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  evidence: FittedSelectionEvidence,
): WholeSystemEvaluationInput {
  const { architecture, requirements } = input;
  const topology = architecture.power_topology;
  const instance = (id: string) =>
    architecture.installation.component_instances?.find((i) => i.id === id);
  const projectAssumption = (id: string) =>
    input.assumptions.some((a) => a.id === id && a.origin === 'project' && a.statement.trim());
  const unique = <T>(rows: readonly T[] | undefined, id: (row: T) => string) => {
    const keys = (rows ?? []).map(id);
    if (new Set(keys).size !== keys.length) throw new TypeError('Duplicate fitted evidence owner.');
  };
  const connections = evidence.connection_verifications;
  const requiredConnections = new Set(evidence.connection_requirements);
  if (evidence.connection_requirement_basis === 'bound-component-ports.v1')
    for (const binding of topology.bindings)
      if (instance(binding.instance_id)) requiredConnections.add(binding.id);
  const voltages = evidence.pv_voltage_bases;
  const batteries = evidence.battery_bases;
  let functional = requirements.functional_engineering;
  unique(connections, (row) => row.binding_id);
  unique(evidence.connection_requirements, (id) => id);
  unique(voltages, (row) => row.edge_id);
  unique(batteries, (row) => row.bank_id);

  for (const id of requiredConnections)
    if (!topology.bindings.some((binding) => binding.id === id))
      throw new TypeError('Connection requirement needs an exact installed binding: ' + id);
  for (const row of connections ?? []) {
    const binding = topology.bindings.find((b) => b.id === row.binding_id);
    if (
      !binding ||
      binding.connection_verification ||
      !projectAssumption(row.verification.assumption_id)
    )
      throw new TypeError(
        'Fitted connection needs an exact binding and project assumption: ' + row.binding_id,
      );
  }
  for (const row of voltages ?? []) {
    const edge = topology.edges.find((e) => e.id === row.edge_id);
    const basis = row.basis;
    const record = catalog.find(
      (record) => record.id === instance(basis.instance_id)?.component_id,
    );
    if (
      edge?.kind !== 'power_path' ||
      edge.pv_voltage_basis ||
      edge.instance_id !== basis.instance_id ||
      edge.from !== basis.pv_binding_id ||
      edge.to !== basis.battery_binding_id ||
      !record ||
      !projectAssumption(basis.assumption_id)
    )
      throw new TypeError(
        'Fitted PV voltage needs the exact selected path, ports and project assumption: ' +
          row.edge_id,
      );

    // The named conditional path retains its published and replayed contract.
    // A typed controller can independently accept the same project witness.
    const rule = record.conditional_engineering;
    if (rule?.kind === 'pv_voltage' && rule.path_id === edge.power_path_id) continue;

    const from = topology.bindings.find((binding) => binding.id === edge.from);
    const to = topology.bindings.find((binding) => binding.id === edge.to);
    const path = record.power_paths?.find((candidate) => candidate.id === edge.power_path_id);
    const uses = functional?.uses.filter(
      (use) =>
        use.instance_id === edge.instance_id &&
        use.power_path_id === edge.power_path_id &&
        use.direction === 'forward' &&
        ['charge', 'charging', 'solar_charging'].includes(use.mode ?? '') &&
        functionalUseSupportsPath(use, record, edge.power_path_id),
    );
    const use = uses?.length === 1 ? uses[0] : undefined;
    const fn = record.engineering_profile?.functional_model?.functions.find(
      (candidate) => candidate.id === use?.function_id && candidate.kind === 'charge_controller',
    );
    const arrays = functional?.arrays?.filter((array) => array.controller_use_id === use?.id);
    const array = arrays?.length === 1 ? arrays[0] : undefined;
    if (
      !functional ||
      !array?.strings.length ||
      !use ||
      !fn ||
      !from ||
      !to ||
      from.instance_id !== edge.instance_id ||
      to.instance_id !== edge.instance_id ||
      path?.from_port !== from.port_id ||
      path.to_port !== to.port_id ||
      !record.capabilities?.some(
        (capability) =>
          capability.id === path.capability_id && capability.type === 'solar_energy_conversion',
      ) ||
      !topology.domains.some((domain) => domain.id === from.domain_id && domain.kind === 'pv_dc') ||
      !topology.domains.some((domain) => domain.id === to.domain_id && domain.kind === 'dc') ||
      !fn.interfaces.some(
        (port) =>
          port.port_id === from.port_id && port.domain === 'dc' && port.direction === 'input',
      ) ||
      !fn.interfaces.some(
        (port) =>
          port.port_id === to.port_id && port.domain === 'dc' && port.direction === 'output',
      ) ||
      array.strings.some((string) => string.terminal_id !== from.port_id)
    )
      throw new TypeError(
        'Fitted PV voltage needs one exact typed controller and array: ' + row.edge_id,
      );

    const mode =
      basis.regime === 'startup' ? 'start' : basis.regime === 'running' ? 'run' : undefined;
    const inputVoltage = basis.terminal_pv_v;
    const batteryVoltage = basis.terminal_battery_v;
    const differs = (declared: number | undefined, observed: number | undefined) =>
      declared !== undefined && observed !== undefined && declared !== observed;
    if (
      (mode && array.operating_mode && array.operating_mode !== mode) ||
      differs(array.operating_input_voltage_v, inputVoltage) ||
      differs(use.input_voltage_v, inputVoltage) ||
      differs(use.output_voltage_v, batteryVoltage)
    )
      throw new TypeError(
        'Fitted PV voltage conflicts with the functional operating point: ' + row.edge_id,
      );

    // Project observations describe one enabled, non-fault operating point. Do
    // not turn recovery, disabled output or a partial report into headroom input.
    if (
      mode &&
      basis.output_enabled === true &&
      basis.fault_present === false &&
      inputVoltage !== undefined &&
      batteryVoltage !== undefined
    )
      functional = {
        ...functional,
        uses: functional.uses.map((entry) =>
          entry === use
            ? { ...entry, input_voltage_v: inputVoltage, output_voltage_v: batteryVoltage }
            : entry,
        ),
        arrays: functional.arrays?.map((entry) =>
          entry === array ? { ...entry, operating_mode: mode } : entry,
        ),
      };
  }
  for (const row of batteries ?? []) {
    const bank = requirements.battery_banks.find((b) => b.id === row.bank_id);
    const basis = row.basis;
    if (
      !bank ||
      bank.fitted_basis ||
      bank.instance_id !== basis.instance_id ||
      basis.members.length !== bank.series_count * bank.parallel_count ||
      new Set(basis.members.map((member) => member.unit_id)).size !== basis.members.length ||
      basis.members.some(
        (member) => member.component_id !== instance(bank.instance_id)?.component_id,
      ) ||
      !projectAssumption(basis.assumption_id)
    )
      throw new TypeError(
        'Fitted battery basis needs the exact selected bank, members and project assumption: ' +
          row.bank_id,
      );
  }

  return {
    ...input,
    architecture: {
      ...architecture,
      power_topology: {
        ...topology,
        bindings: topology.bindings.map((binding) => {
          const row = connections?.find((entry) => entry.binding_id === binding.id);
          const required = requiredConnections.has(binding.id);
          return row || required
            ? {
                ...binding,
                ...(row ? { connection_verification: row.verification } : {}),
                ...(required ? { connection_verification_required: true as const } : {}),
              }
            : binding;
        }),
        edges: topology.edges.map((edge) => {
          const row = voltages?.find((entry) => entry.edge_id === edge.id);
          return edge.kind === 'power_path' && row
            ? { ...edge, pv_voltage_basis: row.basis }
            : edge;
        }),
      },
    },
    requirements: {
      ...requirements,
      ...(functional === requirements.functional_engineering
        ? {}
        : { functional_engineering: functional }),
      battery_banks: requirements.battery_banks.map((bank) => {
        const row = batteries?.find((entry) => entry.bank_id === bank.id);
        return row ? { ...bank, fitted_basis: row.basis } : bank;
      }),
    },
  };
}
