import { projectWitness } from './circuit-demand-evidence.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { dcFaultQualification, type evaluateInstalledCircuits } from './installed-circuit.js';
import type { AutomaticDcFaultEvaluation } from './installed-dc-fault.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { statusOf } from './nominal-domain-semantics.js';
import {
  checkTimeCurrentConsistency,
  compareTimeCurrentSelectivity,
  timeCurrentExtrema,
} from './protective-device-time-current.js';

type Location = AutomaticDcFaultEvaluation['coordination_locations'][number];
type PathContact = Location['sources'][number]['path'][number];

/** Each state comes from a physical fault location and a particular active
 * source inventory. Compare different bounded contact currents independently
 * when more than one source can supply the fault. */
export function evaluateDcSelectivity(
  context: InstalledSystemContext,
  automatic: AutomaticDcFaultEvaluation,
  circuits: ReturnType<typeof evaluateInstalledCircuits>,
) {
  const requirement = context.topology.automatic_dc_faults?.basis.selectivity;
  if (!requirement) return;
  const authorized = projectWitness(context, requirement.assumption_id);
  const protective = new Set(circuits.keys());
  for (const edge of context.edges.values()) {
    if (edge.kind !== 'conductive') continue;
    const product = context.componentFor(edge.instance_id);
    if (
      product.protection?.instances.some(
        (row) =>
          row.function === 'overcurrent' &&
          row.application === 'external_circuit' &&
          row.target?.kind === 'conductive_relationship' &&
          row.target.id === edge.relationship_id,
      )
    )
      protective.add(edge.id);
  }

  const studied = new Set(
    automatic.coordination_studies
      .filter(({ status }) => status === 'satisfied')
      .map(({ id }) => id),
  );
  const obligations = automatic.coordination_locations.map((site) => {
    const result = (disposition: string, status: PassportStatus) => ({
      location: site.location,
      disposition,
      status,
    });
    if (site.status !== 'satisfied') return result('fault_path_unresolved', 'unresolved');
    if (!site.sources.length) return result('isolated', 'satisfied');
    const pairs = new Map<string, { upstream: PathContact; downstream: PathContact }>();
    for (const feed of site.sources) {
      const contacts = feed.path.filter(({ id }) => protective.has(id));
      const downstream = contacts.at(-1);
      if (!downstream) continue;
      for (const upstream of contacts.slice(0, -1))
        pairs.set(upstream.id + '/' + downstream.id, { upstream, downstream });
    }
    if (!pairs.size) return result('no_series_relationship', 'satisfied');
    if (
      !('interruption_states' in site) ||
      !site.interruption_states.length ||
      site.dc_time_constant_ms === undefined
    )
      return result('contact_current_unresolved', 'unresolved');

    const voltage = {
      min: Math.min(...site.models.map((row) => row.voltage_v.min)),
      max: Math.max(...site.models.map((row) => row.voltage_v.max)),
    };
    const assessContact = (contact: PathContact, prospective_a: typeof voltage | undefined) => {
      const edge = context.edges.get(contact.id);
      const installed = circuits.get(contact.id);
      const matched = installed?.protection_application;
      const application = matched?.application;
      const curve = application?.time_current;
      const polarity = application?.breaker?.polarity;
      const from = edge?.kind === 'conductive' && context.bindings.get(edge.from);
      // A declared supply arrow is not the device's marked line contact.
      // Proof v1.29 can deliberately fit a bidirectional device load-to-line.
      const fittedSupply =
        edge?.kind === 'conductive' ? context.bindings.get(contact.child) : undefined;
      const direction =
        context.topology.fitted_route_realization?.version === 'fitted-route-refinement.v2' &&
        application?.breaker &&
        fittedSupply
          ? fittedSupply.port_id === application.breaker.line_port_id
            ? 'forward'
            : 'reverse'
          : edge?.kind === 'conductive' && contact.child === edge.from
            ? 'forward'
            : 'reverse';
      const qualifiedDirection =
        application?.breaker &&
        from &&
        installed?.circuit.breaker?.poles_in_series === application.breaker.poles_in_series &&
        (!polarity || polarity === installed?.circuit.breaker?.polarity) &&
        (application.breaker.direction === 'bidirectional' ||
          (direction === 'forward' && from.port_id === application.breaker.line_port_id));
      const fault = prospective_a && {
        prospective_a,
        working_voltage_v: voltage,
        dc_time_constant_ms: site.dc_time_constant_ms!,
      };
      const applicable = !!(
        authorized &&
        studied.has(contact.id) &&
        fault &&
        prospective_a!.min > 0 &&
        application?.domain === 'dc' &&
        application.working_voltage_v >= voltage.max &&
        qualifiedDirection &&
        curve?.thermal_state === 'throughout_application' &&
        dcFaultQualification(curve.conditions, fault) === 'satisfied' &&
        dcFaultQualification(application.interruption, fault) === 'satisfied'
      );
      const conflict = applicable && checkTimeCurrentConsistency(prospective_a!, curve!);
      return {
        current: prospective_a ?? null,
        contact_id: contact.id,
        component_id: matched?.component_id ?? null,
        direction,
        time_current: curve
          ? { locator: curve.locator, source_ref_ids: curve.source_ref_ids }
          : null,
        consistency_finding: conflict || null,
        applicable: applicable && !conflict ? curve : undefined,
      };
    };
    const comparisons = [...pairs.values()].flatMap(({ upstream, downstream }) =>
      site.interruption_states!.flatMap((state) => {
        const upstreamA = state.branches?.find(({ id }) => id === upstream.id)?.current;
        const downstreamA = state.branches?.find(({ id }) => id === downstream.id)?.current;
        // In this state the upstream contact carries no fault current at all.
        if (upstreamA?.min === 0 && upstreamA.max === 0) return [];
        const { applicable: up, ...upstreamContact } = assessContact(upstream, upstreamA);
        const { applicable: down, ...downstreamContact } = assessContact(downstream, downstreamA);
        const deadline = site.maximum_permitted_clearing_s!;
        const independent = state.active_source_ids.length > 1;
        const release = downstreamA && timeCurrentExtrema(downstreamA, down?.latest_total_clearing);
        const trip = upstreamA && timeCurrentExtrema(upstreamA, up?.earliest_operation);
        // One active source flows through both contacts. Intersect their
        // independently derived enclosures only in that verified series state.
        const common = upstreamA &&
          downstreamA && {
            min: Math.max(upstreamA.min, downstreamA.min),
            max: Math.min(upstreamA.max, downstreamA.max),
          };
        const relation =
          !independent && common && common.min <= common.max && release && trip
            ? compareTimeCurrentSelectivity(
                common,
                down?.latest_total_clearing,
                up?.earliest_operation,
              )
            : null;
        const deadlineCovered = release !== undefined && release.max <= deadline;
        const tested = circuits.get(downstream.id)?.tested_combination;
        const testedSelective =
          tested?.status === 'satisfied' &&
          tested.behavior === 'selective' &&
          tested.upstream_edge_id === upstream.id &&
          circuits.get(downstream.id)?.status === 'satisfied' &&
          circuits.get(upstream.id)?.status === 'satisfied' &&
          tested.clearing.maximum_s <= deadline;
        const status: PassportStatus = testedSelective
          ? 'satisfied'
          : !release || !trip
            ? 'unresolved'
            : release.min > deadline ||
                (independent && release.min >= trip.max) ||
                relation?.intervals.some(({ relation }) => relation === 'overlap_witness')
              ? 'blocked'
              : deadlineCovered &&
                  (independent ? release.max < trip.min : relation?.status === 'full')
                ? 'satisfied'
                : 'unresolved';
        return [
          {
            active_source_ids: state.active_source_ids,
            source_currents: state.sources ?? null,
            time_constant_ms: site.dc_time_constant_ms!,
            working_voltage_v: voltage,
            upstream: upstreamContact,
            downstream: downstreamContact,
            maximum_permitted_clearing_s: deadline,
            bounds_s: { earliest_operation: trip ?? null, latest_total_clearing: release ?? null },
            relation,
            ...(testedSelective ? { tested_selectivity: tested } : {}),
            status,
          },
        ];
      }),
    );
    return {
      ...result(
        'series_comparison',
        comparisons.length ? statusOf(comparisons.map(({ status }) => status)) : 'unresolved',
      ),
      comparisons,
    };
  });
  const status =
    authorized && obligations.length && context.topology.source_protection?.inventory === 'complete'
      ? statusOf(obligations.map((row) => row.status))
      : 'unresolved';
  context.decide(
    'installed-dc:protection-selectivity',
    requirement.kind === 'advisory' ? 'satisfied' : status,
    'installed_dc_protection_selectivity',
    'DC coordination uses independently reconstructed site, contact direction and active-source duties for each fitted protective path.',
    {
      version: requirement.version,
      requirement,
      authority_established: authorized,
      obligations,
      status,
    },
    [],
    [requirement.assumption_id].filter((id) => projectWitness(context, id)),
  );
}
