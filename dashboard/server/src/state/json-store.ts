import type { z } from 'zod';
import { readFileIfExists, writeFilesAtomic, type FileToWrite } from '../fs-util.js';
import { Mutex } from './mutex.js';
import { DamagedFileError, migrate, type Migration } from './migrations.js';

export interface JsonStoreOptions<T> {
  file: string;
  schema: z.ZodType<T>;
  version: number;
  migrations: readonly Migration[];
  defaults: () => T;
  /** Called with the document after every load and save (keeps the redactor's list current). */
  onChange?: (value: T) => void;
}

interface Change extends FileToWrite {
  saved?: () => void;
}

/** One write at a time. Not the state lock: load() repairs a file inside and outside of that one. */
const writes = new Mutex();

/** Saves documents (and files) that belong together: a full disk changes none of them (D-132). */
export function saveTogether(...changes: Change[]): Promise<void> {
  return writes.run(() => write(changes));
}

async function write(changes: Change[]): Promise<void> {
  await writeFilesAtomic(changes);
  for (const c of changes) c.saved?.();
}

/**
 * The last good text of each file. If the file is damaged or removed while EasyArr runs, it comes back
 * from here (D-136); otherwise every page failed until a restart, or the setup looked new.
 */
const lastGood = new Map<string, string>();

/** For init: at a start only the disk counts. */
export function forgetLastGood(): void {
  lastGood.clear();
}

/**
 * A versioned JSON document on disk (chmod 600, atomic writes, schema-validated, migrated on load).
 * A corrupt or invalid file is never overwritten silently: its text is kept, and without a last good
 * text loading throws (init repairs it at the next start, D-120).
 */
export class JsonStore<T> {
  constructor(private readonly opts: JsonStoreOptions<T>) {}

  get file(): string {
    return this.opts.file;
  }

  /** Load the document, creating it with defaults if missing. `created` = file was just written. */
  async load(): Promise<{ value: T; created: boolean; migrated: boolean }> {
    const raw = await readFileIfExists(this.opts.file);
    if (raw === undefined) return this.putBack(raw);
    let parsed;
    try {
      parsed = this.parse(raw);
    } catch (err) {
      if (!(err instanceof DamagedFileError) || !lastGood.has(this.opts.file)) throw err;
      return this.putBack(raw);
    }
    const { value, migrated } = parsed;
    if (migrated) await this.save(value);
    else {
      lastGood.set(this.opts.file, raw);
      this.opts.onChange?.(value);
    }
    return { value, created: false, migrated };
  }

  /** Replaces a damaged or missing file, unless somebody saved it since it was read as `raw`. */
  private async putBack(raw: string | undefined) {
    const { file } = this.opts;
    const done = await writes.run(async () => {
      if ((await readFileIfExists(file)) !== raw) return undefined;
      const good = lastGood.get(file);
      const value = good === undefined ? this.opts.defaults() : this.parse(good).value;
      const kept = { file: `${file}.broken-while-running`, data: raw ?? '', mode: 0o600 };
      await write([...(raw === undefined ? [] : [kept]), this.change(value)]);
      return { value, created: good === undefined, migrated: false };
    });
    return done ?? this.load();
  }

  /** Checks and migrates a document's text. Reads and writes nothing. */
  parse(raw: string): { value: T; migrated: boolean } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new DamagedFileError(`${this.opts.file} is not valid JSON: ${(err as Error).message}`, {
        cause: err,
      });
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new DamagedFileError(`${this.opts.file} must contain a JSON object`);
    }
    const { doc, migrated } = migrate(
      parsed as Record<string, unknown>,
      this.opts.version,
      this.opts.migrations,
    );
    const result = this.opts.schema.safeParse(doc);
    if (!result.success) {
      throw new DamagedFileError(`${this.opts.file} failed validation: ${result.error.message}`);
    }
    return { value: result.data, migrated };
  }

  async save(value: T): Promise<void> {
    await saveTogether(this.change(value));
  }

  /** What save() would write, for saveTogether(). */
  change(value: T): Change {
    const checked = this.opts.schema.parse(value);
    const data = `${JSON.stringify(checked, null, 2)}\n`;
    return {
      file: this.opts.file,
      data,
      mode: 0o600,
      saved: () => {
        lastGood.set(this.opts.file, data);
        this.opts.onChange?.(checked);
      },
    };
  }
}
