import { artifactDigest, deterministicSerialize } from './production-contracts.js';
import { measurementFields, measurementScopes } from './observation-contract.js';
import type {
  LocalInterpretation,
  InterpretationRequest,
  interpretationWitness,
} from './interpretation-replay.js';
import {
  INTERPRETATION_CONTRACT,
  dispositions,
  evidenceContract,
  concepts,
} from './interpretation-contract.js';
import { verifiedIntervals, nominatedRowKey } from './nominated-passage.js';
import type { compileEngineeringEvidence } from './production-engineering-ratings.js';
import type { evidenceIndex } from './product-evidence.js';
type Rating = ReturnType<typeof compileEngineeringEvidence>['ratings'][number];
type Pending = ReturnType<typeof evidenceIndex>['pending_meanings'][number];
type Line = InterpretationRequest['excerpts'][number];
type Finding = {
  index: number;
  decision: 'existing' | 'offered' | 'held' | 'rejected';
  reason: string;
  provider: Line[];
  local: Line[];
  binding?: string;
  changes: string[];
};
const closed = (o: unknown, keys: string[]): o is Record<string, unknown> =>
  !!o &&
  typeof o === 'object' &&
  !Array.isArray(o) &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => Object.hasOwn(o, k));
const same = (a: unknown, b: unknown) => deterministicSerialize(a) === deterministicSerialize(b);
const scalar = (v: unknown) =>
  typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v);
const valueShape = (v: unknown) =>
  typeof v === 'string' ||
  Number.isFinite(v) ||
  (closed(v, ['min', 'max']) && Number.isFinite(v.min) && Number.isFinite(v.max));
const texts = (list: Rating['evidence']) =>
  list.flatMap((e) =>
    e.locator?.path && e.text ? [{ locator: e.locator.path, text: e.text }] : [],
  );

// A quantity description can constrain a reading but never select a value
// from a neighbouring column. Unfamiliar descriptions stay questions.
// This small lexical check is deliberately separate from property identity:
// the latter is supplied by the source reader and the engineering catalogue.
function compatibleLabel(label: string, m: Rating['meaning']) {
  if (/[^a-z _-]/i.test(label)) return false;
  const terms = label
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim()
    .split(' ');
  if (!terms.some((t) => ['temperature', 'temperatures', 'temp', 'thermal'].includes(t)))
    return false;
  const states = terms.filter((t) =>
    [
      'ambient',
      'storage',
      'charge',
      'charging',
      'discharge',
      'discharging',
      'cell',
      'internal',
      'case',
      'heatsink',
      'module',
    ].includes(t),
  );
  const wanted = m.mode === 'all' ? 'ambient' : m.mode;
  return (
    states.length === 1 &&
    states.every((t) => t.replace(/^(dis)?charging$/, '$1charge') === wanted) &&
    terms.every(
      (t) =>
        states.includes(t) ||
        [
          'temperature',
          'temperatures',
          'temp',
          'thermal',
          'range',
          'interval',
          'limits',
          'band',
          'operating',
          'operation',
          'during',
          'for',
          'of',
          'air',
          'the',
          'permitted',
          'window',
          'surrounding',
          'environmental',
        ].includes(t),
    ) &&
    !(m.mode === 'storage' && terms.includes('operating'))
  );
}

export function reconcileEvidencePacket(
  source: Rating[],
  replay: LocalInterpretation,
  input: InterpretationRequest,
  digest: string,
  witness: ReturnType<typeof interpretationWitness>,
  limit: number,
) {
  const body: unknown = JSON.parse(replay.response);
  if (
    !closed(body, ['version', 'request_digest', 'suggestions']) ||
    JSON.stringify(body) !== replay.response ||
    !Array.isArray(body.suggestions) ||
    body.suggestions.length > limit
  )
    throw Error('Invalid evidence packet');
  const version =
    body.version === INTERPRETATION_CONTRACT ? INTERPRETATION_CONTRACT : 'interpretation.v2';
  const contract = evidenceContract(input, digest, version);
  const legacy = body.version === 'interpretation.v1';
  if (!legacy && body.version !== version) throw Error('Unknown contract');
  const request_digest = legacy ? digest : contract.digest;
  if (body.request_digest !== request_digest) throw Error('Stale packet');
  const { anchor, publication, doc, witnesses } = witness;
  const diagnostics: Finding[] = [],
    additional: Rating[] = [],
    leads: Pending[] = [],
    accepted: string[] = [],
    rejected: { index: number; reason: string }[] = [];
  const report = {
    request_digest,
    response_digest: artifactDigest(replay.response),
    diagnostics,
    additional,
    leads,
    accepted,
    rejected,
  };
  const entries = new Map<
    string,
    { finding: Finding; row?: Rating; lead?: Pending; id?: string }[]
  >();
  const verified =
    anchor &&
    publication?.review_evidence?.eligibility === 'supported' &&
    // The publication envelope permits digest-bound undated sources for
    // scoped review. Absence cannot stand in for a requested edition.
    publication.publication_authority?.edition === (input.edition ? 'supported' : 'absent') &&
    doc &&
    doc.status === 'extracted';
  const rows =
    verified && doc && anchor
      ? verifiedIntervals(
          doc.blocks,
          input.model,
          input.part,
          anchor.source.identity_locator,
          witnesses.flatMap((f) => f.evidence ?? []),
        )
      : [];
  const restrictions = doc
    ? doc.blocks.flatMap((b) =>
        b.content &&
        b.locator.path &&
        ['paragraph', 'list_item', 'text_block'].includes(b.kind) &&
        (/\b(?:ambient|stor(?:age|ing)|charging|discharging|temperature|thermal|operating|output)\b/i.test(
          b.content,
        ) ||
          /\d\s*(?:[°℃]|degC)/i.test(b.content)) &&
        /\b(?:except|unless|restricted|restriction|only|not|outside|derat\w*|prohibit\w*|above|below|limited|requires?)\b/i.test(
          b.content,
        )
          ? [{ text: b.content, locator: b.locator.path }]
          : [],
      )
    : [];
  for (const [index, raw] of body.suggestions.entries()) {
    const finding: Finding = {
      index,
      decision: 'rejected',
      reason: 'invalid_shape',
      provider: [],
      local: [],
      changes: [],
    };
    diagnostics.push(finding);
    const reject = (reason: string) => {
      finding.decision = 'rejected';
      finding.reason = reason;
    };
    const common = ['value', 'unit', 'conditions'];
    if (
      !closed(
        raw,
        version === INTERPRETATION_CONTRACT
          ? measurementFields
          : common.concat(
              legacy
                ? ['model', 'quantity', 'basis', 'domain', 'direction', 'mode', 'citations']
                : ['property', 'label', 'scope', 'evidence'],
            ),
      ) ||
      !valueShape(raw.value) ||
      typeof raw.unit !== 'string' ||
      !Array.isArray(raw.conditions) ||
      raw.conditions.some(
        (c) =>
          !closed(c, ['key', 'unit', 'value']) ||
          typeof c.key !== 'string' ||
          typeof c.unit !== 'string' ||
          !scalar(c.value),
      )
    )
      continue;
    if (legacy && raw.model !== input.model) {
      reject('foreign_model');
      continue;
    }
    const refs = legacy ? raw.citations : raw.evidence;
    const label = legacy ? raw.quantity : raw.label;
    if (
      !Array.isArray(refs) ||
      !refs.length ||
      new Set(refs).size !== refs.length ||
      typeof label !== 'string' ||
      !label.trim() ||
      (legacy
        ? ![raw.mode, raw.domain, raw.direction, raw.basis].every((t) => typeof t === 'string')
        : !(version === INTERPRETATION_CONTRACT ? measurementScopes : dispositions).some(
            (t) => t === raw.scope,
          ) || !(raw.property === 'unclassified' || concepts.some((c) => c.id === raw.property)))
    ) {
      reject('invalid_descriptor_or_references');
      continue;
    }
    for (const id of refs) {
      // A v1 reply may have echoed the complete literal after the path.
      // Never strip suffixes or accept a fuzzy match. Both components must
      // agree with exactly one line of this very request.
      const matches = input.excerpts.filter((e, i) =>
        legacy
          ? e.locator === id || e.locator + ' ' + e.text === id
          : contract.input.evidence[i]!.id === id,
      );
      if (matches.length !== 1 || finding.provider.includes(matches[0]!)) break;
      finding.provider.push(matches[0]!);
      if (
        legacy &&
        matches[0]!.locator !== id &&
        !finding.changes.includes('exact_path_and_literal')
      )
        finding.changes.push('exact_path_and_literal');
    }
    if (finding.provider.length !== refs.length) {
      reject('reference_outside_request_or_literal_changed');
      continue;
    }
    if (!verified || !anchor || !publication || !doc) {
      reject('unverified_publication_edition_or_product_scope');
      continue;
    }
    const cites = (path: string) => finding.provider.some((e) => e.locator === path);
    const remember = (key: string, extra: { row?: Rating; lead?: Pending; id?: string }) => {
      const list = entries.get(key) ?? [];
      list.push({ finding, ...extra });
      entries.set(key, list);
    };
    function hold(reason: string, question: string, extra: Line[] = []) {
      finding.decision = 'held';
      finding.reason = reason;
      finding.local = [
        ...new Map(extra.filter((e) => !cites(e.locator)).map((e) => [e.locator, e])).values(),
      ];
      const label = 'Unresolved publication statement';
      const evidence = [...finding.provider, ...finding.local];
      const id =
        'held.' + artifactDigest({ capture: replay.capture, evidence, reason }).slice(7, 31);
      const literal = finding.provider.map((e) => e.text).join(' · ');
      remember(id, {
        lead: {
          id,
          fact: id,
          capture: replay.capture,
          model: input.model,
          label,
          literal,
          qualifiers: { source_conditions: [input.edition ?? input.publication] },
          target: 'source_relationship',
          value: literal,
          unit: 'text',
          rule: version,
          projected: false,
          question,
          reason,
          evidence: evidence.map((e) => ({ ...e, role: 'qualifier' })),
        },
      });
    }
    // Identity can be established outside the excerpt. A second reading
    // or a distant restriction is never an instruction to change models.
    if (!legacy && raw.scope !== 'asserted') {
      hold(
        'declared_' + String(raw.scope),
        raw.scope === 'conflict'
          ? 'Which of these competing source statements applies to this model and operating point?'
          : raw.scope === 'unsupported'
            ? 'What property and conditions would represent the cited statement? No supported comparison has been established.'
            : 'Which version, mode and conditions govern the cited statement?',
      );
      continue;
    }
    const candidates = rows.filter((x) => cites(x.locator));
    const prior = source.filter(
      (r) =>
        r.source.id === anchor.source.id &&
        !r.instruction_conflict &&
        r.evidence.some((e) => e.role === 'value' && e.locator?.path && cites(e.locator.path)),
    );
    if (!candidates.length && prior.length === 1) {
      // Compare existing readings by independently witnessed source row, even
      // when a provider calls the same fact something else. Never nominate
      // this path as a new rating or use it to change the original duty.
      const row = prior[0]!;
      const m = row.meaning;
      finding.local = texts(row.evidence).filter((e) => !cites(e.locator));
      if (!same(raw.value, m.value) || raw.unit !== m.unit) {
        reject('automatic_row_value_or_unit_conflict');
        continue;
      }
      if (!legacy && raw.property !== 'unclassified' && raw.property !== m.target) {
        reject('automatic_row_property_conflict');
        continue;
      }
      const words = (t: string) =>
        t
          .toLowerCase()
          .replace(/[_ -]+/g, ' ')
          .trim();
      if (
        (legacy &&
          (raw.direction !== m.direction ||
            raw.domain !== m.domain ||
            !['all', m.mode].includes(String(raw.mode)))) ||
        ![
          m.quantity,
          ...row.evidence.filter((e) => e.role === 'label').map((e) => e.text ?? ''),
        ].some((t) => words(t) === words(label)) ||
        (raw.conditions.length && !same(raw.conditions, m.conditions))
      ) {
        reject('automatic_row_subject_or_conditions_differ');
        continue;
      }
      const equivalent =
        legacy &&
        raw.mode === m.mode &&
        raw.basis === m.basis &&
        raw.domain === m.domain &&
        raw.direction === m.direction &&
        same(raw.conditions, m.conditions) &&
        label === m.quantity;
      finding.decision = 'existing';
      finding.binding = row.id;
      finding.reason = equivalent
        ? 'automatic_row_already_present'
        : 'automatic_row_retained_provider_qualifiers_not_applied';
      if (!equivalent) finding.changes.push('retain_independent_source_meaning');
      remember(row.id, { id: row.id });
      continue;
    }
    if (candidates.length !== 1) {
      hold(
        candidates.length > 1 || prior.length > 1
          ? 'ambiguous_source_rows'
          : 'no_unique_supported_reading',
        'Which printed subject, quantity and conditions govern this passage? Confirm the exact column and any restrictions before assigning a value.',
        restrictions,
      );
      continue;
    }
    const row = candidates[0]!,
      m = row.meaning;
    const evidence = texts(row.evidence);
    const catalog = concepts.find(
      (c) =>
        c.id === m.target &&
        c.quantities.includes(m.quantity) &&
        c.unit === m.unit &&
        c.bases.includes(m.basis),
    );
    if (!catalog) {
      reject('unregistered_meaning');
      continue;
    }
    if (!same(m.value, raw.value) || m.unit !== raw.unit) {
      reject('printed_value_or_unit_mismatch');
      continue;
    }
    if (!legacy && raw.property !== 'unclassified' && raw.property !== m.target) {
      reject('property_conflicts_with_source');
      continue;
    }
    const literalLabel =
      !legacy &&
      evidence.some(
        (e) =>
          cites(e.locator) &&
          e.text === label &&
          (label.toLowerCase() === m.mode ||
            (m.mode === 'all' && /^(?:ambient operating|operating ambient)$/i.test(label))),
      );
    if (!literalLabel && !compatibleLabel(label, m)) {
      hold(
        'unresolved_quantity_or_subject',
        'Does this statement name the same measurement and operating state as the cited row?',
        evidence,
      );
      continue;
    }
    const key = nominatedRowKey(replay.capture, input.model, row);
    const blocked = restrictions.filter((e) => {
      const subject = /\b(?:discharge|discharging)\b/i.test(e.text)
        ? 'discharge'
        : /\b(?:charge|charging)\b/i.test(e.text)
          ? 'charge'
          : /\bstorage\b/i.test(e.text)
            ? 'storage'
            : undefined;
      return !subject || subject === m.mode;
    });
    const notes =
      publication.publication_authority?.technical_restrictions.flatMap((e) => [
        e,
        ...(e.continuation ? [e.continuation] : []),
      ]) ?? [];
    const relevant = notes.filter((e) =>
      /°|℃|\b(?:temp(?:erature)?|ambient|thermal|heating|cooling|derat\w*)\b/i.test(e.text),
    );
    if (blocked.length || relevant.length) {
      hold(
        'restriction_needs_scope',
        'Does the separate restriction change the cited envelope for this model and operation?',
        [...evidence, ...blocked, ...relevant],
      );
      continue;
    }
    if (source.some((r) => r.source.id === anchor.source.id && r.meaning.quantity === m.quantity)) {
      hold(
        'existing_quantity_requires_reconciliation',
        'How does this interval relate to the other printed limit on this product?',
        evidence,
      );
      continue;
    }
    if (
      legacy &&
      (raw.domain !== m.domain ||
        raw.direction !== m.direction ||
        ![m.basis, 'descriptive'].includes(String(raw.basis)) ||
        ![m.mode, 'all'].includes(String(raw.mode)))
    ) {
      reject('basis_direction_or_mode_conflict');
      continue;
    }
    const states = raw.conditions.filter((c) => c.key === 'state' || c.key === 'mode');
    const attributes = new Map<string, string | undefined>([
      ['state', m.mode],
      ['mode', m.mode],
      ['basis', m.basis],
      ['domain', m.domain],
      ['direction', m.direction],
    ]);
    if (m.quantity === 'ambient_temperature_range') attributes.set('measurement_point', 'ambient');
    if (
      raw.conditions.some((c) => c.unit !== 'text' || attributes.get(c.key) !== c.value) ||
      states.length > 1 ||
      new Set(raw.conditions.map((c) => c.key)).size !== raw.conditions.length
    ) {
      reject('unsupported_or_contradictory_condition');
      continue;
    }
    if (
      legacy &&
      raw.mode === 'all' &&
      ['charge', 'discharge'].includes(m.mode) &&
      !states.length
    ) {
      reject('missing_operating_state');
      continue;
    }
    if (finding.provider.some((e) => !evidence.some((x) => x.locator === e.locator))) {
      hold(
        'unbound_cited_qualifier',
        'Which of the additional cited statements restricts this measurement?',
        evidence,
      );
      continue;
    }
    finding.local = evidence.filter((e) => !cites(e.locator));
    finding.changes.push('source_bound_catalogue_property');
    if (!legacy || raw.basis !== m.basis) finding.changes.push('basis_from_publication_heading');
    if (states.length) finding.changes.push('identical_state_bound_to_mode');
    finding.reason = m.use === 'reference' ? 'source_only_reference' : 'source_supported_proposal';
    const suffix = artifactDigest({ contract: version, key, row }).slice(7, 31);
    const id = 'nominated.' + suffix;
    finding.decision = 'offered';
    finding.binding = id;
    remember(key, {
      row: {
        id,
        anchor_id: anchor.id,
        proposal_id: 'nominated-proposal.' + suffix,
        source: anchor.source,
        declared_publisher: anchor.declared_publisher,
        proof: { ...anchor.proof, locator: row.locator },
        meaning: m,
        literal: row.literal,
        evidence: row.evidence,
        question: row.question,
      },
    });
  }
  // An assertion cannot silently win over a second reading, question or
  // contradictory state on its own operand. Do not penalize a neighbouring
  // value that merely shares a heading or an identity witness.
  for (const list of entries.values()) {
    if (list.length !== 1) {
      for (const { finding } of list) {
        finding.decision = 'rejected';
        finding.reason = 'duplicate_nomination';
      }
      continue;
    }
    const { row, lead, finding } = list[0]!;
    if (row) {
      if (
        diagnostics.some(
          (d) => d !== finding && d.provider.some((e) => e.locator === row.proof.locator),
        )
      ) {
        finding.decision = 'rejected';
        finding.reason = 'contested_value_reference';
        continue;
      }
      additional.push(row);
      accepted.push(row.id);
    }
    if (lead) leads.push(lead);
  }
  for (const f of diagnostics)
    if (f.decision === 'rejected') rejected.push({ index: f.index, reason: f.reason });
  return report;
}
