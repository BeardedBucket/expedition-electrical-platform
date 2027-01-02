import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import {
  artifactDigest,
  type DocumentBlock,
  type QualifiedFactArtifact,
} from './production-contracts.js';
import { PUBLICATION_CONVERSION_DECLARATION } from './publication-owned-specifications.js';
import { DETAILED_RATING_ROW } from './model-column-qualification.js';
import { PDF_RATING_SCHEDULE } from './pdf-layout-qualification.js';
import { COMMON_CELL_REVIEW } from './pdf-common-ratings.js';
import { PDF_PV_SCOPE } from './pdf-module-schedule.js';
import { PUBLICATION_AUTHORITY } from './publication-resolution.js';
import { controllerTerminalScope } from './structural-terminals.js';
export { controllerTerminalScope } from './structural-terminals.js';

type Ready = Extract<ProductionIngestWorkflowResult, { status: 'review_ready' }>;
export type InterfaceInputs = Pick<
  Ready,
  'intake' | 'qualified_facts' | 'captures' | 'document_extractions'
> &
  Partial<Pick<Ready, 'qualifications' | 'bridge' | 'proposals' | 'preparation_revision'>>;

const normalized = (text: string | undefined) => text?.trim().replace(/\s+/g, ' ') ?? '';
const ancestor = (path: string) => path.slice(0, path.lastIndexOf('/'));
const roleTerms: Readonly<
  Record<string, 'battery' | 'charger' | 'dc_dc_converter' | 'solar_charge_controller' | 'inverter'>
> = {
  battery: 'battery',
  'lithium battery': 'battery',
  'lifepo4 battery': 'battery',
  'battery to battery charger': 'charger',
  'dc-dc converter': 'dc_dc_converter',
  'dc to dc converter': 'dc_dc_converter',
  'solar charge controller': 'solar_charge_controller',
  inverter: 'inverter',
};
type Role = (typeof roleTerms)[string];
const declaredRole = (value: string) =>
  Object.hasOwn(roleTerms, value) ? roleTerms[value] : undefined;
type Passage = { text: string; locator: string };
type Binding = {
  kind: 'role' | 'terminal_form' | 'logical_side' | 'physical_port';
  scope: 'exact_product' | 'family_review';
  value: string;
  candidate_role?: Role;
  direction?: 'input' | 'output' | 'bidirectional';
  domain?: 'ac' | 'dc';
  rule: string;
  question: string;
  evidence: Passage[];
};

const pageOf = (line: Passage) => /^\/pdf\/page\/\d+\//.exec(line.locator)?.[0];
const only = (lines: Passage[], pattern: RegExp) => {
  const found = lines.filter((l) => pattern.test(normalized(l.text)));
  return found.length === 1 ? found[0] : undefined;
};

// One printed terminal diagram may supply three independent groups. The
// battery direction is scoped to charging, not a bidirectional grant. Do
// not stitch diagrams across pages or inherit a variant-only exception.
export function legacyControllerTerminalScope(lines: Passage[], model?: string) {
  const heading = only(lines, /^mppt solar charge controller$/i);
  if (!heading && model) {
    const cover = lines.filter((l) => pageOf(l) === '/pdf/page/1/');
    const role = only(cover, /^solar charge controllers with maximum power point tracking$/i);
    const id = cover.filter((l) => l.text.trim() === model + ':');
    const all = only(cover, /\(all models\) manual, revision \S+/i);
    if (!role || !all || id.length !== 1 || !only(cover, /^for models:$/i)) return;
    // A narrative connection must be owned by its own heading. Capture
    // the explicit pair of terminal names, never a battery mention in a
    // troubleshooting note. Connection order and installation stay open.
    const groups = [
      [
        'charge_controller.input',
        'PV terminals',
        'input',
        /^connecting the solar panel$/i,
        /^connect the solar panel to the ([A-Z0-9]+)\+ and \1- terminals\.(?:\s|$)/i,
      ],
      [
        'charge_controller.battery',
        'Battery terminals for charging',
        'output',
        /^connecting the battery$/i,
        /^connect the battery to the ([A-Z0-9]+)\+ and \1- terminals\.(?:\s|$)/i,
      ],
    ] as const;
    const terminals = groups.flatMap(([id, label, direction, section, pattern]) => {
      const h = only(lines, section),
        pair = only(lines, pattern);
      if (
        !h ||
        !pair ||
        lines.indexOf(h) + 1 !== lines.indexOf(pair) ||
        !pageOf(h) ||
        pageOf(h) !== pageOf(pair) ||
        lines.some(
          (l) =>
            pageOf(l) === pageOf(pair) &&
            /(?:\b(?:models?|variants?)\b.*\bonly\b|\b(?:only for|except for|for models?)\b)/i.test(
              l.text,
            ),
        )
      )
        return [];
      return [
        {
          id,
          label,
          direction,
          evidence: [pair, h],
          terminal: pattern.exec(pair.text)![1]!.toUpperCase(),
        },
      ];
    });
    const distinct = new Set(terminals.map((t) => t.terminal)).size === terminals.length;
    return {
      heading: role,
      ownership: [id[0]!, all],
      terminals: distinct
        ? terminals.map(({ id, label, direction, evidence }) => ({
            id,
            label,
            direction,
            evidence,
          }))
        : [],
    };
  }
  if (!heading || !pageOf(heading)) return;
  const named = [
    ['charge_controller.input', 'PV terminals', 'input', /^PV terminals?$/i],
    [
      'charge_controller.battery',
      'Battery terminals for charging',
      'output',
      /^battery terminals?$/i,
    ],
    ['charge_controller.load', 'Load terminals', 'output', /^load terminals?$/i],
  ] as const;
  const terminals = named.flatMap(([id, label, direction, pattern]) => {
    const line = only(lines, pattern);
    return line && pageOf(line) ? [{ id, label, direction, evidence: [line] }] : [];
  });
  const pages = new Set(terminals.map((t) => pageOf(t.evidence[0]!)));
  const foreign = lines.some(
    (l) =>
      pages.has(pageOf(l)) &&
      /\b(?:models?|variants?|only for|except for)\b/i.test(l.text) &&
      !/^model$/i.test(l.text),
  );
  return { heading, ownership: [], terminals: pages.size === 1 && !foreign ? terminals : [] };
}

// Publication role and interface evidence remains inspectable independently
// of issuer proof and rating applicability. A family diagram or pin table
// cannot itself select pins, grant a direction or create a fitted connection.
function scheduleBindings(
  lines: Passage[],
  rows: QualifiedFactArtifact[],
  model: string,
  part: string | undefined,
  structural: boolean,
): Binding[] {
  const schedule =
    rows.find(
      (f) =>
        f.qualifier_version === PDF_RATING_SCHEDULE &&
        f.qualification_state === 'structurally_supported' &&
        !f.metadata.alternative_interpretations?.length,
    ) ??
    rows.find(
      (f) =>
        f.qualifier_version === PDF_PV_SCOPE &&
        f.metadata.raw_identifier === model &&
        f.metadata.applicability.kind === 'unresolved' &&
        f.metadata.alternative_interpretations?.[0] === COMMON_CELL_REVIEW,
    );
  const identity =
    schedule?.evidence?.flatMap((e) =>
      e.role === 'subject' && e.text && e.locator?.path && e.locator.kind === 'pdf'
        ? [{ text: e.text, locator: e.locator.path }]
        : [],
    ) ?? [];
  if (!identity.length) return [];
  const bindings: Binding[] = [];
  const role = (
    candidate_role: Role,
    heading: Passage,
    scope: 'exact_product' | 'family_review' = 'family_review',
  ) => {
    bindings.push({
      kind: 'role',
      candidate_role,
      scope,
      value: heading.text,
      rule: 'schedule-and-role-heading.v1',
      question:
        'Does the printed function apply to this exact model and edition? Publisher and rating scope require independent evidence.',
      evidence: [heading, ...identity],
    });
  };
  const controller = structural
    ? controllerTerminalScope(lines, model)
    : legacyControllerTerminalScope(lines, model);
  if (controller) {
    role('solar_charge_controller', controller.heading);
    for (const group of controller.terminals)
      bindings.push({
        kind: 'physical_port',
        scope: 'family_review',
        value: group.label,
        direction: group.direction,
        domain: 'dc',
        rule: 'controller-named-terminals.v1',
        question:
          'Does this diagram identify the ' +
          group.label +
          ' for the selected model? Confirm each group independently in scoped review.',
        evidence: [...group.evidence, controller.heading, ...controller.ownership, ...identity],
      });
  }
  const family = only(lines, /^(?:continuous )?MPPT solar charge controllers$/i);
  if (
    !structural &&
    family &&
    lines.some((l) => pageOf(l) === pageOf(identity[0]!) && /^models\*?:$/i.test(l.text))
  )
    role('solar_charge_controller', family);
  const battery = only(lines, /^battery models$/i);
  const listed = lines.filter(
    (l) => battery && pageOf(l) === pageOf(battery) && l.text.split('|')[0]?.trim() === model,
  );
  if (
    battery &&
    part &&
    listed.length === 1 &&
    listed[0]!.text.split('|').length === 2 &&
    listed[0]!.text.split('|')[1]!.trim() === part &&
    identity.some((l) => l.text === model) &&
    identity.some((l) => l.text === part)
  ) {
    role('battery', battery, 'exact_product');
    bindings[bindings.length - 1]!.evidence.push(listed[0]!);
    const neg = only(lines, /^battery negative \(-\) (?:dual )?terminals?$/i);
    const pos = only(lines, /^battery positive \(\+\) (?:dual )?terminals?$/i);
    if (pos && neg && pageOf(pos) === pageOf(neg))
      bindings.push({
        kind: 'terminal_form',
        scope: 'family_review',
        value: 'Battery positive and negative terminal descriptions',
        rule: 'battery-family-polarity.v1',
        question:
          'Do these battery terminals and hardware apply to this order code? Confirm the intended path separately.',
        evidence: [listed[0]!, pos, neg],
      });
  }
  const titles = lines.filter((l) =>
    /^(?:\d+(?:\.\d+)?\s*W )?(?:Single Output )?DC-DC Converter$/i.test(l.text),
  );
  const title = titles.find((l) => pageOf(l) === pageOf(identity[0]!));
  if (title && titles.every((l) => l.text === title.text)) {
    role('dc_dc_converter', title);
    const pin = only(lines, /^Terminal Pin No\. Assignment$/i);
    if (pin && titles.some((l) => pageOf(l) === pageOf(pin))) {
      const local = lines.filter((l) => pageOf(l) === pageOf(pin));
      const alternate = only(local, /^AC\/DC INPUT$/i);
      for (const direction of ['input', 'output'] as const) {
        const positive = only(local, new RegExp('^DC ' + direction + ' (?:[+]V|V[+])$', 'i'));
        const negative = only(local, new RegExp('^DC ' + direction + ' (?:-V|V-)$', 'i'));
        if (positive && negative)
          bindings.push({
            kind: 'terminal_form',
            scope: 'family_review',
            value: 'DC ' + direction + ' polarity labels',
            direction,
            domain: 'dc',
            rule: 'dc-converter-assignment-polarity.v1',
            question:
              'Which pin assignment and voltage variant apply to this model? Polarity labels alone cannot establish a connection.',
            evidence: [
              ...identity,
              pin,
              positive,
              negative,
              ...(direction === 'input' && alternate ? [alternate] : []),
            ],
          });
      }
    }
  }
  return bindings;
}

// A side name and nominal magnitude do not say AC or DC. A separate column
// can establish DC only for the same part, direction, capture and edition.
// Preserve both locators. Neither table identifies a physical terminal.
export function dcSideWitness(prepared: InterfaceInputs, nominal: QualifiedFactArtifact) {
  const side = /^nominal (input|output) voltage\s*\(side [a-z0-9-]+\)$/i.exec(
    normalized(nominal.metadata.source_label),
  );
  const model = nominal.metadata.raw_identifier;
  const exact = (f: QualifiedFactArtifact) =>
    f.metadata.applicability.value === model &&
    (f.metadata.applicability.kind === 'exact_product'
      ? model === prepared.intake.product_model
      : ['exact_mpn_or_sku', 'exact_sku'].includes(f.metadata.applicability.kind) &&
        model === prepared.intake.manufacturer_part_number);
  if (
    !side ||
    !model ||
    nominal.metadata.source_unit !== 'V' ||
    nominal.qualifier_version !== DETAILED_RATING_ROW ||
    !nominal.document_extraction ||
    !exact(nominal) ||
    nominal.metadata.conditions?.length ||
    nominal.metadata.alternative_interpretations?.length
  )
    return;
  const direction = side[1]!.toLowerCase();
  const header = direction === 'input' ? /^(ac|dc) v \(in\)$/i : /^(ac|dc) v \(out\)$/i;
  const relevant = prepared.qualified_facts.filter(
    (f) =>
      f.source_capture.digest === nominal.source_capture.digest &&
      f.document_extraction?.digest === nominal.document_extraction!.digest &&
      f.metadata.raw_identifier === model &&
      header.test(normalized(f.metadata.source_label)),
  );
  if (relevant.length !== 1) return;
  const row = relevant[0]!;
  if (
    row.human_source ||
    row.qualifier_version !== DETAILED_RATING_ROW ||
    row.qualification_state !== 'structurally_supported' ||
    !exact(row) ||
    row.metadata.alternative_interpretations?.length ||
    row.metadata.conditions?.length ||
    row.metadata.source_unit ||
    !/^dc /i.test(normalized(row.metadata.source_label)) ||
    !prepared.qualifications?.some((q) =>
      q.facts.some((f) => f.id === row.id && artifactDigest(f) === artifactDigest(row)),
    )
  )
    return;
  const cells = row.evidence?.filter(
    (e) =>
      e.locator?.kind === 'html' &&
      e.locator.path &&
      e.source_reference?.digest === nominal.source_capture.digest,
  );
  const label = cells?.find((e) => e.role === 'label');
  const value = cells?.find((e) => e.role === 'value');
  const part = cells?.find((e) => e.role === 'subject' && e.text === model);
  const id = cells?.find(
    (e) => e.role === 'applicability' && /^(part number|sku|model)$/i.test(normalized(e.text)),
  );
  const nominalCell = nominal.evidence?.find((e) => e.role === 'value')?.locator;
  if (
    !label ||
    !part ||
    !id ||
    !value?.locator?.path ||
    !value.text ||
    !nominalCell?.table ||
    !value.locator.table ||
    nominalCell.table === value.locator.table ||
    [label, part, id].some((e) => e.locator?.table !== value.locator!.table) ||
    label.locator?.column !== value.locator.column ||
    part.locator?.row !== value.locator.row ||
    id.locator?.column !== part.locator?.column ||
    id.locator?.row !== label.locator?.row ||
    value.text !== row.metadata.raw_value ||
    !/^\d+(?:\.\d+)?$/.test(value.text) ||
    !(Number(value.text) > 0) ||
    Number(value.text) !== Number(nominal.metadata.raw_value)
  )
    return;
  return { direction, literal: value.text, locator: value.locator.path, evidence: cells! };
}

/** Keep descriptive evidence independently usable. The review can carry
 * these citations into an existing role decision, while a nominal label
 * or fastener description can never populate a fitted connection. */
export function publicationBindingReview(prepared: ProductionIngestWorkflowResult) {
  if (prepared.status !== 'review_ready') return [];
  return publicationDeclarations(prepared);
}

export function publicationDeclarations(prepared: InterfaceInputs) {
  const { intake, qualified_facts, document_extractions } = prepared;
  const candidate = prepared.bridge?.candidate;
  const exact = (fact: QualifiedFactArtifact) => {
    const scope = fact.metadata?.applicability;
    return (
      scope &&
      ((scope.kind === 'exact_product' && scope.value === intake.product_model) ||
        (['exact_mpn_or_sku', 'exact_sku'].includes(scope.kind) &&
          !!intake.manufacturer_part_number &&
          scope.value === intake.manufacturer_part_number))
    );
  };
  return document_extractions.flatMap((doc) => {
    const document = artifactDigest(doc);
    const capture = prepared.captures.find(
      (source) => artifactDigest(source) === doc.source_capture.digest,
    );
    if (
      doc.status !== 'extracted' ||
      capture?.disposition !== 'authoritative' ||
      !capture.content_digest
    )
      return [];
    const rows = qualified_facts.filter(
      (fact) => exact(fact) && fact.document_extraction?.digest === document,
    );
    const literal = (block: DocumentBlock): Passage => ({
      text: normalized(block.content),
      locator: block.locator.path!,
    });
    const factEvidence = (fact: QualifiedFactArtifact) =>
      (fact.evidence ?? []).flatMap((ev) =>
        ev.text && ev.locator?.path && ['value', 'label', 'subject'].includes(ev.role)
          ? [{ text: ev.text, locator: ev.locator.path }]
          : [],
      );
    const bindings: Binding[] = [];
    for (const fact of rows) {
      const name = normalized(fact.metadata.source_label);
      const value = normalized(
        typeof fact.metadata.raw_value === 'string' ? fact.metadata.raw_value : undefined,
      );
      const role = /^(?:product (?:type|role)|battery type)$/i.test(name)
        ? declaredRole(value.toLowerCase())
        : undefined;
      const evidence = factEvidence(fact);
      if (!evidence.length || fact.metadata.alternative_interpretations?.length) continue;
      const declaredPassages = (fact.evidence ?? []).flatMap((entry) =>
        entry.role === 'context' && entry.locator?.path && entry.text
          ? [{ text: entry.text, locator: entry.locator.path }]
          : [],
      );
      if (
        fact.qualifier_version === PUBLICATION_CONVERSION_DECLARATION &&
        name === 'Declared conversion input voltage' &&
        declaredPassages.length
      ) {
        bindings.push({
          kind: 'role',
          scope: 'exact_product',
          value: 'DC–AC inverter',
          candidate_role: 'inverter',
          rule: PUBLICATION_CONVERSION_DECLARATION,
          question:
            'Confirm the conversion function. The stated nameplate points leave port, operating limits and installed settings open.',
          evidence: [
            ...evidence.filter(({ text }) => text !== name && text !== value),
            ...declaredPassages,
          ],
        });
      }
      if (role && (!/^battery type$/i.test(name) || role === 'battery'))
        bindings.push({
          kind: 'role',
          scope: 'exact_product',
          value,
          candidate_role: role,
          rule: 'owned-role-row.v1',
          question: 'Confirm the function declared for this product.',
          evidence,
        });
      const side = /^nominal (input|output) voltage\s*\((side [a-z0-9-]+)\)$/i.exec(name);
      if (side && fact.qualifier_version === DETAILED_RATING_ROW) {
        const dc = dcSideWitness(prepared, fact);
        bindings.push({
          kind: 'logical_side',
          scope: 'exact_product',
          value: side[2],
          direction: side[1].toLowerCase() as 'input' | 'output',
          ...(dc ? { domain: 'dc' as const } : {}),
          rule: dc ? 'independent-nominal-dc-side.v1' : 'owned-nominal-side.v1',
          question: dc
            ? 'Does the part-number row identify the same nominal DC side? Terminal identity and operating range remain open.'
            : 'Which publication identifies AC or DC for this side, its terminal and operating voltage range?',
          evidence: [
            ...evidence,
            ...(dc?.evidence ?? []).map((e) => ({ text: e.text!, locator: e.locator!.path! })),
          ],
        });
      }
      const port =
        /^(dc|ac) (input|output|bidirectional) (?:power )?port ([a-z0-9][a-z0-9._-]*)$/i.exec(name);
      if (
        port &&
        prepared.proposals?.some(
          (proposal) =>
            proposal.target === 'ports' &&
            prepared.bridge?.projected_proposal_ids.includes(proposal.id) &&
            proposal.fact_refs?.some((reference) => reference.digest === artifactDigest(fact)),
        ) &&
        candidate &&
        Array.isArray(candidate.component_data.ports) &&
        candidate.component_data.ports.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            !Array.isArray(item) &&
            item.id === port[3].toLowerCase() &&
            item.domain === port[1].toLowerCase() &&
            item.direction === port[2].toLowerCase(),
        )
      )
        bindings.push({
          kind: 'physical_port',
          scope: 'exact_product',
          value: port[3],
          domain: port[1].toLowerCase() as 'dc' | 'ac',
          direction: port[2].toLowerCase() as 'input' | 'output' | 'bidirectional',
          rule: 'projected-owned-power-port.v1',
          question:
            'Confirm the published port and direction. Installed mating evidence remains separate.',
          evidence,
        });
    }
    const located = doc.blocks.filter((block) => block.locator.path && block.content);
    bindings.push(
      ...scheduleBindings(
        located.filter((b) => b.kind === 'text_block' && b.locator.kind === 'pdf').map(literal),
        [
          ...rows,
          ...qualified_facts.filter(
            (f) =>
              f.document_extraction?.digest === document &&
              f.qualifier_version === PDF_PV_SCOPE &&
              f.metadata.raw_identifier === intake.product_model &&
              f.metadata.alternative_interpretations?.[0] === COMMON_CELL_REVIEW,
          ),
        ],
        intake.product_model,
        intake.manufacturer_part_number,
        prepared.preparation_revision === PUBLICATION_AUTHORITY,
      ),
    );
    const mainTitle = located.filter(
      (block) =>
        block.kind === 'heading' &&
        block.heading_level === 1 &&
        /\/main\[\d+\]\//.test(block.locator.path!),
    );
    const title =
      mainTitle.length === 1 && mainTitle[0].content?.trim() === intake.product_model
        ? mainTitle[0]
        : undefined;
    if (title) {
      const titleRoot = ancestor(title.locator.path!);
      const familyTables = doc.blocks.flatMap((block) => {
        if (
          block.kind !== 'table' ||
          !block.locator.path?.startsWith(titleRoot + '/') ||
          !rows.some((row) =>
            row.evidence?.some(
              (ev) => ev.role === 'value' && ev.locator?.path?.startsWith(block.locator.path + '/'),
            ),
          )
        )
          return [];
        const cells = block.cells ?? [];
        const declared = (label: RegExp) => {
          const labels = cells.filter(
            (cell) => cell.column === 1 && label.test(String(cell.value)),
          );
          if (labels.length !== 1) return undefined;
          const pair = cells.filter((cell) => cell.row === labels[0].row);
          return pair.length === 2 &&
            pair[1].column === 2 &&
            pair.every((cell) => cell.source_location?.path && typeof cell.value === 'string')
            ? pair.map((cell) => ({
                text: String(cell.value),
                locator: cell.source_location!.path!,
              }))
            : undefined;
        };
        const family = declared(/^family$/i);
        const identity = declared(/^(?:sku|model|order code)$/i);
        return family &&
          identity &&
          [intake.product_model, intake.manufacturer_part_number].includes(identity[1].text)
          ? [{ family: family[1].text, evidence: [...family, ...identity] }]
          : [];
      });
      const familyTable = familyTables.length === 1 ? familyTables[0] : undefined;
      if (familyTable) {
        const charger = located.filter(
          (block) =>
            block.kind === 'heading' &&
            block.locator.path!.startsWith(titleRoot + '/') &&
            /^(?:why choose (?:the )?)?(.+?) (?:b2b|battery[ -]to[ -]battery|dc[ -]to[ -]dc(?: battery)?) charger\??$/i
              .exec(normalized(block.content))?.[1]
              ?.toLowerCase() === familyTable.family.toLowerCase(),
        );
        if (charger.length === 1)
          bindings.push({
            kind: 'role',
            scope: 'exact_product',
            value: 'battery to battery charger',
            candidate_role: 'charger',
            rule: 'family-owned-charger-heading.v1',
            question:
              'Confirm that the B2B charging role applies to the selected model and publication.',
            evidence: [literal(charger[0]!), literal(title), ...familyTable.evidence],
          });
      }
      for (const block of located) {
        if (
          !familyTable ||
          block.kind !== 'paragraph' ||
          !block.locator.path!.startsWith(titleRoot + '/')
        )
          continue;
        const text = normalized(block.content);
        const family = familyTable.family;
        if (!text.toLowerCase().startsWith(family.toLowerCase() + ' this ')) continue;
        const statement = text.slice(family.length + 6);
        const own = /^(.*?)\s+(?:is|uses|provides|charges)\b/i.exec(statement)?.[1].toLowerCase();
        if (own === undefined) continue;
        const role = declaredRole(own);
        if (!role) continue;
        const section = normalized(block.locator.section);
        const editionScoped = /\b(?:revision|version|edition|instructions|manual)\b/i.test(section);
        bindings.push({
          kind: 'role',
          scope: editionScoped ? 'family_review' : 'exact_product',
          value: own,
          candidate_role: role,
          rule: 'exact-heading-and-family-owned-prose.v1',
          question: editionScoped
            ? 'Does the function in this instruction section apply to the selected edition?'
            : 'Confirm the function stated for the product identified by this heading and model row.',
          evidence: [
            literal(title),
            ...familyTable.evidence,
            { text: section, locator: block.locator.path! },
            literal(block),
          ].filter((ev) => ev.text),
        });
      }
    }
    const pageOwner = rows.find((fact) =>
      fact.evidence?.some(
        (ev) =>
          ev.role === 'subject' && ev.locator?.kind === 'pdf' && ev.text === intake.product_model,
      ),
    );
    if (pageOwner) {
      const identity = pageOwner.evidence!.find(
        (ev) => ev.role === 'subject' && ev.text === intake.product_model,
      )!;
      const samePage = located.filter(
        (block) => block.kind === 'text_block' && block.locator.page === identity.locator!.page,
      );
      const direct = samePage.filter((block) =>
        /^terminal type:\s*\S+$/i.test(normalized(block.content)),
      );
      if (
        direct.length === 1 &&
        samePage.some((block) =>
          /^available terminals(?:\s*\(.+\))?$/i.test(normalized(block.content)),
        )
      ) {
        bindings.push({
          kind: 'terminal_form',
          scope: 'family_review',
          value: normalized(direct[0].content),
          rule: 'configuration-terminal-form.v1',
          question:
            'Does this terminal configuration belong to the exact variant? Which source identifies the physical group and polarity?',
          evidence: [
            { text: identity.text!, locator: identity.locator!.path! },
            literal(direct[0]),
          ],
        });
      }
      for (const block of samePage) {
        const family =
          /^([A-Za-z][A-Za-z0-9-]+) series (?:lithium|lead-acid|rechargeable) batteries\b/i.exec(
            normalized(block.content),
          )?.[1];
        if (
          !family ||
          !intake.product_model.startsWith(family + '-') ||
          !samePage.some((item) => /^configuration options$/i.test(normalized(item.content)))
        )
          continue;
        bindings.push({
          kind: 'role',
          scope: 'family_review',
          value: 'battery',
          candidate_role: 'battery',
          rule: 'model-configuration-family-role.v1',
          question:
            'Does the exact model in the printed configuration belong to the described battery family?',
          evidence: [{ text: identity.text!, locator: identity.locator!.path! }, literal(block)],
        });
      }
    }
    return bindings.map((binding) => ({
      ...(prepared.preparation_revision === PUBLICATION_AUTHORITY
        ? { capture_digest: doc.source_capture.digest, document_digest: document }
        : {}),
      id: artifactDigest({ capture: doc.source_capture.digest, document, binding }),
      digest: capture.content_digest,
      uri: capture.final_uri ?? capture.requested_uri,
      revision: capture.document_revision,
      ...binding,
    }));
  });
}
