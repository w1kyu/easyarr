import {
  SERVICES,
  type BackupFileView,
  type BackupSettings,
  type BackupSettingsView,
  type SkippedPart,
} from '@easyarr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FolderOpen, History, Lock, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { BusyButton } from '~/components/busy-button';
import { Field } from '~/components/field';
import { SelectField } from '~/components/select-field';
import { WhatsThis } from '~/features/docs/whats-this';
import { useFocusFirstError, useSaveErrorText } from '~/features/wizard/wizard-api';
import { ApiError, backupApi } from '~/lib/api';
import { ErrorAlert, InfoAlert, WarningAlert } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

export const BACKUP_KEY = ['backup'] as const;
const KEEP_CHOICES = [3, 5, 7, 14, 30];
const MIN_PASSWORD = 8;

export function formatSize(bytes: number, lang: string): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${new Intl.NumberFormat(lang, { maximumFractionDigits: i ? 1 : 0 }).format(v)} ${units[i]}`;
}

export function formatDate(iso: string, lang: string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

export const appNames = (parts: readonly string[]) =>
  parts.map((id) => SERVICES.find((s) => s.id === id)?.name ?? id).join(', ');

const browserTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/**
 * The settings to save so automatic backups run at the browser's local time, or null if
 * nothing needs saving. The server defaults to UTC until settings are saved once (the
 * containers run in UTC), so an install where nobody opened Settings → Backups backed up
 * at 04:00 UTC instead of 04:00 "your time" (owner test 2026-12-08, D-094).
 */
export function timeZoneUpdate(view: BackupSettings, browserZone: string): BackupSettings | null {
  if (view.timeZone !== 'UTC' || browserZone === 'UTC') return null;
  const { enabled, hour, minute, keep } = view;
  return { enabled, hour, minute, keep, timeZone: browserZone };
}

/** Saves the browser's time zone once if the backup settings still use the UTC default. */
export function useBackupTimeZone(): void {
  const client = useQueryClient();
  const view = useQuery({ queryKey: BACKUP_KEY, queryFn: backupApi.view });
  const done = useRef(false);
  useEffect(() => {
    if (!view.data || done.current) return;
    done.current = true;
    const next = timeZoneUpdate(view.data, browserTimeZone());
    if (!next) return;
    backupApi.saveSettings(next).then(
      (data) => client.setQueryData(BACKUP_KEY, data),
      () => {
        // Not worth a warning: the next visit tries again.
      },
    );
  }, [view.data, client]);
}

/** Settings → Backups (SPEC §11): download, automatic backups, restore. */
export function BackupSettings() {
  const { t } = useTranslation();
  const view = useQuery({ queryKey: BACKUP_KEY, queryFn: backupApi.view });
  return (
    <div className="flex flex-col gap-5" data-testid="backup-settings">
      <p className="max-w-2xl text-14 leading-relaxed text-white/65">
        {t('backup.intro')} <WhatsThis slug="backup-restore" />
      </p>
      <DownloadBackup />
      {view.isError && <ErrorAlert description={t('backup.loadFailed')} />}
      {view.data && <AutomaticBackups view={view.data} />}
      <div className="flex flex-col gap-2 border-t border-white/8 pt-4">
        <h3 className="text-15 font-semibold">{t('backup.restore.title')}</h3>
        <p className="max-w-2xl text-13 leading-relaxed text-white/60">
          {t('backup.restore.intro')}
        </p>
        <Link to="/restore" className={cn(buttonVariants({ size: 'md' }), 'self-start')}>
          <History className="size-3.5" aria-hidden />
          {t('backup.restore.fromFile')}
        </Link>
      </div>
    </div>
  );
}

function DownloadBackup() {
  const { t } = useTranslation();
  const [encrypt, setEncrypt] = useState(true);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submits, setSubmits] = useState(0);
  const formRef = useFocusFirstError(submits);
  const download = useMutation({ mutationFn: (pw?: string) => backupApi.download(pw) });
  const check = encrypt && submits > 0;
  const shortError =
    check && password.length < MIN_PASSWORD
      ? t('backup.download.passwordShort', { count: MIN_PASSWORD })
      : undefined;
  const mismatchError =
    check && !shortError && password !== confirm
      ? t('backup.download.passwordMismatch')
      : undefined;
  return (
    <form
      ref={formRef}
      className="flex flex-col gap-3"
      data-testid="backup-download"
      onSubmit={(e) => {
        e.preventDefault();
        setSubmits((n) => n + 1);
        if (encrypt && (password.length < MIN_PASSWORD || password !== confirm)) return;
        download.mutate(encrypt ? password : undefined);
      }}
    >
      <h3 className="text-15 font-semibold">{t('backup.download.title')}</h3>
      <label className="flex cursor-pointer items-center justify-between gap-4 md:max-w-xl">
        <span className="flex items-center gap-2 text-14 font-medium">
          <Lock className="size-4 text-white/60" aria-hidden />
          {t('backup.download.encrypt')}
        </span>
        <Switch
          checked={encrypt}
          onCheckedChange={setEncrypt}
          aria-label={t('backup.download.encrypt')}
        />
      </label>
      <p className="text-12 leading-relaxed text-white/50 md:max-w-xl">
        {t(encrypt ? 'backup.download.encryptHint' : 'backup.download.plainHint')}
      </p>
      {encrypt && (
        <div className="grid grid-cols-1 gap-3 md:max-w-xl md:grid-cols-2">
          <Field
            label={t('backup.download.password')}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={shortError}
          />
          <Field
            label={t('backup.download.confirm')}
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            error={mismatchError}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <BusyButton type="submit" variant="primary" size="md" busy={download.isPending}>
          <Download className="size-3.5" aria-hidden />
          {t(download.isPending ? 'backup.download.working' : 'backup.download.button')}
        </BusyButton>
        <div role="status" className="flex flex-col gap-2">
          {download.isPending && (
            <span className="text-12 text-white/50">{t('backup.download.slow')}</span>
          )}
          {download.isSuccess && (
            <span className="text-12 text-emerald-300">{t('backup.download.done')}</span>
          )}
          {download.data && download.data.length > 0 && (
            <Incomplete
              text={t('backup.missing.download', {
                apps: appNames(download.data.map((s) => s.part)),
              })}
              skipped={download.data}
            />
          )}
        </div>
      </div>
      {download.isError && (
        <ErrorAlert
          description={t(`backup.error.${errorCode(download.error)}`, {
            defaultValue: t('backup.error.generic'),
          })}
        />
      )}
    </form>
  );
}

/** A backup without the own backups of some apps: which ones, and what helps. */
function Incomplete({ text, skipped }: { text: string; skipped: SkippedPart[] }) {
  const { t } = useTranslation();
  const lowDisk = skipped.some((s) => s.reason === 'low_disk');
  const other = skipped.some((s) => s.reason !== 'low_disk');
  return (
    <WarningAlert
      icon={TriangleAlert}
      className="md:max-w-xl"
      description={[
        text,
        lowDisk && t('backup.missing.lowDisk'),
        other && t('backup.missing.other'),
        t('backup.missing.again'),
      ]
        .filter(Boolean)
        .join(' ')}
    />
  );
}

const errorCode = (err: unknown) => (err instanceof ApiError ? err.code : 'generic');

function AutomaticBackups({ view }: { view: BackupSettingsView }) {
  const { t, i18n } = useTranslation();
  const errorText = useSaveErrorText();
  const client = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const save = useMutation({
    mutationFn: (patch: Partial<Omit<BackupSettings, 'timeZone'>>) => {
      const { enabled, hour, minute, keep } =
        client.getQueryData<BackupSettingsView>(BACKUP_KEY) ?? view;
      // The time means "your" 04:00: the browser's time zone is saved with every change.
      const timeZone = browserTimeZone();
      return backupApi.saveSettings({ enabled, hour, minute, keep, ...patch, timeZone });
    },
    // One after the other, each on top of the last answer: the controls stay usable while it saves,
    // or they would lose the focus.
    scope: { id: 'backup-settings' },
    onSuccess: (data) => client.setQueryData(BACKUP_KEY, data),
  });
  const time = (h: number, m: number) =>
    new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' }).format(
      new Date(2000, 0, 1, h, m),
    );
  return (
    <div className="flex flex-col gap-3 border-t border-white/8 pt-4" data-testid="backup-auto">
      <h3 ref={heading} tabIndex={-1} className="text-15 font-semibold outline-none">
        {t('backup.auto.title')}
      </h3>
      <label className="flex cursor-pointer items-center justify-between gap-4 md:max-w-xl">
        <span className="text-14 font-medium">{t('backup.auto.enabled')}</span>
        <Switch
          checked={view.enabled}
          onCheckedChange={(enabled) => save.mutate({ enabled })}
          aria-label={t('backup.auto.enabled')}
        />
      </label>
      {view.enabled && (
        <div className="grid grid-cols-1 gap-3 md:max-w-xl md:grid-cols-2">
          <SelectField
            label={t('backup.auto.time')}
            value={view.hour}
            onChange={(e) => save.mutate({ hour: Number(e.target.value), minute: 0 })}
            hint={t('backup.auto.timeZone', { zone: view.timeZone })}
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {time(h, 0)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t('backup.auto.keep')}
            value={view.keep}
            onChange={(e) => save.mutate({ keep: Number(e.target.value) })}
          >
            {[...new Set([...KEEP_CHOICES, view.keep])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {t('backup.auto.keepN', { count: n })}
                </option>
              ))}
          </SelectField>
        </div>
      )}
      <InfoAlert
        icon={FolderOpen}
        description={t('backup.auto.whereNote')}
        className="md:max-w-xl"
      />
      {view.enabled && view.lastAuto && !view.lastAuto.ok && (
        <ErrorAlert
          description={t('backup.auto.lastFailed', {
            date: formatDate(view.lastAuto.at, i18n.language),
            error: t(`backup.auto.reason.${view.lastAuto.error}`, {
              defaultValue: view.lastAuto.error ?? '',
            }),
          })}
        />
      )}
      {view.newestAuto && view.newestAuto.skipped.length > 0 && (
        <Incomplete
          text={t('backup.missing.auto', {
            date: formatDate(view.newestAuto.createdAt, i18n.language),
            apps: appNames(view.newestAuto.skipped.map((s) => s.part)),
          })}
          skipped={view.newestAuto.skipped}
        />
      )}
      {save.isError && <ErrorAlert description={errorText(save.error)} />}
      <FileList files={view.files} enabled={view.enabled} heading={heading} />
    </div>
  );
}

function FileList({
  files,
  enabled,
  heading,
}: {
  files: BackupFileView[];
  enabled: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const [toDelete, setToDelete] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: backupApi.deleteFile,
    onSettled: async (_data, error) => {
      await client.invalidateQueries({ queryKey: BACKUP_KEY });
      // The button that had the focus is gone with its row.
      if (!error) heading.current?.focus();
    },
  });
  if (files.length === 0) {
    return (
      <p className="text-13 text-white/50">
        {t(enabled ? 'backup.files.none' : 'backup.files.noneOff')}
      </p>
    );
  }
  return (
    <>
      <ul className="flex flex-col divide-y divide-white/10" data-testid="backup-files">
        {files.map((f) => (
          <li key={f.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-14">{formatDate(f.createdAt, i18n.language)}</span>
              <span className="truncate text-12 text-white/60">
                {formatSize(f.size, i18n.language)} · {f.name}
              </span>
            </div>
            <a
              href={backupApi.fileUrl(f.name)}
              download={f.name}
              className={cn(buttonVariants({ size: 'sm' }))}
              aria-label={t('backup.files.downloadOne', { name: f.name })}
            >
              <Download className="size-3.5" aria-hidden />
              {t('backup.files.download')}
            </a>
            <Link
              to={`/restore?file=${encodeURIComponent(f.name)}`}
              className={cn(buttonVariants({ size: 'sm' }))}
              aria-label={t('backup.files.restoreOne', { name: f.name })}
            >
              <History className="size-3.5" aria-hidden />
              {t('backup.files.restore')}
            </Link>
            {/* With its own trigger: closing the question puts the focus back on this button. */}
            <AlertDialog
              open={toDelete === f.name}
              onOpenChange={(o) => setToDelete(o ? f.name : null)}
            >
              <AlertDialogTrigger asChild>
                <Button size="sm" aria-label={t('backup.files.deleteOne', { name: f.name })}>
                  <Trash2 className="size-3.5" aria-hidden />
                  {t('backup.files.delete')}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('backup.files.deleteTitle')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('backup.files.deleteBody', { name: f.name })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogAction
                    variant="destructive"
                    onClick={() => {
                      remove.mutate(f.name);
                      setToDelete(null);
                    }}
                  >
                    {t('backup.files.deleteConfirm')}
                  </AlertDialogAction>
                  <AlertDialogCancel>{t('backup.files.cancel')}</AlertDialogCancel>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </li>
        ))}
      </ul>
      {remove.isError && (
        <ErrorAlert
          description={t(`backup.error.${errorCode(remove.error)}`, {
            defaultValue: t('backup.files.deleteFailed'),
          })}
        />
      )}
    </>
  );
}
