import type { ComponentLibraryRecord } from './component-library.js';
import type { InstalledBatteryBasis, InstalledPvVoltage } from './conditional-engineering.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';
import type { InstalledConnectionVerification } from './physical-connections.js';

export interface FittedSelectionEvidence {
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
  const voltages = evidence.pv_voltage_bases;
  const batteries = evidence.battery_bases;
  unique(connections, (row) => row.binding_id);
  unique(voltages, (row) => row.edge_id);
  unique(batteries, (row) => row.bank_id);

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
    const rule = catalog.find(
      (record) => record.id === instance(basis.instance_id)?.component_id,
    )?.conditional_engineering;
    if (
      edge?.kind !== 'power_path' ||
      edge.pv_voltage_basis ||
      edge.instance_id !== basis.instance_id ||
      edge.from !== basis.pv_binding_id ||
      edge.to !== basis.battery_binding_id ||
      rule?.kind !== 'pv_voltage' ||
      rule.path_id !== edge.power_path_id ||
      !projectAssumption(basis.assumption_id)
    )
      throw new TypeError(
        'Fitted PV voltage needs the exact selected path, ports and project assumption: ' +
          row.edge_id,
      );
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
          return row ? { ...binding, connection_verification: row.verification } : binding;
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
      battery_banks: requirements.battery_banks.map((bank) => {
        const row = batteries?.find((entry) => entry.bank_id === bank.id);
        return row ? { ...bank, fitted_basis: row.basis } : bank;
      }),
    },
  };
}
