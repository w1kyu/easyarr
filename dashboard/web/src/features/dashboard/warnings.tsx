import { getService, type StatusWarning } from '@easyarr/shared';
import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AiHelpButton } from '~/features/support/ai-help';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Where each warning's button leads (null = nothing to click; href = a page outside the app). */
const ACTION: Record<
  StatusWarning['code'],
  { to: string; label: string } | { href: string; label: string } | null
> = {
  vpnNotConfigured: { to: '/settings/vpn', label: 'dash.warning.action.vpn' },
  vpnDown: { to: '/settings/vpn', label: 'dash.warning.action.vpn' },
  vpnHomeIpVisible: { to: '/settings/vpn', label: 'dash.warning.action.vpn' },
  diskFull: null,
  diskReadOnly: null,
  diskLow: null,
  serviceDown: { to: '/settings/advanced', label: 'dash.warning.action.repair' },
  keyRefused: { to: '/settings/advanced', label: 'dash.warning.action.repair' },
  officialJellyfin: { to: '/help/two-jellyfins', label: 'dash.warning.action.learn' },
  updateAvailable: null,
  wiringProblems: { to: '/settings/advanced', label: 'dash.warning.action.repair' },
  indexersDown: { to: '/settings/vpn', label: 'dash.warning.action.vpnServer' },
  subtitlesMissing: { href: '/apps/bazarr/wanted/movies', label: 'dash.warning.action.bazarr' },
  usenetSecretMissing: { to: '/settings/usenet', label: 'dash.warning.action.settings' },
  settingsRestored: { to: '/settings', label: 'dash.warning.action.settings' },
};

/** Real problems get "Get help with AI"; notices (update, second Jellyfin, subtitles) don't. */
const AI_HELP = new Set<StatusWarning['code']>([
  'vpnDown',
  'vpnHomeIpVisible',
  'serviceDown',
  'keyRefused',
  'wiringProblems',
  'indexersDown',
  'diskFull',
  'diskReadOnly',
  'diskLow',
]);

function languageNames(codes: readonly string[]): string {
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(['en'], { type: 'language' });
  } catch {
    names = null;
  }
  return codes.map((c) => names?.of(c) ?? c).join(', ');
}

/** SPEC §12 warnings banner: one row per problem, plain words + where to fix it. */
export function WarningsBanner({ warnings }: { warnings: StatusWarning[] }) {
  const { t } = useTranslation();
  if (warnings.length === 0) return null;
  return (
    <section
      aria-label={t('dash.warning.title')}
      className="flex flex-col divide-y divide-amber-300/15 overflow-hidden rounded-20 border border-amber-300/25 bg-amber-300/8"
      data-testid="warnings"
    >
      {warnings.map((w) => {
        const action = ACTION[w.code];
        const services = (w.services ?? []).map((id) => getService(id).name).join(', ');
        const params = {
          services,
          version: w.version ?? '',
          percent: w.freePercent ?? 0,
          count: w.count ?? 0,
          names: (w.names ?? []).join(', '),
          languages: languageNames(w.languages ?? []),
          date: w.date ? new Date(w.date).toLocaleString() : '',
        };
        return (
          <div
            key={w.code}
            role="alert"
            className="flex flex-col gap-2.5 p-4 sm:flex-row sm:items-center"
            data-warning={w.code}
          >
            <TriangleAlert className="size-5 shrink-0 text-amber-300" aria-hidden />
            <div className="min-w-0 flex-1 wrap-anywhere">
              <p className="text-14 font-semibold text-amber-50">
                {t(`dash.warning.${w.code}.title`, params)}
              </p>
              <p className="text-13 leading-relaxed text-amber-100/75">
                {t(`dash.warning.${w.code}.body`, params)}
              </p>
            </div>
            {action && 'to' in action && (
              <Link
                to={action.to}
                className={cn(buttonVariants({ size: 'sm' }), 'self-start sm:self-auto')}
              >
                {t(action.label)}
              </Link>
            )}
            {action && 'href' in action && (
              <a
                href={action.href}
                target="_blank"
                rel="noreferrer"
                className={cn(buttonVariants({ size: 'sm' }), 'self-start sm:self-auto')}
              >
                {t(action.label)}
              </a>
            )}
            {AI_HELP.has(w.code) && (
              <AiHelpButton
                context={{ area: w.code.startsWith('vpn') ? 'vpn' : 'dashboard' }}
                error={`${t(`dash.warning.${w.code}.title`, params)}. ${t(`dash.warning.${w.code}.body`, params)}`}
                className="self-start sm:self-auto"
              />
            )}
          </div>
        );
      })}
    </section>
  );
}
