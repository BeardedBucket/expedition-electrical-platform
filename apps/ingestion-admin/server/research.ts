import { createInterface } from 'node:readline';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import type { Server } from 'node:http';
import {
  planReferenceStudy,
  windowsStudyPosition,
  prepareWindowsExecution,
  type Interception,
} from '@expedition/ingestion-runtime';
import { createAdminHost } from './host.js';
import { operatorConfiguration } from './runtime.js';

// The OS can allocate a port refused by Fetch. Before exposing an origin
// or enabling pairing, prove that an unauthenticated browser-style request
// reaches this loopback listener and is refused. Never follow a redirect.
// Four local allocations allow incidental collisions with reserved ports
// without spinning forever on a misconfigured host. Five seconds bounds an
// inert loopback probe. Neither limit is a mandate or a provider attempt.
export async function listenForResearch(server: Server) {
  for (let allocation = 0; allocation < 4; allocation++) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string' || address.address !== '127.0.0.1')
        throw Error('Missing local address');
      const origin = 'http://127.0.0.1:' + address.port;
      const response = await fetch(origin + '/api/ingestion/research', {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      if (response.status !== 403) throw Error('Expected access refusal before pairing');
      return origin;
    } catch (error) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
      if (!(
        error instanceof TypeError &&
        error.cause instanceof Error &&
        error.cause.message === 'bad port'
      ))
        throw error;
    }
  }
  throw Error('Browser refused the assigned loopback ports. No session opened.');
}

// Enter a short-lived one-use pairing code in a clean local browser. Never
// put a bearer in a route, localStorage, application log or CLI argument.
// Only this explicit research process listens. Product routes are disabled.
export async function researchOperator(
  repository: string,
  scope: string,
  interception?: Interception,
  exercises?: import('./host.js').PracticeCollection,
) {
  if (!interception) throw Error('Live study disabled pending offline usability verification');
  const options = await prepareWindowsExecution(repository, interception);
  const plan = await planReferenceStudy(options);
  if (plan.digest !== scope) throw Error('Study scope changed');
  const config = operatorConfiguration({
    INGESTION_REPOSITORY_ROOT: repository,
    INGESTION_JOB_ROOT: join(options.root, 'isolated-jobs'),
    INGESTION_BATCH_ROOT: join(options.root, 'isolated-batches'),
    INGESTION_CANONICAL_ROOT: join(options.root, 'isolated-canonical'),
  });
  let code: string | undefined;
  let displaying = false;
  let deadline = 0;
  // Clock injection is restricted to a fictional intercepted session.
  const now = interception.sessionTime ?? Date.now;
  const key = (s: string) => createHash('sha256').update(s).digest();
  // Bound local access to one work shift. Session expiry cannot extend a grant.
  const access = {
    options,
    exercises,
    session: { owner: options.terms.installation!.operator, execution: scope, interception },
    sessionDigest: key(randomBytes(32).toString('hex')).toString('hex'),
    sessionExpires: 0,
  };
  const server = await createAdminHost(config, access);
  const api = server.listeners('request')[0]!;
  const site = resolve(repository, 'apps/ingestion-admin/dist/browser');
  let origin = '';
  // Limit exposure of a displayed code to five minutes. Issue on demand
  // in the private console. Reissue invalidates only the previous code.
  function issuePairing() {
    deadline = now() + 300_000;
    code = randomBytes(16).toString('hex');
    return code;
  }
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
      if (
        /^\/api\/ingestion\/research(?:\/exercises(?:\/[1-9]\d*)?)?(?:\/(?:review\.html|\d+-\d+\.png|original-[12]\.pdf))?$/.test(
          name,
        )
      ) {
        if (req.method === 'POST' && req.headers.origin !== origin) throw Error();
        api.call(server, req, res);
        return;
      }
      // A person requests display on the local desktop. The observer has
      // no endpoint for reading the code or impersonating the paired tab.
      const display = interception.presentLocally;
      const operator =
        exercises &&
        (name === '/operator-pair' ||
          name === '/operator-display' ||
          (name === '/' && now() >= access.sessionExpires));
      const pairing = operator ? '/operator-pair' : '/pair';
      if (
        req.method === 'POST' &&
        name === (operator ? '/operator-display' : '/private-display') &&
        display &&
        req.headers.origin === origin
      ) {
        // One display at a time. Only the local person can request a
        // replacement. Failed presentation voids the unobservable value
        // while preserving the existing session and saved decisions.
        if (displaying) {
          res.writeHead(409, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<p>A private display is opening. <a href="' + pairing + '">Return to pairing</a></p>',
          );
          return;
        }
        displaying = true;
        try {
          const value = issuePairing();
          await display(value);
          if (code !== value || now() >= deadline) throw Error();
        } catch {
          code = undefined;
          res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<p>Private display unavailable. The code is invalid. Saved work and study permissions are unchanged. Check the local desktop, then <a href="' +
              pairing +
              '">return to pairing</a> to request a new code.</p>',
          );
          return;
        } finally {
          displaying = false;
        }
        res.writeHead(303, { Location: pairing });
        res.end();
        return;
      }
      if (req.method === 'POST' && name === pairing && req.headers.origin === origin) {
        let body = '';
        for await (const chunk of req) {
          body += String(chunk);
          if (body.length > 64) throw Error();
        }
        if (
          displaying ||
          !code ||
          now() >= deadline ||
          !timingSafeEqual(key(body), key('code=' + code))
        ) {
          res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<p>Code expired, incorrect or already used. No study decision changed. Request a new code when ready. <a href="' +
              pairing +
              '">Return to pairing</a></p>',
          );
          return;
        }
        code = undefined;
        interception.practiceEvent?.('connect', 'paired', 0);
        const secret = randomBytes(32).toString('hex');
        access.sessionDigest = key(secret).toString('hex');
        access.sessionExpires = now() + 8 * 3600_000;
        res.writeHead(303, {
          Location: exercises && !operator ? '/simulator' : '/#/research',
          'Set-Cookie':
            'research=' + secret + '; Path=/api/ingestion/research; HttpOnly; SameSite=Strict',
        });
        res.end();
        return;
      }
      if (req.method !== 'GET') throw Error();
      if (name === pairing || (name === '/' && now() >= access.sessionExpires)) {
        // Only the intercepted practice page can reveal the participant's
        // own entry. The code never travels in GET, HTML or script state.
        const nonce = randomBytes(16).toString('base64');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" +
            (display ? "; script-src 'nonce-" + nonce + "'" : ''),
        });
        res.end(
          '<title>Research operator</title><h1>Connect to your local study</h1>' +
            '<p>Each code works once for five minutes from request. A new one replaces it. Pairing opens an eight-hour monitor and replaces earlier browser access. It grants no study permission. Already authorized work continues if you leave. Return here to reconnect.</p>' +
            (display
              ? '<p>Fictional practice only. Request a code when ready. It appears privately on this computer. Keep it out of chat, screenshots and reports.</p><form action="' +
                (operator ? '/operator-display' : '/private-display') +
                '" method="post"><button>Show a private code on this computer</button></form>'
              : '<p>Paste the console address directly into a private window. Press Enter in that console when ready.</p>') +
            '<form method="post" action="' +
            pairing +
            '" autocomplete="off"><label>Local pairing code <input id="entry" name="code" type="password" size="36" spellcheck="false" autocapitalize="off" autocomplete="off" required></label> ' +
            (display
              ? '<button id="visibility" type="button" aria-controls="entry">Show code</button> '
              : '') +
            '<button>Open study</button></form>' +
            (display
              ? '<p>Type or paste here. Show the code only in private. Switching away hides it again.</p>' +
                '<script nonce="' +
                nonce +
                '">' +
                "const field=document.getElementById('entry'), toggle=document.getElementById('visibility');" +
                "function reveal(show){field.type=show?'text':'password';toggle.textContent=show?'Hide code':'Show code'}" +
                "toggle.onclick=()=>reveal(field.type==='password');" +
                "window.addEventListener('blur',()=>reveal(false));" +
                "document.addEventListener('visibilitychange',()=>{if(document.hidden)reveal(false)});" +
                "field.form.addEventListener('submit',()=>reveal(false));" +
                "window.addEventListener('pagehide',()=>{reveal(false);field.value=''})" +
                '</script>'
              : ''),
        );
        return;
      }
      const simulator = !!exercises && name === '/simulator';
      const page = name === '/' || simulator;
      if (!page && !/^\/assets\/[\w-]+\.(js|css)$/.test(name)) throw Error();
      const body = await readFile(join(site, page ? 'index.html' : name));
      res.writeHead(200, {
        'Content-Type': page ? 'text/html' : name.endsWith('.js') ? 'text/javascript' : 'text/css',
      });
      // The restricted operator must not advertise unrelated, inaccessible
      // product actions. Server route and session checks remain authoritative.
      res.end(
        page
          ? body
              .toString('utf8')
              .replace(
                '<head>',
                '<head><meta name="study-only" content="true">' +
                  (simulator ? '<meta name="simulator" content="true">' : '') +
                  (exercises ? '<meta name="exercise-library" content="true">' : ''),
              )
          : body,
      );
    })().catch(() => {
      res.statusCode = 403;
      res.end(
        'Access refused. Paste the exact local address from the private console directly in the address bar.',
      );
    });
  });
  origin = await listenForResearch(server);
  return { server, origin, issuePairing };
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
    const { origin, issuePairing } = await researchOperator(repo, digest);
    console.log(
      'Paste directly into a private window',
      origin + '/pair',
      'Press Enter here when ready for a one-use code. Leave this console open. Closing the browser does not stop authorized work.',
    );
    createInterface({ input: process.stdin }).on('line', () =>
      console.log('Pair within five minutes or press Enter again', issuePairing()),
    );
  } else
    throw Error('Use --plan or explicitly enable a reviewed digest from a private Windows console');
}
