import { passportDigest } from './portable-json.js';
import type { PassportStatus } from './engineering-passport-contracts.js';

/** The publisher describes its own test arrangement. These conditions must be
 * reviewed against the publication before the record is verified. A fitted
 * circuit or its coverage digest is never a publication condition. */
export interface PublishedDcTestArrangement {
  readonly id: string;
  readonly conditions: readonly {
    readonly id: string;
    readonly statement: string;
  }[];
}

/** The project reviewer associates a specific published test arrangement with
 * two exact reconstructed studies. The project premise commits to the whole
 * review, including the individually identified installation evidence. */
export interface InstalledDcArrangementAssociation {
  readonly version: 'installed-dc-arrangement-association.v1';
  readonly publication_digest: string;
  readonly fitted_arrangement_digest: string;
  readonly condition_evidence: readonly {
    readonly condition_id: string;
    readonly evidence_reference: string;
    readonly applicability: 'confirmed' | 'incompatible' | 'unresolved';
  }[];
}

export function assessTestedDcArrangementAssociation(
  publication: { readonly tested_arrangement: PublishedDcTestArrangement },
  fittedDigest: string,
  association: InstalledDcArrangementAssociation | undefined,
  reviewedAssociationDigest: string | undefined,
): PassportStatus {
  if (!association || !reviewedAssociationDigest) return 'unresolved';
  if (
    association.version !== 'installed-dc-arrangement-association.v1' ||
    association.publication_digest !== passportDigest(publication) ||
    association.fitted_arrangement_digest !== fittedDigest ||
    reviewedAssociationDigest !== passportDigest(association)
  )
    return 'blocked';
  const conditions = publication.tested_arrangement.conditions;
  const conditionIds = new Set(conditions.map(({ id }) => id));
  const evidence = new Map(
    association.condition_evidence.map((member) => [member.condition_id, member]),
  );
  if (
    !publication.tested_arrangement.id.trim() ||
    !conditions.length ||
    conditionIds.size !== conditions.length ||
    conditions.some(({ id, statement }) => !id.trim() || !statement.trim()) ||
    evidence.size !== association.condition_evidence.length ||
    association.condition_evidence.some(({ condition_id }) => !conditionIds.has(condition_id))
  )
    return 'blocked';
  if (
    association.condition_evidence.some(
      ({ applicability, evidence_reference }) =>
        applicability === 'incompatible' && evidence_reference.trim(),
    )
  )
    return 'blocked';
  return conditions.every(({ id }) => {
    const member = evidence.get(id);
    return member?.applicability === 'confirmed' && !!member.evidence_reference.trim();
  })
    ? 'satisfied'
    : 'unresolved';
}
