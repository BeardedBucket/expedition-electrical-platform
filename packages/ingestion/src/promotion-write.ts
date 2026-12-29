import { assertActiveStorage } from './recovery-boundary.js';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { access, readdir, readFile, writeFile, link, lstat, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, win32 } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { JsonObject } from './contracts.js';
import {
  canonicalIdentityCollision,
  canonicalProposalSchemaIssues,
  canonicalProposalSchemaValid,
  type PromotionIssue,
  type PromotionResult,
} from './promotion.js';

export type CanonicalWriteStatus = 'written' | 'dry_run' | 'blocked' | 'invalid';

export type CanonicalWriteIssueCode =
  | 'write_not_authorized'
  | 'write_path_invalid'
  | 'write_target_missing'
  | 'promotion_already_exists'
  | 'promotion_invalid_component'
  | 'write_failed';

export interface CanonicalWriteRequest {
  readonly promotion: PromotionResult;
  readonly destinationRoot: string;
  readonly filename?: string;
  readonly write?: boolean;
  readonly overwrite?: boolean;
  readonly catalogComponents?: readonly JsonObject[];
}

export interface CanonicalWriteResult {
  readonly status: CanonicalWriteStatus;
  readonly issues: readonly PromotionIssue[];
  readonly path?: string;
  readonly proposal?: JsonObject;
  readonly audit?: PromotionResult['audit'];
  readonly serialized?: string;
  readonly schema_valid: boolean;
  readonly collision: boolean;
}

const writeIssue = (
  code: CanonicalWriteIssueCode,
  path: string,
  message: string,
): PromotionIssue => ({ code: code as PromotionIssue['code'], path, message });

const expectedFilenameFor = (proposal: JsonObject): string => `${String(proposal.id)}.yaml`;

const safeCanonicalPath = (
  destinationRoot: string,
  filename: string,
): { path?: string; issue?: PromotionIssue } => {
  if (
    !filename ||
    isAbsolute(filename) ||
    win32.isAbsolute(filename) ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename === '.' ||
    filename === '..'
  )
    return {
      issue: writeIssue(
        'write_path_invalid',
        'filename',
        'Canonical filename must be a single safe filename.',
      ),
    };
  const root = resolve(destinationRoot);
  const target = resolve(root, filename);
  const withinRoot = relative(root, target);
  if (!withinRoot || withinRoot.startsWith('..') || isAbsolute(withinRoot))
    return {
      issue: writeIssue(
        'write_path_invalid',
        'filename',
        'Canonical destination must remain inside data/components.',
      ),
    };
  return { path: target };
};

const proposalFrom = (promotion: PromotionResult): JsonObject | undefined =>
  promotion.status === 'success' ? promotion.proposal : undefined;

export const serializeCanonicalComponent = (proposal: JsonObject): string =>
  // Shared in-memory source witnesses are portable values. With sorted keys,
  // reusing their YAML anchors can place an alias before its definition.
  stringifyYaml(proposal, { sortMapEntries: true, aliasDuplicateObjects: false });

// The admission ticket is generated and saved by the job service before
// dispatch. A matching filename or hash alone cannot show who created an
// existing file. The private, same-directory link is a creation witness.
// Publish only completely written bytes. Never repair or overwrite a collision.
function witness(path: string, ticket: string) {
  if (!/^[0-9a-f-]{36}$/.test(ticket)) throw Error('Invalid admission ticket');
  return path + '.' + ticket + '.admitting';
}
export async function isOurAdmission(path: string, ticket: string, serialized: string) {
  try {
    const a = await lstat(path, { bigint: true }),
      b = await lstat(witness(path, ticket), { bigint: true });
    return (
      a.isFile() &&
      b.isFile() &&
      a.ino !== 0n &&
      a.ino === b.ino &&
      a.dev === b.dev &&
      (await readFile(path, 'utf8')) === serialized
    );
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}
export async function releaseAdmissionWitness(path: string, ticket: string) {
  assertActiveStorage(dirname(path));
  const mark = witness(path, ticket);
  try {
    const b = await lstat(mark, { bigint: true }),
      a = await lstat(path, { bigint: true });
    if (!a.isFile() || !b.isFile() || a.ino === 0n || b.ino !== a.ino || b.dev !== a.dev)
      throw Error('Admission witness no longer matches');
    await rm(mark);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}
async function publishAdmission(path: string, serialized: string, ticket: string) {
  const mark = witness(path, ticket);
  const draft = mark + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(draft, serialized, { encoding: 'utf8', flag: 'wx' });
    try {
      await link(draft, mark);
    } catch (e) {
      if (
        (e as NodeJS.ErrnoException).code !== 'EEXIST' ||
        !(await lstat(mark)).isFile() ||
        (await readFile(mark, 'utf8')) !== serialized
      )
        throw e;
    }
  } finally {
    await rm(draft, { force: true });
  }
  await link(mark, path);
}

export const writeCanonicalComponent = async (
  request: CanonicalWriteRequest,
  ticket?: string,
): Promise<CanonicalWriteResult> => {
  if (request.write) assertActiveStorage(request.destinationRoot);
  const proposal = proposalFrom(request.promotion);
  if (!proposal)
    return {
      status: request.promotion.status === 'invalid' ? 'invalid' : 'blocked',
      issues: request.promotion.issues,
      schema_valid: false,
      collision: false,
    };

  const filename = request.filename ?? expectedFilenameFor(proposal);
  if (filename !== expectedFilenameFor(proposal))
    return {
      status: 'blocked',
      issues: [
        writeIssue(
          'write_path_invalid',
          'filename',
          `Canonical filename must be '${expectedFilenameFor(proposal)}'.`,
        ),
      ],
      proposal,
      audit: request.promotion.audit,
      schema_valid: false,
      collision: false,
    };
  const safePath = safeCanonicalPath(request.destinationRoot, filename);
  if (safePath.issue)
    return {
      status: 'blocked',
      issues: [safePath.issue],
      proposal,
      audit: request.promotion.audit,
      schema_valid: false,
      collision: false,
    };
  const targetPath = safePath.path;
  if (!targetPath) throw new Error('Canonical path resolution did not produce a destination path.');

  const collision = canonicalIdentityCollision(proposal, request.catalogComponents ?? []);
  const issues: PromotionIssue[] = collision
    ? [
        writeIssue(
          'promotion_already_exists',
          'catalogComponents',
          `A canonical component already exists for '${String(proposal.id)}'.`,
        ),
      ]
    : [];
  if (collision)
    return {
      status: 'blocked',
      issues,
      path: safePath.path,
      proposal,
      audit: request.promotion.audit,
      schema_valid: false,
      collision,
    };

  try {
    await access(targetPath);
    if (
      ticket &&
      request.write === true &&
      !request.overwrite &&
      canonicalProposalSchemaValid(proposal)
    ) {
      const serialized = serializeCanonicalComponent(proposal);
      if (await isOurAdmission(targetPath, ticket, serialized))
        return {
          status: 'written',
          issues: [],
          path: targetPath,
          proposal,
          audit: request.promotion.audit,
          serialized,
          schema_valid: true,
          collision: false,
        };
    }
    return {
      status: 'blocked',
      issues: [
        writeIssue(
          'promotion_already_exists',
          'path',
          `Canonical file already exists at '${safePath.path}'.`,
        ),
      ],
      path: targetPath,
      proposal,
      audit: request.promotion.audit,
      schema_valid: false,
      collision: true,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  const schemaIssues = canonicalProposalSchemaIssues(proposal);
  if (schemaIssues.length > 0)
    return {
      status: 'invalid',
      issues: schemaIssues,
      path: targetPath,
      proposal,
      audit: request.promotion.audit,
      schema_valid: false,
      collision: false,
    };

  const serialized = serializeCanonicalComponent(proposal);
  if (!request.write)
    return {
      status: 'dry_run',
      issues: [
        writeIssue(
          'write_not_authorized',
          'write',
          'Canonical write requires explicit write authorization.',
        ),
      ],
      path: targetPath,
      proposal,
      audit: request.promotion.audit,
      serialized,
      schema_valid: canonicalProposalSchemaValid(proposal),
      collision: false,
    };
  if (request.overwrite === true)
    return {
      status: 'blocked',
      issues: [
        writeIssue(
          'write_not_authorized',
          'overwrite',
          'Canonical promotion does not support overwrite.',
        ),
      ],
      path: targetPath,
      proposal,
      audit: request.promotion.audit,
      serialized,
      schema_valid: true,
      collision: false,
    };

  try {
    if (ticket) await publishAdmission(targetPath, serialized, ticket);
    else await writeFile(targetPath, serialized, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST')
      return {
        status: 'blocked',
        issues: [
          writeIssue(
            'promotion_already_exists',
            'path',
            `Canonical file already exists at '${safePath.path}'.`,
          ),
        ],
        path: targetPath,
        proposal,
        audit: request.promotion.audit,
        serialized,
        schema_valid: true,
        collision: true,
      };
    return {
      status: 'blocked',
      issues: [
        writeIssue(
          'write_failed',
          'path',
          `Unable to create canonical component: ${error instanceof Error ? error.message : String(error)}`,
        ),
      ],
      path: targetPath,
      proposal,
      audit: request.promotion.audit,
      serialized,
      schema_valid: true,
      collision: false,
    };
  }
  return {
    status: 'written',
    issues: [],
    path: targetPath,
    proposal,
    audit: request.promotion.audit,
    serialized,
    schema_valid: true,
    collision: false,
  };
};

export const loadCanonicalCatalog = async (destinationRoot: string): Promise<JsonObject[]> => {
  const entries = await readdir(destinationRoot, { withFileTypes: true });
  const components: JsonObject[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/\.(json|ya?ml)$/i.test(entry.name)) continue;
    const file = join(destinationRoot, entry.name);
    const text = await readFile(file, 'utf8');
    const parsed = /\.(ya?ml)$/i.test(entry.name) ? parseYaml(text) : JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) components.push(parsed);
  }
  return components;
};
