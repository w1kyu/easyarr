import type { VpnStatusView } from '@easyarr/shared';
import type { Logger } from 'pino';

export interface PortForwardRetryOptions {
  status: () => Promise<VpnStatusView>;
  /** Restarts Gluetun with the same settings (VpnFiles.requestReload). */
  reload: () => Promise<void>;
  now?: () => number;
  log?: Logger;
  /** How long a connected VPN may wait for its first forwarded port (default 3 min). */
  waitSec?: number;
  /** Reconnects in a row before EasyArr gives up for a while (default 3). */
  maxAttempts?: number;
  /** After giving up, when to try again (default 6 h). */
  coolDownMs?: number;
}

export type PortForwardRetryResult = 'ok' | 'waiting' | 'reconnected' | 'gave_up';

/**
 * Gluetun v3.41.3 asks the provider for a port once when the tunnel comes up. If that first
 * request fails (e.g. a NAT-PMP timeout right after connecting), it logs the error and never
 * asks again (internal/vpn/tunnelup.go → portforward/loop.go: errors of an update are returned,
 * not retried). Port forwarding then stays "waiting" until the VPN restarts — the owner had to
 * reconnect by hand (test 2026-11-27). EasyArr reconnects for them, a few times at most, because
 * a plan or server without port forwarding would never get a port (D-088).
 */
export class PortForwardRetry {
  private attempts = 0;
  private gaveUpAt: number | null = null;
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(private readonly opts: PortForwardRetryOptions) {}

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  async check(): Promise<PortForwardRetryResult> {
    if (this.running) return 'waiting';
    this.running = true;
    try {
      return await this.checkOnce();
    } finally {
      this.running = false;
    }
  }

  private async checkOnce(): Promise<PortForwardRetryResult> {
    const s = await this.opts.status();
    const pf = s.portForwarding;
    if (pf.mode !== 'auto' || pf.state === 'active' || pf.state === 'off') {
      if (pf.state === 'active') {
        this.attempts = 0;
        this.gaveUpAt = null;
      }
      return 'ok';
    }
    if (s.connection !== 'connected' || (s.runningFor ?? 0) < (this.opts.waitSec ?? 180)) {
      return 'waiting';
    }
    if (this.gaveUpAt !== null) {
      // abs: a clock set back after a power cut must not stretch the pause.
      if (Math.abs(this.now() - this.gaveUpAt) < (this.opts.coolDownMs ?? 6 * 3600_000))
        return 'gave_up';
      this.gaveUpAt = null;
      this.attempts = 0;
    }
    if (this.attempts >= (this.opts.maxAttempts ?? 3)) {
      this.gaveUpAt = this.now();
      this.opts.log?.warn(
        { attempts: this.attempts },
        'port forwarding still has no port after reconnecting; check that your VPN plan and location support it',
      );
      return 'gave_up';
    }
    this.attempts += 1;
    this.opts.log?.info(
      { attempt: this.attempts, waitedSec: s.runningFor },
      'port forwarding has no port yet; reconnecting the VPN to ask again',
    );
    await this.opts.reload();
    return 'reconnected';
  }

  start(intervalMs = 30_000): void {
    this.stop();
    this.timer = setInterval(() => {
      this.check().catch((err: unknown) =>
        this.opts.log?.warn({ err: (err as Error).message }, 'port forwarding check failed'),
      );
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
