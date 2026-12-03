import { createInterface } from 'node:readline/promises';
import { join, relative } from 'node:path';
import { open } from 'node:fs/promises';
import { readExactVerificationFile } from '../packages/ingestion/dist/index.js';
import { createMaintenanceAuthority } from '../packages/ingestion-runtime/dist/maintenance-authority.js';
import { createLocalVerificationPublisher } from '../packages/ingestion-runtime/dist/local-verification-publication.js';
import {
  OWNER_RECEIPT_DIRECTORY,
  reserveOwnerReceipt,
} from '../packages/ingestion-runtime/dist/legacy-verification-receipt.js';

const digest = (value) => /^sha256:[a-f0-9]{64}$/.test(value ?? '');
const print = (value) => console.log(JSON.stringify(value, null, 2));
const token = 'apply_exact_completed_local_verification';

async function main() {
  const args = process.argv.slice(2);
  const [mode, path, planDigest, id, expectedPreview, generation, receiptPath] = args;
  if (
    process.platform !== 'win32' ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    !process.env.LOCALAPPDATA ||
    !['preview', 'apply'].includes(mode) ||
    args.length !== (mode === 'apply' ? 7 : 4) ||
    !digest(planDigest)
  )
    throw new Error('Use the reviewed owner transfer launcher in an interactive Windows console.');

  const appPath = join(process.env.LOCALAPPDATA, 'ExpeditionElectricalPlatform');
  const planPath = join(appPath, 'legacy-verification-closeout-v1.json');
  if (relative(planPath, path) !== '')
    throw new Error('Exact owner-controlled transfer plan path required.');
  const planFile = await readExactVerificationFile(planPath);
  if (planFile.digest !== planDigest)
    throw new Error('Transfer plan bytes differ from the reviewed digest.');
  const plan = JSON.parse(planFile.bytes.toString('utf8'));
  if (plan.format !== 'local-legacy-closeout-plan.v1' || plan.trustMode !== 'application_local')
    throw new Error('This host can apply only an explicitly application-local plan.');
  if (!Object.hasOwn(plan.transfer.decisionPins, id))
    throw new Error('Product outside this sealed plan.');
  const configuration = join(appPath, 'legacy-verification.json');
  const configFile = await readExactVerificationFile(configuration);
  if (
    configFile.digest !== plan.disabledConfigurationDigest ||
    JSON.parse(configFile.bytes.toString('utf8')).enablePublication !== false
  )
    throw new Error('The staged publication-disabled private configuration changed.');

  const authority = createMaintenanceAuthority(plan.maintenance);
  const service = createLocalVerificationPublisher(
    { ...plan.transfer, enablePublication: mode === 'apply' },
    authority,
    () => plan.ownerPrincipal,
  );
  const prior = await service.preview(id);
  print(prior);
  if (mode === 'preview') return;
  if (
    !digest(generation) ||
    !digest(expectedPreview) ||
    prior.live_generation !== generation ||
    prior.preview_digest !== expectedPreview ||
    prior.already_present
  )
    throw new Error('Review the fresh exact generation and preview before applying any transfer.');

  const receipt = await reserveOwnerReceipt(join(appPath, OWNER_RECEIPT_DIRECTORY), receiptPath, [
    plan.transfer.canonicalRoot,
    plan.transfer.privateCanonicalRoot,
    plan.transfer.ledgerRoot,
    plan.transfer.assessmentRoot,
    plan.transfer.snapshotRoot,
  ]);
  const decision = {
    format: 'local-verification-transfer-receipt.v1',
    authority: 'application_local',
    plan_digest: planDigest,
    principal_id: plan.ownerPrincipal,
    preview: prior,
    transfer_attempted: false,
  };
  try {
    const terminal = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    try {
      decision.rationale = (
        await terminal.question('Give your rationale for applying this completed decision: ')
      ).trim();
      const confirmation = await terminal.question(
        'Type ' + token + ' to apply this exact event: ',
      );
      if (!decision.rationale || confirmation !== token)
        throw new Error('Explicit owner authorization and a rationale are required.');
    } finally {
      terminal.close();
    }
    if (
      (await readExactVerificationFile(planPath)).digest !== planDigest ||
      (await readExactVerificationFile(configuration)).digest !== configFile.digest
    )
      throw new Error('Trusted owner configuration changed after the preview.');

    // The backup path is a fixed sibling receipt. Its serialized JSON companion
    // records the exact live pre-image for independently authorized recovery.
    const before = await readExactVerificationFile(prior.destination);
    if (before.digest !== prior.original_file_digest || before.generation !== generation)
      throw new Error('Live pre-image changed before backup or transfer.');
    const backupPath = receiptPath + '.original-yaml';
    const backup = await open(backupPath, 'wx', 0o600);
    try {
      await backup.writeFile(before.bytes);
      await backup.sync();
    } finally {
      await backup.close();
    }
    if ((await readExactVerificationFile(backupPath)).digest !== before.digest)
      throw new Error('Exact original record backup did not round-trip.');
    decision.original = { path: backupPath, sha256: before.digest };

    decision.transfer_attempted = true;
    decision.result = await service.publish(id, { generation, preview: expectedPreview });
    const verification = await service.preview(id);
    if (
      !verification.already_present ||
      verification.event_id !== prior.event_id ||
      verification.current_file_digest !== prior.proposed_file_digest
    )
      throw new Error('Independent live readback did not reproduce the exact transfer.');
    decision.readback = verification;
    print(decision.result);
  } catch (error) {
    decision.error = error instanceof Error ? error.message : String(error);
  }
  try {
    const saved = await receipt.save({ ...decision, recorded_at: new Date().toISOString() });
    console.log('Saved transfer receipt: %s', saved.path);
    console.log('Receipt SHA-256: %s', saved.digest);
  } catch (error) {
    if (decision.transfer_attempted)
      console.error('Transfer was attempted. Run preview for readback before any retry.');
    throw error;
  } finally {
    await receipt.dispose();
  }
  if (decision.error) throw new Error(decision.error);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
