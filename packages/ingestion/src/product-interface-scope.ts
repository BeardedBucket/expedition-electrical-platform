import { compactSpecification } from './compact-specification.js';
import { contactPlate } from './switch-voltage.js';
import { loadOperatingPoint } from './printed-supply.js';
import type { SourceGroundedDraft } from '@expedition/engineering-core/source-grounded-draft';
import {
  artifactDigest,
  type DocumentBlock,
  type QualifiedFactArtifact,
} from './production-contracts.js';
import { STRUCTURED_RATING } from './structured-rating.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import { PUBLICATION_AUTHORITY } from './publication-resolution.js';
import { publicationDeclarations, type InterfaceInputs } from './publication-binding-review.js';
import {
  controllerTerminalScope,
  contrarySide,
  normalizedTitle,
  type InterfaceHold,
  type InterfacePassage as Passage,
} from './structural-terminals.js';
import { moduleTitle, PDF_PV_SCOPE, SHARED_PANEL_REVIEW } from './pdf-module-schedule.js';
import { COMMON_CELL_REVIEW } from './pdf-common-ratings.js';
import { protectionNameplateMeaning, ORDER_MARKING } from './protection-nameplate.js';
import { storageInterfaceRange } from './production-component-structure.js';
import { positionedContactService } from './publication-ratings.js';

type Port = Omit<NonNullable<SourceGroundedDraft['ports']>[number], 'source_fact_ids'> & {
  evidence: Passage[];
};
type Role = NonNullable<SourceGroundedDraft['product']['role_proposal']>['product_role'];
type Logical = Pick<Port, 'id' | 'direction' | 'label' | 'evidence'> & {
  domain: Port['domain'] | 'unknown';
};
export interface ProductInterfaceScope {
  capture_digest: string;
  document_digest: string;
  digest: string;
  uri: string;
  role: Role;
  token: string;
  evidence: Passage[];
  identity_evidence: Passage[];
  publication_context?: Passage[];
  ports: Port[];
  logical: Logical[];
  holds: InterfaceHold[];
  family_review: boolean;
}

function distinct(evidence: Passage[]) {
  return [...new Map(evidence.map((e) => [JSON.stringify([e.locator, e.text]), e])).values()];
}
function witness(row: QualifiedFactArtifact, ...roles: string[]) {
  return (row.evidence ?? []).flatMap((e) =>
    e.text && e.locator?.path && roles.includes(e.role)
      ? [{ text: e.text, locator: e.locator.path }]
      : [],
  );
}
function pair(lines: Passage[], first: RegExp, second: RegExp) {
  const matches = lines.flatMap((l, i) => {
    const next = lines[i + 1];
    return next &&
      l.locator.split('/text/')[0] === next.locator.split('/text/')[0] &&
      first.test(l.text) &&
      second.test(next.text)
      ? [[l, next]]
      : [];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

const roleTokens: Partial<Record<Role, string>> = {
  battery: 'battery',
  solar_charge_controller: 'solarcontroller',
  other: 'solar',
  inverter: 'inverter',
  inverter_charger: 'multifunction',
  charger: 'dccharger',
  dc_dc_converter: 'converter',
  monitor: 'monitor',
  load: 'load',
  disconnect: 'switch',
  distribution_panel: 'distribution',
  breaker: 'breaker',
  fuse: 'fuse',
};

// An owned product-type field can describe distinct capabilities even if
// the publication does not provide a rating or a physical wiring diagram.
function namedRole(text: string): Role | undefined {
  const names: Record<string, Role> = {
    'inverter charger': 'inverter_charger',
    inverter: 'inverter',
    'dc ac inverter': 'inverter',
    'battery charger': 'charger',
    'battery monitor': 'monitor',
    'load disconnect': 'disconnect',
    'dc distribution panel': 'distribution_panel',
    'dc dc converter': 'dc_dc_converter',
    'solar charge controller': 'solar_charge_controller',
    battery: 'battery',
  };
  const name = normalizedTitle(text);
  return Object.hasOwn(names, name) ? names[name] : undefined;
}

/** Manual coverage is local to the section introducing the model list.
 * The list proves the stated function even without a table of ratings.
 * It cannot resolve a shortened variant code in another document. */
export function manualFunctions(blocks: readonly DocumentBlock[], model: string) {
  // HTML list containers retain generic collection locators. Require
  // their exact DOM parentage, not a misleading locator-kind conversion.
  const located = blocks.filter(
    (b) => b.content && b.locator.path && /\/main\[\d+\]\//.test(b.locator.path),
  );
  return located.flatMap((lead, i) => {
    if (lead.kind !== 'paragraph' || lead.locator.kind !== 'html') return [];
    const phrase =
      /^(?:this|the) (?:manual|guide|document) (?:applies to|covers) (?:the )?(?:following )?([^:;,.]+?) models?\s*:?\s*$/i.exec(
        lead.content!,
      );
    const role = phrase && namedRole(phrase[1]!);
    if (!role) return [];
    const list = located[i + 1];
    const root = lead.locator.path!.slice(0, lead.locator.path!.lastIndexOf('/'));
    if (
      list?.kind !== 'list' ||
      !list.locator.path!.startsWith(root + '/') ||
      /\/section\[\d+\]\//.test(list.locator.path!.slice(root.length))
    )
      return [];
    const matches = located.filter(
      (b) =>
        b.kind === 'list_item' &&
        b.content?.trim() === model &&
        b.locator.path!.slice(0, b.locator.path!.lastIndexOf('/')) === list.locator.path,
    );
    if (matches.length !== 1) return [];
    const evidence = [lead, matches[0]!].map((b) => ({
      text: b.content!,
      locator: b.locator.path!,
    }));
    return [{ role, evidence }];
  });
}

function inverterPorts(lines: Passage[], scope: ProductInterfaceScope, model: string) {
  const pairs =
    pair(
      lines,
      /negative\s*\(-\)\s*dc input terminal$/i,
      /positive\s*\(\+\)\s*dc input terminal$/i,
    ) ??
    pair(
      lines,
      /positive\s*\(\+\)\s*dc input terminal$/i,
      /negative\s*\(-\)\s*dc input terminal$/i,
    );
  const explicit = lines.filter((l) => /^ac output connection through\b/i.test(l.text));
  for (const domain of ['dc', 'ac'] as const) {
    const inlet = domain === 'dc';
    const direction = inlet ? 'input' : 'output';
    const id = inlet ? 'inverter.input' : 'inverter.ac_output';
    const label = inlet ? 'DC input terminals' : 'AC output terminals';
    const labels = lines.filter((l) =>
      new RegExp(
        '^' +
          domain +
          ' (?:' +
          direction +
          ' )?(?:power )?(?:terminals|connectors)(?: max wire size)?$',
      ).test(normalizedTitle(l.text)),
    );
    const opposite = lines.filter((l) =>
      new RegExp(
        '^' + domain + ' ' + (inlet ? 'output' : 'input') + ' (?:power )?(?:terminals|connectors)$',
      ).test(normalizedTitle(l.text)),
    );
    const details = inlet ? (pairs ?? []) : explicit;
    // A polarity pair or an explicit connection description is stronger
    // than a repeated caption, including in a troubleshooting sentence.
    const evidence = details.length ? details : labels;
    if (!evidence.length) continue;
    const pages = new Set(evidence.map((l) => l.locator.split('/text/')[0]));
    const restrictions = [
      ...contrarySide(lines, model, direction, domain),
      ...lines.filter(
        (l) =>
          pages.has(l.locator.split('/text/')[0]) &&
          !/\b(?:terminals?|ports?|connectors?)\b/i.test(l.text) &&
          /\b(?:only for|except for|(?:model|variant)s?.* only)\b/i.test(l.text),
      ),
    ];
    if (
      opposite.length ||
      restrictions.length ||
      pages.size > 1 ||
      (scope.role === 'inverter_charger' &&
        !details.length &&
        !labels.every((l) => normalizedTitle(l.text).includes(direction)))
    ) {
      scope.holds.push({
        reason: 'Confirm which model, direction and operating mode own the ' + label + '.',
        evidence: [...evidence, ...opposite, ...restrictions],
      });
      continue;
    }
    if (!inlet && explicit.length === 1 && !/[.)]$/.test(explicit[0]!.text)) {
      const next = lines[lines.indexOf(explicit[0]!) + 1];
      if (next && /^interrupter\b/i.test(next.text)) evidence.push(next);
    }
    scope.ports.push({ id, label, direction, domain, evidence });
  }
}

/** Read only source statements here, including exact headings and named
 * terminals without an engineering consumer. A role is not a blanket
 * grant to the ratings, other documents, other roles or installed use. */
export function discoverInterfaceScopes(input: InterfaceInputs): ProductInterfaceScope[] {
  const { intake, qualified_facts, captures } = input;
  const model = intake.product_model;
  const declarations = publicationDeclarations({
    ...input,
    preparation_revision: PUBLICATION_AUTHORITY,
  });
  return input.document_extractions.flatMap((doc) => {
    const capture_digest = doc.source_capture.digest;
    const capture = captures.find((c) => artifactDigest(c) === capture_digest);
    if (
      (doc.status !== 'extracted' &&
        !(
          doc.status === 'partially_extracted' &&
          qualified_facts.some(
            (f) =>
              f.document_extraction?.digest === artifactDigest(doc) &&
              f.qualifier_version === ORDER_MARKING,
          )
        )) ||
      capture?.disposition !== 'authoritative' ||
      !capture.content_digest
    )
      return [];
    const digest = capture.content_digest;
    const document_digest = artifactDigest(doc);
    const bindings = declarations.filter(
      (b) => b.document_digest === document_digest && b.capture_digest === capture_digest,
    );
    const stated = manualFunctions(doc.blocks, model);
    // The role may be printed in an exact cover row while its speed table
    // still needs an applicability decision. The structural reader already
    // proved adjacent glyph runs and kept the row's literal subject spans.
    const fan = qualified_facts.find(
      (f) =>
        !f.human_source &&
        f.source_capture.digest === capture_digest &&
        f.document_extraction?.digest === document_digest &&
        f.metadata.raw_identifier === model &&
        f.evidence?.some((e) => e.note === STRUCTURED_RATING) &&
        witness(f, 'qualifier').some((e) => /^(?:fan |motor )?speed:?$/i.test(e.text)) &&
        witness(f, 'subject').some((e) => /\bfan$/i.test(e.text)),
    );
    const fanTitle = fan ? witness(fan, 'subject') : [];
    const rows = qualified_facts.filter((f) => {
      if (
        f.human_source ||
        f.source_capture.digest !== capture_digest ||
        f.document_extraction?.digest !== document_digest
      )
        return false;
      const a = f.metadata.applicability;
      return a.kind === 'exact_product'
        ? a.value === model
        : ['exact_mpn_or_sku', 'exact_sku'].includes(a.kind)
          ? !!intake.manufacturer_part_number && a.value === intake.manufacturer_part_number
          : a.kind === 'unresolved' &&
            f.qualifier_version === PDF_PV_SCOPE &&
            f.metadata.raw_identifier === model &&
            [COMMON_CELL_REVIEW, SHARED_PANEL_REVIEW].includes(
              f.metadata.alternative_interpretations?.[0] ?? '',
            );
    });
    const lines = doc.blocks.flatMap((b) =>
      b.locator.kind === 'pdf' && b.kind === 'text_block' && b.content && b.locator.path
        ? [{ text: b.content.trim(), locator: b.locator.path }]
        : [],
    );
    const cover = lines.filter((l) => l.locator.startsWith('/pdf/page/1/'));
    const primary = doc.blocks.filter(
      (b) =>
        b.kind === 'heading' &&
        b.heading_level === 1 &&
        b.content &&
        b.locator.path &&
        /\/main\[\d+\]\//.test(b.locator.path),
    );
    const main = primary.length === 1 ? primary[0] : undefined;
    const exactHead =
      main?.content?.trim() === model
        ? [{ text: main.content.trim(), locator: main.locator.path! }]
        : [];
    if (main?.content?.startsWith(model + ' ')) {
      const suffix = main.content
        .slice(model.length)
        .trim()
        .replace(/^\d+(?:\.\d+)?\s*V(?:olts?)?\s+/i, '');
      const type = namedRole(suffix.replace(/^(?:agm|lithium|vrla|lifepo4)\s+(?=battery$)/i, ''));
      if (type)
        stated.push({
          role: type,
          evidence: [{ text: main.content, locator: main.locator.path! }],
        });
    }
    const modelHeading = cover.filter(
      (l) => l.text.replace(/^model\s*:?\s+/i, '').replace(/:$/, '') === model,
    );
    const plate =
      input.preparation_revision === PUBLICATION_AUTHORITY ? contactPlate(doc, model) : undefined;
    const compact =
      input.preparation_revision === PUBLICATION_AUTHORITY && doc.status === 'extracted'
        ? compactSpecification(doc.blocks, model, intake.manufacturer_part_number, doc)
        : undefined;
    const identity_evidence = distinct([
      ...(compact ? [compact.evidence[1]!] : []),
      ...(plate ? [plate.identity] : []),
      ...rows.flatMap((f) => witness(f, 'subject')),
      ...exactHead,
      ...modelHeading,
      ...stated.map((s) => s.evidence.at(-1)!),
      ...fanTitle,
    ]);
    if (!identity_evidence.length) return [];
    const scopes: ProductInterfaceScope[] = [];
    function add(role: Role, evidence: Passage[], family_review = false) {
      if (!evidence.length) return;
      let scope = scopes.find((s) => s.role === role);
      if (!scope) {
        scope = {
          capture_digest,
          document_digest,
          digest,
          uri: capture!.final_uri ?? capture!.requested_uri,
          role,
          token: roleTokens[role] ?? role,
          identity_evidence,
          evidence: [],
          family_review,
          ports: [],
          logical: [],
          holds: [],
        };
        scopes.push(scope);
      }
      scope.evidence = distinct([...scope.evidence, ...evidence]);
      scope.family_review ||= family_review;
      return scope;
    }
    // In a truncated catalogue only the complete local ordering row
    // was qualified. Never run whole-publication scope discovery over it.
    if (doc.status === 'partially_extracted') {
      for (const row of rows) {
        if (row.qualifier_version !== ORDER_MARKING) continue;
        const mark = protectionNameplateMeaning(row);
        if (mark && mark.kind !== 'circuit_breaker')
          add(mark.kind, witness(row, 'subject', 'label', 'value', 'context'));
      }
      return scopes;
    }
    if (compact) {
      const scope = add(compact.role, compact.evidence)!;
      scope.holds.push(...compact.issues);
      if (compact.context.length) scope.publication_context = compact.context;
      if (compact.role === 'disconnect') scope.token = 'single_circuit_dc_switch';
      const channels =
        compact.role === 'disconnect'
          ? ['contact_a', 'contact_b']
          : compact.role === 'dc_dc_converter'
            ? ['input', 'output']
            : compact.role === 'battery'
              ? ['battery']
              : [];
      for (const side of channels)
        scope.logical.push({
          id: compact.role + '.' + side,
          label: side,
          domain: 'dc',
          direction: side === 'input' || side === 'output' ? side : 'bidirectional',
          evidence: compact.evidence,
        });
      return scopes;
    }
    // Exact row and family declarations share the same source proofs with
    // the operator, including the independent direction/domain table for DC.
    for (const b of bindings) {
      if (b.kind === 'role' && b.candidate_role && b.candidate_role !== 'solar_charge_controller')
        add(b.candidate_role, b.evidence, b.scope === 'family_review');
    }
    for (const entry of stated) {
      const scope = add(entry.role, entry.evidence)!;
      if (
        intake.manufacturer_part_number &&
        !identity_evidence.some((e) => e.text === intake.manufacturer_part_number)
      ) {
        scope.family_review = true;
        scope.holds.push({
          reason:
            'The model is named. Confirm the selected order code and options before releasing variant-specific values.',
          evidence: entry.evidence,
        });
      }
    }
    // A shared cover identifies the function only when the exact product
    // already owns the local electrical rows. A model list on its own cannot
    // lend a sibling's contacts or turn a charger into a supply converter.
    if (input.preparation_revision === PUBLICATION_AUTHORITY && input.proposals && input.bridge) {
      const battery = storageInterfaceRange(
        qualified_facts,
        input.proposals,
        input.bridge.projected_proposal_ids,
      );
      if (battery && battery.rows.every((r) => rows.includes(r)))
        add(
          'battery',
          battery.rows.flatMap((r) => witness(r, 'subject', 'label', 'value')),
        );
    }
    const labels = (re: RegExp) =>
      rows.filter((r) => re.test(r.metadata.source_label?.trim() ?? ''));
    // Independent DC service witnesses allow one contact rating to be
    // withdrawn without withdrawing all the other supported duties.
    const contact =
      input.preparation_revision === PUBLICATION_AUTHORITY
        ? rows.filter(
            (r) =>
              positionedContactService(r, r.metadata.source_label?.trim() ?? '') &&
              !r.metadata.alternative_interpretations?.length &&
              /^\d+(?:\.\d+)?\s*A\s*DC$/i.test(String(r.metadata.raw_value)),
          )
        : labels(/^continuous rating:?$/i);
    const onOff = cover.filter((l) => /\bsingle circuit on\s*\/\s*off$/i.test(l.text));
    const switchHeading = cover.filter((l) => /^battery switch$/i.test(l.text));
    if (
      (input.preparation_revision === PUBLICATION_AUTHORITY
        ? contact.length > 0 ||
          (!!plate &&
            !plate.ambiguous &&
            cover[cover.indexOf(switchHeading[0]!) + 1]?.locator === plate.identity.locator)
        : contact.length === 1) &&
      onOff.length === 1 &&
      switchHeading.length === 1 &&
      cover.indexOf(switchHeading[0]!) === cover.indexOf(onOff[0]!) + 1 &&
      contact.every((f) =>
        witness(f, 'subject').some(
          (s) => s.locator === cover[cover.indexOf(switchHeading[0]!) + 1]?.locator,
        ),
      ) &&
      (!contact.length || /\bDC$/i.test(String(contact[0]!.metadata.raw_value)))
    ) {
      const scope = add('disconnect', [
        ...onOff,
        ...switchHeading,
        ...(contact[0] ? witness(contact[0], 'subject') : [plate!.identity]),
        ...(input.preparation_revision === PUBLICATION_AUTHORITY
          ? contact.flatMap((f) => witness(f, 'label', 'value'))
          : []),
      ])!;
      // A single explicitly switched circuit supports the two logical
      // states. A generic switch title or a contact rating alone cannot.
      if (!scope.family_review && scope.evidence[0]?.locator === onOff[0]!.locator)
        scope.token = 'single_circuit_dc_switch';
      for (const id of ['contact_a', 'contact_b'])
        scope.logical.push({
          id: 'disconnect.' + id,
          label: 'Single circuit contact',
          domain: 'dc',
          direction: 'bidirectional',
          evidence: scope.evidence,
        });
    }
    const dcTitle = cover.filter((l) =>
      /^(?:\d+(?:\.\d+)?\s*W\s+)?(?:DIN\s+Rail\s+Type\s+)?DC[\s/-]+DC\s+Converter$/i.test(l.text),
    );
    const inputRows = labels(/^voltage range(?:\s+note[. ]*\d+)?$/i);
    const output = labels(/^dc voltage$/i);
    if (
      dcTitle.length &&
      new Set(dcTitle.map((l) => l.text)).size === 1 &&
      inputRows.length === 1 &&
      output.length === 1 &&
      [inputRows[0]!, output[0]!].every(
        (r) =>
          r.metadata.raw_identifier === model &&
          witness(r, 'subject').some((s) => s.text === model),
      ) &&
      witness(inputRows[0]!, 'subject').some((s) =>
        witness(output[0]!, 'subject').some((v) => s.locator === v.locator),
      ) &&
      /vdc$/i.test(String(inputRows[0]!.metadata.raw_value))
    ) {
      const scope = add('dc_dc_converter', [dcTitle[0]!, ...witness(inputRows[0]!, 'subject')])!;
      for (const [direction, row] of [
        ['input', inputRows[0]!],
        ['output', output[0]!],
      ] as const)
        scope.logical.push({
          id: 'dc_converter.' + direction,
          label: 'DC ' + direction,
          domain: 'dc',
          direction,
          evidence: witness(row, 'label', 'value', 'subject'),
        });
    }
    // Source-owned HTML tables and the visible page are distinct extractions
    // of one capture. Neither a different URL nor an identical model elsewhere
    // may supply its heading. Keep the exact row as the primary witness.
    const page = input.document_extractions.flatMap((other) =>
      other.source_capture.digest === capture_digest && other.status === 'extracted'
        ? other.blocks.filter(
            (b) => b.locator.kind === 'html' && b.locator.path?.includes('/main['),
          )
        : [],
    );
    const headings = page.filter((b) => b.kind === 'heading' && b.heading_level === 1);
    const heading = headings.length === 1 ? headings[0] : undefined;
    if (
      heading?.content &&
      heading.locator.path &&
      /\b(?:LiFePO4|lithium|AGM|lead[- ]acid)\s+battery(?:\s*\([^()]+\))?$/i.test(
        heading.content.trim(),
      ) &&
      labels(/^nominal capacity$/i).length === 1 &&
      labels(/^max(?:imum)? continuous discharge (?:amps|current)$/i).length === 1 &&
      rows.some(
        (r) =>
          r.metadata.applicability.kind === 'exact_mpn_or_sku' &&
          witness(r, 'subject').some((s) => s.text === intake.manufacturer_part_number),
      )
    ) {
      add('battery', [
        ...witness(labels(/^nominal capacity$/i)[0]!, 'subject'),
        { text: heading.content, locator: heading.locator.path },
      ]);
    }
    if (fan) {
      const scope = add('load', fanTitle)!;
      scope.logical.push({
        id: 'load.supply',
        label: 'Fan supply',
        domain: 'unknown',
        direction: 'input',
        evidence: fanTitle,
      });
      if (fan.metadata.applicability.kind === 'unresolved')
        scope.holds.push({
          reason:
            fan.metadata.applicability.reason ?? 'Confirm the speed table covers this exact model.',
          evidence: [...fanTitle, ...witness(fan, 'label', 'qualifier')],
        });
    }
    const controller = controllerTerminalScope(lines, model);
    if (controller && (rows.length || controller.ownership.length || modelHeading.length === 1)) {
      const scope = add(
        'solar_charge_controller',
        [controller.heading, ...controller.ownership],
        true,
      )!;
      scope.ports.push(...controller.terminals.map((t) => ({ ...t, domain: 'dc' as const })));
      scope.holds.push(...controller.holds);
    }
    // A family name in comparative prose alone does not identify a product.
    // Require the printed family on its own cover and in the title imprint,
    // an exact selected panel-power column, and its battery output schedule.
    if (
      !controller &&
      rows.some(
        (r) =>
          r.metadata.applicability.kind === 'exact_product' &&
          /^max(?:imum)? recommended panel power:?$/i.test(r.metadata.source_label ?? ''),
      )
    ) {
      for (const family of cover) {
        if (!model.startsWith(family.text + '-')) continue;
        const title = cover.find((l) =>
          l.text.toLowerCase().includes(' ' + family.text.toLowerCase() + ' data sheet'),
        );
        const declaration = cover.find((l) =>
          l.text.toLowerCase().includes(' ' + family.text.toLowerCase() + ' mppt controller,'),
        );
        const output = lines.find((l) => /^rated battery \(output\) current:?$/i.test(l.text));
        if (title && declaration && output)
          add('solar_charge_controller', [title, family, declaration, output], true);
      }
    }
    const chargerHeading = cover.filter((l) => normalizedTitle(l.text) === 'dc dc battery charger');
    const part = intake.manufacturer_part_number;
    if (
      chargerHeading.length === 1 &&
      part &&
      rows.some((r) => r.metadata.applicability.kind === 'exact_mpn_or_sku')
    ) {
      const own = lines.filter(
        (l) =>
          l.text.endsWith('(' + part + ')') &&
          /^\d+(?:\.\d+)?\s*a dc dc battery charger$/.test(
            normalizedTitle(l.text.slice(0, -part.length - 2)),
          ),
      );
      if (own.length === 1) {
        const scope = add('charger', [...chargerHeading, ...own], true)!;
        scope.holds.push({
          reason:
            'Confirm the order code and edition independently. The declaration identifies the printed part number only.',
          evidence: [...own, ...identity_evidence],
        });
        for (const direction of ['input', 'output'] as const) {
          const label = direction === 'input' ? 'DC input terminals' : 'DC output terminals';
          const sections = lines.flatMap((title, i) => {
            if (normalizedTitle(title.text) !== direction + ' side') return [];
            const page = lines.filter(
              (l) => l.locator.split('/text/')[0] === title.locator.split('/text/')[0],
            );
            const following = page.slice(page.indexOf(lines[i]!) + 1);
            const nextSide = following.findIndex((l) =>
              /^(?:input|output) side$/.test(normalizedTitle(l.text)),
            );
            const section = nextSide < 0 ? following : following.slice(0, nextSide);
            const contacts = ['positive', 'negative'].map((polarity) =>
              section.filter(
                (l) => normalizedTitle(l.text) === polarity + ' ' + direction + ' terminal',
              ),
            );
            return contacts.every((c) => c.length === 1) &&
              !page.some(
                (l) =>
                  !/\b(?:terminals?|ports?|connectors?)\b/i.test(l.text) &&
                  /\b(?:only for|except for|(?:models?|variants?).* only)\b/i.test(l.text),
              )
              ? [[title, ...contacts.flat()]]
              : [];
          });
          const restrictions = contrarySide(lines, part, direction, 'dc');
          if (sections.length && restrictions.length)
            scope.holds.push({
              reason: 'Resolve the model restriction on ' + label + '.',
              evidence: [...sections.flat(), ...restrictions],
            });
          else if (sections.length === 1)
            scope.ports.push({
              id: direction === 'input' ? 'charge_controller.input' : 'charge_controller.battery',
              label,
              direction,
              domain: 'dc',
              evidence: sections[0]!,
            });
        }
      }
    }
    for (const row of rows) {
      const point = loadOperatingPoint(row);
      if (point) {
        const supply = witness(row, 'qualifier');
        const scope = add('load', supply)!;
        if (!scope.logical.length)
          scope.logical.push({
            id: 'load.supply',
            label: 'DC load supply',
            domain: 'dc',
            direction: 'input',
            evidence: supply,
          });
      }
      const mark = protectionNameplateMeaning(row);
      if (mark)
        add(
          mark.kind === 'circuit_breaker' ? 'breaker' : mark.kind,
          witness(row, 'subject', 'label', 'value', 'context'),
        );
      const label = row.metadata.source_label?.trim() ?? '';
      if (
        /^(?:product (?:type|role|function)|function|capability)$/i.test(label) &&
        typeof row.metadata.raw_value === 'string' &&
        !row.metadata.alternative_interpretations?.length &&
        row.qualification_state === 'structurally_supported'
      ) {
        const role = namedRole(row.metadata.raw_value);
        if (role) add(role, witness(row, 'label', 'value', 'subject'));
      }
      if (/^load disconnect delay$/i.test(label)) add('disconnect', witness(row, 'label'));
      const titles = witness(row, 'context', 'applicability').filter((e) =>
        e.text.split('|').some((part) => moduleTitle(part.replace(/s$/i, ''))),
      );
      if (titles.length) add('other', titles, row.metadata.applicability.kind === 'unresolved');
    }
    if (rows.length) {
      const dataSheet = lines.filter((l) => /\bPV module product datasheet\b/i.test(l.text));
      if (dataSheet.length === 1) add('other', dataSheet, true);
      const battery =
        pair(cover, /^battery$/i, /^(?:VRLA AGM\b|Gel\b|AGM\b)/i) ??
        pair(cover, /rechargeable lithium$/i, /^\(LiFePO4\)$/i);
      if (battery) add('battery', battery);
      const monitor = identity_evidence.filter(
        (e) =>
          e.text.toLowerCase() === model.toLowerCase() + ' battery monitor' &&
          /\/h1\[\d+\]$/.test(e.locator),
      );
      if (monitor.length === 1) add('monitor', monitor);
      const breaker = pair(cover, /^\d+[ -]pole (?:outdoor|indoor)$/i, /^circuit breaker box$/i);
      if (
        breaker &&
        rows.some((r) => /^rated current$/i.test(r.metadata.source_label ?? '')) &&
        cover.some((l) => /^breaking capacity$/i.test(l.text))
      )
        add('breaker', breaker, true);
      const distribution =
        pair(lines, /^dc$/i, /^distribution\b/i) ??
        lines.filter((l) => /^DC distribution(?: panel)?$/i.test(l.text));
      if (distribution.length) {
        const scope = add('distribution_panel', distribution, true)!;
        const inlet = pair(
          lines,
          /\bconnector is labeled DCIN\b/i,
          /normally used to connect to the power supply/i,
        );
        if (inlet) {
          const i = lines.indexOf(inlet[0]!);
          // Include the alternate feed and fuse restriction. The only
          // proposed inlet is the marked one; alternate use remains open.
          scope.ports.push({
            id: 'distribution.input',
            label: 'Marked DCIN connector only',
            domain: 'dc',
            direction: 'input',
            evidence: lines.slice(i, i + 4),
          });
        }
      }
    }
    const roleTitles = cover.filter((l) =>
      /^(?:(?:\S+™)\s+)?inverter(?:[ /-]+charger)?[.:]?$/i.test(l.text),
    );
    const inverterPair = pair(cover, /^DC[-/]AC Power$/i, /^inverter$/i);
    if (inverterPair) add('inverter', inverterPair, true);
    else if (roleTitles.length === 1)
      add(/charger/i.test(roleTitles[0]!.text) ? 'inverter_charger' : 'inverter', roleTitles, true);
    for (const heading of modelHeading) {
      const title = cover[cover.indexOf(heading) + 1];
      if (!title) continue;
      const role = namedRole(title.text);
      if (role) add(role, [title]);
      if (
        /^(?:ceiling|wall|ceiling wall|ventilation|exhaust) fan$/.test(normalizedTitle(title.text))
      )
        add('load', [title]);
    }
    if (input.preparation_revision === PUBLICATION_AUTHORITY && !scopes.length) {
      // A device that declares its own DC supply is a consuming input.
      // Do not infer the monitor architecture, relay paths or sensor circuitry.
      const supply = labels(/^supply voltage:?$/i).filter(
        (f) =>
          !f.metadata.alternative_interpretations?.length &&
          !f.metadata.conditions?.length &&
          /v\s*dc$/i.test(String(f.metadata.raw_value)),
      );
      // A separate DC output could make this a converter or source.
      // Keep its existing supply-only property without guessing the function.
      if (supply.length === 1 && !labels(/^(?:dc )?output voltage/i).length) {
        const evidence = witness(supply[0]!, 'subject', 'label', 'value');
        if (evidence.length >= 3)
          add('load', evidence)!.logical.push({
            id: 'load.supply',
            label: 'Device supply only',
            direction: 'input',
            domain: 'dc',
            evidence,
          });
      }
      const panel = cover.filter((l) =>
        /^(?:(?:mono|poly)crystalline |photovoltaic |solar |pv )module$/i.test(l.text),
      );
      const measurements = rows.filter((f) =>
        f.qualifier_version?.includes('pdf-pv-reference-context.v1'),
      );
      if (
        new Set(panel.map((p) => normalizedTitle(p.text))).size === 1 &&
        measurements.length &&
        modelHeading.length === 1
      ) {
        const evidence = [modelHeading[0]!, panel[0]!, ...witness(measurements[0]!, 'subject')];
        add('other', evidence)!.logical.push({
          id: 'module.output',
          label: 'Generating output',
          direction: 'output',
          domain: 'dc',
          evidence,
        });
      }
      // Native table cells and the visible declaration live in different
      // extractions. Join only inside one captured page and one main region.
      // A meter's operating range does not identify its supply or channels.
      const ranges = labels(/^operating temperature range$/i);
      const owner =
        ranges.length === 1 ? witness(ranges[0]!, 'subject').filter((p) => p.text === model) : [];
      // Native row ownership uses a byte span for the subject and a DOM
      // locator for the same qualified cell. Only the latter names the region.
      const cell = ranges.length === 1 ? witness(ranges[0]!, 'value') : [];
      const section = cell[0]?.locator.match(/^.*?\/main\[\d+\]\//)?.[0];
      const accessory = page.filter(
        (b) =>
          b.kind === 'paragraph' &&
          b.locator.path &&
          /^the (?:remote|display) meter[™®]? \([^)]+\) provides .*monitoring\b/i.test(
            b.content ?? '',
          ) &&
          b.content?.split('(')[1]?.split(')')[0] === model,
      );
      if (
        accessory.length === 1 &&
        owner.length === 1 &&
        cell.length === 1 &&
        section &&
        accessory[0]!.locator.path!.startsWith(section)
      ) {
        const meter = accessory[0]!;
        const evidence = [{ text: meter.content!, locator: meter.locator.path! }, ...owner];
        const scope = add('monitor', evidence)!;
        scope.holds.push({
          reason:
            'The meter function is independent of the unknown supply domain and measurement connection.',
          evidence,
        });
      }
      const charging = labels(/^charge rating$/i);
      const pv = labels(/^max\.? pv open circuit voltage \(voc\)$/i);
      if (
        charging.length === 1 &&
        pv.length === 1 &&
        [...charging, ...pv].every(
          (f) =>
            f.metadata.raw_identifier === model &&
            witness(f, 'subject').some((e) => e.text === model),
        )
      ) {
        const evidence = [...charging, ...pv].flatMap((f) =>
          witness(f, 'subject', 'label', 'value'),
        );
        const scope = add('solar_charge_controller', evidence)!;
        scope.logical.push(
          {
            id: 'charge_controller.input',
            label: 'PV input',
            domain: 'dc',
            direction: 'input',
            evidence,
          },
          {
            id: 'charge_controller.battery',
            label: 'Charge output',
            domain: 'dc',
            direction: 'output',
            evidence,
          },
        );
      }
    }
    for (const scope of scopes) {
      const { role } = scope;
      if (
        role === 'solar_charge_controller' &&
        scope.evidence.some((e) => /\b(?:mppt|maximum power point tracking)\b/i.test(e.text)) &&
        !scope.evidence.some((e) => /\b(?:pwm|pulse width modulation)\b/i.test(e.text))
      )
        scope.token = 'mppt';
      if (role === 'inverter' || role === 'inverter_charger') inverterPorts(lines, scope, model);
      // Connector form and contact names may be known without enough
      // evidence for a selectable group. Keep all alternatives with their
      // original witnesses. A later independent terminal selection is required.
      for (const form of bindings.filter((b) => b.kind === 'terminal_form')) {
        if (
          (role === 'battery' && !form.direction) ||
          (role === 'dc_dc_converter' && form.direction)
        )
          scope.holds.push({ reason: form.question, evidence: form.evidence });
      }
      if (scope.role === 'battery') {
        const forms = cover.filter((e) => /^terminal type$/i.test(e.text));
        const codes = identity_evidence.filter((e) =>
          cover.some((l) => l.locator === e.locator && l.text === part),
        );
        if (forms.length === 1 && codes.length === 1) {
          const index = cover.findIndex((e) => e.locator === codes[0]!.locator);
          const option = cover[index + 1];
          if (option && /^[A-Z][A-Z0-9-]+$/.test(option.text) && cover.indexOf(forms[0]!) < index)
            scope.holds.push({
              reason:
                'Does this adjacent terminal code belong to the selected order column? Confirm the form and polarity independently.',
              evidence: [forms[0]!, codes[0]!, option],
            });
        }
      }
      if (scope.token === 'solar') {
        // Specification prose can identify a candidate connector even when
        // a sales page also mentions compatible equipment. Offer context to
        // review only. Never turn this into fitted terminal ownership.
        const mentions = doc.blocks.flatMap((b) =>
          b.kind === 'list_item' &&
          b.locator.path &&
          b.content &&
          /\bconnectors?\b/i.test(b.content) &&
          /\b(?:cables?|junction box)\b/i.test(b.content)
            ? [{ text: b.content, locator: b.locator.path }]
            : [],
        );
        if (mentions.length)
          scope.holds.push({
            reason:
              'Which connector and cable option ships on this model? Reconcile product and connected-equipment descriptions before assigning terminals.',
            evidence: mentions,
          });
        for (const [i, head] of lines.entries()) {
          if (!/^(?:(?:standard|custom) )?connector(?:s)?:?$/i.test(head.text)) continue;
          const rest = lines.slice(i + 1);
          const stop = rest.findIndex(
            (e) =>
              e.locator.split('/text/')[0] !== head.locator.split('/text/')[0] ||
              /^(?:cable length|.+:|.*(?:characteristics|specifications))$/i.test(e.text),
          );
          const values = rest.slice(0, stop === -1 ? undefined : stop);
          // A run continuing to an unrelated heading has no proved end.
          if (!values.length || stop < 0) continue;
          scope.holds.push({
            reason:
              'Which connector option applies to this module order? Establish mating and polarity separately.',
            evidence: [head, ...values],
          });
        }
      }
      if (role === 'charger' || role === 'dc_dc_converter') {
        for (const side of bindings.filter((b) => b.kind === 'logical_side')) {
          if (!side.direction) continue;
          scope.logical.push({
            id: role + '.' + side.direction,
            label: side.value,
            domain: side.domain ?? 'unknown',
            direction: side.direction,
            evidence: side.evidence,
          });
        }
      }
      for (const p of scope.ports)
        scope.logical.push({
          id: p.id,
          label: p.label,
          domain: p.domain,
          direction: p.direction,
          evidence: p.evidence,
        });
      for (const row of rows) {
        const key = normalizedTitle(row.metadata.source_label ?? '');
        const evidence = witness(row, 'label', 'subject');
        if (!evidence.length || row.metadata.applicability.kind === 'unresolved') continue;
        function logical(
          id: string,
          label: string,
          domain: Logical['domain'],
          direction: Logical['direction'],
        ) {
          if (!scope.logical.some((l) => l.id === id))
            scope.logical.push({ id, label, domain, direction, evidence });
        }
        if (role === 'disconnect' && /^(?:max|maximum) continuous load current$/.test(key))
          logical('switch.load', 'Load contact', 'unknown', 'output');
        if (role === 'disconnect' && key === 'connection')
          scope.holds.push({
            reason:
              'Which contacts and direction does this connection specification cover? A thread designation does not establish polarity, entry or exit.',
            evidence: witness(row, 'label', 'value', 'subject'),
          });
        if (
          role === 'battery' &&
          key === 'capacity' &&
          row.evidence?.some((e) => e.role === 'qualifier' && /discharg/i.test(e.text ?? ''))
        ) {
          evidence.push(...witness(row, 'qualifier', 'value'));
          logical('battery.discharge', 'Discharge capacity test', 'dc', 'output');
        }
        if (role === 'battery' && /\bdischarge current$/.test(key))
          logical('battery.discharge', 'Discharge', 'dc', 'output');
        if (role === 'battery' && /\bcharge current$/.test(key))
          logical('battery.charge', 'Charge', 'dc', 'input');
        if (
          role === 'other' &&
          scope.token === 'solar' &&
          /\b(?:open circuit voltage|short circuit current|maximum power voltage)\b/.test(key)
        )
          logical('pv_source.output', 'PV source', 'dc', 'output');
        if (role === 'dc_dc_converter') {
          const sides = witness(row, 'qualifier').filter((e) => /^(?:input|output)$/i.test(e.text));
          if (sides.length === 1) {
            const direction = sides[0]!.text.toLowerCase() === 'input' ? 'input' : 'output';
            evidence.push(...sides);
            logical('dc_converter.' + direction, 'DC ' + direction, 'dc', direction);
          }
        }
        if (
          role === 'charger' &&
          /^(?:dc )?(?:input|output) voltage range$/.test(key) &&
          chargerHeading.length === 1
        ) {
          const inlet = key.includes('input');
          logical(
            inlet ? 'charge_controller.input' : 'charge_controller.battery',
            inlet ? 'DC input' : 'Charging output',
            'dc',
            inlet ? 'input' : 'output',
          );
        }
        if (role === 'solar_charge_controller') {
          if (
            (/\bpv\b/.test(key) && /\b(?:charge power|open circuit voltage)$/.test(key)) ||
            /^(?:max(?:imum)? input voltage|input voltage range)$/.test(key)
          )
            logical('charge_controller.input', 'PV supply', 'dc', 'input');
          if (
            /\b(?:rated charging current|rated battery output current|pv rated charge power)$/.test(
              key,
            )
          )
            logical('charge_controller.battery', 'Charging output', 'dc', 'output');
          if (/^maximum output current$/.test(key))
            logical('charge_controller.output', 'DC output', 'dc', 'output');
        }
        if (role === 'monitor' && /^supply (?:current|voltage)$/.test(key)) {
          const dc = rows.find(
            (f) =>
              /^supply voltage:?$/i.test(f.metadata.source_label ?? '') &&
              /\bDC$/i.test(String(f.metadata.raw_value)),
          );
          if (dc) evidence.push(...witness(dc, 'value'));
          logical('monitor.supply', 'Supply', dc ? 'dc' : 'unknown', 'input');
        }
        if (role === 'inverter' && /^declared conversion (input|output) voltage$/.test(key)) {
          if (key.includes('input'))
            logical('inverter.input', 'DC conversion input', 'dc', 'input');
          else logical('inverter.ac_output', 'AC conversion output', 'ac', 'output');
        }
      }
    }
    return scopes;
  });
}

export function productInterfaceScopes(prepared: ProductionIngestWorkflowResult) {
  return discoverInterfaceScopes(prepared);
}
