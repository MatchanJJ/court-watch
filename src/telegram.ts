export type Notify = (text: string) => Promise<void>;

/** Sends to Mark's chat; until the bot secrets exist it only logs (owner gate). */
export function telegramNotifier(env: Env, fetchFn: typeof fetch = fetch): Notify {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chat = env.TELEGRAM_CHAT_ID;
  return async (text) => {
    if (!token || !chat) {
      console.log(JSON.stringify({ job: 'telegram', skipped: 'no secrets', text }));
      return;
    }
    const res = await fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
    });
    // Never log the URL: it holds the bot token.
    if (!res.ok) console.error(JSON.stringify({ job: 'telegram', status: res.status }));
  };
}
