CREATE TABLE session_boards (
  session_id TEXT PRIMARY KEY REFERENCES class_sessions(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  scene_json TEXT NOT NULL
) STRICT;
