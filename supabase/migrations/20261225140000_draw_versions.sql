-- Ticket 16: which pages and apps are too old, and where to get the app.
--
-- The canvas in the page and in the app is the same code and carries one number, RELEASE in
-- web/src/release.ts. It goes up only with a change that older ones cannot live with. Raise
-- oldest_version here after the new page is online and the new app can be downloaded: older pages
-- then reload themselves, and older apps stop syncing and ask for the update.

alter table public.draw_settings
  add column oldest_version int not null default 1 check (oldest_version between 1 and 10000),
  add column app_link text check (app_link ~ '^https://[^\s"<>]+$' and length(app_link) <= 300);
