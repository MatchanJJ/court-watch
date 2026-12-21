-- The five Panabo venues from docs/recon.md. reader_config matches each reader's configFromUrl.
-- Hours are the venue's own (Asia/Manila); closes_at earlier than opens_at runs past midnight.
insert into venues (name, booking_url, reader_id, reader_config, opens_at, closes_at) values
  ('HomeCourt PickleHouse', 'https://www.homecourtpicklehouse.com/booking', 'homecourt', '{}', '04:00', '02:00'),
  ('Dinkside Panabo',
   'https://dinksidepanabo.rezerv.co/appointment-booking?apptId=71f9945e-b73d-4814-83ee-97d16683815a&locationId=a8bab8b5-82e6-4908-9728-64a82082757a',
   'rezerv',
   '{"origin":"https://dinksidepanabo.rezerv.co","apptId":"71f9945e-b73d-4814-83ee-97d16683815a","locationId":"a8bab8b5-82e6-4908-9728-64a82082757a"}',
   '08:00', '24:00'),
  ('Pickle Zone Panabo', 'https://picklezonepanabo.dinkhubs.com', 'dinkhubs',
   '{"origin":"https://picklezonepanabo.dinkhubs.com"}', '05:00', '24:00'),
  ('ATP Arena', 'https://atparena.playpicklebuddy.com', 'picklebuddy', '{"slug":"atparena"}', '06:00', '23:00'),
  ('Supreme Court', 'https://reserve-supremecourt.com', 'dulaco', '{"origin":"https://reserve-supremecourt.com"}', '00:00', '24:00');
