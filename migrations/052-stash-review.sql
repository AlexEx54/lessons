-- The lock of «Копилка»: students add their own cards only while the teacher keeps it open.
ALTER TABLE classes ADD COLUMN stash_locked INTEGER NOT NULL DEFAULT 1 CHECK (stash_locked IN (0, 1));

-- Whether a student added the card. In an individual class it was not recorded before, so the old cards are the teacher's.
ALTER TABLE class_stash ADD COLUMN from_student INTEGER NOT NULL DEFAULT 0 CHECK (from_student IN (0, 1));
UPDATE class_stash SET from_student = 1 WHERE student_id IS NOT NULL;

-- Whether the word comes back for repetition. The teacher turns it off for a rule or a title.
ALTER TABLE class_stash ADD COLUMN repeats INTEGER NOT NULL DEFAULT 1 CHECK (repeats IN (0, 1));

-- How well a student remembers a card. A card without a row has not been asked yet.
CREATE TABLE stash_progress (
  card_id TEXT NOT NULL REFERENCES class_stash(id) ON DELETE CASCADE,
  -- Empty in an individual class, where there is one student.
  student_id TEXT REFERENCES class_students(id) ON DELETE CASCADE,
  -- How many times in a row it was remembered.
  step INTEGER NOT NULL CHECK (step >= 0),
  mistakes INTEGER NOT NULL CHECK (mistakes >= 0),
  -- Days of the student's calendar, YYYY-MM-DD. A learned card has no next day.
  reviewed_on TEXT NOT NULL,
  due_on TEXT
) STRICT;
CREATE UNIQUE INDEX stash_progress_card_idx ON stash_progress(card_id, IFNULL(student_id, ''));
CREATE INDEX stash_progress_student_idx ON stash_progress(student_id);
