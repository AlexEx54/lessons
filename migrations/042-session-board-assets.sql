-- Pictures the teacher added to the board. The files themselves lie in the shared media folder.
CREATE TABLE session_board_assets (
  session_id TEXT NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  PRIMARY KEY (session_id, file_name)
) STRICT, WITHOUT ROWID;
