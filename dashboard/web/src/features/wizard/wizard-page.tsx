import { canOpenWizardStep, isWizardStepId, type WizardView } from '@easyarr/shared';
import { useIsMutating } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, History, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { BusyButton } from '~/components/busy-button';
import { GlassPanel } from '~/components/glass-panel';
import { LazyBoundary } from '~/components/lazy-boundary';
import { PageTitle } from '~/components/page-title';
import { Stepper } from '~/components/stepper';
import { WhatsThis } from '~/features/docs/whats-this';
import { ErrorAlert } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Loading } from '@/components/ui/loading';
import { cn } from '@/lib/utils';
import { STEP_UI } from './steps';
import { SAVE_MUTATION_KEY, useWizard } from './wizard-api';

const FORM_ID = 'wizard-step-form';

/** Where to go after a step: the next visible step, or home after Finish. */
function pathAfter(view: WizardView, current: string): string {
  const ids = view.steps.map((s) => s.id);
  const next = ids[ids.indexOf(current as (typeof ids)[number]) + 1];
  return next ? `/setup/${next}` : '/';
}

/** /setup → the step to resume at. */
export function SetupIndex() {
  const wizard = useWizard();
  if (wizard.isPending) return <Loading />;
  if (wizard.isError && !wizard.data)
    return <WizardLoadError onRetry={() => void wizard.refetch()} />;
  return <Navigate to={`/setup/${wizard.data.next ?? 'welcome'}`} replace />;
}

function WizardLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <GlassPanel className="flex flex-col items-start gap-3">
      <ErrorAlert description={t('wizard.error.loadFailed')} />
      <Button size="md" onClick={onRetry}>
        {t('wizard.retry')}
      </Button>
    </GlassPanel>
  );
}

/** The wizard frame: progress, title, "What's this?", the step's form, Back/Next (SPEC §8). */
export function WizardPage() {
  const { t } = useTranslation();
  const { stepId = '' } = useParams();
  const navigate = useNavigate();
  const wizard = useWizard();
  const saving = useIsMutating({ mutationKey: SAVE_MUTATION_KEY }) > 0;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [readyStep, setReadyStep] = useState('');

  // Move focus to the new step's title so keyboard/screen-reader users know the page changed.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [stepId]);

  if (wizard.isPending) return <Loading />;
  if (wizard.isError && !wizard.data)
    return <WizardLoadError onRetry={() => void wizard.refetch()} />;
  const view = wizard.data;
  if (!isWizardStepId(stepId)) return <Navigate to="/setup" replace />;
  const completed = view.steps.filter((s) => s.completed).map((s) => s.id);
  if (!canOpenWizardStep(stepId, view.answers, completed)) {
    return <Navigate to={`/setup/${view.next ?? 'welcome'}`} replace />;
  }

  const ui = STEP_UI[stepId];
  const index = view.steps.findIndex((s) => s.id === stepId);
  const prev = index > 0 ? view.steps[index - 1] : undefined;
  const { Form, NextLabel } = ui;

  return (
    <div className={cn('mx-auto flex w-full flex-col gap-4', ui.wide ? 'max-w-6xl' : 'max-w-3xl')}>
      <PageTitle title={t(ui.title)} />
      <Stepper current={index + 1} total={view.steps.length} />
      {view.settingsLost && (
        <GlassPanel
          role="alert"
          className="flex flex-col gap-3 sm:flex-row sm:items-center"
          data-testid="settings-lost"
        >
          <TriangleAlert className="size-5 shrink-0 text-amber-300" aria-hidden />
          <div className="flex-1">
            <p className="text-14 font-semibold">{t('wizard.settingsLost.title')}</p>
            <p className="text-13 leading-relaxed text-white/75">{t('wizard.settingsLost.body')}</p>
          </div>
          <Link to="/restore" className={cn(buttonVariants({ size: 'md' }))}>
            {t('wizard.welcome.restore')}
          </Link>
        </GlassPanel>
      )}
      <GlassPanel className="flex flex-col gap-5">
        <header className="flex flex-col gap-1.5">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-22 font-bold -tracking-3 outline-hidden md:text-24"
          >
            {t(ui.title)}
          </h2>
          <p className="max-w-2xl text-14 leading-relaxed text-white/65">{t(ui.intro)}</p>
          {ui.doc && <WhatsThis slug={ui.doc} className="self-start" />}
        </header>

        {/* key: a fresh form per step, so state never leaks between steps. */}
        <LazyBoundary key={stepId} onReady={() => setReadyStep(stepId)}>
          <Form
            formId={FORM_ID}
            view={view}
            onSaved={(next) => void navigate(pathAfter(next, stepId))}
          />
        </LazyBoundary>

        <footer className="flex flex-col-reverse gap-2.5 border-t border-white/8 pt-5 sm:flex-row sm:items-center">
          {prev && (
            <Link
              to={`/setup/${prev.id}`}
              className={cn(buttonVariants({ size: 'md' }), 'w-full sm:w-auto')}
            >
              <ArrowLeft className="size-3.5" aria-hidden />
              {t('wizard.back')}
            </Link>
          )}
          {ui.offerRestore && (
            <Link to="/restore" className={cn(buttonVariants({ size: 'md' }), 'w-full sm:w-auto')}>
              <History className="size-3.5" aria-hidden />
              {t('wizard.welcome.restore')}
            </Link>
          )}
          <BusyButton
            // A new button per step: a closing "Later?" dialog must not give the focus back to the
            // button of the next step, which opened that step at its bottom.
            key={stepId}
            type="submit"
            form={FORM_ID}
            variant="primary"
            size="md"
            busy={saving || readyStep !== stepId}
            className="w-full sm:ml-auto sm:w-auto"
          >
            {saving ? (
              t('wizard.saving')
            ) : NextLabel ? (
              <NextLabel />
            ) : (
              t(ui.nextLabel ?? 'wizard.next')
            )}
            {!saving && <ArrowRight className="size-3.5" aria-hidden />}
          </BusyButton>
        </footer>
      </GlassPanel>
    </div>
  );
}
