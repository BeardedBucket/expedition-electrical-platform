import { readFileSync } from 'node:fs';
import { availableParallelism, cpus, freemem, platform, release, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { cpuUsage, memoryUsage, resourceUsage } from 'node:process';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const [operation, runsText, ...files] = process.argv.slice(2);
const runs = Number(runsText);
if (
  !['design', 'installed', 'replay'].includes(operation) ||
  !Number.isSafeInteger(runs) ||
  runs < 1 ||
  files.length === 0
) {
  throw new Error(
    'Usage: node scripts/benchmark-engineering.mjs <design|installed|replay> <runs> <file.json[.gz]> [...]',
  );
}

const setupStart = performance.now();
const importBuilt = (module) =>
  import(pathToFileURL(resolve('packages/engineering-core/dist', module + '.js')).href);
const { designDcSystems, parseDcDesign } = await importBuilt('dc-system-design');
const { evaluateInstalledSystem } = await importBuilt('engineering-passport');

console.log(
  JSON.stringify({
    module_setup_ms: performance.now() - setupStart,
    environment: {
      node: process.version,
      platform: platform(),
      release: release(),
      cpu: cpus()[0]?.model,
      logical_cpus: cpus().length,
      available_parallelism: availableParallelism(),
      total_memory_bytes: totalmem(),
      free_memory_bytes: freemem(),
    },
  }),
);

for (const [fileIndex, file] of files.entries()) {
  const preparation = performance.now();
  const bytes = readFileSync(file);
  const text = (file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8');
  const value = JSON.parse(text);
  const isDesignResult = value.schema_version?.startsWith('dc-system-design-result.');
  const input = isDesignResult ? value.input : value;
  const passport = isDesignResult
    ? value.candidates[0]?.scenarios?.[0]?.recommendation?.options?.[0]?.passport
    : value;
  if (operation === 'replay' && !isDesignResult)
    throw new Error('Replay requires a portable design result');
  if (operation === 'installed' && (!passport?.passport_digest || !passport.component_bindings)) {
    throw new Error(
      'Installed evaluation requires a Passport or a design with a first scenario Passport',
    );
  }
  const catalog =
    operation === 'installed' ? passport.component_bindings.map(({ record }) => record) : undefined;
  const preparationMilliseconds = performance.now() - preparation;
  let expectedDigest = operation === 'installed' ? passport.passport_digest : value.result_digest;
  for (let run = 0; run < runs; run += 1) {
    const wallStart = performance.now();
    const cpuStart = cpuUsage();
    const result =
      operation === 'design'
        ? designDcSystems(input)
        : operation === 'installed'
          ? evaluateInstalledSystem(passport.input, catalog)
          : parseDcDesign(text);
    const wallMilliseconds = performance.now() - wallStart;
    const cpu = cpuUsage(cpuStart);
    const digest = result.result_digest ?? result.passport_digest;
    expectedDigest ??= digest;
    if (digest !== expectedDigest) throw new Error('Engineering digest changed: ' + file);
    const candidates = result.candidates ?? [];
    console.log(
      JSON.stringify({
        operation,
        file,
        run: run + 1,
        first_in_process: fileIndex === 0 && run === 0,
        version: result.schema_version,
        digest,
        preparation_ms: preparationMilliseconds,
        wall_ms: wallMilliseconds,
        cpu_ms: (cpu.user + cpu.system) / 1000,
        process_peak_rss_kib: resourceUsage().maxRSS,
        heap_used_bytes: memoryUsage().heapUsed,
        candidates: candidates.length,
        attempts: candidates.reduce((sum, row) => sum + row.search.attempts.length, 0),
        intervals: candidates.reduce((sum, row) => sum + (row.scenarios?.length ?? 0), 0),
        decisions: result.decisions?.length,
      }),
    );
  }
}
