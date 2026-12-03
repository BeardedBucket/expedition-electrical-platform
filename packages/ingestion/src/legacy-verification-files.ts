import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';

export const verificationFileDigest = (bytes: Uint8Array) =>
  'sha256:' + createHash('sha256').update(bytes).digest('hex');

/** Paths are deployment-owned and their parents must exclude untrusted writers.
 * Node's Windows fs API cannot pin a directory across a pathname-based rename. */
export async function physicalVerificationDirectory(directory: string) {
  if (!isAbsolute(directory)) throw Error('Verification directory must be absolute');
  const path = resolve(directory);
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || relative(path, await realpath(path)) !== '')
    throw Error('Verification directory is linked or redirected');
  return path;
}

export const exactLegacyIdentity = (identity: string) =>
  typeof identity === 'string' &&
  /^[a-z0-9][a-z0-9._-]+$/.test(identity) &&
  !identity.endsWith('.') &&
  !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/.test(identity);

function signature(info: BigIntStats) {
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1n || info.ino === 0n)
    throw Error('Expected one regular, physically identifiable verification file');
  return [info.dev, info.ino, info.birthtimeNs, info.ctimeNs, info.mtimeNs, info.size].join(':');
}

export async function readExactVerificationFile(path: string) {
  const initial = signature(await lstat(path, { bigint: true }));
  if (relative(path, await realpath(path)) !== '') throw Error('Verification file is redirected');
  const handle = await open(path, 'r');
  try {
    if (signature(await handle.stat({ bigint: true })) !== initial)
      throw Error('Verification file changed before read');
    const bytes = await handle.readFile();
    if (
      signature(await handle.stat({ bigint: true })) !== initial ||
      signature(await lstat(path, { bigint: true })) !== initial
    )
      throw Error('Verification file changed during read');
    return {
      bytes,
      digest: verificationFileDigest(bytes),
      generation: verificationFileDigest(Buffer.from(JSON.stringify([path, initial]))),
    };
  } finally {
    await handle.close();
  }
}
