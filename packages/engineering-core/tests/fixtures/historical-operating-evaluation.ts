import { designDcSystems, type DcDesignInput } from '../../src/dc-system-design.js';
import { exactOperatingSnapshot } from '../../src/fitted-operating-model.js';

/** Named pre-E10 acceptance cases assert the original interpretation. Current
 * qualification is covered through the public entries in the E10 tests. */
export const designHistoricalDcSystems = (input: DcDesignInput) =>
  designDcSystems(input, exactOperatingSnapshot);

export { evaluateInstalledSnapshot as evaluateHistoricalInstalledSystem } from '../../src/whole-system-evaluator.js';
