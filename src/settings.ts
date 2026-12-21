export type Settings = {
  check_interval_min: number;
  days_ahead: number;
  stale_after_min: number;
  near_days: number;
  far_interval_min: number;
  max_requests_per_run: number;
};

export async function loadSettings(db: D1Database): Promise<Settings> {
  const { results } = await db
    .prepare('select key, value from settings')
    .all<{ key: string; value: string }>();
  const s = Object.fromEntries(results.map((r) => [r.key, Number(r.value)]));
  const keys: (keyof Settings)[] = [
    'check_interval_min',
    'days_ahead',
    'stale_after_min',
    'near_days',
    'far_interval_min',
    'max_requests_per_run',
  ];
  for (const k of keys)
    if (!Number.isFinite(s[k])) throw new Error(`setting ${k} missing or not a number`);
  return s as Settings;
}
