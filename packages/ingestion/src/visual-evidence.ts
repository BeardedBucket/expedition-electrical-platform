import { createHash } from 'node:crypto';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult as Prepared } from './production-ingest-workflow.js';
import type { DiscoveryFinding } from './document-reconciliation.js';
import { controllerRating, type ConsumerMeaning } from './consumer-rating-meaning.js';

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
  // The original geometry, model and publication are never editable in place.
  correction?: { literal: string; unit: string; conditions: string[] };
  inspected?: string[];
}
export type VisualEvent = VisualDecision & {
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
export async function visualPage(p: Prepared, capture: string, page: number) {
  const c = retainedPdf(p, capture);
  const task = pdfjs.getDocument({
    data: Uint8Array.from(c.source!.body.bytes),
    useWorkerFetch: false,
    isEvalSupported: false,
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
      ...(x.inspected ? ['inspected'] : []),
      ...(x.correction ? ['correction'] : []),
    ]) ||
    ![x.id, x.expected_job_version].every(text) ||
    typeof x.rationale !== 'string' ||
    !['confirm', 'correct', 'reject', 'hold'].includes(x.action) ||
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
    validateVisualDecision(decision);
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
  // A human reading of pixels establishes the operand. Only a supported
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
    v.medium !== 'graph' &&
    v.medium !== 'diagram' &&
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
