import { execFile } from 'node:child_process';
import { link, lstat, open, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  physicalVerificationDirectory,
  readExactVerificationFile,
  verificationFileDigest,
} from '@expedition/ingestion';

export const OWNER_RECEIPT_DIRECTORY = 'legacy-verification-receipts';

export function resolveReceiptPath(directory: string, requested: string) {
  if (
    !isAbsolute(requested) ||
    (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(requested)) ||
    !/^[a-z0-9][a-z0-9._-]*\.json$/i.test(basename(requested)) ||
    /^(con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(basename(requested)) ||
    relative(directory, dirname(resolve(requested))) !== ''
  ) {
    throw Error('Receipt path must be an absolute JSON filename directly in ' + directory);
  }
  return resolve(requested);
}

// The supported launchers already require owner-controlled inputs. Check the output
// boundary here as well so invoking Node in an owner console directly cannot skip it.
// The inbox PowerShell child reads security metadata only. It does not handle the
// verification command, console input, or receipt data.
export async function assertOwnerReceiptDirectory(directory: string) {
  const absolute = await physicalVerificationDirectory(directory);
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !/^[a-z]:[\\/]/i.test(systemRoot))
    throw Error('Windows system directory unavailable for receipt security checks');
  const probe = String.raw`
    $ErrorActionPreference = 'Stop'
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $trusted = @($sid, 'S-1-5-18', 'S-1-5-32-544')
    $mutation = [Security.AccessControl.FileSystemRights](
        [Security.AccessControl.FileSystemRights]::Write -bor
        [Security.AccessControl.FileSystemRights]::Delete -bor
        [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor
        [Security.AccessControl.FileSystemRights]::ChangePermissions -bor
        [Security.AccessControl.FileSystemRights]::TakeOwnership
    )
    $path = $env:EXPEDITION_RECEIPT_ACL_PATH
    foreach ($requireOwner in @($true, $true, $false)) {
        $entry = Get-Item -LiteralPath $path -Force
        if (!$entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Receipt directory or owner profile path is redirected'
        }
        $acl = [IO.Directory]::GetAccessControl($path)
        $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
        if ($owner -notin $trusted -or ($requireOwner -and $owner -ne $sid)) {
            throw 'Receipt directory or owner profile path has an unexpected owner'
        }
        foreach ($ace in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
            if ($ace.AccessControlType -eq 'Allow' -and ($ace.FileSystemRights -band $mutation) -and
                $ace.IdentityReference.Value -notin $trusted) {
                throw 'Receipt directory or owner profile path permits untrusted mutation'
            }
        }
        $path = Split-Path -Parent $path
    }
  `;
  try {
    await promisify(execFile)(
      join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(probe, 'utf16le').toString('base64'),
      ],
      { windowsHide: true, env: { ...process.env, EXPEDITION_RECEIPT_ACL_PATH: absolute } },
    );
  } catch (error) {
    throw Error('Receipt path failed the Windows owner and mutation-permission checks', {
      cause: error,
    });
  }
}

export async function reserveOwnerReceipt(
  directory: string,
  requested: string,
  verificationRoots: string[],
) {
  const path = resolveReceiptPath(directory, requested);
  for (const root of verificationRoots) {
    const physicalRoot = await physicalVerificationDirectory(root);
    const fromRoot = relative(physicalRoot, directory);
    const fromReceipt = relative(directory, physicalRoot);
    const outside = (path: string) =>
      isAbsolute(path) || path === '..' || path.startsWith('../') || path.startsWith('..\\');
    if (!outside(fromRoot) || !outside(fromReceipt))
      throw Error('Receipt directory must be separate from verification storage');
  }
  await assertOwnerReceiptDirectory(directory);
  return reserveReceipt(directory, path);
}

async function assertAbsent(path: string) {
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  throw Error('Receipt already exists: ' + path);
}

export async function reserveReceipt(directory: string, requested: string) {
  const path = resolveReceiptPath(directory, requested);
  await physicalVerificationDirectory(directory);
  await assertAbsent(path);
  const pending = path + '.pending';
  const handle = await open(pending, 'wx');
  let closed = false;
  let pendingRemoved = false;

  async function close() {
    if (!closed) {
      closed = true;
      await handle.close();
    }
  }

  async function removePending() {
    if (!pendingRemoved) {
      await unlink(pending);
      pendingRemoved = true;
    }
  }

  return {
    async save(value: unknown) {
      const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n');
      await handle.writeFile(bytes);
      await handle.sync();
      await close();
      // Publish a complete file with a no-replace link. Rename can replace a
      // target that appeared after reservation. Only this invocation owns pending.
      await link(pending, path);
      await removePending();
      const { digest } = await readExactVerificationFile(path);
      if (digest !== verificationFileDigest(bytes)) throw Error('Receipt readback digest mismatch');
      return { path, digest };
    },
    async dispose() {
      try {
        await close();
      } finally {
        await removePending();
      }
    },
  };
}
