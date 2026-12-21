import * as z from 'zod/mini';
import en from 'zod/v4/locales/en.js';

// zod/mini ships without messages; English keeps /admin's "last error" readable.
z.config(en());
import { ReaderFailure, type ReaderContext } from './types';

export const USER_AGENT = 'CourtWatch/1.0 (+https://github.com/MatchanJJ/court-watch)';
export const TIMEOUT_MS = 10_000;

/** fetch with the project User-Agent and timeout; what ReaderContext.fetch is in production. */
export function politeFetch(base: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('user-agent', USER_AGENT);
    return base(input, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  };
}

/** GET a URL (POST when a body is given) and return its body, mapping transport problems to ReaderFailure kinds. */
export async function getText(
  ctx: ReaderContext,
  url: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<string> {
  let res: Response;
  try {
    res = await ctx.fetch(url, body == null ? { headers } : { method: 'POST', headers, body });
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') throw new ReaderFailure('timeout', url);
    throw new ReaderFailure('network', `${url}: ${String(e)}`);
  }
  if (res.status === 401 || res.status === 403 || res.status === 429)
    throw new ReaderFailure('blocked', `${url}: HTTP ${res.status}`);
  if (!res.ok) throw new ReaderFailure('network', `${url}: HTTP ${res.status}`);
  return res.text();
}

/** Parse with a Zod schema; any mismatch means the site changed its feed. */
export function parse<T extends z.ZodMiniType>(schema: T, data: unknown, what: string): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success)
    throw new ReaderFailure(
      'changed',
      `${what}: ${r.error.issues[0]?.message ?? 'bad shape'} at ${r.error.issues[0]?.path.join('.')}`,
    );
  return r.data;
}

export async function getJson<T extends z.ZodMiniType>(
  ctx: ReaderContext,
  url: string,
  schema: T,
  what: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<z.infer<T>> {
  const text = await getText(ctx, url, headers, body);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ReaderFailure('changed', `${what}: not JSON`);
  }
  return parse(schema, data, what);
}

/** Reuse one in-flight or finished request per key for the rest of the run. */
export function memo<T>(ctx: ReaderContext, key: string, load: () => Promise<T>): Promise<T> {
  let p = ctx.memo.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    ctx.memo.set(key, p);
  }
  return p;
}
