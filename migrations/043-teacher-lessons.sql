-- «Мои материалы»: a teacher's own copy of a library lesson, which the teacher may edit.
-- source_revision is the revision of the library lesson the copy was made from.
CREATE TABLE teacher_lessons (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_lesson_id TEXT REFERENCES library_lessons(id) ON DELETE SET NULL,
  source_revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  age TEXT NOT NULL,
  level TEXT NOT NULL,
  grammar_point TEXT,
  topic TEXT,
  season TEXT,
  description TEXT NOT NULL,
  skills_json TEXT NOT NULL,
  duration TEXT NOT NULL,
  cover TEXT NOT NULL,
  content_json TEXT NOT NULL,
  notes_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX teacher_lessons_owner_idx ON teacher_lessons(owner_id, updated_at DESC);

CREATE TABLE teacher_lesson_assets (
  lesson_id TEXT NOT NULL REFERENCES teacher_lessons(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  PRIMARY KEY (lesson_id, file_name)
) STRICT;

-- A session made from a teacher's own lesson keeps library_lesson_id as well: the class has taken that lesson too.
ALTER TABLE class_sessions ADD COLUMN teacher_lesson_id TEXT REFERENCES teacher_lessons(id) ON DELETE SET NULL;
CREATE INDEX class_sessions_teacher_lesson_idx ON class_sessions(teacher_lesson_id) WHERE teacher_lesson_id IS NOT NULL;

-- What a class has covered is a part of the session: later changes of a lesson do not rewrite its history.
ALTER TABLE class_sessions ADD COLUMN grammar_point TEXT;
UPDATE class_sessions SET grammar_point = (SELECT grammar_point FROM library_lessons WHERE id = class_sessions.library_lesson_id);
