import {
  defaultProtocol,
  getVpnProvider,
  providerLocations,
  providerProtocols,
  VPN_FIELDS,
  type VpnConfigView,
  type VpnFieldId,
  type VpnProtocol,
  type VpnProvider,
  type VpnTestView,
} from '@easyarr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BookOpen, ExternalLink, FileUp, Plug } from 'lucide-react';
import { lazy, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BusyButton } from '~/components/busy-button';
import { Field } from '~/components/field';
import { useVpnConfig, VPN_CONFIG_KEY } from './vpn-api';
import { LazyBoundary } from '~/components/lazy-boundary';
import { WhatsThis } from '~/features/docs/whats-this';
import { api, ApiError } from '~/lib/api';
import { useFieldErrors, useSaveErrorText } from '~/features/wizard/wizard-api';
import { ErrorAlert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Loading } from '@/components/ui/loading';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { ProviderPicker } from './provider-picker';
import { maybeWrongKey, VpnConnecting, VpnTestResult } from './vpn-result';

const DocView = lazy(() => import('~/features/docs/doc-view'));

export const VPN_STATUS_KEY = ['vpn-status'] as const;

interface FormState {
  protocol: VpnProtocol;
  location: string;
  portForwarding: boolean;
  forwardedPort: string;
  freePlan: boolean;
  fields: Partial<Record<VpnFieldId, string>>;
}

function initialForm(provider: VpnProvider, saved: VpnConfigView | null): FormState {
  if (saved && saved.provider === provider.id) {
    return {
      protocol: saved.protocol,
      location: saved.locations[0] ?? '',
      portForwarding: saved.portForwarding,
      forwardedPort: saved.forwardedPort ? String(saved.forwardedPort) : '',
      freePlan: saved.freePlan,
      fields: { ...saved.fields },
    };
  }
  return {
    protocol: defaultProtocol(provider),
    location: '',
    // Port forwarding makes torrents much faster; on by default where it works automatically.
    portForwarding: provider.portForwarding === 'auto',
    forwardedPort: '',
    freePlan: false,
    fields: {},
  };
}

/**
 * VPN setup (SPEC §9.1): pick a provider, follow its guide next to the form, connect, test.
 * Used by wizard step 5 and Settings → VPN. `retestOnOpen` (Settings) tests the saved VPN again
 * right away instead of showing the stored result, which may be days old (IP, port forwarding).
 */
export function VpnSetup({
  onTested,
  retestOnOpen = false,
}: {
  onTested?: (result: VpnTestView | null) => void;
  retestOnOpen?: boolean;
}) {
  const { t } = useTranslation();
  const config = useVpnConfig();
  const [provider, setProvider] = useState<VpnProvider | null>(null);
  const [picking, setPicking] = useState(false);

  if (config.isPending) return <Loading />;
  if (config.isError && !config.data) return <ErrorAlert description={t('vpn.error.load')} />;
  const saved = config.data.config;
  const current = provider ?? (saved && !picking ? (getVpnProvider(saved.provider) ?? null) : null);

  if (!current || picking) {
    return (
      <ProviderPicker
        focusOnOpen={picking}
        onPick={(p) => {
          setProvider(p);
          setPicking(false);
          onTested?.(saved?.provider === p.id ? saved.lastTest : null);
        }}
      />
    );
  }
  return (
    <ProviderSetup
      key={current.id}
      provider={current}
      saved={saved}
      picked={provider !== null}
      onChangeProvider={() => setPicking(true)}
      retestOnOpen={retestOnOpen && saved?.provider === current.id && saved.lastTest !== null}
      {...(onTested ? { onTested } : {})}
    />
  );
}

function ProviderSetup({
  provider,
  saved,
  picked,
  onChangeProvider,
  onTested,
  retestOnOpen,
}: {
  provider: VpnProvider;
  saved: VpnConfigView | null;
  picked: boolean;
  onChangeProvider: () => void;
  onTested?: (result: VpnTestView | null) => void;
  retestOnOpen: boolean;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [form, setForm] = useState<FormState>(() => initialForm(provider, saved));
  const { formRef, errors, setErrors, fixing } = useFieldErrors();
  const heading = useRef<HTMLHeadingElement>(null);
  const progress = useRef<HTMLDivElement>(null);
  // The list the user scrolled through is gone: start at the top of the provider they picked.
  useEffect(() => {
    if (picked) heading.current?.focus();
  }, [picked]);
  const [phase, setPhase] = useState<'edit' | 'connecting' | 'done'>(
    retestOnOpen ? 'connecting' : 'edit',
  );
  const [result, setResult] = useState<VpnTestView | null>(
    saved?.provider === provider.id ? saved.lastTest : null,
  );
  const [startedAt, setStartedAt] = useState(() => (retestOnOpen ? Date.now() : 0));
  const [seconds, setSeconds] = useState(0);
  const [showGuide, setShowGuide] = useState(false);
  const sameAsSaved = saved?.provider === provider.id && saved.protocol === form.protocol;
  const savedSecrets = sameAsSaved ? saved.savedSecrets : [];
  const { i18n } = useTranslation();
  const saveErrorText = useSaveErrorText();
  const issueText = (m: string) => (i18n.exists(m) ? t(m) : t('wizard.error.generic'));

  const status = useQuery({
    queryKey: VPN_STATUS_KEY,
    queryFn: api.vpnStatus,
    enabled: phase === 'connecting',
    refetchInterval: 2000,
  });

  const test = useMutation({
    mutationFn: api.vpnTest,
    onSuccess: (r) => {
      setResult(r);
      setPhase('done');
      onTested?.(r);
      void client.invalidateQueries({ queryKey: VPN_CONFIG_KEY });
    },
    onError: () => setPhase('edit'),
  });

  const save = useMutation({
    mutationFn: api.saveVpnConfig,
    onSuccess: ({ config }) => {
      client.setQueryData(VPN_CONFIG_KEY, { config });
      // A status from before saving must not start the test.
      client.removeQueries({ queryKey: VPN_STATUS_KEY });
      setResult(null);
      onTested?.(null);
      setStartedAt(Date.now());
      setSeconds(0);
      setPhase('connecting');
    },
    onError: (err) => {
      const out: Partial<Record<string, string>> = {};
      if (err instanceof ApiError) {
        for (const issue of err.issues) {
          const key = issue.path.replace(/^fields\./, '');
          out[key] ??= issueText(issue.message);
        }
      }
      if (Object.keys(out).length === 0) out['form'] = saveErrorText(err);
      setErrors(out);
    },
  });

  // While connecting: tick the timer; test as soon as the tunnel is up or Gluetun gave up.
  const testStarted = useRef(false);
  useEffect(() => {
    if (phase !== 'connecting') return;
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [phase, startedAt]);
  useEffect(() => {
    // While a new key is being saved, the status is still about the old one.
    if (phase !== 'connecting' || save.isPending) {
      testStarted.current = false;
      return;
    }
    const c = status.data?.connection;
    if ((c === 'connected' || c === 'error' || c === 'unknown') && !testStarted.current) {
      testStarted.current = true;
      test.mutate();
    }
  }, [phase, save.isPending, status.data, test]);

  const protocols = providerProtocols(provider);
  const proto = provider.protocols[form.protocol];
  const locations = providerLocations(provider, form.protocol, {
    portForwardOnly: form.portForwarding,
    freeOnly: form.freePlan,
  });
  const set = (patch: Partial<FormState>) => {
    fixing(...Object.keys(patch));
    setForm((f) => ({ ...f, ...patch }));
  };
  const setField = (id: VpnFieldId, value: string) => {
    fixing(id);
    setForm((f) => ({ ...f, fields: { ...f.fields, [id]: value } }));
  };

  const submit = () => {
    setErrors({});
    save.mutate({
      provider: provider.id,
      protocol: form.protocol,
      locations: form.location && locations.values.includes(form.location) ? [form.location] : [],
      portForwarding: form.portForwarding,
      forwardedPort: form.portForwarding && form.forwardedPort ? Number(form.forwardedPort) : null,
      freePlan: form.freePlan,
      fields: Object.fromEntries((proto?.fields ?? []).map((f) => [f.id, form.fields[f.id] ?? ''])),
    });
  };

  const busy = save.isPending || phase === 'connecting' || test.isPending;
  /** The hint says "check the key", so the user must be able to send a new one without waiting. */
  const canRetry =
    phase === 'connecting' && !save.isPending && !test.isPending && maybeWrongKey(status.data);
  const guide = (
    <LazyBoundary>
      <DocView
        slug={provider.tutorial}
        onNavigate={(slug, anchor) => {
          window.open(
            `/help/${slug}${anchor ? `#${anchor}` : ''}`,
            '_blank',
            'noopener,noreferrer',
          );
        }}
      />
    </LazyBoundary>
  );

  const outcome = result && phase !== 'connecting' && !test.isPending && (
    <div className="flex flex-col gap-2">
      <VpnTestResult result={result} providerName={provider.name} />
      <Button
        size="sm"
        className="self-start"
        onClick={() => {
          client.removeQueries({ queryKey: VPN_STATUS_KEY });
          setStartedAt(Date.now());
          setPhase('connecting');
          // This button goes away; the progress and the new result come in the same place.
          progress.current?.focus();
        }}
      >
        {t('vpn.testAgain')}
      </Button>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onChangeProvider}
          disabled={busy}
          className="inline-flex items-center gap-1.5 text-13 text-white/60 hover:text-white disabled:opacity-40"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t('vpn.changeProvider')}
        </button>
        <h3
          ref={heading}
          tabIndex={-1}
          className="text-17 font-semibold -tracking-2 outline-hidden"
          data-testid="vpn-provider-name"
        >
          {provider.name}
        </h3>
        {provider.signupUrl && (
          <a
            href={provider.signupUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="ml-auto inline-flex items-center gap-1 text-13 text-white/55 hover:text-white"
          >
            {t('vpn.noAccount')}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Guide: next to the form on large screens, collapsible on phones. */}
        <aside>
          <button
            type="button"
            className="mb-2 inline-flex items-center gap-1.5 text-13 font-medium text-white/70 hover:text-white lg:hidden"
            onClick={() => setShowGuide((s) => !s)}
            aria-expanded={showGuide}
          >
            <BookOpen className="size-4" aria-hidden />
            {t(showGuide ? 'vpn.guide.hide' : 'vpn.guide.show', { provider: provider.name })}
          </button>
          <div
            className={cn(
              'max-h-[60vh] overflow-y-auto rounded-16 border border-white/8 bg-black/15 p-4 lg:block',
              !showGuide && 'hidden',
            )}
            data-testid="vpn-guide"
          >
            {guide}
          </div>
        </aside>

        <form
          ref={formRef}
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {protocols.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-3 px-[5px]">
                <span className="text-13 font-medium text-white/70">{t('vpn.protocol.label')}</span>
                <WhatsThis slug="vpn/README#wireguard-or-openvpn" className="text-12" />
              </div>
              <SegmentedControl
                value={form.protocol}
                onValueChange={(p) => set({ protocol: p })}
                ariaLabel={t('vpn.protocol.label')}
                tabClassName="focus-visible:ring-2 focus-visible:ring-white/50"
                tabs={protocols.map((p) => ({
                  id: p,
                  label:
                    p === 'wireguard'
                      ? `${t('vpn.protocol.wireguard')} · ${t('vpn.protocol.recommended')}`
                      : t('vpn.protocol.openvpn'),
                }))}
              />
            </div>
          )}

          {proto?.fields.map((ref) => (
            <VpnField
              key={`${form.protocol}-${ref.id}`}
              id={ref.id}
              required={ref.required}
              saved={savedSecrets.includes(ref.id)}
              value={form.fields[ref.id] ?? ''}
              onChange={(v) => setField(ref.id, v)}
              onFileTooBig={() => setErrors({ ...errors, [ref.id]: t('vpn.error.fileTooBig') })}
              error={errors[ref.id]}
            />
          ))}

          {provider.freePlan && (
            <label className="flex items-start gap-2.5 text-14 text-white/80">
              <Checkbox
                checked={form.freePlan}
                onCheckedChange={(v) =>
                  set({ freePlan: v === true, ...(v === true ? { portForwarding: false } : {}) })
                }
                className="mt-0.5"
              />
              <span>
                {t('vpn.freePlan.label')}
                <span className="block text-12 text-white/50">{t('vpn.freePlan.hint')}</span>
              </span>
            </label>
          )}

          {provider.portForwarding !== 'none' && !form.freePlan && (
            <div className="flex flex-col gap-2 rounded-12 border border-white/8 bg-white/4 p-3">
              <label className="flex items-center justify-between gap-3 text-14 font-medium">
                {t('vpn.pf.label')}
                <Switch
                  checked={form.portForwarding}
                  onCheckedChange={(v) => set({ portForwarding: v })}
                  aria-label={t('vpn.pf.label')}
                  aria-invalid={errors['portForwarding'] ? true : undefined}
                />
              </label>
              <p className="text-12 leading-relaxed text-white/55">
                {t(provider.portForwarding === 'auto' ? 'vpn.pf.autoHint' : 'vpn.pf.staticHint')}
              </p>
              <WhatsThis
                slug="vpn/README#port-forwarding-in-plain-words"
                className="self-start text-12"
              />
              {form.portForwarding && provider.portForwarding === 'static' && (
                <Field
                  label={t('vpn.pf.port')}
                  inputMode="numeric"
                  value={form.forwardedPort}
                  onChange={(e) => set({ forwardedPort: e.target.value.replace(/\D/g, '') })}
                  error={errors['forwardedPort']}
                />
              )}
              {errors['portForwarding'] && (
                <p role="alert" className="text-13 text-red-300">
                  {errors['portForwarding']}
                </p>
              )}
            </div>
          )}

          {locations.env && locations.values.length > 0 && (
            <LocationSelect
              env={locations.env}
              values={locations.values}
              value={form.location}
              onChange={(location) => {
                fixing('locations');
                set({ location });
              }}
              error={errors['locations']}
            />
          )}

          {errors['form'] && <ErrorAlert description={errors['form']} />}

          <BusyButton
            type="submit"
            variant="primary"
            size="md"
            busy={busy && !canRetry}
            className="self-start"
          >
            <Plug className="size-3.5" aria-hidden />
            {save.isPending ? t('wizard.saving') : t('vpn.connect')}
          </BusyButton>
        </form>
      </div>

      <div ref={progress} tabIndex={-1} className="outline-hidden">
        <div aria-live="polite">
          {phase === 'connecting' && !test.isPending && (
            <VpnConnecting status={status.data} seconds={seconds} />
          )}
          {test.isPending && <Loading>{t('vpn.testing')}</Loading>}
          {result?.ok && outcome}
        </div>
        {/* Errors are role="alert" themselves; inside the live region they would be read twice. */}
        {/* By time, not isError: that is false during each new try, so the message would blink. */}
        {phase === 'connecting' &&
          !test.isPending &&
          status.errorUpdatedAt > status.dataUpdatedAt && (
            <ErrorAlert description={t('vpn.error.status')} />
          )}
        {test.isError && (
          <ErrorAlert
            description={
              test.error instanceof ApiError && test.error.code.startsWith('disk_')
                ? saveErrorText(test.error)
                : t(
                    test.error instanceof ApiError && test.error.code === 'vpn_changed'
                      ? 'vpn.error.changed'
                      : 'vpn.error.test',
                  )
            }
          />
        )}
        {!result?.ok && outcome}
      </div>
    </div>
  );
}

function LocationSelect({
  env,
  values,
  value,
  onChange,
  error,
}: {
  env: string;
  values: readonly string[];
  value: string;
  onChange: (v: string) => void;
  error?: string | undefined;
}) {
  const { t } = useTranslation();
  const id = useId();
  const kind = env === 'SERVER_REGIONS' ? 'region' : env === 'SERVER_CITIES' ? 'city' : 'country';
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="px-[5px] text-13 font-medium text-white/70">
        {t(`vpn.location.${kind}`)}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className="h-12 rounded-full border border-white/10 bg-white/4 px-5 text-15 text-white/90 hover:bg-white/6 focus-visible:border-white/50 focus-visible:outline-hidden [&>option]:bg-neutral-900"
      >
        <option value="">{t('vpn.location.any')}</option>
        {values.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
      {error && (
        <p id={`${id}-error`} role="alert" className="px-[5px] text-13 text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

function VpnField({
  id,
  required,
  saved,
  value,
  onChange,
  onFileTooBig,
  error,
}: {
  id: VpnFieldId;
  required: boolean;
  saved: boolean;
  value: string;
  onChange: (v: string) => void;
  onFileTooBig: () => void;
  error?: string | undefined;
}) {
  const { t } = useTranslation();
  const def = VPN_FIELDS[id];
  const fieldId = useId();
  const label = `${t(`vpn.field.${id}.label`)}${required ? '' : ` ${t('vpn.field.optional')}`}`;
  const hint = saved ? t('vpn.field.saved') : t(`vpn.field.${id}.hint`);

  if (def.kind === 'multiline' || def.kind === 'file') {
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fieldId} className="px-[5px] text-13 font-medium text-white/70">
          {label}
        </label>
        <textarea
          id={fieldId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={def.kind === 'file' ? 8 : 5}
          spellCheck={false}
          autoComplete="off"
          placeholder={saved ? t('vpn.field.savedPlaceholder') : ''}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${error ? `${fieldId}-error ` : ''}${fieldId}-hint`}
          className={cn(
            'rounded-16 border border-white/10 bg-white/4 px-4 py-3 font-mono text-12 text-white/90 placeholder:text-white/30 focus-visible:border-white/50 focus-visible:outline-hidden',
            error && 'border-destructive2-lightest',
          )}
        />
        {def.kind === 'file' && (
          <label className="inline-flex cursor-pointer items-center gap-1.5 self-start rounded-full px-[5px] text-13 text-white/70 hover:text-white has-focus-visible:ring-2 has-focus-visible:ring-white/50">
            <FileUp className="size-4" aria-hidden />
            {t('vpn.field.chooseFile')}
            <input
              type="file"
              accept={id === 'wgConfig' ? '.conf,text/plain' : '.ovpn,.conf,text/plain'}
              className="sr-only"
              onChange={async (e) => {
                const input = e.target;
                const file = input.files?.[0];
                if (!file) return;
                // The server's limit for a field.
                if (file.size > 200_000) onFileTooBig();
                else onChange(await file.text());
                // Or picking the same file again, once it is repaired, does nothing.
                input.value = '';
              }}
            />
          </label>
        )}
        <p id={`${fieldId}-hint`} className="px-[5px] text-12 text-white/50">
          {hint}
        </p>
        {error && (
          <p id={`${fieldId}-error`} role="alert" className="px-[5px] text-13 text-red-300">
            {error}
          </p>
        )}
      </div>
    );
  }
  return (
    <Field
      label={label}
      type={def.kind === 'secret' ? 'password' : 'text'}
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      value={value}
      placeholder={saved ? t('vpn.field.savedPlaceholder') : ''}
      onChange={(e) => onChange(e.target.value)}
      error={error}
      hint={hint}
    />
  );
}
