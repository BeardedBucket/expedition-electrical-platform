import { mkdirSync, writeFileSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
/** Optional test receipt export, never a live review store or production input. */
export function captureEngineeringProof(
  id: string,
  value: unknown,
  authority = 'Project-authored synthetic mathematical and authority fixtures only. No manufacturer approval or real canonical write.',
) {
  const root = process.env.WAVE3_ENGINEERING_PROOFS;
  if (!root) return;
  if (!isAbsolute(root) || !/^[a-z0-9.-]+$/.test(id))
    throw Error('Invalid isolated test proof target');
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, id + '.json'),
    JSON.stringify(
      {
        authority,
        value,
      },
      null,
      2,
    ) + '\n',
  );
}
