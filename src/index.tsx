import { Hono } from 'hono';
import { runChecks } from './checker/run';
import { telegramNotifier } from './telegram';

export const app = new Hono<{ Bindings: Env }>();

app.get('/health', (c) => c.json({ ok: true }));

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    // Bound: Workers' fetch throws "Illegal invocation" when called as a method of another object.
    const f = fetch.bind(globalThis);
    await runChecks(env, new Date(controller.scheduledTime), {
      fetch: f,
      notify: telegramNotifier(env, f),
    });
  },
} satisfies ExportedHandler<Env>;
