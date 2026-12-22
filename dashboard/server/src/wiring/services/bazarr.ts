import { z } from 'zod';
import { HttpClient } from '../http.js';

/**
 * Bazarr 1.6.2 API (base_url /apps/bazarr is seeded by init, so even direct calls carry it).
 * Settings are posted form-encoded, like Bazarr's own web UI does.
 */
const profileSchema = z.looseObject({
  profileId: z.number(),
  name: z.string(),
  items: z.array(z.record(z.string(), z.unknown())),
});

export class BazarrClient {
  private readonly http: HttpClient;

  constructor(baseUrl: string, apiKey: string, fetchImpl?: typeof fetch) {
    this.http = new HttpClient({
      service: 'bazarr',
      baseUrl,
      headers: { 'x-api-key': apiKey },
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }

  /** No auth needed: the readiness probe. */
  async ready(): Promise<void> {
    await this.http.json('/api/system/ping', z.object({ status: z.literal('OK') }));
  }

  languageProfiles() {
    return this.http.json('/api/system/languages/profiles', z.array(profileSchema));
  }

  /** Codes of the languages switched on in Bazarr (v1.6.2 bazarr/api/system/languages.py). */
  async enabledLanguages(): Promise<string[]> {
    const all = await this.http.json(
      '/api/system/languages',
      z.array(z.looseObject({ code2: z.string(), enabled: z.boolean() })),
    );
    return all.filter((l) => l.enabled).map((l) => l.code2);
  }

  /**
   * POST /api/system/settings (v1.6.2 bazarr/api/system/settings.py). `languages-profiles` replaces
   * the WHOLE list (missing ones are deleted, and their movies and shows lose their profile) and
   * `languages-enabled` every language, so callers send back what exists.
   */
  async saveSettings(fields: [string, string][]): Promise<void> {
    await this.http.json('/api/system/settings', undefined, {
      method: 'POST',
      body: new URLSearchParams(fields),
      // After a profile change Bazarr checks every movie and episode before it answers.
      timeoutMs: 2 * 60_000,
    });
  }
}

/**
 * Bazarr language profile: subtitles in these languages, first one first (booleans are strings in
 * Bazarr's API, item ids are 1-based positions).
 */
export function languageProfile(profileId: number, name: string, languages: readonly string[]) {
  return {
    profileId,
    name,
    cutoff: null,
    items: languages.map((language, i) => ({
      id: i + 1,
      language,
      audio_exclude: 'False',
      audio_only_include: 'False',
      hi: 'False',
      forced: 'False',
    })),
    mustContain: [],
    mustNotContain: [],
    originalFormat: false,
    tag: null,
  };
}

/**
 * A profile's settings in a comparable form (Bazarr stores originalFormat as 0/1). Fixed keys, so
 * one that a Bazarr update adds doesn't look like the user's change.
 */
export const profileValue = (p: {
  items: Record<string, unknown>[];
  [key: string]: unknown;
}): string =>
  JSON.stringify([
    p['name'],
    p['cutoff'],
    p.items.map((i) =>
      ['id', 'language', 'audio_exclude', 'audio_only_include', 'hi', 'forced'].map((k) => i[k]),
    ),
    p['mustContain'],
    p['mustNotContain'],
    Boolean(p['originalFormat']),
    p['tag'],
  ]);

/**
 * Subtitle sources that need no account (Bazarr enables none by default). A free OpenSubtitles.com
 * account gives better results; the docs explain how to add one.
 */
export const DEFAULT_SUBTITLE_PROVIDERS = [
  'subtitlecat',
  'yifysubtitles',
  'gestdown',
  'tvsubtitles',
];
