import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { removeStaleTemps, writeFilesAtomic } from './fs-util.js';
import { fullDisk } from './testing/disk.js';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-fs-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

it('a disk that gets full before the last file leaves every old file, and no temp file', async () => {
  const [a, b] = [path.join(dir, 'a.json'), path.join(dir, 'b.json')];
  await writeFilesAtomic([
    { file: a, data: 'old a' },
    { file: b, data: 'old b' },
  ]);
  fullDisk(/b\.json/);
  await expect(
    writeFilesAtomic([
      { file: a, data: 'new a' },
      { file: b, data: 'new b' },
    ]),
  ).rejects.toMatchObject({ code: 'ENOSPC' });
  expect(await fs.readFile(a, 'utf8')).toBe('old a');
  expect(await fs.readFile(b, 'utf8')).toBe('old b');
  expect((await fs.readdir(dir)).sort()).toEqual(['a.json', 'b.json']);
});

it('removes only the temp files of the file it is asked for', async () => {
  const mine = '.state.json.17.0a1b2c3d.tmp';
  const others = [
    'state.json',
    '.state.json.tmp',
    '.state.json.17.0a1b2c3d.tmp.txt',
    '.secrets.json.17.0a1b2c3d.tmp',
    'state.json.17.0a1b2c3d.tmp',
  ];
  for (const f of [mine, ...others]) await fs.writeFile(path.join(dir, f), 'x');
  expect(await removeStaleTemps(path.join(dir, 'state.json'))).toEqual([mine]);
  expect((await fs.readdir(dir)).sort()).toEqual(others.sort());
  expect(await removeStaleTemps(path.join(dir, 'missing', 'state.json'))).toEqual([]);
});
