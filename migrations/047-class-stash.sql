-- «Копилка»: words, explanations and pictures the class keeps for the future. A card is a copy, so it outlives the board
-- it was taken from.
CREATE TABLE class_stash (
  -- The order in which the cards were added.
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  -- Whose own card it is in a group. Empty for a card of the whole class and in an individual class.
  student_id TEXT REFERENCES class_students(id) ON DELETE CASCADE,
  -- The lesson it was added in, if any.
  session_id TEXT REFERENCES class_sessions(id) ON DELETE SET NULL,
  text TEXT NOT NULL,
  note TEXT NOT NULL,
  -- The name of a file in the shared media folder.
  picture TEXT,
  created_at TEXT NOT NULL,
  CHECK (text <> '' OR picture IS NOT NULL)
) STRICT;
CREATE INDEX class_stash_class_idx ON class_stash(class_id, seq);
CREATE INDEX class_stash_student_idx ON class_stash(student_id);
CREATE INDEX class_stash_session_idx ON class_stash(session_id);
