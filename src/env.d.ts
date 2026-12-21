// Worker secret Mark sets with `wrangler secret put ADMIN_PASSWORD`; unset means /admin is closed.
interface Env {
  ADMIN_PASSWORD?: string;
}
