import { promises as fs } from 'node:fs';
import path from 'node:path';
import { AUTO_NAME, readBackup, SECRETS_FILE, STATE_FILE } from '../backup/format.js';
import { readFileIfExists } from '../fs-util.js';
import {
  DamagedFileError,
  defaultSecrets,
  defaultState,
  forgetLastGood,
  secretsStore,
  stateStore,
  type JsonStore,
  type Secrets,
  type State,
} from '../state/index.js';

/**
 * Loads state.json and secrets.json and returns the secrets. A damaged or missing one comes back from
 * the newest automatic backup, else it starts empty; the damaged file is kept (D-120). An error here
 * would stop all of EasyArr, and its user could only repair that in a terminal.
 */
export async function loadOwnFiles(opts: {
  stateDir: string;
  backupsDir: string;
  /** From Gluetun's own config file: proves that this install existed before, and whose backup it is. */
  gluetunKey: string | undefined;
  changes: string[];
}): Promise<Secrets> {
  const { changes } = opts;
  forgetLastGood();
  const states = stateStore(opts.stateDir);
  const secrets = secretsStore(opts.stateDir);

  const read = async <T>(store: JsonStore<T>, gluetunKey?: string): Promise<T | undefined> => {
    const name = `easyarr/${path.basename(store.file)}`;
    // Init is root and could read the file anyway, but the dashboard could not.
    await fs.chmod(store.file, 0o600).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
    if (gluetunKey && (await readFileIfExists(store.file)) === undefined) {
      changes.push(`${name} was missing`);
      return undefined;
    }
    try {
      const { value, created, migrated } = await store.load();
      if (created) changes.push(`created ${name}`);
      if (migrated) changes.push(`migrated ${name}`);
      return value;
    } catch (err) {
      // A file from a newer EasyArr or a disk error: the content may be fine, so stop.
      if (!(err instanceof DamagedFileError)) throw err;
      return undefined;
    }
  };
  const secret = await read(secrets, opts.gluetunKey);
  // secrets.json first: Gluetun's file can be damaged too, and then holds no key or a random one.
  const gluetunKey = secret?.apiKeys['gluetun'] ?? opts.gluetunKey;
  const state = await read(states, gluetunKey);
  if (state && secret) return secret;

  if (!state) await setAside(states.file, changes);
  if (!secret) await setAside(secrets.file, changes);
  const backup = gluetunKey ? await newestBackup(opts.backupsDir, gluetunKey) : undefined;
  const newSecrets = secret ??
    backup?.secrets ?? { ...defaultSecrets(), apiKeys: gluetunKey ? { gluetun: gluetunKey } : {} };
  const newState: State = {
    ...(state ?? backup?.state ?? stateWithoutHistory()),
    recovered: { at: new Date().toISOString(), backup: backup?.createdAt ?? null },
  };
  if (newState.account && !newSecrets.account) {
    // The passwords are gone: ask for them again. The other answers stay.
    newState.account = { ...newState.account, passwordHash: '' };
    newState.wizard = {
      ...newState.wizard,
      completedSteps: newState.wizard.completedSteps.filter(
        (s) => s !== 'account' && s !== 'usenet' && s !== 'finish',
      ),
    };
  }
  // State first: if this stops half way, the other file is still missing and the next start repeats it.
  await states.save(newState);
  if (!secret) await secrets.save(newSecrets);
  changes.push(
    backup ? `restored from the backup of ${backup.createdAt}` : 'no usable backup: started empty',
  );
  return newSecrets;
}

function stateWithoutHistory(): State {
  const state = defaultState();
  return { ...state, wiring: { ...state.wiring, historyLost: true } };
}

/** Renames a damaged file to `<name>.broken`. An earlier `.broken` file is kept too. */
async function setAside(file: string, changes: string[]): Promise<void> {
  if ((await readFileIfExists(file)) === undefined) return;
  const first = `${file}.broken`;
  const target = (await readFileIfExists(first)) === undefined ? first : `${first}-${Date.now()}`;
  await fs.rename(file, target);
  changes.push(`easyarr/${path.basename(file)} was damaged: kept as ${path.basename(target)}`);
}

/** The newest automatic backup of this install that can be read (they have no password). */
async function newestBackup(
  dir: string,
  gluetunKey: string,
): Promise<{ createdAt: string; state: State; secrets: Secrets } | undefined> {
  const names = (await fs.readdir(dir)).filter((n) => AUTO_NAME.test(n));
  for (const name of names.sort().reverse()) {
    try {
      const { manifest, files } = await readBackup(await fs.readFile(path.join(dir, name)));
      if (manifest.kind !== 'automatic') continue;
      const text = (file: string) => files.get(file)?.toString('utf8') ?? '';
      const secrets = secretsStore(dir).parse(text(SECRETS_FILE)).value;
      // Backups of an earlier install stay in this folder after an uninstall (D-089).
      if (secrets.apiKeys['gluetun'] !== gluetunKey) continue;
      return {
        createdAt: manifest.createdAt,
        state: stateStore(dir).parse(text(STATE_FILE)).value,
        secrets,
      };
    } catch {
      // Damaged, or from a newer EasyArr: try the one before it.
    }
  }
  return undefined;
}
