import { evaluateOperationalInstalledSystem } from './installed-operational-adequacy.js';
import { evaluateInstalledPvCircuit } from './installed-pv-circuit.js';
import { evaluateInstalledPvArrays } from './installed-pv-array.js';
import { type EngineeringEvaluationContext } from './evaluation-authority.js';
import type { ProjectPolicyAuthority } from './project-policy-authority.js';
import { scopedFunctionalCheckStatus } from './functional-engineering-evaluation.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type {
  EngineeringPassport,
  WholeSystemEvaluationInput,
} from './engineering-passport-contracts.js';
import { evaluateSystem } from './system-evaluation.js';
import { passportDigest, serializePassportValue } from './passport-integrity.js';
import { assertPortableValue, digestPortableText } from './portable-json.js';
import { currentFittedHandoff } from './fitted-operating-model.js';
import { currentCoincidentDcInput } from './operating-point-contract.js';
import { currentPortRecommendationInput } from './logical-port-recommendations.js';
import { currentUpstreamProtectionInput } from './distribution-upstream-protection.js';
import { currentDirectionalRatingInput } from './directional-dc-conversion.js';
import { currentTerminalRatingInput } from './terminal-rating-applicability.js';
import {
  createInstalledSystemContext,
  statusOf,
  severityOf,
  installedProofRuleData,
  installedProofRevision,
} from './installed-system-context.js';
import { evaluateInstalledStorageAssembly } from './installed-storage-assembly.js';
import { evaluateInstalledAcSystem } from './installed-ac-system.js';
import { evaluateInstalledAcStartup } from './installed-ac-startup.js';
import { evaluatePracticalInstallation } from './practical-installation.js';
import { evaluateInstalledPowerTopology } from './installed-power-evaluation.js';
import {
  currentFunctionalRatingContext,
  evaluateFunctionalEngineeringEvidence,
  type FunctionalDutyAdmission,
} from './functional-engineering-evaluation.js';
import {
  currentConsumptionRatingInput,
  evaluateInstalledScheduledDemand,
  evaluateInstalledBatteryBanks,
} from './installed-energy-evaluation.js';
export {
  installedSystemRuleData,
  WHOLE_SYSTEM_EVALUATOR_REVISION,
} from './installed-system-context.js';

export function currentPublishedRatingInput(
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  currentRatingDuty: FunctionalDutyAdmission = true,
) {
  const functional = input.requirements.functional_engineering;
  const current = functional
    ? currentFunctionalRatingContext(
        functional,
        currentRatingDuty,
        input.requirements.operating_point ? true : undefined,
        catalog,
      )
    : undefined;
  const rated =
    functional && current !== functional
      ? {
          ...input,
          requirements: {
            ...input.requirements,
            functional_engineering: current,
          },
        }
      : input;
  return currentUpstreamProtectionInput(
    currentConsumptionRatingInput(currentDirectionalRatingInput(rated)),
    catalog,
  );
}

export const evaluateInstalledSystem = (
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  evaluationContext?: EngineeringEvaluationContext,
  projectPolicyAuthority?: ProjectPolicyAuthority,
  currentTerminalRatings = true,
  currentRatingDuty: FunctionalDutyAdmission = true,
): EngineeringPassport => {
  assertPortableValue(input);
  const topology = input.architecture.power_topology;
  const current = currentFittedHandoff(topology);
  const rated = currentPublishedRatingInput(
    currentPortRecommendationInput(
      currentCoincidentDcInput(
        current === topology
          ? input
          : { ...input, architecture: { ...input.architecture, power_topology: current } },
      ),
      catalog,
    ),
    catalog,
    currentRatingDuty,
  );
  return evaluateInstalledSnapshot(
    currentDomainEvidenceInput(rated, catalog, currentTerminalRatings, currentRatingDuty),
    catalog,
    evaluationContext,
    projectPolicyAuthority,
  );
};

/** A selected option and its direct installation must admit the same
 * evidence. Keep this at fresh evaluation boundaries. Archived snapshots
 * already carry their selectors and must not acquire current semantics. */
export function currentDomainEvidenceInput(
  rated: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  currentTerminalRatings: boolean,
  currentRatingDuty: FunctionalDutyAdmission,
): WholeSystemEvaluationInput {
  const installed = currentTerminalRatings ? currentTerminalRatingInput(rated, catalog) : rated;
  const power = installed.architecture.power_topology;
  const separate =
    currentTerminalRatings &&
    (currentRatingDuty === true || currentRatingDuty === 'independent-interfaces.v1') &&
    !power.published_domain_basis &&
    power.edges.some(
      (edge) =>
        edge.kind === 'conductive' &&
        (edge.contact_operating_point ||
          power.installed_circuits?.some((c) => c.protective_edge_id === edge.id)),
    ) &&
    catalog.some(
      (record) =>
        record.conditional_engineering?.kind === 'contact_carry' ||
        record.engineering_profile?.source_specification?.product.role_proposal?.protection,
    );
  return separate
    ? {
        ...installed,
        architecture: {
          ...installed.architecture,
          power_topology: { ...power, published_domain_basis: 'logical-domain-evidence.v1' },
        },
      }
    : installed;
}

/** Internal exact evaluation. The caller owns either current admission or
 * verified artifact reconstruction. Nested operational points use the same snapshot. */
export const evaluateInstalledSnapshot = (
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  evaluationContext?: EngineeringEvaluationContext,
  projectPolicyAuthority?: ProjectPolicyAuthority,
): EngineeringPassport => {
  if (input.requirements.operational_plan) {
    createInstalledSystemContext(input, catalog, evaluationContext, projectPolicyAuthority);
    return evaluateOperationalInstalledSystem(
      input,
      catalog,
      evaluationContext,
      evaluateInstalledSnapshot,
      projectPolicyAuthority,
    );
  }
  const context = createInstalledSystemContext(
    input,
    catalog,
    evaluationContext,
    projectPolicyAuthority,
  );
  const {
    request,
    topology,
    installation,
    instances,
    components,
    domains,
    decisions,
    calculations,
    facts,
    digests,
    warnings,
    decide,
    validation,
    componentFor,
    endpointDomain,
  } = context;
  const ruleData = installedProofRuleData(request, components.values());
  // Rule status is existing lifecycle metadata, not an execution/approval gate.
  // Keep it visible beside the scoped result; executing a draft never promotes it.
  if (ruleData.status !== 'approved')
    warnings.push({
      code: 'rule_review_required',
      message: `Rule lifecycle remains ${ruleData.status}; nominal satisfaction does not assert rule approval.`,
    });
  for (const condition of request.requirements.mandatory_conditions ?? [])
    decide(
      `inherited:${condition.id}`,
      condition.status,
      'inherited_mandatory_condition',
      'A retained upstream mandatory failure or unknown cannot disappear in exact-system evaluation. Content identity is not supporting engineering evidence.',
      condition,
    );
  for (const instance of instances.values()) {
    const component = componentFor(instance.id);
    if (instance.status !== 'selected' && instance.status !== 'installed')
      decide(
        `instance:${instance.id}`,
        'unresolved',
        'instance_not_selected',
        'Installation selection is unresolved.',
        instance,
      );
    if (instance.quantity !== undefined && instance.quantity !== null && instance.quantity !== 1)
      decide(
        `quantity:${instance.id}`,
        'unresolved',
        'aggregate_instance_quantity',
        'Power topology requires individually addressed devices; bank multiplicity is declared separately.',
        instance,
      );
    if (!evaluationContext && component.verification_status !== 'verified')
      decide(
        `review:${instance.id}`,
        'unresolved',
        'product_review_required',
        'Canonical record remains unverified or partially verified; observations are retained but cannot satisfy engineering evidence.',
        {
          instance_id: instance.id,
          component_id: component.id,
          verification_status: component.verification_status,
        },
      );
    if (!topology.proposed_installation)
      warnings.push({
        code: 'installed_envelope_unresolved',
        instance_id: instance.id,
        message:
          'Physical dimensions, if present in the snapshot, do not establish mounted envelope, ventilation or access clearances.',
      });
    if (component.advisory_refs?.length)
      warnings.push({
        code: 'advisory_review_required',
        instance_id: instance.id,
        message:
          'Canonical advisory references remain visible in the component snapshot; no advisory assessment or rating is inferred.',
      });
    if (
      component.terminals?.some(
        (terminal) => terminal.function === 'chassis_ground' || terminal.polarity === 'ground',
      )
    )
      warnings.push({
        code: 'bonding_role_unresolved',
        instance_id: instance.id,
        message:
          'Ground/chassis terminal wording is preserved; intended fault/current role and domain-specific bonding require separate review.',
      });
  }
  for (const issue of validation.issues)
    decide(`installation:${issue.path}:${issue.code}`, 'unresolved', issue.code, issue.message, {
      path: issue.path,
    });
  if (instances.size === 0 || domains.size === 0)
    decide(
      'empty-system',
      'unresolved',
      'empty_system',
      'No complete installed system was supplied.',
      { instance_count: instances.size, domain_count: domains.size },
    );
  if (request.requirements.house_domain_id && !domains.has(request.requirements.house_domain_id))
    throw new TypeError('House domain is not present.');
  for (const [index, source] of (request.requirements.source_availability ?? []).entries()) {
    endpointDomain(source.domain_id);
    decide(
      `availability:${index}:${source.domain_id}`,
      'unresolved',
      'source_schedule_not_evaluated',
      'Availability is retained; route compatibility does not prove recharge or source energy.',
      source,
    );
  }
  if (request.requirements.desired_autonomy_hours !== undefined)
    decide(
      'autonomy',
      'unresolved',
      'autonomy_not_evaluated',
      'Nominal bank capacity alone does not prove autonomy: usable fraction, reserve and charging trajectory are not supplied by this contract.',
      { desired_autonomy_hours: request.requirements.desired_autonomy_hours },
    );
  if (request.requirements.environment !== undefined)
    decide(
      'environment',
      'unresolved',
      'environment_not_evaluated',
      'Environment is preserved, but a complete product operating/packaging interpretation is not implemented in this nominal proof.',
      request.requirements.environment,
    );

  for (const scenario of request.requirements.pv_circuits ?? []) {
    if (scenario.version !== 'installed-pv-scenario.v3')
      throw new TypeError('Only the explicit versioned circuit enters this input seam');
    const circuit = evaluateInstalledPvCircuit(
      request,
      [...components.values()],
      scenario,
      evaluationContext,
    );
    for (const check of circuit.circuit_checks)
      decide(
        'pv-circuit:' + scenario.controller_instance_id + ':' + check.id,
        check.status,
        'pv_circuit_' + check.id,
        check.reason,
        check.inputs,
      );
  }
  const evaluation = request.requirements.functional_engineering
    ? evaluateFunctionalEngineeringEvidence(
        request.requirements.functional_engineering,
        [...instances.values()],
        [...components.values()],
        evaluationContext,
      )
    : undefined;
  const functional = evaluation?.result;
  evaluateInstalledAcSystem(context);
  const pvArray = evaluateInstalledPvArrays(context);
  const assembly = evaluateInstalledStorageAssembly(context);
  const { bindingStates, routedSources } = evaluateInstalledPowerTopology(
    context,
    functional,
    assembly,
    pvArray,
  );
  evaluateInstalledAcStartup(context, assembly, routedSources);
  const instantaneous = !!request.requirements.operating_point;
  const energy: EngineeringPassport['result']['energy'] = instantaneous
    ? {
        status: 'unresolved',
        completeness: 'incomplete',
        basis: 'device-side',
        resolved_subtotal_energy_wh: 0,
        unresolved_contributions: [{ kind: 'evaluation', reason: 'outside_declared_scope' }],
      }
    : evaluateInstalledScheduledDemand(context, bindingStates);
  evaluateInstalledBatteryBanks(context, routedSources);
  if (evaluation && functional) {
    const sourceTrace = new Map<string, string[]>();
    for (const record of components.values())
      for (const fact of record.engineering_profile?.source_specification?.facts ?? []) {
        const evidenceId = evaluation.evidenceId(record.id, fact.id);
        if (sourceTrace.has(evidenceId))
          throw new TypeError('Ambiguous functional source fact identity across product records');
        const traceIds: string[] = [];
        context.consume(
          record,
          `engineering_profile.source_specification.facts.${fact.id}`,
          fact,
          traceIds,
        );
        for (const id of traceIds)
          facts.set(id, {
            ...facts.get(id)!,
            source_native: {
              state: 'retained_source_fact',
              source_id: fact.source_id,
              content_digest: fact.context_digest,
              locator: fact.locator,
              original: fact.original,
              conditions: fact.conditions,
              unresolved_conditions: fact.unresolved_conditions,
            },
          });
        sourceTrace.set(evidenceId, traceIds);
      }
    // A positive provisional diagnostic is visible but cannot remove any of the
    // existing source/product/installation authority predicates. Only an admitted
    // source or explicitly independent rule NO dominates unrelated UNKNOWNs.
    for (const check of functional.checks) {
      if (check.rating_applicability?.advisory && check.authority?.kind === 'admitted_source') {
        const use = request.requirements.functional_engineering?.uses.find(
          ({ id }) => id === check.subject,
        );
        context.warnings.push({
          code: check.rating_applicability.advisory,
          ...(use ? { instance_id: use.instance_id } : {}),
          message: `The applicable source rating for ${check.id} has no additional published operating conditions. Actual capability can depend on operating or installation conditions.`,
        });
      }
      const use = request.requirements.functional_engineering?.uses.find(
        (u) =>
          check.id === u.id + '.bms_installation' &&
          u.battery_source_protection_binding_id !== undefined,
      );
      if (use) {
        const installed = topology.storage_assembly;
        const string = installed?.strings.find((row) =>
          row.members.some((member) => member.instance_id === use.instance_id),
        );
        if (installed && string) {
          if (
            use.battery_source_protection_binding_id !== installed.bank_binding_id ||
            !installed.point.active_string_ids.includes(string.id) ||
            use.circuit_protection
          )
            throw TypeError('Battery operating use must match the exact active installed string.');
          const member = decisions.find((row) => row.id === 'storage-member:' + use.instance_id);
          const protection = decisions.find((row) => row.id === 'storage-string:' + string.id);
          const enabled =
            use.direction === 'reverse'
              ? use.bms_state?.charge_enabled
              : use.bms_state?.discharge_enabled;
          const current = (member?.inputs as { current_a?: number | null } | undefined)?.current_a;
          decide(
            'functional:' + check.id,
            statusOf([
              member?.status ?? 'unresolved',
              protection?.status ?? 'unresolved',
              enabled === true ? 'satisfied' : enabled === false ? 'blocked' : 'unresolved',
              typeof current === 'number' && use.current_a !== undefined
                ? use.current_a >= current
                  ? 'satisfied'
                  : 'blocked'
                : 'unresolved',
              check.truth === 'NO' ? 'blocked' : 'satisfied',
            ]),
            'source_derived_storage_member_installation',
            'The exact physical member uses its qualified string protection and applicable directional BMS state.',
            {
              member_id: use.instance_id,
              string_id: string.id,
              enabled: enabled ?? null,
              protected_current_a: current ?? null,
            },
            [],
            protection?.assumption_ids ?? [],
          );
          continue;
        }
        const binding = context.bindings.get(use.battery_source_protection_binding_id!);
        if (
          !binding ||
          binding.instance_id !== use.instance_id ||
          use.circuit_protection ||
          !request.requirements.battery_banks.some(
            (bank) =>
              bank.instance_id === binding.instance_id && bank.domain_id === binding.domain_id,
          ) ||
          context.getPort(binding)?.direction !== 'bidirectional'
        )
          throw new TypeError(
            'Battery protection must name its exact evaluated bank power binding.',
          );
        const sourceDecision = decisions.find(
          (d) =>
            d.id === 'source-protection:' + binding.id && d.code === 'source_derived_protection',
        );
        const source = sourceDecision?.inputs as
          | {
              source_endpoint_id?: string;
              source_instance_id?: string;
              source_authority?: string;
              origin?: string;
              inventory?: string;
              coverage?: { wire_edge_id: string; status: string }[];
            }
          | undefined;
        const applicable =
          source?.source_endpoint_id === binding.id &&
          source.source_instance_id === use.instance_id &&
          source.origin === 'storage_output' &&
          source.source_authority === 'established' &&
          source.inventory === 'complete' &&
          source.coverage?.some((run) => {
            const wire = context.edges.get(run.wire_edge_id);
            return run.status === 'satisfied' && wire?.kind === 'wire' && wire.from === binding.id;
          });
        const enabled =
          use.direction === 'reverse'
            ? use.bms_state?.charge_enabled
            : use.bms_state?.discharge_enabled;
        decide(
          `functional:${check.id}`,
          sourceDecision?.status === 'blocked' || enabled === false || check.truth === 'NO'
            ? 'blocked'
            : applicable && sourceDecision?.status === 'satisfied' && enabled === true
              ? 'satisfied'
              : 'unresolved',
          'source_derived_battery_installation',
          'Exact BMS enable state and independently evaluated bank-source protection settle the deferred installation predicate.',
          {
            binding_id: binding.id,
            enabled: enabled ?? null,
            supporting_decision: sourceDecision?.id ?? null,
          },
          [],
          sourceDecision?.assumption_ids ?? [],
        );
        continue;
      }
      decide(
        `functional:${check.id}`,
        scopedFunctionalCheckStatus(check, functional.version, evaluationContext),
        check.cause,
        check.reason,
        {
          subject: check.subject,
          fact_ids: check.fact_ids,
          diagnostic_inputs: check.inputs ?? null,
          authority: check.authority ?? functional.authority,
          ...(functional.version === 'functional-engineering.v2'
            ? { diagnostic_truth: check.truth }
            : {}),
          ...(check.rating_applicability
            ? { rating_applicability: check.rating_applicability }
            : {}),
        },
        check.fact_ids.flatMap((id) => sourceTrace.get(id) ?? []),
      );
    }
    for (let index = 0; index < decisions.length; index++)
      if (decisions[index]!.id.startsWith('functional:'))
        decisions[index] = {
          ...decisions[index]!,
          rule_id: functional.rule_data.id,
          rule_revision: functional.rule_data.version,
        };
    for (const item of functional.calculations)
      context.derive(
        `functional:${item.id}`,
        item.formula,
        {
          values: item.inputs,
          source_fact_ids: item.fact_ids,
          assumptions: item.assumptions,
          authority: functional.authority,
        },
        { value: item.value, relation: item.relation ?? 'equals' },
        item.unit,
        item.fact_ids.flatMap((id) => sourceTrace.get(id) ?? []),
      );
    for (let index = 0; index < calculations.length; index++)
      if (calculations[index]!.id.startsWith('functional:'))
        calculations[index] = {
          ...calculations[index]!,
          rule_id: functional.rule_data.id,
          rule_revision: functional.rule_data.version,
        };
  }
  for (const context of topology.bonding_contexts ?? []) {
    const component = componentFor(context.instance_id);
    endpointDomain(context.domain_id);
    if (!component.terminals?.some((terminal) => terminal.id === context.terminal_id))
      throw new TypeError('Bonding context references a missing terminal.');
    if (context.source_ref_ids.some((id) => !component.source_refs?.some((ref) => ref.id === id)))
      throw new TypeError('Bonding context references missing source evidence.');
    decide(
      `bonding:${context.id}`,
      'unresolved',
      'bonding_not_evaluated',
      'Intended installed role is preserved as supplied context; terminology and references do not prove grounding/bonding compatibility.',
      context,
    );
  }
  const practical =
    topology.proposed_installation &&
    evaluatePracticalInstallation(context, topology.proposed_installation);
  const energyStatus = energy.status;
  const status = statusOf(decisions.map((decision) => decision.status));
  const subsystem = {
    severity: severityOf(status),
    code: 'installed_system.proof',
    message: 'Scoped installed-system evidence evaluation.',
    issues: decisions
      .filter((decision) => decision.status !== 'satisfied')
      .map((decision) => ({
        severity: severityOf(decision.status),
        code: decision.code,
        message: `${decision.id}: ${decision.message}`,
      })),
  };
  const aggregate = evaluateSystem({
    systemId: installation.id,
    scope: { mixedVoltage: 'required', loadStates: instantaneous ? 'omitted' : 'required' },
    mixedVoltage: subsystem,
    ...(!instantaneous
      ? {
          loadStates: {
            severity: severityOf(energyStatus),
            code: 'installed_system.energy',
            message: 'Device-side scheduled energy.',
            ...energy,
          },
        }
      : {}),
  });
  const componentBindings = [...components.values()]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((record) => ({
      component_id: record.id,
      record_digest: digests.get(record.id)!,
      record,
      manufacturer_revision: record.manufacturer_revision
        ? {
            state: 'recorded' as const,
            value: record.manufacturer_revision,
            verification_status: record.verification_status,
          }
        : { state: 'unknown' as const },
    }));
  const body = {
    ...(evaluationContext ? { evaluation_provenance: evaluationContext.provenance } : {}),
    schema_version: '2.0.0' as const,
    evaluator_revision: installedProofRevision(request, components.values()),
    input: request,
    input_digest: passportDigest(request),
    component_bindings: componentBindings,
    corpus_digest: passportDigest(
      componentBindings.map(({ component_id, record_digest }) => ({ component_id, record_digest })),
    ),
    rule_data: ruleData,
    rule_data_digest: passportDigest(ruleData),
    examined_evidence: [...facts.values()],
    decisions,
    calculations,
    ...(functional ? { functional_engineering: functional } : {}),
    ...(practical ? { practical_installation: practical } : {}),
    result: {
      status,
      assertion_scope: instantaneous
        ? ('instantaneous-connectivity-and-functional-power' as const)
        : ('nominal-connectivity-and-device-demand' as const),
      installation_safety: 'not_evaluated' as const,
      rule_lifecycle_status: ruleData.status,
      energy,
      system_evaluation: aggregate,
      warnings,
      limitations: [
        'Satisfied means only the declared nominal connectivity, individual route ratings, device-side schedules and nominal banks; it is not installation safety approval.',
        'Operating voltage envelopes, contextual port constraints, combined/concurrent ratings, efficiency/losses, charging acceptance and source-energy trajectories are not certified.',
        'Conductor ampacity/protection, switching interruption, installed clearance/orientation, isolation across parallel paths and grounding/bonding need separate review.',
        'Advisory assessments are not loaded or inferred; record advisory references stay visible. No builder or recommendation policy is accepted.',
      ],
    },
  };
  // Validate before copying: JSON.stringify alone could silently convert a
  // non-finite calculation to null or erase an unresolved undefined field.
  const canonical = serializePassportValue(body);
  const portableBody = JSON.parse(canonical) as typeof body;
  return { ...portableBody, passport_digest: digestPortableText(canonical) };
};

/** Evaluate each declared operating alternative with the identical bound physical
 * catalog and mandatory production rules. No remedy acquires permission from a
 * sizing formula alone; callers must rebind different hardware in Phase5. */
export const evaluateInstalledOperationalAlternatives = (
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  plans: readonly import('./operational-plan.js').OperationalPlan[],
  context?: EngineeringEvaluationContext,
  projectPolicyAuthority?: ProjectPolicyAuthority,
): readonly EngineeringPassport[] => {
  if (new Set(plans.map((p) => p.id)).size !== plans.length)
    throw Error('Duplicate alternative identity');
  return plans.map((plan) =>
    evaluateInstalledSystem(
      { ...input, requirements: { ...input.requirements, operational_plan: plan } },
      catalog,
      context,
      projectPolicyAuthority,
    ),
  );
};
