-- When an admin put the lesson on the landing page. Such a lesson is always open by its link too. NULL: not on the landing.
ALTER TABLE library_lessons ADD COLUMN showcased_at TEXT;
