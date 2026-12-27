import { reconcileDocuments } from './document-reconciliation.js';
import { evidenceContract } from './interpretation-contract.js';
import { reconcileEvidencePacket } from './reconcile-evidence-packet.js';
import { productInterfaceScopes } from './product-interface-scope.js';
import { publicationEnvelope } from './publication-envelope.js';
import { nominatedPassage, nominatedRowKey } from './nominated-passage.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import type { PreparedConsumerGroup } from './prepared-consumer-review.js';
import { artifactDigest, deterministicSerialize } from './production-contracts.js';
import type { compileEngineeringEvidence } from './production-engineering-ratings.js';
import {
  preparedPublicationEvidence,
  resolvePublications,
  PUBLICATION_AUTHORITY,
} from './publication-resolution.js';

// This deterministic ingestion package never transports or spends. Optional
// providers belong to the isolated runtime behind independent reservations.
export const interpretationLimits = Object.freeze({
  default_enabled: false,
  network: false,
  attempts: 0,
  retries: 0,
  spend: 0,
});
export interface LocalInterpretation {
  /** Local overlay added only after authorization by the source reviewer. */
  visual_reviews?: readonly import('./visual-evidence.js').VisualEvent[];
  kind: 'local-replay.v1' | 'local-replay.v2' | 'document-replay.v1';
  capture: string;
  locators: readonly string[];
  response: string;
}
export interface InterpretationRequest {
  version: 'source-excerpt.v1';
  model: string;
  part: string | null;
  edition: string | null;
  publication: string;
  excerpts: { locator: string; text: string }[];
}
export interface InterpretationResponse {
  version: 'interpretation.v1';
  request_digest: string;
  suggestions: Array<
    Pick<
      PreparedConsumerGroup['ratings'][number],
      'quantity' | 'value' | 'unit' | 'mode' | 'basis' | 'direction' | 'domain' | 'conditions'
    > & {
      model: string;
      citations: string[];
    }
  >;
}
type Rating = ReturnType<typeof compileEngineeringEvidence>['ratings'][number];
// The small diagnostic budget bounds a local, human-inspectable packet.
// It is not a token estimate, export license, monetary limit or transport API.
const limits = { lines: 64, characters: 8192, response: 32768, assertions: 16 };
export function prepareInterpretationRequest(
  p: ProductionIngestWorkflowResult,
  capture: string,
  locators: readonly string[],
) {
  if (
    p.status !== 'review_ready' ||
    p.preparation_revision !== PUBLICATION_AUTHORITY ||
    !locators.length ||
    locators.length > limits.lines ||
    new Set(locators).size !== locators.length
  )
    throw Error('Unavailable excerpt');
  const publications = preparedPublicationEvidence(p).filter((a) => a.capture_digest === capture);
  const pub = publications[0];
  if (
    !pub ||
    publications.length !== 1 ||
    !pub.content_digest ||
    pub.model !== p.intake.product_model
  )
    throw Error('Unbound model or publication');
  const doc = p.document_extractions.find(
    (d) => d.source_capture.digest === capture && artifactDigest(d) === pub.extraction_digest,
  );
  if (!doc) throw Error('Missing exact capture');
  const excerpts = locators.map((locator) => {
    const blocks = doc.blocks.filter((b) => b.locator.path === locator);
    const line = blocks[0]?.content;
    if (
      !line ||
      blocks.length !== 1 ||
      !['text_block', 'heading', 'paragraph', 'list_item'].includes(blocks[0]!.kind)
    )
      throw Error('Missing or ambiguous text locator');
    return { locator, text: line };
  });
  if (excerpts.reduce((n, t) => n + t.text.length, 0) > limits.characters)
    throw Error('Excerpt too large');
  // Do not serialize an intake, a preparation or a prior result. Only the
  // whitelisted identity and literal text can cross this local interface.
  const input: InterpretationRequest = {
    version: 'source-excerpt.v1',
    model: pub.model,
    part: p.intake.manufacturer_part_number ?? null,
    edition: pub.edition ?? null,
    publication: pub.content_digest,
    excerpts,
  };
  return { input, digest: artifactDigest({ input, capture, extraction: pub.extraction_digest }) };
}
const closed = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
type Pending = ReturnType<
  typeof import('./product-evidence.js').evidenceIndex
>['pending_meanings'][number];

// A nomination may surface an unindexed assertion. Reconstruct it from the
// document, including neighbouring columns, rather than displaying response
// text or claiming a shared table cell belongs to one particular variant.
function starterQuestion(
  p: ProductionIngestWorkflowResult,
  input: InterpretationRequest,
  capture: string,
  anchor: Rating,
  citations: string[],
  assertion: Record<string, unknown>,
): Pending | undefined {
  const doc = p.document_extractions.find((d) => d.source_capture.digest === capture);
  if (
    !doc ||
    !input.edition ||
    !input.part ||
    !citations.length ||
    new Set(citations).size !== citations.length
  )
    return;
  const page = /^\/pdf\/page\/\d+\/text\//.exec(citations[0]!)?.[0];
  if (!page) return;
  const lines = doc.blocks.flatMap((b) =>
    b.kind === 'text_block' && b.locator.path?.startsWith(page) && b.content
      ? [{ text: b.content, locator: b.locator.path }]
      : [],
  );
  const column = lines.findIndex((b) => b.text.trim() === input.part);
  const title = lines.findIndex((b) => /^supported battery type\s*:?$/i.test(b.text.trim()));
  const label = lines[title],
    value = lines[title + 1];
  const token =
    value &&
    /^starter battery\s*:\s*([a-z][a-z0-9-]*)$/i.exec(value.text.trim())?.[1]?.toLowerCase();
  if (
    !token ||
    !value ||
    !label ||
    column < 0 ||
    title <= column ||
    !/^auxiliary battery\s*:/i.test(lines[title + 2]?.text.trim() ?? '') ||
    lines.filter((b) => /^starter battery\s*:/i.test(b.text.trim())).length !== 1
  )
    return;
  const row = lines.slice(column, title + 3);
  const required = [lines[column]!, label, value, lines[title + 2]!];
  if (
    !required.every((e) => citations.includes(e.locator)) ||
    citations.some(
      (l) => !row.some((e) => e.locator === l) || !input.excerpts.some((e) => e.locator === l),
    ) ||
    deterministicSerialize(assertion) !==
      deterministicSerialize({
        quantity: 'starter_battery_type',
        value: token,
        unit: 'text',
        basis: 'descriptive',
        direction: 'input',
        domain: 'dc',
        mode: 'charging',
        conditions: [],
      })
  )
    return;
  const id = 'held.' + artifactDigest({ capture, model: input.model, row, assertion }).slice(7, 31);
  return {
    id,
    fact: id,
    capture,
    model: input.model,
    label: 'Listed starter battery type',
    literal: value.text,
    qualifiers: {
      direction: 'input',
      electrical_domain: 'dc',
      source_conditions: [input.edition, 'Publication anchor ' + anchor.id],
    },
    target: 'controller.starter_battery_type',
    value: token,
    unit: 'text',
    rule: 'local-replay.v1',
    projected: false,
    question:
      'Does this starter row apply to ' +
      input.model +
      ' on the charger input, across the indicated model columns? Keep the auxiliary list separate.',
    reason:
      'Unconfirmed local suggestion. Column ownership needs independent review before charger.starter_chemistry.',
    evidence: row.map((e) => ({
      ...e,
      role: e === label ? 'label' : e === value ? 'value' : 'qualifier',
    })),
  };
}

// Two independently located passages can warrant a question even when
// neither the ordinary parser nor a reviewer has settled their relation.
// Build the question from the original publication. The provider cannot
// supply question text, a normalized rating or authority to project one.
function relationshipQuestion(
  p: ProductionIngestWorkflowResult,
  input: InterpretationRequest,
  capture: string,
  citations: string[],
  assertion: Record<string, unknown>,
): Pending | undefined {
  const relation = assertion.value;
  if (
    !['conflict', 'restriction', 'scope'].includes(String(relation)) ||
    typeof relation !== 'string' ||
    deterministicSerialize(assertion) !==
      deterministicSerialize({
        quantity: 'source_relationship',
        value: relation,
        unit: 'text',
        mode: 'all',
        direction: 'none',
        domain: 'none',
        basis: 'descriptive',
        conditions: [],
      }) ||
    !input.edition ||
    p.status !== 'review_ready' ||
    new Set(citations).size !== citations.length ||
    artifactDigest(resolvePublications(p)) !== artifactDigest(preparedPublicationEvidence(p))
  )
    return;
  const pub = preparedPublicationEvidence(p).find((e) => e.capture_digest === capture);
  if (
    pub?.review_evidence?.eligibility !== 'supported' ||
    pub.publication_authority?.edition !== 'supported'
  )
    return;
  const doc = p.document_extractions.find(
    (d) => d.source_capture.digest === capture && artifactDigest(d) === pub.extraction_digest,
  );
  if (!doc) return;
  const cited = citations.map((l) => input.excerpts.find((e) => e.locator === l));
  const [a, b, ...identity] = cited;
  if (
    !a ||
    !b ||
    a.text === b.text ||
    !/\d/.test(a.text) ||
    !/[a-z]/i.test(b.text) ||
    a.locator.slice(0, a.locator.lastIndexOf('/')) !==
      b.locator.slice(0, b.locator.lastIndexOf('/'))
  )
    return;
  const role = productInterfaceScopes(p).find(
    (s) =>
      s.capture_digest === capture &&
      s.document_digest === pub.extraction_digest &&
      !s.family_review &&
      s.identity_evidence.some((e) =>
        identity.some((i) => i && e.locator === i.locator && i.text === e.text),
      ),
  );
  if (
    !role ||
    [a, b].some((e) =>
      /^(?:document (?:revision|edition)|model|order code|part number|sku)\s*:/i.test(e.text),
    )
  )
    return;
  const labels = doc.blocks.filter((t) => t.kind === 'heading' || t.kind === 'paragraph');
  const names = labels.filter((t) => /^(?:product\s+)?model\s*:/i.test(t.content?.trim() ?? ''));
  const codes = labels.filter((t) =>
    /^(?:order code|part number|sku)\s*:/i.test(t.content?.trim() ?? ''),
  );
  const exact = (blocks: typeof labels, v: string) =>
    blocks.length === 1 &&
    blocks[0]!.content?.replace(/^[^:]+:/, '').trim() === v &&
    identity.some((i) => i?.locator === blocks[0]!.locator.path);
  if (
    !exact(names, input.model) ||
    (input.part && !exact(codes, input.part)) ||
    identity.length !== (input.part ? 2 : 1)
  )
    return;
  const indices = [a, b]
    .map((e) =>
      doc.blocks.findIndex(
        (t) => t.locator.path === e.locator && ['paragraph', 'list_item'].includes(t.kind),
      ),
    )
    .sort((x, y) => x - y);
  const start = indices[0]!,
    end = indices[1]!;
  if (
    start <= doc.blocks.indexOf(names[0]!) ||
    doc.blocks.slice(start, end).some((t) => t.kind === 'heading')
  )
    return;
  const id =
    'held.' +
    artifactDigest({
      capture,
      model: input.model,
      pair: [a, b].sort((x, y) => (x.locator < y.locator ? -1 : 1)),
    }).slice(7, 31);
  return {
    id,
    fact: id,
    capture,
    model: input.model,
    label: 'Possible ' + relation,
    literal: a.text,
    qualifiers: { source_conditions: [input.edition, b.text] },
    target: 'source_relationship',
    value: a.text,
    unit: 'text',
    rule: 'local-replay.v1',
    projected: false,
    question:
      'For ' +
      input.model +
      ', does “' +
      b.text +
      '” qualify or contradict “' +
      a.text +
      '”? Establish applicability and the operating point before use.',
    reason: 'Unconfirmed source relationship. No engineering value is inferred.',
    evidence: [a, b, ...identity.flatMap((i) => (i ? [i] : []))].map((e) => ({
      ...e,
      role: e === a ? 'value' : 'qualifier',
    })),
  };
}

export function interpretationWitness(
  p: ProductionIngestWorkflowResult,
  input: InterpretationRequest,
  capture: string,
) {
  const publication = preparedPublicationEvidence(p).find((x) => x.capture_digest === capture);
  const doc =
    p.status === 'review_ready' &&
    p.document_extractions.find((d) => d.source_capture.digest === capture);
  // Exact identity and publication binding may exist even when none of
  // this document's ordinary qualifiers supplied an engineering rating.
  const witnesses =
    p.status === 'review_ready' &&
    doc &&
    publication &&
    artifactDigest(resolvePublications(p)) === artifactDigest(preparedPublicationEvidence(p))
      ? p.qualified_facts.filter((f) => {
          const identity = f.metadata.applicability;
          return (
            !f.human_source &&
            f.source_capture.digest === capture &&
            f.document_extraction?.digest === publication.extraction_digest &&
            f.source_acquisition?.digest === publication.acquisition_digest &&
            (identity.kind === 'exact_product'
              ? identity.value === input.model
              : !!input.part &&
                ['exact_mpn_or_sku', 'exact_sku'].includes(identity.kind) &&
                identity.value === input.part) &&
            p.qualifications.some((q) =>
              q.facts.some((row) => row.id === f.id && artifactDigest(row) === artifactDigest(f)),
            )
          );
        })
      : [];
  const anchor =
    p.status === 'review_ready'
      ? witnesses.flatMap((f) => {
          const binding = publicationEnvelope(p, f);
          return binding &&
            binding.source.content_digest === input.publication &&
            binding.source.document_revision === input.edition
            ? [{ ...binding, id: f.id }]
            : [];
        })[0]
      : undefined;
  return { doc, publication, witnesses, anchor };
}

export function prepareInterpretationContract(
  p: ProductionIngestWorkflowResult,
  capture: string,
  locators: readonly string[],
) {
  const { input, digest } = prepareInterpretationRequest(p, capture, locators);
  return evidenceContract(input, digest);
}
type DocumentReport = ReturnType<typeof reconcileDocuments>;
export function reconcileInterpretation(
  ...args: Parameters<typeof reconcilePacket>
): ReturnType<typeof reconcilePacket> &
  Partial<Pick<DocumentReport, 'coverage' | 'withheld' | 'visuals'>> {
  return reconcilePacket(...args);
}
function reconcilePacket(
  p: ProductionIngestWorkflowResult,
  source: Rating[],
  replay: LocalInterpretation,
) {
  const accepted: string[] = [];
  const derived = new Map<string, Rating>();
  const additional: Rating[] = [];
  const rejected: { index: number; reason: string }[] = [];
  try {
    if (replay.kind === 'document-replay.v1') {
      if (
        !closed(replay, [
          'kind',
          'capture',
          'locators',
          'response',
          ...(replay.visual_reviews ? ['visual_reviews'] : []),
        ]) ||
        typeof replay.response !== 'string'
      )
        throw Error('Invalid document replay');
      return reconcileDocuments(p, source, replay);
    }
    if (
      !closed(replay, ['kind', 'capture', 'locators', 'response']) ||
      !['local-replay.v1', 'local-replay.v2'].includes(replay.kind) ||
      typeof replay.response !== 'string' ||
      replay.response.length > limits.response
    )
      throw Error();
    const { input, digest } = prepareInterpretationRequest(p, replay.capture, replay.locators);
    // Reprocessing old replies is explicit. Stored v1 packets always
    // follow the historical path, including their original rejection.
    if (replay.kind === 'local-replay.v2')
      return reconcileEvidencePacket(
        source,
        replay,
        input,
        digest,
        interpretationWitness(p, input, replay.capture),
        limits.assertions,
      );
    const body: unknown = JSON.parse(replay.response);
    // Compact JSON is part of this replay contract. Reject duplicate keys
    // (silently collapsed by JSON.parse) and lossy numeric encodings.
    if (JSON.stringify(body) !== replay.response) throw Error();
    if (
      !closed(body, ['version', 'request_digest', 'suggestions']) ||
      body.version !== 'interpretation.v1' ||
      body.request_digest !== digest ||
      !Array.isArray(body.suggestions) ||
      body.suggestions.length > limits.assertions
    )
      throw Error();
    const excerpts = new Map(input.excerpts.map((e) => [e.locator, e.text]));
    const pending = new Map<string, { row: Pending; indexes: number[] }>();
    const leads: Pending[] = [];
    const proposals = new Map<string, number[]>();
    const firstByRow = new Map<string, string>();
    for (const [index, raw] of body.suggestions.entries()) {
      const reject = (reason: string) => rejected.push({ index, reason });
      if (
        !closed(raw, [
          'model',
          'quantity',
          'value',
          'unit',
          'mode',
          'basis',
          'direction',
          'domain',
          'conditions',
          'citations',
        ]) ||
        !Array.isArray(raw.citations) ||
        !Array.isArray(raw.conditions)
      ) {
        reject('invalid_shape');
        continue;
      }
      if (raw.model !== input.model) {
        reject('foreign_model');
        continue;
      }
      const { model: _, citations, ...assertion } = raw;
      const scoped = source.filter(
        (r) =>
          r.source.model === input.model &&
          r.source.document_revision === input.edition &&
          r.source.content_digest === input.publication &&
          r.source.id ===
            'rating-source.' + artifactDigest({ capture: replay.capture }).slice(7, 31) &&
          !r.instruction_conflict,
      );
      if (raw.quantity === 'starter_battery_type' || raw.quantity === 'source_relationship') {
        const anchor = scoped.find((r) =>
          ['restricted_charge_plate', 'charger_voltage'].includes(r.meaning.review ?? ''),
        );
        const row =
          raw.quantity === 'source_relationship'
            ? relationshipQuestion(p, input, replay.capture, citations, assertion)
            : anchor && starterQuestion(p, input, replay.capture, anchor, citations, assertion);
        if (!row) {
          reject('unproved_source_or_scope');
          continue;
        }
        const entry = pending.get(row.id) ?? { row, indexes: [] };
        entry.indexes.push(index);
        pending.set(row.id, entry);
        continue;
      }
      const available = scoped.filter((r) => r.meaning.quantity === raw.quantity);
      if (
        !available.length &&
        (raw.quantity === 'ambient_temperature_range' ||
          raw.quantity === 'discharge_temperature_range')
      ) {
        // Versioned evidence witnesses supply the publication and printed
        // identity only. No matching rating, normalized value or response
        // locator can stand in for proof of this independent assertion.
        const { doc, publication, witnesses, anchor } = interpretationWitness(
          p,
          input,
          replay.capture,
        );
        const passage =
          doc &&
          doc.status === 'extracted' &&
          anchor &&
          publication?.review_evidence?.eligibility === 'supported' &&
          !publication.publication_authority?.technical_restrictions.some((w) => {
            const text = [w.text, w.continuation?.text].join(' ');
            return (
              /°|℃|\b(?:temp(?:erature)?|ambient|thermal|heating|cooling|derat\w*)\b/i.test(text) ||
              (raw.quantity === 'discharge_temperature_range' &&
                /\bdischarg(?:e|ing)\b/i.test(text))
            );
          }) &&
          !source.some(
            (r) => r.source.id === anchor.source.id && r.meaning.quantity === raw.quantity,
          ) &&
          citations.every((c) => excerpts.has(c)) &&
          nominatedPassage(
            doc.blocks,
            input.model,
            input.part,
            citations,
            anchor.source.identity_locator,
            witnesses.flatMap((f) => f.evidence ?? []),
          );
        if (!passage || !anchor) {
          reject('unproved_passage_scope_or_competing_restriction');
          continue;
        }
        const { target: _target, ...literalMeaning } = passage.meaning;
        if (deterministicSerialize(literalMeaning) !== deterministicSerialize(assertion)) {
          reject('unproved_value_or_conditions');
          continue;
        }
        const key = artifactDigest({
          contract: 'nominated-passage.v1',
          capture: replay.capture,
          model: input.model,
          passage,
        }).slice(7, 31);
        const id = 'nominated.' + key;
        derived.set(id, {
          id,
          anchor_id: anchor.id,
          proposal_id: 'nominated-proposal.' + key,
          source: anchor.source,
          declared_publisher: anchor.declared_publisher,
          proof: { ...anchor.proof, locator: passage.locator },
          meaning: passage.meaning,
          literal: passage.literal,
          evidence: passage.evidence,
          question: passage.question,
        });
        // Reject every occurrence of a duplicated row. Never choose
        // whichever citation set was nominated first or grant partial credit.
        const row = nominatedRowKey(replay.capture, input.model, passage);
        const first = firstByRow.get(row) ?? id;
        firstByRow.set(row, first);
        const indexes = proposals.get(first) ?? [];
        indexes.push(index);
        proposals.set(first, indexes);
        continue;
      }
      if (!available.length) {
        reject('no_supported_consumer_or_conflict');
        continue;
      }
      // Semantic equality here is local to the structured proposal. The retained
      // source, response, job, approval and verification identities stay exact.
      const matches = available.filter((row) => {
        const { quantity, value, unit, mode, basis, direction, domain, conditions } = row.meaning;
        return (
          deterministicSerialize({
            quantity,
            value,
            unit,
            mode,
            basis,
            direction,
            domain,
            conditions,
          }) === deterministicSerialize(assertion)
        );
      });
      const match = matches[0];
      if (matches.length !== 1 || !match) {
        reject('unproved_value_or_conditions');
        continue;
      }
      const required = match.evidence.filter((e) =>
        ['value', 'label', 'applicability', 'qualifier'].includes(e.role),
      );
      const locs = new Set(citations);
      if (
        !required.length ||
        !required.some((e) => e.role === 'value') ||
        locs.size !== citations.length ||
        citations.some((l) => !excerpts.has(l) || !required.some((e) => e.locator?.path === l)) ||
        required.some(
          (e) =>
            !e.locator?.path ||
            !locs.has(e.locator.path) ||
            excerpts.get(e.locator.path) !== e.text,
        )
      ) {
        reject('incomplete_or_changed_passage');
        continue;
      }
      const entries = proposals.get(match.id) ?? [];
      entries.push(index);
      proposals.set(match.id, entries);
    }
    for (const { row, indexes } of pending.values()) {
      if (indexes.length === 1) leads.push(row);
      else for (const index of indexes) rejected.push({ index, reason: 'duplicate_nomination' });
    }
    for (const [id, indexes] of proposals) {
      if (indexes.length !== 1)
        for (const index of indexes) rejected.push({ index, reason: 'duplicate_nomination' });
      else {
        accepted.push(id);
        const row = derived.get(id);
        if (row) additional.push(row);
      }
    }
    return {
      additional,
      request_digest: digest,
      response_digest: artifactDigest(replay.response),
      leads,
      accepted,
      rejected,
      diagnostics: undefined,
    };
  } catch {
    // Malformed or stale packets cannot suppress unrelated ordinary offers.
    return {
      diagnostics: undefined,
      additional: [] as Rating[],
      leads: [] as Pending[],
      accepted: [] as string[],
      rejected: [{ index: -1, reason: 'invalid_or_stale_packet' }],
    };
  }
}
