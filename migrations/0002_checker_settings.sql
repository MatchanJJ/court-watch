-- Workers free plan allows 50 outgoing requests per run; keep a margin for Telegram.
insert into settings (key, value) values ('max_requests_per_run', '45');
