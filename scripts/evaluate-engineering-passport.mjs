import { readFile } from 'node:fs/promises';
import {
  evaluateInstalledSystem,
  serializeEngineeringPassport,
} from '../packages/engineering-core/dist/engineering-passport.js';
import { loadProjectPolicyDeployment } from './project-policy-deployment.mjs';

const args = process.argv.slice(2);
if (args.length !== 2)
  throw new Error('Usage: node scripts/evaluate-engineering-passport.mjs INPUT.json CATALOG.json');
const deployment = await loadProjectPolicyDeployment();
const [input, catalog] = await Promise.all(
  args.map((path) => readFile(path, 'utf8').then(JSON.parse)),
);
if (!Array.isArray(catalog))
  throw new TypeError('Evaluation catalog must be an explicit canonical record array.');
const passport = deployment
  ? deployment.evaluate(input, catalog)
  : evaluateInstalledSystem(input, catalog);
console.log(serializeEngineeringPassport(passport, undefined, deployment?.authority));
