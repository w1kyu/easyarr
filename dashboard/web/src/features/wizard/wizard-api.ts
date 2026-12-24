import type { WizardStepId, WizardView } from '@easyarr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type ApiIssue } from '~/lib/api';

export const WIZARD_QUERY_KEY = ['wizard'] as const;
export const SAVE_MUTATION_KEY = ['wizard-save'] as const;

export function useWizard() {
  return useQuery({ queryKey: WIZARD_QUERY_KEY, queryFn: api.wizard, staleTime: 5_000 });
}

/** Saves one step's answers and refreshes the cached wizard state. */
export function useSaveStep(step: WizardStepId) {
  const client = useQueryClient();
  return useMutation({
    mutationKey: SAVE_MUTATION_KEY,
    mutationFn: (body: unknown) => api.saveWizardStep(step, body),
    onSuccess: (view) => client.setQueryData<WizardView>(WIZARD_QUERY_KEY, view),
  });
}

/** Field errors keyed by field name, translated. Unknown messages fall back to a generic text. */
export type FieldErrors = Partial<Record<string, string>>;

/**
 * A ref for the form: when a submit finds errors (new errors, or a new count of submits), the focus goes to the first wrong field. On a
 * phone that field is often far above the button, so the button seemed to do nothing.
 */
export function useFocusFirstError(errors: FieldErrors | number) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  return form;
}

/**
 * The errors of the last submit. `fixing` takes the marks off the fields the user changes; only a
 * submit moves the focus, or it would jump to the next wrong field while the user still types.
 */
export function useFieldErrors() {
  const [found, setFound] = useState<FieldErrors>({});
  const [fixed, setFixed] = useState<string[]>([]);
  const formRef = useFocusFirstError(found);
  const errors = { ...found };
  for (const key of fixed) if (key in errors) errors[key] = undefined;
  return {
    formRef,
    errors,
    setErrors: (next: FieldErrors) => {
      setFound(next);
      setFixed([]);
    },
    fixing: (...keys: string[]) => setFixed((list) => [...list, ...keys]),
  };
}

export function useIssueText() {
  const { t, i18n } = useTranslation();
  return (message: string) => (i18n.exists(message) ? t(message) : t('wizard.error.generic'));
}

export function issuesToFieldErrors(
  issues: readonly ApiIssue[],
  text: (message: string) => string,
): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of issues) {
    const field = issue.path.split('.')[0] || 'form';
    out[field] ??= text(issue.message);
  }
  return out;
}

/** A user-facing message for a failed save that has no field-level issues. */
export function useSaveErrorText() {
  const { t } = useTranslation();
  return (err: unknown) =>
    err instanceof ApiError && err.status === 0
      ? t(err.code === 'signed_out' ? 'wizard.error.signedOut' : 'wizard.error.network')
      : err instanceof ApiError && err.code === 'previous_steps_incomplete'
        ? t('wizard.error.previousSteps')
        : err instanceof ApiError && err.code === 'answers_changed'
          ? t('wizard.error.answersChanged')
          : err instanceof ApiError && err.code === 'disk_full'
            ? t('wizard.error.diskFull')
            : err instanceof ApiError && err.code === 'disk_read_only'
              ? t('wizard.error.diskReadOnly')
              : t('wizard.error.saveFailed');
}

/** Props every step form gets. Steps are plain forms so Settings can reuse them later (SPEC §12). */
export interface StepFormProps {
  /** The `id` of the <form>; the wizard's Next button submits it via `form={formId}`. */
  formId: string;
  view: WizardView;
  onSaved: (view: WizardView) => void;
  /** Shown in Settings (the setup is done), not in the wizard: some steps word things differently. */
  inSettings?: boolean;
}
