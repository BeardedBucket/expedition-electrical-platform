import { join } from 'node:path';
import { validateComponentLibraryRecord } from '@expedition/engineering-core';
import {
  canonicalEngineeringContent,
  canonicalEngineeringDigest,
  canonicalLineageDigest,
} from '@expedition/engineering-core/canonical-verification';
import { artifactDigest, type SourceCaptureArtifact } from './production-contracts.js';
import { extractDocumentFromRetainedCapture } from './document-extraction.js';
import type { SnapshotStore } from './source-capture.js';
import { convertUnit, resolveUnit } from './units.js';
import {
  physicalVerificationDirectory,
  readExactVerificationFile,
  verificationFileDigest,
} from './legacy-verification-files.js';

interface Citation {
  capture_id: string;
  block_id: string;
  /** Digest of the complete block, including its locator and table/footnote context. */
  block_digest: string;
}

interface ReviewedCapture {
  artifact: SourceCaptureArtifact;
  manufacturer: string;
  model: string;
  order_code: string | null;
  publication_revision: string | null;
  publication_date: string | null;
  hardware_revision: string | null;
  applicability: 'exact_model_publication' | 'context_only';
  identity: Citation;
  /** A positioned PDF may split the exact drawing model and its order code. */
  identity_context?: Citation[];
  /** The model label in a family section must also occur in a separate exact order-code anchor. */
  model_identity_bridge?: { readonly capture_id: string; readonly published_model_label: string };
}

interface ReviewedClaim {
  path: string;
  value_digest: string;
  kind:
    | 'source_stated'
    | 'normalized_converted'
    | 'human_adjudicated'
    | 'calculated_derived'
    | 'explicit_unknown'
    | 'historical_audit';
  citations: Citation[];
  rationale: string;
  applicability:
    'unconditional_in_publication' | 'explicit_unknown' | 'conditional' | 'conflicting';
  qualifications: string[];
  /** Owner-reviewed input explains the applicable source statement and typed
   * consumer representation. Missing source semantics cannot be inferred. */
  transformation?:
    | { operation: 'convert_unit'; input: number; source_unit: string; target_unit: string }
    | { operation: 'sum'; inputs: number[]; unit: string };
}

export interface EvidencePacket {
  version: 'legacy-verification-evidence.v1' | 'legacy-verification-evidence.v2';
  component_id: string;
  content_digest: string;
  lineage_digest: string;
  assessor: string;
  reviewed_at: string;
  origin_search: string;
  captures: ReviewedCapture[];
  claims: ReviewedClaim[];
  /** v2 only. The independently reviewed, deployment-pinned packet owns this
   * exact historical disposition. Original canonical refs stay untouched. */
  historical_context_dispositions?: {
    ref_id: string;
    uri: string;
    historical_digest: string | null;
    disposition: 'unavailable' | 'superseded';
    rationale: string;
    /** Exact substantive leaves requiring independently replayed replacement evidence. */
    dependent_claim_paths: string[];
  }[];
}

type EvidenceCandidateCapture = Omit<ReviewedCapture, 'artifact'> & {
  artifact: Omit<SourceCaptureArtifact, 'retrieved_at'> & { retrieved_at: string | null };
};
type EvidenceCandidate = Pick<
  EvidencePacket,
  | 'version'
  | 'component_id'
  | 'content_digest'
  | 'lineage_digest'
  | 'claims'
  | 'historical_context_dispositions'
> & { captures: EvidenceCandidateCapture[] };

// A deliberate ceiling for this first policy. Every unknown top-level field
// blocks pending a coverage policy review. Within known fields every leaf
// (including empty containers) requires an independent exact-value witness.
const reviewedFields = new Set([
  'id',
  'manufacturer',
  'model',
  'part_number',
  'manufacturer_revision',
  'category',
  'product_family',
  'product_role',
  'source_refs',
  'amendment_history',
  'electrical',
  'battery',
  'solar',
  'switching',
  'ports',
  'power_paths',
  'capabilities',
  'unsupported_capabilities',
  'connection_points',
  'conductive_relationships',
  'physical_connection_model',
  'physical_connectors',
  'physical_connector_associations',
  'engineering_profile',
  'qualified_values',
  'derived_fields',
  'dimensions_mm',
  'weight_kg',
  'notes',
  'terminals',
  'protection_instances',
]);

function enumerate(value: unknown, path: string): [string, unknown][] {
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length)
      return entries.flatMap(([key, child]) =>
        enumerate(child, path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1')),
      );
  }
  return [[path, value]];
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}

const sha256 = /^sha256:[a-f0-9]{64}$/;

/** Production adapter: pinned assessment JSON and existing retained snapshots.
 * Maintainers review semantic coverage outside the execution command. Extraction
 * replay establishes the cited statements, and the pinned assessment establishes
 * their context and interpretation. An execution request can supply neither. */
export async function validateLegacyVerificationEvidence(
  config: { assessmentRoot: string; snapshotRoot: string; assessmentDigest: string },
  record: Record<string, unknown>,
  reconciliationDigests: readonly string[],
) {
  check(sha256.test(config.assessmentDigest), 'Invalid deployment assessment pin');
  const assessmentRoot = await physicalVerificationDirectory(config.assessmentRoot);
  const input = await readExactVerificationFile(
    join(assessmentRoot, config.assessmentDigest.slice(7) + '.json'),
  );
  check(input.digest === config.assessmentDigest, 'Assessment bytes differ from deployment pin');
  const p = JSON.parse(input.bytes.toString('utf8')) as EvidencePacket;
  check(
    ['legacy-verification-evidence.v1', 'legacy-verification-evidence.v2'].includes(p.version) &&
      p.component_id === record.id &&
      p.content_digest === canonicalEngineeringDigest(record) &&
      p.lineage_digest === canonicalLineageDigest(record) &&
      p.assessor?.trim() &&
      Number.isFinite(Date.parse(p.reviewed_at)) &&
      p.origin_search?.trim() &&
      Array.isArray(p.captures) &&
      p.captures.length &&
      Array.isArray(p.claims),
    'Assessment does not bind current content, lineage or independent review',
  );
  const root = await physicalVerificationDirectory(config.snapshotRoot);
  const store: SnapshotStore = {
    async writeSnapshot() {
      throw Error('Legacy verification snapshot adapter is read-only');
    },
    async readSnapshot(reference) {
      const match = /^snapshot:\/\/sha256\/([a-f0-9]{64})$/.exec(reference);
      check(match, 'Unsupported retained snapshot reference');
      const hex = match[1]!;
      const folder = await physicalVerificationDirectory(join(root, 'sha256', hex.slice(0, 2)));
      // PDF.js rejects Buffer even though it extends Uint8Array. Keep the
      // existing exact-file identity check and hand the extractor plain bytes.
      return Uint8Array.from((await readExactVerificationFile(join(folder, hex + '.bin'))).bytes);
    },
  };
  await replayEvidenceClaims(p, record, reconciliationDigests, store, true);
  return { digest: verificationFileDigest(input.bytes), assessment: p };
}

/** Replay a candidate before attestation and capture timestamp adjudication.
 * This diagnostic has no publication digest or authority. Only the pinned
 * verifier above may bind an attested assessment to a reconciliation ledger. */
export function replayLegacyVerificationEvidenceCandidate(
  p: EvidenceCandidate,
  record: Record<string, unknown>,
  candidateDigests: readonly string[],
  readSnapshot: SnapshotStore['readSnapshot'],
) {
  return replayEvidenceClaims(
    p,
    record,
    candidateDigests,
    {
      readSnapshot,
      async writeSnapshot() {
        throw Error('Candidate evidence replay is read-only');
      },
    },
    false,
  );
}

async function replayEvidenceClaims(
  p: EvidenceCandidate,
  record: Record<string, unknown>,
  reconciliationDigests: readonly string[],
  store: SnapshotStore,
  requireCaptureTime: boolean,
) {
  check(
    ['legacy-verification-evidence.v1', 'legacy-verification-evidence.v2'].includes(p.version) &&
      p.component_id === record.id &&
      p.content_digest === canonicalEngineeringDigest(record) &&
      p.lineage_digest === canonicalLineageDigest(record) &&
      p.captures.length > 0,
    'Evidence replay is not bound to exact canonical content and lineage',
  );
  const versioned = p.version === 'legacy-verification-evidence.v2';
  const validated = versioned ? validateComponentLibraryRecord(record) : undefined;
  if (versioned) check(validated?.ok, 'Invalid canonical engineering condition or component');
  const captures = new Map<
    string,
    {
      source: EvidenceCandidateCapture;
      blocks: Map<string, { digest: string; text: string }>;
      identityText: string;
    }
  >();
  for (const source of p.captures) {
    const a = source.artifact;
    check(
      !captures.has(a.id) &&
        a.disposition === 'authoritative' &&
        a.retention_status === 'retained' &&
        a.content_digest &&
        sha256.test(a.content_digest) &&
        a.snapshot?.reference === 'snapshot://sha256/' + a.content_digest.slice(7) &&
        a.snapshot.digest === a.content_digest &&
        a.final_uri &&
        new URL(a.final_uri).protocol === 'https:' &&
        source.manufacturer === record.manufacturer &&
        (a.retrieved_at === null
          ? !requireCaptureTime
          : Number.isFinite(Date.parse(a.retrieved_at))) &&
        (source.publication_revision === null || !!source.publication_revision?.trim()) &&
        (source.publication_date === null ||
          Number.isFinite(Date.parse(source.publication_date))) &&
        (!a.document_revision || source.publication_revision === a.document_revision) &&
        (!a.publication_date || source.publication_date === a.publication_date),
      'Invalid retained manufacturer capture metadata',
    );
    const doc = await extractDocumentFromRetainedCapture(
      { ...a, retrieved_at: a.retrieved_at ?? '' },
      store,
    );
    check(
      doc.status === 'extracted',
      'Retained manufacturer bytes or complete extraction unavailable for ' +
        a.id +
        ' (' +
        doc.status +
        ')',
    );
    const block = doc.blocks.find((b) => b.id === source.identity.block_id);
    const sourceText = (b: (typeof doc.blocks)[number]) =>
      [
        b.text,
        ...(b.rows ?? []).flatMap((row) => [row.label, row.value]),
        ...(b.cells ?? []).flatMap((cell) => [cell.label, cell.value]),
      ].join(' ');
    const identityContext = source.identity_context ?? [];
    check(
      source.identity.capture_id === a.id &&
        block &&
        artifactDigest(block) === source.identity.block_digest,
      'Manufacturer identity locator failed replay',
    );
    let identityText = sourceText(block);
    if (identityContext.length) {
      // Only neighboring extracted items on the same PDF page can complete
      // the order-code anchor. A reviewer cannot collect model labels from
      // unrelated drawing regions or other captures.
      const index = doc.blocks.indexOf(block);
      check(
        versioned && identityContext.length === 1 && block.locator.page !== undefined,
        'Invalid adjacent exact model identity context',
      );
      const context = identityContext[0]!;
      const neighbor = doc.blocks.findIndex((b) => b.id === context.block_id);
      const item = doc.blocks[neighbor];
      check(
        context.capture_id === a.id &&
          item &&
          Math.abs(neighbor - index) === 1 &&
          item.locator.page === block.locator.page &&
          artifactDigest(item) === context.block_digest,
        'Manufacturer identity context failed replay',
      );
      identityText += ' ' + sourceText(item);
    }
    if (source.applicability === 'exact_model_publication') {
      check(
        source.model === record.model &&
          source.order_code === (record.part_number ?? null) &&
          (containsToken(identityText, source.order_code ?? source.model) ||
            (versioned &&
              source.model_identity_bridge &&
              containsToken(identityText, source.model_identity_bridge.published_model_label))) &&
          (record.manufacturer_revision == null ||
            source.hardware_revision === record.manufacturer_revision),
        'Retained publication does not establish exact model/order code or hardware applicability',
      );
    } else check(source.applicability === 'context_only', 'Unknown publication applicability');
    const blocks = new Map<string, { digest: string; text: string }>();
    for (const b of doc.blocks)
      if (b.id) {
        check(!blocks.has(b.id), 'Ambiguous extracted source locator');
        blocks.set(b.id, { digest: artifactDigest(b), text: sourceText(b) });
      }
    captures.set(a.id, { source, blocks, identityText });
  }
  for (const { source } of captures.values()) {
    const bridge = source.model_identity_bridge;
    if (!bridge) continue;
    const anchor = captures.get(bridge.capture_id);
    const text = anchor?.identityText;
    check(
      versioned &&
        source.applicability === 'exact_model_publication' &&
        anchor?.source.applicability === 'exact_model_publication' &&
        !anchor.source.model_identity_bridge &&
        text &&
        containsToken(text, source.order_code ?? source.model) &&
        containsToken(text, bridge.published_model_label),
      'Exact order-code model bridge failed',
    );
  }
  const capturedDigests = new Set(p.captures.map((s) => s.artifact.content_digest));
  check(
    reconciliationDigests.length &&
      reconciliationDigests.every((digest) => capturedDigests.has(digest)),
    'Reconciliation refers to retained bytes outside the assessed packet',
  );
  const refs = record.source_refs as
    { id?: string; uri?: string; url?: string; content_hash?: string }[] | undefined;
  const replayed = (ref: NonNullable<typeof refs>[number]) =>
    p.captures.some(
      ({ artifact }) =>
        artifact.final_uri === (ref.uri ?? ref.url) &&
        (!ref.content_hash || artifact.content_digest === ref.content_hash),
    );
  type Rebinding = {
    historical_ref_id: string;
    historical_digest: string;
    current_ref_id: string;
    current_digest: string;
    reason: string;
    paths: string[];
  };
  const rebindings =
    versioned && Array.isArray(record.current_source_bindings)
      ? (record.current_source_bindings as Rebinding[])
      : [];
  check(refs?.length, 'Canonical source lineage does not match replayed captures');
  const dispositions = new Set<string>();
  for (const disposition of p.historical_context_dispositions ?? []) {
    const ref = refs.find((r) => r.id === disposition.ref_id);
    check(
      versioned &&
        ref &&
        !dispositions.has(disposition.ref_id) &&
        !replayed(ref) &&
        !rebindings.some((b) => b.historical_ref_id === disposition.ref_id) &&
        disposition.uri === (ref.uri ?? ref.url) &&
        disposition.historical_digest === (ref.content_hash ?? null) &&
        ['unavailable', 'superseded'].includes(disposition.disposition) &&
        disposition.rationale?.trim() &&
        Array.isArray(disposition.dependent_claim_paths) &&
        new Set(disposition.dependent_claim_paths).size ===
          disposition.dependent_claim_paths.length,
      'Invalid exact historical source disposition',
    );
    for (const path of disposition.dependent_claim_paths) {
      const claim = p.claims.find((c) => c.path === path);
      check(
        claim &&
          claim.kind !== 'explicit_unknown' &&
          claim.kind !== 'historical_audit' &&
          claim.citations.some((citation) =>
            refs.some((active) => {
              const capture = captures.get(citation.capture_id)?.source.artifact;
              return (
                active.id !== ref.id &&
                !!active.content_hash &&
                active.content_hash === capture?.content_digest &&
                (active.uri ?? active.url) === capture?.final_uri
              );
            }),
          ),
        'Historical source disposition lacks retained replacement claim evidence: ' + path,
      );
    }
    dispositions.add(disposition.ref_id);
  }
  for (const ref of refs) {
    const replacement = rebindings.find((b) => b.historical_ref_id === ref.id);
    check(
      replayed(ref) ||
        (replacement && replacement.historical_digest === ref.content_hash) ||
        (typeof ref.id === 'string' && dispositions.has(ref.id)),
      'Canonical source lineage does not match replayed captures',
    );
  }
  const history = Array.isArray(record.amendment_history) ? record.amendment_history : [];
  const claimed = new Set<string>();
  for (const binding of rebindings) {
    const prior = refs.find((r) => r.id === binding.historical_ref_id);
    const next = refs.find((r) => r.id === binding.current_ref_id);
    check(
      prior &&
        next &&
        prior.id !== next.id &&
        prior.content_hash === binding.historical_digest &&
        next.content_hash === binding.current_digest &&
        binding.current_digest !== binding.historical_digest &&
        replayed(next) &&
        binding.reason?.trim() &&
        Array.isArray(binding.paths) &&
        binding.paths.length &&
        history.some(
          (event) =>
            !!event.review_id &&
            !!event.decision_attribution?.reviewer_id &&
            event.engineering_correction?.source_bindings?.some(
              (row: unknown) => artifactDigest(row) === artifactDigest(binding),
            ),
        ),
      'Current-source binding lacks exact old/new source identity and reviewed correction history',
    );
    for (const path of binding.paths) {
      const affected = p.claims.filter((c) => c.path === path || c.path.startsWith(path + '/'));
      check(
        affected.length > 0 &&
          affected.every((c) =>
            c.citations.some(
              (cite) =>
                captures.get(cite.capture_id)?.source.artifact.content_digest ===
                binding.current_digest,
            ),
          ),
        'Current-source binding is missing claim-level evidence: ' + path,
      );
      check(!claimed.has(path), 'Duplicate current-source claim binding: ' + path);
      claimed.add(path);
    }
  }
  const content = canonicalEngineeringContent(record);
  for (const field of Object.keys(content))
    check(
      reviewedFields.has(field) ||
        (versioned &&
          [
            'conditional_engineering',
            'current_source_bindings',
            'integral_source_protection',
          ].includes(field)),
      'Unrecognized canonical engineering field: ' + field,
    );
  const leaves = new Map(enumerate(content, ''));
  check(p.claims.length === leaves.size, 'Missing or extra engineering claim coverage');
  const seen = new Set<string>();
  for (const claim of p.claims) {
    const value = leaves.get(claim.path);
    check(
      leaves.has(claim.path) &&
        !seen.has(claim.path) &&
        artifactDigest(value) === claim.value_digest &&
        claim.rationale?.trim() &&
        Array.isArray(claim.qualifications) &&
        Array.isArray(claim.citations),
      'Uncovered, changed or duplicate engineering assertion: ' + claim.path,
    );
    seen.add(claim.path);
    if (claim.kind === 'historical_audit') {
      check(
        versioned &&
          /^(?:\/source_refs|\/amendment_history|\/current_source_bindings)(?:\/|$)/.test(
            claim.path,
          ) &&
          !claim.citations.length &&
          !claim.transformation &&
          claim.applicability === 'unconditional_in_publication' &&
          !claim.qualifications.length,
        'Historical audit coverage cannot establish a manufacturer assertion: ' + claim.path,
      );
      continue;
    }
    const statements: string[] = [];
    for (const c of claim.citations) {
      const capture = captures.get(c.capture_id);
      const block = capture?.blocks.get(c.block_id);
      check(
        capture?.source.applicability === 'exact_model_publication' &&
          block &&
          block.digest === c.block_digest,
        'Unsupported exact-model source locator: ' + claim.path,
      );
      statements.push(block.text);
    }
    if (claim.kind === 'explicit_unknown') {
      check(
        value === null && claim.applicability === 'explicit_unknown' && !claim.transformation,
        'Explicit unknown would hide an asserted value: ' + claim.path,
      );
      continue;
    }
    check(
      claim.citations.length &&
        ((claim.applicability === 'unconditional_in_publication' && !claim.qualifications.length) ||
          (versioned &&
            (claim.path.startsWith('/conditional_engineering/') ||
              claim.path.startsWith('/integral_source_protection/')) &&
            !!validated?.ok &&
            !!(claim.path.startsWith('/integral_source_protection/')
              ? validated.value.integral_source_protection
              : validated.value.conditional_engineering) &&
            claim.applicability === 'conditional' &&
            claim.qualifications.length > 0 &&
            claim.qualifications.every((q) => typeof q === 'string' && !!q.trim()) &&
            claim.citations.every((c) =>
              refs.some((ref) => {
                const capture = captures.get(c.capture_id)?.source.artifact;
                return (
                  ref.content_hash === capture?.content_digest &&
                  (ref.uri ?? ref.url) === capture?.final_uri
                );
              }),
            ))),
      'Unresolved, conflicting or conditional assertion requires reviewed typed consumer coverage: ' +
        claim.path,
    );
    const unit = numericUnit(claim.path, leaves);
    if (typeof value === 'number')
      check(unit, 'Unknown numeric field/unit contract: ' + claim.path);
    const transformation = claim.transformation;
    if (claim.kind === 'normalized_converted') {
      check(
        transformation?.operation === 'convert_unit' &&
          Number.isFinite(transformation.input) &&
          transformation.target_unit === unit &&
          convertUnit(
            transformation.input,
            transformation.source_unit,
            transformation.target_unit,
          ) === value &&
          statements.some((s) =>
            containsNumericToken(s, transformation.input, transformation.source_unit),
          ),
        'Unsupported exact unit conversion: ' + claim.path,
      );
    } else if (claim.kind === 'calculated_derived') {
      check(
        transformation?.operation === 'sum' &&
          Array.isArray(transformation.inputs) &&
          transformation.unit === unit &&
          transformation.inputs.length > 1 &&
          transformation.inputs.length === statements.length &&
          transformation.inputs.every(
            (n, index) =>
              Number.isFinite(n) &&
              containsNumericToken(statements[index]!, n, transformation.unit),
          ) &&
          new Set(claim.citations.map((c) => c.capture_id + ' ' + c.block_id)).size ===
            statements.length &&
          transformation.inputs.reduce((sum, n) => sum + n, 0) === value,
        'Unsupported or incompletely cited calculation: ' + claim.path,
      );
    } else {
      check(
        !claim.transformation && ['source_stated', 'human_adjudicated'].includes(claim.kind),
        'Unsupported claim interpretation: ' + claim.path,
      );
      if (claim.kind === 'source_stated' || typeof value === 'number')
        check(
          (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') &&
            statements.some((s) =>
              typeof value === 'number'
                ? containsNumericToken(s, value, unit!)
                : containsToken(s, String(value)),
            ),
          'Canonical value absent from the cited manufacturer statement: ' + claim.path,
        );
    }
  }
  return { captureCount: captures.size, claimCount: seen.size };
}

function numericUnit(path: string, leaves: ReadonlyMap<string, unknown>) {
  const parts = path.split('/');
  if (
    parts.includes('conditions') &&
    parts.at(-1) === 'equals' &&
    leaves.get(parts.slice(0, -1).join('/') + '/path') === 'electrical.nominal_voltage_v'
  )
    return 'V';
  if (parts[1] === 'connection_points' && parts.includes('torque_nm')) return 'N·m';
  if (parts[1] === 'conditional_engineering' || parts[1] === 'integral_source_protection') {
    const leaf = parts.at(-1)!;
    if (leaf.endsWith('_a')) return 'A';
    if (leaf.endsWith('_v')) return 'V';
    if (leaf.endsWith('_w')) return 'W';
    if (leaf.endsWith('_s')) return 's';
    if (leaf.endsWith('_ms')) return 'ms';
    if (leaf.endsWith('_c') && parts[2] === 'rated_output_conditions') return '°C';
    if (leaf.endsWith('_altitude_m') && parts[2] === 'rated_output_conditions') return 'm';
    if (leaf.endsWith('_mm2')) return 'mm²';
    if (leaf === 'torque_nm') return 'N·m';
    if (['max_series', 'max_parallel', 'conductors_per_terminal'].includes(leaf)) return 'count';
  }
  const last = parts.at(-1);
  const field = last === 'min' || last === 'max' || /^\d+$/.test(last ?? '') ? parts.at(-2) : last;
  const suffixes = {
    _v: 'V',
    _a: 'A',
    _w: 'W',
    _va: 'VA',
    _wh: 'Wh',
    _ah: 'Ah',
    _hz: 'Hz',
    _mv: 'mV',
    _ma: 'mA',
    _kg: 'kg',
    _mm: 'mm',
    _s: 's',
  };
  for (const [suffix, unit] of Object.entries(suffixes))
    if (field === suffix.slice(1) || field?.endsWith(suffix)) return unit;
  if (field === 'value') {
    const unit = leaves.get(parts.slice(0, -1).join('/') + '/unit');
    if (typeof unit === 'string' && unit.trim()) return unit;
  }
  return undefined;
}

/** Exact tokens avoid treating a suffix model or a substring of a different
 * rating (for example 30 in 300) as literal support. */
function containsToken(text: string, token: string) {
  if (!token) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![\\w+-]|\\d\\.)' + escaped + '(?![\\w+-]|\\.\\d)', 'u').test(text);
}

/** Allow the same exact number in publisher typography, including joined
 * units and US digit grouping. Unit aliases use the shared unit registry and
 * cannot turn an adjacent value or an alternate dimension into a match. */
function containsNumericToken(text: string, value: number, unit: string) {
  const expression = /(?<![\w+.-])[-+]?\d+(?:,\d{3})*(?:\.\d+)?\s*[\p{L}°²³·^]*/gu;
  if (unit === 'count') {
    const words = ['zero', 'one', 'two', 'three', 'four'];
    return (
      containsToken(text, String(value)) ||
      (Number.isInteger(value) &&
        words[value] !== undefined &&
        containsToken(text.toLowerCase(), words[value]!))
    );
  }
  const target = resolveUnit(unit);
  return [...text.matchAll(expression)].some(([raw]) => {
    const number = /^[-+]?\d+(?:,\d{3})*(?:\.\d+)?/.exec(raw)?.[0];
    if (!number || Number(number.replaceAll(',', '')) !== value) return false;
    const suffix = raw.slice(number.length).trim();
    return suffix === unit || (!!target && resolveUnit(suffix)?.id === target.id);
  });
}
