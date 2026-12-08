import { describe, expect, it } from 'vitest';
import { ActivityGate, BusyError } from './activity.js';

describe('ActivityGate (D-098)', () => {
  it('lets one activity run at a time and frees the gate after it, also after an error', async () => {
    const gate = new ActivityGate();
    let release!: () => void;
    const first = gate.run('restore', () => new Promise<void>((r) => (release = r)));
    expect(gate.current).toBe('restore');
    for (const other of ['wiring', 'backup', 'restore'] as const) {
      await expect(gate.run(other, async () => 1)).rejects.toThrow(new BusyError('restore'));
    }
    release();
    await first;
    expect(gate.current).toBeNull();
    await expect(
      gate.run('wiring', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(gate.current).toBeNull();
    expect(new BusyError('restore').code).toBe('restore_running');
  });

  it('runs a nested step only with the ticket of the activity that holds the gate', async () => {
    const gate = new ActivityGate();
    const stale = await gate.run('restore', async (ticket) => {
      expect(await gate.within(ticket, async () => 'nested')).toBe('nested');
      return ticket;
    });
    await expect(gate.within(stale, async () => 'late')).rejects.toThrow('no longer holds');
  });
});
