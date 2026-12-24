import type { VpnStatusView } from '@easyarr/shared';
import { describe, expect, it } from 'vitest';
import { PortForwardRetry } from './pf-retry.js';

function status(over: Partial<VpnStatusView> = {}): VpnStatusView {
  return {
    connection: 'connected',
    provider: 'protonvpn',
    protocol: 'wireguard',
    wrapper: 'running',
    runningFor: 200,
    publicIp: { ip: '194.126.177.37', country: 'Netherlands', city: null },
    portForwarding: { mode: 'auto', port: null, state: 'waiting' },
    problem: null,
    blocked: false,
    ...over,
  };
}

function setup(first: VpnStatusView) {
  let current = first;
  let now = 0;
  let reloads = 0;
  const retry = new PortForwardRetry({
    status: async () => current,
    reload: async () => {
      reloads += 1;
    },
    now: () => now,
  });
  return {
    retry,
    set: (s: VpnStatusView) => (current = s),
    tick: (ms: number) => (now += ms),
    reloads: () => reloads,
  };
}

describe('PortForwardRetry', () => {
  it('reconnects when a connected VPN has had no port for 3 minutes', async () => {
    const t = setup(status({ runningFor: 120 }));
    expect(await t.retry.check()).toBe('waiting'); // Gluetun may still be asking
    t.set(status({ runningFor: 181 }));
    expect(await t.retry.check()).toBe('reconnected');
    expect(t.reloads()).toBe(1);
    // Right after the reconnect the timer starts again.
    t.set(status({ connection: 'connecting', runningFor: 5 }));
    expect(await t.retry.check()).toBe('waiting');
    expect(t.reloads()).toBe(1);
  });

  it('leaves working, switched-off, static and disconnected setups alone', async () => {
    for (const s of [
      status({ portForwarding: { mode: 'auto', port: 42903, state: 'active' } }),
      status({ portForwarding: { mode: 'off', port: null, state: 'off' } }),
      status({ portForwarding: { mode: 'static', port: null, state: 'waiting' } }),
      status({ connection: 'error', runningFor: 999 }),
    ]) {
      const t = setup(s);
      expect(['ok', 'waiting']).toContain(await t.retry.check());
      expect(t.reloads()).toBe(0);
    }
  });

  it('gives up after 3 reconnects (plan without port forwarding) and tries again 6 h later', async () => {
    const t = setup(status());
    for (let i = 0; i < 3; i++) expect(await t.retry.check()).toBe('reconnected');
    expect(await t.retry.check()).toBe('gave_up');
    t.tick(3600_000);
    expect(await t.retry.check()).toBe('gave_up');
    expect(t.reloads()).toBe(3);
    t.tick(5 * 3600_000);
    expect(await t.retry.check()).toBe('reconnected');
    expect(t.reloads()).toBe(4);
  });

  it('tries again although the clock was a year ahead when it gave up', async () => {
    const t = setup(status());
    for (let i = 0; i < 4; i++) await t.retry.check();
    t.tick(-365 * 24 * 3600_000);
    expect(await t.retry.check()).toBe('reconnected');
  });

  it('a port resets the count', async () => {
    const t = setup(status());
    await t.retry.check();
    await t.retry.check();
    t.set(status({ portForwarding: { mode: 'auto', port: 42903, state: 'active' } }));
    expect(await t.retry.check()).toBe('ok');
    t.set(status());
    for (let i = 0; i < 3; i++) expect(await t.retry.check()).toBe('reconnected');
    expect(await t.retry.check()).toBe('gave_up');
  });
});
