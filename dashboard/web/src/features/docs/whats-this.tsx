import { CircleHelp } from 'lucide-react';
import { lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LazyBoundary } from '~/components/lazy-boundary';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { DialogCloseButton } from '@/components/ui/dialog-close-button';
import { cn } from '@/lib/utils';
import { splitDocRef } from './docs';

// The Markdown renderer is only loaded when someone opens help.
const DocView = lazy(() => import('./doc-view'));

/**
 * "What's this?" link that opens a docs page in a dialog, without leaving the wizard.
 * `slug` may point at a section: `vpn/README#port-forwarding`.
 */
export function WhatsThis({
  slug,
  label,
  className,
}: {
  slug: string;
  label?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState(() => splitDocRef(slug));
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setCurrent(splitDocRef(slug));
          setOpen(true);
        }}
        className={cn(
          'inline-flex items-center gap-1 rounded-full text-13 text-white/60 underline-offset-4 transition-colors hover:text-white hover:underline focus-visible:ring-3 focus-visible:ring-white/20 focus-visible:outline-hidden',
          className,
        )}
      >
        <CircleHelp className="size-3.5" aria-hidden />
        {label ?? t('docs.whatsThis')}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-40px)] overflow-y-auto sm:max-w-[640px]">
          <DialogTitle className="sr-only">{t('docs.title')}</DialogTitle>
          <DialogCloseButton className="absolute top-3 right-3 z-10" />
          <LazyBoundary>
            <DocView
              slug={current.slug}
              anchor={current.anchor}
              onNavigate={(s, a) => setCurrent({ slug: s, anchor: a ?? null })}
            />
          </LazyBoundary>
        </DialogContent>
      </Dialog>
    </>
  );
}
