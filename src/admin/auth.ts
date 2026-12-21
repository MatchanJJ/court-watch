import type { MiddlewareHandler } from 'hono';
import { basicAuth } from 'hono/basic-auth';

export const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60_000;

/**
 * /admin asks for a password (browser login prompt, user "admin"). The password is a Worker secret
 * Mark sets; not set means nobody gets in. After MAX_FAILURES wrong tries from one IP in a 15-minute
 * window, that IP is refused before the password is even checked, until the window ends.
 */
export const requirePassword: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const password = c.env.ADMIN_PASSWORD;
  if (!password) return c.text('Admin is not set up: ADMIN_PASSWORD is not set.', 403);

  // Forms post back to the same origin; anything else is a cross-site request.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('origin');
    if (!origin || origin !== new URL(c.req.url).origin) return c.text('Forbidden', 403);
  }

  const db = c.env.DB;
  const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
  const start = Math.floor(Date.now() / WINDOW_MS) * WINDOW_MS;
  const windowStart = new Date(start).toISOString();
  const row = await db
    .prepare('select failures from login_failures where ip = ? and window_start = ?')
    .bind(ip, windowStart)
    .first<{ failures: number }>();
  if ((row?.failures ?? 0) >= MAX_FAILURES) {
    const wait = Math.ceil((start + WINDOW_MS - Date.now()) / 1000);
    return c.text('Too many wrong passwords. Try again later.', 429, {
      'retry-after': String(wait),
    });
  }

  return basicAuth({
    realm: 'Court Watch admin',
    verifyUser: async (user, pass) => {
      // Compare digests so the time taken doesn't reveal how much of the password matched.
      const ok = (await same(user, 'admin')) && (await same(pass, password));
      if (!ok)
        await db.batch([
          db.prepare('delete from login_failures where window_start < ?').bind(windowStart),
          db
            .prepare(
              `insert into login_failures (ip, window_start, failures) values (?, ?, 1)
               on conflict (ip, window_start) do update set failures = failures + 1`,
            )
            .bind(ip, windowStart),
        ]);
      return ok;
    },
  })(c, next);
};

async function same(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const digest = (s: string) => crypto.subtle.digest('SHA-256', enc.encode(s));
  return crypto.subtle.timingSafeEqual(await digest(a), await digest(b));
}
