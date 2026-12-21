import type { CourtDay, ReaderContext, Venue } from '../../src/readers/types';

export type Route = [match: RegExp, body: string, status?: number];
export type Seen = { url: string; headers: Headers };

/** A ReaderContext whose fetch serves fixtures by URL pattern and records every request. */
export function fakeCtx(routes: Route[]): ReaderContext & { seen: Seen[] } {
  const seen: Seen[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, headers: new Headers(init?.headers) });
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) throw new Error(`no fixture for ${url}`);
    return new Response(hit[1], { status: hit[2] ?? 200 });
  }) as typeof fetch;
  return { fetch: fetchFn, timeZone: 'Asia/Manila', log: () => {}, memo: new Map(), seen };
}

export function venue(partial: Partial<Venue>): Venue {
  return {
    id: 1,
    name: 'Test venue',
    bookingUrl: 'https://example.test',
    readerId: 'x',
    readerConfig: {},
    opensAt: '06:00',
    closesAt: '24:00',
    pricePerHourCentavos: null,
    ...partial,
  };
}

export const slotsOf = (days: CourtDay[]) => days.flatMap((d) => d.slots);
export const count = (days: CourtDay[], status: string) =>
  slotsOf(days).filter((s) => s.status === status).length;
export const slotAt = (days: CourtDay[], courtName: string, start: string) =>
  days.find((d) => d.courtName === courtName)?.slots.find((s) => s.start === start);

/** Change one JSON fixture so it no longer matches the feed's shape. */
export function mutate(json: string, fn: (data: unknown) => void): string {
  const data = JSON.parse(json);
  fn(data);
  return JSON.stringify(data);
}
