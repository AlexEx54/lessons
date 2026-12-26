-- A message written about a lesson order, by the teacher's order itself or by the delivery of its lesson.
-- It is neither a question to support nor an answer to one. NULL: an ordinary message of the thread.
ALTER TABLE support_messages ADD COLUMN order_id INTEGER REFERENCES lesson_orders(id) ON DELETE SET NULL;
