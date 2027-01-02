import { restrictionFailure, sheetKey } from './rendered-dependencies.js';
import { pdfPrintOptions } from './pdf-print.js';
import { createHash } from 'node:crypto';
import { printedLines } from './printed-lines.js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult as Prepared } from './production-ingest-workflow.js';
import type { DiscoveryFinding } from './document-reconciliation.js';
import { controllerRating, type ConsumerMeaning } from './consumer-rating-meaning.js';
import reasons from '../../../data/ingestion/review-reasons.json' with { type: 'json' };
import type { PremiseDispute, PremiseIssue, RelatedReadings } from './evidence-premises.js';

// Coordinates are fractions of the complete displayed PDF crop box, top left,
// after intrinsic rotation. They never describe a thumbnail or a server crop.
export type VisualRegion = {
  capture: string;
  page: number;
  box: number[];
  figure: string;
  role: 'value' | 'heading' | 'variant' | 'condition' | 'restriction' | 'context';
};
export interface VisualProposal {
  medium: 'table' | 'diagram' | 'graph' | 'photograph' | 'drawing' | 'scan';
  nature:
    | 'rating'
    | 'requirement'
    | 'recommendation'
    | 'example'
    | 'alternative'
    | 'approximate'
    | 'unknown';
  basis: string;
  mode: string;
  direction: string;
  domain: string;
  measurement: string;
  uncertainty: string;
  regions: VisualRegion[];
}
export interface VisualDecision {
  expected_job_version: string;
  id: string;
  action: 'confirm' | 'correct' | 'reject' | 'hold';
  /** An empty string records that the reviewer supplied no clarification. */
  rationale: string;
  issue?: PremiseIssue;
  independent?: Record<string, string>;
  // The original geometry, model and publication are never editable in place.
  correction?: { literal: string; unit: string; conditions: string[] };
  inspected?: string[];
}
export type RenderedSupport = {
  version: 'rendered.v1' | 'rendered.v2' | 'rendered.v3';
  state: 'supported' | 'unavailable' | 'empty' | 'unresolved';
  reason: string;
  binding: string;
  observations: string[];
};
export type VisualEvent = VisualDecision & {
  support?: RenderedSupport;
  actor: string;
  time: string;
  packet: string;
  previous: string;
  digest: string;
};
export type VisualCase = {
  id: string;
  capture: string;
  edition: string | null;
  model: string;
  digest: string;
  pages: number;
  finding: DiscoveryFinding & { visual: VisualProposal };
  history: VisualEvent[];
  screening?: RenderedSupport;
  relatedByIssue?: RelatedReadings;
  relatedRatings?: { id: string; quantity: string; literal: string; locator: string }[];
  disputes?: PremiseDispute[];
  problem?: string;
  locator?: string;
  meaning?: ConsumerMeaning;
};
export function retainedPdf(p: Prepared, capture: string) {
  if (!p.acquisition) throw Error('No acquisition');
  const c = [
    p.acquisition.seed_capture,
    ...p.acquisition.candidates.flatMap((x) =>
      x.capture && x.candidate.officiality === 'official' ? [x.capture] : [],
    ),
  ].find((x) => artifactDigest(x.artifact) === capture);
  if (
    !c?.source ||
    !c.artifact.snapshot ||
    c.artifact.retention_status !== 'retained' ||
    c.artifact.media_type !== 'application/pdf' ||
    c.artifact.disposition !== 'authoritative' ||
    'sha256:' + createHash('sha256').update(c.source.body.bytes).digest('hex') !==
      c.artifact.content_digest
  )
    throw Error('Retained visual source missing or changed');
  return c;
}

// Node's PDF.js canvas factory uses the installed local renderer. Pass an
// owned copy because PDF.js can transfer the buffer. No URL, scripts, actions,
// remote fonts or operator file paths are accepted. A failed page stays held.
export async function visualPage(
  p: Prepared,
  capture: string,
  page: number,
  observe?: (
    g: CanvasRenderingContext2D,
    scratch: CanvasRenderingContext2D,
    w: number,
    h: number,
  ) => void,
) {
  const c = retainedPdf(p, capture);
  const task = pdfjs.getDocument({
    data: Uint8Array.from(c.source!.body.bytes),
    ...pdfPrintOptions,
    stopAtErrors: true,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    if (!Number.isInteger(page) || page < 1 || page > pdf.numPages)
      throw Error('Outside retained PDF');
    const sheet = await pdf.getPage(page);
    const base = sheet.getViewport({ scale: 1 });
    // Roughly 144 dpi on Letter. Bound a working bitmap to 16 MiB RGBA
    // before encoder buffers, and avoid degenerate canvas dimensions.
    const scale = Math.min(
      2,
      Math.sqrt(4194304 / (base.width * base.height)),
      8192 / Math.max(base.width, base.height),
    );
    const viewport = sheet.getViewport({ scale });
    const width = Math.floor(viewport.width),
      height = Math.floor(viewport.height);
    if (!(width > 0 && height > 0)) throw Error('Unrenderable page');
    type Surface = {
      canvas: HTMLCanvasElement & { toBuffer(type: 'image/png'): Buffer };
      context: CanvasRenderingContext2D;
    };
    const factory = pdf.canvasFactory as {
      create(w: number, h: number): Surface;
      destroy(s: Surface): void;
    };
    const surface = factory.create(width, height);
    try {
      await sheet.render({ canvas: surface.canvas, canvasContext: surface.context, viewport })
        .promise;
      if (observe) {
        const scratch = factory.create(72, 72);
        try {
          observe(surface.context, scratch.context, width, height);
        } finally {
          factory.destroy(scratch);
        }
      }
      const image = surface.canvas.toBuffer('image/png');
      const binding = {
        capture,
        page,
        width,
        height,
        pages: pdf.numPages,
        rotation: sheet.rotate,
        content: c.artifact.content_digest,
        render: createHash('sha256').update(image).digest('hex'),
      };
      return {
        ...binding,
        stamp: artifactDigest(binding),
        image: 'data:image/png;base64,' + image.toString('base64'),
      };
    } finally {
      factory.destroy(surface);
    }
  } finally {
    await task.destroy();
  }
}

// v1 recorded only selected pixels. v2 retained the page but could ignore
// a material line. v3 accounts for additional scope before granting use.
// Recheck its exact interpretation against the same freshly rendered pages.
// Keep both bindings separate. Only the new dependency check can support
// current use, and no migration or replacement review event is created.
export function matchesRenderedSupport(
  item: VisualCase,
  event: VisualEvent,
  fresh: RenderedSupport,
) {
  const old = event.support;
  if (old?.state !== 'supported' || fresh.state !== 'supported' || fresh.version !== 'rendered.v3')
    return false;
  if (old.version === fresh.version) return artifactDigest(old) === artifactDigest(fresh);
  // For a v2 receipt the entire original observation and its binding
  // must still match. Only the proof version may differ.
  if (old.version === 'rendered.v2')
    return artifactDigest({ ...old, version: fresh.version }) === artifactDigest(fresh);
  const { literal, unit, conditions } = event.correction ?? item.finding;
  const matches = (proof: RenderedSupport) =>
    proof.binding ===
    artifactDigest({
      id: item.id,
      literal,
      unit,
      conditions,
      pages: [...(event.inspected ?? [])].sort(),
      observations: proof.observations,
      state: proof.state,
    });
  return old.version === 'rendered.v1' && matches(old) && matches(fresh);
}

// Compute from original pages in the backend. The request contract has no
// receipt field. A later proof must reproduce both content and selection.
// A negative result preserves the person's observation and keeps it out of
// the electrical profile. This verifier only supports printed column tables.
export async function corroborateTable(
  p: Prepared,
  item: VisualCase,
  correction?: VisualDecision['correction'],
) {
  const f = item.finding;
  if (f.visual.medium !== 'table' || f.kind !== 'assertion' || f.visual.nature !== 'rating') return;
  const { literal, unit, conditions } = correction ?? f;
  const regions = f.visual.regions;
  const value = regions[0]!;
  const heading = regions.find((r) => r.role === 'variant' || r.role === 'heading');
  const condition = regions.find((r) => r.role === 'condition');
  const observed = new Map<VisualRegion, ReturnType<typeof printedLines>>();
  const pages: string[] = [];
  const observations: string[] = [];
  let unavailable = false;
  const result = (state: RenderedSupport['state'], reason: string): RenderedSupport => ({
    version: 'rendered.v3',
    state,
    reason,
    observations,
    binding: artifactDigest({
      id: item.id,
      literal,
      unit,
      conditions,
      pages: [...pages].sort(),
      observations,
      state,
    }),
  });
  const pageLines = new Map<string, string[]>();
  const visited = new Set<string>();
  if (
    item.capture !== value.capture ||
    f.subject !== item.model ||
    p.intake.product_model !== item.model
  )
    return result('unresolved', 'Different model or primary publication.');
  if (regions.some((r) => r.capture !== item.capture)) {
    const issue = inspect(p, item.capture, f, item.pages, 1);
    if (issue) return result('unresolved', issue);
  }
  for (const region of regions) {
    const key = region.capture + '/' + region.page;
    if (visited.has(key)) continue;
    visited.add(key);
    const sheet = await visualPage(p, region.capture, region.page, (g, scratch, w, h) => {
      if (
        key === sheetKey(value) ||
        regions.some((r) => sheetKey(r) === key && r.role === 'restriction')
      ) {
        const lines = printedLines(g.getImageData(0, 0, w, h), scratch).lines;
        pageLines.set(key, lines);
        observations.push(key + ' page context ' + lines.join('|'));
      }
      for (const r of regions) {
        if (r.page !== region.page || r.capture !== region.capture || r.role === 'context')
          continue;
        const [x, y, b, d] = r.box as [number, number, number, number];
        const printed = printedLines(
          g.getImageData(
            Math.floor(x * w),
            Math.floor(y * h),
            Math.max(1, Math.floor(b * w)),
            Math.max(1, Math.floor(d * h)),
          ),
          scratch,
          r.role,
        );
        observed.set(r, printed);
        observations.push(key + ' ' + r.role + ' ' + printed.lines.join('|'));
        if (r === value && !printed.lines.length) {
          // A missing cell alone says nothing. Look for an explicit legend
          // elsewhere on the same page. This can only withhold a rating.
          const legend = pageLines
            .get(key)
            ?.find((x) =>
              /(empty|blank)(=|means)(unava[iIl][iIl]ab[iIl]e|notava[iIl][iIl]ab[iIl]e)/i.test(x),
            );
          if (legend) {
            unavailable = true;
            observations.push(key + ' legend ' + legend);
          }
        }
      }
    });
    pages.push(sheet.stamp);
  }
  const primary = observed.get(value);
  if (!primary?.lines.length)
    return unavailable
      ? result(
          'unavailable',
          'The table explicitly marks empty cells unavailable. No rating or prohibition inferred.',
        )
      : primary?.uniformWhite
        ? result(
            'empty',
            'No visible value in the cited area. Keep the unsupported referral for audit.',
          )
        : result(
            'unresolved',
            'No legible rating in this cell. Check marks, damage and the table legend.',
          );
  const text = (r: VisualRegion) => observed.get(r)?.lines.join('|');
  const same = (r: VisualRegion) => r.capture === value.capture && r.page === value.page;
  const contains = (r: VisualRegion, axis: number) => {
    const centre = value.box[axis]! + value.box[axis + 2]! / 2;
    return centre >= r.box[axis]! && centre <= r.box[axis]! + r.box[axis + 2]!;
  };
  if (
    !heading ||
    !same(heading) ||
    !contains(heading, 0) ||
    heading.box[1]! >= value.box[1]! ||
    text(heading) !== item.model.replaceAll(' ', '')
  )
    return result('unresolved', 'The printed column heading does not establish this exact model.');
  if (text(value) !== literal + unit)
    return result('unresolved', 'The printed cell does not establish the selected value and unit.');
  if (
    !condition ||
    !same(condition) ||
    !contains(condition, 1) ||
    condition.box[0]! >= value.box[0]!
  )
    return result(
      'unresolved',
      'The printed row and its operating conditions must be established.',
    );
  const row = text(condition)?.toLowerCase() ?? '';
  const nominal =
    conditions.length === 1 && /^nominal battery (\d+(?:\.\d+)?) V$/.exec(conditions[0]!);
  if (f.concept === 'charge_power_limit') {
    if (
      !nominal ||
      !(
        row === 'ratedpower/' + nominal[1] + 'v' ||
        row === 'ratedpowerat' + nominal[1] + 'v' ||
        row === nominal[1] + 'vratedpower'
      )
    )
      return result(
        'unresolved',
        'Rated power and the selected nominal class are not established on this row.',
      );
  } else if (f.concept === 'rated_charge_current' && !/^ratedcharg(?:e|ing)current$/.test(row))
    return result('unresolved', 'No rated charge current on this row.');
  for (const r of regions) {
    if (
      (r.role === 'variant' || r.role === 'heading') &&
      r !== heading &&
      (!same(r) || !contains(r, 0) || r.box[1]! >= value.box[1]! || text(r) !== text(heading))
    )
      return result('unresolved', 'Competing or unrelated column attribution.');
    if (
      r.role === 'condition' &&
      r !== condition &&
      (!same(r) || !contains(r, 1) || r.box[0]! >= value.box[0]! || text(r) !== text(condition))
    )
      return result('unresolved', 'An additional operating condition is unproven.');
  }
  const missing = restrictionFailure({
    model: item.model,
    quantity: f.concept,
    nominal: nominal ? nominal[1] : undefined,
    primary: value,
    pages: pageLines,
    notes: regions
      .filter((r) => r.role === 'restriction')
      .map((location) => ({ location, lines: observed.get(location)?.lines ?? [] })),
  });
  if (missing) return result('unresolved', missing);
  return result(
    'supported',
    'Rendered value, row and exact model agree. Publication restrictions remain independently applicable.',
  );
}

export type VisualPage = Awaited<ReturnType<typeof visualPage>>;
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const exact = (x: object, keys: string[]) =>
  Object.keys(x).length === keys.length && keys.every((k) => Object.hasOwn(x, k));
export function validateVisualDecision(x: VisualDecision) {
  if (
    !x ||
    !exact(x, [
      'expected_job_version',
      'id',
      'action',
      'rationale',
      ...(x.issue !== undefined ? ['issue'] : []),
      ...(x.independent !== undefined ? ['independent'] : []),
      ...(x.inspected ? ['inspected'] : []),
      ...(x.correction ? ['correction'] : []),
    ]) ||
    ![x.id, x.expected_job_version].every(text) ||
    typeof x.rationale !== 'string' ||
    !['confirm', 'correct', 'reject', 'hold'].includes(x.action) ||
    (x.issue !== undefined &&
      (typeof x.issue !== 'string' ||
        !Object.hasOwn(reasons, x.issue) ||
        !['reject', 'hold'].includes(x.action))) ||
    (x.independent !== undefined &&
      (!x.issue ||
        !x.independent ||
        typeof x.independent !== 'object' ||
        Array.isArray(x.independent) ||
        !Object.values(x.independent).every(text))) ||
    (x.action === 'correct') !== !!x.correction ||
    (x.correction &&
      (!exact(x.correction, ['literal', 'unit', 'conditions']) ||
        !text(x.correction.literal) ||
        typeof x.correction.unit !== 'string' ||
        !Array.isArray(x.correction.conditions) ||
        !x.correction.conditions.every(text))) ||
    (x.inspected && (!Array.isArray(x.inspected) || !x.inspected.every(text))) ||
    (['confirm', 'correct'].includes(x.action) && !x.inspected?.length)
  )
    throw Error('Specify a scoped decision and inspect the required evidence');
}
export function validateVisualHistory(history: readonly VisualEvent[]) {
  let previous = artifactDigest([]);
  for (const event of history) {
    const { digest, actor, time, packet, previous: prior, ...decision } = event;
    const { support, ...submitted } = decision;
    validateVisualDecision(submitted);
    if (
      support &&
      (!['rendered.v1', 'rendered.v2', 'rendered.v3'].includes(support.version) ||
        !text(support.binding) ||
        !Array.isArray(support.observations))
    )
      throw Error('Invalid rendered proof');
    if (
      ![actor, time, packet].every(text) ||
      prior !== previous ||
      digest !== artifactDigest({ actor, time, packet, previous, ...decision })
    )
      throw Error('Changed visual decision chain');
    previous = digest;
  }
}
function inspect(
  p: Prepared,
  capture: string,
  f: VisualCase['finding'],
  end: number,
  start: number,
) {
  const v = f.visual;
  if (
    !exact(v, [
      'medium',
      'nature',
      'basis',
      'mode',
      'direction',
      'domain',
      'measurement',
      'uncertainty',
      'regions',
    ]) ||
    !['table', 'diagram', 'graph', 'photograph', 'drawing', 'scan'].includes(v.medium) ||
    ![
      'rating',
      'requirement',
      'recommendation',
      'example',
      'alternative',
      'approximate',
      'unknown',
    ].includes(v.nature) ||
    ![v.basis, v.mode, v.direction, v.domain, v.measurement].every(text) ||
    typeof v.uncertainty !== 'string' ||
    !Array.isArray(v.regions) ||
    !v.regions.length
  )
    return 'Incomplete visual reference';
  if (f.subject !== p.intake.product_model) return 'Different product or variant';
  const primary = v.regions[0]!;
  if (
    primary.role !== 'value' ||
    primary.capture !== capture ||
    primary.page < start ||
    primary.page > end ||
    f.citations[0]?.location !== 'page:' + primary.page ||
    f.citations[0]?.region !== primary.box?.join(',')
  )
    return 'Incorrect primary evidence region';
  for (const r of v.regions) {
    const doc = p.document_extractions.find((d) => d.source_capture.digest === r.capture);
    if (
      !exact(r, ['capture', 'figure', 'box', 'page', 'role']) ||
      !text(r.figure) ||
      !['value', 'heading', 'variant', 'condition', 'restriction', 'context'].includes(r.role) ||
      !Number.isInteger(r.page) ||
      r.page < 1 ||
      !doc?.page_count ||
      r.page > doc.page_count ||
      !Array.isArray(r.box) ||
      r.box.length !== 4 ||
      !r.box.every(Number.isFinite)
    )
      return 'Invalid page or region';
    const [x, y, w, h] = r.box as [number, number, number, number];
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1)
      return 'Evidence region outside page';
    if (r.capture !== capture) {
      const pubs = p.status === 'review_ready' ? p.bridge.publications : [];
      const a = pubs?.find((x) => x.capture_digest === capture),
        b = pubs?.find((x) => x.capture_digest === r.capture);
      if (
        !a?.edition ||
        a.edition !== b?.edition ||
        b.model !== p.intake.product_model ||
        b.review_evidence?.eligibility !== 'supported' ||
        a.publisher !== b.publisher
      )
        return 'Companion edition, model or issuer unresolved';
    }
    retainedPdf(p, r.capture);
  }
  if (
    !v.regions.some((r) => r.role === 'variant' || r.role === 'heading') ||
    (f.conditions.length && !v.regions.some((r) => r.role === 'condition'))
  )
    return 'Missing model or qualifying context';
}
export function resolveVisual(
  p: Prepared,
  capture: string,
  finding: DiscoveryFinding,
  start: number,
  end: number,
  packet: string,
  history: readonly VisualEvent[],
): VisualCase {
  const pub =
    p.status === 'review_ready'
      ? p.bridge.publications?.find((x) => x.capture_digest === capture)
      : undefined;
  const doc = p.document_extractions.find((d) => d.source_capture.digest === capture);
  const id = artifactDigest({
    capture,
    packet,
    finding,
    identity: p.intake,
    edition: pub?.edition ?? null,
  });
  const c: VisualCase = {
    id,
    capture,
    digest: pub?.content_digest ?? '',
    model: p.intake.product_model,
    edition: pub?.edition ?? null,
    pages: doc?.page_count ?? 0,
    finding: finding as VisualCase['finding'],
    history: history.filter((x) => x.id === id && x.packet === packet),
  };
  try {
    c.problem = inspect(p, capture, c.finding, end, start);
  } catch {
    c.problem = 'Missing source asset or invalid locator';
  }
  const event = c.history.at(-1);
  if (c.problem || !event || !['confirm', 'correct'].includes(event.action)) return c;
  const v = c.finding.visual;
  const { literal, unit, conditions } = event.correction ?? finding;
  const r = v.regions[0]!;
  c.locator =
    'visual.v1/' +
    capture +
    '/page/' +
    r.page +
    '/region/' +
    r.box.join(',') +
    '/event/' +
    event.digest;
  if (
    v.medium === 'table' &&
    v.nature === 'rating' &&
    finding.kind === 'assertion' &&
    ['W', 'A'].includes(unit)
  ) {
    const proof = event.support;
    if (
      proof?.state !== 'supported' ||
      proof.binding !==
        artifactDigest({
          id: c.id,
          literal,
          unit,
          conditions,
          pages: [...(event.inspected ?? [])].sort(),
          observations: proof.observations,
          state: proof.state,
        })
    )
      return { ...c, locator: undefined };
  }
  // A human reading of pixels records the proposed operand. Only a supported
  // structured use can obtain a typed consumer. No interpolation, inferred
  // junction, recommended value or example becomes a guaranteed rating.
  if (
    v.nature === 'rating' &&
    finding.kind === 'assertion' &&
    v.uncertainty === '' &&
    v.basis === 'rated' &&
    v.domain === 'dc' &&
    v.direction === 'output' &&
    v.measurement === 'battery output' &&
    v.mode === 'charging' &&
    v.medium === 'table' &&
    event.support?.state === 'supported' &&
    /^\d+(?:\.\d+)?$/.test(literal)
  ) {
    const nominal =
      conditions.length === 1 && /^nominal battery (\d+(?:\.\d+)?) V$/.exec(conditions[0]!);
    if (!(Number(literal) > 0 && Number.isFinite(Number(literal))))
      return { ...c, problem: 'Invalid rating value', locator: undefined };
    if (
      finding.concept === 'charge_power_limit' &&
      unit === 'W' &&
      nominal &&
      Number(nominal[1]) > 0 &&
      Number.isFinite(Number(nominal[1])) &&
      v.regions.some((r) => r.role === 'condition')
    )
      c.meaning = controllerRating('charge_power_limit', Number(literal), Number(nominal[1]));
    if (finding.concept === 'rated_charge_current' && unit === 'A' && !conditions.length)
      c.meaning = controllerRating('rated_charge_current', Number(literal));
  }
  if (!c.meaning)
    c.meaning = {
      target: 'source_relationship',
      quantity: 'visual_observation',
      value: JSON.stringify({
        subject: finding.subject,
        concept: finding.concept,
        literal,
        unit,
        conditions,
        kind: finding.kind,
        ...v,
      }),
      unit: 'text',
      mode: 'all',
      domain: 'none',
      direction: 'none',
      basis: 'descriptive',
      conditions: [],
      use: 'reference',
    };
  return c;
}
