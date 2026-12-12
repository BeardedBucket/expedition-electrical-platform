import { randomUUID } from 'node:crypto';
import { link, open, rename, rm } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';

const retryableCodes = new Set(['EPERM', 'EACCES', 'EBUSY']);
const retryDelaysMs = [25, 50, 100, 150] as const;

export async function publishNewRecord(destination: string, content: string): Promise<void> {
  const temporary = `${destination}.${randomUUID()}.tmp`;
  const file = await open(temporary, 'wx');
  try {
    try {
      await file.writeFile(content, 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    // Publish a complete file without replacing a concurrent writer's record.
    // A process interrupted before publication can leave only an unlisted temp file.
    await link(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
}

// Package-internal test seam; this helper is not exported from the public API.
export async function replaceJobRecord(
  temporary: string,
  destination: string,
  dependencies: {
    readonly rename?: typeof rename;
    readonly delay?: (milliseconds: number) => Promise<unknown>;
  } = {},
): Promise<void> {
  const replace = dependencies.rename ?? rename;
  const delay = dependencies.delay ?? setTimeout;
  for (let attempt = 0; ; attempt++) {
    try {
      await replace(temporary, destination);
      return;
    } catch (error) {
      if (
        attempt >= retryDelaysMs.length ||
        error === null ||
        typeof error !== 'object' ||
        !retryableCodes.has((error as NodeJS.ErrnoException).code ?? '')
      )
        throw error;
      await delay(retryDelaysMs[attempt]);
    }
  }
}
