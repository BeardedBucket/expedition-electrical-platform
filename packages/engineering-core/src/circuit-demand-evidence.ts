import type { ComponentLibraryRecord } from './component-library.js';
import type { InstalledSystemContext } from './installed-system-context.js';

/** Source-owned description of physically enforced states. Each state is an
 * exhaustive list of energized outputs for this control's service boundary. */
export interface OperatingExclusionControl {
  readonly id: string;
  readonly kind: 'manufacturer_modes' | 'interlock' | 'load_control';
  readonly source_ref_ids: readonly string[];
  readonly states: readonly { readonly id: string; readonly enabled_outputs: readonly string[] }[];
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
    for (const port of control.states.flatMap((s) => s.enabled_outputs))
      if (!record.ports?.some((p) => p.id === port && p.direction !== 'input'))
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
