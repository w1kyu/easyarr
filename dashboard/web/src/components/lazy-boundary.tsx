import { Component, Suspense, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorAlert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Loading } from '@/components/ui/loading';

/**
 * Around every `lazy()` component: the loading state, and a reload button if its code can't be
 * loaded. After an EasyArr update an old tab asks for files that no longer exist; only a reload
 * gets the new ones. It never reloads by itself: a form on the page may have unsaved input.
 */
export class LazyBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) return <LoadFailed />;
    return <Suspense fallback={<Loading />}>{this.props.children}</Suspense>;
  }
}

function LoadFailed() {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex flex-col items-start gap-3" data-testid="load-failed">
      <ErrorAlert description={t('loadFailed.body')} />
      <Button size="md" onClick={() => window.location.reload()}>
        {t('loadFailed.reload')}
      </Button>
    </div>
  );
}
