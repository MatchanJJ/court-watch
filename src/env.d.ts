// Worker secrets Mark sets (owner gate); optional until then, so alerts only log.
interface Env {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}
// Cloudflare Access for /admin (owner gate): team domain like 'name.cloudflareaccess.com' and the app's AUD tag.
interface Env {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}
