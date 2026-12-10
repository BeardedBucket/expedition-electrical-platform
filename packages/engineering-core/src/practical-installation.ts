import { projectWitness } from './circuit-demand-evidence.js';
import { evaluatePracticalConnections } from './installation-connections.js';
import {
  byKey,
  evaluatePlacement,
  practicalStatus,
  rangeApplies,
  type PracticalFinding,
  type PracticalStatus,
  type RecordPracticalFinding,
} from './installation-placement.js';
import { acInspectionScope, stableInspectionTopology } from './installation-inspection-scope.js';
import { installationPurchasing } from './installation-purchasing.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { passportDigest } from './passport-integrity.js';
import type {
  CommissioningCheck,
  CommissioningCriterion,
  CommissioningEvidence,
  ConfigurationValue,
  ElectricalSettingBinding,
  EquipmentInstallationPublication,
  ProposedInstallation,
} from './practical-installation-contracts.js';

function electricalSetting(
  context: InstalledSystemContext,
  instance: string,
  binding: ElectricalSettingBinding,
): ConfigurationValue | undefined {
  const ac = context.topology.ac_system;
  if (binding.kind === 'switch_configuration') {
    const edges = context.topology.edges.filter(
      (edge) =>
        edge.kind === 'conductive' &&
        edge.instance_id === instance &&
        edge.relationship_id === binding.relationship_id &&
        edge.switching_configuration_id !== undefined,
    );
    const settings = new Set(
      edges.flatMap((edge) =>
        edge.kind === 'conductive' && edge.switching_configuration_id
          ? [edge.switching_configuration_id]
          : [],
      ),
    );
    return settings.size === 1 ? [...settings][0] : undefined;
  }
  if (binding.kind === 'dc_charger_current' || binding.kind === 'dc_charger_voltage') {
    const active = context.request.requirements.functional_engineering?.uses.filter(
      ({ instance_id, charger_settings }) =>
        instance_id === instance && charger_settings !== undefined,
    );
    if (active?.length !== 1) return undefined;
    const setting = active[0]?.charger_settings;
    return binding.kind === 'dc_charger_current' ? setting?.max_current_a : setting?.max_voltage_v;
  }
  const equipment = ac?.equipment.find(({ instance_id }) => instance_id === instance);
  if (!ac || !equipment) return undefined;
  if (binding.kind === 'ac_input_current_limit') {
    const role = context.componentFor(instance).ac_equipment?.role;
    if (role === 'combined' || role === 'charger') return ac.requirements.maximum_input_a;
    return undefined;
  }
  const connections = ac.coordination_link?.connections ?? [];
  const index = connections.findIndex(
    ({ inverter_instance_id }) => inverter_instance_id === instance,
  );
  return index === 0 ? 'primary' : index === 1 ? 'secondary' : undefined;
}

function evaluateSettings(
  context: InstalledSystemContext,
  plan: ProposedInstallation,
  publications: ReadonlyMap<string, EquipmentInstallationPublication | undefined>,
  record: RecordPracticalFinding,
  modes: NonNullable<ReturnType<typeof acInspectionScope>>['modes'] | undefined,
) {
  const current = plan.version === 'proposed-installation.v2';
  const key = (instance: string, setting: string) => JSON.stringify([instance, setting]);
  const declared = byKey(
    plan.settings,
    (row) => key(row.instance_id, row.setting_id),
    'configuration setting',
  );
  const authorized = projectWitness(context, plan.assumption_id);
  const rows = [...publications].flatMap(([id, publication]) => {
    if (!publication?.settings)
      record(
        'configuration',
        id,
        'settings',
        'unresolved',
        'The applicable equipment setting list is unestablished.',
      );
    return (publication?.settings ?? []).map((requirement) => {
      const idKey = key(id, requirement.id);
      const proposal = declared.get(idKey);
      const value = proposal?.proposed;
      const exactEquipment = proposal?.component_id === context.instances.get(id)?.component_id;
      const supported =
        value === undefined
          ? undefined
          : requirement.setting.kind === 'choice'
            ? requirement.setting.values.includes(value)
            : typeof value === 'number' &&
              rangeApplies(requirement.setting.range, { min: value, max: value }) === 'satisfied';
      const electrical_value =
        requirement.electrical_binding &&
        electricalSetting(context, id, requirement.electrical_binding);
      const binding_status: PracticalStatus = !requirement.electrical_binding
        ? 'inapplicable'
        : electrical_value === undefined || value === undefined || !authorized
          ? 'unresolved'
          : electrical_value !== value || !exactEquipment || !supported
            ? 'blocked'
            : 'satisfied';
      const status: PracticalStatus =
        !authorized || value === undefined
          ? 'unresolved'
          : !exactEquipment ||
              !supported ||
              (proposal?.required !== undefined && proposal.required !== value)
            ? 'blocked'
            : binding_status === 'inapplicable'
              ? 'satisfied'
              : binding_status;
      const dependencies = current
        ? (requirement.dependencies ?? []).map((dependency) => {
            const { proposed_value, source_modes } = dependency.when ?? {};
            const applicability =
              proposed_value !== undefined && value === undefined
                ? 'unresolved'
                : proposed_value !== undefined && proposed_value !== value
                  ? 'inapplicable'
                  : source_modes && !modes?.length
                    ? 'unresolved'
                    : source_modes && !source_modes.some((mode) => modes?.includes(mode))
                      ? 'inapplicable'
                      : 'applicable';
            return { ...dependency, applicability };
          })
        : [];
      return {
        id: idKey,
        instance_id: id,
        requirement,
        proposal: proposal ?? null,
        electrical_value: electrical_value ?? null,
        binding_status,
        ...(current
          ? { source_dependencies: dependencies, source_ref_ids: publication?.source_ref_ids ?? [] }
          : {}),
        status,
      };
    });
  });
  const byId = byKey(rows, ({ id }) => id, 'supported configuration setting');
  for (const [id, proposal] of declared)
    if (!byId.has(id))
      record(
        'configuration',
        proposal.instance_id,
        'unbound_setting:' + proposal.setting_id,
        context.instances.has(proposal.instance_id) ? 'unresolved' : 'blocked',
        'No exact equipment-supported setting binds this proposal.',
      );

  const states = new Map(
    rows.map(({ id, status, source_dependencies }) => [
      id,
      status === 'satisfied' &&
      source_dependencies?.some(({ applicability }) => applicability === 'unresolved')
        ? ('unresolved' as const)
        : status,
    ]),
  );
  // Dependencies can span equipment. Only deterioration propagates, so a
  // cycle with exact consistent values can settle, and a rejected setting
  // reaches every electrical premise that depends on it indirectly.
  let changed: boolean;
  do {
    changed = false;
    for (const row of rows) {
      const required = [
        ...(row.proposal?.requires ?? []),
        ...(row.source_dependencies ?? []).flatMap(({ applicability, setting_id, value }) =>
          applicability === 'applicable'
            ? [{ instance_id: row.instance_id, setting_id, value }]
            : [],
        ),
      ];
      for (const ref of required) {
        const related = byId.get(key(ref.instance_id, ref.setting_id));
        const supported = related && states.get(related.id);
        const value = related?.proposal?.proposed;
        const before = states.get(row.id)!;
        const after =
          before === 'blocked' ||
          supported === 'blocked' ||
          (value !== undefined && value !== ref.value)
            ? 'blocked'
            : !supported || supported === 'unresolved'
              ? 'unresolved'
              : before;
        if (before !== after) {
          states.set(row.id, after);
          changed = true;
        }
      }
    }
  } while (changed);
  return rows.map((row) => {
    const status = states.get(row.id)!;
    record(
      'configuration',
      row.instance_id,
      'setting:' + row.requirement.id,
      status,
      'The exact proposed setting must meet its published support, project value, dependencies and any applicable electrical premise.',
    );
    if (row.requirement.electrical_binding)
      context.decide(
        'configured-premise:' + row.id,
        status === 'satisfied' ? 'satisfied' : status === 'blocked' ? 'blocked' : 'unresolved',
        'configured_electrical_premise',
        'The electrical result depends on the same supported proposed setting at the exact equipment.',
        {
          subject: row.id,
          proposed: row.proposal?.proposed ?? null,
          electrical_value: row.electrical_value,
        },
      );
    return { ...row, status };
  });
}

/** Verified evidence depends on a matching project assertion outside the
 * proposed plan. The digest binds the observation, not an inspector identity. */
function currentInspectionStatus(
  task: {
    readonly check: CommissioningCheck;
    readonly scope_established?: boolean;
    readonly independent_measurement?: InspectionMeasurement;
    readonly independent_measurement_required?: true;
  },
  evidence: CommissioningEvidence | undefined,
  verified: boolean,
  requirements: readonly InspectionMeasurement[],
  proposedValue: ConfigurationValue | undefined,
) {
  if (!evidence) return 'planned' as const;
  if (!verified || evidence.state === 'reported') return 'reported' as const;
  if (evidence.state === 'adverse') return 'adverse' as const;
  const reading = evidence.measurement;
  const comparable = requirements.filter(({ unit }) => reading?.unit === unit);
  if (
    reading &&
    comparable.some(
      ({ accepted_range }) =>
        rangeApplies(accepted_range, { min: reading.value, max: reading.value }) === 'blocked',
    )
  )
    return 'adverse' as const;
  if (task.check === 'configuration') {
    if (evidence.actual_setting === undefined || proposedValue === undefined)
      return 'reported' as const;
    if (
      evidence.actual_setting !== proposedValue ||
      (reading && reading.value !== evidence.actual_setting)
    )
      return 'adverse' as const;
  }
  if (
    task.scope_established === false ||
    (task.independent_measurement_required && !task.independent_measurement) ||
    (!requirements.length && task.check === 'measurement') ||
    comparable.length !== requirements.length
  )
    return 'reported' as const;
  return 'verified' as const;
}

type InspectionMeasurement = NonNullable<CommissioningCriterion['measurement']> & {
  readonly authority:
    'equipment_publication' | 'terminal_rating' | 'setting_publication' | 'project_criterion';
};

export function evaluatePracticalInstallation(
  context: InstalledSystemContext,
  plan: ProposedInstallation,
) {
  const current = plan.version === 'proposed-installation.v2';
  const findings: PracticalFinding[] = [];
  const record: RecordPracticalFinding = (
    category,
    subject_id,
    check,
    status,
    reason,
    requirement = 'mandatory',
  ) => {
    findings.push({
      id: JSON.stringify([category, subject_id, check]),
      category,
      subject_id,
      status,
      reason,
      requirement,
    });
  };
  const storage = context.topology.storage_assembly;
  const alias = storage && context.bindings.get(storage.bank_binding_id)?.instance_id;
  const publications = new Map<string, EquipmentInstallationPublication | undefined>();
  for (const [id] of context.instances) {
    if (id === alias) continue;
    const product = context.componentFor(id);
    const publication = context.consume(
      product,
      'installation_requirements',
      product.installation_requirements,
      [],
    );
    if (!current && publication?.version === 'equipment-installation-requirements.v2')
      throw new TypeError(
        'Equipment installation requirements v2 need a proposed installation v2.',
      );
    publications.set(
      id,
      publication?.source_ref_ids.every((id) => product.source_refs?.some((ref) => ref.id === id))
        ? publication
        : undefined,
    );
  }
  if (!projectWitness(context, plan.assumption_id))
    record(
      'placement',
      plan.id,
      'authority',
      'unresolved',
      'No project premise establishes the proposed installation.',
    );
  const equipment = evaluatePlacement(context, plan, publications, record);
  const conductors = evaluatePracticalConnections(context, plan, publications, record);
  const purchasing = installationPurchasing(context, plan, publications, conductors, record);
  const acScope = current ? acInspectionScope(context) : undefined;
  const settings = evaluateSettings(context, plan, publications, record, acScope?.modes);
  const { commissioning: _evidence, ...proposal } = plan;
  const { purchasing: _quotes, commercial_terms: _fees, ...physicalProposal } = proposal;
  const authorityIds = current
    ? new Set([
        plan.assumption_id,
        ...plan.routes.map(({ assumption_id }) => assumption_id),
        ...(plan.commissioning_criteria ?? []).map(({ assumption_id }) => assumption_id),
        ...plan.locations.flatMap(
          ({ thermal }) =>
            thermal?.cooling_capacity?.map(({ assumption_id }) => assumption_id) ?? [],
        ),
        ...(context.topology.return_links ?? []).map(({ assumption_id }) => assumption_id),
        ...(context.topology.installed_circuits ?? []).map(({ assumption_id }) => assumption_id),
        ...(acScope
          ? [
              acScope.installation.assumption_id,
              ...acScope.sources.map(({ assumption_id }) => assumption_id),
              ...acScope.transitions.map(({ assumption_id }) => assumption_id),
            ]
          : []),
      ])
    : undefined;
  // Commit the evaluated physical fit, independently of chronological operating
  // state and of evidence submitted after the proposal was recorded.
  const proposed_installation_digest = passportDigest({
    proposal: current ? physicalProposal : proposal,
    components: [...publications.keys()].map((id) => {
      const record = context.componentFor(id);
      return { id, component_id: record.id, record_digest: context.digests.get(record.id)! };
    }),
    conductors: conductors.map(
      ({
        id,
        endpoints,
        leg,
        edge_ids,
        return_link_ids,
        shared_fault_return_id,
        factory_assembly_id,
        conductor,
      }) => ({
        id,
        endpoints,
        leg,
        edge_ids,
        ...(current
          ? {
              conductor,
              return_link_ids: return_link_ids ?? [],
              shared_fault_return_id: shared_fault_return_id ?? null,
              factory_assembly_id: factory_assembly_id ?? null,
            }
          : {}),
      }),
    ),
    ...(current
      ? {
          installed: stableInspectionTopology(context, acScope),
          quantities: [...publications.keys()].map((instance) => ({
            instance,
            quantity: context.instances.get(instance)?.quantity ?? 1,
          })),
          configured: settings.map(
            ({ id, proposal, electrical_value, status, source_dependencies }) => ({
              id,
              proposed_value: proposal?.proposed ?? null,
              electrical_value,
              status,
              source_dependencies,
            }),
          ),
          project_authority: context.request.assumptions
            .filter(({ id }) => authorityIds?.has(id))
            .map(({ id, origin, statement }) => ({ id, origin, statement })),
        }
      : {}),
    return_links: context.topology.return_links ?? [],
  });
  const inspection = new Map<
    string,
    {
      subject_id: string;
      check: CommissioningCheck;
      requirement: 'mandatory' | 'advisory';
      criterion?: CommissioningCriterion;
      independent_measurement?: InspectionMeasurement;
      independent_measurement_required?: true;
      scope_established?: boolean;
    }
  >();
  const inspectionKey = (subject: string, check: string) => JSON.stringify([subject, check]);
  function requireCheck(
    subject_id: string,
    check: CommissioningCheck,
    basis?: Pick<
      NonNullable<ReturnType<typeof inspection.get>>,
      'independent_measurement' | 'independent_measurement_required' | 'scope_established'
    >,
  ) {
    inspection.set(inspectionKey(subject_id, check), {
      subject_id,
      check,
      requirement: 'mandatory',
      ...basis,
    });
  }
  for (const [id, publication] of publications) {
    requireCheck(id, 'orientation');
    requireCheck(id, 'mounting_clearance');
    for (const check of publication?.inspection ?? []) requireCheck(id, check);
    if (current && publication?.inspection_measurement)
      requireCheck(id, 'measurement', {
        independent_measurement: {
          ...publication.inspection_measurement,
          authority: 'equipment_publication',
        },
        independent_measurement_required: true,
      });
  }
  for (const row of conductors) {
    requireCheck(
      row.id,
      'route',
      current ? { scope_established: row.route_status === 'satisfied' } : undefined,
    );
    requireCheck(row.id, row.conductor === 'protective_earth' ? 'pe_continuity' : 'polarity');
    for (const terminal of row.endpoints) {
      const subject = row.id + ':' + terminal.endpoint_id;
      requireCheck(subject, 'terminal');
      if (terminal.installation_requirements?.torque_applicability !== 'not_applicable')
        requireCheck(
          subject,
          'torque',
          current
            ? {
                independent_measurement_required: true,
                ...(terminal.published_terminal_rating?.torque_nm
                  ? {
                      independent_measurement: {
                        authority: 'terminal_rating',
                        unit: 'N·m',
                        accepted_range: terminal.published_terminal_rating.torque_nm,
                      },
                    }
                  : {}),
              }
            : undefined,
        );
    }
  }
  for (const circuit of context.topology.installed_circuits ?? [])
    requireCheck(circuit.protective_edge_id, 'protection');
  for (const contextRow of context.topology.bonding_contexts ?? [])
    requireCheck(contextRow.id, 'bonding_isolation');
  if (acScope) {
    for (const { id, scope_established } of acScope.protection)
      requireCheck(id, 'protection', { scope_established });
    for (const mode of acScope.modes) {
      requireCheck('ac-source-mode:' + mode, 'bonding_isolation', {
        scope_established:
          acScope.installation.bonding === 'one_active_bond' &&
          (mode === 'shore' || mode === 'generator'
            ? acScope.sources.some((source) => source.mode === mode && !!source.bonding)
            : true),
      });
      for (const equipment of acScope.switching) {
        const modeScope = equipment.modes.find((scope) => scope.mode === mode);
        requireCheck(JSON.stringify(['ac-source-mode', mode, equipment.id]), 'bonding_isolation', {
          scope_established:
            equipment.controlled_relationship_ids.length === 0 || Boolean(modeScope?.configuration),
        });
      }
    }
  }
  for (const setting of settings) {
    const published = setting.requirement.setting;
    requireCheck(
      setting.id,
      'configuration',
      current
        ? {
            scope_established: setting.status === 'satisfied',
            ...(published.kind === 'range'
              ? {
                  independent_measurement: {
                    authority: 'setting_publication',
                    unit: published.unit,
                    accepted_range: published.range,
                  },
                  independent_measurement_required: true,
                }
              : {}),
          }
        : undefined,
    );
  }
  const subjects = new Set([...inspection.values()].map(({ subject_id }) => subject_id));
  const criteria = byKey(
    plan.commissioning_criteria ?? [],
    (row) => inspectionKey(row.subject_id, row.check),
    'commissioning criterion',
  );
  const invalidCriteria: string[] = [];
  for (const [id, criterion] of criteria) {
    const independent = inspection.get(id)?.independent_measurement;
    const project = criterion.measurement;
    if (
      !subjects.has(criterion.subject_id) ||
      !projectWitness(context, criterion.assumption_id) ||
      !criterion.reference.trim() ||
      (project &&
        (project.accepted_range.min > project.accepted_range.max ||
          (current &&
            independent &&
            (project.unit !== independent.unit ||
              project.accepted_range.max < independent.accepted_range.min ||
              project.accepted_range.min > independent.accepted_range.max))))
    ) {
      invalidCriteria.push(id);
      continue;
    }
    // Project preferences may add tasks without weakening inspection
    // requirements derived from the equipment and the electrical topology.
    inspection.set(id, {
      ...inspection.get(id),
      subject_id: criterion.subject_id,
      check: criterion.check,
      requirement: inspection.get(id)?.requirement ?? criterion.requirement,
      criterion,
    });
  }
  const submitted = byKey(
    plan.commissioning,
    (row) => inspectionKey(row.subject_id, row.check),
    'commissioning task evidence',
  );
  const commissioning = [...inspection].map(([id, task]) => {
    const evidence = submitted.get(id);
    const setting = settings.find(({ id }) => id === task.subject_id);
    const valuesAgree =
      !setting ||
      (setting.proposal?.proposed !== undefined &&
        evidence?.actual_setting === setting.proposal.proposed);
    const verified =
      evidence &&
      projectWitness(context, evidence.assumption_id) &&
      evidence.proposed_installation_digest === proposed_installation_digest &&
      !!evidence.reference.trim() &&
      (!current ||
        context.assumptions.get(evidence.assumption_id)?.commissioning_evidence_digest ===
          passportDigest(evidence));
    if (current) {
      const governing_measurements: InspectionMeasurement[] = [
        ...(task.independent_measurement ? [task.independent_measurement] : []),
        ...(task.criterion?.measurement
          ? [{ ...task.criterion.measurement, authority: 'project_criterion' as const }]
          : []),
      ];
      return {
        id,
        ...task,
        governing_measurements,
        status: currentInspectionStatus(
          task,
          evidence,
          Boolean(verified),
          governing_measurements,
          setting?.proposal?.proposed,
        ),
        evidence: evidence ?? null,
      };
    }
    const scope = task.criterion?.measurement;
    const reading = evidence?.measurement;
    const compatibleUnit = !scope || reading?.unit === scope.unit;
    const measured =
      scope && reading && compatibleUnit
        ? rangeApplies(scope.accepted_range, { min: reading.value, max: reading.value })
        : undefined;
    return {
      id,
      ...task,
      status: !evidence
        ? ('planned' as const)
        : !verified || evidence.state === 'reported'
          ? ('reported' as const)
          : evidence.state === 'adverse' || !valuesAgree || measured === 'blocked'
            ? ('adverse' as const)
            : !compatibleUnit
              ? ('reported' as const)
              : ('verified' as const),
      evidence: evidence ?? null,
    };
  });

  const status = (category: PracticalFinding['category']) =>
    practicalStatus(findings.filter((row) => row.category === category));
  const placement = status('placement');
  const thermal = status('thermal');
  const connection = status('connection');
  const configuration = status('configuration');
  const procurement = status('procurement');
  const practical = practicalStatus(
    findings.filter(
      ({ category }) =>
        category === 'placement' || category === 'connection' || category === 'thermal',
    ),
  );
  return {
    version: current
      ? ('practical-installation-receipt.v2' as const)
      : ('practical-installation-receipt.v1' as const),
    plan_id: plan.id,
    proposed_installation_digest,
    status: {
      placement,
      thermal,
      connection,
      configuration,
      procurement,
      practical,
      commissioning_prerequisites:
        commissioning.length && invalidCriteria.length === 0
          ? ('established' as const)
          : ('unresolved' as const),
      actual_installation_verification: commissioning.some(
        ({ status, requirement }) => status === 'adverse' && requirement === 'mandatory',
      )
        ? ('blocked' as const)
        : commissioning.some(({ requirement }) => requirement === 'mandatory') &&
            invalidCriteria.length === 0 &&
            commissioning.every(
              ({ status, requirement }) => requirement === 'advisory' || status === 'verified',
            )
          ? ('satisfied' as const)
          : ('unresolved' as const),
    },
    equipment,
    conductors,
    return_links: context.topology.return_links ?? [],
    voltage_domains: context.topology.domains,
    bindings: context.topology.bindings,
    physical_edges: context.topology.edges,
    purchasing,
    settings,
    commissioning,
    unresolved_commissioning_criteria: invalidCriteria,
    unbound_commissioning_evidence: [...submitted].flatMap(([id, evidence]) =>
      inspection.has(id) ? [] : [evidence],
    ),
    findings,
  };
}
