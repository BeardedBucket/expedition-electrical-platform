import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { verifyProjectPolicyDeployment } from '../packages/engineering-core/dist/engineering-passport.js';

function readJson(path) {
  if (typeof path !== 'string' || !isAbsolute(path))
    throw new TypeError('Project policy deployment files require explicit absolute paths.');
  return readFile(path, 'utf8').then(JSON.parse);
}

/** Environment and config are backend startup inputs. Never set them from a
 * request or put them in a request-writable directory. No receipt is signed here. */
export async function loadProjectPolicyDeployment() {
  const path = process.env.EXPEDITION_PROJECT_POLICY_CONFIG;
  if (path === undefined) return undefined;
  const { trust, draft_file, signed_decision_file } = await readJson(path);
  const [draft, receipt] = await Promise.all([
    readJson(draft_file),
    readJson(signed_decision_file),
  ]);
  return verifyProjectPolicyDeployment(trust, draft, receipt);
}
