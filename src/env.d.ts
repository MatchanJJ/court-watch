// Cloudflare Access for /admin (owner gate): team domain like 'name.cloudflareaccess.com' and the app's AUD tag.
interface Env {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}
