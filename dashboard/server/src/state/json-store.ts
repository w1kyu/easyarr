import type { z } from 'zod';
import { readFileIfExists, writeFilesAtomic, type FileToWrite } from '../fs-util.js';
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

/** Saves documents (and files) that belong together: a full disk changes none of them (D-132). */
export async function saveTogether(...changes: Change[]): Promise<void> {
  await writeFilesAtomic(changes);
  for (const c of changes) c.saved?.();
}

/**
 * A versioned JSON document on disk (chmod 600, atomic writes, schema-validated, migrated on load).
 * A corrupt or invalid file is never overwritten silently — loading throws so a human can look.
 */
export class JsonStore<T> {
  constructor(private readonly opts: JsonStoreOptions<T>) {}

  get file(): string {
    return this.opts.file;
  }

  /** Load the document, creating it with defaults if missing. `created` = file was just written. */
  async load(): Promise<{ value: T; created: boolean; migrated: boolean }> {
    const raw = await readFileIfExists(this.opts.file);
    if (raw === undefined) {
      const value = this.opts.defaults();
      await this.save(value);
      return { value, created: true, migrated: false };
    }
    const { value, migrated } = this.parse(raw);
    if (migrated) await this.save(value);
    else this.opts.onChange?.(value);
    return { value, created: false, migrated };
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
    return {
      file: this.opts.file,
      data: `${JSON.stringify(checked, null, 2)}\n`,
      mode: 0o600,
      saved: () => this.opts.onChange?.(checked),
    };
  }
}
