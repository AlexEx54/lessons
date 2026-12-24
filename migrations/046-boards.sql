-- A board has an owner of its own kind: a class session, whose board carries the session's id and appears with the first
-- thing written to it, or a teacher, who names a free board and gives its link to anyone.
CREATE TABLE boards (
  id TEXT PRIMARY KEY,
  session_id TEXT UNIQUE REFERENCES class_sessions(id) ON DELETE CASCADE,
  owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  title TEXT,
  link_token TEXT UNIQUE,
  revision INTEGER NOT NULL DEFAULT 0,
  page_ids_json TEXT NOT NULL DEFAULT '["first"]',
  shared_at TEXT,
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
  updated_at TEXT NOT NULL,
  CHECK ((session_id IS NULL) = (owner_id IS NOT NULL AND title IS NOT NULL AND link_token IS NOT NULL))
) STRICT;
CREATE INDEX boards_owner_idx ON boards(owner_id);
INSERT INTO boards (id, session_id, revision, page_ids_json, shared_at, locked, updated_at)
SELECT session_id, session_id, revision, page_ids_json, shared_at, locked, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM session_boards;

CREATE TABLE board_objects (
  -- The order in which the objects were added to the sheet.
  seq INTEGER PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  object_id TEXT NOT NULL,
  object_json TEXT NOT NULL,
  UNIQUE (board_id, page_id, object_id)
) STRICT;
INSERT INTO board_objects SELECT seq, session_id, page_id, object_id, object_json FROM session_board_objects;

-- Pictures added to the board. The files themselves lie in the shared media folder.
CREATE TABLE board_assets (
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  PRIMARY KEY (board_id, file_name)
) STRICT, WITHOUT ROWID;
-- A picture of a session without a saved board was uploaded but never placed.
INSERT INTO board_assets SELECT session_id, file_name, uploaded_at FROM session_board_assets
WHERE session_id IN (SELECT id FROM boards);

DROP TABLE session_board_objects;
DROP TABLE session_board_assets;
DROP TABLE session_boards;
