import { usesTorrents, type SearchSite, type WizardView } from '@easyarr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CircleCheck,
  CircleOff,
  CirclePause,
  RefreshCw,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatDate } from '~/features/backup/backup-settings';
import {
  IndexersStep,
  PROWLARR_INDEXERS_KEY,
  useProwlarrIndexers,
} from '~/features/wizard/steps/indexers';
import { api } from '~/lib/api';
import { ErrorAlert } from '@/components/ui/alert';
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
import { cn } from '@/lib/utils';

const STATE_UI: Record<SearchSite['state'], { icon: LucideIcon; color: string }> = {
  ok: { icon: CircleCheck, color: 'text-emerald-300' },
  paused: { icon: CirclePause, color: 'text-amber-200' },
  failing: { icon: TriangleAlert, color: 'text-red-300' },
  off: { icon: CircleOff, color: 'text-white/55' },
};

/** Settings → Search sites (#2, D-113): what Prowlarr has, how it works, add (step 7) and remove. */
export function SearchSites({ view }: { view: WizardView }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const list = useProwlarrIndexers();
  const heading = useRef<HTMLHeadingElement>(null);
  const remove = useMutation({
    mutationFn: (s: SearchSite) => api.removeProwlarrIndexer(s.id),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: PROWLARR_INDEXERS_KEY });
      // The button that had the focus is gone with its row.
      heading.current?.focus();
    },
  });
  const sites = list.data?.sites ?? [];

  return (
    <>
      <p className="max-w-2xl text-14 leading-relaxed text-white/65">{t('settings.sites.body')}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 ref={heading} tabIndex={-1} className="text-16 font-semibold outline-none">
          {t('settings.sites.list')}
        </h3>
        {/* Not disabled while it asks: the check every 10 s would take the keyboard focus away. */}
        <Button size="sm" onClick={() => void list.refetch()}>
          <RefreshCw
            className={cn('size-3.5', list.isFetching && 'motion-safe:animate-spin')}
            aria-hidden
          />{' '}
          {t('indexers.checkAgain')}
        </Button>
      </div>

      {list.isPending ? (
        <p className="text-13 text-white/60">{t('indexers.checking')}</p>
      ) : list.isError || !list.data.reachable ? (
        <p className="flex items-start gap-2 text-13 text-amber-200">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('indexers.unreachable')}
        </p>
      ) : sites.length === 0 ? (
        <p className="text-13 text-white/65">{t('indexers.none')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-white/10" data-testid="search-sites">
          {sites.map((s) => (
            <SiteRow key={s.id} site={s} onRemove={() => remove.mutate(s)} />
          ))}
        </ul>
      )}
      <p role="status" className="text-13 text-white/80 empty:hidden">
        {remove.isPending && t('settings.sites.removing', { name: remove.variables.name })}
        {remove.isSuccess && t('settings.sites.removed', { name: remove.variables.name })}
      </p>
      {remove.isError && (
        <ErrorAlert
          description={t('settings.sites.removeFailed', { name: remove.variables.name })}
        />
      )}

      <section className="flex flex-col gap-4 border-t border-white/8 pt-5">
        <h3 className="text-16 font-semibold">{t('settings.sites.add')}</h3>
        {usesTorrents(view.answers) ? (
          <IndexersStep formId="add-search-site" view={view} onSaved={() => undefined} inSettings />
        ) : (
          <>
            <p className="text-14 leading-relaxed text-white/65">{t('settings.sites.addUsenet')}</p>
            <Link
              to="/settings/usenet"
              className={cn(buttonVariants({ size: 'md' }), 'self-start')}
            >
              {t('settings.sites.openUsenet')}
            </Link>
          </>
        )}
      </section>
    </>
  );
}

function SiteRow({ site, onRemove }: { site: SearchSite; onRemove: () => void }) {
  const { t, i18n } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const { icon: Icon, color } = STATE_UI[site.state];
  const date = (iso: string | null) => (iso ? formatDate(iso, i18n.language) : '—');
  const detail = site.state === 'failing' && site.fromUsenetForm ? 'failingUsenet' : site.state;
  return (
    <li
      className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5"
      data-testid="search-site"
      data-state={site.state}
    >
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <span className="text-14 break-words">{site.name}</span>
        <span className={cn('flex items-center gap-1.5 text-13', color)}>
          <Icon className="size-3.5 shrink-0" aria-hidden />
          {t(`settings.sites.state.${site.state}`)}
        </span>
        {site.state !== 'ok' && (
          <span className="text-13 leading-relaxed text-white/60">
            {t(`settings.sites.detail.${detail}`, {
              until: date(site.until),
              since: date(site.since),
            })}
          </span>
        )}
      </div>
      {site.fromUsenetForm ? (
        <Link
          to="/settings/usenet"
          className={cn(buttonVariants({ size: 'sm' }))}
          aria-label={t('settings.sites.usenetOne', { name: site.name })}
        >
          {t('settings.sites.usenet')}
        </Link>
      ) : (
        // With its own trigger: closing the question puts the focus back on this button.
        <AlertDialog open={confirm} onOpenChange={setConfirm}>
          <AlertDialogTrigger asChild>
            <Button size="sm" aria-label={t('settings.sites.removeOne', { name: site.name })}>
              <Trash2 className="size-3.5" aria-hidden />
              {t('settings.sites.remove')}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('settings.sites.removeTitle')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t('settings.sites.removeBody', { name: site.name })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction
                variant="destructive"
                onClick={() => {
                  setConfirm(false);
                  onRemove();
                }}
              >
                {t('settings.sites.removeConfirm')}
              </AlertDialogAction>
              <AlertDialogCancel>{t('settings.sites.cancel')}</AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </li>
  );
}
