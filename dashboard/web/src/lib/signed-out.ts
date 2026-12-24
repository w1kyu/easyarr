import { useSyncExternalStore } from 'react';

/** Umbrel signed this browser out, so its gateway lets no request through to EasyArr (D-142). */
let signedOut = false;
const listeners = new Set<() => void>();

export function setSignedOut(next: boolean): void {
  if (signedOut === next) return;
  signedOut = next;
  for (const notify of listeners) notify();
}

export const useSignedOut = () =>
  useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => signedOut,
  );
