-- One row per object: saving a line no longer writes the whole board again.
CREATE TABLE session_board_objects (
  -- The order in which the objects were added to the sheet.
  seq INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  object_id TEXT NOT NULL,
  object_json TEXT NOT NULL,
  UNIQUE (session_id, page_id, object_id)
) STRICT;
INSERT INTO session_board_objects (session_id, page_id, object_id, object_json)
SELECT board.session_id, page.value ->> 'id', object.value ->> 'id', object.value
FROM session_boards board, json_each(board.scene_json, '$.pages') page, json_each(page.value, '$.objects') object
ORDER BY board.session_id, page.key, object.key;

ALTER TABLE session_boards ADD COLUMN page_ids_json TEXT NOT NULL DEFAULT '["first"]';
UPDATE session_boards SET page_ids_json =
  (SELECT json_group_array(page.value ->> 'id' ORDER BY page.key) FROM json_each(scene_json, '$.pages') page);
ALTER TABLE session_boards DROP COLUMN scene_json;
