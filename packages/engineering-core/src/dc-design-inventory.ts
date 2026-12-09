import { acInstallationInventory } from './ac-design-fitting.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { DcDesignInput } from './dc-system-design-contracts.js';
import { solarRequirements } from './dc-system-design-contracts.js';
import type { EngineeringPassport, PassportStatus } from './engineering-passport-contracts.js';
import type { ConductorLeg, FittedParallelFeeder, Termination } from './installed-circuit.js';

interface PhysicalCircuit {
  readonly id: string;
  readonly cable_id: string;
  readonly positive_conductor: ConductorLeg;
  readonly negative_conductor?: ConductorLeg;
  readonly fault_return_wire_edge_id?: string;
  readonly parallel_feeder?: FittedParallelFeeder;
  readonly positive_terminations: readonly Termination[];
  readonly negative_terminations: readonly Termination[];
  readonly directions: readonly { readonly wire_edge_id: string }[];
}

export function fittedDesignInventory(
  input: DcDesignInput,
  passport: EngineeringPassport,
  physicalDigest: string,
  circuits: readonly PhysicalCircuit[],
  fixedRoleIds: readonly string[],
  fitStatus: PassportStatus,
) {
  const { installation, power_topology: topology } = passport.input.architecture;
  const records = new Map(
    passport.component_bindings.map(({ component_id, record }) => [component_id, record]),
  );
  const bank = topology.storage_assembly;
  const bankAlias =
    bank && topology.bindings.find(({ id }) => id === bank.bank_binding_id)?.instance_id;
  const arrays = topology.pv_arrays ?? (topology.pv_array ? [topology.pv_array] : []);
  const retained = new Set(fixedRoleIds);
  for (const group of input.distribution_groups ?? [])
    if (group.fixed_panel_id) retained.add('anchor.domain.distribution.secondary.' + group.id);
  for (const source of [input.source, ...(input.additional_sources ?? [])]) {
    if (source?.component_id) retained.add('external.' + source.id);
  }
  if (bank && retained.has('storage'))
    for (const string of bank.strings)
      for (const member of string.members) retained.add(member.instance_id);
  for (const requirement of solarRequirements(input)) {
    const controllerId = 'charging.' + requirement.id;
    const array = arrays.find(
      ({ controller_instance_id }) => controller_instance_id === controllerId,
    );
    if (!requirement.existing?.controller) retained.delete(controllerId);
    if (array && requirement.existing?.modules)
      for (const string of array.strings)
        for (const member of string.module_instance_ids) retained.add(member);
  }
  if (topology.ac_system && input.ac)
    for (const role of acInstallationInventory(input.ac, topology.ac_system.arrangement).roles)
      if (input.ac.fixed_equipment?.[role.kind]) retained.add(role.id);

  const parts = (installation.component_instances ?? []).flatMap((instance) => {
    // The binding for a compound bank is an evaluator alias. Only the
    // individually fitted members and rail are purchasing quantities.
    if (instance.id === bankAlias) return [];
    const record = records.get(instance.component_id);
    const mass =
      record && hasCurrentCanonicalVerification(record) ? (record.weight_kg ?? null) : null;
    const prices = input.recommendation_context.prices.filter(
      ({ component_id }) => component_id === instance.component_id,
    );
    return [
      {
        instance_id: instance.id,
        component_id: instance.component_id,
        quantity: instance.quantity ?? 1,
        acquisition: retained.has(instance.id) ? ('retained' as const) : ('new' as const),
        role: record?.product_role ?? instance.role ?? null,
        unit_weight_kg: mass,
        unit_price_observations: prices,
      },
    ];
  });
  const unresolved = new Set<string>();
  const accessoryRequirements = parts.flatMap((part) => {
    const record = records.get(part.component_id);
    if (!record) return [];
    const exactHolders = (topology.installed_circuits ?? []).flatMap((circuit) => {
      const protective = topology.edges.find(({ id }) => id === circuit.protective_edge_id);
      return protective?.kind === 'conductive' &&
        protective.instance_id === part.instance_id &&
        circuit.holder
        ? [circuit.holder.instance_id]
        : [];
    });
    return (record.required_accessories ?? []).map((requirement, index) => {
      const productId = typeof requirement === 'string' ? requirement : requirement.id;
      const holder =
        productId &&
        parts.find(
          (row) => row.component_id === productId && exactHolders.includes(row.instance_id),
        );
      if (!holder) unresolved.add('accessory:' + part.instance_id + ':' + index);
      return {
        requesting_instance_id: part.instance_id,
        requirement,
        supplied_instance_id: holder ? holder.instance_id : null,
      };
    });
  });
  const current =
    input.schema_version === 'dc-system-design.v11' ||
    input.schema_version === 'dc-system-design.v12' ||
    input.schema_version === 'dc-system-design.v13' ||
    input.schema_version === 'dc-system-design.v14' ||
    input.schema_version === 'dc-system-design.v15' ||
    input.schema_version === 'dc-system-design.v16' ||
    input.schema_version === 'dc-system-design.v17' ||
    input.schema_version === 'dc-system-design.v18' ||
    input.schema_version === 'dc-system-design.v19' ||
    input.schema_version === 'dc-system-design.v20' ||
    input.schema_version === 'dc-system-design.v21';
  const fuseHolderRequirements = current
    ? (topology.installed_circuits ?? []).flatMap((circuit) => {
        const edge = topology.edges.find(({ id }) => id === circuit.protective_edge_id);
        if (edge?.kind !== 'conductive') return [];
        const owner = parts.find(({ instance_id }) => instance_id === edge.instance_id);
        if (!owner || records.get(owner.component_id)?.circuit_protection?.kind !== 'fuse')
          return [];
        const status =
          passport.decisions.find(({ id }) => id === 'circuit:' + edge.id + ':holder')?.status ??
          'unresolved';
        if (status !== 'satisfied') unresolved.add('fuse-holder:' + edge.id);
        return [
          {
            protective_edge_id: edge.id,
            requesting_instance_id: owner.instance_id,
            holder_instance_id: circuit.holder?.instance_id ?? null,
            electrical_status: status,
          },
        ];
      })
    : [];
  const conductors = new Map<
    string,
    {
      conductor_id: string;
      circuit_id: string;
      logical_edge_ids: readonly string[];
      cable_id: string;
      quantity: 1;
      classification: 'field_conductor' | 'included_in_cable_assembly';
      assembly_instance_id: string | null;
      conductor_function: Termination['conductor'] | 'ac_line_2';
      endpoints: readonly Termination[];
      leg: ConductorLeg;
    }
  >();
  const add = (
    id: string,
    circuit: string,
    cable: string,
    kind: Termination['conductor'] | 'ac_line_2',
    endpoints: readonly Termination[],
    leg: ConductorLeg | undefined,
    edges: readonly string[],
    assembly: string | null = null,
  ) => {
    if (!leg || endpoints.length !== 2) unresolved.add('conductor-endpoints:' + id);
    if (!leg || conductors.has(id)) {
      if (conductors.has(id)) unresolved.add('duplicate-conductor:' + id);
      return;
    }
    // Legacy parallel_count carries no per-leg identity. Keep its unresolved
    // requirement instead of creating multiple physical purchasing lines.
    if ((leg.parallel_count ?? 1) !== 1) {
      unresolved.add('individual-conductor-identities:' + id);
      return;
    }
    conductors.set(id, {
      conductor_id: id,
      circuit_id: circuit,
      logical_edge_ids: edges,
      cable_id: cable,
      quantity: 1,
      classification: assembly ? 'included_in_cable_assembly' : 'field_conductor',
      assembly_instance_id: assembly,
      conductor_function: kind,
      endpoints,
      leg,
    });
  };
  for (const circuit of circuits) {
    const edges = circuit.directions.map(({ wire_edge_id }) => wire_edge_id);
    add(
      circuit.id + ':positive',
      circuit.id,
      circuit.cable_id,
      'positive',
      circuit.positive_terminations,
      circuit.positive_conductor,
      edges,
    );
    if (!circuit.fault_return_wire_edge_id)
      add(
        circuit.id + ':negative',
        circuit.id,
        circuit.cable_id,
        'negative',
        circuit.negative_terminations,
        circuit.negative_conductor,
        edges,
      );
    for (const extra of circuit.parallel_feeder?.additional_legs ?? [])
      add(
        extra.id,
        circuit.id,
        circuit.cable_id,
        extra.conductor,
        extra.terminations,
        extra.leg,
        edges,
      );
  }
  for (const string of bank?.strings ?? [])
    for (const wire of string.wires)
      add(
        wire.id,
        string.id,
        wire.cable_id,
        wire.from.conductor,
        [wire.from, wire.to],
        wire.leg,
        [],
      );
  for (const array of arrays)
    for (const string of array.strings)
      for (const wire of string.wires)
        add(
          wire.id,
          string.id,
          wire.cable_id,
          wire.from.conductor,
          [wire.from, wire.to],
          wire.leg,
          [],
          wire.connector_assembly?.instance_id,
        );
  for (const lead of topology.ac_system?.leads ?? [])
    add(
      lead.id,
      lead.id.slice(0, lead.id.lastIndexOf('.')),
      lead.cable_id,
      lead.conductor,
      [lead.from, lead.to],
      lead.leg,
      [],
    );

  if (fitStatus !== 'satisfied') unresolved.add('open-physical-fit');
  return {
    version: current
      ? ('fitted-equipment-inventory.v2' as const)
      : ('fitted-equipment-inventory.v1' as const),
    physical_configuration_digest: physicalDigest,
    completeness: unresolved.size ? ('unresolved' as const) : ('fitted_scope_complete' as const),
    equipment: parts,
    fitted_switch_settings: topology.edges.flatMap((edge) =>
      edge.kind === 'conductive' && edge.switching_configuration_id
        ? [
            {
              instance_id: edge.instance_id,
              relationship_id: edge.relationship_id,
              configuration_id: edge.switching_configuration_id,
            },
          ]
        : [],
    ),
    accessory_requirements: accessoryRequirements,
    ...(current ? { electrical_fuse_holder_requirements: fuseHolderRequirements } : {}),
    storage_strings:
      bank?.strings.map(({ id, members }) => ({
        id,
        member_instance_ids: members.map(({ instance_id }) => instance_id),
      })) ?? [],
    conductors: [...conductors.values()],
    unresolved_requirements: [...unresolved],
  };
}
