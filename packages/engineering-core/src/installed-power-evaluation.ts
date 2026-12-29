import {
  applicableContactCarry,
  batteryAssemblyBasis,
  batteryPureAxisPermission,
  evaluatePvVoltageBasis,
} from './conditional-engineering.js';
import {
  applicableDirectionalDuty,
  directionalDcRating,
  directionalInstalledAmbient,
  directionalRatingBasis,
  hasDirectionalScope,
} from './directional-dc-conversion.js';
import { missionBatteryLimit } from './mission-storage.js';
import { usesCorrectedFittedOperatingModel } from './fitted-operating-model.js';
import { eventServiceInterval } from './scheduled-service-occurrence.js';
import { verifyInstalledFittedOperation } from './installed-fitted-operating.js';
import type { evaluateInstalledStorageAssembly } from './installed-storage-assembly.js';
import {
  evaluateSourceProtectionCoverage,
  installedFaultConnectivity,
} from './source-protection-coverage.js';
import { evaluateAutomaticDcFaults } from './installed-dc-fault.js';
import { evaluateDcSelectivity } from './installed-dc-selectivity.js';
import { qualifyTestedDcProtectionCombination } from './tested-dc-protection-combination.js';
import { fittedRunEvidence, installedContactTerminations } from './fitted-route-evidence.js';
import { reconcileContactTerminations } from './contact-termination-basis.js';
import type { evaluateInstalledPvArrays } from './installed-pv-array.js';
import { pathPvInputs, reconcilePvPoint } from './installed-pv-reconciliation.js';
import { routedCurrent, type RoutePower } from './routed-current.js';
import type { FunctionalEngineeringResult } from './engineering-functions.js';
import { evaluateCircuitRatingWitness } from './circuit-rating-witness.js';
import { evaluateInstalledCircuits } from './installed-circuit.js';
import {
  electricalStandardsRegistry,
  evaluateStandardsSizing,
  resolveProjectDefault,
  validateProjectDefault,
  validateStandardsPlan,
} from './standards-policy.js';
import { functionalUsesForPath } from './functional-path-use.js';
import { evaluateFunctionalPortRequirement } from './functional-port-evaluation.js';
import {
  passiveDomainStates,
  powerPathDomainStates,
  pureSeriesPortVoltageBasis,
  seriesPortVoltage,
} from './nominal-domain-semantics.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { conversionPowerToCurrent, directPowerToCurrent } from './calculations.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { statusOf, dcKind, includesValue, maximum } from './installed-system-context.js';
import {
  passiveDisconnectWitness,
  logicalElectricalConnections,
  evaluateInstalledConnection,
} from './physical-connections.js';
import { coincidentDcOperatingPoint } from './operating-point-contract.js';
import {
  hasContextualPortLimits,
  portRecommendationInterpretation,
} from './logical-port-recommendations.js';

/** Nominal compatibility and caller-selected directed routes, never architecture generation. */
export const evaluateInstalledPowerTopology = (
  context: InstalledSystemContext,
  functional?: FunctionalEngineeringResult,
  assembly?: ReturnType<typeof evaluateInstalledStorageAssembly>,
  pvArray?: ReturnType<typeof evaluateInstalledPvArrays>,
) => {
  const {
    request,
    topology,
    bindings,
    edges,
    decide,
    derive,
    consume,
    getPort,
    banksByInstance,
    componentFor,
    endpointDomain,
  } = context;
  const separateRecommendations =
    topology.port_constraint_interpretation === portRecommendationInterpretation;
  // Checked once per exact installed edge. A passive switch only gains the
  // contact evidence it owns, and only for the supplied closed-circuit budget.
  const contactStates = new Map<string, { status: PassportStatus; factIds: string[] }>();
  const qualifiedCarryByEdge = new Map<string, number>();
  const fittedRuns = fittedRunEvidence(context);
  const contactBindings = new Map<string, { status: PassportStatus; factIds: string[] }[]>();
  for (const edge of edges.values()) {
    if (edge.kind !== 'conductive' || edge.contact_operating_point === undefined) continue;
    const point = edge.contact_operating_point;
    if (
      !Number.isFinite(point.maximum_voltage_v) ||
      point.maximum_voltage_v <= 0 ||
      !Number.isFinite(point.maximum_continuous_current_a) ||
      point.maximum_continuous_current_a < 0 ||
      !['confirmed', 'unresolved'].includes(point.continuous_rating_applicability) ||
      !request.assumptions.some((a) => a.id === point.assumption_id && a.statement.trim())
    ) {
      throw new TypeError(
        'A passive contact needs a finite operating point and exact project assumption.',
      );
    }
    const from = bindings.get(edge.from);
    const to = bindings.get(edge.to);
    if (
      !from ||
      !to ||
      from.instance_id !== edge.instance_id ||
      to.instance_id !== edge.instance_id
    )
      continue; // The ordinary internal-edge ownership check below rejects this.
    const component = componentFor(edge.instance_id);
    const factIds: string[] = [];
    const role = consume(component, 'product_role', component.product_role, factIds);
    const layout = consume(
      component,
      'physical_connection_model',
      component.physical_connection_model,
      factIds,
    );
    const witness =
      role === 'disconnect' && layout
        ? passiveDisconnectWitness(component, from.port_id, to.port_id)
        : undefined;
    const relation = consume(
      component,
      `conductive_relationships.${edge.relationship_id}`,
      witness?.relationship.id === edge.relationship_id ? witness.relationship : undefined,
      factIds,
    );
    const switching = consume(
      component,
      'switching',
      witness ? component.switching : undefined,
      factIds,
    );
    const rows = relation?.constraints ?? [];
    const validLimit = (x: (typeof rows)[number]) =>
      x.domain === 'dc' &&
      x.value !== undefined &&
      !x.conditions?.length &&
      !x.reference &&
      !x.recovery &&
      !x.range &&
      !x.basis;
    const voltage = rows.filter(
      (x) =>
        validLimit(x) &&
        x.kind === 'absolute_maximum' &&
        x.quantity === 'voltage' &&
        x.unit === 'V',
    );
    const current = rows.filter(
      (x) =>
        validLimit(x) &&
        x.kind === 'continuous_rating' &&
        x.quantity === 'current' &&
        x.unit === 'A',
    );
    const sides = [endpointDomain(from.id), endpointDomain(to.id)];
    // Some published carry ratings depend on cable, terminals or mounting.
    // A current budget is not confirmation that the design meets that basis.
    const declared = component.conditional_engineering;
    const qualified =
      declared === undefined
        ? undefined
        : consume(component, 'conditional_engineering', declared, factIds);
    const conditioned =
      declared?.kind === 'contact_carry' && declared.relationship_id === edge.relationship_id;
    const endpoints = [from, to].flatMap((binding) => {
      const group = layout?.groups.find((g) => g.port_id === binding.port_id);
      const pointId = group?.terminal_ids[0];
      return group?.terminal_ids.length === 1 && pointId
        ? [{ binding_id: binding.id, point_id: pointId }]
        : [];
    });
    const fitted =
      conditioned && qualified?.kind === 'contact_carry'
        ? reconcileContactTerminations(
            qualified,
            point.fitted_basis,
            installedContactTerminations(context, edge, endpoints, fittedRuns),
          )
        : undefined;
    if (fitted)
      decide(
        'contact-terminal-basis:' + edge.id,
        fitted.blocked
          ? 'blocked'
          : fitted.rows.length === 2 && fitted.rows.every((r) => r.compatibility_known)
            ? 'satisfied'
            : 'unresolved',
        'installed_terminal_compatibility',
        'Terminal compatibility and applicable contact capacity are separate.',
        { edge_id: edge.id, terminals: fitted.rows, full_rating_basis: fitted.full_rating },
        factIds,
        [point.assumption_id],
      );
    const carry =
      fitted?.full_rating && conditioned && qualified?.kind === 'contact_carry'
        ? applicableContactCarry(qualified, point.fitted_basis, {
            instance_id: edge.instance_id,
            relationship_id: edge.relationship_id,
            configuration_id: edge.switching_configuration_id,
            closed:
              switching?.configurations.some(
                (c) =>
                  c.id === edge.switching_configuration_id &&
                  c.active_relationship_ids.includes(edge.relationship_id),
              ) === true,
            endpoints,
          })
        : undefined;
    if (carry !== undefined) qualifiedCarryByEdge.set(edge.id, carry);
    const basisConfirmed = conditioned
      ? carry !== undefined
      : point.continuous_rating_applicability === 'confirmed';
    // This is a necessary bound for each selected route, independent of
    // losses. The caller still owns the complete coincident current budget.
    const belowRouteDemand = request.requirements.supplies.some(
      (route) =>
        route.edge_ids.includes(edge.id) &&
        route.required_power_w !== undefined &&
        route.required_power_w / point.maximum_voltage_v > point.maximum_continuous_current_a,
    );
    const ratingFails =
      fitted?.blocked ||
      (qualified?.kind === 'contact_carry' &&
        point.maximum_continuous_current_a > qualified.continuous_a) ||
      voltage.some((x) => point.maximum_voltage_v > x.value!) ||
      (carry !== undefined && point.maximum_continuous_current_a > carry) ||
      (!conditioned &&
        basisConfirmed &&
        current.some((x) => point.maximum_continuous_current_a > x.value!)) ||
      (!!relation && belowRouteDemand);
    const coversNominal = sides.every(
      (d) =>
        d.kind === 'dc' &&
        d.nominal_voltage_v !== undefined &&
        d.nominal_voltage_v > 0 &&
        d.nominal_voltage_v <= point.maximum_voltage_v,
    );
    const status = ratingFails
      ? 'blocked'
      : coversNominal &&
          basisConfirmed &&
          !!switching &&
          !!voltage.length &&
          (conditioned ? carry !== undefined : !!current.length) &&
          voltage.length + current.length === rows.length
        ? 'satisfied'
        : 'unresolved';
    const evaluation = { status, factIds } as const;
    contactStates.set(edge.id, evaluation);
    if (relation)
      for (const binding of [from, to]) {
        const matching = contactBindings.get(binding.id) ?? [];
        // A switch's closed-contact DC voltage maximum is independently
        // applicable to either identified end. Cable size and termination
        // still control carry and the conductive edge, never this voltage.
        if (topology.published_domain_basis === 'logical-domain-evidence.v1' && conditioned) {
          const d = endpointDomain(binding.id);
          const v = d.nominal_voltage_v;
          const ids: string[] = [];
          const owned = consume(
            component,
            'conductive_relationships.' + edge.relationship_id,
            relation,
            ids,
          );
          consume(component, 'physical_connection_model', layout, ids);
          consume(component, 'product_role', role, ids);
          const supported =
            owned &&
            voltage.length === 1 &&
            rows.filter((x) => x.quantity === 'voltage').length === 1 &&
            d.kind === 'dc' &&
            v !== undefined &&
            v > 0;
          matching.push({
            status: !supported ? 'unresolved' : v! <= voltage[0]!.value! ? 'satisfied' : 'blocked',
            factIds: ids,
          });
        } else matching.push(evaluation);
        contactBindings.set(binding.id, matching);
      }
  }
  const functionalPort = (
    instance: string,
    port: string,
    quantity: 'voltage' | 'power' | 'frequency' | 'input_current',
    actual: number,
    powerPathId?: string,
  ) =>
    Number.isFinite(actual)
      ? evaluateFunctionalPortRequirement(
          request.requirements.functional_engineering,
          [...context.instances.values()],
          [...context.components.values()],
          instance,
          port,
          quantity,
          actual,
          context.evaluationContext,
          powerPathId,
        )
      : undefined;
  const bindingStates = new Map<string, PassportStatus>();
  for (const binding of bindings.values()) {
    const component = componentFor(binding.instance_id);
    const port = getPort(binding);
    const domain = endpointDomain(binding.id);
    const factIds: string[] = [];
    const observed = consume(component, `ports.${binding.port_id}`, port, factIds);
    const connection = logicalElectricalConnections(component).find(
      (v) => v.port_id === binding.port_id,
    );
    // Preserve historical bindings. Newly representable unknown physical lead
    // mappings require an installed premise; their logical port stays selectable
    // in Phase 5. Explicit connection witnesses are checked for every category.
    if (
      binding.connection_verification ||
      binding.connection_verification_required ||
      (connection?.conductors.some((c) => c.physical_point_ids.length === 0) &&
        connection.observed_point_ids.length)
    ) {
      const proof = binding.connection_verification;
      if (
        proof &&
        !request.assumptions.some((a) => a.id === proof.assumption_id && a.statement.trim())
      )
        throw new TypeError(
          'Installed connection verification needs an exact installation assumption',
        );
      const layout =
        consume(
          component,
          'physical_connection_model',
          component.physical_connection_model,
          factIds,
        ) ?? consume(component, 'connection_points', component.connection_points, factIds);
      const model = consume(
        component,
        'engineering_profile.functional_model',
        component.engineering_profile?.functional_model,
        factIds,
      );
      // A reviewed terminal grouping on an admitted passive role establishes
      // the conductor functions directly. It does not need an active-function
      // profile that describes conversion or dispatch.
      const passiveLayout =
        !model &&
        !!layout &&
        ['fuse', 'breaker', 'disconnect', 'busbar', 'distribution_panel', 'fuse_holder'].includes(
          consume(component, 'product_role', component.product_role, factIds) ?? '',
        ) &&
        component.physical_connection_model?.groups.some(
          (group) => group.port_id === binding.port_id,
        );
      const result =
        layout && (model || passiveLayout)
          ? evaluateInstalledConnection(component, binding.port_id, proof)
          : {
              status: 'unresolved' as const,
              reason: 'Connection premises require current content authority',
            };
      decide(
        `connection:${binding.id}`,
        result.status,
        'physical_connection_verification',
        result.reason,
        // A fitted witness can outlive its source-owned port interpretation.
        // Keep the unresolved decision portable when there is no connection view.
        { binding, connection: connection ?? null },
        factIds,
        proof ? [proof.assumption_id] : [],
      );
    }
    let portVoltage = observed?.voltage_v;
    const bank = banksByInstance.get(binding.instance_id);
    if (bank && bank.domain_id !== binding.domain_id)
      throw new TypeError('Battery-bank ports must bind the declared bank domain.');
    let memberVoltageMatchesNominal: boolean | undefined;
    const currentSeriesBinding = bank?.port_voltage_basis === pureSeriesPortVoltageBasis;
    if (currentSeriesBinding) {
      const layout =
        topology.storage_assembly?.bank_binding_id === binding.id
          ? context.decisions.find((d) => d.id === 'storage-layout:' + binding.id)
          : undefined;
      const nominal = consume(
        component,
        'electrical.nominal_voltage_v',
        component.electrical?.nominal_voltage_v,
        factIds,
        'V',
      );
      const pure = consume(
        component,
        'battery.pure_axis_permissions',
        component.battery?.pure_axis_permissions,
        factIds,
      );
      const native = portVoltage;
      portVoltage = undefined;
      if (
        layout?.status === 'satisfied' &&
        pure &&
        bank.series_count > 1 &&
        batteryPureAxisPermission(pure, bank.series_count, bank.parallel_count).status ===
          'satisfied' &&
        observed?.domain === 'dc' &&
        !hasContextualPortLimits(observed, separateRecommendations) &&
        typeof nominal === 'number' &&
        native != null
      ) {
        memberVoltageMatchesNominal = includesValue(native, nominal);
        portVoltage = seriesPortVoltage(native, bank.series_count);
        derive(
          `bank-port:${binding.id}`,
          'bankPortVoltageV = unitPortVoltageV * explicitlyPermittedSeriesCount',
          {
            unit_voltage_v: native,
            unit_nominal_voltage_v: nominal,
            series_count: bank.series_count,
          },
          portVoltage,
          'V',
          factIds,
          layout.assumption_ids,
        );
      }
    } else if (bank && bank.series_count > 1) {
      const series = consume(
        component,
        'battery.allowed_series_count',
        component.battery?.allowed_series_count,
        factIds,
      );
      const parallel = consume(
        component,
        'battery.allowed_parallel_count',
        component.battery?.allowed_parallel_count,
        factIds,
      );
      const condition =
        component.conditional_engineering === undefined
          ? undefined
          : consume(
              component,
              'conditional_engineering',
              component.conditional_engineering,
              factIds,
            );
      const physicalAssembly =
        context.topology.storage_assembly?.bank_binding_id === binding.id
          ? context.decisions.find((d) => d.id === 'storage-layout:' + binding.id)
          : undefined;
      if (
        physicalAssembly
          ? physicalAssembly.status !== 'satisfied'
          : component.conditional_engineering?.kind === 'battery_bank'
            ? condition?.kind !== 'battery_bank' ||
              batteryAssemblyBasis(
                condition,
                component.id,
                bank.instance_id,
                bank.series_count,
                bank.parallel_count,
                request.assumptions.some(
                  (a) => a.id === bank.fitted_basis?.assumption_id && a.statement.trim(),
                )
                  ? bank.fitted_basis
                  : undefined,
              ) !== 'satisfied'
            : !series ||
              !parallel ||
              bank.series_count < series.min ||
              bank.series_count > series.max ||
              bank.parallel_count < parallel.min ||
              bank.parallel_count > parallel.max
      )
        portVoltage = undefined;
      else if (typeof portVoltage === 'number') {
        const unitVoltage = portVoltage;
        portVoltage *= bank.series_count;
        derive(
          `bank-port:${binding.id}`,
          'bankPortVoltageV = unitPortVoltageV * explicitlyPermittedSeriesCount',
          { unit_voltage_v: unitVoltage, series_count: bank.series_count },
          portVoltage,
          'V',
          factIds,
        );
      } else portVoltage = undefined;
    }
    const voltageMatches =
      domain.nominal_voltage_v === undefined
        ? undefined
        : includesValue(portVoltage, domain.nominal_voltage_v);
    let state: PassportStatus =
      !observed || voltageMatches === undefined
        ? 'unresolved'
        : voltageMatches && observed.domain === dcKind(domain)
          ? 'satisfied'
          : 'blocked';
    let voltageProof: ReturnType<typeof functionalPort>;
    let frequencyProof: ReturnType<typeof functionalPort>;
    if (
      !currentSeriesBinding &&
      observed &&
      observed.voltage_v === undefined &&
      domain.nominal_voltage_v !== undefined
    ) {
      voltageProof = functionalPort(
        binding.instance_id,
        binding.port_id,
        'voltage',
        domain.nominal_voltage_v,
      );
      if (voltageProof) state = voltageProof.status;
      else {
        const contacts = contactBindings.get(binding.id);
        if (contacts?.length === 1) {
          state = contacts[0]!.status;
          factIds.push(...contacts[0]!.factIds);
        }
      }
    }
    if (memberVoltageMatchesNominal === false) state = 'blocked';
    if (binding.binding_scope === 'pv_series_member') {
      const member = request.requirements.pv_circuits?.some((s) =>
        Object.values(s.module_instances).some((m) =>
          m?.some((m) => m.instance_id === binding.instance_id && m.port_id === binding.port_id),
        ),
      );
      state =
        !member || !observed
          ? 'unresolved'
          : observed.domain === 'dc' && observed.direction === 'output' && domain.kind === 'pv_dc'
            ? 'satisfied'
            : 'blocked';
    }
    if (observed && observed.domain !== dcKind(domain)) state = 'blocked';
    if (domain.kind === 'ac') {
      const frequencyMatches =
        domain.frequency_hz === undefined
          ? undefined
          : includesValue(observed?.frequency_hz, domain.frequency_hz);
      frequencyProof =
        frequencyMatches === undefined
          ? functionalPort(
              binding.instance_id,
              binding.port_id,
              'frequency',
              domain.frequency_hz ?? NaN,
            )
          : undefined;
      state = statusOf([
        state,
        frequencyMatches === undefined
          ? (frequencyProof?.status ?? 'unresolved')
          : frequencyMatches
            ? 'satisfied'
            : 'blocked',
      ]);
    } else if (domain.frequency_hz !== undefined) state = 'blocked';
    // Flat port ratings must not erase constraints with temperature, PV Voc,
    // startup, hysteresis or cross-port context. This bounded nominal proof does
    // not interpret those contexts; their presence prevents a complete assertion.
    if (hasContextualPortLimits(observed, separateRecommendations))
      state = statusOf([state, 'unresolved']);
    const functionalProofs = component.engineering_profile?.source_specification?.assertion_basis
      ? [voltageProof, frequencyProof].filter((proof) => proof !== undefined)
      : [];
    // Source fact IDs belong to the nested functional proof. Passport evidence
    // references resolve through consumed canonical fields in this evaluation.
    if (functionalProofs.length)
      consume(
        component,
        'engineering_profile.functional_model',
        component.engineering_profile?.functional_model,
        factIds,
      );
    if (separateRecommendations)
      for (const constraint of observed?.constraints ?? []) {
        if (constraint.kind !== 'recommended_range' || !constraint.range) continue;
        const { min, max } = constraint.range;
        context.warnings.push({
          code: 'published_port_operating_recommendation',
          instance_id: binding.instance_id,
          message: `Port ${binding.port_id} has a published ${min}–${max} ${constraint.unit} ${constraint.quantity} recommendation. Confirm its applicability to the operating duty.`,
        });
      }
    bindingStates.set(
      binding.id,
      decide(
        `binding:${binding.id}`,
        state,
        state === 'satisfied'
          ? 'port_domain_compatible'
          : state === 'blocked'
            ? 'port_domain_incompatible'
            : 'port_domain_evidence_missing',
        'Port compatibility uses explicit nominal domain and port-specific facts; absent or context-qualified ratings remain unresolved.',
        {
          binding,
          domain,
          ...(functionalProofs.length ? { functional_proofs: functionalProofs } : {}),
        },
        factIds,
      ),
    );
  }

  const standardsPlan = request.requirements.standards_plan;
  if (standardsPlan) validateStandardsPlan(standardsPlan);
  if (request.requirements.project_default_policy)
    validateProjectDefault(request.requirements.project_default_policy);
  // The backend owns policy execution and exact combination hashing. The
  // canonical validator also uses the circuit contracts in the browser.
  const connectivity = topology.automatic_dc_faults
    ? installedFaultConnectivity(context, assembly)
    : undefined;
  const automatic =
    topology.automatic_dc_faults && connectivity
      ? evaluateAutomaticDcFaults(
          context,
          topology.automatic_dc_faults,
          connectivity,
          fittedRuns,
          assembly,
        )
      : undefined;
  const installedCircuits = evaluateInstalledCircuits(
    context,
    evaluateStandardsSizing,
    resolveProjectDefault,
    electricalStandardsRegistry.version,
    (circuit, application, evidence) =>
      qualifyTestedDcProtectionCombination(context, circuit, application, automatic, evidence),
    qualifiedCarryByEdge,
    automatic?.overrides,
    automatic?.prospectiveCases,
  );
  if (automatic) evaluateDcSelectivity(context, automatic, installedCircuits);
  if (standardsPlan) {
    const installedScopeIds = new Set([
      ...[...installedCircuits.values()].map((f) => f.circuit.sizing?.standards_circuit_id),
      ...(topology.ac_system?.requirements.standards_circuits ?? []).map(
        ({ circuit_id }) => circuit_id,
      ),
    ]);
    const missing = standardsPlan.circuits
      .filter((c) => !installedScopeIds.has(c.id))
      .map((c) => c.id);
    if (missing.length)
      decide(
        'unbound-standards-scope',
        'unresolved',
        'standards_scope_unbound',
        'These selected policy scopes still require exact fitted circuits.',
        { registry_version: standardsPlan.registry_version, circuit_ids: missing },
      );
  }
  const edgeStates = new Map<string, PassportStatus>();
  for (const edge of edges.values()) {
    const fromDomain = endpointDomain(edge.from);
    const toDomain = endpointDomain(edge.to);
    const from = bindings.get(edge.from);
    const to = bindings.get(edge.to);
    const factIds: string[] = [];
    const localStates: PassportStatus[] = [];
    for (const binding of [from, to]) if (binding) localStates.push(bindingStates.get(binding.id)!);
    if (edge.kind === 'wire' || edge.kind === 'conductive') {
      localStates.push(...passiveDomainStates(fromDomain, toDomain));
    }
    if (edge.kind === 'wire') {
      if (context.projectDemands.has(edge.from)) localStates.push('blocked');
      // Ports consume or provide power; a wire cannot turn an input port into a
      // source or drive an output-only port. Bus nodes have no invented roles.
      if (from) {
        const port = getPort(from);
        if (
          context.canUse(componentFor(from.instance_id), 'ports.' + from.port_id) &&
          port?.direction === 'input'
        )
          localStates.push('blocked');
      }
      if (to) {
        const port = getPort(to);
        if (
          context.canUse(componentFor(to.instance_id), 'ports.' + to.port_id) &&
          port?.direction === 'output'
        )
          localStates.push('blocked');
      }
    } else {
      const component = componentFor(edge.instance_id);
      if (
        !from ||
        !to ||
        from.instance_id !== edge.instance_id ||
        to.instance_id !== edge.instance_id
      )
        throw new TypeError(
          `Internal edge '${edge.id}' must bind two ports on its exact instance.`,
        );
      if (edge.kind === 'power_path') {
        const path = component.power_paths?.find((entry) => entry.id === edge.power_path_id);
        const observed = consume(component, `power_paths.${edge.power_path_id}`, path, factIds);
        if (!observed) localStates.push('unresolved');
        else if (observed.from_port !== from.port_id || observed.to_port !== to.port_id)
          localStates.push('blocked');
        const profile = component.conditional_engineering;
        if (profile?.kind === 'pv_voltage' && profile.path_id === edge.power_path_id) {
          const rule = consume(component, 'conditional_engineering', profile, factIds);
          if (
            observed &&
            rule?.kind === 'pv_voltage' &&
            from.port_id === rule.input_port_id &&
            to.port_id === rule.battery_port_id
          ) {
            const established = pathPvInputs(context, edge, functional, pvArray);
            const { point, conflict } = reconcilePvPoint(context, edge, established);
            const proof = evaluatePvVoltageBasis(rule, point, {
              instance_id: edge.instance_id,
              pv_binding_id: from.id,
              battery_binding_id: to.id,
              battery_domain_nominal_v: toDomain.nominal_voltage_v,
            });
            const entries = [
              ['operating_state', proof.operation],
              ...(proof.fault_clearance
                ? [['fault_clearance', proof.fault_clearance] as const]
                : []),
              ['absolute_environment', proof.absolute_environment],
              ...(point?.requested_output_a !== 0
                ? ([
                    ['full_output_applicability', proof.full_output_applicability],
                    ['available_power', proof.available_power],
                  ] as const)
                : []),
              [
                'cold_voc',
                (established.maximum_calculated_voc_v ?? 0) > rule.maximum_voc_v
                  ? 'blocked'
                  : proof.voc,
              ],
              ...(conflict ? [['witness_consistency', 'blocked'] as const] : []),
              ['short_circuit_current', proof.isc],
              ['charge_current', proof.output],
              ['battery_class', proof.battery_class],
            ] as const;
            for (const [id, state] of entries) {
              localStates.push(
                decide(
                  'pv-publication:' + edge.id + ':' + id,
                  state,
                  'installed_pv_publication_basis',
                  'Exact terminal operating point and independent PV limits.',
                  {
                    point: edge.pv_voltage_basis ?? null,
                    established,
                    clipping_reference_w: proof.clipping_reference_w,
                    available_above_nominal: proof.available_above_nominal,
                  },
                  factIds,
                ),
              );
            }
          } else localStates.push('unresolved');
        }
        const capability = component.capabilities?.find(
          (entry) => entry.id === path?.capability_id,
        );
        const observedCapability = consume(
          component,
          `capabilities.${path?.capability_id ?? 'missing'}`,
          capability,
          factIds,
        );
        if (
          request.requirements.operating_point &&
          observedCapability &&
          ['inversion', 'ac_transfer', 'charging'].includes(observedCapability.type)
        ) {
          const selectedUse = functionalUsesForPath(
            request.requirements.functional_engineering?.uses.filter(
              (u) => u.instance_id === edge.instance_id,
            ) ?? [],
            component,
            edge.power_path_id,
          );
          const directional = context.conversionPoints.get(edge.id);
          const observedDirection = directional && directionalDcRating(component, observed);
          const mode = observedDirection
            ? directional.mode
            : selectedUse.length === 1
              ? selectedUse[0]!.mode
              : undefined;
          const match =
            mode === undefined
              ? undefined
              : observedCapability.type === 'inversion'
                ? ['inversion', 'inverting'].includes(mode)
                : observedCapability.type === 'ac_transfer'
                  ? mode === 'bypass'
                  : observedCapability.type === 'charging'
                    ? ['charge', 'charging'].includes(mode)
                    : true;
          localStates.push(match === undefined ? 'unresolved' : match ? 'satisfied' : 'blocked');
        }
        if (!observedCapability) localStates.push('unresolved');
        else {
          localStates.push(...powerPathDomainStates(observedCapability.type, fromDomain, toDomain));
        }
        const fromPort = getPort(from);
        const toPort = getPort(to);
        if (
          context.canUse(component, 'power_paths.' + edge.power_path_id) &&
          (fromPort?.direction === 'output' || toPort?.direction === 'input')
        )
          localStates.push('blocked');
        if (
          context.canUse(component, 'product_role') &&
          ['fuse', 'breaker', 'disconnect', 'busbar', 'distribution_panel'].includes(
            component.product_role ?? '',
          )
        )
          localStates.push('blocked');
      } else {
        const fitted = installedCircuits.get(edge.id);
        if (fitted) localStates.push(fitted.status);
        else if (
          component.circuit_protection &&
          component.circuit_protection.kind !== 'fuse_holder'
        )
          localStates.push('unresolved');
        const authoredProtection = consume(
          component,
          'engineering_profile.source_specification.product.role_proposal.protection',
          component.engineering_profile?.source_specification?.product.role_proposal?.protection,
          factIds,
        );
        if (authoredProtection && !fitted) localStates.push('unresolved');
        const relationship = component.conductive_relationships?.find(
          (entry) => entry.id === edge.relationship_id,
        );
        const observed = consume(
          component,
          `conductive_relationships.${edge.relationship_id}`,
          relationship,
          factIds,
        );
        if (!observed) localStates.push('unresolved');
        else {
          const hasPort = (id: string) =>
            observed.participants.some((entry) => entry.kind === 'port' && entry.id === id);
          const contact = contactStates.get(edge.id);
          if (contact) {
            localStates.push(contact.status);
            factIds.push(...contact.factIds);
          } else {
            localStates.push(
              hasPort(from.port_id) && hasPort(to.port_id) ? 'satisfied' : 'unresolved',
            );
          }
          if (!contact && observed.constraints?.length) {
            // A fitted protector's current boundary is already owned by the
            // shared circuit-rating consumer. Exact one-consumer scope avoids
            // treating separate branch currents as a complete shared total.
            const supported =
              observed.constraints.length === 1 &&
              observed.constraints[0]!.kind === 'continuous_rating' &&
              observed.constraints[0]!.quantity === 'current' &&
              observed.constraints[0]!.unit === 'A' &&
              !observed.constraints[0]!.conditions?.length;
            const uses =
              request.requirements.functional_engineering?.uses.filter(
                (u) =>
                  u.circuit_protection?.protective_instance_id === edge.instance_id &&
                  u.circuit_protection.relationship_id === edge.relationship_id,
              ) ?? [];
            const u = uses.length === 1 ? uses[0] : undefined;
            const attached = request.requirements.supplies.filter((s) =>
              s.edge_ids.includes(edge.id),
            );
            const terminalOwned = (s: (typeof attached)[number]) =>
              !!u && [s.from, s.to].some((id) => bindings.get(id)?.instance_id === u.instance_id);
            // A witness elsewhere in the installation cannot rate this edge.
            // Restrict this initial consumer to a single direct terminal route;
            // branch/shared circuits still need their own complete current proof.
            const exactTerminalRoute =
              attached.length === 1 &&
              attached.every(terminalOwned) &&
              request.requirements.supplies.filter(terminalOwned).every((s) =>
                s.edge_ids.some((id) => {
                  const same = edges.get(id);
                  return (
                    same?.kind === 'conductive' &&
                    same.instance_id === edge.instance_id &&
                    same.relationship_id === edge.relationship_id
                  );
                }),
              );
            const proof =
              supported && u && exactTerminalRoute
                ? evaluateCircuitRatingWitness(
                    u.circuit_protection,
                    u.direction === 'reverse' ? u.input_voltage_v : u.output_voltage_v,
                    u.current_a,
                    [...context.instances.values()],
                    [...context.components.values()],
                  )
                : undefined;
            localStates.push(
              proof?.supported === true
                ? 'satisfied'
                : proof?.supported === false
                  ? 'blocked'
                  : 'unresolved',
            );
          }
        }
        const switching = consume(component, 'switching', component.switching, factIds);
        if (
          context.canUse(component, 'product_role') &&
          component.product_role === 'disconnect' &&
          !switching?.controlled_relationship_ids.includes(edge.relationship_id)
        ) {
          // A relationship's existence does not establish a disconnect's closed
          // installed state. Missing control/configuration evidence is unknown.
          localStates.push('unresolved');
        }
        if (component.switching?.controlled_relationship_ids.includes(edge.relationship_id)) {
          const configuration = switching?.configurations.find(
            (entry) => entry.id === edge.switching_configuration_id,
          );
          localStates.push(
            !configuration
              ? 'unresolved'
              : configuration.active_relationship_ids.includes(edge.relationship_id)
                ? 'satisfied'
                : 'blocked',
          );
        } else if (edge.switching_configuration_id !== undefined) localStates.push('unresolved');
      }
    }
    edgeStates.set(
      edge.id,
      decide(
        `edge:${edge.id}`,
        statusOf(localStates),
        'installed_edge',
        'Directed continuity requires exact endpoints, compatible domains and canonical internal relationships.',
        edge,
        factIds,
      ),
    );
  }

  const resolveExposures =
    context.topology.source_protection?.resolve_exposed_zones === 'exact_source_coverage';
  if (resolveExposures) {
    const coverage = evaluateSourceProtectionCoverage(
      context,
      installedCircuits,
      fittedRuns,
      assembly,
      automatic,
      connectivity,
    );
    for (const [id, proof] of installedCircuits) {
      if (!proof.deferred_exposures) continue;
      const checks = proof.deferred_exposures.flatMap<{
        status: PassportStatus;
        decision_id: string;
        wire_edge_id?: string;
        protective_edge_id?: string;
      }>((edgeId) => {
        const upstream =
          topology.fitted_route_realization?.version === 'fitted-route-refinement.v2'
            ? installedCircuits.get(edgeId)
            : undefined;
        if (upstream) {
          // Every upstream wire still has its own source-coverage obligation.
          // A series contact separately contributes its device and sizing checks.
          return [
            {
              protective_edge_id: edgeId,
              decision_id: 'installed-sizing:' + edgeId,
              status: statusOf([
                upstream.status,
                upstream.sizing,
                upstream.deferred_exposures?.every((id) => proof.deferred_exposures!.includes(id))
                  ? 'satisfied'
                  : upstream.zone,
              ]),
            },
          ];
        }
        return (
          coverage.get(edgeId) ?? [
            { status: 'unresolved' as const, decision_id: 'no_source_coverage:' + edgeId },
          ]
        ).map((check) => ({ wire_edge_id: edgeId, ...check }));
      });
      const status = statusOf(checks.map((check) => check.status));
      installedCircuits.set(id, { ...proof, zone: status });
      const index = context.decisions.findIndex(
        (decision) => decision.id === 'installed-zone:' + id,
      );
      const original = context.decisions[index]!;
      context.decisions[index] = {
        ...original,
        status,
        output: { deferred_exposures: proof.deferred_exposures, source_coverage: checks },
      };
    }
  }
  const sourcePowers = new Map<string, (number | undefined)[]>();
  const routedSources: RoutePower[] = [];
  const routedEdges = new Map<string, RoutePower[]>();
  const pathPowers = new Map<string, (number | undefined)[]>();
  const currentCoincidence =
    request.requirements.operating_point?.version === coincidentDcOperatingPoint;
  const converterInputs = new Map<
    string,
    {
      voltage_v: number;
      power_w: number;
      current_a: number;
    }[]
  >();
  for (const supply of request.requirements.supplies) {
    endpointDomain(supply.from);
    endpointDomain(supply.to);
    const states: PassportStatus[] = [];
    const factIds: string[] = [];
    let cursor = supply.from;
    const visited = new Set([cursor]);
    for (const id of supply.edge_ids) {
      const edge = edges.get(id);
      if (!edge) throw new TypeError(`Supply '${supply.id}' references missing edge '${id}'.`);
      if (edge.from !== cursor || visited.has(edge.to)) states.push('blocked');
      cursor = edge.to;
      visited.add(cursor);
      states.push(edgeStates.get(id)!);
    }
    // Propagate one explicitly requested output demand backwards through the
    // selected route. Loss/current observations require a single-path DC device
    // with reviewed efficiency; a product-global efficiency on a multi-function
    // device cannot silently become a path-specific charging/inversion fact.
    let requiredPower = supply.required_power_w;
    const checkKnownPortLimits = (
      endpoint: string,
      powerW: number,
      edgeId: string,
      side: 'from' | 'to',
    ) => {
      const binding = bindings.get(endpoint);
      if (!binding) return;
      const component = componentFor(binding.instance_id);
      const port = getPort(binding);
      const domain = endpointDomain(endpoint);
      const powerLimit = maximum(
        consume(component, `ports.${binding.port_id}.power_w`, port?.power_w, factIds, 'W'),
      );
      if (powerLimit !== undefined) states.push(powerW <= powerLimit ? 'satisfied' : 'blocked');
      const currentLimit = maximum(
        consume(component, `ports.${binding.port_id}.current_a`, port?.current_a, factIds, 'A'),
      );
      if (currentLimit === undefined) return;
      if (dcKind(domain) !== 'dc' || domain.nominal_voltage_v === undefined) {
        states.push('unresolved');
        return;
      }
      // Independent published current limits cannot be erased by a larger power
      // rating. This is a DC nominal-point lower-bound demand, not ampacity or
      // loss-inclusive delivered current; AC current needs separate PF evidence.
      const current = directPowerToCurrent({ powerW, voltageV: domain.nominal_voltage_v });
      if (!current.ok) {
        states.push('blocked');
        return;
      }
      derive(
        `port-current:${supply.id}:${edgeId}:${side}`,
        'nominalPointCurrentA = requestedPointPowerW / nominalVoltageV (DC; conductor losses not modeled)',
        current.value,
        current.value.currentA,
        'A',
        factIds,
      );
      states.push(current.value.currentA <= currentLimit ? 'satisfied' : 'blocked');
    };
    for (const id of [...supply.edge_ids].reverse()) {
      const edge = edges.get(id)!;
      const fitted = installedCircuits.get(id);
      if (supply.required_power_w !== undefined) {
        const rows = routedEdges.get(id) ?? [];
        rows.push({
          route_id: supply.id,
          source_endpoint_id: supply.from,
          demand_endpoint_id: supply.to,
          watts: requiredPower ?? null,
        });
        routedEdges.set(id, rows);
      }
      if (fitted) {
        states.push(fitted.zone, fitted.sizing);
        const circuit = fitted.circuit;
        const ac = endpointDomain(edge.from).kind === 'ac';
        // This contract supports a single exclusive branch. Other occurrences
        // can share a current path and require independent aggregation proof.
        const exclusive =
          request.requirements.supplies.filter(
            (route) =>
              route.edge_ids.includes(id) ||
              circuit.runs.some((run) => route.edge_ids.includes(run.wire_edge_id)),
          ).length === 1;
        const factor = ac ? (circuit.ac?.phases === 1 ? circuit.ac.minimum_load_pf : undefined) : 1;
        const amps =
          requiredPower !== undefined && factor !== undefined && exclusive
            ? requiredPower / (circuit.working_voltage_v.min * factor)
            : undefined;
        if (exclusive || !request.requirements.operating_point)
          states.push(
            decide(
              `supply:${supply.id}:${id}:circuit-demand`,
              amps === undefined
                ? 'unresolved'
                : amps <= circuit.continuous_load_a
                  ? 'satisfied'
                  : 'blocked',
              'installed_circuit_demand',
              'Fitted current envelope must cover actual routed demand at minimum operating voltage. Shared routes need an aggregate current witness.',
              {
                required_power_w: requiredPower ?? null,
                required_current_a: amps ?? null,
                design_current_a: circuit.continuous_load_a,
              },
              [],
              [circuit.assumption_id],
            ),
          );
      }
      if (edge.kind === 'power_path')
        pathPowers.set(edge.id, [...(pathPowers.get(edge.id) ?? []), requiredPower]);
      if (requiredPower === undefined) continue;
      if (edgeStates.get(id) !== 'satisfied' && !request.requirements.operating_point) {
        requiredPower = undefined;
        continue;
      }
      checkKnownPortLimits(edge.to, requiredPower, id, 'to');
      if (edge.kind !== 'power_path') {
        checkKnownPortLimits(edge.from, requiredPower, id, 'from');
        continue;
      }
      const component = componentFor(edge.instance_id);
      const inputBinding = bindings.get(edge.from)!;
      const outputBinding = bindings.get(edge.to)!;
      const inputDomain = endpointDomain(edge.from);
      const outputDomain = endpointDomain(edge.to);
      const outputPort = getPort(outputBinding);
      const rating = consume(
        component,
        `ports.${outputBinding.port_id}.power_w`,
        outputPort?.power_w,
        factIds,
        'W',
      );
      const limit = maximum(rating);
      states.push(
        limit === undefined
          ? (functionalPort(edge.instance_id, outputBinding.port_id, 'power', requiredPower)
              ?.status ?? 'unresolved')
          : requiredPower <= limit
            ? 'satisfied'
            : 'blocked',
      );
      const rawUses = request.requirements.functional_engineering?.uses.filter(
        (u) =>
          u.instance_id === edge.instance_id &&
          component.engineering_profile?.functional_model?.functions.some(
            (f) =>
              f.id === u.function_id &&
              f.interfaces.some((i) => i.port_id === inputBinding.port_id) &&
              f.interfaces.some((i) => i.port_id === outputBinding.port_id),
          ),
      );
      const explicitUse = functionalUsesForPath(rawUses ?? [], component, edge.power_path_id);
      // AC transfer is a passive same-voltage/frequency path, not a DC
      // converter. Its current and power-factor budgets are checked by the same
      // qualified transfer consumer; no inversion efficiency is borrowed.
      const isTransfer =
        request.requirements.operating_point &&
        component.capabilities?.some(
          (c) =>
            c.type === 'ac_transfer' &&
            component.power_paths?.some(
              (p) => p.id === edge.power_path_id && p.capability_id === c.id,
            ),
        );
      const transferUse = explicitUse?.length === 1 ? explicitUse[0] : undefined;
      const transferPoint =
        isTransfer &&
        transferUse?.mode === 'bypass' &&
        transferUse.ac_relationship === 'single_phase' &&
        transferUse.input_voltage_v !== undefined &&
        transferUse.output_voltage_v !== undefined &&
        transferUse.input_voltage_v === transferUse.output_voltage_v &&
        (transferUse.charger_input_a === 0 ||
          (rawUses?.length === 2 &&
            rawUses.some(
              (u) => u.mode === 'charging' && u.power_path_id !== transferUse.power_path_id,
            )));
      if (isTransfer && !transferPoint) {
        states.push('unresolved');
        requiredPower = undefined;
        continue;
      }
      const direction = context.conversionPoints.get(edge.id);
      const exactPath = component.power_paths?.find(
        (path) =>
          path.id === edge.power_path_id &&
          path.from_port === inputBinding.port_id &&
          path.to_port === outputBinding.port_id,
      );
      const pathRating =
        direction &&
        directionalDcRating(component, exactPath) &&
        consume(component, 'power_paths.' + edge.power_path_id, exactPath, factIds)?.dc_conversion;
      const duty = applicableDirectionalDuty(
        pathRating,
        directionalInstalledAmbient(context, direction),
      );
      const currentScope = !!duty?.scope.length;
      const operating = explicitUse?.length === 1 ? explicitUse[0] : undefined;
      const sourceVoltage =
        inputDomain.id === supply.from
          ? request.requirements.operating_point?.external_supplies.find(
              ({ domain_id }) => domain_id === supply.from,
            )?.voltage_v
          : undefined;
      const inputV =
        (currentScope ? (operating?.input_voltage_v ?? sourceVoltage) : undefined) ??
        inputDomain.nominal_voltage_v;
      const outputV =
        (currentScope ? operating?.output_voltage_v : undefined) ?? outputDomain.nominal_voltage_v;
      if (direction) {
        const project = context.assumptions.get(direction.assumption_id);
        const sourceDomain = direction.external_source_domain_id;
        const alias = context.topology.source_protection?.external_source_bindings?.find(
          (row) => row.domain_id === sourceDomain,
        );
        const sourceBinding = alias && context.bindings.get(alias.binding_id);
        const sourceRecord = sourceBinding && componentFor(sourceBinding.instance_id);
        const blocking =
          sourceBinding &&
          sourceRecord &&
          consume(sourceRecord, 'ports.' + sourceBinding.port_id, getPort(sourceBinding), factIds)
            ?.reverse_input_blocking;
        const isolationKnown =
          !sourceDomain ||
          (sourceBinding?.domain_id === sourceDomain &&
            blocking &&
            sourceRecord?.source_refs?.some(
              (source) =>
                source.id === blocking.source_ref_id &&
                typeof source.content_hash === 'string' &&
                /^sha256:[a-f0-9]{64}$/.test(source.content_hash),
            ));
        const remoteV = direction.mode === 'supply' ? outputV : inputV;
        const known =
          pathRating &&
          duty?.complete &&
          inputV !== undefined &&
          outputV !== undefined &&
          project?.origin === 'project' &&
          project.statement.trim() &&
          direction.source_separation === 'confirmed' &&
          isolationKnown;
        const applicable = duty?.applicable;
        const actualW = applicable?.efficiency_fraction
          ? requiredPower / applicable.efficiency_fraction
          : undefined;
        const currentRating = topology.directional_rating_basis === directionalRatingBasis;
        const reverseExcess =
          sourceDomain !== undefined &&
          blocking &&
          isolationKnown &&
          remoteV !== undefined &&
          remoteV > blocking.maximum_voltage_v;
        // A nameplate on this exact directed path can establish a known
        // excess even while source separation or a different port is held.
        const exceeds = (actual: number | undefined, limit: number | undefined) =>
          actual !== undefined && limit !== undefined && actual > limit;
        const exceedsRating =
          pathRating &&
          (pathRating.mode !== direction.mode ||
            (inputV !== undefined &&
              (inputV < pathRating.input_voltage_v.min ||
                inputV > pathRating.input_voltage_v.max ||
                exceeds(
                  actualW === undefined ? undefined : actualW / inputV,
                  applicable?.maximum_input_a,
                ))) ||
            (outputV !== undefined &&
              (outputV < pathRating.output_voltage_v.min ||
                outputV > pathRating.output_voltage_v.max ||
                exceeds(requiredPower / outputV, applicable?.maximum_output_a))) ||
            exceeds(actualW, applicable?.maximum_input_w) ||
            exceeds(requiredPower, applicable?.maximum_output_w));
        const adverse = reverseExcess || exceedsRating || (requiredPower > 0 && !direction.enabled);
        const state =
          adverse && (known || currentRating) ? 'blocked' : known ? 'satisfied' : 'unresolved';
        if (
          currentRating &&
          pathRating &&
          !currentScope &&
          state === 'satisfied' &&
          !context.warnings.some(
            (warning) =>
              warning.code === 'published_directional_rating_conditions_unstated' &&
              warning.instance_id === edge.instance_id,
          )
        )
          context.warnings.push({
            code: 'published_directional_rating_conditions_unstated',
            instance_id: edge.instance_id,
            message:
              'The applicable directed rating states a mode and voltage windows. Additional operating conditions are unstated and may affect actual capability.',
          });
        states.push(
          decide(
            'directional-dc:' + supply.id + ':' + edge.id,
            state,
            'independent_directional_dc_conversion',
            'The exact directed publication and selected operating mode independently govern both voltage and power domains.',
            {
              direction,
              input_voltage_v: inputV ?? null,
              output_voltage_v: outputV ?? null,
              input_power_w: actualW ?? null,
              output_power_w: requiredPower,
              rating: pathRating ?? null,
              ...(currentScope ? { rating_applicability: duty?.scope ?? [] } : {}),
            },
            factIds,
            [
              direction.assumption_id,
              ...(direction.ambient_assumption_id ? [direction.ambient_assumption_id] : []),
            ],
          ),
        );
      }
      if (!direction && exactPath?.dc_conversion && hasDirectionalScope(exactPath.dc_conversion)) {
        states.push(
          decide(
            'directional-dc:' + supply.id + ':' + edge.id,
            'unresolved',
            'independent_directional_dc_conversion',
            'The scoped DC publication needs an exact installed direction and its independent operating conditions.',
            { path_id: exactPath.id },
            factIds,
          ),
        );
        requiredPower = undefined;
        continue;
      }
      const loadedEfficiency =
        explicitUse?.length === 1 ? explicitUse[0]!.efficiency_assumption : undefined;
      const efficiency = pathRating
        ? duty?.applicable.efficiency_fraction
        : loadedEfficiency?.rationale.trim()
          ? loadedEfficiency.fraction
          : consume(
              component,
              'efficiency_fraction',
              component.efficiency_fraction,
              factIds,
              'fraction',
            );
      const activeUse = explicitUse?.length === 1 ? explicitUse[0] : undefined;
      const acCharging =
        request.requirements.operating_point &&
        dcKind(inputDomain) === 'ac' &&
        dcKind(outputDomain) === 'dc' &&
        activeUse?.mode === 'charging' &&
        activeUse.ac_relationship === 'single_phase' &&
        activeUse.input_power_factor !== undefined &&
        activeUse.input_power_factor > 0 &&
        activeUse.input_power_factor <= 1 &&
        component.capabilities?.some(
          (c) =>
            c.type === 'charging' &&
            component.power_paths?.some(
              (p) => p.id === edge.power_path_id && p.capability_id === c.id,
            ),
        );
      const acInputPoint =
        acCharging || (transferPoint && activeUse?.input_power_factor !== undefined);
      if (
        (dcKind(inputDomain) !== 'dc' && !acInputPoint) ||
        (dcKind(outputDomain) !== 'dc' &&
          !(
            request.requirements.operating_point &&
            dcKind(outputDomain) === 'ac' &&
            (isTransfer ||
              component.capabilities?.some(
                (c) =>
                  c.type === 'inversion' &&
                  component.power_paths?.some(
                    (p) => p.id === edge.power_path_id && p.capability_id === c.id,
                  ),
              ))
          )) ||
        (component.power_paths?.length !== 1 &&
          !pathRating &&
          !(request.requirements.operating_point && explicitUse?.length === 1)) ||
        efficiency === undefined ||
        inputDomain.nominal_voltage_v === undefined
      ) {
        states.push('unresolved');
        requiredPower = undefined;
        continue;
      }
      const operatingVoltage = request.requirements.operating_point
        ? ((explicitUse?.length === 1 ? explicitUse[0]!.input_voltage_v : undefined) ??
          request.requirements.operating_point.external_supplies.find(
            (s) => s.domain_id === supply.from,
          )?.voltage_v ??
          inputDomain.nominal_voltage_v)
        : inputDomain.nominal_voltage_v;
      const conversion = conversionPowerToCurrent({
        powerW: requiredPower,
        voltageV: operatingVoltage,
        efficiency,
      });
      if (!conversion.ok) {
        states.push('blocked');
        requiredPower = undefined;
        continue;
      }
      // Single-phase AC real input power has the same efficiency budget, but
      // RMS current additionally requires the explicit input power factor.
      // Neither a DC equation nor an inversion-mode PF supplies that evidence.
      const converted = {
        ...conversion.value,
        currentA: conversion.value.currentA / (acInputPoint ? activeUse!.input_power_factor! : 1),
      };
      if (!Number.isFinite(converted.currentA) || !Number.isFinite(converted.inputPowerW))
        throw new TypeError('Nonfinite conversion budget');
      if (currentCoincidence && inputDomain.kind === 'dc' && outputDomain.kind === 'dc') {
        const rows = converterInputs.get(id) ?? [];
        rows.push({
          voltage_v: operatingVoltage,
          power_w: converted.inputPowerW,
          current_a: converted.currentA,
        });
        converterInputs.set(id, rows);
      }
      derive(
        `conversion:${supply.id}:${id}`,
        acInputPoint
          ? 'inputPowerW = outputPowerW / efficiency; Iac_rms = inputPowerW / (Vac_rms * explicit_input_power_factor)'
          : 'inputPowerW = outputPowerW / efficiency; inputCurrentA = inputPowerW / inputVoltageV',
        {
          ...converted,
          ...(acInputPoint ? { input_power_factor: activeUse!.input_power_factor! } : {}),
        },
        converted,
        'W,A',
        factIds,
      );
      const inputPort = getPort(inputBinding);
      const inputRating = consume(
        component,
        `ports.${inputBinding.port_id}.current_a`,
        inputPort?.current_a,
        factIds,
        'A',
      );
      const inputLimit = maximum(inputRating);
      const functionalInput = functionalPort(
        edge.instance_id,
        inputBinding.port_id,
        'input_current',
        converted.currentA,
        edge.power_path_id,
      );
      // A qualified delivered-power promise at this input voltage establishes
      // supported conversion at that point, without fabricating an unpublished
      // input-current ceiling. The explicit point source budget still has to
      // supply the loss-inclusive current. Any retained input-ceiling assertion,
      // including an unqualified/held one, prevents this narrower proof.
      const noInputCeiling = !component.engineering_profile?.source_specification?.facts.some(
        (f) => f.quantity === 'input_current_max',
      );
      const guaranteedPoint =
        request.requirements.operating_point &&
        noInputCeiling &&
        explicitUse?.length === 1 &&
        component.engineering_profile?.functional_model?.functions.some(
          (f) => f.kind === 'dc_converter' && f.id === explicitUse[0]!.function_id,
        ) &&
        functionalPort(edge.instance_id, outputBinding.port_id, 'power', requiredPower)?.status ===
          'satisfied' &&
        functionalPort(
          edge.instance_id,
          inputBinding.port_id,
          'voltage',
          inputDomain.nominal_voltage_v,
        )?.status === 'satisfied';
      if (inputLimit === undefined && guaranteedPoint)
        decide(
          'qualified-input-budget:' + supply.id + ':' + id,
          'satisfied',
          'qualified_operating_point_input',
          'Qualified output envelope and input voltage support this conversion point; computed input draw is checked against explicit upstream capacity. No unpublished manufacturer input ceiling is asserted',
          {
            instance_id: edge.instance_id,
            input_current_a: converted.currentA,
            input_ceiling: 'not_asserted',
            efficiency_origin: 'explicit_loaded_assumption',
          },
          factIds,
        );
      states.push(
        inputLimit === undefined
          ? (functionalInput?.status ?? (guaranteedPoint ? 'satisfied' : 'unresolved'))
          : converted.currentA <= inputLimit
            ? 'satisfied'
            : 'blocked',
      );
      requiredPower = converted.inputPowerW;
      checkKnownPortLimits(edge.from, requiredPower, id, 'from');
    }
    // Storage connectivity routes without an asserted power are alternatives,
    // not additional coincident loads. Unknown demanded routes still retain
    // their undefined loss-inclusive power and prevent a partial budget YES.
    if (supply.required_power_w !== undefined) {
      sourcePowers.set(supply.from, [...(sourcePowers.get(supply.from) ?? []), requiredPower]);
      routedSources.push({
        route_id: supply.id,
        source_endpoint_id: supply.from,
        demand_endpoint_id: supply.to,
        watts: requiredPower ?? null,
      });
    }
    if (cursor !== supply.to || supply.edge_ids.length === 0) states.push('blocked');
    // Isolation records are preserved in snapshots, but a complete installed
    // isolation assertion also requires separation across all parallel routes.
    // This nominal route proof deliberately leaves that assertion unresolved.
    if (supply.requires_isolation === true) {
      const paths = supply.edge_ids
        .map((id) => edges.get(id))
        .filter((edge) => edge?.kind === 'power_path');
      const exact = paths.length === 1 ? paths[0] : undefined;
      const point = exact && context.conversionPoints.get(exact.id);
      if (exact?.kind === 'power_path' && point?.external_source_domain_id) {
        const record = componentFor(exact.instance_id);
        const path = record.power_paths?.find((row) => row.id === exact.power_path_id);
        const isolated = consume(
          record,
          'power_paths.' + exact.power_path_id,
          path,
          factIds,
        )?.isolated;
        states.push(
          decide(
            'directional-isolation:' + supply.id,
            isolated === undefined ? 'unresolved' : isolated ? 'satisfied' : 'blocked',
            'bounded_directional_dc_isolation',
            'The isolated exact directed converter is the only cross-domain path in this fitted route.',
            {
              path_id: exact.power_path_id,
              instance_id: exact.instance_id,
              isolated: isolated ?? null,
            },
            factIds,
          ),
        );
      } else states.push('unresolved');
    }
    decide(
      `supply:${supply.id}`,
      statusOf(states),
      'supply_route',
      request.requirements.operating_point
        ? 'Explicit simultaneous point: planned powers/loaded losses are calculated separately from source-authorized hardware feasibility.'
        : 'Only the caller-selected ordered directed route is evaluated; isolation and shared capacity need separate operating context.',
      supply,
      factIds,
    );
  }
  if (request.requirements.operating_point) {
    for (const [id, demands] of pathPowers) {
      const edge = edges.get(id)!;
      if (edge.kind !== 'power_path') continue;
      const uses = functionalUsesForPath(
        request.requirements.functional_engineering?.uses.filter(
          (u) => u.instance_id === edge.instance_id,
        ) ?? [],
        componentFor(edge.instance_id),
        edge.power_path_id,
      );
      // Legacy scalar point paths need no invented functional use. When an
      // actual functional output point is declared, it must describe this exact
      // simultaneous route total, including downstream loaded losses.
      if (uses.length !== 1) continue;
      const total = demands.every((p) => p !== undefined)
        ? (demands as number[]).reduce((a, b) => a + b, 0)
        : undefined;
      const declared = uses[0]!.output_power_w;
      // One relative binary64 rounding unit is encoding tolerance only, matching
      // the existing bus equation; this never widens a manufacturer rating.
      const tolerance =
        total === undefined || declared === undefined
          ? undefined
          : Number.EPSILON * Math.max(1, Math.abs(total), Math.abs(declared));
      decide(
        'operating-dispatch:' + id,
        total === undefined || declared === undefined
          ? 'unresolved'
          : Math.abs(total - declared) <= tolerance!
            ? 'satisfied'
            : 'blocked',
        'explicit_function_dispatch',
        'The declared actual functional output point must equal the complete coincident route total; a reserved capacity budget is not an actual dispatch',
        {
          edge_id: id,
          instance_id: edge.instance_id,
          required_output_w: total ?? null,
          declared_output_w: declared ?? null,
          rounding_unit_w: tolerance ?? null,
        },
      );
    }
  }
  for (const supply of request.requirements.operating_point?.external_supplies ?? []) {
    const points = sourcePowers.get(supply.domain_id) ?? [];
    const complete = points.length > 0 && points.every((p) => p !== undefined);
    const power = complete ? (points as number[]).reduce((a, b) => a + b, 0) : undefined;
    const sourceDomain = context.domains.get(supply.domain_id);
    const knownPower = points
      .filter((p): p is number => p !== undefined)
      .reduce((a, b) => a + b, 0);
    let current = power === undefined ? undefined : power / supply.voltage_v;
    if (sourceDomain?.kind === 'ac') {
      const routes = request.requirements.supplies.filter(
        (s) => s.from === supply.domain_id && s.required_power_w !== undefined,
      );
      const factors = routes.map((s) => {
        const path = s.edge_ids.map((id) => edges.get(id)).find((e) => e?.kind === 'power_path');
        const uses =
          path && path.kind === 'power_path'
            ? functionalUsesForPath(
                request.requirements.functional_engineering?.uses.filter(
                  (u) => u.instance_id === path.instance_id,
                ) ?? [],
                componentFor(path.instance_id),
                path.power_path_id,
              )
            : [];
        return uses?.length === 1 ? uses[0]!.input_power_factor : undefined;
      });
      current =
        power !== undefined &&
        factors.length === points.length &&
        factors.every((p) => p !== undefined && p > 0 && p <= 1)
          ? (points as number[]).reduce((n, p, i) => n + p / (supply.voltage_v * factors[i]!), 0)
          : undefined;
    }
    if (!Number.isFinite(knownPower) || (current !== undefined && !Number.isFinite(current)))
      throw new TypeError('Nonfinite operating source budget');
    for (const route of request.requirements.supplies.filter((s) => s.from === supply.domain_id)) {
      const first = route.edge_ids.map((id) => edges.get(id)).find((e) => e?.kind === 'power_path');
      const uses =
        first?.kind === 'power_path'
          ? functionalUsesForPath(
              request.requirements.functional_engineering?.uses.filter(
                (u) => u.instance_id === first.instance_id,
              ) ?? [],
              componentFor(first.instance_id),
              first.power_path_id,
            )
          : [];
      if (uses?.length === 1)
        decide(
          'operating-source-voltage:' + route.id,
          uses[0]!.input_voltage_v === supply.voltage_v ? 'satisfied' : 'unresolved',
          'operating_source_voltage_point',
          'A direct source boundary must match its declared converter input point; a different voltage requires an explicit conductor/drop model, not a silent nominal-class substitution',
          {
            source_voltage_v: supply.voltage_v,
            function_input_v: uses[0]!.input_voltage_v ?? null,
          },
        );
    }
    decide(
      'operating-source:' + supply.domain_id,
      knownPower > supply.power_limit_w ||
        (current !== undefined && current > supply.current_limit_a)
        ? 'blocked'
        : power === undefined || current === undefined
          ? 'unresolved'
          : 'satisfied',
      'explicit_instantaneous_source_budget',
      'Every simultaneous route input, including modeled conversion losses, must fit the declared project boundary; no duration or published source rating is inferred',
      { ...supply, input_power_w: power ?? null, input_current_a: current ?? null },
      [],
      [supply.assumption_id],
    );
  }
  if (request.requirements.operating_point) {
    for (const bank of request.requirements.battery_banks) {
      const outgoing = sourcePowers.get(bank.domain_id) ?? [];
      const incoming = request.requirements.supplies.filter(
        (s) =>
          s.to === bank.domain_id &&
          !request.requirements.battery_banks.some(
            (b) => context.bindings.get(s.from)?.instance_id === b.instance_id,
          ),
      );
      // The instantaneous contract requires an exact list of coincident project
      // loads. Its explicitly empty list supports a charge-only balance when
      // a route actually declares delivery to this bank's bus. For any listed
      // loads, an absent routed total remains unknown.
      const chargeOnly =
        request.requirements.operating_point.coincident_load_ids.length === 0 &&
        (incoming.length > 0 || context.topology.dc_dispatch?.mission_basis !== undefined);
      const complete =
        (outgoing.length > 0 || chargeOnly) &&
        outgoing.every((p) => p !== undefined) &&
        incoming.every((s) => s.required_power_w !== undefined);
      const fittedDispatch = context.topology.dc_dispatch?.fitted_operating;
      const adjustment = fittedDispatch?.house_adjustment_w ?? 0;
      const required = complete
        ? (outgoing as number[]).reduce((a, b) => a + b, adjustment) -
          incoming.reduce((n, s) => n + s.required_power_w!, 0)
        : undefined;
      const uses =
        request.requirements.functional_engineering?.uses.filter(
          (u) => u.instance_id === bank.instance_id,
        ) ?? [];
      const use = uses.length === 1 ? uses[0] : undefined;
      const voltage = use?.direction === 'reverse' ? use.input_voltage_v : use?.output_voltage_v;
      const physical = context.topology.storage_assembly;
      const aggregate =
        physical && context.bindings.get(physical.bank_binding_id)?.instance_id === bank.instance_id
          ? physical.point
          : undefined;
      const dispatch = context.topology.dc_dispatch;
      const bankVolts = endpointDomain(bank.domain_id).nominal_voltage_v;
      const basis =
        dispatch?.version === 'installed-dc-dispatch.v1' ? undefined : dispatch?.mission_basis;
      let missionDischargeStatus: PassportStatus | undefined;
      if (basis) {
        const record = componentFor(bank.instance_id);
        const port = [...bindings.values()].find(
          (entry) => entry.instance_id === bank.instance_id && entry.domain_id === bank.domain_id,
        );
        const facts: string[] = [];
        consume(record, 'battery_discharge_service', record.battery_discharge_service, facts);
        const enforcePortCurrent = usesCorrectedFittedOperatingModel(
          fittedDispatch?.basis?.operating_model,
        );
        if ((enforcePortCurrent || record.battery_discharge_service?.fitted_limit_version) && port)
          consume(record, 'ports', record.ports, facts);
        const event = context.topology.ac_system?.fitted_operating?.scheduled_event;
        const service =
          event &&
          context.topology.ac_system?.requirements.loads.find(({ id }) => id === event.load_id)
            ?.startup;
        const serviceInterval =
          service?.kind === 'event'
            ? eventServiceInterval(service.minimum_repeat_interval_s, event)
            : undefined;
        const limit =
          bankVolts === undefined || !port
            ? undefined
            : missionBatteryLimit(record, {
                port_id: port.port_id,
                enforce_port_current_limit: enforcePortCurrent,
                ...(basis.cell_temperature_c === undefined
                  ? {}
                  : { cell_temperature_c: basis.cell_temperature_c }),
                ...(basis.bms_discharge_permission === undefined
                  ? {}
                  : { bms_discharge_permission: basis.bms_discharge_permission }),
                soc: { min: basis.minimum_soc, max: basis.maximum_soc },
                nominal_bank_voltage_v: bankVolts,
                maximum_feeder_drop_v:
                  dispatch?.version === 'installed-dc-dispatch.v4' ||
                  dispatch?.version === 'installed-dc-dispatch.v5'
                    ? 0
                    : basis.maximum_feeder_drop_v,
                ...(event?.status === 'satisfied' && service?.kind === 'event'
                  ? {
                      timed: {
                        duration_s: service.duration_s,
                        ...(serviceInterval === undefined
                          ? {}
                          : { minimum_repeat_interval_s: serviceInterval }),
                      },
                    }
                  : {}),
                series_count: bank.series_count,
                active_strings: aggregate?.active_string_ids.length ?? 1,
                ...(aggregate?.maximum_string_fraction === undefined
                  ? {}
                  : {
                      maximum_string_fraction: aggregate.maximum_string_fraction,
                    }),
              });
        for (const warning of limit?.rating_applicability?.warnings ?? [])
          context.warnings.push({
            ...warning,
            instance_id: bank.instance_id,
          });
        const delivered = dispatch!.storage_current_a * (bankVolts ?? 0);
        const memberShare =
          aggregate?.maximum_string_fraction ??
          ((aggregate?.active_string_ids.length ?? 1) === 1 ? 1 : undefined);
        const exceedsAbsolutePort =
          limit?.rating_applicability &&
          limit.logical_port_ceiling_a !== undefined &&
          memberShare !== undefined &&
          dispatch!.storage_current_a * memberShare > limit.logical_port_ceiling_a;
        const needed = required === undefined ? undefined : Math.max(0, required);
        const unit = Number.EPSILON * Math.max(1, Math.abs(delivered), needed ?? 0);
        const status = exceedsAbsolutePort
          ? 'blocked'
          : needed === 0 || dispatch!.discharge_enabled === false
            ? 'satisfied'
            : needed === undefined || !limit
              ? 'unresolved'
              : limit.rating_applicability && limit.status === 'unresolved'
                ? 'unresolved'
                : limit.timed_circuit_evidence_holds_below_w !== undefined &&
                    Math.max(delivered, needed) > limit.maximum_bus_w + unit &&
                    Math.max(delivered, needed) <= limit.timed_circuit_evidence_holds_below_w + unit
                  ? 'unresolved'
                  : delivered > limit.maximum_bus_w + unit
                    ? 'blocked'
                    : limit.status === 'unresolved'
                      ? 'unresolved'
                      : needed > limit.maximum_bus_w + unit && basis.unestablished_source_ids.length
                        ? 'unresolved'
                        : limit.status === 'blocked' || needed > limit.maximum_bus_w + unit
                          ? 'blocked'
                          : 'satisfied';
        missionDischargeStatus = status;
        decide(
          'mission-battery-discharge:' + bank.id,
          status,
          'mission_battery_continuous_discharge',
          'The declared DC demand and delivered battery power are checked against the applicable exact member and fitted assembly discharge limit.',
          {
            limit: limit ?? null,
            requested_bus_w: needed ?? null,
            delivered_bus_w: Math.max(0, delivered),
            basis,
          },
          facts,
          [dispatch!.assumption_id],
        );
      }
      const actual = aggregate
        ? aggregate.current_a * aggregate.terminal_voltage_v
        : dispatch && bankVolts !== undefined
          ? dispatch.storage_current_a * bankVolts
          : use?.current_a === undefined || voltage === undefined
            ? undefined
            : voltage * use.current_a * (use.direction === 'reverse' ? -1 : 1);
      const tolerance =
        required === undefined || actual === undefined
          ? undefined
          : Number.EPSILON *
            Math.max(
              1,
              Math.abs(required),
              Math.abs(actual),
              ...outgoing.filter((p): p is number => p !== undefined),
            );
      const deficit = dispatch ? dispatch.requested_load_w - dispatch.delivered_load_w : 0;
      const deliveryAssumption = dispatch
        ? context.assumptions.get(dispatch.assumption_id)
        : undefined;
      const deliveryValid =
        !dispatch ||
        (deliveryAssumption?.origin === 'project' && deliveryAssumption.statement.trim());
      const declaredLoads = complete
        ? (outgoing as number[]).reduce((total, value) => total + value, adjustment)
        : undefined;
      const mismatchedDelivery =
        !!dispatch &&
        declaredLoads !== undefined &&
        (Math.abs(declaredLoads - dispatch.requested_load_w) > (tolerance ?? 0) ||
          (aggregate !== undefined && aggregate.current_a !== dispatch.storage_current_a) ||
          (dispatch.discharge_enabled === false && dispatch.storage_current_a > 0));
      if (
        dispatch?.version === 'installed-dc-dispatch.v4' ||
        dispatch?.version === 'installed-dc-dispatch.v5'
      ) {
        const source = fittedDispatch && context.assumptions.get(fittedDispatch.assumption_id);
        let finding: string | undefined;
        const feederProof =
          topology.fitted_route_realization?.version === 'fitted-route-refinement.v2';
        const protectionDuty = feederProof
          ? new Map(
              [...installedCircuits].map(([id, proof]) => [
                id,
                {
                  continuous_limit_a:
                    proof.protection_application?.application.continuous_a ?? null,
                  fitted_design_limit_a: proof.circuit.continuous_load_a,
                },
              ]),
            )
          : undefined;
        const contactDuties: Parameters<
          NonNullable<Parameters<typeof verifyInstalledFittedOperation>[3]>
        >[0][] = [];
        const status = verifyInstalledFittedOperation(
          context,
          (issue) => {
            finding = issue;
          },
          protectionDuty,
          (row) => contactDuties.push(row),
        );
        decide(
          'fitted-dc-operating:' + bank.id,
          status,
          'fitted_dc_operating',
          dispatch.version === 'installed-dc-dispatch.v5'
            ? 'The installed operating inventory independently reconciles the required routed sections, terminal loads, source inputs and battery terminal balance.'
            : 'The fitted operating contract carries the house-side circuit and terminal power adjustment.',
          {
            fitted: fittedDispatch ?? null,
            ...(finding ? { finding } : {}),
            ...(feederProof ? { protective_contact_duty: contactDuties } : {}),
          },
          [],
          source && fittedDispatch ? [fittedDispatch.assumption_id] : [],
        );
      }
      decide(
        'operating-bank-balance:' + bank.id,
        !deliveryValid || required === undefined || actual === undefined
          ? 'unresolved'
          : mismatchedDelivery || Math.abs(required - deficit - actual) > tolerance!
            ? 'blocked'
            : deficit !== 0 && !basis
              ? 'blocked'
              : 'satisfied',
        'explicit_operating_bank_balance',
        'Net declared charging power and all coincident load/loss demands must match the explicitly declared battery direction/current/terminal voltage. This project-plan equation grants no BMS, source or autonomy authority.',
        {
          bank: bank.id,
          net_required_w: required ?? null,
          declared_battery_w: actual ?? null,
          outgoing_w: outgoing.map((p) => p ?? null),
          incoming_w: incoming.map((s) => s.required_power_w ?? null),
          rounding_unit_w: tolerance ?? null,
          ...(dispatch
            ? {
                requested_load_w: dispatch.requested_load_w,
                delivered_load_w: dispatch.delivered_load_w,
                unserved_load_w: deficit,
                balance_residual_w:
                  required === undefined || actual === undefined
                    ? null
                    : required - deficit - actual,
                discharge_enabled: dispatch.discharge_enabled ?? null,
              }
            : {}),
        },
        [],
        dispatch ? [dispatch.assumption_id] : [],
      );
      if (basis) {
        decide(
          'mission-delivery:' + bank.id,
          deficit === 0
            ? 'satisfied'
            : basis.unestablished_source_ids.length || missionDischargeStatus === 'unresolved'
              ? 'unresolved'
              : 'blocked',
          'explicit_mission_delivery',
          'Delivered and requested load are distinct. A shortfall remains adverse or unresolved according to the applicable availability premise.',
          {
            bank: bank.id,
            unserved_load_w: deficit,
            unestablished_source_ids: basis.unestablished_source_ids,
            ...(dispatch?.version === 'installed-dc-dispatch.v3'
              ? {
                  delivery_basis:
                    deficit > 0 ? 'diagnostic_partial_supply_bound' : 'modeled_full_demand',
                }
              : {}),
          },
          [],
          [dispatch!.assumption_id],
        );
      }
    }
    for (const supply of request.requirements.supplies) {
      if (!context.domains.has(supply.from)) continue;
      const pvSource = request.requirements.pv_circuits?.some((s) =>
        Object.values(s.module_instances)
          .flatMap((m) => m ?? [])
          .some((m) =>
            [...bindings.values()].some(
              (b) =>
                b.instance_id === m.instance_id &&
                b.domain_id === supply.from &&
                b.binding_scope === 'pv_series_member',
            ),
          ),
      );
      const acCharge =
        context.topology.ac_system &&
        supply.id === 'ac.coupling.charge' &&
        supply.to === request.requirements.house_domain_id &&
        supply.from ===
          (context.topology.ac_system.arrangement === 'combined'
            ? 'ac.combined.dc'
            : 'ac.charger.dc');
      const supplied =
        acCharge ||
        pvSource ||
        request.requirements.operating_point.external_supplies.some(
          (s) => s.domain_id === supply.from,
        ) ||
        request.requirements.battery_banks.some((b) => b.domain_id === supply.from) ||
        request.requirements.supplies.some((s) => s.to === supply.from && s.id !== supply.id);
      if (!supplied)
        decide(
          'operating-source-missing:' + supply.id,
          'unresolved',
          'operating_source_missing',
          'A bus name is not an energy source; an exact external boundary, storage bank or explicit incoming supply is required',
          { supply_id: supply.id, source_domain: supply.from },
        );
    }
  }
  if (request.requirements.supplies.length === 0)
    decide(
      'supply-scope',
      'unresolved',
      'supply_requirements_missing',
      'No explicit source/load route requirements were supplied.',
      {},
    );
  // Individual route powers cannot certify simultaneous shared-path capacity.
  // Preserve this boundary whenever routes share a converter rather than summing
  // loads whose operating simultaneity has not been explicitly modeled.
  const routeUse = new Map<string, number>();
  for (const supply of request.requirements.supplies)
    for (const id of supply.edge_ids)
      if (edges.get(id)?.kind === 'power_path') routeUse.set(id, (routeUse.get(id) ?? 0) + 1);
  for (const [id, count] of routeUse)
    if (count > 1) {
      if (!request.requirements.operating_point) {
        decide(
          'shared:' + id,
          'unresolved',
          'shared_capacity_unresolved',
          'Multiple supplied routes share a converter; concurrency, losses and combined capacity are not asserted.',
          { edge_id: id, route_count: count },
        );
        continue;
      }
      const demands = pathPowers.get(id) ?? [];
      const total =
        demands.length === count && demands.every((p) => p !== undefined)
          ? (demands as number[]).reduce((a, b) => a + b, 0)
          : undefined;
      const edge = edges.get(id)!;
      if (edge.kind !== 'power_path') throw new TypeError('Shared power path identity changed');
      const output = bindings.get(edge.to)!;
      const lower = demands.filter((p): p is number => p !== undefined).reduce((a, b) => a + b, 0);
      if (!Number.isFinite(lower)) throw new TypeError('Nonfinite shared converter budget');
      const proof = functionalPort(edge.instance_id, output.port_id, 'power', total ?? lower);
      const component = componentFor(edge.instance_id);
      const port = getPort(output);
      const facts: string[] = [];
      const scalar = maximum(
        consume(component, 'ports.' + output.port_id + '.power_w', port?.power_w, facts, 'W'),
      );
      if (
        currentCoincidence &&
        endpointDomain(edge.from).kind === 'dc' &&
        endpointDomain(edge.to).kind === 'dc'
      ) {
        const input = bindings.get(edge.from)!;
        const inPort = getPort(input);
        const outputVoltage = endpointDomain(edge.to).nominal_voltage_v;
        const inputRows = converterInputs.get(id) ?? [];
        const inputVoltage = inputRows[0]?.voltage_v;
        const consistentInput =
          inputVoltage !== undefined &&
          inputRows.every(({ voltage_v }) => voltage_v === inputVoltage);
        const outputCurrent = outputVoltage === undefined ? null : lower / outputVoltage;
        const inputPower = consistentInput
          ? inputRows.reduce((sum, row) => sum + row.power_w, 0)
          : null;
        const inputCurrent = consistentInput
          ? inputRows.reduce((sum, row) => sum + row.current_a, 0)
          : null;
        const direction = context.conversionPoints.get(id);
        const path = component.power_paths?.find(
          (entry) =>
            entry.id === edge.power_path_id &&
            entry.from_port === input.port_id &&
            entry.to_port === output.port_id,
        );
        const directed =
          direction &&
          directionalDcRating(component, path) &&
          consume(component, 'power_paths.' + edge.power_path_id, path, facts)?.dc_conversion;
        const directionalDuty = applicableDirectionalDuty(
          directed,
          directionalInstalledAmbient(context, direction),
        );
        const applicable = directionalDuty?.applicable;
        const portLimit = (side: 'input' | 'output', kind: 'power' | 'current') => {
          const binding = side === 'input' ? input : output;
          const logical = side === 'input' ? inPort : port;
          const field = kind === 'power' ? 'power_w' : 'current_a';
          return maximum(
            consume(
              component,
              `ports.${binding.port_id}.${field}`,
              logical?.[field],
              facts,
              kind === 'power' ? 'W' : 'A',
            ),
          );
        };
        const caps = [
          ['output_w', lower, scalar, applicable?.maximum_output_w],
          ['output_a', outputCurrent, portLimit('output', 'current'), applicable?.maximum_output_a],
          ['input_w', inputPower, portLimit('input', 'power'), applicable?.maximum_input_w],
          ['input_a', inputCurrent, portLimit('input', 'current'), applicable?.maximum_input_a],
        ] as const;
        if (caps.some(([, value]) => value !== null && !Number.isFinite(value)))
          throw new TypeError('Nonfinite coincident converter budget');
        const limits = caps.map(([quantity, known_minimum, port_limit, path_limit]) => ({
          quantity,
          known_minimum,
          port_limit: port_limit ?? null,
          path_limit: path_limit ?? null,
        }));
        const overLimit = caps.some(
          ([, value, portLimit, pathLimit]) =>
            value !== null &&
            ((portLimit !== undefined && value > portLimit) ||
              (pathLimit !== undefined && value > pathLimit)),
        );
        const status =
          overLimit || proof?.status === 'blocked'
            ? 'blocked'
            : total === undefined ||
                (directionalDuty && !directionalDuty.complete) ||
                !consistentInput ||
                inputRows.length !== count ||
                outputCurrent === null
              ? 'unresolved'
              : scalar !== undefined || directed || proof?.status === 'satisfied'
                ? 'satisfied'
                : 'unresolved';
        decide(
          'shared:' + id,
          status,
          'simultaneous_shared_capacity',
          'Apply both exact converter ports and any directed path limits to the coincident route total and its loss-inclusive input demand. A partial total can only establish an over-limit result.',
          {
            edge_id: id,
            route_count: count,
            member_power_w: demands.map((p) => p ?? null),
            total_output_w: total ?? null,
            output_voltage_v: outputVoltage ?? null,
            input_voltage_v: consistentInput ? inputVoltage : null,
            converted_route_count: inputRows.length,
            limits,
            functional_proof: proof ?? null,
          },
          facts,
          direction ? [direction.assumption_id] : [],
        );
        continue;
      }
      const status =
        total === undefined
          ? (scalar !== undefined && lower > scalar) || proof?.status === 'blocked'
            ? 'blocked'
            : 'unresolved'
          : scalar !== undefined
            ? total <= scalar
              ? 'satisfied'
              : 'blocked'
            : (proof?.status ?? 'unresolved');
      decide(
        'shared:' + id,
        status,
        'simultaneous_shared_capacity',
        'Sum all explicit coincident route powers at this exact physical path; partial totals cannot establish a positive capacity',
        {
          edge_id: id,
          route_count: count,
          member_power_w: demands.map((p) => p ?? null),
          total_output_w: total ?? null,
          functional_proof: proof ?? null,
        },
        facts,
      );
    }

  for (const [id, rows] of routedEdges) {
    const edge = edges.get(id)!;
    const proof = installedCircuits.get(id);
    const domain = endpointDomain(edge.from);
    if (proof && rows.length > 1 && request.requirements.operating_point) {
      const circuit = proof.circuit;
      const point = routedCurrent(
        rows,
        true,
        circuit.working_voltage_v.min,
        domain.kind === 'ac'
          ? circuit.ac?.phases === 1
            ? circuit.ac.minimum_load_pf
            : undefined
          : 1,
      );
      const known = point.amps ?? point.known_individual_max_a;
      decide(
        'shared-feeder-demand:' + id,
        known !== null && known > circuit.continuous_load_a
          ? 'blocked'
          : point.amps !== null
            ? 'satisfied'
            : 'unresolved',
        'shared_feeder_routed_demand',
        'Coincident loss-inclusive branch requirements are combined per fitted feeder. Discrete device ratings do not contribute.',
        { edge_id: id, point, declared_continuous_a: circuit.continuous_load_a },
        [],
        [circuit.assumption_id],
      );
    }
    if (edge.kind === 'conductive') {
      const component = componentFor(edge.instance_id),
        rule = component.conditional_engineering;
      if (
        rule?.kind === 'contact_carry' &&
        rule.relationship_id === edge.relationship_id &&
        context.canUse(component, 'conditional_engineering')
      ) {
        const point = routedCurrent(
          rows,
          !!request.requirements.operating_point,
          edge.contact_operating_point?.maximum_voltage_v ?? domain.nominal_voltage_v,
          1,
        );
        const known = point.amps ?? point.known_individual_max_a;
        if (known !== null && known > rule.continuous_a)
          decide(
            'contact-routed-ceiling:' + id,
            'blocked',
            'contact_published_continuous_ceiling',
            'Known route demand exceeds the independent published continuous ceiling.',
            { point, ceiling_a: rule.continuous_a },
          );
      }
    }
    if (edge.kind === 'power_path') {
      const component = componentFor(edge.instance_id),
        rule = component.conditional_engineering;
      if (
        rule?.kind === 'pv_voltage' &&
        rule.path_id === edge.power_path_id &&
        context.canUse(component, 'conditional_engineering')
      ) {
        const { point } = reconcilePvPoint(
          context,
          edge,
          pathPvInputs(context, edge, functional, pvArray),
        );
        const demand = routedCurrent(
          rows,
          !!request.requirements.operating_point,
          point?.terminal_battery_v,
          1,
        );
        const lower = demand.amps ?? demand.known_individual_max_a;
        if (
          lower !== null &&
          (lower > rule.rated_output_a ||
            (point?.requested_output_a !== undefined && lower > point.requested_output_a))
        )
          decide(
            'pv-output-demand:' + id,
            'blocked',
            'pv_routed_charge_requirement',
            'The selected charge output witness must cover the established routed demand.',
            { lower_bound_a: lower, rated_output_a: rule.rated_output_a, point: demand },
          );
        else if (lower !== null && lower > 0 && point?.requested_output_a === undefined)
          decide(
            'pv-output-demand:' + id,
            'unresolved',
            'pv_routed_charge_requirement',
            'Routed positive charge requires a bound output operating witness.',
            { lower_bound_a: lower, point: demand },
          );
      }
    }
  }
  if (!resolveExposures)
    evaluateSourceProtectionCoverage(
      context,
      installedCircuits,
      fittedRuns,
      assembly,
      automatic,
      connectivity,
    );
  return { bindingStates, routedSources };
};
