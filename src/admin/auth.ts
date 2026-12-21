import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { verifyWithJwks } from 'hono/jwt';

/**
 * Cloudflare Access sits in front of /admin; this re-checks its signed token so the Worker never
 * trusts a request that reached it some other way. Not configured means nobody gets in.
 */
export const requireAccess: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const team = c.env.ACCESS_TEAM_DOMAIN;
  const aud = c.env.ACCESS_AUD;
  if (!team || !aud)
    return c.text('Admin is not set up: Cloudflare Access is not configured.', 403);

  const token = c.req.header('cf-access-jwt-assertion') ?? getCookie(c, 'CF_Authorization');
  if (!token) return c.text('Forbidden', 403);
  try {
    await verifyWithJwks(token, {
      jwks_uri: `https://${team}/cdn-cgi/access/certs`,
      allowedAlgorithms: ['RS256'],
      verification: { iss: `https://${team}`, aud },
    });
  } catch {
    return c.text('Forbidden', 403);
  }

  // Forms post back to the same origin; anything else is a cross-site request.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('origin');
    if (!origin || origin !== new URL(c.req.url).origin) return c.text('Forbidden', 403);
  }
  await next();
};
