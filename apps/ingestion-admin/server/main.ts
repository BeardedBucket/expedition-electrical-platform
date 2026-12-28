import { operatorConfiguration } from './runtime.js';
import { createAdminHost } from './host.js';

const config = operatorConfiguration();
const server = await createAdminHost(config);
server.listen(config.port, config.host, () => {
  console.log(`Ingestion API: http://${config.host}:${config.port}`);
  console.log(`Job storage: ${config.jobRoot}`);
  console.log(`Batch storage: ${config.batchRoot}`);
  console.log(`Canonical destination: ${config.canonicalRoot}`);
});
