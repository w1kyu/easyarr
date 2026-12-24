import {
  BACKUP_SKIPPED_HEADER,
  type AiPromptView,
  type BackupSettings,
  type BackupSettingsView,
  type RestoreEvent,
  type RestoreSource,
  type RestoreSummary,
  type LogSource,
  type PasswordChangeInput,
  type PasswordChangeResult,
  type SearchSitesView,
  type SkippedPart,
  type StuckAction,
  type LogView,
  type StatusView,
  type SystemCheckResult,
  type UsenetIndexerTestInput,
  type UsenetServerTestInput,
  type UsenetTestResult,
  type VpnConfigInput,
  type VpnConfigView,
  type VpnStatusView,
  type VpnTestView,
  type WizardStepId,
  type WizardView,
} from '@easyarr/shared';
import { setSignedOut } from './signed-out';

export interface Health {
  status: 'ok';
  name: string;
  version: string;
  /** A newer EasyArr wrote the settings: this one is too old to read them (D-121). */
  newerFiles?: boolean;
}

export interface ApiIssue {
  path: string;
  /** An i18n key (`wizard.error.*`) or a plain English fallback message. */
  message: string;
}

/** A failed API call. `issues` lists field problems for 400 responses. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly issues: ApiIssue[] = [],
  ) {
    super(`HTTP ${status}: ${code}`);
  }
}

/**
 * Every request to EasyArr. Umbrel's gateway answers a signed-out browser with a redirect to its
 * sign-in on another port. Followed, that looks like a lost connection (CORS), so it isn't.
 */
async function send(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: 'manual' });
  } catch {
    throw new ApiError(0, 'network');
  }
  const signedOut = res.type === 'opaqueredirect';
  setSignedOut(signedOut);
  if (signedOut) throw new ApiError(0, 'signed_out');
  return res;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await send(url, {
    ...init,
    headers: { accept: 'application/json', ...init?.headers },
  });
  if (!res.ok) {
    let body: { error?: string; issues?: ApiIssue[] } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      // Not JSON (e.g. a proxy error page).
    }
    throw new ApiError(res.status, body.error ?? 'http', body.issues ?? []);
  }
  return (await res.json()) as T;
}

const post = <T>(url: string, body: unknown) =>
  request<T>(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

/** Wiring run events (mirrors dashboard/server/src/wiring/engine.ts → WiringEvent). */
export type WiringStepState = 'pending' | 'waiting' | 'running' | 'done' | 'failed' | 'skipped';
export interface WiringNote {
  code: 'deleted_by_user' | 'recreated' | 'adopted' | 'removed' | 'kept';
  name: string;
}
export type WiringEvent =
  | { type: 'start'; mode: string; steps: { id: string; service: string }[] }
  | {
      type: 'step';
      step: string;
      service: string;
      state: WiringStepState;
      changes?: number;
      notes?: WiringNote[];
      error?: { code: string; service: string; message: string; details: string[] };
    }
  | { type: 'end'; ok: boolean; changes: number }
  | { type: 'error'; error: string };

export interface WiringStatus {
  running: boolean;
  lastRun: { at: string; mode: string; ok: boolean; changes: number } | null;
  ledger: { key: string; service: string; kind: string; name: string; adopted: boolean }[];
}

/**
 * Starts a wiring run and calls `onEvent` for every server-sent event until the run ends.
 * POST + a streamed body (EventSource can only GET).
 */
export async function runWiring(
  mode: 'run' | 'repair',
  onEvent: (e: WiringEvent) => void,
): Promise<void> {
  const res = await send(`/api/wiring/${mode}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: '{}',
  });
  if (!res.ok || !res.body) {
    let code = 'http';
    try {
      code = ((await res.json()) as { error?: string }).error ?? code;
    } catch {
      // not JSON
    }
    throw new ApiError(res.status, code);
  }
  await readEvents(res.body, (e: { type?: string; error?: string }) =>
    onEvent((e.error && !e.type ? { type: 'error', error: e.error } : e) as WiringEvent),
  );
}

/**
 * Server-sent events from a fetch body (`data:` lines, blank-line separated). Throws if the stream
 * stops before its last event (`end`, or an error without a type): the connection was lost.
 */
async function readEvents<E extends { type?: string; error?: string }>(
  body: NonNullable<Response['body']>,
  onEvent: (e: E) => void,
) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let finished = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = chunk
        .split('\n')
        .filter((l) => l.startsWith('data: '))
        .map((l) => l.slice(6))
        .join('\n');
      if (!data) continue;
      const event = JSON.parse(data) as E;
      finished = event.type === 'end' || (!event.type && Boolean(event.error));
      onEvent(event);
    }
  }
  if (!finished) throw new ApiError(0, 'network');
}

async function errorCode(res: Response): Promise<string> {
  try {
    return ((await res.json()) as { error?: string }).error ?? 'http';
  } catch {
    return 'http';
  }
}

/** Restore events + a final `error` if the server gave up (mirrors routes.ts). */
export type RestoreStreamEvent = RestoreEvent | { type: 'error'; error: string };

/** Starts a restore and streams its progress (SPEC §11). Bad file/password → ApiError before any event. */
export async function runRestore(
  body: { source: RestoreSource; password?: string },
  onEvent: (e: RestoreStreamEvent) => void,
): Promise<void> {
  const res = await send('/api/backup/restore', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) throw new ApiError(res.status, await errorCode(res));
  await readEvents(res.body, (e: { type?: string; error?: string }) =>
    onEvent((e.error && !e.type ? { type: 'error', error: e.error } : e) as RestoreStreamEvent),
  );
}

/** Saves a response body as a file in the browser. */
async function saveDownload(res: Response, fallbackName: string): Promise<void> {
  const name =
    /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const backupApi = {
  view: () => request<BackupSettingsView>('/api/backup'),
  saveSettings: (body: BackupSettings) =>
    request<BackupSettingsView>('/api/backup/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  /** Builds a backup on the server and saves it in the browser. Returns what is missing in it. */
  async download(password?: string): Promise<SkippedPart[]> {
    const res = await send('/api/backup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(password ? { password } : {}),
    });
    if (!res.ok) throw new ApiError(res.status, await errorCode(res));
    await saveDownload(res, 'easyarr-backup.easyarr');
    const skipped = res.headers.get(BACKUP_SKIPPED_HEADER);
    return skipped ? (JSON.parse(decodeURIComponent(skipped)) as SkippedPart[]) : [];
  },
  fileUrl: (name: string) => `/api/backup/files/${encodeURIComponent(name)}`,
  deleteFile: (name: string) =>
    request<{ ok: true }>(`/api/backup/files/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  upload: (file: Blob) =>
    request<RestoreSummary>('/api/backup/upload', {
      method: 'POST',
      // EasyArr's header lets this raw upload past the JSON-only rule (D-072).
      headers: { 'content-type': 'application/octet-stream', 'x-easyarr-upload': '1' },
      body: file,
    }),
  inspect: (source: RestoreSource, password?: string) =>
    post<RestoreSummary>('/api/backup/inspect', { source, ...(password ? { password } : {}) }),
};

/** "Get help with AI" and the diagnostics zip (SPEC §13). */
export const supportApi = {
  aiPrompt: (context: string, error: string | undefined, privateIps: boolean) => {
    const q = new URLSearchParams({ context });
    if (error) q.set('error', error);
    if (privateIps) q.set('privateIps', '1');
    return request<AiPromptView>(`/api/diagnostics/ai-prompt?${q.toString()}`);
  },
  /** Builds the zip on the server and saves it in the browser. */
  async downloadDiagnostics(privateIps: boolean): Promise<void> {
    const res = await send(`/api/diagnostics${privateIps ? '?privateIps=1' : ''}`);
    if (!res.ok) throw new ApiError(res.status, await errorCode(res));
    await saveDownload(res, 'easyarr-diagnostics.zip');
  },
};

export const api = {
  health: () => request<Health>('/api/health'),
  systemCheck: () => request<SystemCheckResult>('/api/system-check'),
  wizard: () => request<WizardView>('/api/wizard'),
  saveWizardStep: (step: WizardStepId, body: unknown) =>
    post<WizardView>(`/api/wizard/${step}`, body),
  changePassword: (body: PasswordChangeInput) =>
    post<PasswordChangeResult>('/api/account/password', body),
  vpnConfig: () => request<{ config: VpnConfigView | null }>('/api/vpn/config'),
  saveVpnConfig: (body: Partial<VpnConfigInput>) =>
    post<{ config: VpnConfigView }>('/api/vpn/config', body),
  vpnStatus: () => request<VpnStatusView>('/api/vpn/status'),
  vpnTest: () => post<VpnTestView>('/api/vpn/test', {}),
  vpnReconnect: () => post<{ ok: true }>('/api/vpn/reconnect', {}),
  wiring: () => request<WiringStatus>('/api/wiring'),
  testUsenetServer: (body: Partial<UsenetServerTestInput>) =>
    post<UsenetTestResult>('/api/usenet/test-server', body),
  testUsenetIndexer: (body: Partial<UsenetIndexerTestInput>) =>
    post<UsenetTestResult>('/api/usenet/test-indexer', body),
  prowlarrIndexers: () => request<SearchSitesView>('/api/prowlarr/indexers'),
  removeProwlarrIndexer: (id: number) =>
    request<{ ok: true }>(`/api/prowlarr/indexers/${id}`, { method: 'DELETE' }),
  status: () => request<StatusView>('/api/status'),
  recheck: () => request<{ hours: number }>('/api/settings/recheck'),
  stuckAction: (id: string, action: StuckAction) =>
    post<{ result: 'ok' | 'changed' }>(`/api/stuck/${encodeURIComponent(id)}`, { action }).catch(
      (err: unknown) => {
        // Already gone (another tab, or solved in the app): what the user wanted.
        if (err instanceof ApiError && err.status === 404) return { result: 'ok' as const };
        throw err;
      },
    ),
  autoAccept: () => request<{ enabled: boolean }>('/api/settings/auto-accept'),
  setAutoAccept: (enabled: boolean) =>
    request<{ enabled: boolean }>('/api/settings/auto-accept', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    }),
  setRecheck: (hours: number) =>
    request<{ hours: number }>('/api/settings/recheck', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hours }),
    }),
  setMode: (mode: StatusView['mode']) =>
    request<{ mode: StatusView['mode'] }>('/api/ui', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode }),
    }),
  log: (source: LogSource) => request<LogView>(`/api/logs/${source}`),
};
