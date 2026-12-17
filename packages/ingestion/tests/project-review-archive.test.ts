// @vitest-environment node
import { lstat, mkdir, mkdtemp, readdir, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepareReviewArchiveDirectory } from '../../../scripts/project-review-archive.mjs';

describe('consolidated private review archive', () => {
  let fixture: string;
  let repository: string;
  let runs: string;
  let external: string;

  beforeEach(async () => {
    fixture = await realpath(await mkdtemp(join(tmpdir(), 'review-archive-boundary-')));
    const project = join(fixture, 'project');
    repository = join(project, 'repository');
    runs = join(project, 'review-archive', 'runs');
    external = join(fixture, 'external');
    await Promise.all([repository, runs, external].map((path) => mkdir(path, { recursive: true })));
  });

  afterEach(async () => {
    await rm(fixture, { force: true, recursive: true });
  });

  it('checks pending paths without creating them and creates approved nested run folders', async () => {
    const run = join(runs, 'reviewed-head', 'inspection');
    await expect(prepareReviewArchiveDirectory(repository, run)).resolves.toBe(run);
    await expect(readdir(runs)).resolves.toEqual([]);
    await expect(prepareReviewArchiveDirectory(repository, run, { create: true })).resolves.toBe(
      run,
    );
    expect((await lstat(run)).isDirectory()).toBe(true);
  });

  it('rejects roots, traversal and lookalike prefixes before creating anything', async () => {
    const targets = [
      runs,
      join(repository, 'inspection'),
      join(external, 'inspection'),
      runs + sep + '..' + sep + 'inspection',
      runs + '-backup' + sep + 'inspection',
    ];
    for (const target of targets)
      await expect(
        prepareReviewArchiveDirectory(repository, target, { create: true }),
      ).rejects.toThrow('requires a run directory');
    await expect(readdir(external)).resolves.toEqual([]);
    await expect(readdir(runs)).resolves.toEqual([]);
  });

  it('rejects a nested junction or directory symlink before descending', async () => {
    const route = join(runs, 'redirected');
    await symlink(external, route, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(
      prepareReviewArchiveDirectory(repository, join(route, 'inspection'), { create: true }),
    ).rejects.toThrow('ordinary directory');
    await expect(readdir(external)).resolves.toEqual([]);
  });

  it('rejects an archive runs directory redirected to an external location', async () => {
    await rm(runs, { recursive: true });
    await symlink(external, runs, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(
      prepareReviewArchiveDirectory(repository, join(runs, 'inspection'), { create: true }),
    ).rejects.toThrow('ordinary directory');
    await expect(readdir(external)).resolves.toEqual([]);
  });
});
