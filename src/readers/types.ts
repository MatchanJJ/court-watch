// Reader interface (docs/trd.md: Reader interface and registry).

export type SlotStatus = 'open' | 'booked' | 'closed';

export type Slot = {
  start: string; // '2026-12-21T19:00' local time, Asia/Manila; after midnight carries the next date
  end: string;
  status: SlotStatus;
  priceCentavos?: number; // when the feed gives one
};

export type CourtDay = { courtKey: string; courtName: string; slots: Slot[] };

export type ReaderErrorKind = 'network' | 'timeout' | 'blocked' | 'changed';
export type ReaderError = { kind: ReaderErrorKind; detail: string };

/** Thrown by readers; the checker records `kind` as the check outcome. */
export class ReaderFailure extends Error implements ReaderError {
  constructor(
    readonly kind: ReaderErrorKind,
    readonly detail: string,
  ) {
    super(`${kind}: ${detail}`);
  }
}

export type Venue = {
  id: number;
  name: string;
  bookingUrl: string;
  readerId: string;
  readerConfig: Record<string, string>;
  opensAt: string;
  closesAt: string;
  pricePerHourCentavos: number | null;
};

export type ReaderContext = {
  /** fetch with the Court Watch User-Agent and the 10 s timeout already applied. */
  fetch: typeof fetch;
  timeZone: string;
  log: (msg: string, data?: Record<string, unknown>) => void;
  /** Lives for one cron run, so a reader can reuse one response across dates. */
  memo: Map<string, Promise<unknown>>;
};

export interface Reader {
  id: string;
  kind: 'feed' | 'browser';
  matches(url: URL): boolean;
  configFromUrl(url: URL): Record<string, string>;
  fetchDay(venue: Venue, date: string, ctx: ReaderContext): Promise<CourtDay[]>;
  bookingUrl?(venue: Venue, date: string): string;
}
