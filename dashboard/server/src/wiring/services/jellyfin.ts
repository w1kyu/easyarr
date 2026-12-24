import { z } from 'zod';
import { APP_NAME } from '@easyarr/shared';
import { HttpClient, ServiceError } from '../http.js';

/**
 * Jellyfin 12.4 API, the parts the wiring engine needs (research: PROGRESS → Verified facts).
 * Bodies are PascalCase: the named-configuration endpoint ignores camelCase keys.
 */
/** Jellyfin's client identification; `MediaBrowser <CLIENT>, Token="…"` authenticates. */
export const CLIENT =
  'Client="EasyArr", Device="EasyArr", DeviceId="easyarr-dashboard", Version="1"';

export const publicInfoSchema = z.object({
  Id: z.string(),
  Version: z.string().optional(),
  StartupWizardCompleted: z.boolean(),
});

const authResultSchema = z.object({
  AccessToken: z.string(),
  User: z.object({ Id: z.string(), Name: z.string() }),
});

const keysSchema = z.object({
  Items: z.array(
    z.object({
      AccessToken: z.string(),
      AppName: z.string().nullish(),
      DateCreated: z.string().nullish(),
    }),
  ),
});

/** Posted back whole like encoding. */
const libraryOptionsSchema = z.looseObject({
  PreferredMetadataLanguage: z.string().nullish(),
  MetadataCountryCode: z.string().nullish(),
});
export type LibraryOptions = z.infer<typeof libraryOptionsSchema>;

export const virtualFolderSchema = z.object({
  Name: z.string(),
  Locations: z.array(z.string()),
  CollectionType: z.string().nullish(),
  ItemId: z.string(),
  LibraryOptions: libraryOptionsSchema.optional(),
});
export type VirtualFolder = z.infer<typeof virtualFolderSchema>;

/** The encoding options are posted back whole: keep every field we don't touch. */
const encodingSchema = z.looseObject({ HardwareAccelerationType: z.string() });
export type EncodingOptions = z.infer<typeof encodingSchema>;

/** Branding options (login page text, custom CSS, splash screen); posted back whole like encoding. */
const brandingSchema = z.looseObject({ LoginDisclaimer: z.string().nullish() });
export type BrandingOptions = z.infer<typeof brandingSchema>;

/**
 * Shown under Jellyfin's sign-in form (Markdown). The page is public, so it names no username.
 * Written into Jellyfin, not the dashboard: English like the rest of Jellyfin's setup by EasyArr.
 */
export const JELLYFIN_LOGIN_HINT = `Sign in with your **${APP_NAME} username and password**. You can find your username in ${APP_NAME} → Settings → Account.`;

export type JellyfinCollection = 'movies' | 'tvshows' | 'music';

const trimSlash = (p: string) => p.replace(/\/+$/, '');

export class JellyfinClient {
  private readonly http: HttpClient;

  constructor(baseUrl: string, fetchImpl?: typeof fetch) {
    this.http = new HttpClient({
      service: 'jellyfin',
      baseUrl,
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }

  private auth(token?: string): Record<string, string> {
    return { authorization: `MediaBrowser ${CLIENT}${token ? `, Token="${token}"` : ''}` };
  }

  /**
   * Ready = the real server answers /health with "Healthy". While migrating, a temporary setup
   * server answers "Degraded" (and claims the wizard isn't complete), so it must not count.
   */
  async ready(): Promise<void> {
    const res = await this.http.raw('/health');
    const body = (await this.http.network('GET /health', () => res.text())).trim();
    if (res.status === 200 && body === 'Healthy') return;
    throw new ServiceError('jellyfin', 'starting', `/health → ${res.status} ${body.slice(0, 40)}`);
  }

  publicInfo() {
    return this.http.json('/System/Info/Public', publicInfoSchema);
  }

  /** Anonymous. */
  quickConnectEnabled() {
    return this.http.json('/QuickConnect/Enabled', z.boolean());
  }

  /** Whether this Jellyfin made that Quick Connect secret (anonymous; 401 = Quick Connect is off). */
  async knowsQuickConnect(secret: string): Promise<boolean> {
    try {
      await this.http.json(`/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`);
      return true;
    } catch (err) {
      if (err instanceof ServiceError && [400, 401, 404].includes(err.status ?? 0)) return false;
      throw err;
    }
  }

  /**
   * First-run wizard without a browser. GET /Startup/User creates the initial user (Jellyfin has no
   * other caller), POST names it and sets the password (403 = it already has one).
   */
  async completeStartup(username: string, password: string): Promise<void> {
    await this.http.json('/Startup/Configuration', undefined, {
      method: 'POST',
      body: {
        ServerName: 'EasyArr',
        UICulture: 'en-US',
        MetadataCountryCode: 'US',
        PreferredMetadataLanguage: 'en',
      },
    });
    await this.http.json('/Startup/User');
    try {
      await this.http.json('/Startup/User', undefined, {
        method: 'POST',
        body: { Name: username, Password: password },
      });
    } catch (err) {
      // A password was set already (an interrupted earlier run); the login below tells if it's ours.
      if (!(err instanceof ServiceError && err.status === 403)) throw err;
    }
    await this.http.json('/Startup/Complete', undefined, { method: 'POST' });
  }

  async login(username: string, password: string): Promise<{ token: string; userId: string }> {
    const r = await this.http.json('/Users/AuthenticateByName', authResultSchema, {
      method: 'POST',
      headers: this.auth(),
      body: { Username: username, Pw: password },
    });
    return { token: r.AccessToken, userId: r.User.Id };
  }

  /**
   * Sets a user's password with an admin API key: no current password needed, and Jellyfin ends all
   * of that user's sessions (API keys stay). Checked on the real 12.4 image, 2026-12-23.
   */
  async setPassword(apiKey: string, userId: string, password: string): Promise<void> {
    await this.http.json('/Users/Password', undefined, {
      method: 'POST',
      query: { userId },
      headers: this.auth(apiKey),
      body: { NewPw: password },
    });
  }

  /** Is this API key accepted? */
  async keyWorks(apiKey: string): Promise<boolean> {
    try {
      await this.http.json('/System/Info', undefined, { headers: this.auth(apiKey) });
      return true;
    } catch (err) {
      if (err instanceof ServiceError && err.code === 'auth') return false;
      throw err;
    }
  }

  /** An app's API key (EasyArr's own by default): reuse the newest one named `app`, else create one. */
  async ensureApiKey(token: string, app = 'EasyArr'): Promise<{ key: string; created: boolean }> {
    const find = async () => {
      const keys = await this.http.json('/Auth/Keys', keysSchema, { headers: this.auth(token) });
      return keys.Items.filter((k) => k.AppName === app).sort((a, b) =>
        String(b.DateCreated ?? '').localeCompare(String(a.DateCreated ?? '')),
      )[0]?.AccessToken;
    };
    const existing = await find();
    if (existing) return { key: existing, created: false };
    await this.http.json('/Auth/Keys', undefined, {
      method: 'POST',
      query: { app },
      headers: this.auth(token),
    });
    const key = await find();
    if (!key)
      throw new ServiceError(
        'jellyfin',
        'invalid_response',
        'created an API key but cannot find it',
      );
    return { key, created: true };
  }

  /**
   * Built-in backup (Jellyfin 10.11+, D-070): database only (users, watch history, libraries,
   * settings), no images. The restored database still lists the old image files, so a normal
   * scan never fetches them again: `refreshMissingImages` does (D-102). The archive lands in Jellyfin's
   * own backups folder (DataPath/backups = /config/data/data/backups in the linuxserver image); Jellyfin's answer names its path inside the Jellyfin container.
   */
  async createBackup(token: string): Promise<{ path: string }> {
    const m = await this.http.json('/Backup/Create', z.looseObject({ Path: z.string() }), {
      method: 'POST',
      headers: this.auth(token),
      body: { Database: true, Metadata: false, Trickplay: false, Subtitles: false },
      timeoutMs: 10 * 60_000,
    });
    return { path: m.Path };
  }

  /** Schedules the restore of an archive in Jellyfin's backups folder and restarts the server (in-process). */
  async restoreBackup(token: string, containerPath: string): Promise<void> {
    await this.http.json('/Backup/Restore', undefined, {
      method: 'POST',
      headers: this.auth(token),
      body: { ArchiveFileName: containerPath },
    });
  }

  /** Ends Jellyfin's process; the supervisor in the image starts a new one (seen on 12.4: ~1 s). */
  async shutdown(token: string): Promise<void> {
    await this.http.json('/System/Shutdown', undefined, {
      method: 'POST',
      headers: this.auth(token),
    });
  }

  /**
   * Jellyfin's "Search for missing metadata" on one library, in the background (204 at once).
   * The image pass drops image entries whose file is gone, then downloads the missing images;
   * nothing that exists is replaced. Seen on Jellyfin 12.4 (owner's Umbrel, 2026-12-09): after
   * one run every movie, show, season and episode had its image again.
   */
  async refreshMissingImages(token: string, itemId: string): Promise<void> {
    await this.http.json(`/Items/${encodeURIComponent(itemId)}/Refresh`, undefined, {
      method: 'POST',
      headers: this.auth(token),
      query: {
        Recursive: true,
        MetadataRefreshMode: 'FullRefresh',
        ImageRefreshMode: 'FullRefresh',
        ReplaceAllMetadata: false,
        ReplaceAllImages: false,
      },
    });
  }

  libraries(apiKey: string): Promise<VirtualFolder[]> {
    return this.http.json('/Library/VirtualFolders', z.array(virtualFolderSchema), {
      headers: this.auth(apiKey),
    });
  }

  /** The library that contains `path` (Jellyfin renames duplicates "Movies2", so never match by name). */
  async libraryByPath(apiKey: string, path: string): Promise<VirtualFolder | undefined> {
    const want = trimSlash(path);
    return (await this.libraries(apiKey)).find((f) =>
      f.Locations.some((l) => trimSlash(l) === want),
    );
  }

  async addLibrary(
    apiKey: string,
    name: string,
    type: JellyfinCollection,
    path: string,
    /** Titles, descriptions, artwork language and the country for age ratings. */
    metadata: { language: string; country: string } = { language: 'en', country: 'US' },
  ): Promise<void> {
    await this.http.json('/Library/VirtualFolders', undefined, {
      method: 'POST',
      headers: this.auth(apiKey),
      query: { name, collectionType: type, paths: path, refreshLibrary: true },
      // The scan itself runs in the background, but Jellyfin first re-checks every library
      // folder; with a scan of existing media already running that can take minutes (owner test
      // 2026-11-27: 600+ GB). A retry finds the library by its path if it was made meanwhile.
      timeoutMs: 5 * 60_000,
      body: {
        LibraryOptions: {
          Enabled: true,
          // New imports from Sonarr/Radarr/Lidarr show up without waiting for the nightly scan.
          EnableRealtimeMonitor: true,
          PreferredMetadataLanguage: metadata.language,
          MetadataCountryCode: metadata.country,
        },
      },
    });
  }

  /**
   * Replaces a library's options (v12.4 LibraryStructureController.UpdateLibraryOptions). New titles
   * use a new metadata language; existing ones keep their texts until their metadata is refreshed.
   */
  async setLibraryOptions(apiKey: string, id: string, options: LibraryOptions): Promise<void> {
    await this.http.json('/Library/VirtualFolders/LibraryOptions', undefined, {
      method: 'POST',
      headers: this.auth(apiKey),
      body: { Id: id, LibraryOptions: options },
    });
  }

  users(apiKey: string): Promise<{ Id: string; Name: string }[]> {
    return this.http.json('/Users', z.array(z.looseObject({ Id: z.string(), Name: z.string() })), {
      headers: this.auth(apiKey),
    });
  }

  async userByName(apiKey: string, name: string): Promise<{ Id: string } | undefined> {
    return (await this.users(apiKey)).find((u) => u.Name.toLowerCase() === name.toLowerCase());
  }

  /**
   * GET → change → POST a user's playback settings (POST /Users/Configuration replaces the whole
   * object, so unchanged keys must be sent back). Returns false when `change` changed nothing.
   */
  async updateUserConfiguration(
    apiKey: string,
    userId: string,
    change: (c: Record<string, unknown>) => boolean,
  ): Promise<boolean> {
    const user = await this.http.json(
      `/Users/${encodeURIComponent(userId)}`,
      z.looseObject({ Configuration: z.record(z.string(), z.unknown()) }),
      { headers: this.auth(apiKey) },
    );
    const next = { ...user.Configuration };
    if (!change(next)) return false;
    await this.http.json('/Users/Configuration', undefined, {
      method: 'POST',
      headers: this.auth(apiKey),
      query: { userId },
      body: next,
    });
    return true;
  }

  encoding(apiKey: string): Promise<EncodingOptions> {
    return this.http.json('/System/Configuration/encoding', encodingSchema, {
      headers: this.auth(apiKey),
    });
  }

  async setEncoding(apiKey: string, options: EncodingOptions): Promise<void> {
    await this.http.json('/System/Configuration/encoding', undefined, {
      method: 'POST',
      headers: this.auth(apiKey),
      body: options,
    });
  }

  /** Jellyfin leaves out unset fields: a fresh install answers `{"SplashscreenEnabled":false}`. */
  branding(apiKey: string): Promise<BrandingOptions> {
    return this.http.json('/System/Configuration/branding', brandingSchema, {
      headers: this.auth(apiKey),
    });
  }

  async setBranding(apiKey: string, options: BrandingOptions): Promise<void> {
    await this.http.json('/System/Configuration/branding', undefined, {
      method: 'POST',
      headers: this.auth(apiKey),
      body: options,
    });
  }
}

export type GpuVendor = 'intel' | 'amd' | 'nvidia' | 'other';

/**
 * Hardware transcoding settings per GPU vendor (Jellyfin docs: QSV preferred for Intel on Linux;
 * VA-API for AMD; NVENC for NVIDIA). Conservative codec lists: enabling a decoder the GPU lacks
 * breaks playback, a missing one only costs CPU. Merged into the current options, never replacing them.
 */
export function hardwareAcceleration(vendor: GpuVendor, device: string): Partial<EncodingOptions> {
  switch (vendor) {
    case 'intel':
      return {
        HardwareAccelerationType: 'qsv',
        QsvDevice: device,
        VaapiDevice: device,
        EnableHardwareEncoding: true,
        HardwareDecodingCodecs: ['h264', 'hevc', 'mpeg2video', 'vc1', 'vp8', 'vp9'],
        EnableDecodingColorDepth10Hevc: true,
        EnableDecodingColorDepth10Vp9: true,
        // The image has no Intel OpenCL runtime; VPP tone mapping works without it.
        EnableTonemapping: false,
        EnableVppTonemapping: true,
        EnableIntelLowPowerH264HwEncoder: false,
        EnableIntelLowPowerHevcHwEncoder: false,
      };
    case 'nvidia':
      return {
        HardwareAccelerationType: 'nvenc',
        EnableHardwareEncoding: true,
        HardwareDecodingCodecs: ['h264', 'hevc', 'mpeg2video', 'vc1', 'vp9'],
      };
    case 'amd':
    case 'other':
      return {
        HardwareAccelerationType: 'vaapi',
        VaapiDevice: device,
        EnableHardwareEncoding: true,
        HardwareDecodingCodecs: ['h264'],
        EnableVppTonemapping: false,
      };
  }
}
