import { describe, expect, it } from 'vitest';
import dhAvail from '../fixtures/dinkhubs/availability.json?raw';
import dhCourts from '../fixtures/dinkhubs/courts.json?raw';
import { dinkhubs } from '../../src/readers/dinkhubs';
import { fakeCtx, venue } from './helpers';

// Readers keep only the Slot fields (TRD: Privacy). DinkHubs is the feed that carries booker names.
describe('reader output', () => {
  it('holds only courtKey, courtName and Slot fields, even when the feed names the booker', async () => {
    const named = dhAvail.replace('"bookerName": null', '"bookerName": "Juan Dela Cruz"');
    expect(named).not.toBe(dhAvail);
    const ctx = fakeCtx([
      [/\/api\/courts$/, dhCourts],
      [/availability/, named],
    ]);
    const days = await dinkhubs.fetchDay(
      venue({ readerConfig: { origin: 'https://x.dinkhubs.com' } }),
      '2026-12-22',
      ctx,
    );
    for (const d of days) {
      expect(Object.keys(d).sort()).toEqual(['courtKey', 'courtName', 'slots']);
      for (const s of d.slots)
        expect(
          Object.keys(s).every((k) => ['start', 'end', 'status', 'priceCentavos'].includes(k)),
        ).toBe(true);
    }
    expect(JSON.stringify(days)).not.toContain('Juan');
  });
});
