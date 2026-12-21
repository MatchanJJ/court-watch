-- Panabo Dink House and Pickle Labs (docs/recon.md), added at Mark's request.
-- Dink House is on PickleCourt under its own domain, so its origin is that domain.
insert into venues (name, booking_url, reader_id, reader_config, opens_at, closes_at) values
  ('Panabo Dink House', 'https://panabodinkhouse.com/book', 'picklecourt',
   '{"origin":"https://panabodinkhouse.com"}', '07:00', '24:00'),
  ('Pickle Labs', 'https://pickle-connect.com/court_booking.html?slug=pickle-labs', 'pickleconnect',
   '{"slug":"pickle-labs"}', '00:00', '24:00');
