-- The teacher can leave the students of an open board with viewing only.
ALTER TABLE session_boards ADD COLUMN locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1));
