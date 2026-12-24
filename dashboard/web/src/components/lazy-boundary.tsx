import { Component, Suspense, useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorAlert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Loading } from '@/components/ui/loading';

/**
 * Around every `lazy()` component: the loading state, and a reload button if its code can't be
 * loaded. After an EasyArr update an old tab asks for files that no longer exist; only a reload
 * gets the new ones. It never reloads by itself: a form on the page may have unsaved input.
 * `onReady` runs when the content is on the page: a button outside that submits a form inside does
 * nothing before that, and the click is lost.
 */
export class LazyBoundary extends Component<
  { children: ReactNode; onReady?: () => void },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) return <LoadFailed />;
    const { children, onReady } = this.props;
    return (
      <Suspense fallback={<Loading />}>
        {children}
        {onReady && <Ready onReady={onReady} />}
      </Suspense>
    );
  }
}

/** Inside the Suspense, so its effect waits for the content next to it. */
function Ready({ onReady }: { onReady: () => void }) {
  useEffect(onReady, [onReady]);
  return null;
}

export function LoadFailed() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-start gap-3" data-testid="load-failed">
      <ErrorAlert description={t('loadFailed.body')} />
      <Button size="md" onClick={() => window.location.reload()}>
        {t('loadFailed.reload')}
      </Button>
    </div>
  );
}
