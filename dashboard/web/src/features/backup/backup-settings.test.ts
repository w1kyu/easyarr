import { describe, expect, it } from 'vitest';
import { timeZoneUpdate } from './backup-settings';

const defaults = { enabled: true, hour: 4, minute: 0, keep: 7, timeZone: 'UTC' };

describe('timeZoneUpdate', () => {
  it('replaces the UTC default with the browser time zone and keeps the rest', () => {
    expect(timeZoneUpdate({ ...defaults, hour: 2, keep: 3 }, 'Europe/Berlin')).toEqual({
      ...defaults,
      hour: 2,
      keep: 3,
      timeZone: 'Europe/Berlin',
    });
  });

  it('leaves a saved time zone alone', () => {
    expect(timeZoneUpdate({ ...defaults, timeZone: 'America/New_York' }, 'Europe/Berlin')).toBe(
      null,
    );
  });

  it('does nothing when the browser itself is on UTC', () => {
    expect(timeZoneUpdate(defaults, 'UTC')).toBe(null);
  });
});
