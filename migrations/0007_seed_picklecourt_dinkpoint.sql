-- Pick-A-Ball Zone and Dink Point (docs/recon.md), added at Mark's request.
-- Pick-A-Ball Zone's hours vary by weekday (Sat starts 18:00, Fri ends 17:00); the widest span keeps
-- the planner checking, and its feed returns only the real slots.
insert into venues (name, booking_url, reader_id, reader_config, opens_at, closes_at) values
  ('Pick-A-Ball Zone', 'https://pick-a-ballzone.picklecourt.ph/book', 'picklecourt',
   '{"origin":"https://pick-a-ballzone.picklecourt.ph"}', '08:00', '24:00'),
  ('Dink Point', 'https://dinkpointpanabo.com/book', 'dinkpoint', '{}', '06:00', '24:00');
