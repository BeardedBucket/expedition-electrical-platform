import {
  artifactReference,
  buildQualifiedFactArtifact,
  type QualifiedFactArtifact as Fact,
  type QualifiedFactEvidence,
  type DocumentBlock,
  type DocumentExtractionArtifact as Document,
} from './production-contracts.js';
import { qualifiedContext } from './qualified-context.js';
import { DETAILED_RATING_ROW } from './model-column-qualification.js';

export const SUPPLY_SCHEDULE = 'printed-supply.v1';
const compact = (s?: string) => s?.trim().replace(/\s+/g, ' ') ?? '';
const parent = (b: DocumentBlock) => b.locator.path?.split('/').slice(0, -1).join('/');
const supplyRange =
  /^(\S+) (\d+(?:\.\d+)?)\s*V\s+(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*(?:volts|V)\s+DC$/i;
const supplyCurrent = /^Supply current\s*:?\s*(\d+(?:\.\d+)?)\s*(mA|milliamps|A|amps)$/i;

function witness(
  d: Document,
  b: DocumentBlock,
  role: QualifiedFactEvidence['role'],
): QualifiedFactEvidence {
  return {
    role,
    text: compact(b.content),
    locator: b.locator,
    source_reference: d.source_capture,
    ...(role === 'qualifier'
      ? { context: qualifiedContext('source_semantic', 'model-column-qualification') }
      : {}),
  };
}

// A monitor can have a small supply draw and a much larger measured current.
// Only the labelled supply section is interpreted. Each voltage option keeps
// its own printed identifier, and the draw is a device-level statement with
// unresolved variant/duty, never a shunt or continuous current limit.
export function monitorSupply(d: Document, model: string): Fact[] {
  if (
    d.status !== 'extracted' ||
    !d.source_acquisition ||
    d.diagnostics?.some((x) => /limit_reached|partial|snapshot/.test(x.code))
  )
    return [];
  const headings = d.blocks.filter(
    (b) => b.kind === 'heading' && b.locator.kind === 'html' && b.locator.path,
  );
  const title = headings.filter((b) => b.heading_level === 1);
  if (title.length !== 1 || compact(title[0].content) !== model + ' Battery Monitor') return [];
  const sections = headings.filter((b) =>
    /^(?:technical )?specifications:?$/i.test(compact(b.content)),
  );
  if (sections.length !== 1) return [];
  const h = sections[0];
  // Reject intervening variant titles and a specs panel owned by a different
  // product card (unrelated siblings, including accessory specifications).
  if (headings[0] !== title[0] || headings[1] !== h) return [];
  const a = parent(title[0])!.split('/'),
    b = parent(h)!.split('/');
  let common = 0;
  while (common < a.length && a[common] === b[common]) common++;
  // Permit a flat panel or adjacent cards in reading order, including
  // layouts with a banner before the product. No arbitrary distant section.
  const branch = (part?: string) => /^div\[(\d+)\]$/.exec(part ?? '')?.[1];
  if (
    !common ||
    ((common < a.length || common < b.length) &&
      (!branch(a[common]) || Number(branch(b[common])) !== Number(branch(a[common])) + 1))
  )
    return [];
  const group = d.blocks.slice(d.blocks.indexOf(h) + 1);
  const end = group.findIndex((x) => x.kind === 'heading');
  const rows = group
    .slice(0, end < 0 ? undefined : end)
    .filter((x) => x.kind === 'paragraph' && parent(x) === parent(h));
  if (!/^supply voltage:?$/i.test(compact(rows[0]?.content))) return [];
  const current = rows.filter((x) => /^supply current\b/i.test(compact(x.content)));
  if (current.length !== 1 || !supplyCurrent.test(compact(current[0].content))) return [];
  const variants = rows.slice(1, rows.indexOf(current[0]));
  const codes = new Set<number>();
  if (!variants.length) return [];
  for (const line of variants) {
    const m = supplyRange.exec(compact(line.content));
    if (
      !m ||
      m[1] !== model.split(' ').at(-1) ||
      codes.has(Number(m[2])) ||
      !(Number(m[3]) > 0 && Number(m[3]) <= Number(m[2]) && Number(m[2]) <= Number(m[4]))
    )
      return [];
    codes.add(Number(m[2]));
  }
  const make = (line: DocumentBlock, label: string, context: DocumentBlock[]) =>
    buildQualifiedFactArtifact({
      source_capture: { ...d.source_capture, kind: 'source_capture' },
      source_acquisition: { ...d.source_acquisition!, kind: 'source_acquisition' },
      document_extraction: artifactReference('document_extraction', d),
      acquisition_candidate_id: d.acquisition_candidate_id,
      qualifier: 'source-product-html',
      qualifier_version: SUPPLY_SCHEDULE,
      qualification_state: 'structurally_supported',
      metadata: {
        raw_identifier: model,
        raw_value: compact(line.content),
        source_label: label,
        source_wording: compact(line.content),
        conditions: context.map((c) => compact(c.content)),
        applicability: {
          kind: 'exact_product',
          value: model,
          reason:
            'Sole monitor title and matching model code in the adjacent supply specifications. Retain every voltage option.',
        },
      },
      evidence: [
        witness(d, title[0], 'subject'),
        witness(d, title[0], 'applicability'),
        witness(d, h, 'context'),
        witness(d, line === current[0] ? line : rows[0], 'label'),
        witness(d, line, 'value'),
        ...context.map((c) => witness(d, c, 'qualifier')),
      ],
    });
  return [
    ...variants.map((row) => make(row, 'Supply voltage', [row])),
    make(current[0], 'Supply current', variants),
  ];
}

// A label such as AMPS alone supplies units but no direction. Bind the
// aligned model row only when the same page explicitly names the model as
// a load, with one matching pair of voltage and current columns. Never
// substitute a recommended branch circuit or infer waveform or duty.
export function qualifyFanNameplate(
  d: Document,
  model: string,
  rows: readonly Fact[],
): readonly Fact[] {
  if (
    d.status !== 'extracted' ||
    d.diagnostics?.some((x) => /limit_reached|partial|snapshot/.test(x.code))
  )
    return rows;
  const pair = rows.filter(
    (f) =>
      f.qualifier_version === DETAILED_RATING_ROW &&
      f.metadata.applicability.kind === 'exact_product' &&
      f.metadata.applicability.value === model &&
      /^(?:volts|amps)$/i.test(f.metadata.source_label ?? ''),
  );
  if (
    pair.length !== 2 ||
    new Set(pair.map((f) => f.metadata.source_label!.toLowerCase())).size !== 2 ||
    pair.some(
      (f) =>
        f.metadata.conditions?.length ||
        f.metadata.alternative_interpretations?.length ||
        f.metadata.source_unit ||
        f.qualification_state !== 'structurally_supported',
    )
  )
    return rows;
  const subject = pair[0].evidence?.find((e) => e.role === 'subject')?.locator;
  if (
    !subject?.page ||
    !subject.path ||
    pair.some(
      (f) =>
        !f.evidence?.some(
          (e) => e.role === 'subject' && e.text === model && e.locator?.path === subject.path,
        ),
    )
  )
    return rows;
  const page = d.blocks.filter((b) => b.kind === 'text_block' && b.locator.page === subject.page);
  const titles = page.filter(
    (b) => compact(b.content).toLowerCase() === 'model ' + model.toLowerCase(),
  );
  if (titles.length !== 1) return rows;
  const title = titles[0],
    role = page[page.indexOf(title) + 1];
  if (
    !role ||
    !/^(?:(?:ceiling|wall|exhaust|ventilation)(?:\/wall)? )?fan$/i.test(compact(role.content)) ||
    !role.locator.path ||
    !title.locator.path
  )
    return rows;
  return rows.map((f) =>
    pair.includes(f)
      ? buildQualifiedFactArtifact({
          ...f,
          source_capture: d.source_capture,
          qualifier_version: SUPPLY_SCHEDULE,
          metadata: { ...f.metadata, conditions: [compact(title.content), compact(role.content)] },
          evidence: [...f.evidence!, witness(d, title, 'context'), witness(d, role, 'qualifier')],
        })
      : f,
  );
}

// Read alternatives from one intact exact-model table. The speed owns the
// row, and each current must name its own voltage. Magnitude and order never
// establish DC, model, setting, duty, peak current or terminal identity.
const drawOption = /^(\d+(?:\.\d+)?)\s*A\s*\(\s*(\d+(?:\.\d+)?)\s*V\s*\)$/i;
const speedRow = /^current draw(?:,|\s+on)\s*(low|medium|high)$/i;
export function loadSchedule(d: Document, model: string, rows: readonly Fact[]): readonly Fact[] {
  if (
    d.status !== 'extracted' ||
    d.diagnostics?.some((x) => /partial|limit_reached|snapshot/.test(x.code))
  )
    return rows;
  const eligible = rows.filter(
    (f) =>
      f.qualifier === 'production-qualified-fact' &&
      f.evidence?.some((e) => e.role === 'value' && e.locator?.kind === 'html') &&
      f.qualifier_version === DETAILED_RATING_ROW &&
      !f.human_source &&
      f.qualification_state === 'structurally_supported' &&
      ['exact_product', 'exact_mpn_or_sku'].includes(f.metadata.applicability.kind) &&
      f.metadata.applicability.value === model &&
      !f.metadata.alternative_interpretations?.length &&
      !f.metadata.conditions?.length &&
      !f.evidence?.some((e) => e.role === 'qualifier') &&
      f.evidence?.some((e) => e.role === 'subject' && e.text === model),
  );
  const same = (a: Fact, b: Fact) =>
    a.evidence?.some(
      (e) =>
        e.role === 'subject' &&
        e.locator?.path &&
        b.evidence?.some((v) => v.role === 'subject' && v.locator?.path === e.locator!.path),
    );
  const named = (f: Fact, label: RegExp) =>
    eligible.filter((a) => same(a, f) && label.test(a.metadata.source_label ?? ''));
  const cell = (f: Fact) => f.evidence!.find((e) => e.role === 'value')!;
  return rows.flatMap((f): Fact[] => {
    const speed = speedRow.exec(f.metadata.source_label ?? '')?.[1]?.toLowerCase();
    if (
      !speed ||
      !eligible.includes(f) ||
      named(f, speedRow).filter(
        (a) => speedRow.exec(a.metadata.source_label!)?.[1]?.toLowerCase() === speed,
      ).length !== 1
    )
      return [f];
    const roles = named(f, /^(?:product )?type$/i),
      supplies = named(f, /^(?:supply )?voltage$/i);
    if (roles.length !== 1 || supplies.length !== 1) return [f];
    const role = cell(roles[0]!),
      supply = cell(supplies[0]!);
    if (
      !role?.text ||
      !supply?.text ||
      !/^(?:\d+V?\/\d+V )?(?:auto-sensing )?(?:(?:gimbal|cabin|exhaust|ventilation|ceiling|wall) )*fan$/i.test(
        role.text,
      )
    )
      return [f];
    const volts = /^(\d+)V?\s*\/\s*(\d+)V\s+(?:auto-sensing )?DC$/i.exec(supply.text);
    const raw = cell(f)?.text;
    if (!volts || !raw || Number(volts[1]) === Number(volts[2])) return [f];
    const roleClasses = /^(\d+)V?\/(\d+)V /i.exec(role.text);
    if (
      roleClasses &&
      !roleClasses
        .slice(1)
        .sort()
        .every((n, i) => n === volts.slice(1).sort()[i])
    )
      return [f];
    const points = raw.split(/\s*(?:[·;]|\band\b)\s*/i).map((v) => drawOption.exec(v));
    const axis = new Set(volts.slice(1));
    if (
      points.length !== axis.size ||
      points.some((m) => !m || +m[1] <= 0 || +m[2] <= 0 || !axis.delete(m[2]))
    )
      return [f];
    return points.map((m) =>
      buildQualifiedFactArtifact({
        ...f,
        source_capture: d.source_capture,
        qualifier_version: SUPPLY_SCHEDULE,
        metadata: {
          ...f.metadata,
          raw_value: m![0],
          source_wording: raw,
          conditions: [role.text!, supply.text!, m![0]],
        },
        evidence: [
          ...f.evidence!,
          ...[role, supply].map((e) => ({
            ...e,
            role: 'qualifier' as const,
            context: qualifiedContext('source_semantic', 'model-column-qualification'),
          })),
        ],
      }),
    );
  });
}

export function loadOperatingPoint(f: Fact) {
  const speed = speedRow.exec(f.metadata.source_label ?? '')?.[1]?.toLowerCase();
  const point = drawOption.exec(String(f.metadata.raw_value));
  if (
    f.qualifier_version !== SUPPLY_SCHEDULE ||
    !speed ||
    !point ||
    !f.evidence?.some(
      (e) =>
        e.role === 'value' &&
        e.locator?.path &&
        e.text === f.metadata.source_wording &&
        e.text?.includes(point[0]),
    )
  )
    return;
  return { speed, current: Number(point[1]), voltage: Number(point[2]) };
}
// This is a product variant, independent of the proposed supply voltage.
// A voltage falling within one interval cannot select that variant.
export function monitorVariant(f: Fact) {
  const m = supplyRange.exec(String(f.metadata.raw_value));
  if (
    !m ||
    !supplyMeaning(f)?.dc ||
    f.metadata.source_label !== 'Supply voltage' ||
    f.metadata.raw_identifier?.split(' ').at(-1) !== m[1] ||
    !(Number(m[3]) > 0 && Number(m[3]) <= Number(m[2]) && Number(m[2]) <= Number(m[4]))
  )
    return;
  return Number(m[2]);
}
export function supplyMeaning(f: Fact) {
  if (
    f.qualifier_version !== SUPPLY_SCHEDULE ||
    f.qualification_state !== 'structurally_supported' ||
    (f.metadata.applicability.kind !== 'exact_product' &&
      !(f.metadata.applicability.kind === 'exact_mpn_or_sku' && loadOperatingPoint(f))) ||
    f.human_source ||
    f.metadata.alternative_interpretations?.length
  )
    return;
  const point = loadOperatingPoint(f);
  if (point) return { target: 'electrical.input_current_a', value: point.current, dc: true };
  const label = f.metadata.source_label,
    raw = String(f.metadata.raw_value);
  if (!f.evidence?.some((e) => e.role === 'value' && e.text === raw && e.locator?.path)) return;
  const m = supplyRange.exec(raw);
  if (label === 'Supply voltage' && m && Number(m[3]) <= Number(m[4]))
    return {
      target: 'electrical.input_voltage_v',
      value: { min: Number(m[3]), max: Number(m[4]) },
      dc: true,
    };
  const draw = supplyCurrent.exec(raw);
  // The prefix m denotes milli. Preserve the printed draw in the fact.
  if (label === 'Supply current' && draw && Number(draw[1]) > 0)
    return {
      target: 'electrical.input_current_a',
      value: Number(draw[1]) * (/^m/i.test(draw[2]) ? 0.001 : 1),
    };
  if (
    f.qualifier === 'pdf-source-layout.v1' &&
    /^(volts|amps)$/i.test(label ?? '') &&
    /^\d+(?:\.\d+)?$/.test(raw) &&
    Number(raw) > 0
  )
    return {
      target:
        label!.toLowerCase() === 'volts'
          ? 'electrical.input_voltage_v'
          : 'electrical.input_current_a',
      value: Number(raw),
    };
}
