import type { MiddlewareHandler } from 'hono';
import { basicAuth } from 'hono/basic-auth';

/**
 * /admin asks for a password (browser login prompt, user "admin"). The password is a Worker secret
 * Mark sets; not set means nobody gets in.
 */
export const requirePassword: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const password = c.env.ADMIN_PASSWORD;
  if (!password) return c.text('Admin is not set up: ADMIN_PASSWORD is not set.', 403);

  // Forms post back to the same origin; anything else is a cross-site request.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('origin');
    if (!origin || origin !== new URL(c.req.url).origin) return c.text('Forbidden', 403);
  }
  return basicAuth({ username: 'admin', password, realm: 'Court Watch admin' })(c, next);
};
