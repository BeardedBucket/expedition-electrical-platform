export type MaintenancePermission =
  | 'ingestion.prepare'
  | 'source.review'
  | 'product.review'
  | 'canonical.reconcile'
  | 'canonical.admit'
  | 'canonical.amend'
  | 'canonical.verify'
  | 'canonical.retire';

const permissionsByRole = {
  ingestion_worker: ['ingestion.prepare'],
  source_reviewer: ['source.review'],
  product_reviewer: ['product.review'],
  corpus_maintainer: [
    'canonical.reconcile',
    'canonical.admit',
    'canonical.amend',
    'canonical.retire',
  ],
  engineering_verifier: ['canonical.verify'],
} as const satisfies Record<string, readonly MaintenancePermission[]>;

export interface MaintenanceResource {
  readonly kind: 'job' | 'component';
  readonly id: string;
}

export interface MaintenancePrincipal {
  readonly id: string;
  readonly kind: 'human' | 'automation';
  readonly auditLabel: string;
}

export interface MaintenanceGrant {
  readonly principalId: string;
  readonly role: keyof typeof permissionsByRole;
  readonly resource: { readonly kind: MaintenanceResource['kind']; readonly id?: string };
}

export class MaintenanceAccessDenied extends Error {}

/** Construct once inside a trusted corpus deployment. Only its authenticated
 * adapter resolves a principal ID. Grants and roles never come from the request
 * body or canonical data. The capability protects application entrypoints,
 * not arbitrary code executing with the host process's filesystem privileges. */
export function createMaintenanceAuthority(configuration: {
  corpusId: string;
  principals: readonly MaintenancePrincipal[];
  grants: readonly MaintenanceGrant[];
}) {
  const config = structuredClone(configuration);
  const principals = new Map(config.principals.map((principal) => [principal.id, principal]));
  if (
    !config.corpusId.trim() ||
    principals.size !== config.principals.length ||
    config.principals.some(
      (p) => !p.id.trim() || !p.auditLabel.trim() || !['human', 'automation'].includes(p.kind),
    ) ||
    config.grants.some(
      (grant) =>
        !principals.has(grant.principalId) ||
        !Object.hasOwn(permissionsByRole, grant.role) ||
        !['job', 'component'].includes(grant.resource.kind) ||
        grant.resource.id === '',
    )
  )
    throw new TypeError('Invalid trusted corpus maintenance configuration.');

  return Object.freeze({
    corpusId: config.corpusId,
    require(
      principalId: string | undefined,
      permission: MaintenancePermission,
      resource: MaintenanceResource,
    ): Readonly<MaintenancePrincipal> {
      const principal = principalId === undefined ? undefined : principals.get(principalId);
      if (
        !principal ||
        (principal.kind === 'automation' && permission !== 'ingestion.prepare') ||
        !config.grants.some(
          (grant) =>
            grant.principalId === principal.id &&
            grant.resource.kind === resource.kind &&
            (grant.resource.id === undefined || grant.resource.id === resource.id) &&
            (permissionsByRole[grant.role] as readonly MaintenancePermission[]).includes(
              permission,
            ),
        )
      )
        throw new MaintenanceAccessDenied('Trusted scoped maintenance authorization required.');
      return Object.freeze({ ...principal });
    },
  });
}

export type MaintenanceAuthority = ReturnType<typeof createMaintenanceAuthority>;
