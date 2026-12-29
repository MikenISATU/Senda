-- 0014: a banner picture across the top of a profile. Safe to run more than once.
-- Only the address of the picture is kept here. The picture itself sits beside profile photos, in the
-- public "avatars" storage folder under its owner's own id. It is cut to a wide strip and shrunk on the
-- person's device before upload, so it always fits that folder's 2 MB limit.
-- Nobody writes this from the browser: profiles have no update rule for it, every change goes through the API.
alter table public.profiles add column if not exists banner_url text;
