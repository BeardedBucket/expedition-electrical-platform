import { lstat, mkdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

async function assertPhysicalDirectory(path) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || relative(path, await realpath(path)) !== '')
    throw new Error(`Review archive requires an ordinary directory at ${path}`);
}

/**
 * A consolidated checkout is named repository and has an existing review-archive
 * sibling. Derive the archive from the physical checkout instead of accepting a
 * second root from the caller. This allows the same layout on another machine.
 *
 * Check each component before descending. Recursive mkdir could follow a
 * junction before the final realpath check had a chance to reject the result.
 * The archive is owner-controlled. A separate process with write access that
 * renames directories during a syscall is outside this path check's boundary.
 */
export async function prepareReviewArchiveDirectory(checkout, output, { create = false } = {}) {
  const repository = await realpath(checkout);
  if (basename(repository) !== 'repository')
    throw new Error('Private review output requires the consolidated repository checkout.');
  const archive = join(dirname(repository), 'review-archive');
  const runs = join(archive, 'runs');
  const destination = resolve(output);
  const runPath = relative(runs, destination);
  const members = runPath.split(sep);
  if (!runPath || isAbsolute(runPath) || members[0] === '..')
    throw new Error('Private review output requires a run directory below review-archive/runs.');
  if (
    process.platform === 'win32' &&
    members.some((member) =>
      /[. ]$|:|^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(member),
    )
  )
    throw new Error('Private review output requires ordinary Windows directory names.');

  await assertPhysicalDirectory(archive);
  await assertPhysicalDirectory(runs);
  let current = runs;
  for (const member of members) {
    current = join(current, member);
    try {
      await assertPhysicalDirectory(current);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (!create) return destination;
      await mkdir(current).catch((error) => {
        if (error.code !== 'EEXIST') throw error;
      });
      await assertPhysicalDirectory(current);
    }
  }
  return destination;
}
