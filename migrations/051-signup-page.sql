-- The public page that brought the teacher to registration, e.g. /games/numbers/.
-- NULL: unknown, as for accounts created before this migration or from the /login page.
ALTER TABLE users ADD COLUMN signup_page TEXT;
ALTER TABLE pending_registrations ADD COLUMN signup_page TEXT;
