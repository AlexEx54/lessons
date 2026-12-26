-- A lesson a teacher asks the team to prepare. client_id tells a repeated send from a new order.
-- notify_by_email: whether to write to the teacher when the lesson is ready.
CREATE TABLE lesson_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  level TEXT NOT NULL,
  age TEXT NOT NULL,
  wishes TEXT NOT NULL,
  notify_by_email INTEGER NOT NULL CHECK (notify_by_email IN (0, 1)),
  created_at TEXT NOT NULL,
  UNIQUE (teacher_id, client_id)
) STRICT;
CREATE INDEX lesson_orders_recent ON lesson_orders(teacher_id, created_at);
