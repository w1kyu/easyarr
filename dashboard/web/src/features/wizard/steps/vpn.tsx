import type { VpnTestView } from '@easyarr/shared';
import { ShieldAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpErrorAlert } from '~/features/support/ai-help';
import { WhatsThis } from '~/features/docs/whats-this';
import { useVpnConfig } from '~/features/vpn/vpn-api';
import { VpnSetup } from '~/features/vpn/vpn-setup';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useSaveErrorText, useSaveStep, type StepFormProps } from '../wizard-api';

/**
 * Step 5: connect a VPN and pass the connection test, or skip with an honest warning (SPEC §8, §9).
 * Without a connected VPN the kill switch stays closed, so nothing leaks — downloads just don't work yet.
 */
export function VpnStep({ formId, onSaved, inSettings = false }: StepFormProps) {
  const { t } = useTranslation();
  const save = useSaveStep('vpn');
  const errorText = useSaveErrorText();
  const config = useVpnConfig();
  // undefined = nothing tested in this visit yet → fall back to the saved test result.
  const [tested, setTested] = useState<VpnTestView | null | undefined>(undefined);
  const [confirmSkip, setConfirmSkip] = useState(false);
  // The wizard's own button opens this question, so the dialog can't know it as its trigger.
  const opener = useRef<HTMLElement | null>(null);
  const last = tested === undefined ? (config.data?.config?.lastTest ?? null) : tested;
  const passed = last?.ok === true;
  // A test saw the home address: downloads stay stopped, also after picking another provider or
  // saving new settings (tested = null), until a test passes (D-156).
  const exposed = tested ? tested.homeIpHidden === false : config.data?.config?.blocked === true;

  const submit = async () => {
    // Loading failed: the button says "Try again", and does no more than that.
    if (config.isError && !config.data) return void (await config.refetch());
    // Right after a reload the saved test is not there yet: wait, or a working VPN gets "Skip?".
    const early = tested === undefined && !config.data;
    const loaded = early ? (await config.refetch()).data : config.data;
    // Still not loaded: VpnSetup says so. "Skip?" could switch off a VPN that works.
    if (early && !loaded) return;
    if (early ? loaded?.config?.lastTest?.ok : passed) {
      save.mutate({ mode: 'configured' }, { onSuccess: onSaved });
    } else setConfirmSkip(true);
  };

  return (
    <>
      <VpnSetup onTested={setTested} retestOnOpen={inSettings} />
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          opener.current = (e.nativeEvent as SubmitEvent).submitter;
          void submit();
        }}
        className="flex flex-col gap-3"
      >
        {!passed && !(config.isError && !config.data) && (
          <p
            className="flex items-start gap-2 text-13 leading-relaxed text-white/60"
            data-testid="vpn-skip-note"
          >
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden />
            <span>
              {t(
                exposed
                  ? 'vpn.problem.homeIpVisible.fix'
                  : inSettings
                    ? 'settings.vpn.offNote'
                    : 'wizard.vpn.skipNote',
              )}{' '}
              <WhatsThis slug="vpn/README" />
            </span>
          </p>
        )}
        {save.isError && (
          <HelpErrorAlert
            description={errorText(save.error)}
            context={{ area: 'wizard', step: 'vpn' }}
          />
        )}
      </form>

      <AlertDialog open={confirmSkip} onOpenChange={setConfirmSkip}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t('wizard.vpn.skipTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(exposed ? 'vpn.problem.homeIpVisible.fix' : 'wizard.vpn.skipBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              onClick={() => {
                setConfirmSkip(false);
                save.mutate({ mode: 'skipped' }, { onSuccess: onSaved });
              }}
            >
              {t('wizard.vpn.skipConfirm')}
            </AlertDialogAction>
            <AlertDialogCancel>{t('wizard.vpn.skipCancel')}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
