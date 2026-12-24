import { z } from 'zod';

/**
 * state.json — everything EasyArr remembers except secrets (SPEC §7.2).
 * Bump STATE_SCHEMA_VERSION and add a migration in migrations.ts for every breaking change.
 */
export const STATE_SCHEMA_VERSION = 4;

export const vpnTestResultSchema = z.object({
  ok: z.boolean(),
  at: z.string(),
  /** Error code when not ok (see vpn/errors.ts). */
  code: z.string().nullable(),
  publicIp: z.string().nullable(),
  country: z.string().nullable(),
  /** true = VPN IP differs from the home IP, false = same (leak!), null = couldn't check. */
  homeIpHidden: z.boolean().nullable(),
  /**
   * Port forwarding at test time. Missing in tests saved before v0.0.22 (they were shown as "off"
   * by mistake; owner test 2026-11-27).
   */
  portForwarding: z
    .object({
      mode: z.enum(['off', 'auto', 'static']),
      port: z.number().int().nullable(),
      state: z.enum(['off', 'active', 'waiting']),
    })
    .optional(),
});
export type VpnTestResult = z.infer<typeof vpnTestResultSchema>;

/** A resource the wiring engine created or adopted in a service (SPEC §10.2, D-047). */
export const ledgerEntrySchema = z.object({
  /** Stable logical key, e.g. "sonarr.downloadclient.qbittorrent". */
  key: z.string(),
  service: z.string(),
  kind: z.string(),
  /** The service's own id for it (stringified). */
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  /** true = it existed already (e.g. made by the user) and EasyArr only took note of it. */
  adopted: z.boolean(),
  /** What the wizard entry pointed at (news server host, indexer URL). Optional: added for #5. */
  target: z.string().optional(),
  /**
   * Hash of the resource right after EasyArr created it: only an unchanged one may be removed.
   * Optional: missing for adopted resources and in files from before #5 (those are never removed).
   */
  fingerprint: z.string().optional(),
  /**
   * For a value that follows the wizard's answers (#7): what EasyArr wrote last, or two values while
   * a write is under way. Any other value in the app is the user's. Optional: missing in entries from
   * older versions and for values EasyArr never wrote.
   */
  written: z.array(z.string()).optional(),
});
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;

export const wiringRunSchema = z.object({
  at: z.string(),
  mode: z.enum(['run', 'repair', 'startup']),
  ok: z.boolean(),
  changes: z.number().int(),
});
export type WiringRunSummary = z.infer<typeof wiringRunSchema>;

export const stateSchema = z.object({
  schemaVersion: z.literal(STATE_SCHEMA_VERSION),
  createdAt: z.string(),
  wizard: z.object({
    completedSteps: z.array(z.string()),
    answers: z.record(z.string(), z.unknown()),
  }),
  ui: z.object({
    mode: z.enum(['simple', 'advanced']),
  }),
  /**
   * Automatic re-search of missing movies/episodes (D-067). Optional, so older files load as they
   * are (default RECHECK_DEFAULT_HOURS) and older versions simply ignore it.
   */
  searches: z
    .object({
      recheckHours: z.number().int().min(0).max(168),
      /** Take the offered alternative (other language/quality) without asking (D-068). */
      autoAccept: z.boolean().optional(),
    })
    .optional(),
  /**
   * Seerr requests EasyArr already sent again by itself after a network error, as
   * "<id>@<createdAt>" (D-105): one automatic retry each. Optional like `searches`.
   */
  requestRetries: z.array(z.string()).optional(),
  /** Items hidden with "Not now" (D-141): id → until when (ms). Optional like `searches`. */
  stuckDismissed: z.record(z.string(), z.number()).optional(),
  /** Automatic backups (phase 08, D-069). Optional: older files load as they are (defaults). */
  backups: z
    .object({
      enabled: z.boolean(),
      hour: z.number().int().min(0).max(23),
      minute: z.number().int().min(0).max(59),
      keep: z.number().int().min(1).max(30),
      timeZone: z.string(),
      lastAuto: z
        .object({
          at: z.string(),
          /** The local day (in timeZone) it ran for, "2026-11-09": one automatic backup a day. */
          day: z.string(),
          ok: z.boolean(),
          error: z.string().nullable(),
        })
        .nullable(),
    })
    .optional(),
  /**
   * Init replaced a damaged or missing state.json/secrets.json (D-120): when, and the date of the
   * backup it used (null = none, the user has to answer again). Optional like `searches`.
   */
  recovered: z.object({ at: z.string(), backup: z.string().nullable() }).optional(),
  /**
   * The owner's account from wizard step 3 (v2). Only a password *hash* lives here; the plaintext
   * is in secrets.json because it must be applied to Jellyfin later (phase 05).
   */
  account: z
    .object({ username: z.string(), passwordHash: z.string(), updatedAt: z.string() })
    .nullable(),
  /** VPN settings without secrets (v3, phase 04). Secret field values live in secrets.json. */
  vpn: z
    .object({
      provider: z.string(),
      protocol: z.enum(['wireguard', 'openvpn']),
      locations: z.array(z.string()),
      portForwarding: z.boolean(),
      forwardedPort: z.number().int().nullable(),
      freePlan: z.boolean(),
      /** Non-secret field values (e.g. WireGuard addresses). */
      fields: z.record(z.string(), z.string()),
      configuredAt: z.string(),
      lastTest: vpnTestResultSchema.nullable(),
    })
    .nullable(),
  /** Wiring engine (v4, phase 05): what EasyArr created in each service, and settings it set once. */
  wiring: z.object({
    ledger: z.array(ledgerEntrySchema),
    /** Keys of one-time settings already applied (never re-applied: the user may have changed them). */
    applied: z.array(z.string()),
    /** The two lists above started empty in an install that existed before (D-124). */
    historyLost: z.boolean().optional(),
    lastRun: wiringRunSchema.nullable(),
    /** The wizard's answers that the last good run used (D-144). Missing in older files. */
    answers: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type State = z.infer<typeof stateSchema>;

export function defaultState(now = new Date()): State {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    createdAt: now.toISOString(),
    wizard: { completedSteps: [], answers: {} },
    ui: { mode: 'simple' },
    account: null,
    vpn: null,
    wiring: { ledger: [], applied: [], lastRun: null },
  };
}

/** secrets.json — API keys and other credentials. chmod 600, never logged (SPEC §7.2). */
export const SECRETS_SCHEMA_VERSION = 4;

export const secretsSchema = z.object({
  schemaVersion: z.literal(SECRETS_SCHEMA_VERSION),
  apiKeys: z.record(z.string(), z.string()),
  /**
   * Plaintext account password (v2), needed to set up Jellyfin. `pending`: the new password of a
   * change that hasn't ended yet (D-112).
   */
  account: z.object({ password: z.string(), pending: z.string().optional() }).nullable(),
  /** Secret VPN field values (v3): keys, usernames, passwords, certificates, config files. */
  vpn: z.object({ fields: z.record(z.string(), z.string()) }).nullable(),
  /** Usenet passwords and indexer API keys (v4), keyed by the wizard entry's id. */
  usenet: z
    .object({
      servers: z.record(z.string(), z.string()),
      indexers: z.record(z.string(), z.string()),
    })
    .nullable(),
});
export type Secrets = z.infer<typeof secretsSchema>;

export function defaultSecrets(): Secrets {
  return {
    schemaVersion: SECRETS_SCHEMA_VERSION,
    apiKeys: {},
    account: null,
    vpn: null,
    usenet: null,
  };
}
