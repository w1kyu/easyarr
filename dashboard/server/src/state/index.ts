import path from 'node:path';
import { noteSecrets, noteState } from '../support/known.js';
import { JsonStore } from './json-store.js';
import { secretsMigrations, stateMigrations } from './migrations.js';
import {
  defaultSecrets,
  defaultState,
  SECRETS_SCHEMA_VERSION,
  secretsSchema,
  STATE_SCHEMA_VERSION,
  stateSchema,
  type Secrets,
  type State,
} from './schema.js';

export * from './schema.js';
export { forgetLastGood, JsonStore, saveTogether } from './json-store.js';
export { DamagedFileError, NewerFileError } from './migrations.js';

export function stateStore(stateDir: string, opts: { notify?: boolean } = {}): JsonStore<State> {
  return new JsonStore({
    file: path.join(stateDir, 'state.json'),
    schema: stateSchema,
    version: STATE_SCHEMA_VERSION,
    migrations: stateMigrations,
    defaults: () => defaultState(),
    ...(opts.notify !== false ? { onChange: noteState } : {}),
  });
}

export function secretsStore(
  stateDir: string,
  opts: { notify?: boolean } = {},
): JsonStore<Secrets> {
  return new JsonStore({
    file: path.join(stateDir, 'secrets.json'),
    schema: secretsSchema,
    version: SECRETS_SCHEMA_VERSION,
    migrations: secretsMigrations,
    defaults: defaultSecrets,
    ...(opts.notify !== false ? { onChange: noteSecrets } : {}),
  });
}
