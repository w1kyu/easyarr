import { containerName } from '@easyarr/shared';
import { z } from 'zod';
import { HttpClient, ServiceError } from '../http.js';
import type { JellyfinClient } from './jellyfin.js';

/**
 * Seerr (Jellyseerr) v3.5.1 API, the parts the wiring engine needs. The first admin can only be
 * created by logging in with a Jellyfin admin (POST /auth/jellyfin, cookie session); after that
 * EasyArr uses Seerr's API key (X-Api-Key acts as user 1).
 */
export const MEDIA_SERVER_NOT_CONFIGURED = 4;
export const JELLYFIN = 2;

const publicSettingsSchema = z.object({
  initialized: z.boolean(),
  mediaServerType: z.number(),
  /** Made once per install of Seerr; a reset makes a new one. */
  vapidPublic: z.string().optional(),
});

const librarySchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  type: z.string(),
});

// Loose: GET returns the whole entry (API key included, unmasked) and PUT replaces it.
export const servarrInstanceSchema = z.looseObject({
  id: z.number(),
  name: z.string(),
  hostname: z.string(),
  port: z.number(),
  baseUrl: z.string().nullish(),
  externalUrl: z.string().nullish(),
});
export type SeerrServarr = z.infer<typeof servarrInstanceSchema>;

const testResultSchema = z.object({
  profiles: z.array(z.object({ id: z.number(), name: z.string() })),
  rootFolders: z.array(z.object({ id: z.number(), path: z.string() })),
});

// GET /settings/jellyfin returns the stored Jellyfin API key unmasked (admin only).
const jellyfinSettingsSchema = z.looseObject({
  ip: z.string(),
  port: z.number(),
  useSsl: z.boolean().nullish(),
  urlBase: z.string().nullish(),
  apiKey: z.string().nullish(),
});
export type SeerrJellyfinSettings = z.infer<typeof jellyfinSettingsSchema>;

const userSchema = z.looseObject({
  id: z.number(),
  jellyfinUserId: z.string().nullish(),
  jellyfinUsername: z.string().nullish(),
});

export interface ServarrTarget {
  hostname: string;
  port: number;
  apiKey: string;
  baseUrl: string;
}

export class SeerrClient {
  private readonly http: HttpClient;

  constructor(baseUrl: string, fetchImpl?: typeof fetch) {
    this.http = new HttpClient({
      service: 'jellyseerr',
      baseUrl,
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }

  /** Anonymous; also the readiness probe (/status would call GitHub). */
  publicSettings() {
    return this.http.json('/api/v1/settings/public', publicSettingsSchema);
  }

  /** Anonymous: Seerr asks the Jellyfin it is linked to for a Quick Connect code. */
  async quickConnectSecret(): Promise<string> {
    const r = await this.http.json(
      '/api/v1/auth/jellyfin/quickconnect/initiate',
      z.object({ secret: z.string().min(1) }),
      { method: 'POST' },
    );
    return r.secret;
  }

  /**
   * Logs in with the Jellyfin account and returns the session cookie. On first run (`firstRun`)
   * this creates Seerr's admin and connects Jellyfin; sending the host again later is an error.
   * `'relink'`: while the media server type is "not configured", Seerr links admin user 1 to this
   * Jellyfin account again and makes a new Jellyfin API key (auth.ts "editing admin user").
   */
  async loginWithJellyfin(
    username: string,
    password: string,
    jellyfin: { hostname: string; port: number } | 'relink' | null,
  ): Promise<string> {
    const body: Record<string, unknown> = { username, password };
    if (jellyfin === 'relink') {
      body['serverType'] = JELLYFIN;
    } else if (jellyfin) {
      Object.assign(body, {
        hostname: jellyfin.hostname,
        port: jellyfin.port,
        useSsl: false,
        urlBase: '',
        serverType: JELLYFIN,
      });
    }
    // Long: EasyArr can't tell later whether a first sign-in without an answer was its own (D-155).
    const res = await this.http.raw('/api/v1/auth/jellyfin', {
      method: 'POST',
      body,
      timeoutMs: 60_000,
    });
    if (!res.ok) {
      const text = await this.http.network('POST /api/v1/auth/jellyfin', () => res.text());
      let message = text.slice(0, 200);
      try {
        message = String(
          (JSON.parse(text) as { message?: string; error?: string }).message ?? message,
        );
      } catch {
        // keep the raw text
      }
      const code =
        res.status === 401 || res.status === 403 ? 'auth' : res.status >= 500 ? 'http' : 'rejected';
      throw new ServiceError(
        'jellyseerr',
        code,
        `POST /api/v1/auth/jellyfin → HTTP ${res.status}`,
        res.status,
        [message],
      );
    }
    // Seerr saves the session after the headers and before the end of the body: a request sent
    // sooner gets 403 (express-session `writetop`, D-128).
    await this.http.network('POST /api/v1/auth/jellyfin', () => res.text());
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('connect.sid='));
    if (!cookie)
      throw new ServiceError('jellyseerr', 'invalid_response', 'login gave no session cookie');
    return cookie.split(';')[0] as string;
  }

  /** Seerr's API key, read with an admin session. */
  async apiKey(cookie: string): Promise<string> {
    const main = await this.http.json(
      '/api/v1/settings/main',
      z.object({ apiKey: z.string().min(1) }),
      {
        headers: { cookie },
      },
    );
    return main.apiKey;
  }

  async keyWorks(apiKey: string): Promise<boolean> {
    try {
      await this.http.json('/api/v1/settings/main', undefined, {
        headers: { 'x-api-key': apiKey },
      });
      return true;
    } catch (err) {
      if (err instanceof ServiceError && err.code === 'auth') return false;
      throw err;
    }
  }

  /** Re-reads Jellyfin's libraries (movies + shows only; new ones start disabled). */
  syncLibraries(apiKey: string) {
    return this.http.json('/api/v1/settings/jellyfin/library/sync', z.array(librarySchema), {
      method: 'POST',
      headers: { 'x-api-key': apiKey },
    });
  }

  async enableLibrary(apiKey: string, id: string): Promise<void> {
    await this.http.json(`/api/v1/settings/jellyfin/library/${encodeURIComponent(id)}`, undefined, {
      method: 'PUT',
      headers: { 'x-api-key': apiKey },
      body: { enabled: true },
    });
  }

  list(apiKey: string, kind: 'sonarr' | 'radarr'): Promise<SeerrServarr[]> {
    return this.http.json(`/api/v1/settings/${kind}`, z.array(servarrInstanceSchema), {
      headers: { 'x-api-key': apiKey },
    });
  }

  /** Seerr connects to Sonarr/Radarr and returns its quality profiles and root folders. */
  test(apiKey: string, kind: 'sonarr' | 'radarr', target: ServarrTarget) {
    return this.http.json(`/api/v1/settings/${kind}/test`, testResultSchema, {
      method: 'POST',
      headers: { 'x-api-key': apiKey },
      body: { ...target, useSsl: false },
      timeoutMs: 30_000,
    });
  }

  async add(
    apiKey: string,
    kind: 'sonarr' | 'radarr',
    body: Record<string, unknown>,
  ): Promise<number> {
    const created = await this.http.json(`/api/v1/settings/${kind}`, servarrInstanceSchema, {
      method: 'POST',
      headers: { 'x-api-key': apiKey },
      body,
    });
    return created.id;
  }

  /**
   * PUT /settings/{kind}/{id} replaces the entry: send the full object from list(). `id` is
   * readOnly in Seerr's OpenAPI schema; sending it back fails with "request/body/id is read-only".
   */
  async update(
    apiKey: string,
    kind: 'sonarr' | 'radarr',
    id: number,
    body: Record<string, unknown>,
  ): Promise<void> {
    const rest = { ...body };
    delete rest['id'];
    await this.http.json(`/api/v1/settings/${kind}/${String(id)}`, undefined, {
      method: 'PUT',
      headers: { 'x-api-key': apiKey },
      body: rest,
    });
  }

  /** Seerr's Jellyfin connection, including the Jellyfin API key it uses. */
  jellyfinSettings(apiKey: string): Promise<SeerrJellyfinSettings> {
    return this.http.json('/api/v1/settings/jellyfin', jellyfinSettingsSchema, {
      headers: { 'x-api-key': apiKey },
    });
  }

  /**
   * Changes Seerr's Jellyfin connection (merged into the stored one). Seerr first asks Jellyfin's
   * /System/Info with the result and saves nothing if that fails. Seerr's own settings page sends
   * `apiKey` the same way (SettingsJellyfin.tsx).
   */
  async setJellyfinSettings(
    apiKey: string,
    body: { ip?: string; port?: number; useSsl?: boolean; urlBase?: string; apiKey?: string },
  ): Promise<void> {
    await this.http.json('/api/v1/settings/jellyfin', undefined, {
      method: 'POST',
      headers: { 'x-api-key': apiKey },
      body,
    });
  }

  user(apiKey: string, id: number) {
    return this.http.json(`/api/v1/user/${String(id)}`, userSchema, {
      headers: { 'x-api-key': apiKey },
    });
  }

  async setMediaServerType(apiKey: string, type: number): Promise<void> {
    await this.http.json('/api/v1/settings/main', undefined, {
      method: 'POST',
      headers: { 'x-api-key': apiKey },
      body: { mediaServerType: type },
    });
  }

  async initialize(apiKey: string): Promise<void> {
    await this.http.json('/api/v1/settings/initialize', undefined, {
      method: 'POST',
      headers: { 'x-api-key': apiKey },
    });
  }
}

/** In EasyArr's stored keys: the Seerr install that EasyArr itself linked to its Jellyfin. */
export const SEERR_INSTALL = 'jellyseerr-install';

/** Whether the settings of Seerr name EasyArr's Jellyfin (needs a working API key). */
export const linkedToOwn = async (seerr: SeerrClient, apiKey: string) =>
  (await seerr.jellyfinSettings(apiKey)).ip === containerName('jellyfin');

/**
 * Call this before a sign-in to a Seerr that is set up already. Seerr passes the password on to the
 * media server it is linked to, and that can be somebody else's (D-155). Two checks without the
 * password: EasyArr's own records say who linked this Seerr, and only the Jellyfin that made a
 * Quick Connect code knows it. The second alone is not enough: a server can pass codes on.
 */
export async function requireOwnJellyfin(
  seerr: SeerrClient,
  jellyfin: JellyfinClient,
  keys: Record<string, string>,
): Promise<void> {
  const key = keys['jellyseerr'];
  if (key && (await seerr.keyWorks(key))) {
    if (await linkedToOwn(seerr, key)) return;
    throw otherServer();
  }
  const install = (await seerr.publicSettings()).vapidPublic;
  if (!install || install !== keys[SEERR_INSTALL]) throw otherServer();
  try {
    if (await jellyfin.knowsQuickConnect(await seerr.quickConnectSecret())) return;
  } catch (err) {
    // Seerr's 403 = not a Jellyfin; 500 = that Jellyfin refuses Quick Connect or does not answer.
    // Anything else says nothing about the server: try again later.
    const status = err instanceof ServiceError && err.service === 'jellyseerr' ? err.status : null;
    if (status !== 403 && status !== 500) throw err;
    if (status === 500 && !(await jellyfin.quickConnectEnabled()))
      throw new ServiceError(
        'jellyseerr',
        'rejected',
        "Quick Connect is off in Jellyfin, so EasyArr can't check which Jellyfin Jellyseerr uses",
        status,
        ['jellyseerr_quick_connect_off'],
      );
  }
  throw otherServer();
}

const otherServer = () =>
  new ServiceError(
    'jellyseerr',
    'rejected',
    "Jellyseerr was not set up by EasyArr, or uses a media server that isn't EasyArr's Jellyfin",
    undefined,
    ['jellyseerr_other_server'],
  );
