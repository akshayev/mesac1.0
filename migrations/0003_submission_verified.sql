-- Approving a public alumni submission now needs the reviewer to confirm the details with the person
-- (an email reply from the submitted address, or a message on a channel known to be theirs). The consent
-- log row records that confirmation.
--
-- SQLite has no "ADD COLUMN IF NOT EXISTS". Wrangler records every applied file in d1_migrations and never
-- runs a file twice, so this is safe; the tests apply migrations the same way.
ALTER TABLE alumni_submissions ADD COLUMN verified_by_reviewer INTEGER NOT NULL DEFAULT 0 CHECK (verified_by_reviewer IN (0, 1));
