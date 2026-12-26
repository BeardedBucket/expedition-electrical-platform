import type { Server } from 'node:http';

// An OS-selected port can be forbidden to Fetch. Probe a side-effect-free
// route before the first real request and relinquish only unusable listeners.
// Allow two fresh allocations for a short run of restricted ephemeral ports.
// Exhaustion is a test failure. Never replay a product command or treat a
// transport failure, a redirect or an API status as grounds for a retry.
export async function listenForOperatorTest(server: Server, probe = fetch) {
  for (let attempt = 0; ; attempt++) {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw Error('Missing fixture port');
      const response = await probe('http://127.0.0.1:' + address.port + '/api/ingestion/jobs', {
        method: 'OPTIONS',
        redirect: 'error',
        headers: { Connection: 'close' },
      });
      await response.body?.cancel();
      return;
    } catch (error) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (
        attempt >= 2 ||
        !(error instanceof TypeError) ||
        !(error.cause instanceof Error) ||
        error.cause.message !== 'bad port'
      )
        throw error;
    }
  }
}
