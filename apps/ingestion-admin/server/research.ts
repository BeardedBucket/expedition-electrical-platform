import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import {
  planReferenceStudy,
  windowsStudyPosition,
  prepareWindowsExecution,
  type Interception,
} from '@expedition/ingestion-runtime';
import { createAdminHost } from './host.js';
import { operatorConfiguration } from './runtime.js';

// Enter a short-lived one-use pairing code in a clean local browser. Never
// put a bearer in a route, localStorage, application log or CLI argument.
// Only this explicit research process listens. Product routes are disabled.
export async function researchOperator(
  repository: string,
  scope: string,
  interception?: Interception,
) {
  const options = await prepareWindowsExecution(repository, interception);
  const plan = await planReferenceStudy(options);
  if (plan.digest !== scope) throw Error('Study scope changed');
  const config = operatorConfiguration({
    INGESTION_REPOSITORY_ROOT: repository,
    INGESTION_JOB_ROOT: join(options.root, 'isolated-jobs'),
    INGESTION_BATCH_ROOT: join(options.root, 'isolated-batches'),
    INGESTION_CANONICAL_ROOT: join(options.root, 'isolated-canonical'),
  });
  const secret = randomBytes(32).toString('hex');
  const code = randomBytes(16).toString('hex');
  const key = (s: string) => createHash('sha256').update(s).digest();
  // Bound local access to one work shift. Session expiry cannot extend a grant.
  const server = await createAdminHost(config, {
    options,
    session: { owner: options.terms.installation!.operator, execution: scope, interception },
    sessionDigest: key(secret).toString('hex'),
    sessionExpires: Date.now() + 8 * 3600_000,
  });
  const api = server.listeners('request')[0]!;
  const site = resolve(repository, 'apps/ingestion-admin/dist/browser');
  let origin = '',
    paired = false;
  const deadline = Date.now() + 300_000; // Five minutes for local pairing only.
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    void (async () => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'same-origin');
      const name = req.url ?? '';
      if (
        'http://' + req.headers.host !== origin ||
        (req.headers.origin && req.headers.origin !== origin) ||
        req.headers['sec-fetch-site'] === 'cross-site'
      )
        throw Error();
      if (/^\/api\/ingestion\/research(?:\/(?:review\.html|\d+-\d+\.png))?$/.test(name)) {
        if (req.method === 'POST' && req.headers.origin !== origin) throw Error();
        api.call(server, req, res);
        return;
      }
      if (req.method === 'POST' && name === '/pair' && req.headers.origin === origin) {
        let body = '';
        for await (const chunk of req) {
          body += String(chunk);
          if (body.length > 64) throw Error();
        }
        if (paired || Date.now() >= deadline || !timingSafeEqual(key(body), key('code=' + code)))
          throw Error();
        paired = true;
        res.writeHead(303, {
          Location: '/#/research',
          'Set-Cookie':
            'research=' + secret + '; Path=/api/ingestion/research; HttpOnly; SameSite=Strict',
        });
        res.end();
        return;
      }
      if (req.method !== 'GET') throw Error();
      if (name === '/' && !paired) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; form-action 'self'",
        });
        res.end(
          '<title>Research operator</title><form method="post" action="/pair"><label>Local pairing code <input name="code" autocomplete="off" required></label><button>Open study</button></form>',
        );
        return;
      }
      if (name !== '/' && !/^\/assets\/[\w-]+\.(js|css)$/.test(name)) throw Error();
      const body = await readFile(join(site, name === '/' ? 'index.html' : name));
      res.writeHead(200, {
        'Content-Type':
          name === '/' ? 'text/html' : name.endsWith('.js') ? 'text/javascript' : 'text/css',
      });
      res.end(body);
    })().catch(() => {
      res.statusCode = 403;
      res.end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing local address');
  origin = 'http://127.0.0.1:' + address.port;
  return { server, origin, code };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const repo = process.cwd();
  const [command, digest] = process.argv.slice(2);
  if (command === '--position') {
    console.log(JSON.stringify(await windowsStudyPosition(repo)));
  } else if (command === '--plan') {
    const options = await prepareWindowsExecution(repo);
    console.log(JSON.stringify(await planReferenceStudy(options)));
  } else if (command === '--enable-included' && digest && process.stdout.isTTY) {
    const { origin, code } = await researchOperator(repo, digest);
    console.log('Local research operator', origin, 'One-use pairing code', code);
  } else
    throw Error('Use --plan or explicitly enable a reviewed digest from a private Windows console');
}
