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
import { installationPurchasing } from './installation-purchasing.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { passportDigest } from './passport-integrity.js';
import type {
  CommissioningCheck,
  CommissioningCriterion,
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
) {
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
      return {
        id: idKey,
        instance_id: id,
        requirement,
        proposal: proposal ?? null,
        electrical_value: electrical_value ?? null,
        binding_status,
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

  const states = new Map(rows.map(({ id, status }) => [id, status]));
  // Dependencies can span equipment. Only deterioration propagates, so a
  // cycle with exact consistent values can settle, and a rejected setting
  // reaches every electrical premise that depends on it indirectly.
  let changed: boolean;
  do {
    changed = false;
    for (const row of rows) {
      for (const ref of row.proposal?.requires ?? []) {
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

export function evaluatePracticalInstallation(
  context: InstalledSystemContext,
  plan: ProposedInstallation,
) {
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
  const settings = evaluateSettings(context, plan, publications, record);
  const { commissioning: _evidence, ...proposal } = plan;
  // Commit the evaluated physical fit, independently of chronological operating
  // state and of evidence submitted after the proposal was recorded.
  const proposed_installation_digest = passportDigest({
    proposal,
    components: [...publications.keys()].map((id) => {
      const record = context.componentFor(id);
      return { id, component_id: record.id, record_digest: context.digests.get(record.id)! };
    }),
    conductors: conductors.map(({ id, endpoints, leg, edge_ids }) => ({
      id,
      endpoints,
      leg,
      edge_ids,
    })),
    return_links: context.topology.return_links ?? [],
  });
  const inspection = new Map<
    string,
    {
      subject_id: string;
      check: CommissioningCheck;
      requirement: 'mandatory' | 'advisory';
      criterion?: CommissioningCriterion;
    }
  >();
  const inspectionKey = (subject: string, check: string) => JSON.stringify([subject, check]);
  function requireCheck(subject_id: string, check: CommissioningCheck) {
    inspection.set(inspectionKey(subject_id, check), {
      subject_id,
      check,
      requirement: 'mandatory',
    });
  }
  for (const [id, publication] of publications) {
    requireCheck(id, 'orientation');
    requireCheck(id, 'mounting_clearance');
    for (const check of publication?.inspection ?? []) requireCheck(id, check);
  }
  for (const row of conductors) {
    requireCheck(row.id, 'route');
    requireCheck(row.id, row.conductor === 'protective_earth' ? 'pe_continuity' : 'polarity');
    for (const terminal of row.endpoints) {
      const subject = row.id + ':' + terminal.endpoint_id;
      requireCheck(subject, 'terminal');
      if (terminal.installation_requirements?.torque_applicability !== 'not_applicable')
        requireCheck(subject, 'torque');
    }
  }
  for (const circuit of context.topology.installed_circuits ?? [])
    requireCheck(circuit.protective_edge_id, 'protection');
  for (const contextRow of context.topology.bonding_contexts ?? [])
    requireCheck(contextRow.id, 'bonding_isolation');
  for (const setting of settings) requireCheck(setting.id, 'configuration');
  const subjects = new Set([...inspection.values()].map(({ subject_id }) => subject_id));
  const criteria = byKey(
    plan.commissioning_criteria ?? [],
    (row) => inspectionKey(row.subject_id, row.check),
    'commissioning criterion',
  );
  const invalidCriteria: string[] = [];
  for (const [id, criterion] of criteria) {
    if (
      !subjects.has(criterion.subject_id) ||
      !projectWitness(context, criterion.assumption_id) ||
      !criterion.reference.trim() ||
      (criterion.measurement &&
        criterion.measurement.accepted_range.min > criterion.measurement.accepted_range.max)
    ) {
      invalidCriteria.push(id);
      continue;
    }
    // Project preferences may add tasks without weakening inspection
    // requirements derived from the equipment and the electrical topology.
    inspection.set(id, {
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
      !!evidence.reference.trim();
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
    version: 'practical-installation-receipt.v1' as const,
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
