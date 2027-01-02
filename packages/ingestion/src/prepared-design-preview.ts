import { productReviewPlan, composePreparedConsumerDraft } from './prepared-consumer-review.js';
import { proposedProtection, validateComponentLibraryRecord } from '@expedition/engineering-core';
import { authoredSourceInventory } from './authored-source-inventory.js';
import { validateAuthoredDraftProposal } from './source-grounded-authoring.js';
import {
  projectAuthoredFunctionalComponent,
  projectAuthoredComponent,
} from './authored-component-projection.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';

// The only export is a read-only comparison. No operator selection, draft,
// approval or credential can be retrieved from this preview. Recompose each
// publication independently, without filling missing ports from its siblings.
export function previewPreparedDesign(
  p: ProductionIngestWorkflowResult,
  withdrawQuantities: readonly string[] = [],
  comparison?: import('./prepared-consumer-review.js').InterpretationComparison,
) {
  const { groups, evidence, interpretation, evidence_reconciliation } = productReviewPlan(
    p,
    comparison,
  );
  return {
    evidence_reconciliation,
    evidence,
    ...(interpretation ? { interpretation } : {}),
    groups,
    alternatives: groups.map((group) => {
      const source = {
        publication: group.digest,
        group: group.id,
        role: group.role,
        edition: group.edition,
      };
      if (
        (group.source_only && !group.ratings.some((r) => r.quantity === 'device_function')) ||
        (group.retention_hold && !group.publication_pending)
      )
        return {
          ...source,
          hold: group.retention_hold ?? 'Reference marking has no engineering role',
        };
      const withdrawn = group.ratings.filter(
        (r) => withdrawQuantities.includes(r.quantity) || comparison?.withdraw_ids?.includes(r.id),
      );
      const ratings = group.ratings.filter((r) => !withdrawn.includes(r));
      if (
        !ratings.length &&
        (!(group.function_only || group.independent_function) ||
          withdrawQuantities.includes('supported_function'))
      )
        return {
          ...source,
          withdrawn,
          hold: 'No remaining supporting statement in this publication group',
        };
      const retain = ratings.filter((r) => r.requires_port).map((r) => r.id);
      const rationale =
        'Provisional source comparison only. No human decision or terminal selection.';
      const request = {
        expected_job_version: 'read-only',
        group_id: group.id,
        ...(!ratings.length ? { confirm_function_only: true as const } : {}),
        rating_ids: ratings.map((x) => x.id),
        port_ids: [],
        rationale,
        withheld_reason: rationale,
        ...(retain.length ? { retain_unbound_ids: retain } : {}),
      };
      try {
        const proposal = composePreparedConsumerDraft(
          p,
          request,
          authoredSourceInventory([p]),
          comparison?.replay,
          comparison?.inspect_pending,
        );
        // Pending publication is inspection-only. The same content-bound
        // source checks run here. The ordinary import always rejects it.
        const { draft } = validateAuthoredDraftProposal(
          proposal,
          p,
          [],
          group.publication_pending ? 'inspection' : undefined,
        );
        const captureHold = group.publication_pending ? group.retention_hold : undefined;
        if (group.source_only) {
          const suggestion = proposedProtection(draft);
          if (!suggestion)
            return {
              ...source,
              hold: 'No explicit protection function for the selected evidence.',
            };
          const record: ReturnType<typeof projectAuthoredComponent> = {
            ...projectAuthoredComponent(draft),
            category: 'protection',
            product_role: suggestion.role,
            ...suggestion.topology,
          };
          const validation = validateComponentLibraryRecord(record);
          if (!validation.ok) throw Error(validation.errors.join(', '));
          return {
            ...source,
            record,
            withdrawn,
            proposal: suggestion,
            ...(captureHold ? { publication_hold: captureHold } : {}),
            hold: suggestion.topology
              ? 'Logical contacts only. Require independent source review, role, duty, protective performance and installation.'
              : 'Require ' + suggestion.missing.join(', '),
          };
        }
        const record =
          (group.function_only && !group.logical?.length) ||
          (group.role === 'monitor' &&
            group.logical &&
            !group.logical.length &&
            !group.ports.length)
            ? projectAuthoredComponent(draft, 'independent-members')
            : projectAuthoredFunctionalComponent(draft);
        if (record.verification_status !== 'unverified')
          throw Error('Unexpected authority on design preview');
        return {
          ...source,
          withdrawn,
          record,
          ...(captureHold ? { publication_hold: captureHold } : {}),
        };
      } catch (error) {
        return { ...source, withdrawn, hold: String(error) };
      }
    }),
  };
}
