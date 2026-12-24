import type { StuckAction, StuckItem } from '@easyarr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BellRing, Film, SearchX, Tv } from 'lucide-react';
import { useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { BusyButton } from '~/components/busy-button';
import { GlassPanel } from '~/components/glass-panel';
import { api } from '~/lib/api';
import { ErrorAlert } from '@/components/ui/alert';
import { cn } from '@/lib/utils';
import { formatBytes } from './format';
import { STATUS_QUERY_KEY } from './status-api';

/**
 * "Needs your OK" (owner's item 11, D-068): requests that haven't arrived, why, and a button.
 * Shown in Simple mode too; nothing here happens without a click.
 */
export function StuckList({ items, more }: { items: StuckItem[]; more: number }) {
  const { t } = useTranslation();
  // Takes the focus after an action, so it stays on the page when the last item goes (D-131).
  const box = useRef<HTMLElement>(null);
  if (items.length === 0) {
    return (
      <section ref={box} tabIndex={-1} className="sr-only">
        {t('stuck.none')}
      </section>
    );
  }
  // Things waiting for the user (not EasyArr's own notes like "autoAccepted") drive the alarm look.
  const waiting = items.filter((i) => i.kind !== 'autoAccepted').length;
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-labelledby="stuck-title"
      data-testid="stuck"
      className={cn(
        'rounded-24 border p-1 outline-hidden',
        waiting > 0
          ? 'border-amber-400/50 bg-amber-500/10 shadow-[0_0_32px] shadow-amber-500/20'
          : 'border-white/10',
      )}
    >
      {/* Only the header is the alert: a row's ErrorAlert inside it would be read out twice. */}
      <div
        role={waiting > 0 ? 'alert' : undefined}
        className="flex items-center gap-3 px-3 pt-3 pb-2"
      >
        <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-amber-400/20">
          {waiting > 0 && (
            <span
              className="absolute inset-0 rounded-full bg-amber-400/30 motion-safe:animate-ping"
              aria-hidden
            />
          )}
          <BellRing className="relative size-5 text-amber-300" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="stuck-title" className="text-17 font-bold -tracking-2">
            {t('stuck.title')}
            <span
              className="ms-2 inline-grid min-w-6 place-items-center rounded-full bg-amber-400 px-1.5 text-12 font-bold text-black"
              data-testid="stuck-count"
            >
              {items.length + more}
            </span>
          </h2>
          <p className="text-13 text-white/70">
            {t('stuck.subtitle', { count: items.length + more })}
          </p>
        </div>
      </div>
      <GlassPanel className="flex flex-col divide-y divide-white/8 p-2">
        {items.map((item) => (
          <StuckRow key={item.id} item={item} box={box} />
        ))}
        {more > 0 && (
          <p className="px-3 py-3 text-13 text-white/65">{t('stuck.more', { count: more })}</p>
        )}
      </GlassPanel>
    </section>
  );
}

const PRIMARY: Partial<Record<StuckAction, true>> = { accept: true, retry: true, replace: true };

function StuckRow({ item, box }: { item: StuckItem; box: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [changed, setChanged] = useState(false);
  const act = useMutation({
    mutationFn: (action: StuckAction) => api.stuckAction(item.id, action),
    onSuccess: async (r) => {
      setChanged(r.result === 'changed');
      await client.invalidateQueries({ queryKey: STATUS_QUERY_KEY });
      // The button that had the focus is gone with its row.
      if (r.result !== 'changed') box.current?.focus();
    },
  });
  const offer = item.offer;
  const vars = {
    title: item.title,
    detail: item.detail ?? '',
    languages: offer?.languages.join(', ') || t('stuck.unknownLanguage'),
    quality: offer?.quality ?? '',
    size: offer ? formatBytes(offer.sizeBytes) : '',
  };
  const Icon = item.kind === 'nothingFound' ? SearchX : item.type === 'movie' ? Film : Tv;
  return (
    <div
      className="flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-center"
      data-stuck={item.kind}
      data-id={item.id}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-12',
            item.kind === 'autoAccepted' ? 'bg-white/8' : 'bg-amber-400/15',
          )}
        >
          <Icon
            className={cn(
              'size-4',
              item.kind === 'autoAccepted' ? 'text-white/70' : 'text-amber-300',
            )}
            aria-hidden
          />
        </span>
        <div className="min-w-0">
          <p className="truncate text-14 font-semibold" title={item.title}>
            {item.title}
          </p>
          <p className="text-13 leading-relaxed text-white/65">
            {t(`stuck.${item.kind}.body`, vars)}
          </p>
          {offer && offer.seeders !== null && (
            <p className="text-12 text-white/60">{t('stuck.seeders', { count: offer.seeders })}</p>
          )}
          {changed && (
            <p role="status" className="text-12 text-amber-200">
              {t('stuck.changed')}
            </p>
          )}
          {act.isError && <ErrorAlert description={t('stuck.failed')} />}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">
        {item.actions.map((action) => (
          <BusyButton
            key={action}
            size="sm"
            variant={PRIMARY[action] ? 'primary' : 'default'}
            busy={act.isPending}
            onClick={() => act.mutate(action)}
          >
            {t(
              action === 'dismiss'
                ? item.kind === 'autoAccepted'
                  ? 'stuck.ok'
                  : 'stuck.dismiss'
                : `stuck.${item.kind}.action`,
              vars,
            )}
          </BusyButton>
        ))}
      </div>
    </div>
  );
}
