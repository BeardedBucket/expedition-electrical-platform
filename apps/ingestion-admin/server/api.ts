import {
  validateProductIntake,
  artifactReference,
  reviewPackageSnapshot,
  validateHumanAdjudicationIntent,
  assertAuthoredAdmissionRequest,
  AuthoredAdmissionError,
  loadCanonicalCatalog,
  compareProductionCandidateToCanonical,
  type ProductionApproval,
  type ProductIntake,
} from '@expedition/ingestion';
import { validateComponentLibraryRecord } from '@expedition/engineering-core';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  MAX_INGESTION_BATCH_SIZE,
  BatchCreationPendingError,
  SemanticDecisionError,
  SemanticReviewIncompleteError,
  isHumanPreviewIntent,
  isHumanDiscoveryRepresentation,
  JobStoreConflictError,
  InvalidIngestionJobRecord,
  LegacyReviewConflict,
  MaintenanceAccessDenied,
  type MaintenanceAuthority,
  type MaintenancePermission,
  type MaintenanceResource,
  type LegacyReviewService,
  PreparationRecoveryError,
  type IngestionBatchService,
  type IngestionJobService,
  type SemanticMapPreviewRequest,
  type SemanticTargetDiscoveryRequest,
  type SemanticDecisionRequest,
} from '@expedition/ingestion-runtime';
import type { JsonValue } from '@expedition/ingestion';
import { SourceResolutionError } from '@expedition/ingestion-runtime';
import { ProductReviewLifecycleError, DEFER_REASONS } from '@expedition/ingestion-runtime';
import type { IntakeSuggestions } from './suggestions.js';
import { batchDetail, batchSummary, jobDetail, jobSummary } from './operator-views.js';
import { errorDiagnostic, logRequest, requestContext } from './request-logging.js';
import { constructApproval, ProductReviewError } from './product-review.js';

export type OperatorService = Pick<
  IngestionJobService,
  'createJob' | 'prepareJob' | 'getJob' | 'listJobs'
> &
  Partial<
    Pick<
      IngestionJobService,
      | 'submitSourceResolutionCandidate'
      | 'decideSourceResolution'
      | 'reopenSourceSelection'
      | 'reopenPreparation'
      | 'resumeDeferredReview'
      | 'submitApproval'
      | 'recordSemanticDecision'
      | 'discoverSemanticTargets'
      | 'previewSemanticMapping'
      | 'previewHumanAdjudication'
      | 'recordHumanAdjudication'
      | 'humanEvidence'
      | 'humanProperties'
      | 'finalizeJob'
      | 'recoverAdmission'
      | 'engineeringVerificationPreview'
      | 'verifyEngineering'
      | 'authoredSourceBytes'
      | 'visualEvidencePage'
      | 'reviewVisual'
      | 'reviewPublication'
      | 'currentReviewEvidence'
      | 'prepareConsumerDraft'
      | 'reviewAuthoredFacts'
      | 'previewAuthoredProductAdmission'
    >
  > &
  Partial<
    Pick<
      IngestionBatchService,
      'createBatch' | 'getBatch' | 'listBatches' | 'prepareBatch' | 'completeBatchCreation'
    >
  >;
class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const fields = [
  'manufacturer',
  'product_model',
  'manufacturer_part_number',
  'official_product_uri',
] as const;
const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function jsonValue(req: IncomingMessage, study = false) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new RequestError(415, 'Send application/json.');
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    // Retain the existing local JSON transport bound for review intents too.
    // It limits allocation, not retained source size: reviewers cite the exact
    // relevant passage rather than posting an entire document. No truncation occurs.
    // A research export can contain many corrected rows. Allow up to the
    // existing document response envelope, only on the isolated study route.
    if (bytes > (study ? 4 * 1024 * 1024 : 16_384))
      throw new RequestError(
        413,
        study
          ? 'Research review exceeds 4 MiB.'
          : 'Review or intake request exceeds 16 KiB. Cite the relevant source passage instead of the entire document.',
      );
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Malformed JSON.');
  }
}

async function jsonBody(req: IncomingMessage) {
  const body = await jsonValue(req);
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new RequestError(400, 'Expected an intake object.');
  return body as Record<string, unknown>;
}

async function intakeBody(req: IncomingMessage) {
  const record = await jsonBody(req);
  if (
    Object.keys(record).some((key) => !fields.includes(key as (typeof fields)[number])) ||
    ['manufacturer', 'product_model'].some(
      (key) => typeof record[key] !== 'string' || !(record[key] as string).trim(),
    )
  )
    throw new RequestError(
      400,
      'Provide manufacturer, product model and at least one identification-evidence field.',
    );
  const normalized = Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      key,
      typeof value === 'string' ? value.trim() : value,
    ]),
  );
  const issues = validateProductIntake({ id: 'validation', ...normalized });
  if (issues.length) throw new RequestError(400, issues.join('; '));
  return normalized as Pick<ProductIntake, (typeof fields)[number]>;
}

const isJsonValue = (value: unknown): value is JsonValue => {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return true;
  if (Array.isArray(value)) return value.every(isJsonValue);
  return typeof value === 'object' && Object.values(value).every(isJsonValue);
};

async function semanticDecisionBody(req: IncomingMessage): Promise<SemanticDecisionRequest> {
  const body = await jsonBody(req);
  // This allowlist carries reviewer intent only; the runtime resolves durable bindings from
  // the current job and uses this snapshot solely to reject edits to a package the reviewer missed.
  const common = ['proposal_id', 'expected_review_snapshot', 'selected_fact_ids', 'actor_label'];
  const stringField = (key: string, required = false): string | undefined => {
    const value = body[key];
    if (value === undefined && !required) return undefined;
    if (typeof value !== 'string')
      throw new RequestError(400, `Semantic decision field '${key}' must be a string.`);
    return value;
  };
  const base = {
    proposal_id: stringField('proposal_id', true)!,
    expected_review_snapshot: stringField('expected_review_snapshot', true)!,
    actor_label: stringField('actor_label', true)!,
    ...(body.selected_fact_ids === undefined
      ? {}
      : Array.isArray(body.selected_fact_ids) &&
          body.selected_fact_ids.every((factId) => typeof factId === 'string')
        ? { selected_fact_ids: body.selected_fact_ids }
        : (() => {
            throw new RequestError(400, 'selected_fact_ids must be an array of strings.');
          })()),
  };
  const outcome = body.outcome;
  if (
    outcome !== 'map' &&
    outcome !== 'schema_gap' &&
    outcome !== 'reject' &&
    outcome !== 'not_applicable' &&
    outcome !== 'evidence_only' &&
    outcome !== 'unresolved'
  )
    throw new RequestError(400, 'Unsupported semantic decision outcome.');

  const specific =
    outcome === 'map'
      ? ['target', 'normalized_value', 'normalized_unit', 'source_unit', 'rationale']
      : outcome === 'schema_gap'
        ? ['schema_gap', 'rationale']
        : outcome === 'reject' || outcome === 'not_applicable'
          ? ['rationale']
          : ['rationale'];
  const allowed = new Set([...common, 'outcome', ...specific]);
  if (Object.keys(body).some((key) => !allowed.has(key)))
    throw new RequestError(400, 'Send only supported semantic decision intent fields.');
  const rationale = stringField('rationale');

  if (outcome === 'map') {
    if (
      !Object.prototype.hasOwnProperty.call(body, 'normalized_value') ||
      !isJsonValue(body.normalized_value)
    )
      throw new RequestError(400, 'Map decisions require a JSON normalized_value.');
    const target = stringField('target', true)!;
    const normalized_unit = stringField('normalized_unit');
    const source_unit = stringField('source_unit');
    if (!rationale) throw new RequestError(400, 'Map decisions require a rationale.');
    return {
      ...base,
      outcome,
      target,
      normalized_value: body.normalized_value,
      ...(normalized_unit === undefined ? {} : { normalized_unit }),
      ...(source_unit === undefined ? {} : { source_unit }),
      rationale,
    };
  }

  if (outcome === 'schema_gap') {
    const value = body.schema_gap;
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new RequestError(400, 'Schema-gap decisions require schema_gap metadata.');
    const gap = value as Record<string, unknown>;
    if (
      Object.keys(gap).some((key) => !['concept_key', 'explanation'].includes(key)) ||
      typeof gap.concept_key !== 'string' ||
      typeof gap.explanation !== 'string' ||
      !rationale
    )
      throw new RequestError(400, 'Provide a schema-gap concept, explanation and rationale.');
    return {
      ...base,
      outcome,
      schema_gap: { concept_key: gap.concept_key, explanation: gap.explanation },
      rationale,
    };
  }
  if (outcome === 'reject' || outcome === 'not_applicable') {
    if (!rationale) throw new RequestError(400, `The '${outcome}' decision requires a rationale.`);
    return { ...base, outcome, rationale };
  }
  return { ...base, outcome, ...(rationale ? { rationale } : {}) };
}

const selectedFactIds = (body: Record<string, unknown>) => {
  if (body.selected_fact_ids === undefined) return undefined;
  if (
    !Array.isArray(body.selected_fact_ids) ||
    !body.selected_fact_ids.every((factId) => typeof factId === 'string')
  )
    throw new RequestError(400, 'selected_fact_ids must be an array of strings.');
  return body.selected_fact_ids;
};

async function semanticTargetDiscoveryBody(
  req: IncomingMessage,
): Promise<SemanticTargetDiscoveryRequest> {
  const body = await jsonBody(req);
  if (
    Object.keys(body).some(
      (key) => !['expected_review_snapshot', 'selected_fact_ids'].includes(key),
    )
  )
    throw new RequestError(400, 'Send only the current snapshot and supporting fact selection.');
  if (typeof body.expected_review_snapshot !== 'string')
    throw new RequestError(400, 'expected_review_snapshot must be a string.');
  const selected_fact_ids = selectedFactIds(body);
  return {
    expected_review_snapshot: body.expected_review_snapshot,
    ...(selected_fact_ids === undefined ? {} : { selected_fact_ids }),
  };
}

async function semanticMapPreviewBody(req: IncomingMessage): Promise<SemanticMapPreviewRequest> {
  const body = await jsonBody(req);
  if (
    Object.keys(body).some(
      (key) =>
        !['expected_review_snapshot', 'selected_fact_ids', 'target', 'source_unit'].includes(key),
    )
  )
    throw new RequestError(400, 'Send only semantic mapping intent fields.');
  if (typeof body.expected_review_snapshot !== 'string' || typeof body.target !== 'string')
    throw new RequestError(400, 'Map preview requires a review snapshot and canonical target.');
  if (body.source_unit !== undefined && typeof body.source_unit !== 'string')
    throw new RequestError(400, 'source_unit must be a string.');
  const selected_fact_ids = selectedFactIds(body);
  return {
    expected_review_snapshot: body.expected_review_snapshot,
    target: body.target,
    ...(selected_fact_ids === undefined ? {} : { selected_fact_ids }),
    ...(typeof body.source_unit === 'string' ? { source_unit: body.source_unit } : {}),
  };
}

function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

export function createOperatorApi(
  service: OperatorService,
  browserOrigin = 'http://127.0.0.1:5174',
  suggestions: () => IntakeSuggestions | Promise<IntakeSuggestions> = () => {
    throw new Error('Canonical suggestion provider is not configured.');
  },
  canonicalRoot?: string,
  legacyReview?: LegacyReviewService,
  maintenance?: {
    authority: MaintenanceAuthority;
    /** Trusted session/deployment adapter. Request actor fields never identify a principal. */
    resolvePrincipal: (
      request: IncomingMessage,
    ) => string | undefined | Promise<string | undefined>;
  },
  accounting?: () => Promise<import('@expedition/ingestion-runtime').AccountingReport>,
  research?: {
    exercises?: ReturnType<typeof import('./host.js').practiceDirectory>;
    study: import('@expedition/ingestion-runtime').ReferenceStudy;
    practiceEvent?: (choice: string, effect: string, revision: number, prior?: string) => void;
    resolveOwner: (req: IncomingMessage) => string | undefined | Promise<string | undefined>;
  },
) {
  // A POST can render the next scope directly. Resolve current evidence on
  // that route as well as on a full reload. Never mutate a stored review.
  const detailOf = async (job: Parameters<typeof jobDetail>[0]) =>
    jobDetail(job, undefined, await service.currentReviewEvidence?.(job));
  return createServer((req, res) => {
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    let context = requestContext(
      requestId,
      req.method ?? 'UNKNOWN',
      (req.url ?? '/').split('?')[0],
    );
    let prepareStarted: number | undefined;
    async function requirePermission(
      permission: MaintenancePermission,
      kind: MaintenanceResource['kind'],
      id: string,
    ) {
      try {
        if (!maintenance) throw new MaintenanceAccessDenied();
        const principal = await maintenance.resolvePrincipal(req);
        return maintenance.authority.require(principal, permission, { kind, id });
      } catch (error) {
        if (!(error instanceof MaintenanceAccessDenied)) throw error;
        throw new RequestError(403, 'Trusted scoped maintenance authorization required.');
      }
    }
    void (async () => {
      // Local maintainer boundary: do not accept cross-site browser mutations.
      if (req.headers['sec-fetch-site'] === 'cross-site')
        throw new RequestError(403, 'Cross-site requests are not allowed.');
      if (
        req.headers.origin &&
        req.headers.origin !== `http://${req.headers.host}` &&
        req.headers.origin !== browserOrigin
      )
        throw new RequestError(403, 'Origin must match the local admin server.');
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      context = requestContext(requestId, req.method ?? 'UNKNOWN', pathname);
      const reference =
        /^\/api\/ingestion\/research(?:\/(exercises)(?:\/([1-9]\d*))?)?(?:\/(review\.html|\d+-\d+\.png|original-[12]\.pdf))?$/.exec(
          pathname,
        );
      if (reference) {
        if (!research) return send(res, 404, { error: 'Study disabled.' });
        const owner = await research.resolveOwner(req);
        if (!owner?.trim()) return send(res, 403, { error: 'Study owner required.' });
        try {
          const library = research.exercises;
          // This is a surface boundary for the same paired participant.
          // The session, installation, setup, scope and revision checks still apply.
          const simulator =
            !!library && req.headers.referer === 'http://' + req.headers.host + '/simulator';
          if (reference[1] && !library) throw Error();
          if (reference[1] && !reference[2] && library) {
            if (reference[3]) throw Error();
            if (req.method === 'GET') return send(res, 200, await library.list(simulator));
            if (req.method !== 'POST' || !req.headers.origin) throw Error();
            const data = await jsonValue(req, true);
            if (
              !simulator &&
              data &&
              typeof data === 'object' &&
              'intake' in data &&
              'cursor' in data &&
              Object.keys(data).length === 2
            ) {
              return send(
                res,
                200,
                await library.allocate(
                  data.cursor,
                  'standard',
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  { selected: data.intake, owner },
                ),
              );
            }
            if (simulator && data && typeof data === 'object' && 'manage' in data) {
              const { manage, revision, scopes, label } = data as Record<string, unknown>;
              return send(res, 200, library.manage(manage, revision, scopes, label));
            }
            if (
              !data ||
              typeof data !== 'object' ||
              !Object.keys(data).every((k) =>
                (simulator
                  ? ['cursor', 'scenario', 'label', 'revision', 'replacing']
                  : ['cursor', 'from']
                ).includes(k),
              )
            )
              throw Error();
            const { cursor, scenario, from, label, revision, replacing } = data as Record<
              string,
              unknown
            >;
            if (simulator ? from !== undefined : scenario !== undefined || from === undefined)
              throw Error();
            return send(
              res,
              200,
              await library.allocate(cursor, scenario, from, label, revision, replacing),
            );
          }
          const target =
            reference[2] && library ? await library.open(Number(reference[2])) : research;
          const slot = Number(reference[2] ?? 0);
          library?.available(slot);
          if (library) await library.verifyOrigin(slot);
          if (req.method === 'GET' && reference[3]) {
            if (reference[3].endsWith('.pdf')) {
              if (!library) throw Error();
              const original = library.original(Number(reference[2] ?? 0), reference[3].charAt(9));
              res.writeHead(200, {
                'Content-Type': 'application/pdf',
                'Content-Disposition': 'inline; filename="' + reference[3] + '"',
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'no-store',
                'Content-Security-Policy':
                  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
              });
              res.end(original);
              return;
            }
            const raw = await target.study.view(reference[3]);
            res.writeHead(200, {
              'Content-Type': reference[3].endsWith('.png')
                ? 'image/png'
                : 'text/html; charset=utf-8',
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
              'Content-Security-Policy':
                "default-src 'none'; frame-ancestors 'self'; form-action 'none'; connect-src 'self'; img-src blob: 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
            });
            res.end(raw);
            return;
          }
          if (req.method === 'POST' && !reference[3]) {
            if (!req.headers.origin) throw new Error('No trusted origin');
            const body = await jsonValue(req, true);
            if (!body || typeof body !== 'object' || Array.isArray(body))
              throw new Error('Missing intent');
            const work = body as Record<string, unknown>;
            if (library) {
              const event = [
                'disconnect',
                'reconnect',
                'check-connection',
                'restore-funding',
              ].includes(String(work.intent));
              if (event !== simulator) throw Error();
              const assignment = library.assigned(Number(reference[2] ?? 0));
              if (work.intent === 'prepare') {
                if (
                  !work.work ||
                  typeof work.work !== 'object' ||
                  Array.isArray(work.work) ||
                  'scenario' in work.work
                )
                  throw Error();
                work.work = { ...work.work, scenario: assignment.scenario };
              }
            }
            let completed = false;
            try {
              const submit = () => {
                library?.available(slot);
                return target.study.act(owner, work);
              };
              if (library && ['authorize', 'resume', 'successor'].includes(String(work.intent)))
                await library.exclusive(submit);
              else if (library) await library.write(slot, submit);
              else await submit();
              completed = true;
            } finally {
              if (target.practiceEvent) {
                const view = target.study.snapshot();
                const verb = work.intent;
                const safe =
                  typeof verb === 'string' &&
                  [
                    'prepare',
                    'check-connection',
                    'restore-funding',
                    'disconnect',
                    'reconnect',
                    'check-funding',
                    'authorize',
                    'decline',
                    'pause',
                    'cancel',
                    'resume',
                    'successor',
                    'save',
                    'review',
                    'accept',
                  ].includes(verb)
                    ? verb
                    : 'unknown';
                const last = view.history.at(-1)?.action as { action?: string } | undefined;
                const choice = safe === 'save' && completed ? (last?.action ?? safe) : safe;
                // A launch can move the snapshot before observation. Bind only
                // a completed transition to the revision the service checked.
                target.practiceEvent(
                  choice,
                  completed ? view.phase : 'refused',
                  view.revision,
                  completed &&
                    typeof work.control === 'string' &&
                    /^[0-9a-f]{64}$/.test(work.control)
                    ? work.control
                    : undefined,
                );
              }
            }
          } else if (req.method !== 'GET') return send(res, 405, { error: 'Invalid operation.' });
          return send(res, 200, target.study.snapshot());
        } catch {
          return send(res, 409, {
            error: 'Study action refused. Check authorization, queue version and decisions.',
          });
        }
      }
      const legacyMatch = /^\/api\/ingestion\/legacy\/([a-z0-9][a-z0-9._-]+)$/.exec(pathname);
      if (legacyMatch) {
        if (!legacyReview)
          throw new RequestError(503, 'Legacy reconciliation ledger is not configured.');
        if (req.method === 'GET')
          return send(res, 200, await legacyReview.preview(legacyMatch[1]!));
        if (req.method === 'POST') {
          const principal = await requirePermission(
            'canonical.reconcile',
            'component',
            legacyMatch[1]!,
          );
          const body = await jsonBody(req);
          if (
            Object.keys(body).some(
              (k) =>
                ![
                  'expected_preview',
                  'expected_version',
                  'operator_label',
                  'rationale',
                  'reviewed_artifact_sha256',
                ].includes(k),
            ) ||
            !['expected_preview', 'expected_version', 'operator_label', 'rationale'].every(
              (k) => typeof body[k] === 'string',
            ) ||
            !Array.isArray(body.reviewed_artifact_sha256) ||
            !body.reviewed_artifact_sha256.every((d) => typeof d === 'string')
          )
            throw new RequestError(400, 'Send only exact current-content reconciliation intent.');
          return send(
            res,
            201,
            await legacyReview.record(legacyMatch[1]!, {
              ...body,
              operator_label: principal.auditLabel,
            } as unknown as Parameters<LegacyReviewService['record']>[1]),
          );
        }
        throw new RequestError(405, 'Method not allowed.');
      }
      const page =
        /^\/api\/ingestion\/jobs\/([^/]+)\/visual-page\/(review|verify)\/(sha256:[a-f0-9]{64})\/([1-9]\d*)$/.exec(
          pathname,
        );
      if (page && req.method === 'GET') {
        const id = page[1]!;
        if (!validId.test(id) || !service.visualEvidencePage)
          throw new RequestError(400, 'Page unavailable');
        await requirePermission(
          page[2] === 'review' ? 'source.review' : 'canonical.verify',
          'job',
          id,
        );
        res.setHeader('Cache-Control', 'no-store');
        try {
          return send(res, 200, await service.visualEvidencePage(id, page[3]!, Number(page[4])));
        } catch {
          throw new RequestError(409, 'Cannot render the exact retained page. Do not confirm it.');
        }
      }
      const visual = /^\/api\/ingestion\/jobs\/([^/]+)\/visual-review$/.exec(pathname);
      if (visual && req.method === 'POST') {
        const id = visual[1]!;
        if (!validId.test(id) || !service.reviewVisual)
          throw new RequestError(400, 'Review unavailable');
        const principal = await requirePermission('source.review', 'job', id);
        return send(
          res,
          200,
          await detailOf(await service.reviewVisual(id, await jsonBody(req), principal.auditLabel)),
        );
      }
      const publicationMatch = /^\/api\/ingestion\/jobs\/([^/]+)\/publication-review$/.exec(
        pathname,
      );
      if (publicationMatch) {
        if (req.method !== 'POST') throw new RequestError(405, 'Method not allowed.');
        const id = publicationMatch[1]!;
        if (!validId.test(id) || !service.reviewPublication)
          throw new RequestError(400, 'Publication review unavailable.');
        const principal = await requirePermission('source.review', 'job', id);
        return send(
          res,
          200,
          await detailOf(
            await service.reviewPublication(id, await jsonBody(req), principal.auditLabel),
          ),
        );
      }
      const consumerDraftMatch = /^\/api\/ingestion\/jobs\/([^/]+)\/prepared-consumer-draft$/.exec(
        pathname,
      );
      if (consumerDraftMatch) {
        if (req.method !== 'POST') throw new RequestError(405, 'Method not allowed.');
        const id = consumerDraftMatch[1]!;
        if (!validId.test(id) || !service.prepareConsumerDraft)
          throw new RequestError(400, 'Engineering draft preparation unavailable.');
        // Interpreting scope is reserved to an authorized source reviewer.
        // The service rechecks the snapshot and derives facts from the job.
        // This route creates no review decision, approval or verification.
        await requirePermission('source.review', 'job', id);
        return send(
          res,
          200,
          await detailOf(await service.prepareConsumerDraft(id, await jsonBody(req))),
        );
      }
      const authoredReviewMatch = /^\/api\/ingestion\/jobs\/([^/]+)\/authored-fact-review$/.exec(
        pathname,
      );
      if (authoredReviewMatch && req.method === 'POST') {
        if (!validId.test(authoredReviewMatch[1]!) || !service.reviewAuthoredFacts)
          throw new RequestError(400, 'Authored fact review unavailable.');
        const principal = await requirePermission('source.review', 'job', authoredReviewMatch[1]!);
        const body = await jsonBody(req);
        return send(
          res,
          200,
          await detailOf(
            await service.reviewAuthoredFacts(authoredReviewMatch[1]!, {
              ...body,
              actor_label: principal.auditLabel,
            }),
          ),
        );
      }
      const admissionMatch =
        /^\/api\/ingestion\/jobs\/([^/]+)\/authored-admission-preview(\/selection)?$/.exec(
          pathname,
        );
      if (admissionMatch && req.method === 'POST') {
        const id = admissionMatch[1]!;
        if (!validId.test(id) || !service.previewAuthoredProductAdmission)
          throw new RequestError(400, 'Authored admission preview unavailable.');
        const input = await jsonBody(req);
        try {
          assertAuthoredAdmissionRequest(input);
        } catch {
          throw new RequestError(400, 'Invalid authored admission selection.');
        }
        const principal = admissionMatch[2]
          ? await requirePermission('product.review', 'job', id)
          : undefined;
        const components = canonicalRoot ? await loadCanonicalCatalog(canonicalRoot) : undefined;
        const preview = await service.previewAuthoredProductAdmission(id, input, { components });
        if (!principal) return send(res, 200, preview);
        // Exact review references belong to the server. This read-only
        // response has no decision, consent, timestamp or promotion command.
        const { reviewPackage: pkg, selection: s } = preview;
        return send(res, 200, {
          assignment: {
            reviewer_id: principal.auditLabel,
            id: s.id,
            review_package: artifactReference('review_package', pkg),
            review_package_snapshot: reviewPackageSnapshot(pkg),
            semantic_snapshot: pkg.semantic_snapshot,
          },
          fields: s.approved_fields,
          role: s.product_role,
          category: s.category,
          topology: s.topology_evidence,
          rows: preview.engineeringScope?.rows ?? [],
          pending: [...preview.pendingFacts, ...preview.pendingRoles],
          checks: preview.unacknowledgedChecks,
          target: preview.target_filename,
          digest: preview.content_digest,
          proposal: preview.preview.proposal,
          issues: preview.preview.issues,
          existing: !!preview.canonicalComparisons?.length,
        });
      }
      if (pathname === '/api/ingestion/accounting') {
        if (req.method !== 'GET')
          return send(res, 405, { error: { message: 'Read-only accounting.' } });
        if (!accounting)
          return send(res, 503, { error: { message: 'Local accounting unavailable.' } });
        res.setHeader('Cache-Control', 'no-store');
        return send(res, 200, await accounting());
      }
      if (pathname === '/api/ingestion/suggestions' && req.method === 'GET') {
        try {
          return send(res, 200, await suggestions());
        } catch (error) {
          logRequest('REQUEST FAILED', context, { status: 503, error: errorDiagnostic(error) });
          return send(res, 503, {
            error: { message: 'Canonical suggestions unavailable. Free entry remains available.' },
          });
        }
      }
      if (pathname === '/api/ingestion/jobs') {
        if (req.method === 'GET')
          return send(res, 200, { jobs: (await service.listJobs()).map(jobSummary) });
        if (req.method === 'POST') {
          if (maintenance) await requirePermission('ingestion.prepare', 'job', 'new');
          const input = await intakeBody(req);
          const job = await service.createJob({
            schema_version: '1.0',
            artifact_kind: 'product_intake',
            id: `intake.${randomUUID()}`,
            ...input,
          });
          return send(res, 201, await detailOf(job));
        }
        throw new RequestError(405, 'Method not allowed.');
      }
      if (pathname === '/api/ingestion/batches') {
        if (!service.listBatches || !service.createBatch)
          throw new Error('Batch service is not configured.');
        if (req.method === 'GET')
          return send(res, 200, { batches: (await service.listBatches()).map(batchSummary) });
        if (req.method === 'POST') {
          if (maintenance) await requirePermission('ingestion.prepare', 'job', 'new');
          const input = await jsonValue(req);
          if (!Array.isArray(input) || input.length === 0)
            throw new RequestError(400, 'Provide a non-empty array of product intakes.');
          if (input.length > MAX_INGESTION_BATCH_SIZE)
            throw new RequestError(
              400,
              `Batch size exceeds the maximum of ${MAX_INGESTION_BATCH_SIZE} products.`,
            );
          const batches = await Promise.all(
            input.map(async (item) => {
              if (!item || typeof item !== 'object' || Array.isArray(item))
                throw new RequestError(400, 'Each batch item must be an intake object.');
              const record = item as Record<string, unknown>;
              const normalized = Object.fromEntries(
                Object.entries(record).map(([key, value]) => [
                  key,
                  typeof value === 'string' ? value.trim() : value,
                ]),
              );
              const issues = validateProductIntake({ id: 'validation', ...normalized });
              if (issues.length) throw new RequestError(400, issues.join('; '));
              return {
                schema_version: '1.0',
                artifact_kind: 'product_intake',
                id: `intake.${randomUUID()}`,
                ...normalized,
              } as ProductIntake;
            }),
          );
          try {
            return send(res, 201, batchDetail(await service.createBatch(batches)));
          } catch (error) {
            if (!(error instanceof BatchCreationPendingError) || !service.getBatch) throw error;
            logRequest(
              'REQUEST FAILED',
              { ...context, batch_id: error.batchId },
              {
                status: 202,
                error: errorDiagnostic(error),
              },
            );
            return send(res, 202, batchDetail(await service.getBatch(error.batchId)));
          }
        }
        throw new RequestError(405, 'Method not allowed.');
      }
      const authoredSourceMatch =
        /^\/api\/ingestion\/jobs\/([^/]+)\/authored-source\/([^/]+)\/([^/]+)$/.exec(pathname);
      if (authoredSourceMatch) {
        if (req.method !== 'GET') throw new RequestError(405, 'Method not allowed.');
        if (!validId.test(authoredSourceMatch[1]!))
          throw new RequestError(400, 'Malformed ingestion job ID.');
        if (!service.authoredSourceBytes)
          throw new RequestError(409, 'Authored source browsing unavailable.');
        const source = await service.authoredSourceBytes(
          authoredSourceMatch[1]!,
          decodeURIComponent(authoredSourceMatch[2]!),
          decodeURIComponent(authoredSourceMatch[3]!),
        );
        // Download only: publisher HTML must never execute in the operator origin.
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-disposition':
            source.media_type === 'application/pdf'
              ? 'attachment; filename="retained-manufacturer-source.pdf"'
              : 'attachment; filename="retained-manufacturer-source.txt"',
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
          'content-length': source.bytes.length,
        });
        res.end(source.bytes);
        return;
      }
      const jobMatch =
        /^\/api\/ingestion\/jobs\/([^/]+)(\/engineering-verification|\/prepare|\/preparation\/reopen|\/review\/(?:approve|reject|defer|resume|semantic-decisions|human-adjudication|human-preview|human-evidence|human-properties)|\/review\/semantic-proposals\/([^/]+)\/(?:targets|preview)|\/recover-admission|\/finalize|\/source-resolution\/(?:candidates|accept|reject|reopen))?$/.exec(
          pathname,
        );
      const batchMatch =
        /^\/api\/ingestion\/batches\/([^/]+)(\/(?:prepare|complete-creation))?$/.exec(pathname);
      if (batchMatch) {
        if (!service.getBatch || !service.prepareBatch)
          throw new Error('Batch service is not configured.');
        if (!validId.test(batchMatch[1]))
          throw new RequestError(400, 'Malformed ingestion batch ID.');
        if (batchMatch[2] === '/prepare' && req.method === 'POST') {
          if (maintenance) await requirePermission('ingestion.prepare', 'job', batchMatch[1]);
          return send(res, 200, batchDetail(await service.prepareBatch(batchMatch[1])));
        }
        if (batchMatch[2] === '/complete-creation' && req.method === 'POST') {
          if (!service.completeBatchCreation)
            throw new Error('Batch creation recovery is not configured.');
          if (maintenance) await requirePermission('ingestion.prepare', 'job', batchMatch[1]);
          return send(res, 200, batchDetail(await service.completeBatchCreation(batchMatch[1])));
        }
        if (!batchMatch[2] && req.method === 'GET')
          return send(res, 200, batchDetail(await service.getBatch(batchMatch[1])));
        throw new RequestError(405, 'Method not allowed.');
      }
      if (!jobMatch) throw new RequestError(404, 'Route not found.');
      if (!validId.test(jobMatch[1])) throw new RequestError(400, 'Malformed ingestion job ID.');
      if (jobMatch[2] === '/engineering-verification') {
        if (!canonicalRoot || !service.engineeringVerificationPreview || !service.verifyEngineering)
          throw new RequestError(409, 'Engineering verification is not configured.');
        if (!['GET', 'POST'].includes(req.method ?? ''))
          throw new RequestError(405, 'Method not allowed.');
        // Intent only: the runtime owns the canonical path, durable promotion and time.
        let intent:
          { expected_snapshot: string; operator_label: string; inspected?: string[] } | undefined;
        if (req.method === 'POST') {
          const principal = await requirePermission('canonical.verify', 'job', jobMatch[1]);
          const body = await jsonBody(req);
          if (
            Object.keys(body).some(
              (k) => !['expected_snapshot', 'operator_label', 'inspected'].includes(k),
            ) ||
            (body.inspected !== undefined &&
              (!Array.isArray(body.inspected) ||
                !body.inspected.every((x) => typeof x === 'string'))) ||
            typeof body.expected_snapshot !== 'string' ||
            !/^sha256:[a-f0-9]{64}$/.test(body.expected_snapshot) ||
            typeof body.operator_label !== 'string' ||
            !body.operator_label.trim()
          )
            throw new RequestError(
              400,
              'Provide only the exact snapshot and operator-supplied label.',
            );
          intent = {
            expected_snapshot: body.expected_snapshot,
            ...(Array.isArray(body.inspected) ? { inspected: body.inspected as string[] } : {}),
            operator_label: principal.auditLabel,
          };
        }
        try {
          return send(
            res,
            200,
            intent
              ? await service.verifyEngineering(
                  jobMatch[1],
                  canonicalRoot,
                  intent.expected_snapshot,
                  intent.operator_label,
                  ...(intent.inspected ? ([intent.inspected] as const) : ([] as const)),
                )
              : await service.engineeringVerificationPreview(jobMatch[1], canonicalRoot),
          );
        } catch (error) {
          throw new RequestError(
            409,
            error instanceof Error ? error.message : 'Engineering verification failed.',
          );
        }
      }
      if (jobMatch[2]?.endsWith('/targets') && req.method === 'POST') {
        if (!service.discoverSemanticTargets)
          throw new Error('Semantic target discovery is not configured.');
        return send(
          res,
          200,
          await service.discoverSemanticTargets(
            jobMatch[1],
            jobMatch[3],
            await semanticTargetDiscoveryBody(req),
          ),
        );
      }
      if (jobMatch[2]?.endsWith('/preview') && req.method === 'POST') {
        if (!service.previewSemanticMapping)
          throw new Error('Semantic mapping preview is not configured.');
        return send(
          res,
          200,
          await service.previewSemanticMapping(
            jobMatch[1],
            jobMatch[3],
            await semanticMapPreviewBody(req),
          ),
        );
      }
      if (jobMatch[2] === '/review/semantic-decisions' && req.method === 'POST') {
        if (!service.recordSemanticDecision)
          throw new Error('Semantic adjudication service is not configured.');
        const principal = await requirePermission('source.review', 'job', jobMatch[1]);
        const request = await semanticDecisionBody(req);
        return send(
          res,
          200,
          await detailOf(
            await service.recordSemanticDecision(jobMatch[1], {
              ...request,
              actor_label: principal.auditLabel,
            }),
          ),
        );
      }
      if (
        ['/review/human-adjudication', '/review/human-preview'].includes(jobMatch[2]) &&
        req.method === 'POST'
      ) {
        const body = await jsonBody(req);
        const validIntent =
          jobMatch[2] === '/review/human-preview'
            ? isHumanPreviewIntent
            : validateHumanAdjudicationIntent;
        if (
          Object.keys(body).some(
            (key) => !['expected_review_snapshot', 'actor_label', 'intent'].includes(key),
          ) ||
          typeof body.expected_review_snapshot !== 'string' ||
          typeof body.actor_label !== 'string' ||
          !validIntent(body.intent)
        )
          throw new RequestError(
            400,
            'Provide a current review snapshot, reviewer label and supported source correction intent.',
          );
        const request = {
          expected_review_snapshot: body.expected_review_snapshot,
          actor_label: body.actor_label,
          intent: body.intent,
        };
        if (jobMatch[2] === '/review/human-preview') {
          if (!service.previewHumanAdjudication)
            throw new RequestError(400, 'Source correction preview is unavailable.');
          return send(res, 200, await service.previewHumanAdjudication(jobMatch[1], request));
        }
        if (!service.recordHumanAdjudication)
          throw new RequestError(400, 'Source correction is unavailable.');
        const principal = await requirePermission('source.review', 'job', jobMatch[1]);
        return send(
          res,
          200,
          await detailOf(
            await service.recordHumanAdjudication(jobMatch[1], {
              ...request,
              actor_label: principal.auditLabel,
            }),
          ),
        );
      }
      if (jobMatch[2] === '/review/human-evidence' && req.method === 'POST') {
        const body = await jsonBody(req);
        if (
          Object.keys(body).some(
            (k) =>
              ![
                'expected_review_snapshot',
                'document_id',
                'offset',
                'query',
                'review_questions_only',
              ].includes(k),
          ) ||
          typeof body.expected_review_snapshot !== 'string' ||
          typeof body.document_id !== 'string' ||
          typeof body.offset !== 'number' ||
          (body.query !== undefined && typeof body.query !== 'string') ||
          (body.review_questions_only !== undefined &&
            typeof body.review_questions_only !== 'boolean')
        )
          throw new RequestError(400, 'Choose a retained document and evidence page.');
        if (!service.humanEvidence)
          throw new RequestError(400, 'Retained source browsing is unavailable.');
        return send(
          res,
          200,
          await service.humanEvidence(jobMatch[1], {
            expected_review_snapshot: body.expected_review_snapshot,
            document_id: body.document_id,
            offset: body.offset,
            ...(typeof body.query === 'string' ? { query: body.query } : {}),
            ...(typeof body.review_questions_only === 'boolean'
              ? { review_questions_only: body.review_questions_only }
              : {}),
          }),
        );
      }
      if (jobMatch[2] === '/review/human-properties' && req.method === 'POST') {
        const body = await jsonBody(req);
        if (
          Object.keys(body).some(
            (k) =>
              ![
                'expected_review_snapshot',
                'actor_label',
                'intent',
                'statement_index',
                'representation',
              ].includes(k),
          ) ||
          typeof body.expected_review_snapshot !== 'string' ||
          typeof body.actor_label !== 'string' ||
          !Number.isSafeInteger(body.statement_index) ||
          (body.statement_index as number) < 0 ||
          !isHumanPreviewIntent(body.intent) ||
          (body.representation !== undefined &&
            !isHumanDiscoveryRepresentation(body.representation))
        )
          throw new RequestError(
            400,
            'Provide a current source correction and selected source statement.',
          );
        if (!service.humanProperties)
          throw new RequestError(400, 'Source correction property discovery is unavailable.');
        return send(
          res,
          200,
          await service.humanProperties(jobMatch[1], {
            expected_review_snapshot: body.expected_review_snapshot,
            actor_label: body.actor_label,
            intent: body.intent,
            statement_index: body.statement_index as number,
            ...(body.representation !== undefined
              ? {
                  representation: body.representation as NonNullable<
                    Parameters<IngestionJobService['humanProperties']>[1]['representation']
                  >,
                }
              : {}),
          }),
        );
      }
      if (jobMatch[2] === '/review/resume' && req.method === 'POST') {
        const principal = await requirePermission('product.review', 'job', jobMatch[1]);
        const body = await jsonBody(req);
        if (
          Object.keys(body).some(
            (key) => !['expected_lifecycle_snapshot', 'actor_label'].includes(key),
          ) ||
          typeof body.expected_lifecycle_snapshot !== 'string' ||
          typeof body.actor_label !== 'string'
        )
          throw new RequestError(400, 'Provide the lifecycle snapshot and operator label only.');
        if (!service.resumeDeferredReview)
          throw new Error('Deferred review resume is not configured.');
        return send(
          res,
          200,
          await detailOf(
            await service.resumeDeferredReview(jobMatch[1], {
              expected_lifecycle_snapshot: body.expected_lifecycle_snapshot,
              actor_label: principal.auditLabel,
            }),
          ),
        );
      }
      if (jobMatch[2]?.startsWith('/review/') && req.method === 'POST') {
        const principal = await requirePermission('product.review', 'job', jobMatch[1]);
        const input = await jsonBody(req);
        const action = jobMatch[2].split('/').at(-1);
        const decision =
          action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'deferred';
        if ('authored_admission' in input) {
          if (
            decision !== 'approved' ||
            !service.submitApproval ||
            !canonicalRoot ||
            Object.keys(input).some((key) => key !== 'authored_admission' && key !== 'approval')
          )
            throw new RequestError(
              400,
              'Provide the exact authored selection and separate product approval.',
            );
          const selection = input.authored_admission;
          try {
            assertAuthoredAdmissionRequest(selection);
          } catch {
            throw new RequestError(400, 'Invalid authored admission selection.');
          }
          const approval = input.approval as unknown as ProductionApproval;
          if (approval?.reviewer_id !== principal.auditLabel)
            throw new RequestError(
              403,
              'Authored approval does not identify the authenticated reviewer.',
            );
          const components = await loadCanonicalCatalog(canonicalRoot);
          return send(
            res,
            200,
            await detailOf(
              await service.submitApproval(jobMatch[1]!, approval, undefined, selection, {
                components,
              }),
            ),
          );
        }
        const approval = constructApproval(await service.getJob(jobMatch[1]), decision, input);
        if (!service.submitApproval) throw new Error('Approval service is not configured.');
        return send(
          res,
          200,
          await detailOf(
            await service.submitApproval(
              jobMatch[1],
              { ...approval, reviewer_id: principal.auditLabel },
              decision === 'deferred' && typeof input.expected_lifecycle_snapshot === 'string'
                ? {
                    expected_lifecycle_snapshot: input.expected_lifecycle_snapshot,
                    reason: DEFER_REASONS.find((reason) => reason === input.defer_reason),
                  }
                : undefined,
            ),
          ),
        );
      }
      if (jobMatch[2] === '/recover-admission' && req.method === 'POST') {
        await requirePermission('canonical.admit', 'job', jobMatch[1]);
        if (!canonicalRoot || !service.recoverAdmission)
          throw new RequestError(409, 'Recovery is not configured');
        if (Object.keys(await jsonBody(req)).length)
          throw new RequestError(400, 'Recovery accepts no replacement inputs');
        return send(
          res,
          200,
          await detailOf(await service.recoverAdmission(jobMatch[1], canonicalRoot)),
        );
      }
      if (jobMatch[2] === '/finalize' && req.method === 'POST') {
        await requirePermission('canonical.admit', 'job', jobMatch[1]);
        const input = await jsonBody(req);
        if (Object.keys(input).length !== 1 || input.write !== true)
          throw new RequestError(
            400,
            'Provide only write:true to explicitly authorize the create-only canonical write.',
          );
        if (!canonicalRoot || !service.finalizeJob)
          throw new Error('Canonical finalization is not configured.');
        const job = await service.getJob(jobMatch[1]!);
        const components = job.authored_admission
          ? await loadCanonicalCatalog(canonicalRoot)
          : undefined;
        return send(
          res,
          200,
          await detailOf(
            await service.finalizeJob(
              jobMatch[1],
              {
                destinationRoot: canonicalRoot,
                write: true,
                overwrite: false,
                ...(components ? { catalogComponents: components } : {}),
              },
              components ? { components } : undefined,
            ),
          ),
        );
      }
      if (jobMatch[2]?.startsWith('/source-resolution/') && req.method === 'POST') {
        const body = await jsonBody(req);
        const action = jobMatch[2].split('/').at(-1);
        if (action !== 'candidates') await requirePermission('source.review', 'job', jobMatch[1]);
        else if (maintenance) await requirePermission('ingestion.prepare', 'job', jobMatch[1]);
        if (action === 'reopen') {
          if (Object.keys(body).length)
            throw new RequestError(400, 'Source-selection recovery accepts no request fields.');
          if (!service.reopenSourceSelection)
            throw new Error('Source-selection recovery is not configured.');
          return send(res, 200, await detailOf(await service.reopenSourceSelection(jobMatch[1])));
        }
        const field = action === 'candidates' ? 'official_product_uri' : 'attempt_id';
        if (
          Object.keys(body).length !== 1 ||
          typeof body[field] !== 'string' ||
          !body[field].trim()
        )
          throw new RequestError(400, `Provide only a nonempty ${field}.`);
        if (!service.submitSourceResolutionCandidate || !service.decideSourceResolution)
          throw new Error('Source resolution service is not configured.');
        const job =
          action === 'candidates'
            ? await service.submitSourceResolutionCandidate(jobMatch[1], body[field])
            : await service.decideSourceResolution(
                jobMatch[1],
                body[field],
                action === 'accept' ? 'accepted' : 'rejected',
              );
        return send(res, 200, await detailOf(job));
      }
      if (jobMatch[2] === '/preparation/reopen' && req.method === 'POST') {
        await requirePermission('product.review', 'job', jobMatch[1]);
        const body = await jsonBody(req);
        if (
          Object.keys(body).some(
            (key) => !['expected_review_snapshot', 'expected_lifecycle_snapshot'].includes(key),
          ) ||
          typeof body.expected_review_snapshot !== 'string' ||
          !/^sha256:[a-f0-9]{64}$/.test(body.expected_review_snapshot) ||
          (body.expected_lifecycle_snapshot !== undefined &&
            typeof body.expected_lifecycle_snapshot !== 'string')
        )
          throw new RequestError(400, 'Provide only the expected_review_snapshot SHA-256.');
        if (!service.reopenPreparation) throw new Error('Preparation recovery is not configured.');
        return send(
          res,
          200,
          await detailOf(
            await service.reopenPreparation(
              jobMatch[1],
              body.expected_review_snapshot,
              typeof body.expected_lifecycle_snapshot === 'string'
                ? body.expected_lifecycle_snapshot
                : undefined,
            ),
          ),
        );
      }
      if (jobMatch[2] === '/prepare' && req.method === 'POST') {
        if (maintenance) await requirePermission('ingestion.prepare', 'job', jobMatch[1]);
        prepareStarted = performance.now();
        logRequest('PREPARE REQUEST START', context);
        const job = await service.prepareJob(jobMatch[1]);
        send(res, 200, await detailOf(job));
        logRequest('PREPARE REQUEST COMPLETE', context, {
          state: job.state,
          elapsed_ms: Math.round(performance.now() - prepareStarted),
        });
        return;
      }
      if (!jobMatch[2] && req.method === 'GET') {
        const job = await service.getJob(jobMatch[1]);
        const detail = await detailOf(job);
        const bridge =
          job.preparation?.status === 'review_ready' ? job.preparation.bridge : undefined;
        if (!canonicalRoot || !detail.product_review || !bridge?.candidate)
          return send(res, 200, detail);
        const candidate = bridge.candidate;
        let comparison;
        try {
          const components = await loadCanonicalCatalog(canonicalRoot);
          comparison = components.flatMap((raw) => {
            if (
              typeof raw.manufacturer !== 'string' ||
              raw.manufacturer.trim().toLowerCase() !==
                candidate.identity.manufacturer?.trim().toLowerCase()
            )
              return [];
            const parsed = validateComponentLibraryRecord(raw);
            if (!parsed.ok) throw Error('Canonical comparison encountered an invalid component.');
            const result = compareProductionCandidateToCanonical(
              candidate,
              parsed.value,
              bridge.facts,
              bridge.sources,
            );
            return result.identity_matches ? [result] : [];
          });
        } catch {
          // The live corpus can be unavailable while completing source review.
          // Its availability does not alter the bound review package or decision.
          return send(res, 200, {
            ...detail,
            product_review: { ...detail.product_review, canonical_comparison_unavailable: true },
          });
        }
        return send(res, 200, {
          ...detail,
          product_review: { ...detail.product_review, canonical_comparisons: comparison },
        });
      }
      throw new RequestError(405, 'Method not allowed.');
    })().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : '';
      const status =
        error instanceof LegacyReviewConflict
          ? 409
          : error instanceof RequestError
            ? error.status
            : error instanceof SourceResolutionError ||
                error instanceof PreparationRecoveryError ||
                error instanceof ProductReviewLifecycleError ||
                error instanceof ProductReviewError ||
                error instanceof SemanticDecisionError ||
                error instanceof SemanticReviewIncompleteError ||
                error instanceof AuthoredAdmissionError ||
                error instanceof JobStoreConflictError
              ? error.status
              : message.startsWith('Invalid product intake:') ||
                  message.startsWith('Invalid product intake in batch:') ||
                  message.startsWith('Batch input must be an array of product intakes.') ||
                  message.startsWith('Batch must contain at least one product intake.') ||
                  message.startsWith('Batch size exceeds the maximum of ')
                ? 400
                : message.startsWith('Unknown ingestion job ID:') ||
                    message.startsWith('Unknown ingestion batch ID:')
                  ? 404
                  : message.startsWith('Cannot prepare job in state ') ||
                      message.startsWith('Cannot prepare batch in state ') ||
                      message.startsWith('Cannot approve job in state ') ||
                      message.startsWith('Cannot finalize job in state ') ||
                      message === 'Production approval does not match the exact review package.' ||
                      message.includes('already has an operation in progress.')
                    ? 409
                    : 500;
      if (prepareStarted !== undefined) {
        logRequest('PREPARE REQUEST FAILED', context, {
          status,
          elapsed_ms: Math.round(performance.now() - prepareStarted),
          error: status === 500 ? errorDiagnostic(error) : { name: 'RequestError', message },
        });
      } else if (status === 500) {
        logRequest('REQUEST FAILED', context, { status, error: errorDiagnostic(error) });
      }
      send(res, status, {
        error: {
          message:
            error instanceof InvalidIngestionJobRecord
              ? 'The stored ingestion job failed validation. Inspect local service diagnostics.'
              : status === 500
                ? 'The ingestion service could not complete the request.'
                : message,
          ...(error instanceof InvalidIngestionJobRecord
            ? { code: 'invalid_ingestion_job_record' }
            : {}),
          ...(error instanceof SemanticReviewIncompleteError
            ? { proposal_ids: error.proposal_ids }
            : {}),
        },
      });
    });
  });
}
