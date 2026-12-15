import type { ComponentLibraryRange as Range } from './component-library.js';
import type { InstalledCircuitWitness, InterruptingApplication } from './installed-circuit.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type { AutomaticDcFaultEvaluation } from './installed-dc-fault.js';
import { projectWitness } from './circuit-demand-evidence.js';
import { passportDigest } from './portable-json.js';
import {
  assessTestedDcArrangementAssociation,
  type InstalledDcArrangementAssociation,
  type PublishedDcTestArrangement,
} from './tested-dc-arrangement-association.js';

interface TestedContact {
  readonly component_id: string;
  readonly relationship_id: string;
  readonly supplied_port_id: string;
  readonly polarity: 'positive' | 'negative';
  readonly poles_in_series: number;
  readonly holder_model_id?: string;
}

type LegacyTestedContact = TestedContact & { readonly application_index: number };

interface TestedDcProtectionPublication {
  readonly id: string;
  readonly source_ref_ids: readonly string[];
  readonly locator: string;
  readonly thermal_state: 'throughout_application';
  readonly ambient_c: Range;
  readonly voltage_v: Range;
  readonly prospective_a: Range;
  readonly dc_time_constant_ms: Range;
  readonly behavior: 'backup' | 'selective';
  readonly permits_downstream_interruption_credit?: true;
  readonly clearing?: {
    readonly maximum_s: number;
    readonly maximum_a2s: number;
  };
  readonly let_through?: {
    readonly maximum_peak_a: number;
    readonly maximum_a2s: number;
  };
  readonly tested_assembly_withstand?: {
    readonly maximum_peak_a: number;
    readonly maximum_a2s: number;
  };
}

export type TestedDcProtectionCombination = TestedDcProtectionPublication &
  (
    | {
        readonly version: 'tested-dc-protection-combination.v1';
        readonly upstream: LegacyTestedContact;
        readonly downstream: LegacyTestedContact;
        /** Historical binding to the two reconstructed physical studies. */
        readonly fitted_arrangement_digest: string;
      }
    | {
        readonly version: 'tested-dc-protection-combination.v2';
        readonly upstream: TestedContact;
        readonly downstream: TestedContact;
        readonly tested_arrangement: PublishedDcTestArrangement;
      }
  );

export interface InstalledDcProtectionCombination {
  readonly combination_id: string;
  readonly upstream_protective_edge_id: string;
  readonly assumption_id: string;
  readonly arrangement_association?: InstalledDcArrangementAssociation;
}

const spans = (range: Range, min: number, max: number) => range.min <= min && range.max >= max;

export function qualifyTestedDcProtectionCombination(
  context: InstalledSystemContext,
  circuit: InstalledCircuitWitness,
  downstreamApplication: InterruptingApplication | undefined,
  automatic: AutomaticDcFaultEvaluation | undefined,
  evidence: string[],
) {
  const intent = circuit.tested_protection_combination;
  if (!intent) return;
  const upstream = context.edges.get(intent.upstream_protective_edge_id);
  const downstream = context.edges.get(circuit.protective_edge_id);
  const notEstablished = { status: 'unresolved' as const, intent };
  const adverse = { status: 'blocked' as const, intent };
  if (!automatic || !projectWitness(context, intent.assumption_id) || !circuit.fault)
    return notEstablished;
  if (
    upstream?.kind !== 'conductive' ||
    downstream?.kind !== 'conductive' ||
    upstream.instance_id === downstream.instance_id
  )
    return adverse;
  const upstreamCircuit = automatic.overrides.get(upstream.id);
  if (!upstreamCircuit || !downstreamApplication) return notEstablished;
  const owner = context.componentFor(upstream.instance_id);
  const publications = owner.tested_dc_protection_combinations?.filter(
    ({ id }) => id === intent.combination_id,
  );
  const publication = context.consume(
    owner,
    'tested_dc_protection_combinations.' + intent.combination_id,
    publications?.length === 1 ? publications[0] : undefined,
    evidence,
  );
  if (
    !publication ||
    !publication.source_ref_ids.every((id) => owner.source_refs?.some((ref) => ref.id === id))
  )
    return notEstablished;
  const upstreamScope = automatic.coordination_studies.find(({ id }) => id === upstream.id);
  const downstreamScope = automatic.coordination_studies.find(({ id }) => id === downstream.id);
  if (
    upstreamScope?.status !== 'satisfied' ||
    downstreamScope?.status !== 'satisfied' ||
    !upstreamScope.coverage_digest ||
    !downstreamScope.coverage_digest ||
    automatic.coordination_locations.some(({ status }) => status !== 'satisfied')
  )
    return notEstablished;
  const arrangement = passportDigest({
    upstream: upstreamScope.coverage_digest,
    downstream: downstreamScope.coverage_digest,
  });
  // New publications own the test arrangement. The project owns assessment
  // against the two independently reconstructed installed studies.
  if (publication.version === 'tested-dc-protection-combination.v2') {
    const associationBasis = {
      intent,
      arrangement_digest: arrangement,
      publication_digest: passportDigest(publication),
      tested_arrangement: publication.tested_arrangement,
      source_ref_ids: publication.source_ref_ids,
      locator: publication.locator,
    };
    const status = assessTestedDcArrangementAssociation(
      publication,
      arrangement,
      intent.arrangement_association,
      context.assumptions.get(intent.assumption_id)?.tested_protection_association_digest,
    );
    // A project can inspect the pair of commitments needed for review without
    // receiving credit for an association it has not supplied and attested.
    if (status !== 'satisfied') return { ...associationBasis, status };
  }
  const upstreamSpec = owner.circuit_protection;
  const applicationsAt = (
    spec: typeof upstreamSpec,
    claim: TestedContact | LegacyTestedContact,
  ) => {
    if (!spec || spec.kind === 'fuse_holder') return [];
    if ('application_index' in claim) {
      const application = spec.applications[claim.application_index];
      return application ? [application] : [];
    }
    // An ordinary publisher identifies the poles and supplied contact. The
    // actual application must match that scope without an internal array index.
    return spec.applications.filter(
      (app) =>
        app.use === 'primary' &&
        app.domain === 'dc' &&
        app.breaker?.poles_in_series === claim.poles_in_series &&
        (!app.breaker.polarity || app.breaker.polarity === claim.polarity) &&
        (app.breaker.direction === 'bidirectional' ||
          app.breaker.line_port_id === claim.supplied_port_id),
    );
  };
  const upstreamApplications = applicationsAt(upstreamSpec, publication.upstream);
  const upstreamApplication =
    upstreamApplications.length === 1 ? upstreamApplications[0] : undefined;
  const exactContact = (
    claim: TestedContact | LegacyTestedContact,
    edge: typeof upstream | typeof downstream,
    proof: InstalledCircuitWitness,
    selected: InterruptingApplication | undefined,
  ) => {
    const record = context.componentFor(edge.instance_id);
    const spec = record.circuit_protection;
    const mapped = context.bindings.get(edge.from);
    const holder = proof.holder && context.componentFor(proof.holder.instance_id);
    const app =
      selected &&
      applicationsAt(spec, claim).find(
        (member) => passportDigest(selected) === passportDigest(member),
      );
    return (
      selected &&
      app &&
      context.canUse(record, 'circuit_protection') &&
      claim.component_id === record.id &&
      claim.relationship_id === edge.relationship_id &&
      claim.supplied_port_id === mapped?.port_id &&
      proof.breaker?.polarity === claim.polarity &&
      proof.breaker?.poles_in_series === claim.poles_in_series &&
      app.breaker?.poles_in_series === claim.poles_in_series &&
      (!app.breaker.polarity || app.breaker.polarity === claim.polarity) &&
      (app.breaker.direction === 'bidirectional' || app.breaker.line_port_id === mapped.port_id) &&
      claim.holder_model_id === holder?.id &&
      app.use === 'primary' &&
      app.domain === 'dc'
    );
  };
  const fault = circuit.fault;
  const upstreamDuty = upstreamCircuit.fault;
  const { clearing, let_through, tested_assembly_withstand } = publication;
  if (
    !clearing ||
    !let_through ||
    !tested_assembly_withstand ||
    !upstreamApplication ||
    !upstreamDuty ||
    upstreamDuty.dc_time_constant_ms === undefined ||
    !upstreamApplication.interruption.dc_time_constant_ms ||
    circuit.ambient_c === undefined ||
    fault.dc_time_constant_ms === undefined
  )
    return notEstablished;
  const supplying = automatic.coordination_locations.flatMap((site) =>
    site.sources
      .map(({ path }) => path)
      .filter((path) => path.some(({ id }) => id === downstream.id)),
  );
  const exactSeries =
    supplying.length > 0 &&
    supplying.every((path) => {
      const up = path.findIndex(({ id }) => id === upstream.id);
      const down = path.findIndex(({ id }) => id === downstream.id);
      return (
        up >= 0 &&
        down > up &&
        path[up]!.child === upstream.from &&
        path[down]!.child === downstream.from &&
        path
          .slice(up + 1, down)
          .every(
            ({ id }) =>
              !context.topology.installed_circuits?.some(
                ({ protective_edge_id }) => protective_edge_id === id,
              ),
          )
      );
    });
  if (
    !exactSeries ||
    !spans(
      upstreamApplication.interruption.prospective_a,
      upstreamDuty.prospective_a.min,
      upstreamDuty.prospective_a.max,
    ) ||
    !spans(
      upstreamApplication.interruption.voltage_v,
      upstreamCircuit.working_voltage_v.min,
      upstreamCircuit.working_voltage_v.max,
    ) ||
    !spans(
      upstreamApplication.interruption.dc_time_constant_ms,
      upstreamDuty.dc_time_constant_ms,
      upstreamDuty.dc_time_constant_ms,
    ) ||
    (publication.version === 'tested-dc-protection-combination.v1' &&
      arrangement !== publication.fitted_arrangement_digest) ||
    !exactContact(publication.upstream, upstream, upstreamCircuit, upstreamApplication) ||
    !exactContact(publication.downstream, downstream, circuit, downstreamApplication) ||
    !spans(publication.ambient_c, circuit.ambient_c, circuit.ambient_c) ||
    !spans(publication.voltage_v, circuit.working_voltage_v.min, circuit.working_voltage_v.max) ||
    !spans(publication.prospective_a, fault.prospective_a.min, fault.prospective_a.max) ||
    !spans(publication.dc_time_constant_ms, fault.dc_time_constant_ms, fault.dc_time_constant_ms) ||
    fault.prospective_a.min <= 0 ||
    clearing.maximum_s > fault.maximum_clearing_s ||
    let_through.maximum_a2s > clearing.maximum_a2s ||
    let_through.maximum_a2s > tested_assembly_withstand.maximum_a2s ||
    let_through.maximum_peak_a > tested_assembly_withstand.maximum_peak_a
  )
    return { ...adverse, arrangement_digest: arrangement };
  return {
    status: 'satisfied' as const,
    intent,
    arrangement_digest: arrangement,
    source_ref_ids: publication.source_ref_ids,
    locator: publication.locator,
    upstream_edge_id: upstream.id,
    behavior: publication.behavior,
    interruption_credit: publication.permits_downstream_interruption_credit === true,
    clearing: {
      ...clearing,
      prospective_a: publication.prospective_a,
      voltage_v: publication.voltage_v,
      dc_time_constant_ms: publication.dc_time_constant_ms,
    },
    let_through,
    tested_assembly_withstand,
  };
}
