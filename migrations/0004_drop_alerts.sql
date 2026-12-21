-- Monitoring moved to /admin; nothing sends alerts any more, so nothing records them.
alter table venue_health drop column alerted_at;
