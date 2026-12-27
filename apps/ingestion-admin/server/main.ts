import { loadIntakeSuggestions } from './suggestions.js';
import { createOperatorApi } from './api.js';
import { createProductionOperatorService, operatorConfiguration } from './runtime.js';
import { LegacyReviewService, pilotAccounting } from '@expedition/ingestion-runtime';

const config = operatorConfiguration();
const server = createOperatorApi(
  await createProductionOperatorService(config),
  config.browserOrigin,
  () => loadIntakeSuggestions(config),
  config.canonicalRoot,
  config.legacyReviewRoot
    ? new LegacyReviewService(config.canonicalRoot, config.legacyReviewRoot)
    : undefined,
  undefined,
  pilotAccounting,
);
server.listen(config.port, config.host, () => {
  console.log(`Ingestion API: http://${config.host}:${config.port}`);
  console.log(`Job storage: ${config.jobRoot}`);
  console.log(`Batch storage: ${config.batchRoot}`);
  console.log(`Canonical destination: ${config.canonicalRoot}`);
});
