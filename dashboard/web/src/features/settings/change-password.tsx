import { passwordChangeSchema, type PasswordChangeResult } from '@easyarr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheckBig, KeyRound, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BusyButton } from '~/components/busy-button';
import { Field } from '~/components/field';
import { PasswordStrengthMeter } from '~/components/password-strength';
import {
  issuesToFieldErrors,
  useFieldErrors,
  useIssueText,
  WIZARD_QUERY_KEY,
} from '~/features/wizard/wizard-api';
import { api, ApiError } from '~/lib/api';
import { ErrorAlert, WarningAlert } from '@/components/ui/alert';

const SERVICES = ['jellyfin', 'easyarr', 'jellyseerr'] as const;

/** Settings → Account: a new password for Jellyfin, the request page and EasyArr (#1, D-112). */
export function ChangePassword({ username, pending }: { username: string; pending: boolean }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const issueText = useIssueText();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const { formRef, errors, setErrors, fixing } = useFieldErrors();
  const change = useMutation({
    mutationFn: api.changePassword,
    onSuccess: (result) => {
      // Kept after a half-way stop: the same button tries again.
      if (Object.values(result).some((s) => s !== 'done')) return;
      setCurrent('');
      setPassword('');
      setConfirm('');
    },
    onError: (err) => {
      if (err instanceof ApiError) setErrors(issuesToFieldErrors(err.issues, issueText));
    },
    onSettled: () => client.invalidateQueries({ queryKey: WIZARD_QUERY_KEY }),
  });

  const submit = () => {
    change.reset();
    const parsed = passwordChangeSchema(username).safeParse({ current, password });
    const next = parsed.success
      ? {}
      : issuesToFieldErrors(
          parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          issueText,
        );
    if (!next['password'] && password !== confirm) {
      next['confirm'] = t('wizard.error.passwordMismatch');
    }
    setErrors(next);
    if (Object.keys(next).length > 0 || !parsed.success) return;
    change.mutate(parsed.data);
  };

  const errorText = (err: unknown) => {
    const code = err instanceof ApiError ? err.code : 'generic';
    for (const key of [`settings.account.error.${code}`, `wiring.error.${code}`])
      if (i18n.exists(key)) return t(key);
    return t('wizard.error.saveFailed');
  };

  return (
    <form
      ref={formRef}
      className="flex flex-col gap-4 border-t border-white/8 pt-4"
      noValidate
      aria-labelledby="change-password-title"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3 id="change-password-title" className="text-16 font-semibold -tracking-2">
        {t('settings.account.change')}
      </h3>
      <p className="text-14 leading-relaxed text-white/65">{t('settings.account.changeBody')}</p>
      {pending && !change.isPending && !change.data && (
        <WarningAlert description={t('settings.account.pending')} />
      )}
      {/* Password managers need the username to save the new password to the right entry. */}
      <input className="hidden" name="username" autoComplete="username" value={username} readOnly />
      <Field
        label={t('settings.account.current')}
        name="current-password"
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(e) => {
          fixing('current');
          setCurrent(e.target.value);
        }}
        error={errors['current']}
        hint={t('settings.account.currentHint')}
      />
      <Field
        label={t('settings.account.new')}
        name="new-password"
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => {
          fixing('password', 'confirm');
          setPassword(e.target.value);
        }}
        error={errors['password']}
        hint={
          password ? (
            <PasswordStrengthMeter password={password} username={username} />
          ) : (
            t('account.passwordHint')
          )
        }
      />
      <Field
        label={t('settings.account.confirm')}
        name="confirm-password"
        type="password"
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => {
          fixing('confirm');
          setConfirm(e.target.value);
        }}
        error={errors['confirm']}
      />
      {change.isError && Object.keys(errors).length === 0 && (
        <ErrorAlert description={errorText(change.error)} />
      )}
      <div role="status">{change.data && <Result result={change.data} />}</div>
      <BusyButton
        type="submit"
        variant="primary"
        size="md"
        busy={change.isPending}
        className="w-full sm:ml-auto sm:w-auto"
      >
        <KeyRound className="size-3.5" aria-hidden />
        {t(change.isPending ? 'settings.account.changing' : 'settings.account.change')}
      </BusyButton>
    </form>
  );
}

/** One line per service: what happened and what to do. */
function Result({ result }: { result: PasswordChangeResult }) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-col gap-2 text-14 text-white/80" data-testid="password-result">
      {SERVICES.filter((s) => result[s] !== 'skipped').map((s) => (
        <li key={s} className="flex items-start gap-2" data-service={s} data-state={result[s]}>
          {result[s] === 'done' ? (
            <CircleCheckBig className="mt-0.5 size-4 shrink-0 text-emerald-300" aria-hidden />
          ) : (
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden />
          )}
          {t(`settings.account.result.${s}.${result[s]}`)}
        </li>
      ))}
    </ul>
  );
}
