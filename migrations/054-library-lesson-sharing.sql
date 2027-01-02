-- When an admin opened the lesson to everyone who has its link, without signing in. NULL: only teachers with an account.
ALTER TABLE library_lessons ADD COLUMN shared_at TEXT;
