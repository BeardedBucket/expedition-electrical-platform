import { createInterface } from 'node:readline/promises';
import { dirname, join, relative } from 'node:path';
import { readExactVerificationFile } from '@expedition/ingestion';
import { LEGACY_VERIFICATION_CONFIRMATION } from '@expedition/engineering-core/canonical-verification';
import {
  LegacyContentVerification,
  readLegacyVerificationDeployment,
} from './legacy-verification.js';
import { OWNER_RECEIPT_DIRECTORY, reserveOwnerReceipt } from './legacy-verification-receipt.js';

async function main() {
  const args = process.argv.slice(2);
  const [mode, id] = args;
  const positionalCount = mode === 'confirm' ? 3 : 2;
  const reviewedDigest = mode === 'confirm' ? args[2] : undefined;
  const receiptPath = args[positionalCount + 1];
  const withoutReceipt = args.length === positionalCount;
  const config = process.env.EXPEDITION_LEGACY_OWNER_CONFIG;
  const expectedConfig = join(
    process.env.LOCALAPPDATA ?? '',
    'ExpeditionElectricalPlatform',
    'legacy-verification.json',
  );
  if (
    process.platform !== 'win32' ||
    !config ||
    !process.env.LOCALAPPDATA ||
    relative(expectedConfig, config) !== '' ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    !id ||
    !['preview', 'confirm', 'readback'].includes(mode ?? '') ||
    (!withoutReceipt &&
      (args.length !== positionalCount + 2 ||
        args[positionalCount] !== '--receipt' ||
        !receiptPath))
  )
    throw Error('Use the owner maintenance launcher from an interactive Windows console');
  const { file: configuration, deployment } = await readLegacyVerificationDeployment(config);
  if (deployment.ownerLabel !== 'BeardedBucket — Project Owner (Human)')
    throw Error('Unexpected deployment owner attribution');
  const service = new LegacyContentVerification(deployment);
  const directory = join(dirname(expectedConfig), OWNER_RECEIPT_DIRECTORY);
  const receipt = receiptPath
    ? await reserveOwnerReceipt(directory, receiptPath, [
        deployment.canonicalRoot,
        deployment.ledgerRoot,
        deployment.assessmentRoot,
        deployment.snapshotRoot,
      ])
    : undefined;
  const result: {
    format: string;
    authority: string;
    operation: string;
    identity: string;
    configuration_sha256: string;
    preview?: Awaited<ReturnType<typeof service.preview>>;
    confirmation_attempted: boolean;
    confirmation?: Awaited<ReturnType<typeof service.publish>>;
    readback?: Awaited<ReturnType<typeof service.preview>>;
    error?: string;
  } = {
    format: 'legacy-owner-verification-receipt.v1',
    authority: 'diagnostic_only',
    operation: mode!,
    identity: id,
    configuration_sha256: configuration.digest,
    confirmation_attempted: false,
  };
  try {
    await run(config, id);
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  }
  if (receipt) {
    try {
      try {
        const saved = await receipt.save({ ...result, recorded_at: new Date().toISOString() });
        console.log('Saved diagnostic receipt: %s', saved.path);
        console.log('Receipt SHA-256: %s', saved.digest);
      } finally {
        await receipt.dispose();
      }
    } catch (error) {
      if (result.error) console.error(result.error);
      if (result.confirmation_attempted)
        console.error('Confirmation was attempted. Use readback before any retry.');
      throw error;
    }
  }
  if (result.error !== undefined) throw Error(result.error);

  async function run(config: string, id: string) {
    const preview = await service.preview(id);
    result.preview = preview;
    console.log(JSON.stringify(preview, null, 2));
    if (mode !== 'confirm') return;
    if (
      !reviewedDigest ||
      !preview.publication_enabled ||
      !preview.eligible ||
      preview.approval_preview_digest !== reviewedDigest
    )
      throw Error(
        'Current preview is ineligible, disabled or differs from the owner-reviewed digest',
      );
    const terminal = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    try {
      const rationale = await terminal.question(
        'Enter your rationale for verifying this exact content: ',
      );
      const token = await terminal.question(
        'Type ' + LEGACY_VERIFICATION_CONFIRMATION + ' to authorize publication: ',
      );
      if (token !== LEGACY_VERIFICATION_CONFIRMATION || !rationale.trim())
        throw Error('Publication requires a distinct explicit confirmation and rationale');
      if ((await readExactVerificationFile(config)).digest !== configuration.digest)
        throw Error('Deployment configuration changed after preview');
      result.confirmation_attempted = true;
      result.confirmation = await service.publish(id, {
        decision: LEGACY_VERIFICATION_CONFIRMATION,
        preview_digest: reviewedDigest,
        rationale,
      });
      console.log(JSON.stringify(result.confirmation, null, 2));
      if (receipt) result.readback = await service.preview(id);
    } finally {
      terminal.close();
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
