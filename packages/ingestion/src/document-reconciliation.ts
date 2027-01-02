import type { ReadingDiagnostic } from './interpretation-contract.js';
import {
  artifactDigest,
  deterministicSerialize,
  type DocumentBlock,
} from './production-contracts.js';
import { publicationRequest, type Representation } from './publication-request.js';
import {
  citedClasses,
  nominalBatteryClasses,
  directedPowerScope,
  printedChargePair,
} from './battery-class-scope.js';
import { ownsNotice } from './publication-applicability.js';
import { controllerRating, type ConsumerMeaning } from './consumer-rating-meaning.js';
import type { ProductionIngestWorkflowResult as Prepared } from './production-ingest-workflow.js';
import type { compileEngineeringEvidence } from './production-engineering-ratings.js';
import { interpretationWitness, type LocalInterpretation } from './interpretation-replay.js';
import type { evidenceIndex } from './product-evidence.js';
import { visualPremises } from './evidence-premises.js';
import {
  interpretedOperand,
  interpretedFunction,
  readingSummary,
  validReading,
  type Reading,
} from './interpreted-observation.js';

type Rating = ReturnType<typeof compileEngineeringEvidence>['ratings'][number];
type Pending = ReturnType<typeof evidenceIndex>['pending_meanings'][number];
import { declarationEnvelope } from './publication-envelope.js';
import {
  resolveVisual,
  validateVisualHistory,
  type VisualCase,
  type VisualProposal,
} from './visual-evidence.js';
export interface DiscoveryFinding {
  visual?: VisualProposal;
  interpretation?: Reading;
  subject: string;
  concept: string;
  literal: string;
  unit: string;
  conditions: string[];
  kind: 'assertion' | 'restriction' | 'uncertain' | 'unsupported' | 'conflict';
  citations: { location: string; quote: string; region?: string }[];
}
export interface DiscoveryPacket {
  id: string;
  revision: number;
  previous: string | null;
  coverage: 'complete' | 'incomplete' | 'failed';
  omissions: string[];
  findings: DiscoveryFinding[];
}
export type DiscoveryView = { capture: string; form: Representation; cuts: number[] };
type Bundle = { views: DiscoveryView[]; packets: DiscoveryPacket[] };
const key = (x: unknown) => artifactDigest(x);
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const only = (v: object, list: string[]) =>
  Object.keys(v).every((k) => list.includes(k)) && list.every((k) => Object.hasOwn(v, k));
const same = (a: unknown, b: unknown) => deterministicSerialize(a) === deterministicSerialize(b);
const required = (x: unknown): x is string => typeof x === 'string' && !!x.trim();
const strings = (v: unknown) => Array.isArray(v) && v.every(required);
export function expectedPublications(p: Prepared, views: DiscoveryView[] = []) {
  const retained = p.captures.filter(
    (c) =>
      c.snapshot &&
      c.retention_status === 'retained' &&
      ['text/html', 'application/pdf'].includes(c.media_type ?? ''),
  );
  const ids = new Set(retained.map((c) => key(c)));
  if (
    !ids.size ||
    ids.size !== retained.length ||
    views.some(
      (v) => !only(v, ['capture', 'form', 'cuts']) || !ids.has(v.capture) || !Array.isArray(v.cuts),
    ) ||
    new Set(views.map((v) => v.capture)).size !== views.length
  )
    throw Error('Unexpected or ambiguous publication');
  return retained
    .map((c) => {
      const d = p.document_extractions.filter((x) => x.source_capture.digest === key(c));
      if (d.length > 1) throw Error('Ambiguous extraction');
      const view = views.find((v) => v.capture === key(c));
      return publicationRequest(p.intake, c, d[0], view?.form, view?.cuts);
    })
    .sort((a, b) => order(a.binding.source, b.binding.source));
}
export function documentReplay(
  p: Prepared,
  packets: DiscoveryPacket[],
  views: DiscoveryView[] = [],
): LocalInterpretation {
  const plans = expectedPublications(p, views);
  return {
    kind: 'document-replay.v1',
    capture: key(plans.map((x) => x.binding)),
    locators: plans.flatMap((x) => x.sections.map((s) => s.id)),
    response: JSON.stringify({ views, packets }),
  };
}

// A nomination directs a second look. Only a complete local operand can
// produce a rating. Parse dimensions and operating axes independently of
// clause order. Unknown modifiers, missing duty and inequalities stay open.
export function electricalOperand(text: string, model: string) {
  if (!text.startsWith(model) || !/^\s/.test(text.slice(model.length))) return;
  const clauses = text
    .slice(model.length)
    .trim()
    .replace(/\.$/, '')
    .split(/\s*[;|]\s*/);
  if (clauses.length === 1) {
    const schedule = /^([a-z ]+?)\s*[:=]?\s*(\d.*)$/i.exec(clauses[0]!);
    const pair = schedule && printedChargePair(schedule[1]!, schedule[2]);
    if (pair) {
      const meaning = controllerRating('charge_power_limit', pair.watts, pair.voltage);
      if (meaning)
        return {
          meaning,
          reading: pair.reading,
          unit: 'W',
          conditions: ['nominal battery ' + pair.voltage + ' V'],
        };
    }
    const scalar =
      /^([a-zA-Z -]+?)\s*[:=]\s*((\d+(?:\.\d+)?)(?:\s*(?:to|–|-)\s*(\d+(?:\.\d+)?))?\s*([AV]))$/.exec(
        clauses[0]!,
      );
    if (scalar) {
      const [, label, reading, low, high, unit] = scalar,
        terms = label!.trim().toLowerCase().split(/[ -]+/).sort().join(' ');
      const min = Number(low),
        max = Number(high);
      let meaning: ConsumerMeaning | undefined;
      if (
        terms === 'dc input operating pv voltage' &&
        unit === 'V' &&
        min > 0 &&
        min < max &&
        Number.isFinite(max)
      )
        meaning = {
          target: 'electrical.input_voltage_v',
          quantity: 'input_voltage_range',
          value: { min, max },
          unit,
          mode: 'charging',
          direction: 'input',
          domain: 'dc',
          basis: 'operating',
          review: 'pv_input_voltage',
          conditions: [],
        };
      if (
        terms === 'charge continuous current dc output' &&
        unit === 'A' &&
        !high &&
        min > 0 &&
        Number.isFinite(min)
      )
        meaning = {
          target: 'electrical.continuous_current_a',
          quantity: 'charge_current',
          value: min,
          unit,
          mode: 'all',
          basis: 'continuous',
          direction: 'output',
          domain: 'dc',
          review: 'charging_output',
          conditions: [],
        };
      if (meaning) return { meaning, reading, unit, conditions: [] as string[] };
    }
  }
  let voltage: number | undefined,
    condition = '',
    reading = '',
    unit = '',
    value = 0,
    quantity: 'charge_power_limit' | 'rated_charge_current' | 'rated_discharge_current' | undefined;
  for (const clause of clauses) {
    const nominal = /^nominal battery\s*[:=]?\s*(\d+(?:\.\d+)?)\s*V$/.exec(clause);
    if (nominal) {
      if (condition) return;
      condition = clause;
      voltage = Number(nominal[1]);
      continue;
    }
    const m = /^([A-Za-z -]+?)\s*[:=]\s*((\d+(?:\.\d+)?)\s*(mA|[AW]))$/.exec(clause);
    if (!m || reading) return;
    const tokens = m[1]!.trim().toLowerCase().split(/[ -]+/).sort().join(' ');
    // Closed sets prevent a rating for another port, an optional accessory,
    // peak duty or an extra scope word from disappearing in normalization.
    if (tokens === 'charge dc output power rated' && m[4] === 'W') quantity = 'charge_power_limit';
    else if (tokens === 'charge current dc output rated' && (m[4] === 'A' || m[4] === 'mA'))
      quantity = 'rated_charge_current';
    else if (tokens === 'current dc discharge load output rated' && m[4] === 'A')
      quantity = 'rated_discharge_current';
    else return;
    reading = m[2]!;
    unit = m[4]!;
    // The literal and printed unit stay attached to the observation.
    // SI milliampere conversion applies only to the recognized current.
    value = unit === 'mA' ? Number(m[3]) / 1000 : Number(m[3]);
  }
  if (!quantity) return;
  const currentClass = quantity !== 'charge_power_limit' && voltage !== undefined;
  if (currentClass && (!(voltage! > 0) || !Number.isFinite(voltage))) return;
  const base = controllerRating(quantity, value, currentClass ? undefined : voltage);
  if (!base) return;
  const meaning: ConsumerMeaning = currentClass
    ? { ...base, conditions: [{ key: 'battery_voltage_v', unit: 'V', value: voltage! }] }
    : base;
  return { meaning, reading, unit, conditions: condition ? [condition] : [] };
}
export type Operand = {
  quantity: string;
  unit: string;
  mode: string;
  direction?: string;
  domain?: string;
  basis: string;
  conditions: readonly unknown[];
  maximum?: boolean;
};
// A role here is the single named electrical output of the controller
// contract. Do not generalize this identity to arbitrary terminals or
// channels. Ordered values inside a condition keep their original meaning.
export function operand(m: Operand) {
  const circuit = m.quantity === 'rated_discharge_current' ? 'load' : 'battery';
  return artifactDigest({
    circuit,
    quantity: m.quantity,
    unit: m.unit,
    mode: m.mode,
    basis: m.basis,
    direction: m.direction ?? null,
    domain: m.domain ?? null,
    maximum: m.maximum ?? false,
    conditions: m.conditions.map((x) => deterministicSerialize(x)).sort(),
  });
}

type Evidence = { locator: string; text: string };
type Row = {
  milliamperes?: number;
  visual?: VisualCase;
  finding: DiscoveryFinding;
  capture: string;
  lines: Evidence[];
  blocks: DocumentBlock[];
  reason: string;
  meaning?: ConsumerMeaning;
  id: string;
};
type Diagnosis = ReadingDiagnostic<Evidence>;

export function reconcileDocuments(p: Prepared, source: Rating[], replay: LocalInterpretation) {
  const history = replay.visual_reviews ?? [];
  validateVisualHistory(history);
  const packetKey = key({ capture: replay.capture, response: replay.response });
  const input: Bundle = JSON.parse(replay.response);
  if (
    !only(input, ['packets', 'views']) ||
    JSON.stringify(input) !== replay.response ||
    !Array.isArray(input.packets) ||
    !Array.isArray(input.views)
  )
    throw Error('Invalid packet set');
  const plans = expectedPublications(p, input.views);
  const expected = plans.flatMap((plan) => plan.sections.map((section) => ({ plan, section })));
  if (
    replay.capture !== key(plans.map((x) => x.binding)) ||
    !same(
      replay.locators,
      expected.map((e) => e.section.id),
    )
  )
    throw Error('Stale publication set');
  const rows = new Map<string, Row>();
  const progress = expected.map(({ plan, section }) => {
    const capture = plan.binding.source;
    const packets = input.packets.filter((x) => x.id === section.id);
    const chain = [...new Map(packets.map((x) => [key(x), x])).values()].sort(
      (a, b) => a.revision - b.revision,
    );
    let previous: string | null = null;
    for (const [i, x] of chain.entries()) {
      if (
        !only(x, ['id', 'revision', 'previous', 'coverage', 'omissions', 'findings']) ||
        x.revision !== i ||
        x.previous !== previous ||
        !['complete', 'incomplete', 'failed'].includes(x.coverage) ||
        !strings(x.omissions) ||
        !Array.isArray(x.findings) ||
        (x.coverage === 'complete' && x.omissions.length) ||
        (x.coverage === 'failed' && x.findings.length)
      )
        throw Error('Incomplete or forked packet history');
      previous = key(x);
    }
    const last = chain.at(-1);
    const doc = p.document_extractions.find((d) => key(d) === plan.binding.extraction);
    for (const f of last?.findings ?? []) {
      if (
        !only(f, [
          'subject',
          'concept',
          'literal',
          'unit',
          'conditions',
          'kind',
          'citations',
          ...(f.visual ? ['visual'] : []),
          ...(f.interpretation ? ['interpretation'] : []),
        ]) ||
        (f.interpretation !== undefined && !validReading(f.interpretation)) ||
        ![f.subject, f.concept, f.literal].every(required) ||
        typeof f.unit !== 'string' ||
        !strings(f.conditions) ||
        !['assertion', 'restriction', 'uncertain', 'unsupported', 'conflict'].includes(f.kind) ||
        !Array.isArray(f.citations) ||
        !f.citations.length
      )
        throw Error('Malformed finding');
      const blocks: DocumentBlock[] = [],
        lines: Evidence[] = [];
      for (const c of f.citations) {
        if (
          !only(
            c,
            c.region === undefined ? ['location', 'quote'] : ['location', 'quote', 'region'],
          ) ||
          !required(c.location) ||
          !required(c.quote) ||
          (c.region !== undefined && !required(c.region))
        )
          throw Error('Missing source location');
        const matches =
          doc?.blocks.filter(
            (b) =>
              (b.locator.path === c.location ||
                (b.locator.page !== undefined && c.location === 'page:' + b.locator.page) ||
                (c.location === 'html' && plan.binding.media === 'text/html')) &&
              (b.content === c.quote || b.cells?.some((cell) => cell.value === c.quote)) &&
              b.kind !== 'structured' &&
              (!b.locator.page ||
                (b.locator.page >= section.start && b.locator.page <= section.end)),
          ) ?? [];
        if (matches.length === 1) blocks.push(matches[0]!);
        const located =
          f.interpretation && matches.length === 1
            ? matches[0]!.cells?.filter((cell) => cell.value === c.quote)
            : undefined;
        lines.push({
          locator:
            located?.length === 1 && located[0]!.source_location.path
              ? located[0]!.source_location.path
              : matches.length === 1
                ? (matches[0]!.locator.path ?? c.location)
                : c.location,
          text: c.quote,
        });
      }
      const id = key([capture, f]);
      if (f.visual) {
        const visual = resolveVisual(p, capture, f, section.start, section.end, packetKey, history);
        const action = visual.history.at(-1);
        const { locator, meaning } = visual;
        const evidence =
          locator && action
            ? [
                {
                  locator,
                  text: JSON.stringify({
                    interpretation: action.correction ?? {
                      literal: f.literal,
                      unit: f.unit,
                      conditions: f.conditions,
                    },
                    source: f.visual,
                    ...(f.citations.length > 1 ? { citations: f.citations } : {}),
                    review: action.digest,
                  }),
                },
              ]
            : lines;
        rows.set(id, {
          id,
          capture,
          visual,
          lines: evidence,
          blocks: [],
          finding: f,
          reason: meaning
            ? 'confirmed_visual'
            : (visual.problem ?? action?.action ?? 'visual_review_required'),
          meaning,
        });
        continue;
      }
      const verified = blocks.length === lines.length;
      const local =
        verified &&
        blocks.length === 1 &&
        ['paragraph', 'text_block', 'list_item'].includes(blocks[0]!.kind) &&
        !f.citations[0]!.region
          ? electricalOperand(lines[0]!.text, p.intake.product_model)
          : undefined;
      if (
        f.interpretation &&
        verified &&
        f.subject === p.intake.product_model &&
        f.kind === 'assertion'
      ) {
        const r = f.interpretation;
        // A reader may restate an already supported local operand. Never
        // replace its basis or discard its conditions because the reader used
        // a different label. A real disagreement stays visible on that operand.
        const result = local
          ? {
              reason:
                !r.product_role &&
                !r.clarification &&
                r.explanation.trim() &&
                r.language.trim() &&
                same(r.roles, ['primary']) &&
                local.reading === f.literal &&
                local.unit === f.unit &&
                local.meaning.quantity === f.concept &&
                same(local.conditions, f.conditions) &&
                local.meaning.mode === r.mode &&
                local.meaning.direction === r.direction &&
                local.meaning.domain === r.domain &&
                local.meaning.basis === r.basis &&
                (typeof local.meaning.value === 'number'
                  ? r.comparison === '<='
                  : r.comparison === 'closed')
                  ? 'confirmed_literal'
                  : 'inconsistent_operand',
              meaning: local.meaning,
            }
          : interpretedOperand(f, blocks);
        rows.set(id, { id, capture, finding: f, lines, blocks, ...result });
        continue;
      }
      const label = lines[0]?.text.slice(p.intake.product_model.length).split(/[:=]/)[0]?.trim();
      const reason = !verified
        ? 'unverified_locator'
        : f.subject !== p.intake.product_model
          ? 'subject_mismatch'
          : f.kind !== 'assertion'
            ? f.kind
            : !local
              ? 'unsupported_or_missing_scope'
              : local.reading !== f.literal ||
                  local.unit !== f.unit ||
                  !same(f.conditions, local.conditions) ||
                  (f.concept !== local.meaning.quantity && label !== f.concept)
                ? 'inconsistent_operand'
                : 'confirmed_literal';
      rows.set(id, { id, capture, finding: f, lines, blocks, reason, meaning: local?.meaning });
    }
    return {
      id: section.id,
      capture,
      start: section.start,
      end: section.end,
      status: last?.coverage ?? 'missing',
      received: chain.length,
      omissions: last?.omissions ?? [],
      superseded: chain.slice(0, -1).map(key),
      active: previous,
      duplicates: packets.length - chain.length,
    };
  });
  if (input.packets.some((x) => !progress.some((y) => y.id === x.id)))
    throw Error('Unknown packet');

  const leads: Pending[] = [],
    diagnostics: Diagnosis[] = [],
    additional: Rating[] = [],
    accepted: string[] = [];
  const blocked = new Set<string>();
  const complete = progress.every((x) => x.status === 'complete');
  const ordered = [...rows.values()].sort((a, b) => order(a.id, b.id));
  const visuals = ordered.flatMap((x) => (x.visual ? [x.visual] : []));
  if (visuals.length) {
    // Settle shared premises before collecting independent competitors. A
    // suspended reading must neither grant a pass nor manufacture a conflict.
    visualPremises(p, visuals, source);
    for (const row of ordered) {
      if (!row.visual?.disputes?.length) continue;
      delete row.meaning;
      row.reason = 'shared_evidence_disputed';
    }
  }
  // A disagreeing operand may be on an uncited page. Read the complete
  // retained index for competing literal rows, independent of packet order.
  const independent = p.document_extractions.flatMap((doc) =>
    doc.blocks.flatMap((b) => {
      const item =
        b.content && ['text_block', 'paragraph', 'list_item'].includes(b.kind)
          ? electricalOperand(b.content, p.intake.product_model)
          : undefined;
      return item
        ? [{ meaning: item.meaning, text: b.content!, locator: b.locator.path ?? b.id }]
        : [];
    }),
  );
  for (const row of ordered) {
    if (
      row.finding.interpretation &&
      !row.visual &&
      row.meaning &&
      row.reason === 'confirmed_literal'
    )
      independent.push({
        meaning: row.meaning,
        text: row.lines[0]!.text,
        locator: row.lines[0]!.locator,
      });
    if (row.visual?.meaning && row.visual.meaning.quantity !== 'visual_observation')
      independent.push({
        meaning: row.visual.meaning,
        text: row.lines[0]!.text,
        locator: row.lines[0]!.locator,
      });
  }
  const held = new Set<string>(),
    scoped = new Set<string>();
  const withheldClasses = new Set<number>();
  const affected = (m: ConsumerMeaning) =>
    held.has(m.quantity) ||
    scoped.has(operand(m)) ||
    (m.quantity === 'charge_power_limit' &&
      m.conditions.some(
        (c) =>
          c.key === 'battery_voltage_v' &&
          c.unit === 'V' &&
          typeof c.value === 'number' &&
          withheldClasses.has(c.value),
      ));
  for (const row of ordered) {
    const f = row.finding;
    if (row.reason === 'unverified_locator' || row.reason === 'subject_mismatch') continue;
    if (
      row.visual &&
      (f.kind === 'assertion' ||
        f.subject !== p.intake.product_model ||
        row.visual.history.at(-1)?.action === 'reject')
    )
      continue;
    if (row.reason !== 'confirmed_literal') {
      if (row.meaning && !row.visual) scoped.add(operand(row.meaning));
      else {
        const classes = row.visual
          ? f.conditions.flatMap(nominalBatteryClasses)
          : citedClasses(p.intake.product_model, row.lines);
        if (classes.length && f.concept === 'charge_power_limit')
          for (const value of classes) withheldClasses.add(value);
        else held.add(f.concept);
      }
    }
  }
  for (const r of source) {
    if (
      affected(r.meaning) ||
      independent.some(
        (v) => operand(r.meaning) === operand(v.meaning) && !same(r.meaning.value, v.meaning.value),
      )
    )
      blocked.add(r.id);
  }
  for (const [index, row] of ordered.entries()) {
    const { capture, lines, meaning: m, finding: f } = row;
    const diagnostic: Diagnosis = {
      index,
      ...(f.interpretation ? { reading: readingSummary(f.interpretation) } : {}),
      decision: 'held',
      reason: row.reason,
      provider: lines,
      local: [],
      changes: [],
    };
    diagnostics.push(diagnostic);
    if ((row.reason === 'confirmed_literal' || row.reason === 'confirmed_visual') && m) {
      const pub = plans.find((x) => x.binding.source === capture)!;
      const edition =
        p.status === 'review_ready'
          ? p.bridge.publications?.find((b) => b.capture_digest === capture)?.edition
          : undefined;
      const { anchor: witness, publication } = interpretationWitness(
        p,
        {
          version: 'source-excerpt.v1',
          model: p.intake.product_model,
          part: p.intake.manufacturer_part_number ?? null,
          edition: edition ?? null,
          publication: pub.binding.digest,
          excerpts: lines,
        },
        capture,
      );
      // A qualified scalar is not an identity prerequisite. The same
      // publication mandate used by function-only declarations is sufficient
      // when the reviewer has identified the product in the retained figure.
      const identity = row.visual?.finding.visual.regions.find(
        (r) => r.capture === capture && ['variant', 'heading'].includes(r.role),
      );
      const interpretedIdentity =
        f.interpretation && !row.visual
          ? (lines.find((line) => line.text === f.subject) ?? lines[0])?.locator
          : undefined;
      const envelope =
        !witness &&
        (identity || interpretedIdentity) &&
        p.status === 'review_ready' &&
        pub.binding.extraction
          ? declarationEnvelope(
              p,
              capture,
              pub.binding.extraction,
              identity ? 'page:' + identity.page + ' ' + identity.figure : interpretedIdentity!,
              lines[0]!.locator,
            )
          : undefined;
      const anchor =
        witness ??
        (envelope && {
          ...envelope,
          id: 'declaration.' + row.id.slice(7, 31),
          declared_publisher: envelope.source.publisher,
        });
      const matches = source.filter((x) => operand(x.meaning) === operand(m));
      const competitors = independent.filter(
        (i) => operand(i.meaning) === operand(m) && !same(i.meaning.value, m.value),
      );
      if (
        publication?.publication_authority?.technical_restrictions.some((x) => {
          const directive = [x.text, x.continuation?.text].join(' ');
          const scope = directedPowerScope(directive);
          if (scope)
            return (
              m.quantity === 'charge_power_limit' &&
              ownsNotice(directive, p.intake.product_model, true) &&
              !m.conditions.some(
                (c) =>
                  c.key === 'battery_voltage_v' &&
                  c.unit === 'V' &&
                  scope.nominal_v !== undefined &&
                  c.value !== scope.nominal_v,
              )
            );
          return /\b(?:charg(?:e|ing)|output|current|watts?|power|derat\w*)\b/i.test(directive);
        })
      )
        diagnostic.reason = 'unresolved_publication_restriction';
      else if (!complete) diagnostic.reason = 'missing_companion_or_section';
      else if (affected(m)) diagnostic.reason = 'applicability_contested';
      else if (competitors.length || matches.some((x) => !same(x.meaning.value, m.value))) {
        diagnostic.reason = 'contradictory_values';
        diagnostic.local = competitors.map(({ text, locator }) => ({ text, locator }));
      } else if (
        !anchor ||
        publication?.review_evidence?.eligibility !== 'supported' ||
        (!row.visual && pub.extraction_status !== 'extracted') ||
        (p.intake.manufacturer_part_number &&
          p.intake.manufacturer_part_number !== p.intake.product_model)
      )
        diagnostic.reason = 'unbound_publication_or_order_code';
      else if (matches.length) {
        diagnostic.decision = 'existing';
        diagnostic.binding = matches[0]!.id;
        continue;
      } else {
        const suffix = key({
            capture,
            edition: edition ?? null,
            meaning: m,
            lines,
            ...(f.interpretation ? { reading: f.interpretation } : {}),
          }).slice(7, 31),
          id = 'nominated.' + suffix;
        diagnostic.decision = 'offered';
        diagnostic.binding = id;
        if (!accepted.includes(id)) {
          additional.push({
            id,
            ...(row.milliamperes !== undefined ? { milliamperes: row.milliamperes } : {}),
            ...(f.interpretation?.product_role && !row.visual && pub.binding.extraction
              ? {
                  function_scope: {
                    ...interpretedFunction(f, row.blocks)!,
                    capture_digest: capture,
                    document_digest: pub.binding.extraction,
                    digest: pub.binding.digest,
                    uri: anchor.source.url,
                  },
                }
              : {}),
            anchor_id: anchor.id,
            ...((envelope || (interpretedIdentity && witness)) && pub.binding.extraction
              ? { declaration: { capture, document: pub.binding.extraction } }
              : {}),
            proposal_id: 'nominated-proposal.' + suffix,
            source: anchor.source,
            declared_publisher: anchor.declared_publisher,
            proof: { ...anchor.proof, locator: lines[0]!.locator },
            meaning: m,
            literal: lines[0]!.text,
            evidence: row.visual
              ? [
                  {
                    role: 'value' as const,
                    text: lines[0]!.text,
                    locator: {
                      kind: 'pdf' as const,
                      path: lines[0]!.locator,
                      page: row.visual.finding.visual.regions[0]!.page,
                    },
                  },
                ]
              : row.blocks.map((b, i) => ({
                  role: 'value' as const,
                  text: f.interpretation ? lines[i]!.text : b.content!,
                  locator: f.interpretation ? { ...b.locator, path: lines[i]!.locator } : b.locator,
                })),
            question: row.visual
              ? 'Check the original visual, adjacent variants and all restrictions. Confirm ' +
                m.quantity +
                ' for this scope only.'
              : f.interpretation
                ? readingSummary(f.interpretation) +
                  ' Does the original establish this meaning for this model? Check all restrictions. Leave it open if language expertise is needed.'
                : 'Confirm ' +
                  m.quantity +
                  ' on the printed DC ' +
                  m.direction +
                  ' for ' +
                  p.intake.product_model +
                  ' with ' +
                  m.basis +
                  ' basis. Do any notes restrict this use?',
          });
          accepted.push(id);
        }
        continue;
      }
    }
    const id = 'held.' + row.id.slice(7, 31);
    const literal = lines.map((x) => x.text).join(' · ');
    leads.push({
      id,
      fact: id,
      capture,
      model: p.intake.product_model,
      label: f.concept,
      literal,
      qualifiers: { source_conditions: f.conditions },
      target: 'source_relationship',
      value: f.literal,
      unit: 'text',
      rule: replay.kind,
      projected: false,
      reason: diagnostic.reason,
      question:
        (diagnostic.reading ? diagnostic.reading + ' ' : '') +
        'Which exact model, rating and conditions does this statement govern? Resolve ' +
        diagnostic.reason.replaceAll('_', ' ') +
        ' before use.',
      evidence: [...lines, ...diagnostic.local].map((e) => ({ ...e, role: 'qualifier' })),
    });
  }
  return {
    request_digest: replay.capture,
    response_digest: key(replay.response),
    additional,
    accepted,
    leads,
    diagnostics,
    rejected: [] as { index: number; reason: string }[],
    visuals,
    coverage: progress,
    withheld: [...blocked],
  };
}

// The store accepts a strict append to the same publication plan only.
// A late packet cannot rewrite or drop an earlier reply or a failed attempt.
export function extendsDiscovery(
  before: LocalInterpretation | undefined,
  after: LocalInterpretation,
) {
  if (
    before?.kind !== 'document-replay.v1' ||
    after.kind !== before.kind ||
    after.capture !== before.capture ||
    !same(before.locators, after.locators)
  )
    return false;
  try {
    const a: Bundle = JSON.parse(before.response),
      b: Bundle = JSON.parse(after.response);
    return (
      same(a.views, b.views) &&
      a.packets.length < b.packets.length &&
      same(a.packets, b.packets.slice(0, a.packets.length)) &&
      b.packets.slice(a.packets.length).some((x) => !a.packets.some((y) => same(y, x)))
    );
  } catch {
    return false;
  }
}
