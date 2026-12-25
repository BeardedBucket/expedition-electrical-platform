// Historical generation selectors are explicit. Unknown future generations
// cannot inherit a capability by numeric coincidence.
export type EngineeringGeneration =
  5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24;
export type PreparationRevision = `engineering-ingestion-contract.v${EngineeringGeneration}`;
export function supportsPreparation(revision: string | undefined, minimum: EngineeringGeneration) {
  const parsed = /^engineering-ingestion-contract\.v([1-9]\d*)$/.exec(revision ?? '');
  return !!parsed && Number(parsed[1]) >= minimum && Number(parsed[1]) <= 24;
}

// Use the same selector for review previews and subsequent admission.
export function projectionForPreparation(revision?: string) {
  return supportsPreparation(revision, 24)
    ? 'independent-members'
    : supportsPreparation(revision, 6)
      ? 'independent-battery-members'
      : 'historical';
}
