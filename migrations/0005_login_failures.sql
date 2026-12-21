-- Wrong /admin passwords per IP per 15-minute window, for the lockout. Old windows are deleted as new failures arrive.
create table login_failures (
  ip text not null,
  window_start text not null,
  failures integer not null,
  primary key (ip, window_start)
);
