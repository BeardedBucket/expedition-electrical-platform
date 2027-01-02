import { projectedMeasurements } from './projected-measurements.js';
import { referenceCondition } from './production-pv-composition.js';
import { compactSpecification } from './compact-specification.js';
import { SUPPLY_SCHEDULE } from './printed-supply.js';
import { protectionObservations } from './protection-observations.js';
import { storageInterfaceRange } from './production-component-structure.js';
import { publicationEnvelope, declarationEnvelope } from './publication-envelope.js';
import { reconcileInterpretation, type LocalInterpretation } from './interpretation-replay.js';
import { switchVoltage } from './switch-voltage.js';
import { chargingPassages } from './charging-passages.js';
import { productInterfaceScopes } from './product-interface-scope.js';
import { publicationInventory, reconcilePublications } from './evidence-reconciliation.js';
import { protectionNameplateMeaning } from './protection-nameplate.js';
import type {
  SourceGroundedDraft,
  SourceGroundedFact,
} from '@expedition/engineering-core/source-grounded-draft';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import { engineeringRatingMeaning } from './engineering-rating-meaning.js';
import { artifactDigest, deterministicSerialize } from './production-contracts.js';
import {
  ENGINEERING_RATING_INTERPRETER,
  OPERATING_ROW_INTERPRETER,
  publicationRatingContext,
} from './publication-ratings.js';
import { replaySemanticAssertion } from './semantic-rules.js';
import {
  consumerRatingMeaning,
  serviceRating,
  scheduleObservation,
  scopeQuestions,
  type ConsumerMeaning,
} from './consumer-rating-meaning.js';
import { PUBLICATION_REVIEW, PUBLICATION_AUTHORITY } from './publication-resolution.js';
import { DETAILED_RATING_ROW } from './model-column-qualification.js';
import { declaredStc } from './pdf-note-ownership.js';
import { sharedModuleReference } from './pdf-module-schedule.js';
import { dcSideWitness } from './publication-binding-review.js';
import { preparedRatingFactId } from './evidence-premises.js';
export { preparedRatingFactId } from './evidence-premises.js';

type ReviewScope = NonNullable<ConsumerMeaning['review']>;
const reviewQuestions: Record<ReviewScope, string> = {
  ...scopeQuestions,
  shared_model_cell:
    'Does the printed value cell span the exact selected model? Check borders, blank sibling cells and edition.',
  charging_output:
    'Does this continuous current describe the DC charging output, rather than another device state or port?',
  battery_terminal:
    'Is this the connected battery terminal operating range for the function under review?',
  battery_discharge_terminal:
    'Does this continuous discharge rating apply to the exact battery’s DC discharge function? Confirm the output and duty separately from physical attachment.',
  ambient_point:
    'Does this operating temperature describe ambient at the proposed component, with any stated limits preserved?',
};

/** A snapshot-bound preview for ordinary authored review. It can return
 * numeric suggestions with an explicit scope question. Only the reviewed
 * draft and its independent approval can add a value to a product record. */

export function preparedEngineeringRatings(
  preparation: ProductionIngestWorkflowResult,
  replay?: LocalInterpretation,
  inspectPending = false,
) {
  return reconciledEngineeringEvidence(preparation, replay, inspectPending).ratings;
}

// The compiler retains the original candidates, including disputed readings.
// All offer and write boundaries derive the same scoped subset. Reader
// participation, packet completeness and reviewer selection cannot clear a
// conflict that is already in the retained publications.
export function reconciledEngineeringEvidence(
  preparation: ProductionIngestWorkflowResult,
  replay?: LocalInterpretation,
  inspectPending = false,
  related: import('./evidence-reconciliation.js').PublicationInventory[] = [],
) {
  const evidence = compileEngineeringEvidence(preparation, inspectPending);
  const packet = replay
    ? reconcileInterpretation(preparation, evidence.ratings, replay)
    : undefined;
  const all = evidence.ratings.concat(packet?.additional ?? []);
  const inventory = publicationInventory(preparation, all, packet?.withheld, packet?.visuals);
  const result = reconcilePublications([inventory, ...related]);
  const held = new Set(packet?.withheld ?? []);
  for (const decision of result.decisions)
    for (const member of decision.members)
      if (
        (decision.disposition === 'withheld' || member.disputes?.length) &&
        member.id &&
        inventory.observations.some((r) => r.point === member.point && member.id === r.id)
      )
        held.add(member.id);
  const ratings = all.filter((r) => !held.has(r.id));
  const missing = result.exceptions.filter((e) => e.reason === 'missing_companion');
  const reconciliation = packet && {
    ...packet,
    diagnostics: packet.diagnostics?.map((row) => {
      if (!row.binding || !held.has(row.binding)) return row;
      const hold = result.decisions.find(
        (d) => d.disposition === 'withheld' && d.members.some((m) => m.id === row.binding),
      );
      return hold
        ? {
            ...row,
            decision: 'held' as const,
            reason: hold.reasons.join(', '),
            local: [
              ...row.local,
              ...hold.issues.map((x) => ({ locator: x.locator, text: x.quote })),
            ],
          }
        : row;
    }),
    withheld: [...held].sort(),
    ...(packet.coverage
      ? {
          coverage: [
            ...packet.coverage,
            ...missing.map((e) => ({
              id: artifactDigest(e),
              capture: e.dependency!,
              start: 0,
              end: 0,
              status: 'missing' as const,
              received: 0,
              omissions: [e.quote],
              superseded: [],
              active: null,
              duplicates: 0,
            })),
          ],
        }
      : {}),
    accepted: packet.accepted.filter((id) => !held.has(id)),
    additional: packet.additional.filter((r) => !held.has(r.id)),
  };
  return { evidence, ratings, reconciliation, result, inventory };
}

// The provisional interpretation has its own trust boundary. It can survive
// missing publication proof or ports. A typed suggestion never grants approval.
// Recompile on each new snapshot, including after withdrawal or human editing.
export function compileEngineeringEvidence(
  preparation: ProductionIngestWorkflowResult,
  inspectPending = false,
) {
  type Interpretation = {
    proposal_id: string;
    fact_id: string;
    meaning: ConsumerMeaning;
    question?: string;
  };
  const interpretations: Interpretation[] = [];
  const ratings =
    preparation.status !== 'review_ready'
      ? []
      : preparation.proposals.flatMap((proposal) => {
          if (!['mapped', 'unresolved'].includes(proposal.disposition)) return [];
          return (proposal.semantic_assertions ?? []).flatMap((assertion) => {
            const fact = preparation.qualified_facts.find(
              (item) => item.id === assertion.source_fact_id,
            );
            if (
              !fact ||
              !proposal.fact_refs?.some(
                (claim) => claim.reference === fact.id && claim.digest === artifactDigest(fact),
              )
            )
              return [];
            const dcSide = dcSideWitness(preparation, fact);
            // The first protection review is a source-only base. A nameplate
            // cannot invent pole count, contacts, interruption or a fitted domain.
            const nameplate =
              preparation.preparation_revision === PUBLICATION_AUTHORITY &&
              assertion.target === 'protection.nominal_current' &&
              !assertion.review_required_reasons.length
                ? protectionNameplateMeaning(fact)
                : undefined;
            let meaning: ConsumerMeaning | undefined = nameplate
              ? {
                  target: assertion.target,
                  quantity: 'nominal_current',
                  value: nameplate.value,
                  unit: nameplate.unit,
                  basis: 'nominal',
                  mode: 'all',
                  direction: 'none',
                  domain: 'none',
                  conditions: [],
                  review: 'protection_marking',
                  use: 'reference',
                }
              : (consumerRatingMeaning(
                  fact,
                  assertion,
                  dcSide,
                  preparation.preparation_revision === PUBLICATION_AUTHORITY,
                ) ??
                (assertion.rule.interpreter === ENGINEERING_RATING_INTERPRETER
                  ? engineeringRatingMeaning(fact)
                  : undefined));
            if (
              !meaning &&
              fact.qualifier_version === DETAILED_RATING_ROW &&
              assertion.rule.interpreter === ENGINEERING_RATING_INTERPRETER &&
              assertion.target === 'electrical.discharge_current_a' &&
              assertion.qualifiers.rating_basis === 'continuous' &&
              typeof assertion.normalized_value === 'number' &&
              (assertion.qualifiers.source_conditions ?? []).every((text) =>
                /^(?:(?:max(?:imum)?\.?\s+)?continuous discharge current|(?:(?:battery|performance|electrical) )?specifications)$/i.test(
                  text,
                ),
              )
            ) {
              // Preserve the product rating without inventing a canonical port, a
              // BMS state or a thermal limit. The same authored path asks for its
              // own-terminal scope before creating a consumer draft.
              meaning = {
                target: assertion.target,
                quantity: 'discharge_current',
                value: assertion.normalized_value,
                unit: 'A',
                mode: 'all',
                basis: 'continuous',
                direction: 'output',
                domain: 'dc',
                conditions: [],
                review: 'battery_discharge_terminal',
              };
            }
            if (
              assertion.rule.interpreter === OPERATING_ROW_INTERPRETER &&
              assertion.target === 'thermal.operating_temperature_range_c' &&
              typeof assertion.normalized_value === 'object' &&
              assertion.normalized_value &&
              !Array.isArray(assertion.normalized_value) &&
              typeof assertion.normalized_value.min === 'number' &&
              typeof assertion.normalized_value.max === 'number'
            ) {
              meaning = {
                target: assertion.target,
                quantity: 'ambient_temperature_range',
                value: { min: assertion.normalized_value.min, max: assertion.normalized_value.max },
                unit: 'degC',
                mode: 'all',
                basis: 'operating',
                conditions: [],
                review: 'ambient_point',
              };
            }
            if (
              !meaning &&
              preparation.preparation_revision === PUBLICATION_AUTHORITY &&
              proposal.disposition === 'mapped'
            )
              meaning = scheduleObservation(fact, assertion);
            if (
              !meaning &&
              preparation.preparation_revision === PUBLICATION_AUTHORITY &&
              proposal.disposition === 'mapped'
            )
              meaning = serviceRating(fact, assertion);
            if (
              !meaning ||
              !preparation.qualifications.some((q) =>
                q.facts.some(
                  (row) =>
                    row.id === fact.id && artifactDigest(row) === assertion.source_fact_digest,
                ),
              ) ||
              deterministicSerialize(assertion) !==
                deterministicSerialize(
                  replaySemanticAssertion(fact, preparation.qualified_facts, assertion),
                ) ||
              deterministicSerialize(meaning.value) !==
                deterministicSerialize(assertion.normalized_value)
            )
              return [];
            // A duty-qualified limit must not silently become the default for
            // unspecified use. Only the operator's explicit operating basis or
            // equivalent duty condition can satisfy this applicability premise.
            if (
              ['output_power', 'charge_current', 'discharge_current'].includes(meaning.quantity) &&
              (meaning.basis === 'continuous' || meaning.basis === 'peak') &&
              !meaning.conditions.some((c) => c.key === 'duty')
            ) {
              meaning = {
                ...meaning,
                conditions: [
                  ...meaning.conditions,
                  { key: 'duty', value: meaning.basis, unit: 'text' },
                ],
              };
            }
            interpretations.push({
              proposal_id: proposal.id,
              fact_id: fact.id,
              meaning,
              ...(meaning.review ? { question: reviewQuestions[meaning.review] } : {}),
            });
            // A generic dimension and a local table subject are insufficient
            // to discharge PDF cover, variant-axis or note ownership. Keep
            // the schedule in the comparison index only. The supply reader
            // independently validates title, DOM adjacency and option codes.
            if (
              meaning.review === 'schedule_observation' &&
              fact.qualifier_version !== SUPPLY_SCHEDULE
            )
              return [];
            const roleReview = meaning.review === 'nominal_capacity_observation';
            if (
              (roleReview || meaning.review === 'input_voltage_observation') &&
              preparation.preparation_revision !== PUBLICATION_AUTHORITY
            )
              return [];
            const family =
              meaning.review === 'pv_shared_reference' ||
              meaning.review === 'pv_toleranced_power' ||
              meaning.review === 'shared_charging_current';
            if (
              family &&
              preparation.preparation_revision !== PUBLICATION_REVIEW &&
              preparation.preparation_revision !== PUBLICATION_AUTHORITY
            )
              return [];
            const moduleCurrent = meaning.quantity === 'pv_isc' && !family;
            const literalOnly =
              meaning.review === 'unbound_interval' || meaning.review === 'sided_draw';
            const guarded =
              meaning.review === 'temperature_voc' ||
              meaning.review === 'aggregate_output' ||
              meaning.review === 'restricted_charge_plate' ||
              literalOnly ||
              moduleCurrent ||
              roleReview ||
              family ||
              meaning.review === 'shared_model_cell';
            const envelope = publicationEnvelope(preparation, fact, inspectPending);
            if (!envelope) return [];
            if (
              guarded
                ? proposal.disposition !== 'unresolved' ||
                  assertion.review_required_reasons.length !==
                    (family && meaning.quantity === 'pv_isc' ? 2 : 1) ||
                  proposal.semantic_assertions?.some(
                    (peer) =>
                      deterministicSerialize(peer.normalized_value) !==
                      deterministicSerialize(meaning.value),
                  )
                : proposal.disposition !== 'mapped' ||
                  (!nameplate &&
                    !preparation.bridge.projected_proposal_ids.includes(proposal.id) &&
                    !(
                      envelope.source.publication_pending &&
                      preparation.preparation_revision === PUBLICATION_AUTHORITY &&
                      !assertion.review_required_reasons.length &&
                      preparation.bridge.reviewed_semantic_interpretation.entries.some(
                        (row) => row.proposal_id === proposal.id && row.state === 'automatic',
                      )
                    )) ||
                  (nameplate &&
                    preparation.bridge.reviewed_semantic_interpretation.entries.some(
                      (row) => row.proposal_id === proposal.id && row.state !== 'automatic',
                    ))
            )
              return [];
            const intake = preparation.intake;
            const applicable = fact.metadata.applicability;
            if (
              guarded && !roleReview && !moduleCurrent && !literalOnly
                ? fact.metadata.raw_identifier !== intake.product_model &&
                  fact.metadata.raw_identifier !== intake.manufacturer_part_number
                : applicable.kind === 'exact_product'
                  ? applicable.value !== intake.product_model
                  : !['exact_mpn_or_sku', 'exact_sku'].includes(applicable.kind) ||
                    !intake.manufacturer_part_number ||
                    applicable.value !== intake.manufacturer_part_number
            )
              return [];
            // Exact identity and publisher resolution are checked independently above.
            return [
              {
                id: fact.id,
                proposal_id: proposal.id,
                ...envelope,
                meaning,
                ...(dcSide && meaning.review === 'nominal_dc_side' ? { dcSide } : {}),
                evidence: [
                  ...(fact.evidence ?? []),
                  ...(dcSide?.evidence ?? []),
                  ...(meaning.review === 'contact_plate'
                    ? publicationRatingContext(fact, preparation.qualified_facts).flatMap(
                        (f) => f.evidence ?? [],
                      )
                    : []),
                ],
                ...(meaning.review ? { question: reviewQuestions[meaning.review] } : {}),
              },
            ];
          });
        });
  type Row = (typeof ratings)[number] & {
    milliamperes?: number;
    function_scope?: import('./product-interface-scope.js').ProductInterfaceScope;
    anchor_id?: string;
    declaration?: { capture: string; document: string };
    instruction_conflict?: boolean;
  };
  const result: Row[] = [...ratings];
  // Structural port proposals have no scalar semantic assertion. Preserve
  // the separate operating comparison without promoting a nominal voltage,
  // discharge cutoff or an actual installed operating point.
  if (
    preparation.status === 'review_ready' &&
    preparation.preparation_revision === PUBLICATION_AUTHORITY
  ) {
    for (const { fact, proposal, meaning } of projectedMeasurements(preparation)) {
      const envelope = publicationEnvelope(preparation, fact, inspectPending);
      if (!envelope) continue;
      result.push({
        ...envelope,
        id: fact.id,
        proposal_id: proposal,
        meaning,
        evidence: [...(fact.evidence ?? [])],
        question: scopeQuestions[meaning.review as keyof typeof scopeQuestions],
      });
    }
    const bound = storageInterfaceRange(
      preparation.qualified_facts,
      preparation.proposals,
      preparation.bridge.projected_proposal_ids,
    );
    if (bound) {
      const envelope = publicationEnvelope(preparation, bound.fact, inspectPending);
      if (
        envelope &&
        bound.rows.every(
          (f) =>
            f.metadata.applicability.value ===
            (f.metadata.applicability.kind === 'exact_product'
              ? preparation.intake.product_model
              : preparation.intake.manufacturer_part_number),
        )
      ) {
        const meaning: ConsumerMeaning = {
          target: 'electrical.operating_voltage_range_v',
          quantity: 'operating_voltage_range',
          basis: 'operating',
          mode: 'all',
          domain: 'dc',
          direction: 'bidirectional',
          value: bound.value,
          unit: 'V',
          conditions: [],
          review: 'battery_terminal',
        };
        result.push({
          ...envelope,
          id: bound.fact.id,
          proposal_id: bound.proposal.id,
          meaning,
          evidence: bound.rows.flatMap((f) => f.evidence ?? []),
          question:
            'Confirm the DC operating interval for this battery interface. Charge settings, shutdown thresholds and fitted terminal observations remain separate.',
        });
      }
    }
  }
  if (
    preparation.status === 'review_ready' &&
    preparation.preparation_revision === PUBLICATION_AUTHORITY
  ) {
    for (const anchor of ratings) {
      if (anchor.meaning.review !== 'protection_marking') continue;
      const claim = preparation.qualified_facts.find((f) => f.id === anchor.id);
      const doc = preparation.document_extractions.find(
        (d) => artifactDigest(d) === claim?.document_extraction?.digest,
      );
      if (!doc || !claim) continue;
      for (const row of protectionObservations(doc, claim)) {
        const { meaning, locator, evidence, literal, question } = row;
        const key = artifactDigest({
          version: 'protection-observation.v1',
          anchor: anchor.id,
          meaning,
          evidence,
        }).slice(7, 31);
        result.push({
          ...anchor,
          id: 'observation.' + key,
          anchor_id: anchor.id,
          proposal_id: 'observation-proposal.' + key,
          meaning,
          proof: { ...anchor.proof, locator },
          evidence,
          literal,
          question,
        });
      }
    }
    for (const scope of productInterfaceScopes(preparation)) {
      const contact = scope.role === 'disconnect';

      const doc = preparation.document_extractions.find(
        (d) =>
          d.source_capture.digest === scope.capture_digest &&
          artifactDigest(d) === scope.document_digest,
      );
      if (doc?.status === 'extracted') {
        const compact = compactSpecification(
          doc.blocks,
          preparation.intake.product_model,
          preparation.intake.manufacturer_part_number,
          doc,
        );
        if (compact && compact.role === scope.role) {
          const envelope = declarationEnvelope(
            preparation,
            scope.capture_digest,
            scope.document_digest,
            compact.evidence[1]!.locator,
            compact.evidence[0]!.locator,
            inspectPending,
          );
          if (envelope) {
            // One identity and function, independent of any scalar anchor.
            // Competing interpreters must not duplicate the same publication rows.
            const key = artifactDigest({ version: 'compact-specification.v1', scope }).slice(7, 31);
            const declaration = { capture: scope.capture_digest, document: scope.document_digest };
            for (const statement of compact.statements) {
              const id = key + '.' + statement.meaning.quantity;
              result.push({
                id: 'statement.' + id,
                proposal_id: 'statement-proposal.' + id,
                anchor_id: 'declaration.' + key,
                declaration,
                source: envelope.source,
                declared_publisher: envelope.source.publisher,
                proof: { ...envelope.proof, locator: statement.locator },
                ...statement,
              });
            }
          }
          continue;
        }
      }
      if (!contact && !['battery', 'solar_charge_controller', 'charger'].includes(scope.role))
        continue;
      // The anchor witnesses identity, publisher and edition only. Re-read
      // the instruction from its own locators in the identical extraction.
      const anchor = ratings.find(
        (x) =>
          x.source.content_digest === scope.digest &&
          (contact ? x.meaning.review === 'contact_plate' : x.source.document_revision) &&
          preparation.qualified_facts.some(
            (f) =>
              f.id === x.id &&
              f.source_capture.digest === scope.capture_digest &&
              f.document_extraction?.digest === scope.document_digest,
          ),
      );
      if (!doc || (!contact && !anchor)) continue;
      for (const statement of contact
        ? switchVoltage(doc, scope, preparation.intake.product_model)
        : chargingPassages(
            doc.blocks,
            scope,
            anchor!.source.model,
            preparation.intake.manufacturer_part_number,
          )) {
        const { meaning, literal, locator, evidence, conflict } = statement;
        const direct =
          !anchor && contact && scope.evidence[2]
            ? declarationEnvelope(
                preparation,
                scope.capture_digest,
                scope.document_digest,
                scope.evidence[2].locator,
                locator,
                inspectPending,
              )
            : undefined;
        const origin = anchor ?? direct;
        if (!origin) continue;
        const key = artifactDigest({
          version: 'charging-instruction.v1',
          capture: scope.capture_digest,
          document: scope.document_digest,
          model: origin.source.model,
          role: scope.role,
          meaning,
          evidence,
          conflict: !!conflict,
        }).slice(7, 31);
        const id = 'instruction.' + key;
        const question = conflict
          ? contact
            ? 'Which model and contact state does the following passage qualify? Retain the literal voltage only. Resolve the continuation before comparing a circuit.'
            : 'Competing instructions for the same condition. Retain the dispute without engineering credit.'
          : scopeQuestions[meaning.review as keyof typeof scopeQuestions];
        result.push({
          id,
          ...(anchor
            ? { anchor_id: anchor.id }
            : { declaration: { capture: scope.capture_digest, document: scope.document_digest } }),
          proposal_id: 'instruction-proposal.' + key,
          source: origin.source,
          declared_publisher: anchor?.declared_publisher ?? origin.source.publisher,
          proof: { ...origin.proof, locator },
          meaning,
          literal,
          evidence,
          question,
          ...(conflict ? { instruction_conflict: true } : {}),
        });
      }
    }
  }
  return { interpretations, ratings: result };
}

export interface PreparedRatingSelection {
  fact_id: string;
  interpretation?: { scope: ReviewScope; rationale: string };
}

/** Reference conditions are separate source assertions consumed by the array
 * evaluator. The same footnote can serve several measurements. Its identity
 * is the exact model, capture and passage, independent of the chosen measurement or
 * selection order. Two different notes cannot fill one module reference set.
 */
function moduleReference(
  row: ReturnType<typeof preparedEngineeringRatings>[number],
  captureDigest?: string,
) {
  const notes = new Map(
    row.evidence.flatMap((e) => {
      if (
        e.role !== 'qualifier' ||
        !e.locator?.path ||
        !e.text ||
        e.source_reference?.kind !== 'source_capture' ||
        e.source_reference.digest !== captureDigest
      )
        return [];
      const point = referenceCondition(e.text);
      const values = point
        ? { irradiance: point.irradiance_w_m2, temperature: point.cell_c, spectrum: point.spectrum }
        : row.meaning.review === 'pv_shared_reference'
          ? sharedModuleReference(e.text)
          : declaredStc(e.text);
      if (!values) return [];
      const witness = {
        model: row.source.model,
        captureDigest,
        locator: e.locator.path,
        text: e.text,
      };
      return [[artifactDigest(witness), { ...witness, values }] as const];
    }),
  );
  // A one-line note and the qualified reconstruction can be the same item.
  if (notes.size !== 1) throw Error('PV reference requires one exact source declaration');
  const [identity, note] = [...notes][0]!;
  const proof = { ...row.proof, locator: note.locator };
  const { temperature, irradiance, spectrum } = note.values;
  const references = [
    ['reference_module_temperature', 'module_temperature_c', temperature, 'degC'],
    ['reference_irradiance', 'irradiance_w_m2', irradiance, 'W/m2'],
    ['reference_spectrum', 'spectrum', spectrum, 'text'],
  ] as const;
  const conditions = row.meaning.conditions;
  if (
    conditions.length !== references.length ||
    !references.every(([, key, value, unit]) =>
      conditions.some((c) => c.key === key && c.value === value && c.unit === unit),
    )
  )
    throw Error('PV measurement and printed reference conditions disagree');
  const facts = references.map(([quantity, , value, unit]): SourceGroundedFact => ({
    id: 'prepared-reference.' + artifactDigest({ identity, quantity }).slice(7, 31),
    source_id: row.source.id,
    quantity,
    basis: 'descriptive',
    mode: 'all',
    direction: 'none',
    electrical_domain: 'none',
    locator: proof.locator,
    context_digest: proof.context_digest,
    original: {
      value: deterministicSerialize(value),
      unit,
      presentation: 'source_value_reconstruction',
      source_literal: note.text,
    },
    normalized: { value, unit },
    normalization: 'identity',
    conditions: [],
    unresolved_conditions: [],
    disposition: 'typed_consumer',
  }));
  return { identity, proof, facts };
}

// The same prepared row can yield several distinct engineering quantities.
/** Copies only production-owned values/conditions into the existing authored
 * contract. The caller answers the exact printed scope question and uses the
 * normal fact review, admission and separate engineering verification steps. */
export function bindPreparedEngineeringRatings(
  preparation: ProductionIngestWorkflowResult,
  selected: readonly PreparedRatingSelection[],
  replay?: LocalInterpretation,
  inspectPending = false,
) {
  if (new Set(selected.map((row) => row.fact_id)).size !== selected.length)
    throw Error('Duplicate prepared engineering rating');
  const previews = preparedEngineeringRatings(preparation, replay, inspectPending);
  const references = new Map<string, ReturnType<typeof moduleReference>>();
  const decisions = selected.map(({ fact_id, interpretation }) => {
    const matches = previews.filter((item) => item.id === fact_id);
    if (matches.length !== 1)
      throw Error('Prepared engineering rating is no longer uniquely available: ' + fact_id);
    const row = matches[0]!;
    const m = row.meaning;
    if (
      m.review
        ? interpretation?.scope !== m.review || !interpretation.rationale.trim()
        : interpretation !== undefined
    )
      throw Error(row.question ?? 'This rating has no unresolved scope question');
    const source = row.source;
    const make = (
      quantity: string,
      value: ConsumerMeaning['value'],
      basis: SourceGroundedFact['basis'],
    ): SourceGroundedFact => ({
      id: preparedRatingFactId(row.id, quantity),
      source_id: source.id,
      quantity,
      basis,
      mode: m.mode,
      direction: m.direction ?? (m.review === 'ambient_point' ? 'none' : 'unknown'),
      electrical_domain: m.domain ?? (m.review === 'ambient_point' ? 'none' : 'unknown'),
      locator: row.proof.locator,
      context_digest: source.content_digest,
      original: {
        value: deterministicSerialize(value),
        unit: m.unit,
        presentation: 'source_value_reconstruction',
        source_literal: row.literal,
      },
      normalized: { value, unit: m.unit },
      normalization: 'identity',
      conditions: m.conditions,
      unresolved_conditions: [],
      disposition:
        m.quantity === 'peak_efficiency_greater_than' || m.domain === 'unknown'
          ? 'retained_source_fact'
          : 'typed_consumer',
    });
    const facts = [make(m.quantity, m.value, m.basis)];
    if (row.milliamperes !== undefined) {
      facts[0]!.original.unit = 'mA';
      facts[0]!.original.value = deterministicSerialize(row.milliamperes);
      facts[0]!.normalization = 'ma_to_a';
    }
    if (m.quantity === 'visual_observation') {
      facts[0]!.engineering_use = 'source_support_only';
      facts[0]!.disposition = 'retained_source_fact';
    }
    if (row.instruction_conflict) {
      facts[0]!.disposition = 'evidence_ambiguity';
      facts[0]!.engineering_use = 'source_support_only';
      facts[0]!.unresolved_conditions = [row.question!];
    }
    if (
      m.review === 'converter_plate' ||
      m.review === 'contact_plate' ||
      m.review === 'converter_adjustment' ||
      m.review === 'converter_window' ||
      m.review === 'schedule_observation' ||
      m.review === 'temperature_observation' ||
      m.review === 'nominal_capacity_observation' ||
      m.review === 'input_voltage_observation' ||
      m.review === 'unbound_interval' ||
      m.review === 'sided_draw'
    ) {
      facts[0]!.disposition = 'retained_source_fact';
      facts[0]!.engineering_use = 'source_support_only';
      if (m.review === 'sided_draw' || m.review === 'unbound_interval')
        facts[0]!.unresolved_conditions = [
          scopeQuestions[m.review],
          ...row.evidence.flatMap((e) => (e.role === 'qualifier' && e.text ? [e.text] : [])),
        ];
      facts[0]!.scope = {
        version: 'source-scope.v1',
        use: 'declared',
        explanations: [],
        restrictions: [
          {
            // The continuous single DC contact declaration supports a literal
            // screen only. Timed contact rows still require a duty model.
            reason:
              (m.review === 'contact_plate' && m.quantity === 'contact_current') ||
              ['converter_plate', 'converter_adjustment', 'converter_window'].includes(m.review)
                ? 'marking_only'
                : 'unsupported_use',
            detail: scopeQuestions[m.review],
          },
        ],
      };
    }
    if (m.publication_notes?.length) {
      const point = facts[0]!;
      point.scope = {
        ...(point.scope ?? { version: 'source-scope.v1', use: 'declared', restrictions: [] }),
        explanations: m.publication_notes,
      };
    }
    if (m.review === 'protection_marking') {
      facts[0]!.disposition = 'retained_source_fact';
      // Reviewed publication properties are individually scoped by the later
      // source snapshot and explicit protection role. A standalone marking
      // without separate device evidence remains support only.
      const companion = previews.some(
        (t) =>
          t.anchor_id === (row.anchor_id ?? row.id) &&
          t.meaning.quantity === 'device_function' &&
          selected.some((s) => s.fact_id === t.id),
      );
      if (
        !companion ||
        ![
          'nominal_current',
          'voltage_rating',
          'protected_poles',
          'occupied_poles',
          'holder_geometry',
          'fuse_class',
          'trip_characteristic',
        ].includes(m.quantity)
      ) {
        facts[0]!.engineering_use = 'source_support_only';
        facts[0]!.scope = {
          version: 'source-scope.v1',
          use: 'declared',
          explanations: [
            'Device marking only. Contact topology and interruption require independent evidence.',
          ],
          // Absence of role approval is not a source condition on a device
          // description. Keep these descriptive premises support-only even
          // after a reviewer confirms the literal marking.
          restrictions:
            companion &&
            ['device_function', 'fuse_series', 'recommended_fuse_series'].includes(m.quantity)
              ? []
              : [
                  {
                    reason: 'unsupported_use',
                    detail:
                      'No typed protection role or physical contact assignment has been reviewed.',
                  },
                ],
        };
      }
    }
    if (m.review === 'pv_nameplate' || m.review === 'pv_toleranced_power') {
      // These citations may be confirmed independently. They must never
      // populate the engineering profile or silently shed a tolerance.
      const point = facts[0]!;
      point.engineering_use = 'source_support_only';
      point.disposition = 'retained_source_fact';
      point.unresolved_conditions =
        m.review === 'pv_toleranced_power'
          ? row.evidence.flatMap((e) => (e.role === 'qualifier' && e.text ? [e.text] : []))
          : [scopeQuestions.pv_nameplate];
    }
    if (m.review === 'restricted_charge_plate') {
      // The rating can reject an excessive request. Contradictory temperature
      // endpoints cannot supply a numerical thermal envelope or permission.
      const restriction = make('charge_operating_restrictions', m.value, 'descriptive');
      restriction.disposition = 'retained_source_fact';
      restriction.engineering_use = 'source_support_only';
      restriction.unresolved_conditions = [
        scopeQuestions.restricted_charge_plate,
        ...row.evidence.flatMap((e) => (e.role === 'qualifier' && e.text ? [e.text] : [])),
      ];
      restriction.scope = {
        version: 'source-scope.v1',
        use: 'declared',
        restrictions: [
          { reason: 'source_conflict', detail: scopeQuestions.restricted_charge_plate },
        ],
        explanations: [],
      };
      facts.push(restriction);
    }
    const dcSide = row.dcSide;
    if (dcSide) {
      // The second table supplies direction and domain. Keep its assertion
      // separate, so withdrawal of either premise removes class credit.
      const side = make(
        'dc_' + dcSide.direction + '_class_witness',
        Number(dcSide.literal),
        'descriptive',
      );
      side.locator = dcSide.locator;
      side.original.source_literal = dcSide.literal;
      facts.push(side);
    }
    if (m.nominal !== undefined) facts.push(make('output_voltage_nominal', m.nominal, 'nominal'));
    if (m.quantity === 'no_load_current_less_than' && typeof m.value === 'number') {
      facts[0]!.normalization = 'a_to_ma';
      facts[0]!.normalized = { value: m.value * 1000, unit: 'mA' };
    }
    const reference =
      (m.review === 'pv_reference' || m.review === 'pv_shared_reference') &&
      preparation.status === 'review_ready'
        ? moduleReference(
            row,
            preparation.qualified_facts.find((f) => f.id === row.id)?.source_capture.digest,
          )
        : undefined;
    if (reference) references.set(reference.identity, reference);
    return {
      ...row,
      ...(interpretation ? { interpretation } : {}),
      ...(reference ? { reference_fact_ids: reference.facts.map((f) => f.id) } : {}),
      facts,
    };
  });
  if (references.size > 1)
    throw Error('Distinct PV source declarations require separate module drafts');
  const shared = [...references.values()];
  // One authorized capture may furnish several selected rows, each carrying
  // its own issuer witness. Keep an actual selected fact deterministically.
  const sources = new Map<string, SourceGroundedDraft['sources'][number]>();
  for (const { source } of decisions) {
    const existing = sources.get(source.id);
    if (
      existing &&
      (existing.publisher !== source.publisher ||
        existing.distribution_binding?.publication_digest !==
          source.distribution_binding?.publication_digest ||
        existing.document_revision !== source.document_revision ||
        existing.site_label_binding?.publisher_locator !==
          source.site_label_binding?.publisher_locator ||
        existing.issuer_binding?.publisher_locator !== source.issuer_binding?.publisher_locator)
    )
      throw Error('Competing publication proofs for one source');
    const prior = existing?.issuer_binding ?? existing?.site_label_binding;
    const binding = source.issuer_binding ?? source.site_label_binding;
    if (!prior || (binding && binding.fact_digest < prior.fact_digest))
      sources.set(source.id, source);
  }
  return {
    sources: [...sources.values()],
    proofs: [
      ...new Map(
        [
          ...decisions,
          ...shared,
          ...decisions.flatMap((row) =>
            row.dcSide ? [{ proof: { ...row.proof, locator: row.dcSide.locator } }] : [],
          ),
        ].map((row) => [row.proof.source_id + ' ' + row.proof.locator, row.proof]),
      ).values(),
    ],
    facts: [...decisions, ...shared].flatMap((row) => row.facts),
    decisions,
  };
}
