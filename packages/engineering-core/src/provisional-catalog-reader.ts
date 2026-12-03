import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve, dirname, basename } from 'node:path';
import {
  createProvisionalEngineeringContext,
  type ProvisionalCatalogDeclaration,
} from './evaluation-authority.js';

/** Read-only developer boundary. The host supplies one trusted isolated root and
 * exact file allowlist; a declaration cannot select a root or service endpoint.
 * No directory discovery, publisher fetch, source/job writer or canonical import
 * is reachable here. Reparse/alias checks precede the sole read. The caller must
 * own this directory exclusively while reading: lstat is not a cross-process
 * filesystem transaction or protection against a malicious concurrent root owner.
 */
export function createProvisionalCatalogReader(trustedRoot: string, filenames: readonly string[]) {
  if (
    !isAbsolute(trustedRoot) ||
    !filenames.length ||
    new Set(filenames).size !== filenames.length ||
    filenames.some(
      (n) =>
        basename(n) !== n ||
        !n.endsWith('.json') ||
        n.includes('..') ||
        n.includes('\\') ||
        n.includes('/'),
    )
  )
    throw new TypeError('Exact isolated root and simple JSON allowlist required');
  const root = resolve(trustedRoot);
  // Development simulation inputs must be outside catalog, evidence/job and
  // repository-internal roots. Reject the spelling before any filesystem read;
  // host configuration is not permission to discover those stores.
  const segments = root.replaceAll('\\', '/').toLowerCase().split('/');
  if (
    segments.some((s) =>
      ['.git', '.local-corpus-draft-archive', 'jobs', 'snapshots'].includes(s),
    ) ||
    segments.some((s, i) => s === 'data' && segments[i + 1] === 'components')
  )
    throw new TypeError('Protected/catalog roots are outside sandbox input scope');
  const assertPlain = (path: string, directory: boolean) => {
    const stat = lstatSync(path);
    if (
      stat.isSymbolicLink() ||
      (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) ||
      realpathSync(path).toLowerCase() !== resolve(path).toLowerCase()
    )
      throw new TypeError('Sandbox reader refuses links/reparse aliases or non-owned files');
  };
  for (let path = root; ; path = dirname(path)) {
    assertPlain(path, true);
    if (dirname(path) === path) break;
  }
  return (filename: string) => {
    if (!filenames.includes(filename))
      throw new TypeError('Path is outside explicit sandbox allowlist');
    assertPlain(root, true);
    const path = resolve(root, filename);
    assertPlain(path, false);
    const value = JSON.parse(readFileSync(path, 'utf8')) as ProvisionalCatalogDeclaration;
    return createProvisionalEngineeringContext(value);
  };
}
