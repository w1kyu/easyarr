/** The jobs that change the services and must never overlap (D-098, D-112). */
export type Activity = 'wiring' | 'backup' | 'restore' | 'password';

/** Another activity holds the gate. `code` is the API error code ("restore_running", …). */
export class BusyError extends Error {
  readonly code: `${Activity}_running`;

  constructor(readonly activity: Activity) {
    super(`${activity} is running`);
    this.code = `${activity}_running`;
  }
}

/** Proof that the caller holds the gate; lets that activity run a nested step (see `within`). */
export interface GateTicket {
  readonly activity: Activity;
}

/**
 * One gate for wiring, backup and restore. A restore takes minutes and replaces the state and the
 * services' databases under the wiring's feet; a wiring run during it (startup retry, "Repair
 * connections", a Settings save) would write a stale ledger back and clear the restore's
 * `lastRun: null`. So exactly one of them runs at a time, and the others answer 409.
 */
export class ActivityGate {
  private holder: GateTicket | null = null;

  /** What runs right now, or null. */
  get current(): Activity | null {
    return this.holder?.activity ?? null;
  }

  /** Runs `fn` as the only activity; throws `BusyError` at once when another one runs. */
  async run<T>(activity: Activity, fn: (ticket: GateTicket) => Promise<T>): Promise<T> {
    if (this.holder) throw new BusyError(this.holder.activity);
    const ticket: GateTicket = { activity };
    this.holder = ticket;
    try {
      return await fn(ticket);
    } finally {
      this.holder = null;
    }
  }

  /** Runs `fn` inside the activity that holds `ticket` (the restore's own wiring check). */
  async within<T>(ticket: GateTicket, fn: () => Promise<T>): Promise<T> {
    if (this.holder !== ticket) throw new Error(`${ticket.activity} no longer holds the gate`);
    return fn();
  }
}
