import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GpuKind, SystemInfo } from '@easyarr/shared';
import { diskProblem } from '../fs-util.js';

export interface CollectOptions {
  /** EasyArr's media folder (the /data mount); free space is measured here. */
  dataDir: string;
  /** Where device nodes live (`/dev`); overridable for tests. */
  devDir?: string;
  env?: Record<string, string | undefined>;
  arch?: string;
  totalMemoryBytes?: number;
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

/**
 * GPU devices umbrelOS mapped into this container. With `permissions: [GPU]` umbreld adds the
 * host's /dev/dri (Intel/AMD, plus /dev/kfd for ROCm) and NVIDIA devices + NVIDIA_VISIBLE_DEVICES
 * to every service of the app when a GPU exists, and nothing otherwise (D-027, Verified facts).
 */
export async function detectGpu(
  devDir = '/dev',
  env: Record<string, string | undefined> = process.env,
): Promise<{ kind: GpuKind; devices: string[] }> {
  const devNames = await listDir(devDir);
  const nvidia = devNames.filter((n) => /^nvidia\d+$/.test(n)).map((n) => path.join(devDir, n));
  const visible = env['NVIDIA_VISIBLE_DEVICES'];
  if (nvidia.length > 0 || (visible && !['void', 'none', ''].includes(visible))) {
    return { kind: 'nvidia', devices: nvidia };
  }
  const dri = (await listDir(path.join(devDir, 'dri')))
    .filter((n) => n.startsWith('renderD'))
    .map((n) => path.join(devDir, 'dri', n));
  if (dri.length > 0) return { kind: 'dri', devices: dri.sort() };
  return { kind: 'none', devices: [] };
}

export async function diskSpace(
  dir: string,
): Promise<{ freeBytes: number; totalBytes: number } | null> {
  try {
    const s = await fs.statfs(dir);
    return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

/** With less than this, saves fail or are about to. */
const FULL_BELOW_BYTES = 10_000_000;

/**
 * Can EasyArr save its files at all (D-132)? Asks only, writes nothing. `mediaDir` is mounted
 * read-only in the dashboard on purpose, so it only counts for the free space.
 */
export async function diskTrouble(
  writableDirs: readonly string[],
  mediaDir: string,
): Promise<'diskReadOnly' | 'diskFull' | null> {
  for (const dir of writableDirs) {
    const err = await fs.access(dir, fs.constants.W_OK).catch((e: unknown) => e);
    if (diskProblem(err) === 'disk_read_only') return 'diskReadOnly';
  }
  for (const dir of [...writableDirs, mediaDir]) {
    const space = await diskSpace(dir);
    if (space && space.totalBytes > 0 && space.freeBytes < FULL_BELOW_BYTES) return 'diskFull';
  }
  return null;
}

/** Raw facts for wizard step 2. Verdicts are computed by `evaluateSystem` in @easyarr/shared. */
export async function collectSystemInfo(opts: CollectOptions): Promise<SystemInfo> {
  return {
    arch: opts.arch ?? os.arch(),
    // Containers see the host's RAM (umbrelOS sets no memory limits on apps).
    totalMemoryBytes: opts.totalMemoryBytes ?? os.totalmem(),
    disk: await diskSpace(opts.dataDir),
    gpu: await detectGpu(opts.devDir, opts.env),
  };
}
