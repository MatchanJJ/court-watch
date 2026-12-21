import { describe, expect, it } from 'vitest';
import { readerFor, readers } from '../../src/readers';

describe('reader registry', () => {
  it.each([
    ['https://www.homecourtpicklehouse.com/booking', 'homecourt'],
    ['https://dinksidepanabo.rezerv.co/appointment-booking?apptId=a&locationId=b', 'rezerv'],
    ['https://picklezonepanabo.dinkhubs.com', 'dinkhubs'],
    ['https://atparena.playpicklebuddy.com', 'picklebuddy'],
    ['https://reserve-supremecourt.com', 'dulaco'],
    ['https://paddle-top-website.pages.dev/', 'paddletop'],
    ['https://pick-a-ballzone.picklecourt.ph', 'picklecourt'],
    ['https://dinkpointpanabo.com/', 'dinkpoint'],
    ['https://pickle-connect.com/court_booking.html?slug=pickle-labs', 'pickleconnect'],
  ])('picks the reader for %s', (link, id) => {
    expect(readerFor(new URL(link))?.id).toBe(id);
  });

  it('returns nothing for a site no reader knows', () => {
    expect(readerFor(new URL('https://example.com'))).toBeUndefined();
  });

  it('has unique ids and only feed readers in v1', () => {
    expect(new Set(readers.map((r) => r.id)).size).toBe(readers.length);
    expect(readers.every((r) => r.kind === 'feed')).toBe(true);
  });
});
