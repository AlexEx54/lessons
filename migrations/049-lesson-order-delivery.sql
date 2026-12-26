-- An order is open until its lesson is given to the teacher. The teacher may delete the lesson later; the order stays delivered.
ALTER TABLE lesson_orders ADD COLUMN delivered_at TEXT;
ALTER TABLE lesson_orders ADD COLUMN teacher_lesson_id TEXT REFERENCES teacher_lessons(id) ON DELETE SET NULL;
