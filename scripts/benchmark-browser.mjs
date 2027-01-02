// One native, local-only page. No admin server, prior profile, grant or provider.
/* global WebSocket, fetch */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  readFileSync,
  writeFileSync,
  existsSync,
  realpathSync,
  lstatSync,
  mkdtempSync,
} from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { setTimeout, clearTimeout } from 'node:timers';
import { prepareReviewArchiveDirectory as prepare } from './project-review-archive.mjs';

const run = resolve(process.argv[2]);
assert.equal(dirname(run), resolve('../review-archive/runs'));
const dir = await prepare(process.cwd(), join(run, 'benchmark'));
const page = join(dir, 'admin.html');
const read = (name) => {
  assert(lstatSync(name).isFile() && realpathSync.native(name) === name);
  return readFileSync(name);
};
const fingerprint = (body) => ({
  bytes: body.length,
  sha256: createHash('sha256').update(body).digest('hex'),
});
const evidence = read(page);
const index = JSON.parse(read(join(dir, 'result.json')));
assert.deepEqual(fingerprint(evidence), index.outputs['admin.html']);
assert(
  !/<(?:script|base|form|iframe|img|object|link|embed)\b|\bon\w+\s*=/i.test(evidence.toString()),
);
assert(
  evidence.includes(
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  ),
);
const url = pathToFileURL(page).href;
const output = await prepare(process.cwd(), join(run, 'benchmark-screen'), { create: true });
const save = (name, body) => {
  writeFileSync(join(output, name), body, { flag: 'wx' });
  return fingerprint(body);
};
const profile = mkdtempSync(join(run, 'benchmark-edge-'));
const edge = spawn(
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  [
    '--headless=new',
    '--inprivate',
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-sync',
    '--disable-extensions',
    '--disable-gpu',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
    'about:blank',
  ],
  { stdio: 'ignore', windowsHide: true },
);
let socket, fault;
edge.on('error', (error) => {
  fault = error;
});
try {
  // Match the isolated reference rehearsal's two-minute diagnostic ceiling.
  // Never start a second browser in response to a slow startup.
  const endpoint = join(profile, 'DevToolsActivePort');
  // Windows may hand the private profile to a child and exit the launcher.
  // Only the profile-specific endpoint demonstrates readiness.
  for (let i = 0; i < 800 && !existsSync(endpoint) && !fault; i++) await wait(150);
  assert(!fault && existsSync(endpoint), 'Missing isolated Edge debugging endpoint');
  const port = Number(read(endpoint).toString().split(/\r?\n/)[0]);
  assert(Number.isInteger(port) && port > 0 && port <= 65535);
  const root = '127.0.0.1:' + port;
  const targets = await (
    await fetch('http://' + root + '/json/list', { redirect: 'error' })
  ).json();
  const tab = targets.find((t) => t.type === 'page' && t.url === 'about:blank');
  assert(tab.webSocketDebuggerUrl.startsWith('ws://' + root + '/'));
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error('No local debugger')), 120000);
    socket.onopen = () => {
      clearTimeout(timer);
      ok();
    };
    socket.onerror = () => {
      clearTimeout(timer);
      fail(Error('Local debugger unavailable'));
    };
  });
  let seq = 0,
    ready = false;
  const pending = new Map();
  const requests = [];
  socket.onmessage = ({ data }) => {
    const response = JSON.parse(data);
    if (response.method === 'Page.loadEventFired') ready = true;
    if (response.method === 'Network.requestWillBeSent') requests.push(response.params.request.url);
    pending.get(response.id)?.(response);
  };
  function rpc(method, params = {}) {
    return new Promise((ok, fail) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        fail(Error(method + ' timed out'));
      }, 120000);
      pending.set(id, (r) => {
        clearTimeout(timer);
        pending.delete(id);
        if (r.error) fail(Error(method + ' failed'));
        else ok(r.result);
      });
      socket.send(JSON.stringify({ method, params, id }));
    });
  }
  async function js(expression) {
    const result = await rpc('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    assert(!result.exceptionDetails, 'Local dashboard inspection failed');
    return result.result.value;
  }
  const size = (width, height) =>
    rpc('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      mobile: false,
      deviceScaleFactor: 1,
    });
  const capture = async () =>
    Buffer.from((await rpc('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  await rpc('Page.enable');
  await rpc('Network.enable');
  await rpc('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] });
  await rpc('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await size(1366, 900);
  ready = false;
  const loaded = await rpc('Page.navigate', { url });
  assert(!loaded.errorText);
  // Static local content should parse promptly. Bound readiness separately
  // from the browser startup rather than retrying a missing document.
  for (let i = 0; i < 100 && !ready; i++) await wait(50);
  assert(ready && (await js("document.readyState==='complete'&&!!document.querySelector('main')")));
  const base = await js(`({
    userAgent:navigator.userAgent,
    inert:!document.querySelector('form,script,button,input,iframe,object,[onclick],[contenteditable]'),
    nav:[...document.querySelectorAll('nav a')].map(a=>a.getAttribute('href')),
    disclosures:[...document.querySelectorAll('summary')].map(s=>s.innerText),
    text:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth
  })`);
  assert(base.inert && !base.overflow);
  assert.deepEqual(base.nav, ['#plan', '#evidence', '#results', '#continuation']);
  assert.equal(base.disclosures.length, 5);
  for (const term of [
    'Offline administration',
    'Scripted rehearsal complete',
    '$10',
    '$0',
    'Shared included credits only',
    'No live counts',
    'Simulated counts only',
    'Without counts',
    'Full output, incomplete replies',
    'Unknown',
    '31 challenges',
    '558 named',
    '0 differences',
    'Independent calibration',
    'Precision bounds',
    'Reconstructed scripted replies',
    'Output sensitivity',
    'no model ranking',
  ])
    assert(base.text.replace(/\s+/g, ' ').includes(term), term);
  const calibrationRows = await js(
    `[...document.querySelectorAll('#results h3')].filter(h=>['Independent calibration','Changes to a known complete answer','Reconstructed scripted replies','Output sensitivity'].includes(h.textContent)).map(h=>{let e=h.nextElementSibling;while(e&&!e.querySelector('table'))e=e.nextElementSibling;return [h.textContent,e.querySelector('tbody').rows.length]})`,
  );
  assert.deepEqual(
    calibrationRows.map(([, count]) => count),
    [28, 18, 4, 5],
  );
  const desktopPixels = await capture();
  const visited = await js(`(async()=>{
    const visits=[];
    for(const link of document.querySelectorAll('nav a')){
      link.click();
      await new Promise(r=>requestAnimationFrame(r));
      const anchor=document.querySelector(location.hash);
      if(anchor.getBoundingClientRect().top>=innerHeight||anchor.getBoundingClientRect().bottom<=0)throw Error();
      visits.push(location.hash);
    }
    document.querySelector('#continuation a').click();
    return visits;
  })()`);
  assert.deepEqual(visited, base.nav);
  assert.equal(await js('location.hash'), '#plan');
  const tables = await js(`[...document.querySelectorAll('details')].map(d=>{
    if(d.open)throw Error();
    const control=d.querySelector('summary');control.click();
    if(!d.open||!d.querySelector('table').offsetHeight)throw Error();
    const rows=[...d.querySelectorAll('table')].map(t=>t.tBodies[0].rows.length);
    control.click();if(d.open)throw Error();
    return rows;
  })`);
  assert.equal(tables[0].length, 2);
  assert.deepEqual(tables.slice(1), [[20], [20], [31], [24]]);
  await size(390, 844);
  await rpc('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  assert(
    await js(`(async()=>{
    scrollTo(0,0);
    await new Promise(r=>requestAnimationFrame(r));
    if(!matchMedia('(prefers-color-scheme: dark)').matches)return false;
    const all=[...document.querySelectorAll('details')];
    all.forEach(d=>d.open=true);
    const fits=document.documentElement.scrollWidth<=innerWidth;
    all.forEach(d=>d.open=false);
    return fits&&document.documentElement.scrollWidth<=innerWidth;
  })()`),
  );
  const compactPixels = await capture();
  assert(requests.length > 0 && requests.every((address) => address === url));
  assert.deepEqual(fingerprint(read(page)), fingerprint(evidence));
  const desktop = save('desktop.png', desktopPixels);
  const compact = save('compact.png', compactPixels);
  const report = {
    version: 'offline-dashboard.v1',
    source: fingerprint(evidence),
    browser: base.userAgent,
    inert: true,
    offline: true,
    externalRequests: 0,
    networkEvents: requests.length,
    calibrationRows,
    visibleDisclosures: base.disclosures,
    visited,
    tables,
    compactDarkFits: true,
    desktop,
    compact,
    humanApproval: null,
  };
  const saved = save('browser.json', Buffer.from(JSON.stringify(report, null, 2)));
  console.log(JSON.stringify({ visited, tables, receipt: saved }));
} finally {
  // The isolated launcher PID can be gone while its browser is still running.
  // Allow up to 1.5 s for local shutdown before launcher cleanup. This small
  // grace period only bounds teardown, never participant access or startup.
  // Ask that exact loopback test session to close before releasing its launcher.
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ id: -1, method: 'Browser.close' }));
    await Promise.race([
      new Promise((done) => socket.addEventListener('close', done, { once: true })),
      wait(1500),
    ]);
  }
  socket?.close();
  edge.kill();
}
