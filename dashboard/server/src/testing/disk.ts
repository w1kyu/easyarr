import { promises as fs } from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';

/**
 * A full or read-only disk for tests. The errors are the ones Node 26 gave on real ext4 disks
 * (loop mounts, D-132). Undo with vi.restoreAllMocks().
 */
const problem = (code: 'ENOSPC' | 'EROFS' | 'ENOENT', syscall: string, file?: string) => {
  const [errno, text] = {
    ENOSPC: [-28, 'no space left on device'],
    EROFS: [-30, 'read-only file system'],
    ENOENT: [-2, 'no such file or directory'],
  }[code] as [number, string];
  return Object.assign(
    new Error(`${code}: ${text}, ${syscall}${file === undefined ? '' : ` '${file}'`}`),
    { errno, code, syscall, ...(file === undefined ? {} : { path: file }) },
  );
};

/** Files whose path matches can be created, but nothing fits into them. */
export function fullDisk(match = /./): void {
  const { open, writeFile } = fs;
  vi.spyOn(fs, 'open').mockImplementation(async (file, flags, mode) => {
    const handle = await open(file, flags, mode);
    if (match.test(String(file)))
      handle.writeFile = () => Promise.reject(problem('ENOSPC', 'write'));
    return handle;
  });
  vi.spyOn(fs, 'writeFile').mockImplementation(async (file, data, options) => {
    if (typeof file !== 'string' || !match.test(file)) return writeFile(file, data, options);
    await writeFile(file, '', options);
    throw problem('ENOSPC', 'write');
  });
}

/** Everything below `dir` can only be read. */
export function readOnlyDisk(dir: string): void {
  const inside = (file: unknown) => !path.relative(dir, String(file)).startsWith('..');
  const { access, mkdir, open, writeFile } = fs;
  vi.spyOn(fs, 'access').mockImplementation(async (file, mode) => {
    if (inside(file) && mode === fs.constants.W_OK) throw problem('EROFS', 'access', String(file));
    return access(file, mode);
  });
  vi.spyOn(fs, 'mkdir').mockImplementation(async (file, options) => {
    if (!inside(file)) return mkdir(file, options);
    const recursive = typeof options === 'object' && options?.recursive === true;
    const exists = await fs.stat(file).catch(() => null);
    if (exists && recursive) return undefined;
    // Yes, ENOENT: that is what Node says for a new folder with `recursive`.
    if (!exists) throw problem(recursive ? 'ENOENT' : 'EROFS', 'mkdir', String(file));
    return mkdir(file, options);
  });
  vi.spyOn(fs, 'open').mockImplementation(async (file, flags, mode) => {
    if (inside(file) && flags !== undefined && flags !== 'r')
      throw problem('EROFS', 'open', String(file));
    return open(file, flags, mode);
  });
  vi.spyOn(fs, 'writeFile').mockImplementation(async (file, data, options) => {
    if (inside(file)) throw problem('EROFS', 'open', String(file));
    return writeFile(file, data, options);
  });
}
