import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { projectWitness } from './circuit-demand-evidence.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { ConductorLeg, Termination } from './installed-circuit.js';
import { circuitLegResistance } from './installed-circuit.js';
import { solveFittedDcRadial } from './fitted-operating-losses.js';
import { statusOf } from './nominal-domain-semantics.js';
import { checkFittedOperatingInventory } from './installed-fitted-operating-inventory.js';
import { currentFittedOperatingModel } from './fitted-operating-model.js';
import { overlappingFittedReturns } from './fitted-return-ownership.js';
import type { PassportStatus } from './engineering-passport-contracts.js';

export function verifyInstalledFittedOperation(
  context: InstalledSystemContext,
  finding: (issue: string) => void,
  protectiveDuty?: ReadonlyMap<
    string,
    {
      readonly continuous_limit_a: number | null;
      readonly fitted_design_limit_a: number;
    }
  >,
  recordProtectionDuty?: (row: {
    protective_edge_id: string;
    current_a: number;
    continuous_limit_a: number | null;
    fitted_design_limit_a: number;
    status: 'satisfied' | 'unresolved' | 'blocked';
  }) => void,
) {
  const { topology } = context;
  const dispatch = topology.dc_dispatch;
  const fit = dispatch?.fitted_operating;
  const reject = (subject: string, status: 'blocked' | 'unresolved') => {
    if (dispatch?.version === 'installed-dc-dispatch.v5') finding(subject);
    return status;
  };
  if (
    fit?.basis?.operating_model === currentFittedOperatingModel &&
    overlappingFittedReturns(topology).size > 0
  )
    return reject('overlapping fitted return runs lack exact current ownership', 'unresolved');
  const physicalEndpoints = new Map([
    ...(topology.source_protection?.physical_endpoints ?? []).map(
      ({ endpoint_id, binding_id }) => [endpoint_id, binding_id] as const,
    ),
    ...(topology.source_protection?.external_source_bindings ?? []).map(
      ({ domain_id, binding_id }) => [domain_id, binding_id] as const,
    ),
    ...(topology.storage_assembly
      ? [
          [
            topology.storage_assembly.bank_binding_id,
            topology.storage_assembly.rail_binding_id,
          ] as const,
        ]
      : []),
  ]);
  if (!fit || !projectWitness(context, fit.assumption_id) || !fit.domains?.length || !fit.basis)
    return 'unresolved';
  if (
    dispatch.version === 'installed-dc-dispatch.v5' &&
    fit.assumption_id !== fit.basis.assumption_id
  )
    return reject('fitted measurement premises disagree', 'blocked');
  const run = new Map(
    [
      ...(topology.fitted_conductors ?? []),
      ...(topology.installed_circuits ?? []).flatMap(({ runs }) => runs),
    ].map((entry) => [entry.wire_edge_id, entry]),
  );
  const known = new Set<string>();
  const knownRuns = new Set<string>();
  const storage = fit.domains.filter(({ root }) => root.id === 'storage.dc');
  if (storage.length !== 1) return 'blocked';
  const matchesLeg = (
    entry: { conductor_ohm: number; contact_ohm: number; maximum_current_a: number },
    leg: ConductorLeg,
    terms: readonly Termination[] | undefined,
  ): PassportStatus => {
    const r = circuitLegResistance(leg, (id) => projectWitness(context, id));
    if (
      r === undefined ||
      !leg.thermal ||
      !projectWitness(context, leg.thermal.assumption_id) ||
      terms?.length !== 2 ||
      terms.some((term) => term.mating_verified !== true)
    )
      return 'blocked';
    const contacts = terms.map((term) =>
      fit.basis!.field_contacts.filter(
        (row) => row.mating_family === term.mating_family && row.material === leg.material,
      ),
    );
    const terminalLimits =
      dispatch.version === 'installed-dc-dispatch.v5'
        ? terms.map((term) => {
            const binding = context.bindings.get(
              physicalEndpoints.get(term.endpoint_id) ?? term.endpoint_id,
            );
            const instance = binding?.instance_id ?? term.endpoint_id;
            const record = context.instances.has(instance)
              ? context.componentFor(instance)
              : undefined;
            const point = record?.connection_points?.find(({ id }) => id === term.point_id);
            if (!record || !point) return;
            if (!context.currentTerminalRatings)
              return hasCurrentCanonicalVerification(record)
                ? point.termination_rating?.continuous_a
                : undefined;
            return context.qualifyTerminal(
              record,
              `connection_points.${point.id}.termination_rating`,
              point.termination_rating,
              leg.thermal!.ambient_c,
            )?.rating.continuous_a;
          })
        : [];
    const ampacity = correctedConductorAmpacity(leg, (id) => projectWitness(context, id));
    if (
      ampacity === undefined ||
      entry.maximum_current_a > ampacity ||
      terminalLimits.some((limit) => limit !== undefined && entry.maximum_current_a > limit) ||
      contacts.some((rows) => rows.length !== 1) ||
      r !== entry.conductor_ohm ||
      contacts.reduce((sum, rows) => sum + rows[0]!.resistance_ohm, 0) !== entry.contact_ohm
    )
      return 'blocked';
    if (terminalLimits.some((limit) => limit === undefined))
      return context.currentTerminalRatings ? 'unresolved' : 'blocked';
    return 'satisfied';
  };
  const radials: ReturnType<typeof solveFittedDcRadial>[] = [];
  const results = fit.domains.map(({ root, edges, nodes }) => {
    let heldTerminal: string | undefined;
    for (const edge of edges)
      for (const section of edge.sections) {
        if (!section.run_id || known.has(section.id) || knownRuns.has(section.run_id))
          return reject(
            'missing or duplicate physical conductor ownership at ' + section.id,
            'blocked',
          );
        known.add(section.id);
        knownRuns.add(section.run_id);
        const installed = run.get(section.run_id);
        if (!installed)
          return reject('unestablished physical conductor at ' + section.run_id, 'unresolved');
        const positive = [
          { leg: installed.outgoing, terminations: installed.terminations },
          ...(installed.parallel_feeder?.additional_legs ?? []).filter(
            ({ conductor }) => conductor === 'positive',
          ),
        ];
        const returning = [
          ...(installed.return_leg
            ? [{ leg: installed.return_leg, terminations: installed.return_terminations }]
            : []),
          ...(installed.parallel_feeder?.additional_legs ?? []).filter(
            ({ conductor }) => conductor === 'negative',
          ),
        ];
        if (
          !!section.path.single_pole !==
            (!!installed.fault_return_wire_edge_id && !installed.return_leg) ||
          positive.length !== section.path.positive.length ||
          returning.length !== section.path.return.length
        )
          return reject(
            'conductor, termination or return evidence differs at ' + section.run_id,
            'blocked',
          );
        const terminationStatus = statusOf([
          ...positive.map(({ leg, terminations }, i) =>
            matchesLeg(section.path.positive[i]!, leg, terminations),
          ),
          ...returning.map(({ leg, terminations }, i) =>
            matchesLeg(section.path.return[i]!, leg, terminations),
          ),
        ]);
        if (terminationStatus === 'blocked')
          return reject(
            'conductor, termination or return evidence differs at ' + section.run_id,
            'blocked',
          );
        if (terminationStatus === 'unresolved') heldTerminal ??= section.run_id;
        if (section.passive_device) {
          const { instance_id, relationship_id } = section.passive_device;
          const exact = [...context.edges.values()].find(
            (row) =>
              row.kind === 'conductive' &&
              row.instance_id === instance_id &&
              row.relationship_id === relationship_id,
          );
          if (!exact) return 'blocked' as const;
          const record = context.componentFor(instance_id);
          if (
            !fit.basis!.passive_contacts?.some(
              (row) =>
                row.component_id === record.id &&
                row.relationship_id === relationship_id &&
                row.resistance_ohm === section.path.passive_ohm,
            )
          )
            return 'unresolved' as const;
        } else if (section.path.passive_ohm !== 0) return 'blocked' as const;
      }
    // An unresolved rating cannot supply a current cap to the network solve.
    // Finish checking the recorded sections so a distinct known mismatch wins.
    if (heldTerminal)
      return reject('unestablished terminal rating applicability at ' + heldTerminal, 'unresolved');
    const solved = solveFittedDcRadial(root, edges, nodes);
    radials.push(solved);
    const protectionStates =
      protectiveDuty && solved.circuits
        ? solved.circuits.flatMap(({ id, current_a }) => {
            const section = edges
              .flatMap(({ sections }) => sections)
              .find((section) => section.id === id);
            const device = section?.passive_device;
            if (!device) return [];
            const contact = [...context.edges.values()].find(
              (edge) =>
                edge.kind === 'conductive' &&
                edge.instance_id === device.instance_id &&
                edge.relationship_id === device.relationship_id,
            );
            const duty = contact && protectiveDuty.get(contact.id);
            if (!contact || !duty) return [];
            // The solved current includes prior losses and terminal voltage. It
            // must also fit the selected protective contact, even if its field
            // conductors and terminals carry more current independently.
            const current = Math.abs(current_a);
            const status =
              current > duty.fitted_design_limit_a ||
              (duty.continuous_limit_a !== null && current > duty.continuous_limit_a)
                ? ('blocked' as const)
                : duty.continuous_limit_a === null
                  ? ('unresolved' as const)
                  : ('satisfied' as const);
            recordProtectionDuty?.({
              protective_edge_id: contact.id,
              current_a: current,
              ...duty,
              status,
            });
            return [status];
          })
        : [];
    if (
      root.id === 'storage.dc' &&
      solved.root_w !== undefined &&
      dispatch.delivered_load_w === dispatch.requested_load_w
    ) {
      // The assembly rail and its member terminals share the same total current.
      // The relative allowance covers accumulated radial and storage solve
      // residuals. Ampacity and equipment ratings still use their exact limits.
      const current = solved.root_w / root.voltage_v;
      const declared = dispatch.storage_current_a;
      if (Math.abs(current - declared) > 1e-7 * Math.max(1, Math.abs(current), Math.abs(declared)))
        return reject('storage root current differs from full service dispatch', 'blocked');
    }
    return statusOf([solved.status, ...protectionStates]);
  });
  if (dispatch.version === 'installed-dc-dispatch.v5') {
    if (fit.version !== 'fitted-dc-operating.v2') return 'blocked';
    if (radials.length !== fit.domains.length) return statusOf(results);
    return statusOf([
      fit.status,
      ...results,
      checkFittedOperatingInventory(context, dispatch, fit, fit.domains, radials, finding),
    ]);
  }
  return statusOf([fit.status, ...results]);
}
