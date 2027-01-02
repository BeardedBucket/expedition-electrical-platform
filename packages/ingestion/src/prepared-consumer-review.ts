import { compactSpecification } from './compact-specification.js';
import { declarationEnvelope } from './publication-envelope.js';
import type { LocalInterpretation } from './interpretation-replay.js';
import { electricalRatingRole } from '@expedition/engineering-core/source-grounded-draft';
import {
  manualFunctions,
  productInterfaceScopes,
  type ProductInterfaceScope,
} from './product-interface-scope.js';
import { PUBLICATION_AUTHORITY } from './publication-resolution.js';
import { evidenceIndex } from './product-evidence.js';
import type {
  SourceGroundedDraft,
  SourceGroundedFact,
} from '@expedition/engineering-core/source-grounded-draft';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import { artifactDigest } from './production-contracts.js';
import {
  bindPreparedEngineeringRatings,
  preparedEngineeringRatings,
  reconciledEngineeringEvidence,
} from './production-engineering-ratings.js';
import { canonicalIdForIdentity } from './product-canonical-identity.js';
import { reconcileAuthoredSourceInventory } from './authored-source-inventory.js';
import type { AuthoredDraftProposal } from './source-grounded-authoring.js';
import {
  legacyControllerTerminalScope as controllerTerminalScope,
  publicationBindingReview,
} from './publication-binding-review.js';
import { moduleTitle } from './pdf-module-schedule.js';

type Passage = { text: string; locator: string };
type Port = NonNullable<SourceGroundedDraft['ports']>[number];
type Role = NonNullable<SourceGroundedDraft['product']['role_proposal']>['product_role'];
type Rating = ReturnType<typeof preparedEngineeringRatings>[number];
export interface PreparedConsumerGroup {
  agenda?: ReturnType<typeof reviewAgenda>;
  retention_hold?: string;
  source_only?: boolean;
  contact_preview?: string;
  publication_pending?: true;
  independent_interfaces?: boolean;
  independent_function?: true;
  function_only?: { capture: string; document: string };
  allow_unbound_source?: boolean;
  id: string;
  model: string;
  role: string;
  role_evidence: Passage[];
  logical?: ProductInterfaceScope['logical'];
  publisher: string;
  edition: string | null;
  digest: string;
  ports: { id: string; label: string; domain: string; direction: string; evidence: Passage[] }[];
  ratings: {
    id: string;
    quantity: string;
    use?: string;
    basis: string;
    mode: string;
    direction: string;
    domain: string;
    value: unknown;
    unit: string;
    conditions: { key: string; value: unknown; unit: string }[];
    question?: string;
    evidence: Passage[];
    requires_port?: string;
    electrical_interface?: NonNullable<SourceGroundedFact['scope']>['electrical_interface'];
  }[];
}
/** Presentation groups only. They select exact statements for a draft.
 * Neither project applicability nor approval can be inferred from a group.
 * Contact evidence is source-only until its separate interpretation. */
export function reviewAgenda(group: PreparedConsumerGroup) {
  type Kind =
    'function' | 'electrical' | 'association' | 'conditional' | 'installation' | 'reference';
  const sections = new Map<string, { kind: Kind; domain: string; ids: string[] }>();
  for (const row of group.ratings) {
    const q = row.quantity;
    const kind: Kind =
      row.basis === 'installation'
        ? 'installation'
        : group.source_only &&
            [
              'device_function',
              'fuse_class',
              'holder_geometry',
              'occupied_poles',
              'protected_poles',
              'voltage_rating',
            ].includes(q)
          ? 'function'
          : group.source_only && ['recommended_fuse_series', 'fuse_series'].includes(q)
            ? 'association'
            : group.source_only && q === 'nominal_current'
              ? 'electrical'
              : group.source_only
                ? 'reference'
                : row.conditions.length || row.requires_port
                  ? 'conditional'
                  : row.use === 'reference'
                    ? 'reference'
                    : 'electrical';
    const key = kind + ':' + row.domain;
    const section = sections.get(key) ?? { kind, domain: row.domain, ids: [] as string[] };
    section.ids.push(row.id);
    sections.set(key, section);
  }
  return [...sections.values()];
}

export interface ConsumerDraftRequest {
  /** An additive edit creates a new review scope. No prior decision transfers. */
  acknowledge_rereview?: true;
  confirm_function_only?: true;
  /** Withhold these exact ratings from engineering. A later interface does
   * not silently release them, even in an additive draft edit. */
  retain_unbound_ids?: string[];
  expected_job_version: string;
  group_id: string;
  rating_ids: string[];
  port_ids: string[];
  rationale: string;
  withheld_reason: string;
}
export function isConsumerDraftRequest(input: unknown): input is ConsumerDraftRequest {
  if (!input || Array.isArray(input) || typeof input !== 'object') return false;
  const item = input as Record<string, unknown>;
  const text = (s: unknown) => typeof s === 'string' && s.trim().length > 0;
  const ids = (s: unknown) => Array.isArray(s) && s.every(text) && new Set(s).size === s.length;
  return (
    Object.keys(item).every((k) =>
      [
        'expected_job_version',
        'group_id',
        'rationale',
        'withheld_reason',
        'rating_ids',
        'port_ids',
        'retain_unbound_ids',
        'acknowledge_rereview',
        'confirm_function_only',
      ].includes(k),
    ) &&
    (!Object.hasOwn(item, 'acknowledge_rereview') || item.acknowledge_rereview === true) &&
    (!Object.hasOwn(item, 'retain_unbound_ids') ||
      (ids(item.retain_unbound_ids) && (item.retain_unbound_ids as string[]).length > 0)) &&
    ['expected_job_version', 'group_id', 'rationale', 'withheld_reason'].every(
      (k) => Object.hasOwn(item, k) && text(item[k]),
    ) &&
    Object.hasOwn(item, 'rating_ids') &&
    ids(item.rating_ids) &&
    Object.hasOwn(item, 'port_ids') &&
    ids(item.port_ids) &&
    (Object.hasOwn(item, 'confirm_function_only')
      ? item.confirm_function_only === true &&
        !item.retain_unbound_ids &&
        !(item.rating_ids as string[]).length &&
        !(item.port_ids as string[]).length
      : (item.rating_ids as string[]).length > 0 || (item.port_ids as string[]).length > 0)
  );
}

// A role is a scope proposal, never a consequence of a number or a product
// name. Read only the same retained extraction as the selected claim. Require
// independent terminal wording for a physical grouping. Keep literal text and
// ask for the common/variant scope even when a manual has one terminal figure.
function historicalRoleScope(
  lines: Passage[],
  rows: Rating[],
  prepared: ProductionIngestWorkflowResult,
) {
  const mentions = (pattern: RegExp) => lines.filter((l) => pattern.test(l.text.trim()));
  const unique = (pattern: RegExp) => {
    const hits = mentions(pattern);
    return hits.length === 1 ? hits : undefined;
  };
  const pair = (left: RegExp, right: RegExp) => {
    const hits = lines.flatMap((l, i) =>
      left.test(l.text.trim()) && lines[i + 1] && right.test(lines[i + 1]!.text.trim())
        ? [[l, lines[i + 1]!]]
        : [],
    );
    return hits.length === 1 ? hits[0] : undefined;
  };
  const has = (name: string) => rows.some((x) => x.meaning.quantity === name);
  const ports: (Omit<Port, 'source_fact_ids'> & { evidence: Passage[] })[] = [];
  function terminal(
    id: string,
    label: string,
    domain: Port['domain'],
    direction: Port['direction'],
    evidence: Passage[] | undefined,
  ) {
    if (evidence) ports.push({ id, label, domain, direction, evidence });
  }
  function role(role: Role, token: string, evidence: Passage[] | undefined) {
    if (evidence) return { role, token, evidence, ports };
  }
  if (has('rated_charge_current') || has('charge_power_limit') || has('rated_discharge_current')) {
    const controller = controllerTerminalScope(lines, prepared.intake.product_model);
    if (!controller) return;
    for (const group of controller.terminals)
      terminal(group.id, group.label, 'dc', group.direction, group.evidence);
    return role('solar_charge_controller', 'mppt', [
      controller.heading,
      ...(controller.ownership ?? []),
    ]);
  }
  if (has('tested_capacity') || has('discharge_current')) {
    const label =
      pair(/^battery$/i, /^(?:VRLA AGM\b|Gel\b|AGM\b)/i) ??
      pair(/rechargeable lithium$/i, /^\(LiFePO4\)$/i);
    // A fastener size or terminal type alone cannot prove direction or grouping.
    return role('battery', 'battery', label);
  }
  if (rows.some((x) => x.meaning.mode === 'pv_reference')) {
    const measured = rows.find((x) =>
      ['pv_nameplate', 'pv_toleranced_power', 'pv_shared_reference'].includes(
        x.meaning.review ?? '',
      ),
    );
    if (measured) {
      const titles = measured.evidence.flatMap((e) =>
        e.text &&
        e.locator?.path &&
        ((e.role === 'context' &&
          (moduleTitle(e.text) ||
            (measured.meaning.review !== 'pv_nameplate' &&
              moduleTitle(e.text.replace(/s$/i, ''))))) ||
          (e.role === 'applicability' &&
            /\/h[12]\[\d+\]$/.test(e.locator.path) &&
            e.text.split('|').some(moduleTitle)))
          ? [{ text: e.text, locator: e.locator.path }]
          : [],
      );
      return role('other', 'solar', titles.length === 1 ? titles : undefined);
    }
    return role('other', 'solar', unique(/\bPV module product datasheet\b/i));
  }
  if (has('supply_voltage_ceiling')) {
    const input = pair(
      /\bconnector is labeled DCIN\b/i,
      /normally used to connect to the power supply/i,
    );
    if (input) {
      const i = lines.indexOf(input[1]!);
      // Include the alternate feed and fuse restriction for review. This only
      // proposes the marked inlet. No rating is credited to an alternate.
      terminal(
        'distribution.input',
        'Marked DCIN connector only',
        'dc',
        'input',
        lines.slice(i - 1, i + 3),
      );
    }
    return role(
      'distribution_panel',
      'distribution',
      pair(/^DC$/i, /^distribution\b/i) ?? unique(/^DC distribution(?: panel)?$/i),
    );
  }
  if (has('contact_current'))
    return role('disconnect', 'switch', unique(/^load disconnect delay$/i));
  if (
    rows.every(
      (x) =>
        x.meaning.mode === 'all' &&
        ['input_voltage_nominal', 'output_voltage_nominal'].includes(x.meaning.quantity),
    )
  ) {
    const owners = publicationBindingReview(prepared).filter(
      (b) =>
        b.rule === 'family-owned-charger-heading.v1' &&
        b.digest === rows[0]!.source.content_digest &&
        b.uri === rows[0]!.source.url,
    );
    return role('charger', 'dccharger', owners.length === 1 ? owners[0]!.evidence : undefined);
  }
  if (rows.some((x) => x.meaning.mode === 'inversion')) {
    terminal(
      'inverter.input',
      'DC input terminals',
      'dc',
      'input',
      pair(/negative \(-\) dc input terminal$/i, /positive \(\+\) dc input terminal$/i) ??
        unique(/^DC terminals: max\. wire size$/i),
    );
    terminal(
      'inverter.ac_output',
      'AC output terminals',
      'ac',
      'output',
      unique(/^AC terminals: max\. wire size$/i) ?? unique(/^AC output connection through\b/i),
    );
    return role(
      'inverter',
      'inverter',
      pair(/^DC[-/]AC Power$/i, /^inverter$/i) ?? unique(/^(?:\S+™ )?Inverter$/i),
    );
  }
  return;
}

function requiredPort(q: string) {
  switch (q) {
    case 'charge_power_limit':
    case 'rated_charge_current':
      return 'charge_controller.battery';
    case 'rated_discharge_current':
      return 'charge_controller.load';
    case 'continuous_dc_draw':
    case 'no_load_current_less_than':
      return 'inverter.input';
    case 'supply_voltage_ceiling':
      return 'distribution.input';
    default:
      return undefined;
  }
}
// Only a function supported by the publication can own a draft. In a
// multifunction product an unqualified quantity cannot pick the first role.
// The same document may carry distinct functions and modes without a common
// port, load path, physical terminal or shared rating.
function owns(scope: ProductInterfaceScope, row: Rating, choices: number) {
  const { quantity: q, mode } = row.meaning;
  if (mode === 'dc_conversion') return scope.role === 'dc_dc_converter';
  const role = scope.role;
  if (role === 'monitor' && row.meaning.review === 'ambient_point' && choices === 1) return true;
  // Existing load and monitor function tokens describe DC. Retain an
  // unknown or AC supply in the observation index until a compatible owner exists.
  if (
    (role === 'load' || role === 'monitor') &&
    !scope.logical.some((i) => i.domain === 'dc' && i.direction === 'input')
  )
    return false;
  if (row.meaning.review === 'starter_logic') return role === 'charger';
  if (row.meaning.review === 'program_alternative') return role === 'solar_charge_controller';
  if (row.meaning.review === 'cycle_divisor' || row.meaning.review === 'cycle_voltage')
    return role === 'battery';
  if (row.meaning.review === 'panel_isc' || row.meaning.review === 'pv_input_voltage')
    return role === 'solar_charge_controller';
  if (row.meaning.review === 'temperature_voc') return role === 'solar_charge_controller';
  if (row.meaning.review === 'restricted_charge_plate') return role === 'charger';
  if (row.meaning.review === 'aggregate_output') return role === 'distribution_panel';
  if (row.meaning.review === 'charger_voltage') return role === 'charger';
  if (q === 'discharge_temperature_range') return role === 'battery';
  if (row.meaning.review === 'monitor_variant') return role === 'monitor';
  if (q === 'dc_load_draw') return role === 'load';
  if (row.meaning.review === 'sided_draw') return role === 'charger' || role === 'dc_dc_converter';
  if (row.meaning.review === 'unbound_interval') return role === 'disconnect';
  if (q === 'operating_voltage_range' && row.meaning.review === 'battery_terminal')
    return role === 'battery';
  if (
    row.meaning.review === 'nominal_capacity_observation' ||
    row.meaning.review === 'nominal_battery_voltage'
  )
    return role === 'battery';
  if (row.meaning.review === 'temperature_observation' && mode === 'charge')
    return role === 'battery';
  if (row.meaning.review === 'input_voltage_observation') return role === 'solar_charge_controller';
  if (row.meaning.review === 'protection_marking' || q === 'nominal_current')
    return role === 'breaker' || role === 'fuse' || role === 'fuse_holder';
  if (mode === 'pv_reference') return scope.token === 'solar';
  if (mode === 'inversion') return role === 'inverter' || role === 'inverter_charger';
  if (['charge_power_limit', 'rated_discharge_current', 'rated_charge_current'].includes(q))
    return role === 'solar_charge_controller';
  if (['tested_capacity', 'discharge_current'].includes(q)) return role === 'battery';
  if (q === 'contact_current' || q === 'max_contact_voltage' || q === 'timed_contact_current')
    return role === 'disconnect';
  if (q === 'supply_voltage_ceiling') return role === 'distribution_panel';
  if (row.meaning.review === 'nominal_dc_side')
    return role === 'charger' || role === 'dc_dc_converter';
  return choices === 1 && !['breaker', 'fuse'].includes(role);
}
function available(
  p: ProductionIngestWorkflowResult,
  previews: Rating[],
  interfaces: ProductInterfaceScope[],
) {
  if (p.status !== 'review_ready') return [];
  const modern = p.preparation_revision === PUBLICATION_AUTHORITY;
  if (!modern && !p.bridge.candidate) return [];
  const prepared = [...new Set(previews.map((x) => x.source.id))].flatMap((id) => {
    const candidates = previews.filter((x) => x.source.id === id);
    const source = candidates[0]!.source;
    const claim = p.qualified_facts.find(
      (f) => f.id === (candidates[0]!.anchor_id ?? candidates[0]!.id),
    );
    const captureDigest = claim?.source_capture.digest ?? candidates[0]!.declaration?.capture;
    const docDigest = claim?.document_extraction?.digest ?? candidates[0]!.declaration?.document;
    const doc = p.document_extractions.find(
      (d) => d.source_capture.digest === captureDigest && artifactDigest(d) === docDigest,
    );
    if (!doc) return [];
    const owners = interfaces.filter(
      (s) => s.capture_digest === captureDigest && s.document_digest === docDigest,
    );
    // A separately cited proposed function may enable a scoped comparison.
    // Never displace a local owner, borrow another row's function or turn
    // an interpreted role into a terminal declaration.
    const interpreted = candidates.flatMap((row) =>
      row.function_scope ? [row.function_scope] : [],
    );
    const proposed =
      !owners.length &&
      interpreted.length &&
      new Set(interpreted.map((s) => artifactDigest(s))).size === 1
        ? interpreted[0]
        : undefined;
    if (proposed) owners.push(proposed);
    const choices = modern
      ? owners.map((scope) => ({
          scope,
          rows: candidates.filter((row) => {
            if (proposed && !row.function_scope) return false;
            if (row.function_scope && row.function_scope.role !== scope.role) return false;
            const relevant = owners.filter((o) => owns(o, row, owners.length));
            return (
              relevant.length === 1 &&
              relevant[0] === scope &&
              (row.declaration
                ? row.declaration.capture === captureDigest &&
                  row.declaration.document === docDigest
                : p.qualified_facts.some(
                    (f) =>
                      f.id === (row.anchor_id ?? row.id) &&
                      f.document_extraction?.digest === scope.document_digest,
                  ))
            );
          }),
        }))
      : [
          {
            scope: historicalRoleScope(
              doc.blocks.flatMap((b) =>
                b.locator.path && b.content && (b.locator.kind !== 'pdf' || b.kind === 'text_block')
                  ? [{ text: b.content, locator: b.locator.path }]
                  : [],
              ),
              candidates,
              p,
            ),
            rows: candidates,
          },
        ];
    return choices.flatMap(({ scope, rows }) => {
      if (!scope || !rows.length) return [];
      const sourceOnly = rows.every((x) => x.meaning.review === 'protection_marking');
      const capture = [
        p.acquisition.seed_capture,
        ...p.acquisition.candidates.flatMap((c) => (c.capture ? [c.capture] : [])),
      ].find((c) => artifactDigest(c.artifact) === captureDigest);
      const group: PreparedConsumerGroup = {
        ...(capture?.artifact.snapshot && capture.artifact.retention_status === 'retained'
          ? {}
          : {
              retention_hold:
                'A retained snapshot of this exact capture is required before saving an authored draft.',
            }),
        id:
          choices.length > 1
            ? id + '.' + artifactDigest({ role: scope.role, witness: scope.evidence }).slice(7, 31)
            : id,
        ...(sourceOnly ? { source_only: true } : {}),
        ...(source.publication_pending
          ? {
              publication_pending: true as const,
              retention_hold:
                'Read-only capture. Identify the issuer or bind exact manufacturer distribution before saving or authorizing any fact.',
            }
          : {}),
        ...(modern && !sourceOnly && rows.some((x) => requiredPort(x.meaning.quantity))
          ? { allow_unbound_source: true }
          : {}),
        ...(modern && !sourceOnly && scope.ports.length ? { independent_interfaces: true } : {}),
        role: scope.role,
        role_evidence: scope.evidence,
        model: source.model,
        publisher: source.publisher,
        digest: source.content_digest,
        edition: source.document_revision,
        ...(modern ? { logical: owners.find((owner) => owner === scope)!.logical } : {}),
        ports: scope.ports,
        ratings: rows.map((x) => {
          const m = x.meaning,
            required = requiredPort(m.quantity);
          // This is a proposal attached to one selected quantity. Confirmation
          // does not select a terminal, establish simultaneity or add a path.
          const electrical = modern
            ? electricalRatingRole(m.quantity, m.direction ?? '', m.domain ?? '')
            : undefined;
          return {
            id: x.id,
            quantity: m.quantity,
            use: m.use ?? 'rating',
            value: m.value,
            unit: m.unit,
            basis: m.basis,
            mode: m.mode,
            direction: m.direction ?? 'unknown',
            domain: m.domain ?? 'unknown',
            conditions: m.conditions,
            evidence: x.evidence.flatMap((e) =>
              e.text && e.locator?.path ? [{ text: e.text, locator: e.locator.path }] : [],
            ),
            ...(electrical
              ? { electrical_interface: electrical }
              : required
                ? { requires_port: required }
                : {}),
            ...(x.question ? { question: x.question } : {}),
          };
        }),
      };
      return [{ group, scope, rows, witness: rows[0]! as Pick<Rating, 'source' | 'proof'> }];
    });
  });
  if (!modern) return prepared;
  // Do not upgrade a family title or a disconnected list of model numbers.
  // Re-read the function declaration and its unique local model witness on
  // every preview and save, independently of any automatic rating selection.
  for (const scope of interfaces) {
    if (scope.family_review || scope.holds.length) continue;
    const doc = p.document_extractions.find(
      (d) =>
        artifactDigest(d) === scope.document_digest &&
        d.source_capture.digest === scope.capture_digest,
    );
    if (
      !doc ||
      interfaces.some((other) => other !== scope && other.document_digest === scope.document_digest)
    )
      continue;
    const compact =
      doc.status === 'extracted'
        ? compactSpecification(
            doc.blocks,
            p.intake.product_model,
            p.intake.manufacturer_part_number,
            doc,
          )
        : undefined;
    const existing = prepared.find((row) => row.scope === scope);
    if (existing && (!compact || compact.protection || existing.group.source_only)) continue;
    const declarations =
      compact && !compact.protection
        ? [compact]
        : manualFunctions(doc.blocks, p.intake.product_model);
    const declaration = declarations[0];
    if (declarations.length !== 1 || !declaration || declaration.role !== scope.role) continue;
    const [lead, model] = declaration.evidence;
    if (!lead || !model || !scope.evidence.some((e) => e.locator === model.locator)) continue;
    const envelope = declarationEnvelope(
      p,
      scope.capture_digest,
      scope.document_digest,
      model.locator,
      lead.locator,
    );
    if (!envelope) continue;
    const { source } = envelope;
    // An independent declaration remains available even if no rating is
    // selected. Bind this option to the very same reviewed publication,
    // without using a withheld rating as the proof of function.
    if (existing) {
      if (
        existing.group.id === source.id &&
        existing.group.digest === source.content_digest &&
        existing.group.edition === source.document_revision &&
        envelope.retained &&
        existing.group.logical?.length &&
        !existing.group.retention_hold
      ) {
        existing.group.independent_function = true;
      }
      continue;
    }
    const group: PreparedConsumerGroup = {
      id: source.id,
      role: scope.role,
      role_evidence: declaration.evidence,
      model: source.model,
      publisher: source.publisher,
      digest: source.content_digest,
      edition: source.document_revision,
      ...(compact ? { logical: scope.logical } : {}),
      function_only: { capture: scope.capture_digest, document: scope.document_digest },
      ratings: [],
      ports: [],
      ...(!envelope.retained
        ? { retention_hold: 'Retain this exact publication before saving the declared function.' }
        : {}),
    };
    prepared.push({
      group,
      scope: { ...scope, evidence: declaration.evidence, ports: [] },
      rows: [],
      witness: envelope,
    });
  }
  return prepared;
}
export function preparedConsumerGroups(
  p: ProductionIngestWorkflowResult,
  replay?: LocalInterpretation,
): PreparedConsumerGroup[] {
  return available(p, preparedEngineeringRatings(p, replay), productInterfaceScopes(p)).map(
    (x) => x.group,
  );
}

/** One read model per preparation snapshot. Keep it out of the persisted
 * authority history. At a write boundary, rederive the exact selection from
 * the version-checked job instead of accepting client-supplied values. */
export interface InterpretationComparison {
  inspect_pending?: boolean;
  /** Server-side current evidence can veto a choice, never supply a selectable row. */
  related?: import('./evidence-reconciliation.js').PublicationInventory[];
  /** Withhold one exact row in read-only comparisons, never its siblings. */
  withdraw_ids?: readonly string[];
  replay?: LocalInterpretation;
  /** Read-only ablation. Suppress only the automatic nomination, never the
   * evidence validator or the ordinary version-checked write boundary. */
  without_automatic?: readonly string[];
}
export function productReviewPlan(
  p: ProductionIngestWorkflowResult,
  comparison?: InterpretationComparison,
) {
  const { evidence, reconciliation, result, ratings } = reconciledEngineeringEvidence(
    p,
    comparison?.replay,
    comparison?.inspect_pending,
    comparison?.related,
  );
  const interfaces = productInterfaceScopes(p);
  const additional = reconciliation?.additional ?? [];
  const report = reconciliation && {
    request_digest: reconciliation.request_digest,
    response_digest: reconciliation.response_digest,
    ...('coverage' in reconciliation
      ? {
          coverage: reconciliation.coverage,
          withheld: reconciliation.withheld,
          ...(reconciliation.visuals?.length ? { visuals: reconciliation.visuals } : {}),
        }
      : {}),
    recovered: additional.map((r) => r.id),
    accepted: reconciliation.accepted,
    leads: reconciliation.leads,
    ...(reconciliation.diagnostics ? { diagnostics: reconciliation.diagnostics } : {}),
    rejected: reconciliation.rejected,
  };
  // Both proposers share the source validator and existing group composition.
  // No field from a response is copied into a product or treated as consent.
  const automatic = evidence.ratings.filter(
    (r) =>
      !report?.withheld?.includes(r.id) &&
      !comparison?.without_automatic?.includes(r.meaning.quantity),
  );
  const nominated = new Set([...automatic.map((r) => r.id), ...(report?.accepted ?? [])]);
  const groups = available(
    p,
    ratings.filter((r) => nominated.has(r.id)),
    interfaces,
  ).map((x) => x.group);
  const index = evidenceIndex(p, interfaces, evidence, groups);
  if (report) index.pending_meanings.push(...report.leads);
  return {
    evidence_reconciliation: result,
    groups,
    evidence: index,
    ...(report
      ? {
          interpretation: {
            ...report,
            offered: groups.flatMap((g) =>
              g.ratings.filter((r) => report.accepted.includes(r.id)).map((r) => r.id),
            ),
            // A masked control can restore an existing row, but never
            // increments recovery over the complete deterministic baseline.
            incremental: report.recovered.filter((id) =>
              groups.some((g) => g.ratings.some((r) => r.id === id)),
            ),
            restored: report.accepted.filter(
              (id) =>
                !report.recovered.includes(id) &&
                !automatic.some((r) => r.id === id) &&
                groups.some((g) => g.ratings.some((r) => r.id === id)),
            ),
          },
        }
      : {}),
  };
}

export function composePreparedConsumerDraft(
  p: ProductionIngestWorkflowResult,
  request: ConsumerDraftRequest,
  inventory: Parameters<typeof reconcileAuthoredSourceInventory>[0],
  replay?: LocalInterpretation,
  inspectPending = false,
): AuthoredDraftProposal {
  if (!isConsumerDraftRequest(request) || p.status !== 'review_ready')
    throw Error('Expected an explicit scoped selection and editable candidate');
  const interfaces = productInterfaceScopes(p);
  let selected = available(
    p,
    preparedEngineeringRatings(p, replay, inspectPending),
    interfaces,
  ).find((x) => x.group.id === request.group_id);
  if (request.confirm_function_only && selected?.group.independent_function) {
    selected = available(p, [], interfaces).find((x) => x.group.id === request.group_id);
  }
  if (!selected) throw Error('Unavailable publication group');
  const { rows, scope, group } = selected;
  if (!!request.confirm_function_only !== !!group.function_only)
    throw Error('Explicit function-only scope required');
  if (!request.rating_ids.length && !group.independent_interfaces && !group.function_only)
    throw Error('Select a supported source statement');
  if (
    !p.bridge.candidate &&
    !(inspectPending && group.publication_pending) &&
    !group.source_only &&
    // Unselected siblings cannot establish or invalidate this bound scope.
    // Preserve the terminal-only guard when no declaration is selected.
    !rows
      .filter((x) => !request.rating_ids.length || request.rating_ids.includes(x.id))
      .every(
        (x) =>
          x.declaration ||
          [
            'shared_charging_current',
            'pv_shared_reference',
            'pv_toleranced_power',
            'shared_model_cell',
          ].includes(x.meaning.review ?? ''),
      )
  )
    throw Error('No bound provisional evidence');
  const ports = scope.ports.filter((x) => request.port_ids.includes(x.id));
  if (ports.length !== request.port_ids.length) throw Error('Unknown terminal evidence');
  const retained = new Set(request.retain_unbound_ids);
  if (
    retained.size &&
    (!group.allow_unbound_source ||
      [...retained].some(
        (id) =>
          !request.rating_ids.includes(id) ||
          !group.ratings.some((r) => r.id === id && (r.requires_port || r.electrical_interface)),
      ))
  )
    throw Error(
      'Only an identified interface-dependent statement can be retained without its interface',
    );
  const bound = bindPreparedEngineeringRatings(
    p,
    request.rating_ids.map((fact_id) => {
      const row = rows.find((x) => x.id === fact_id);
      if (!row) throw Error('Foreign rating');
      const required = group.ratings.find((r) => r.id === fact_id)?.requires_port;
      if (required && !retained.has(fact_id) && !ports.some((x) => x.id === required))
        throw Error('Select the supported terminal group separately: ' + required);
      return {
        fact_id,
        ...(row.meaning.review
          ? { interpretation: { scope: row.meaning.review, rationale: request.rationale } }
          : {}),
      };
    }),
    replay,
    inspectPending,
  );
  for (const decision of bound.decisions) {
    if (!retained.has(decision.id)) {
      const electrical_interface = group.ratings.find(
        (r) => r.id === decision.id,
      )?.electrical_interface;
      if (electrical_interface)
        for (const f of decision.facts) {
          if (f.quantity === decision.meaning.quantity && !f.engineering_use) {
            f.scope = {
              ...(f.scope ?? {
                version: 'source-scope.v1',
                use: 'declared',
                restrictions: [],
                explanations: [],
              }),
              electrical_interface,
            };
          }
        }
      continue;
    }
    const required = requiredPort(decision.meaning.quantity)!;
    for (const fact of decision.facts) {
      fact.engineering_use = 'source_support_only';
      fact.scope = {
        version: 'source-scope.v1',
        use: 'declared',
        explanations: [],
        restrictions: [
          {
            reason: 'missing_condition',
            detail: 'No reviewed binding to ' + required + ' for this statement.',
          },
        ],
      };
    }
  }
  // A terminal-only selection cites the owning publication. It copies
  // neither the unselected rating fact nor any of its application conditions.
  const witness = bound.decisions[0] ?? selected.witness;
  const proofs = bound.proofs.slice();
  function descriptive(
    id: string,
    value: string,
    passage: Passage,
    port?: (typeof ports)[number],
  ): SourceGroundedFact {
    if (!proofs.some((p) => p.locator === passage.locator))
      proofs.push({ ...witness.proof, locator: passage.locator });
    return {
      id,
      source_id: witness.source.id,
      quantity: port ? 'functional_terminal_role' : 'supported_function',
      basis: 'descriptive',
      mode: 'all',
      direction: port?.direction ?? 'none',
      electrical_domain: port?.domain ?? 'none',
      locator: passage.locator,
      original: {
        value: JSON.stringify(value),
        unit: 'text',
        presentation: 'source_value_reconstruction',
        source_literal: passage.text,
      },
      normalized: { value, unit: 'text' },
      normalization: 'identity',
      conditions: [],
      unresolved_conditions: [],
      context_digest: witness.source.content_digest,
      disposition: port ? 'typed_consumer' : 'retained_source_fact',
    };
  }
  const role = group.source_only
    ? undefined
    : descriptive('prepared.function', scope.token, scope.evidence[0]!);
  // The exact function is enough to shortlist a model. A combined device
  // may have separate supplies, returns or outputs. Keep it outside the
  // executable function templates until its electrical interfaces are bound.
  if (
    role &&
    ((group.function_only && !group.logical?.length) ||
      (scope.role === 'monitor' && group.logical && !group.logical.length && !scope.ports.length))
  ) {
    role.scope = {
      version: 'source-scope.v1',
      use: 'declared',
      explanations: [],
      restrictions: [
        {
          reason: 'missing_condition',
          detail:
            'Declared function only. Establish the directed electrical interfaces and power paths separately.',
        },
      ],
    };
    role.engineering_use = 'source_support_only';
  }
  // The reviewed solar charging function identifies a PV input. It does
  // not identify an MPPT channel, a physical group or any array limits.
  if (role && !group.function_only && group.logical && scope.role === 'solar_charge_controller') {
    role.scope = {
      version: 'source-scope.v1',
      use: 'declared',
      electrical_interface: 'charge_controller.input',
      explanations: [],
      restrictions: [],
    };
  }
  const physical = ports.map((port) =>
    descriptive('prepared.' + port.id, port.id, port.evidence[0]!, port),
  );
  const draft: SourceGroundedDraft = {
    version: 'source-grounded-draft.v2',
    authority: 'codex_prepared_unreviewed',
    product: {
      id: canonicalIdForIdentity(
        p.bridge.candidate?.identity ?? {
          manufacturer: p.intake.manufacturer,
          model: p.intake.product_model,
          ...(p.intake.manufacturer_part_number
            ? { manufacturer_part_number: p.intake.manufacturer_part_number }
            : {}),
        },
      ),
      manufacturer: p.intake.manufacturer,
      model: p.intake.product_model,
      manufacturer_part_number: p.intake.manufacturer_part_number ?? null,
      hardware_revision: null,
      ...(group.source_only
        ? {}
        : {
            role_proposal: {
              product_role: scope.role,
              category: 'other',
              source_fact_ids: [role!.id],
            },
          }),
    },
    // Preserve the scope question and multi-line witnesses alongside the
    // operator rationale. Each primary locator points into a complete capture.
    intended_use: [
      request.rationale,
      ...[...scope.evidence, ...ports.flatMap((port) => port.evidence)].map(
        (e) => e.locator + ' ' + e.text,
      ),
      ...bound.decisions.flatMap((d) =>
        d.anchor_id || d.declaration ? d.evidence.map((e) => e.locator?.path + ' ' + e.text) : [],
      ),
      ...bound.decisions.flatMap((d) => (d.question ? [d.id + ' ' + d.question] : [])),
    ].join('\n'),
    sources: bound.sources.length ? bound.sources : [witness.source],
    facts: role ? [role, ...physical, ...bound.facts] : bound.facts,
    holds: [request.withheld_reason],
    ...(ports.length
      ? {
          ports: ports.map(({ id, label, domain, direction }, i) => ({
            id,
            label,
            domain,
            direction,
            source_fact_ids: [physical[i]!.id],
          })),
        }
      : {}),
  };
  // The scoped save defers only the unrepresented inventory. These are not
  // fact decisions. The operator must expressly explain the remaining scope.
  const unmatched = reconcileAuthoredSourceInventory(inventory, draft).rows.filter(
    (row) => !row.fact_ids.length || row.unrepresented_operating_choices,
  );
  return {
    version: 'authored-draft-proposal.v1',
    draft,
    proofs,
    source_coverage: {
      inventory_digest: inventory.digest,
      dispositions: unmatched.map((row) => ({
        assertion: row.assertion,
        outcome: 'unresolved',
        rationale:
          'Pending scope review. ' +
          request.withheld_reason +
          ' [' +
          row.label +
          ' at ' +
          row.locators.join(', ') +
          ']',
      })),
    },
  };
}
