import type { ComponentLibraryRecord } from './component-library.js';
import type { InstalledSystemContext } from './installed-system-context.js';

/** Source-owned description of physically enforced states. Each state is an
 * exhaustive list of energized outputs for this control's service boundary. */
export interface OperatingExclusionControl {
  readonly id: string;
  readonly kind: 'manufacturer_modes' | 'interlock' | 'load_control';
  readonly source_ref_ids: readonly string[];
  readonly states: readonly { readonly id: string; readonly enabled_outputs: readonly string[] }[];
  /** Published captive-key assembly compatibility. The named outputs are
   * mechanical actuators and cannot carry electrical or fault current. */
  readonly captive_key?: {
    readonly couplings: readonly {
      readonly output_id: string;
      readonly component_id: string;
      readonly relationship_id: string;
    }[];
  };
}

export interface FeederInterlockLink {
  readonly output_id: string;
  readonly demand_id: string;
}

export interface InstalledFeederInterlock {
  readonly controller_instance_id: string;
  readonly control_id: string;
  readonly assumption_id: string;
  readonly couplings: readonly (FeederInterlockLink & { readonly protective_edge_id: string })[];
}

/** Every powered output of the rated assembly must have an exact configured
 * load. Uncontrolled loads remain coincident in every permitted state. */
export function captiveKeyStates(
  control: OperatingExclusionControl | undefined,
  demandIds: readonly string[],
  links: readonly FeederInterlockLink[],
) {
  if (!control?.captive_key || control.kind !== 'interlock') return;
  const outputs = new Set(control.captive_key.couplings.map(({ output_id }) => output_id));
  const linked = new Map(links.map(({ output_id, demand_id }) => [output_id, demand_id]));
  const uniqueDemands = new Set(linked.values());
  if (
    outputs.size < 2 ||
    links.length !== outputs.size ||
    linked.size !== links.length ||
    uniqueDemands.size !== links.length ||
    !links.every(
      ({ output_id, demand_id }) =>
        outputs.has(output_id) &&
        demandIds.includes(demand_id) &&
        control.states.some(({ enabled_outputs }) => enabled_outputs.includes(output_id)),
    )
  )
    return;
  const uncontrolled = demandIds.filter((id) => !uniqueDemands.has(id));
  return control.states.map(({ id, enabled_outputs }) => ({
    id,
    demandIds: [...uncontrolled, ...enabled_outputs.map((output) => linked.get(output)!)],
  }));
}

export function installedCaptiveKeyStates(
  context: InstalledSystemContext,
  witness: InstalledFeederInterlock,
  demandIds: readonly string[],
  feederCut: string,
  evidence: string[],
) {
  if (
    !projectWitness(context, witness.assumption_id) ||
    !context.instances.has(witness.controller_instance_id)
  )
    return;
  const record = context.componentFor(witness.controller_instance_id);
  const control = context.consume(
    record,
    'operating_exclusion_controls.' + witness.control_id,
    record.operating_exclusion_controls?.find(({ id }) => id === witness.control_id),
    evidence,
  );
  const states = captiveKeyStates(control, demandIds, witness.couplings);
  if (
    !states ||
    new Set(witness.couplings.map(({ protective_edge_id }) => protective_edge_id)).size !==
      witness.couplings.length
  )
    return;
  for (const link of witness.couplings) {
    const edge = context.edges.get(link.protective_edge_id);
    const route = context.request.requirements.supplies.find(({ to }) => to === link.demand_id);
    const protect = context.topology.installed_circuits?.find(
      (row) => row.protective_edge_id === link.protective_edge_id && row.supply_id === route?.id,
    );
    if (
      !route ||
      !protect ||
      edge?.kind !== 'conductive' ||
      route.edge_ids.indexOf(feederCut) < 0 ||
      route.edge_ids.indexOf(edge.id) <= route.edge_ids.indexOf(feederCut) ||
      !control!.captive_key!.couplings.some(
        (row) =>
          row.output_id === link.output_id &&
          row.component_id === context.componentFor(edge.instance_id).id &&
          row.relationship_id === edge.relationship_id,
      )
    )
      return;
  }
  return { states, component_id: record.id, source_ref_ids: control!.source_ref_ids };
}

export interface InstalledNoncoincidence {
  readonly controller_instance_id: string;
  readonly control_id: string;
  readonly assumption_id: string;
  readonly states: readonly { readonly case_id: string; readonly state_id: string }[];
  readonly connections: readonly {
    readonly controller_binding_id: string;
    readonly load_binding_id: string;
    readonly wire_edge_ids: readonly string[];
  }[];
}

export function exclusionControlErrors(record: ComponentLibraryRecord): string[] {
  const controls = record.operating_exclusion_controls ?? [];
  const errors: string[] = [];
  if (new Set(controls.map((c) => c.id)).size !== controls.length)
    errors.push('Duplicate operating exclusion control identity');
  for (const control of controls) {
    if (!control.source_ref_ids.every((id) => record.source_refs?.some((ref) => ref.id === id)))
      errors.push(
        `Operating exclusion control ${control.id} needs exact canonical source ownership`,
      );
    if (new Set(control.states.map((s) => s.id)).size !== control.states.length)
      errors.push(`Operating exclusion control ${control.id} has duplicate states`);
    if (
      control.captive_key &&
      (control.kind !== 'interlock' ||
        new Set(
          control.captive_key.couplings.map((row) =>
            JSON.stringify([row.output_id, row.component_id, row.relationship_id]),
          ),
        ).size !== control.captive_key.couplings.length)
    )
      errors.push(
        `Operating exclusion control ${control.id} has invalid mechanical coupling authority`,
      );
    for (const port of control.states.flatMap((s) => s.enabled_outputs))
      if (
        control.captive_key
          ? !control.captive_key.couplings.some(({ output_id }) => output_id === port)
          : !record.ports?.some((p) => p.id === port && p.direction !== 'input')
      )
        errors.push(
          `Operating exclusion control ${control.id} references an unknown controlled output ${port}`,
        );
  }
  return errors;
}

export const projectWitness = (context: InstalledSystemContext, id: string): boolean => {
  const assumption = context.assumptions.get(id);
  return assumption?.origin === 'project' && !!assumption.statement.trim();
};

export function verifyNoncoincidence(
  context: InstalledSystemContext,
  witness: InstalledNoncoincidence | undefined,
  cases: readonly {
    readonly id: string;
    readonly loads: readonly { readonly binding_id: string }[];
  }[],
  downstreamBindings: ReadonlySet<string>,
  evidence: string[],
) {
  if (cases.length === 1) return { kind: 'one_coincident_case' as const };
  if (
    !witness ||
    !projectWitness(context, witness.assumption_id) ||
    !context.instances.has(witness.controller_instance_id)
  )
    return undefined;
  const record = context.componentFor(witness.controller_instance_id);
  const control = context.consume(
    record,
    `operating_exclusion_controls.${witness.control_id}`,
    record.operating_exclusion_controls?.find((c) => c.id === witness.control_id),
    evidence,
  );
  if (
    !control ||
    control.captive_key ||
    witness.states.length !== cases.length ||
    new Set(witness.states.map((s) => s.case_id)).size !== cases.length ||
    new Set(witness.states.map((s) => s.state_id)).size !== cases.length
  )
    return undefined;
  const allLoads = new Set(cases.flatMap((c) => c.loads.map((l) => l.binding_id)));
  const activePorts = new Map<string, string>();
  for (const connection of witness.connections) {
    const controller = context.bindings.get(connection.controller_binding_id);
    const load = context.bindings.get(connection.load_binding_id);
    if (
      !controller ||
      controller.instance_id !== witness.controller_instance_id ||
      !load ||
      !allLoads.has(load.id) ||
      activePorts.has(load.id) ||
      !downstreamBindings.has(controller.id) ||
      !downstreamBindings.has(load.id)
    )
      return undefined;
    if (!control.states.some((s) => s.enabled_outputs.includes(controller.port_id)))
      return undefined;
    let endpoint = controller.id;
    for (const edgeId of connection.wire_edge_ids) {
      const edge = context.edges.get(edgeId);
      if (edge?.kind !== 'wire' || edge.from !== endpoint || !downstreamBindings.has(edge.to))
        return undefined;
      endpoint = edge.to;
    }
    if (endpoint !== load.id) return undefined;
    activePorts.set(load.id, controller.port_id);
  }
  if (activePorts.size !== allLoads.size) return undefined;
  // Every reachable energized state must have a case. The omitted states may
  // only be those with no active load anywhere in this circuit.
  const enabled = (state: OperatingExclusionControl['states'][number]) =>
    [...activePorts].filter(([, port]) => state.enabled_outputs.includes(port)).map(([id]) => id);
  if (
    control.states.some(
      (s) => enabled(s).length && !witness.states.some((w) => w.state_id === s.id),
    )
  )
    return undefined;
  for (const c of cases) {
    const state = control.states.find(
      (s) => s.id === witness.states.find((w) => w.case_id === c.id)?.state_id,
    );
    const members = state && enabled(state);
    if (
      !members ||
      members.length !== c.loads.length ||
      !c.loads.every((l) => members.includes(l.binding_id))
    )
      return undefined;
  }
  return {
    kind: control.kind,
    control_id: control.id,
    controller_instance_id: witness.controller_instance_id,
    component_id: record.id,
    source_ref_ids: control.source_ref_ids,
    installed_assumption_id: witness.assumption_id,
    states: witness.states,
    connections: witness.connections,
  };
}
