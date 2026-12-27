import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface FileToWrite {
  file: string;
  data: string | Uint8Array;
  mode?: number;
  /** Publish only if the name is still free (automatic backups in Files). */
  createOnly?: boolean;
}

/**
 * Write a file atomically: temp file in the same directory → fsync → rename → fsync dir.
 * A crash leaves either the old or the new content, never a half-written file.
 */
export function writeFileAtomic(
  file: string,
  data: string | Uint8Array,
  mode = 0o600,
): Promise<void> {
  return writeFilesAtomic([{ file, data, mode }]);
}

/**
 * Several files as one change: all of them are on disk before the first one gets its name, so a disk
 * that is or becomes full leaves every old file as it was (D-132).
 * shortcut: a power loss between two renames still leaves a mix, use a journal if that is ever seen.
 */
export async function writeFilesAtomic(files: readonly FileToWrite[]): Promise<void> {
  const staged: { tmp: string; file: string; createOnly: boolean }[] = [];
  try {
    for (const { file, data, mode = 0o600, createOnly = false } of files) {
      const dir = path.dirname(file);
      await fs.mkdir(dir, { recursive: true });
      const tmp = path.join(
        dir,
        `.${path.basename(file)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`,
      );
      const handle = await fs.open(tmp, 'w', mode);
      staged.push({ tmp, file, createOnly });
      try {
        await handle.writeFile(data, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.chmod(tmp, mode);
    }
    for (const { tmp, file, createOnly } of staged) {
      if (createOnly) {
        await fs.link(tmp, file);
        await fs.unlink(tmp);
      } else await fs.rename(tmp, file);
    }
  } catch (err) {
    for (const { tmp } of staged) await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
  for (const dir of new Set(files.map((f) => path.dirname(f.file)))) {
    try {
      const dirHandle = await fs.open(dir, 'r');
      await dirHandle.sync();
      await dirHandle.close();
    } catch {
      // Directory fsync is best-effort (not supported on every filesystem).
    }
  }
}

/**
 * Removes the temp files of `file` that a power loss or a crash left behind (they can hold secrets).
 * Only while nothing else writes the file.
 */
export async function removeStaleTemps(file: string): Promise<string[]> {
  const dir = path.dirname(file);
  const prefix = `.${path.basename(file)}.`;
  const removed: string[] = [];
  for (const name of await fs.readdir(dir).catch(() => [])) {
    if (!name.startsWith(prefix) || !/^\d+\.[0-9a-f]{8}\.tmp$/.test(name.slice(prefix.length)))
      continue;
    // Best effort: a leftover file must not stop the start.
    await fs.rm(path.join(dir, name)).then(
      () => removed.push(name),
      () => undefined,
    );
  }
  return removed;
}

/** Is the disk the reason why this failed? The web app has a text for each of the two codes (D-132). */
export function diskProblem(err: unknown): 'disk_full' | 'disk_read_only' | null {
  const code = (err as NodeJS.ErrnoException | null | undefined)?.code;
  return code === 'ENOSPC' ? 'disk_full' : code === 'EROFS' ? 'disk_read_only' : null;
}

export async function readFileIfExists(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
}

/** chown only when running as root (inside the init container); no-op in tests/dev. */
export async function chownIfRoot(target: string, uid: number, gid: number): Promise<void> {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    await fs.chown(target, uid, gid);
  }
}
