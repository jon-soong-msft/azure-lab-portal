import { useMemo } from 'react';
import { Toast, ToastBody, ToastTitle, useToastController } from '@fluentui/react-components';
import type { ToastIntent } from '@fluentui/react-components';

export const TOASTER_ID = 'lab-backoffice-toaster';

export interface Notify {
  success: (title: string, body?: string) => void;
  info: (title: string, body?: string) => void;
  error: (title: string, body?: string) => void;
}

/** Shows toasts in the app-level Toaster. */
export function useNotify(): Notify {
  const { dispatchToast } = useToastController(TOASTER_ID);
  return useMemo(() => {
    const show = (intent: ToastIntent, title: string, body?: string) =>
      dispatchToast(
        <Toast>
          <ToastTitle>{title}</ToastTitle>
          {body ? <ToastBody>{body}</ToastBody> : null}
        </Toast>,
        { intent, timeout: intent === 'error' ? 8000 : 4000 },
      );
    return {
      success: (title, body) => show('success', title, body),
      info: (title, body) => show('info', title, body),
      error: (title, body) => show('error', title, body),
    };
  }, [dispatchToast]);
}
