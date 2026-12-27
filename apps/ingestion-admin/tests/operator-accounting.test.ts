// @vitest-environment node
import { it, expect } from 'vitest';
import { once } from 'node:events';
import { createOperatorApi, type OperatorService } from '../server/api.js';
it('supplies a backend-owned read-only view without exposing any spending endpoint', async () => {
  let reads = 0;
  const statement = {
    status: 'legacy' as const,
    reservations: 1,
    held_micro_usd: 500,
    reserved_micro_usd: 500,
    available_micro_usd: 999500,
    authorized_micro_usd: 0 as const,
  };
  const server = createOperatorApi(
    {} as OperatorService,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    async () => {
      reads++;
      return statement;
    },
  );
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('No test port');
    const endpoint = 'http://127.0.0.1:' + addr.port + '/api/ingestion/accounting';
    const response = await fetch(endpoint);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual(statement);
    expect((await fetch(endpoint, { method: 'POST' })).ok).toBe(false);
    expect(reads).toBe(1);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
