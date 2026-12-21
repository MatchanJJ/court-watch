-- Fingerprint of courts_json, so a check that reads an unchanged day only updates fetched_at.
alter table snapshots add column courts_hash text;
