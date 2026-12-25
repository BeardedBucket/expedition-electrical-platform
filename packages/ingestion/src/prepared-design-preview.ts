import { productReviewPlan, composePreparedConsumerDraft } from './prepared-consumer-review.js';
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
  const { groups, evidence, interpretation } = productReviewPlan(p, comparison);
  return {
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
      if (group.source_only || group.retention_hold)
        return {
          ...source,
          hold: group.retention_hold ?? 'Reference marking has no engineering role',
        };
      const withdrawn = group.ratings.filter((r) => withdrawQuantities.includes(r.quantity));
      const ratings = group.ratings.filter((r) => !withdrawn.includes(r));
      if (
        !ratings.length &&
        (!group.function_only || withdrawQuantities.includes('supported_function'))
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
        ...(group.function_only ? { confirm_function_only: true as const } : {}),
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
        );
        const { draft } = validateAuthoredDraftProposal(proposal, p);
        const record = group.function_only
          ? projectAuthoredComponent(draft, 'independent-members')
          : projectAuthoredFunctionalComponent(draft);
        if (record.verification_status !== 'unverified')
          throw Error('Unexpected authority on design preview');
        return { ...source, withdrawn, record };
      } catch (error) {
        return { ...source, withdrawn, hold: String(error) };
      }
    }),
  };
}
